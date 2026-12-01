# frozen_string_literal: true

require 'jekyll'
require 'bibtex'
require_relative 'publication-bibliography'
require 'time'

module LabStats
  class Generator < Jekyll::Generator
    safe true
    priority :low

    def generate(site)
      now = site.time || Time.now
      site.data['lab_stats'] = {
        'generated_at' => now.getutc.iso8601,
        'publications_total' => count_publications(site),
        'active_members' => count_active_members(site),
        'github_repositories' => count_github_repositories(site)
      }
    rescue StandardError => e
      Jekyll.logger.warn('Lab stats:', e.message)
      site.data['lab_stats'] = {
        'generated_at' => Time.now.utc.iso8601,
        'publications_total' => 0,
        'publications_this_year' => 0,
        'active_members' => 0,
        'github_repositories' => 0,
        'error' => e.message
      }
    end

    private

    def count_publications(site)
      bib_file = site.config.dig('scholar', 'bibliography').to_s
      bib_file = 'papers.bib' if bib_file.empty?

      path_from_config = File.join(site.source, '_bibliography', bib_file)
      fallback_path = File.join(site.source, '_bibliography', 'papers.bib')
      bib_path = File.file?(path_from_config) ? path_from_config : fallback_path

      return 0 unless File.file?(bib_path)

      PublicationBibliography.read(site, bib_path).entries.size
    end

    def count_active_members(site)
      profiles_collection = site.collections['profiles']
      return 0 unless profiles_collection

      profiles_collection.docs.count do |profile|
        relative_path = profile.relative_path.to_s
        position_key = profile.data['position_key'].to_s.strip
        name = profile.data['name'].to_s.strip

        next false if name.empty?
        next false if %w[future alumni].include?(position_key)
        next false unless relative_path.include?('/current_members/')

        true
      end
    end

    def count_github_repositories(site)
      repositories = site.data.dig('repositories', 'github_repos')
      return 0 unless repositories.is_a?(Array)

      repositories.size
    end
  end
end
