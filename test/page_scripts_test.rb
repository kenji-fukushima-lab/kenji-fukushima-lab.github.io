# frozen_string_literal: true

require 'minitest/autorun'
require 'jekyll'
require 'nokogiri'

class PageScriptsTest < Minitest::Test
  module Filters
    def relative_url(input)
      input
    end

    def bust_file_cache(input)
      input
    end
  end

  def scripts(content, page: {}, zoom: true)
    libraries = %w[medium_zoom chartjs].to_h { |name| [name, {'url' => {'js' => "/#{name}.js"}}] }
    site = {'enable_medium_zoom' => zoom, 'third_party_libraries' => libraries}
    template = Liquid::Template.parse(File.read('_includes/scripts.liquid'))
    html = template.render!({'site' => site, 'page' => page, 'content' => content}, filters: [Filters])
    Nokogiri::HTML.fragment(html).css('script[src]').map { |script| script['src'] }
  end

  def test_publication_chart_needs_the_library_but_no_code_block_or_zoom_helpers
    page = {'page_id' => 'publications', 'chart' => {'chartjs' => true}}
    sources = scripts('<canvas></canvas><table></table><p>Inline <code>x</code></p>', page: page)
    assert_includes sources, '/chartjs.js'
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
