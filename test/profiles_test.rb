# frozen_string_literal: true

require 'minitest/autorun'
require 'jekyll'
require 'nokogiri'
require 'yaml'

class ProfilesTest < Minitest::Test
  module Filters
    def relative_url(input)
      input
    end

    def bust_file_cache(input)
      input
    end
  end

  def render_profile(profile, language, positions: ['researcher'])
    source = File.read('_layouts/profiles.liquid').sub(/\A---.*?---\s*/m, '')
    strings = YAML.safe_load_file("_data/#{language}/strings.yml").merge('positions' => {})
    data = {language => {'strings' => strings}, 'profile_links' => YAML.safe_load_file('_data/profile_links.yml')}
    context = {
      'page' => {'position_order' => positions, 'lang' => language},
      'site' => {'active_lang' => language, 'profiles' => [profile], 'data' => data}
    }
    output = Liquid::Template.parse(source).render!(context, filters: [Jekyll::Filters, Filters])
    Nokogiri::HTML.fragment(output)
  end

  def test_profile_names_and_all_links_cannot_inject_attributes
    name = 'Alice" onmouseover="window.auditProof=true" data-audit="'
    value = 'https://example.invalid/" onclick="window.auditProof=true" data-audit="'
    fields = %w[email website orcid google_scholar github linkedin twitter researchgate amazon amazon_author instagram facebook youtube researchmap tayo]
    %w[en-us ja].each do |language|
      fields.each do |field|
        profile = {'name' => name, 'path' => 'current_members/alice.md', 'position_key' => 'researcher', field => value}
        document = render_profile(profile, language)
        link = document.at_css('a.people-social-link')
        refute_nil link, "#{language}: #{field}"
        prefix = field == 'email' ? 'mailto:' : field == 'github' ? 'https://github.com/' : ''
        assert_equal prefix + value, link['href']
        assert_includes link['aria-label'], name
        assert_equal name, document.at_css('.people-name').text.strip
        assert_empty document.css('[onclick], [onmouseover], [data-audit], script')
      end
    end
  end

  def test_each_new_social_link_displays_without_a_position_or_other_links
    {'instagram' => 'Instagram', 'facebook' => 'Facebook', 'youtube' => 'YouTube'}.each do |field, label|
      %w[en-us ja].each do |language|
        url = "https://example.org/#{field}?a=1&b=2"
        profile = {'name' => 'Member', 'path' => 'current_members/member.md', 'position_key' => 'researcher', field => url}
        document = render_profile(profile, language)
        assert_equal 1, document.css('a.people-social-link').length
        link = document.at_css('a.people-social-link')
        assert_equal url, link['href']
        assert_equal label, link['data-tooltip']
        expected = language == 'ja' ? "Memberの#{label}プロフィール" : "#{label} profile of Member"
        assert_equal expected, link['aria-label']
        refute_nil link.at_css(".fa-#{field}[aria-hidden=true]")
      end
    end
  end

  def test_localized_link_labels_prefer_native_names_in_japanese
    profile = {
      'name' => 'Alice Example', 'name_native' => '例 "アリス"', 'path' => 'current_members/alice.md',
      'position_key' => 'researcher', 'email' => 'alice@example.org', 'website' => 'https://example.org/',
      'github' => 'alice', 'amazon_author' => 'https://example.org/author'
    }
    ja = render_profile(profile, 'ja').css('.people-social-link')
    en = render_profile(profile, 'en-us').css('.people-social-link')
    assert_equal ['例 "アリス"にメールを送る', '例 "アリス"のWebサイト', '例 "アリス"のGitHubプロフィール',
                  '例 "アリス"のAmazon著者ページ'], ja.map { |link| link['aria-label'] }
    assert_equal ['Email Alice Example', 'Website of Alice Example', 'GitHub profile of Alice Example',
                  'Amazon author page of Alice Example'], en.map { |link| link['aria-label'] }
    assert_equal en.map { |link| link['href'] }, ja.map { |link| link['href'] }
  end

  def test_blank_links_are_omitted_and_legacy_amazon_link_takes_precedence
    profile = {'name' => 'Member', 'path' => 'current_members/member.md', 'position_key' => 'researcher',
               'github' => '  ', 'email' => '', 'website' => ''}
    assert_empty render_profile(profile, 'ja').css('.people-meta')
    profile.merge!('amazon' => 'https://example.org/legacy', 'amazon_author' => 'https://example.org/author')
    assert_equal ['https://example.org/legacy'], render_profile(profile, 'ja').css('a').map { |link| link['href'] }
  end

  def test_recruitment_placeholder_is_localized_without_exposing_future_members
    profile = {'name' => 'Your Name', 'path' => '_profiles/template/template.md', 'position_key' => 'future'}
    assert_equal 'あなたのお名前', render_profile(profile, 'ja', positions: ['future']).at_css('h2').text.strip
    assert_equal 'Your Name', render_profile(profile, 'en-us', positions: ['future']).at_css('h2').text.strip
    profile['path'] = '_profiles/current_members/future.md'
    assert_empty render_profile(profile, 'ja', positions: ['future']).css('.people-card')
  end
end
