require 'httparty'
require 'jekyll'
require 'json'
require 'time'

module Outreach
  class YoutubeArchiveVideosGenerator < Jekyll::Generator
    safe true
    priority :high

    ARCHIVE_URL = 'https://www.youtube.com/@Iden-chan/search?query=%E7%A6%8F%E5%B3%B6%E5%81%A5%E5%85%90'.freeze
    FALLBACK_VIDEO_IDS = %w[hyylpSDmgLE cZwnYDsSWvc DqrEY-nCh30].freeze
    MAX_VIDEO_COUNT = 3

    def generate(site)
      site.data['outreach'] ||= {}
      site.data['outreach']['radio_archive_url'] = ARCHIVE_URL

      # Polyglot reuses this generator after resetting site.data for each language.
      # Refresh once per build, including each watch rebuild, and share its result.
      if @archive_video_ids.nil? || site.active_lang == site.default_lang
        @archive_video_ids = load_archive_video_ids
        @archive_checked_at = Time.now.utc.iso8601
      end

      site.data['outreach']['radio_archive_latest_video_ids'] = @archive_video_ids
      site.data['outreach']['radio_archive_last_checked_at'] = @archive_checked_at
    end

    private

    def load_archive_video_ids
      videos = fetch_archive_video_ids
      if videos.empty?
        Jekyll.logger.warn('YouTube archive fetch:', 'no radio episodes detected; using fallback IDs')
        return FALLBACK_VIDEO_IDS
      end

      Jekyll.logger.info('YouTube archive fetch:', "loaded #{videos.size} videos")
      videos
    rescue StandardError => e
      Jekyll.logger.warn('YouTube archive fetch failed:', e.message)
      FALLBACK_VIDEO_IDS
    end

    def fetch_archive_video_ids
      response = HTTParty.get(
        ARCHIVE_URL,
        headers: { 'User-Agent' => "Ruby/#{RUBY_VERSION}" },
        timeout: 20
      )
      response.success? ? radio_video_ids(response.body.to_s) : []
    end

    def radio_video_ids(html)
      # The channel search also returns lectures. Keep the title and ID from
      # the same result, even when YouTube splits the title across text runs.
      data = html[/ytInitialData\s*=\s*(\{.*?\});\s*<\/script>/m, 1]
      return [] unless data

      tabs = JSON.parse(data).dig('contents', 'twoColumnBrowseResultsRenderer', 'tabs')
      sections = Array(tabs).filter_map do |tab|
        tab.dig('expandableTabRenderer', 'content', 'sectionListRenderer', 'contents')
      end
      items = sections.flatten(1).flat_map { |section| section.dig('itemSectionRenderer', 'contents') || [] }
      items.filter_map do |item|
        video = item['videoRenderer']
        next unless video

        id = video['videoId']
        next unless id.is_a?(String) && id.match?(/\A[A-Za-z0-9_-]{11}\z/)

        title = Array(video.dig('title', 'runs')).map { |run| run['text'] }.join
        id if title.match?(/きゅんです[！!]サイエンス/)
      end.uniq.first(MAX_VIDEO_COUNT)
    end
  end
end
