# frozen_string_literal: true

require 'minitest/autorun'
require 'fileutils'
require 'ostruct'
require 'tmpdir'

require_relative '../_plugins/lab-stats'

class LabStatsGeneratorTest < Minitest::Test
  def setup
    @generator = LabStats::Generator.new
  end

  def test_count_active_members_excludes_template_profile
    profiles = OpenStruct.new(
      docs: [
        build_profile('_profiles/current_members/kenji_fukushima.md', 'Kenji Fukushima', 'professor'),
        build_profile('_profiles/current_members/jiawei_li.md', 'Jiawei Li', 'student'),
        build_profile('_profiles/template/template.md', 'Your Name', 'future'),
        build_profile('_profiles/alumni/former_member.md', 'Former Member', 'alumni'),
        build_profile('_profiles/current_members/former_member.md', 'Recently Departed Member', 'alumni')
      ]
    )
    site = OpenStruct.new(collections: { 'profiles' => profiles })

    assert_equal 2, @generator.send(:count_active_members, site)
  end

  def test_counts_only_bibliographic_entries_and_preserves_site_time
    Dir.mktmpdir do |source|
      directory = File.join(source, '_bibliography')
      FileUtils.mkdir_p(directory)
      File.write(File.join(directory, 'papers.bib'), <<~BIB)
        @string{journal_name = "Journal"}
        @article{example, title = {Example}, journal = journal_name, year = {2026}}
      BIB
      now = Time.new(2026, 1, 1, 0, 0, 0, '+09:00')
      site = OpenStruct.new(
        source: source, time: now, config: {}, collections: {}, data: {}
      )

      @generator.generate(site)

      assert_equal 1, site.data.dig('lab_stats', 'publications_total')
      assert_equal '2025-12-31T15:00:00Z', site.data.dig('lab_stats', 'generated_at')
      assert_equal 9 * 60 * 60, now.utc_offset
    end
  end

  private

  def build_profile(relative_path, name, position_key)
    OpenStruct.new(
      relative_path: relative_path,
      data: {
        'name' => name,
        'position_key' => position_key
      }
    )
  end
end
