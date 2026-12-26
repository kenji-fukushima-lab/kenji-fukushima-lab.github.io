# frozen_string_literal: true

require 'minitest/autorun'
require 'jekyll'
require 'nokogiri'

class PageScriptsTest < Minitest::Test
  Site = Struct.new(:filter_cache)

  module Filters
    def relative_url(input)
      input
    end

    def bust_file_cache(input)
      input
    end
  end

  def scripts(content, page: {}, zoom: true, settings: {})
    libraries = %w[jquery medium_zoom chartjs].to_h { |name| [name, {'url' => {'js' => "/#{name}.js"}}] }
    site = {'enable_medium_zoom' => zoom, 'third_party_libraries' => libraries, 'pages' => [], 'languages' => %w[en-us ja]}.merge(settings)
    template = Liquid::Template.parse(File.read('_includes/scripts.liquid'))
    context = {'site' => site, 'page' => page, 'content' => content}
    html = template.render!(context, filters: [Filters], registers: {site: Site.new({})})
    Nokogiri::HTML.fragment(html).css('script[src]').map { |script| script['src'] }
  end

  def test_normal_pages_and_native_link_titles_need_no_bootstrap_javascript
    ['', '<a data-toggle="tooltip" title="Stars">Stars</a>', '<table></table>'].each do |content|
      sources = scripts(content)
      assert_includes sources, '/assets/js/common.js'
      refute_includes sources, '/jquery.js'
      refute_includes sources, '/assets/js/bootstrap.bundle.min.js'
    end
  end

  def test_bootstrap_plugins_keep_jquery_first
    [
      scripts('<i data-toggle="popover"></i>'),
      scripts('', page: {'toc' => {'sidebar' => 'left'}}),
      scripts('', settings: {'enable_tooltips' => true}),
      scripts('', settings: {'pages' => [{'nav' => true, 'dropdown' => true}]}),
      scripts('', settings: {'languages' => %w[en-us ja de]})
    ].each do |sources|
      assert_equal ['/jquery.js', '/assets/js/bootstrap.bundle.min.js'], sources.take(2)
    end
  end

  def test_jquery_only_features_do_not_request_bootstrap
    [
      scripts('<span class="more-authors">3 more authors</span>'),
      scripts('<img data-zoomable>'),
      scripts('<code class="language-chartjs"></code>', page: {'chart' => {'chartjs' => true}})
    ].each do |sources|
      assert_equal '/jquery.js', sources.first
      refute_includes sources, '/assets/js/bootstrap.bundle.min.js'
    end
    refute_includes scripts('<img data-zoomable>', zoom: false), '/jquery.js'
    refute_includes scripts('<code class="language-chartjs"></code>'), '/jquery.js'
  end

  def test_publication_chart_needs_the_library_but_no_code_block_or_zoom_helpers
    page = {'page_id' => 'publications', 'chart' => {'chartjs' => true}}
    sources = scripts('<canvas></canvas><table></table><p>Inline <code>x</code></p>', page: page)
    assert_includes sources, '/chartjs.js'
    refute_includes sources, '/jquery.js'
    assert_includes sources, '/assets/js/no_defer.js'
    refute_includes sources, '/assets/js/chartjs-setup.js'
    refute_includes sources, '/assets/js/copy_code.js'
    refute_includes sources, '/medium_zoom.js'
    refute_includes sources, '/assets/js/zoom.js'
  end

  def test_layout_generated_elements_load_their_helpers
    content = '<img data-zoomable><pre><code class="language-chartjs">{}</code></pre>'
    sources = scripts(content, page: {'chart' => {'chartjs' => true}})
    assert_includes sources, '/medium_zoom.js'
    assert_includes sources, '/assets/js/zoom.js'
    assert_includes sources, '/assets/js/chartjs-setup.js'
    assert_includes sources, '/assets/js/copy_code.js'
    refute_includes sources, '/assets/js/no_defer.js'
    refute_includes scripts(content, zoom: false), '/medium_zoom.js'
  end
end
