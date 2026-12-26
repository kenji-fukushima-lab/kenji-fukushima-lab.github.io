# frozen_string_literal: true

require 'minitest/autorun'
require 'jekyll'
require 'nokogiri'

class CustomFeedTest < Minitest::Test
  module Filters
    def absolute_url(path)
      "https://example.test#{path}"
    end

    def smartify(text)
      text
    end
  end

  def render_feed(posts)
    site = {
      'active_lang' => 'ja', 'default_lang' => 'en-us', 'title' => 'Lab',
      'time' => Time.utc(2026, 12, 1), 'data' => {'generated_posts_by_lang' => {'ja' => posts}}
    }
    context = {'site' => site, 'page' => {'url' => '/feed.xml', 'title' => 'ブログ'}}
    output = Liquid::Template.parse(File.read('_includes/custom_feed.liquid')).render!(context, filters: [Jekyll::Filters, Filters])
    Nokogiri::XML(output.strip) { |config| config.strict.nonet }.remove_namespaces!
  end

  def post(day)
    time = Time.utc(2026, 10, day).iso8601
    {'title' => "記事#{day}", 'url' => "/ja/blog/post-#{day}/", 'date' => time, 'updated' => time}
  end

  def test_latest_revision_among_published_entries_sets_the_feed_timestamp_without_reordering_posts
    posts = 11.downto(1).map { |day| post(day) }
    posts[1]['updated'] = '2026-11-12T01:00:00Z'
    posts.last['updated'] = '2026-11-30T02:00:00Z'
    feed = render_feed(posts)
    assert_equal posts.take(10).map { |p| p['title'] }, feed.xpath('/feed/entry/title').map(&:text)
    assert_equal posts[1]['updated'], feed.at_xpath('/feed/updated').text
  end

  def test_empty_feed_uses_the_build_time
    feed = render_feed([])
    assert_empty feed.xpath('/feed/entry')
    assert_equal Time.utc(2026, 12, 1), Time.iso8601(feed.at_xpath('/feed/updated').text)
  end

  def test_entry_link_and_identifier_preserve_ampersands_in_the_path
    feed = render_feed([post(1).merge('url' => '/ja/blog/plants&insects/')])
    assert_equal 'https://example.test/ja/blog/plants&insects/', feed.at_xpath('/feed/entry/link')['href']
    assert_equal feed.at_xpath('/feed/entry/id').text, feed.at_xpath('/feed/entry/link')['href']
  end
end
