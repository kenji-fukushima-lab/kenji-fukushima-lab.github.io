# frozen_string_literal: true

require "cgi"
require "date"
require "fileutils"
require "json"
require "jekyll/page_without_a_file"
require "nokogiri"
require "open3"
require "pathname"
require "time"
require "yaml"

module GeneratedSiteIndexes
  class Generator < Jekyll::Generator
    safe true
    priority :high

    def generate(site)
      builder = Builder.new(site)
      site.data["generated_posts_by_lang"] = builder.posts_by_lang_for_liquid
      site.data["generated_post_indexes_by_lang"] = builder.post_indexes_by_lang_for_liquid
      site.pages << builder.sitemap_page if site.active_lang == site.default_lang
    end
  end

  class Builder
    def initialize(site)
      @site = site
      @source = Pathname.new(site.source)
      @default_lang = site.config["default_lang"].to_s
      @languages = Array(site.config["languages"])
      @site_url = site.config["url"].to_s.sub(%r{/+\z}, "")
      @baseurl = site.config["baseurl"].to_s
      @collections = site.config.fetch("collections", {})
      @sitemap_lastmod_dependencies = site.config.fetch("sitemap_lastmod_dependencies", {})
      @blog_page_cache = {}
      @git_lastmod_cache = {}
      @source_posts = site.instance_variable_get(:@generated_index_posts)
    end

    def posts_by_lang_for_liquid
      @posts_by_lang_for_liquid ||= begin
        posts_by_lang = @languages.each_with_object({}) do |lang, memo|
          memo[lang.to_s] = []
        end

        source_posts.group_by { |post| post[:lang] }.each do |lang, posts|
          posts_by_lang[lang] = posts
            .sort_by { |post| post[:date] }
            .reverse
            .map { |post| liquid_post(post) }
        end

        posts_by_lang
      end
    end

    def sitemap_page
      page = Jekyll::PageWithoutAFile.new(@site, @site.source, "", "sitemap.xml")
      page.content = build_sitemap_xml
      page.data["layout"] = nil
      page.data["sitemap"] = false
      page.data["lang"] = @default_lang
      page.data["permalink"] = "/sitemap.xml"
      page
    end

    def post_indexes_by_lang_for_liquid
      posts_by_lang_for_liquid.transform_values do |posts|
        posts.each_with_index.each_with_object({}) do |(post, index), lookup|
          lookup[post.fetch("url")] ||= index
        end
      end
    end

    private

    def build_sitemap_xml
      entries = page_entries + news_entries + project_entries + post_entries + archive_entries
      deduped = entries
        .group_by { |entry| entry[:loc] }
        .map { |loc, grouped| { :loc => loc, :lastmod => grouped.map { |entry| entry[:lastmod] }.compact.max } }
        .sort_by { |entry| entry[:loc] }

      lines = []
      lines << %(<?xml version="1.0" encoding="UTF-8"?>)
      lines << %(<urlset xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.sitemaps.org/schemas/sitemap/0.9 http://www.sitemaps.org/schemas/sitemap/0.9/sitemap.xsd" xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">)
      deduped.each do |entry|
        lines << %(  <url>)
        lines << %(    <loc>#{xml_escape(entry[:loc])}</loc>)
        lines << %(    <lastmod>#{entry[:lastmod].getutc.iso8601}</lastmod>) if entry[:lastmod]
        lines << %(  </url>)
      end
      lines << %(</urlset>)
      persist_git_lastmod_cache
      lines.join("\n")
    end

    def page_entries
      Dir[@source.join("_pages", "*", "*.md").to_s].filter_map do |path|
        entry_from_page(Pathname.new(path))
      end
    end

    def entry_from_page(path)
      data, = parse_source_file(path)
      return nil if excluded_from_sitemap?(data)

      lang = path.parent.basename.to_s
      permalink = data["permalink"].to_s.strip
      return nil if permalink.empty?

      {
        :loc => absolute_url(localized_path(lang, permalink)),
        :lastmod => page_lastmod(path, data)
      }
    end

    def page_lastmod(path, data)
      dependency_paths = Array(@sitemap_lastmod_dependencies[data["page_id"].to_s])
      source_paths = [path] + dependency_paths.map { |dependency| @source.join(dependency.to_s) }
      times = source_paths.filter_map { |source_path| git_last_modified(source_path) }
      times << parse_time(data["last_updated"])
      if data["page_id"] == "blog"
        lang = path.parent.basename.to_s
        times << source_posts.filter_map { |post| post[:updated] if post[:lang] == lang }.max
      end
      times.compact.max
    end

    def git_last_modified(path)
      expanded_path = Pathname.new(path).expand_path
      return nil unless expanded_path.to_s.start_with?("#{@source.expand_path}#{File::SEPARATOR}")
      return nil unless expanded_path.file?

      relative_path = expanded_path.relative_path_from(@source.expand_path).to_s
      load_git_lastmod_cache unless @git_cache_loaded
      return @git_lastmod_cache[relative_path] if @git_lastmod_cache.key?(relative_path)

      output, status = Open3.capture2e(
        "git",
        "-C",
        @source.to_s,
        "log",
        "-1",
        "--format=%cI",
        "--",
        relative_path
      )
      @git_lastmod_cache[relative_path] = status.success? ? parse_time(output.lines.first) : nil
    rescue Errno::ENOENT, ArgumentError
      nil
    end

    # Reuse exact per-path Git answers. For an ancestor cache, invalidate every
    # path touched by any intervening commit, even if its final content reverted.
    # This preserves git log -1's path/merge semantics rather than approximating
    # them with a combined multi-path history traversal.
    def load_git_lastmod_cache
      @git_cache_loaded = true
      @git_cache_path = @source.join(@site.config.fetch("cache_dir", ".jekyll-cache"), "sitemap-lastmod.json")
      head, status = Open3.capture2e("git", "-C", @source.to_s, "rev-parse", "HEAD")
      return unless status.success?

      @git_head = head.strip
      return unless @git_cache_path.file?

      cached = JSON.parse(@git_cache_path.read)
      return unless cached.is_a?(Hash) && cached["version"] == 1 && cached["head"].to_s.match?(/\A[a-f0-9]{40,64}\z/) && cached["values"].is_a?(Hash)

      changed = []
      if cached["head"] != @git_head
        _, ancestor = Open3.capture2e("git", "-C", @source.to_s, "merge-base", "--is-ancestor", cached["head"], @git_head)
        return unless ancestor.success?

        output, history = Open3.capture2e("git", "-C", @source.to_s, "log", "--full-history", "-m", "--no-renames", "--format=", "--name-status", "-z", "#{cached['head']}..#{@git_head}")
        return unless history.success?

        changed = output.split("\0").each_slice(2).map(&:last)
      end
      cached["values"].each do |path, value|
        next if changed.include?(path)
        next unless value.nil? || (value.is_a?(String) && parse_time(value))

        @git_lastmod_cache[path] = parse_time(value)
      end
    rescue JSON::ParserError, TypeError
      # An absent or invalid performance cache does not replace Git history.
      @git_lastmod_cache = {}
    end

    def persist_git_lastmod_cache
      return unless @git_head

      FileUtils.mkdir_p(@git_cache_path.dirname)
      values = @git_lastmod_cache.transform_values { |value| value&.getutc&.iso8601 }
      temporary = "#{@git_cache_path}.#{Process.pid}.tmp"
      File.write(temporary, JSON.generate("version" => 1, "head" => @git_head, "values" => values))
      File.rename(temporary, @git_cache_path)
    end

    def news_entries
      Dir[@source.join("_news", "*", "*.md").to_s].filter_map do |path|
        collection_entry(Pathname.new(path), "news")
      end
    end

    def project_entries
      Dir[@source.join("_projects", "*", "*.md").to_s].filter_map do |path|
        collection_entry(Pathname.new(path), "projects")
      end
    end

    def collection_entry(path, collection_name)
      data, = parse_source_file(path)
      return nil if excluded_from_sitemap?(data)

      lang = path.parent.basename.to_s
      slug = path.basename(".md").to_s
      permalink = data["permalink"].to_s.strip
      permalink = collection_permalink(collection_name, slug) if permalink.empty?

      {
        :loc => absolute_url(localized_path(lang, permalink)),
        :lastmod => parse_time(data["last_updated"]) || parse_time(data["date"])
      }
    end

    def collection_permalink(collection_name, slug)
      collection_config = @collections.fetch(collection_name, {})
      template = collection_config.fetch("permalink", "/:collection/:title/").to_s
      template
        .gsub(":collection", collection_name)
        .gsub(":title", slug)
    end

    def post_entries
      source_posts.filter_map do |post|
        next if post[:excluded_from_sitemap]

        {
          :loc => absolute_url(post[:url]),
          :lastmod => post[:updated]
        }
      end
    end

    def archive_entries
      source_posts.group_by { |post| [post[:lang], post[:year]] }.map do |(lang, year), posts|
        {
          :loc => absolute_url(localized_path(lang, "/blog/#{year}/")),
          :lastmod => posts.map { |post| post[:updated] }.max
        }
      end
    end

    def source_posts
      @source_posts ||= @site.posts.docs.filter_map do |document|
        build_post(document)
      end
    end

    def build_post(document)
      data = document.data
      return nil if data["draft"] == true || data["published"] == false
      return nil unless @site.publisher.publish?(document)

      lang = data["lang"] || document.relative_path.split("/").find { |part| @languages.include?(part) } || @default_lang
      date = document.date
      updated = parse_time(data["last_updated"]) || date
      summary = data["description"].to_s.strip
      if summary.empty?
        summary = plain_text_excerpt(document.content)
      end
      summary = strip_html(summary)
      url = document.url
      url = url.gsub(@site.document_url_regex, "/") if @site.respond_to?(:document_url_regex)

      {
        :lang => lang,
        :year => date.strftime("%Y"),
        :url => localized_path(lang, url),
        :excluded_from_sitemap => excluded_from_sitemap?(data),
        :title => data["title"].to_s.strip,
        :author => strip_html(data["author"].to_s),
        :date => date,
        :updated => updated,
        :tags => Array(data["tags"]).map(&:to_s).reject(&:empty?),
        :categories => Array(data["categories"]).map(&:to_s).reject(&:empty?),
        :summary => summary
      }
    end

    def liquid_post(post)
      {
        "lang" => post[:lang],
        "url" => post[:url],
        "title" => post[:title],
        "author" => post[:author],
        # Time#utc would also change the shared Jekyll document used by the blog and archives.
        "date" => post[:date].getutc.iso8601,
        "updated" => post[:updated].getutc.iso8601,
        "local_date" => post[:date].strftime("%Y-%m-%d"),
        "tags" => post[:tags],
        "categories" => post[:categories],
        "summary" => post[:summary]
      }
    end

    def parse_source_file(path)
      contents = path.read
      match = contents.match(/\A---\s*\n(.*?)\n---\s*\n/m)
      return [{}, contents] unless match

      data = YAML.safe_load(match[1], :permitted_classes => [Date, Time], :aliases => true) || {}
      [data, match.post_match]
    end

    def excluded_from_sitemap?(data)
      return true if data["sitemap"] == false
      return true if data["redirect"]

      data["robots"].to_s.downcase.include?("noindex")
    end

    def localized_path(lang, path)
      normalized = path.start_with?("/") ? path : "/#{path}"
      return normalized if lang == @default_lang
      return normalized if normalized == "/#{lang}" || normalized.start_with?("/#{lang}/")

      "/#{lang}#{normalized}"
    end

    def absolute_url(path)
      "#{@site_url}#{@baseurl}#{path}"
    end

    def parse_time(value)
      return nil if value.nil? || value.to_s.strip.empty?

      Time.parse(value.to_s).utc
    rescue ArgumentError
      nil
    end

    def xml_escape(value)
      CGI.escapeHTML(value.to_s)
    end

    def strip_html(value)
      Nokogiri::HTML::DocumentFragment.parse(value).text.gsub(/\s+/, " ").strip
    end

    def plain_text_excerpt(body)
      body.to_s
        .gsub(/\{[%{].*?[}%]\}/m, " ")
        .gsub(/!\[[^\]]*\]\([^)]+\)/, " ")
        .gsub(/\[([^\]]+)\]\([^)]+\)/, '\1')
        .gsub(/<[^>]+>/, " ")
        .gsub(/^\s*(?:[#>\-\*\+]+|\d+\.)\s+/, "")
        .gsub(/[`*_~]/, " ")
        .gsub(/\s+/, " ")
        .strip[0, 280].to_s
    end

    public :source_posts
  end
end

# Capture native, publishable documents before Polyglot coordinates translations
# at normal post_read priority. Each language/read gets a fresh snapshot, so
# watch rebuilds and the default-language sitemap see the same eligible posts.
Jekyll::Hooks.register :site, :post_read, :priority => :high do |site|
  site.instance_variable_set(:@generated_index_posts, nil)
  posts = GeneratedSiteIndexes::Builder.new(site).source_posts
  site.instance_variable_set(:@generated_index_posts, posts)
end
