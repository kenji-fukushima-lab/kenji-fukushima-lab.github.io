# frozen_string_literal: true

require 'fileutils'
require 'jekyll'
require 'jekyll-imagemagick'
require 'minitest/autorun'
require 'ostruct'
require 'tmpdir'
require_relative '../_plugins/imagemagick_guard'
require_relative '../_plugins/responsive_images'

class ResponsiveImagesTest < Minitest::Test
  def test_liquid_and_rendered_html_resolve_the_same_image_without_confusing_plus_and_space
    Dir.mktmpdir('responsive-paths') do |dir|
      folder = File.join(dir, 'assets/img')
      FileUtils.mkdir_p(folder)
      system('convert', '-size', '110x52', 'xc:white', File.join(folder, 'A+B.png'), exception: true)
      system('convert', '-size', '190x52', 'xc:blue', File.join(folder, 'A B.png'), exception: true)
      site = image_site(dir, baseurl: '/lab')
      Dir.chdir(dir) { JekyllImagemagick::ImageGenerator.new.generate(site) }

      [
        ['A+B', 'A+B', 110], ['A%2BB', 'A%2BB', 110],
        ['A B', 'A%20B', 190], ['A%20B', 'A%20B', 190]
      ].each do |name, encoded, width|
        src = "/lab/assets/img/#{name}.png?v=1#photo"
        path = "/assets/img/#{encoded}-240.webp"
        candidate = { 'path' => path, 'width' => width }
        assert_equal [candidate], ResponsiveImageManifest.for_source(site, src)
        derivative = File.join(site.dest, CGI.unescapeURIComponent(path))
        assert_equal [width, 52], ResponsiveImageManifest.dimensions(derivative)

        item = OpenStruct.new(output_ext: '.html', site: site, output: %(<img src="#{src}">))
        ResponsiveImages.enhance(item)
        image = Nokogiri::HTML::DocumentFragment.parse(item.output).at_css('img')
        assert_equal width.to_s, image['width']
        assert_equal "/lab#{path} #{width}w", image['srcset']
      end
    end
  end

  def test_small_images_have_one_honest_candidate_in_generation_and_html
    Dir.mktmpdir('responsive-images') do |dir|
      image = File.join(dir, 'assets/img/small.png')
      FileUtils.mkdir_p(File.dirname(image))
      system('convert', '-size', '200x287', 'xc:white', image, exception: true)
      site = image_site(dir)
      Dir.chdir(dir) { JekyllImagemagick::ImageGenerator.new.generate(site) }
      assert_equal ['small-240.webp'], Dir[File.join(site.dest, 'assets/img/*.webp')].map { |path| File.basename(path) }
      assert_equal [200, 287], ResponsiveImageManifest.dimensions(File.join(site.dest, 'assets/img/small-240.webp'))

      template = Liquid::Template.parse(File.read(File.expand_path('../_includes/figure.liquid', __dir__)))
      output = template.render!({ 'include' => { 'path' => '/assets/img/small.png', 'alt' => 'Small image' } }, registers: { site: site })
      assert_includes output, '/assets/img/small-240.webp 200w'
      refute_includes output, 'small-480.webp'
      item = OpenStruct.new(output_ext: '.html', site: site, output: '<img src="/assets/img/small.png" alt="Small image">')
      ResponsiveImages.enhance(item)
      assert_includes item.output, '/assets/img/small-240.webp 200w'

      timestamp = File.mtime(image)
      system('convert', '-size', '400x100', 'xc:blue', image, exception: true)
      File.utime(timestamp, timestamp, image)
      assert_equal [400, 100], ResponsiveImages.image_dimensions(image)
      Dir.chdir(dir) { JekyllImagemagick::ImageGenerator.new.generate(site) }
      assert_equal [240, 60], ResponsiveImageManifest.dimensions(File.join(site.dest, 'assets/img/small-240.webp'))
    end
  end

  def test_widths_do_not_duplicate_an_exact_native_size
    assert_equal [240, 480], ResponsiveImageManifest.requested_widths(480, [240, 480, 640])
    assert_equal [240, 480, 640], ResponsiveImageManifest.requested_widths(1000, [240, 480, 640])
  end

  def test_conflicting_image_destinations_fail_before_writing_any_derivative
    ['plant.jpg', 'plant-240.webp'].each do |other|
      Dir.mktmpdir('image-conflict') do |dir|
        folder = File.join(dir, 'assets/img')
        FileUtils.mkdir_p(folder)
        system('convert', '-size', '320x100', 'xc:white', File.join(folder, 'first.png'), exception: true)
        system('convert', '-size', '320x100', 'xc:green', File.join(folder, 'plant.png'), exception: true)
        system('convert', '-size', '320x100', 'xc:blue', File.join(folder, other), exception: true)
        site = image_site(dir)
        error = assert_raises(Jekyll::Errors::FatalException) do
          Dir.chdir(dir) { JekyllImagemagick::ImageGenerator.new.generate(site) }
        end
        assert_includes error.message, 'assets/img/plant-240.webp'
        assert_includes error.message, 'assets/img/plant.png'
        assert_includes error.message, "assets/img/#{other}"
        assert_empty Dir.glob(File.join(site.dest, '**/*.webp'))
      end
    end
  end

  def test_matching_filenames_in_different_folders_have_separate_derivatives
    Dir.mktmpdir('separate-images') do |dir|
      site = image_site(dir)
      %w[posts people].each do |folder|
        path = File.join(dir, 'assets/img', folder, 'plant.png')
        FileUtils.mkdir_p(File.dirname(path))
        system('convert', '-size', '110x52', 'xc:green', path, exception: true)
      end
      Dir.chdir(dir) { JekyllImagemagick::ImageGenerator.new.generate(site) }
      %w[posts people].each do |folder|
        assert File.file?(File.join(site.dest, 'assets/img', folder, 'plant-240.webp'))
      end
    end
  end

  def test_failed_conversion_cannot_reuse_or_cache_a_stale_derivative
    Dir.mktmpdir('failed-image-conversion') do |dir|
      input = File.join(dir, 'source.png')
      output = File.join(dir, 'source-240.webp')
      system('convert', '-size', '300x200', 'xc:white', input, exception: true)
      File.write(output, 'stale output from an earlier build')
      Dir.chdir(dir) do
        error = assert_raises(Jekyll::Errors::FatalException) do
          JekyllImagemagick::ImageConvert.run(input, output, '-invalid-image-option', 240, '')
        end
        assert_includes error.message, 'Image conversion failed'
        refute File.exist?(output)
        assert_empty Dir[File.join(dir, '.jekyll-cache/imagemagick/*.webp')]
      end
    end
  end

  private

  def image_site(dir, baseurl: '')
    Jekyll::Site.new(Jekyll.configuration(
      'source' => dir, 'destination' => File.join(dir, '_site'), 'plugins_dir' => [], 'plugins' => [], 'baseurl' => baseurl,
      'imagemagick' => { 'enabled' => true, 'input_directories' => ['assets/img/'], 'input_formats' => %w[.png .jpg .webp],
                        'output_formats' => { 'webp' => '-quality 80' }, 'widths' => [240, 480, 640] }
    ))
  end
end
