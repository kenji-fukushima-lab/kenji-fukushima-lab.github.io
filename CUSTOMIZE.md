# Customizing the Fukushima Lab website

This is a customized lab site, not an unmodified al-folio installation. Edit
source files on `main` according to [AGENTS.md](AGENTS.md), or use the submission
forms below. The deployment workflow owns `gh-pages`; do not edit generated
files there or in `_site`. Only changes selected for a site build are deployed.

## Where content lives

```text
.
├── _config.yml                 Site URL, languages, collections, and plugins
├── _pages/en-us/               English pages
├── _pages/ja/                  Japanese pages
├── _projects/en-us/, ja/       Research project descriptions
├── _profiles/current_members/ Shared member records for both languages
├── _profiles/alumni/           Former member records
├── _profiles/template/         Profile template and recruitment placeholder
├── _posts/ja/                  Japanese blog posts
├── _scheduled/                Dated posts awaiting publication
├── _news/en-us/, ja/           Items for the separate news pages
├── _bibliography/papers.bib    Publications
├── _data/en-us/, ja/           Translated interface strings
├── _data/repositories.yml     Resource repository selection
├── assets/img/                Images, including people/ and posts/
├── assets/pdf/                Public PDFs and supplementary files
├── _layouts/, _includes/      Shared page rendering
├── _plugins/                  Build-time generators and filters
└── _sass/, assets/css/         Shared and page-specific styles
```

English (`en-us`) is the default language; Japanese (`ja`) uses `/ja/` URLs.
Polyglot can fall back to default-language content. Translate pages where both
versions are intended, and preserve `page_id`, `lang`, `lang-exclusive`, and
permalink conventions from comparable pages. Not every item needs a duplicate:
member records are shared, and the Japanese blog is the advertised blog. The
English blog page exists but is not in navigation and is marked `noindex`.

## Pages and research projects

Copy a comparable file from [\_pages](_pages) or [\_projects](_projects), then
update its front matter and content. Navigation uses `nav` and `nav_order`;
research entries are rendered under `/research/`. Check both language versions,
internal links, language switching, and search after changing a permalink.

The `page` layout applies the shared section-heading style to Markdown `##`,
`###`, and `####` headings by default; the `join` layout uses the same style.
These defaults live in [\_sass/\_base.scss](_sass/_base.scss). Nested components
retain their own heading styles. A front-matter `description` appears below the
page title; omit it when a visible subtitle is unnecessary.

Use [\_config.yml](_config.yml) for shared settings. The current public site has
`url: https://kenji-fukushima-lab.github.io` and an empty `baseurl`. The managed
server started by `npm run dev` or Compose restarts when `_config.yml` changes;
ordinary content changes rebuild through Jekyll's watcher. Wait for a successful
build before refreshing. Restart after changing plugins or dependencies.

Inherited CV and newsletter files/settings are not a guide to the lab's active
page structure. There is no current CV page. Adding `_news` entries updates the
separate news pages; the customized homepage does not include the template's
news or social-links block. Trace a setting to its layout before assuming it
changes a visible page.

## Member profiles

For a new member, use the
[registration form](https://github.com/kenji-fukushima-lab/kenji-fukushima-lab.github.io/issues/new?template=3_member_registration.yml).
It creates a PR for Kenji to approve and supports a publication date in Japan time. See the
[registration guide](docs/member-registration.md) for approval and scheduling.

For an existing member, use the
[profile update form](https://github.com/kenji-fukushima-lab/kenji-fukushima-lab.github.io/issues/new?template=2_profile_update.yml)
and [Wiki instructions](https://github.com/kenji-fukushima-lab/kenji-fukushima-lab.github.io/wiki/Profile-Update-Instructions).
The form creates a reviewable PR, not an immediate public update.

To add a member manually, copy [\_profiles/template/template.md](_profiles/template/template.md)
into `_profiles/current_members/` using a stable filename. Set the member's
`github` username for self-service updates and use full URLs for profile links
other than `github`. The issue automation normalizes supported IDs/handles;
editing Markdown directly does not run that normalization.

The people cards display populated links in the order defined in
[`_data/profile_links.yml`](_data/profile_links.yml). The `people` section of
each language's `strings.yml` supplies the labels. Japanese link labels use
`name_native` when available. Names may contain quotes. Use URL encoding for
double quotes and whitespace in links.

- Choose `position_key` from `positions` in both
  [\_data/en-us/strings.yml](_data/en-us/strings.yml) and
  [\_data/ja/strings.yml](_data/ja/strings.yml). The ordering is in each language's
  `profiles.md` page. New positions also require updating the form and its parser.
- Store photos in `assets/img/people/`; `image: people/name.jpg` is relative to
  `assets/img/`. Do not use the old `assets/images/people/` path.
- Non-template records with `position_key: future` are hidden from the current
  people list. Moving a record to `_profiles/alumni/` also removes it from that
  list; changing the position alone does not move the file.
- Keep the template record: it supplies the recruitment placeholder. Free-form
  profile body text is not rendered by the current people-card layout.

## Blog posts and scheduling

Use the [blog submission guide](docs/blog-submission.md) for the issue form,
image rules, and review process. Direct edits belong in `_posts/ja/` or
`_posts/en-us/`, with filenames such as `2026-08-31-lab-update.md` and valid YAML
front matter. English submissions are supported even though the English blog
is not currently advertised in navigation.

To omit a published post from the sitemap, set `sitemap: false` in its front
matter. A `robots` value containing `noindex` also excludes it. The post remains
public and can still appear in blog listings, feeds, and navigation.

For scheduled content, use `_scheduled/ja/` or `_scheduled/en-us/` with the same
dated filename format. A future `date` delays publication in either `_posts`
or `_scheduled`; the next successful eligible build publishes it. The daily
build is scheduled for 00:00 Japan time and may start later. Sources remain in
`_scheduled`, and missed dates are caught up. See the
[full scheduling rules](docs/WORKFLOWS.md#scheduled-posts).

Drafts and future posts committed to this public repository are still public
source, even when absent from the generated site. Do not commit embargoed or
private material. `_drafts` is not included in the normal production build.

## Publications and resource links

Current members can [add or correct a publication](https://github.com/kenji-fukushima-lab/kenji-fukushima-lab.github.io/issues/new?template=5_publication.yml).
Issue content, previews and PRs are public immediately. Use the GitHub account
on your current profile and include only public material.

- **Add** a paper by DOI and article type. Check the Crossref title, journal,
  author order and date in the PR. Supply corrections in **Citation overrides**,
  one field per line. If Crossref is unavailable or the work has no DOI, enter
  `MANUAL` and supply `title`, `author`, `journal` and `year`, plus `doi` if available.
  Each new key uses the issue number, for example `publication123`.
- **Update** by existing DOI or BibTeX key. This keeps the key and every
  unspecified field, including curated titles and author roles. To correct
  a DOI, put the current identifier in the form and the new DOI in the overrides.
  Updating does not reimport the record.
- Identify lab contributors, co-first authors, corresponding authors and equal
  contributions separately using positions such as `1, 3, last` in the final
  author order. Check the resulting names. The workflow does not infer roles.
- Optionally provide a short original English summary, a GitHub repository and
  one reusable PNG, JPEG or WebP by drag and drop. The site uses a WebP copy
  up to 960 px on its longest edge. Use `CLEAR` to reset optional fields.
  Removing a preview reference leaves existing assets intact.

For example, a manual entry in **Citation overrides** can use this format.

```text
title: Title of the paper
author: Family, Given and Surname, First
journal: Journal name
year: 2026
month: 10
```

For direct edits, add publications to [\_bibliography/papers.bib](_bibliography/papers.bib), following
nearby entries. The configured ordering is newest first. The active rendering
and supported buttons are defined in [\_layouts/bib.liquid](_layouts/bib.liquid).

- A local `pdf`, `poster`, `slides`, or `supp` filename is resolved under
  `assets/pdf/`; a full URL links to that remote file. Only upload material that
  may be redistributed publicly. Restricted access uses the separate
  [publication-access service](automation/apps-script/publication-access-request/README.md).
- Use `preprint` for a public preprint and `html` for a verified PubMed Central
  article URL. Check the PMID and DOI before adding a “Free full text” link.
  These links work without an access request.
- `abbr` metadata comes from [\_data/venues.yml](_data/venues.yml).
- `cofirst_authors` and `corresponding_authors` use names such as
  `Family, Given and Family, Given`; keep names consistent with the author list.
  Coauthor URLs and name aliases live in [\_data/coauthors.yml](_data/coauthors.yml)
  and [\_data/coauthor_aliases.yml](_data/coauthor_aliases.yml).
- `equal_contribution_authors` uses the same name format and adds the `‡` marker
  independently of the author roles used by filters and the coauthor network.
- Validate bibliography structure with `npm run checks:push`. The independent
  Link health workflow additionally checks external bibliography URLs.

## GitHub repositories on Resources

Current lab members can [request an addition, update or removal](https://github.com/kenji-fukushima-lab/kenji-fukushima-lab.github.io/issues/new?template=4_resource_request.yml)
using the GitHub account on their profile. Give the current `owner/repo` for changes
and removals. For a rename or ownership transfer, also give the new name.
Removal only unlists the project and deletes the site's overrides and local logo.

The English description and default-branch PNG path are optional. On addition,
blank fields use GitHub's About text and the standard repository icon. On update,
blank fields keep existing values. Enter `CLEAR` in either field to reset it.
The form checks the image, builds an offline copy, and creates a
[PR for Kenji's approval](docs/WORKFLOWS.md#submission-workflows).
Replacing the same PNG later requires no new request.

Repository selection is in [\_data/repositories.yml](_data/repositories.yml), with
lab-specific descriptions in [\_data/repo_about.yml](_data/repo_about.yml).
To update a program logo, replace its square PNG on the program's default
branch. [\_data/repository_logos.json](_data/repository_logos.json) maps each
listed repository to its PNG path. Update the mapping if the file moves.
Use a static PNG up to 2048 × 2048 px and 4 MiB. Deploy builds resize it to
168 × 168 px for a 56 px display on both themes.

For a new logo, also check in an offline WebP at
`assets/repository-logos/OWNER/REPO.webp`. Use the exact GitHub spelling.
Repositories without a local logo use the default repository icon.
See [automatic updates](docs/WORKFLOWS.md#repository-logos) for timing and fallback behavior.

Trusted production builds refresh the statistics rendered by both Resources
pages. Local builds use the checked-in snapshot. Cards display a dash when a
statistic is missing.

## Genome listings on Resources

Use the [genome request form](https://github.com/kenji-fukushima-lab/kenji-fukushima-lab.github.io/issues/new?template=6_genome_resource.yml)
to add or update a published assembly. Give its versioned GCA or GCF accession,
scientific name and a versioned representative sequence accession. BioProject
and CoGe IDs are optional. Pair a publication DOI or HTTPS link with a short
citation. The form checks identifier syntax and duplicates. Confirm the accession
belongs to the assembly using the NCBI link in the PR before approval.

To update, begin with the current assembly ID. Blank fields keep their values
and `CLEAR` removes optional fields. Replacing an assembly requires its new ID
and representative accession. Existing viewer IDs remain stable.

Genome assemblies and the representative sequences shown on both language
versions of Resources are listed in [\_data/genomes.yml](_data/genomes.yml).

## Styles, images, and removing content

Theme variables are in [\_sass/\_themes.scss](_sass/_themes.scss) and
[\_sass/\_variables.scss](_sass/_variables.scss). Shared styles also live in
`_sass`; page styles live in `assets/css`. Check light/dark themes, mobile
layouts, keyboard access, and contrast when changing colors or spacing.
Build-time CSS processing creates the final stylesheets; see
[production checks](docs/WORKFLOWS.md#production-and-browser-checks).

The mobile menu runs in [common.js](assets/js/common.js).
[scripts.liquid](_includes/scripts.liquid) loads jQuery and Bootstrap
JavaScript only for features that use them. When adding a widget, check its
dependencies in that template and cover the page with and without the widget
in [page_scripts_test.rb](test/page_scripts_test.rb).

Use the shared `figure.liquid` include or existing Markdown image conventions.
For two side-by-side photos in a `join` research page, use
[`project_image_pair.liquid`](_includes/project_image_pair.liquid) with `left`
and `right` filenames from `assets/img/projects/` and localized `left_alt` and
`right_alt`. Keep its `sizes` hint in sync with the column widths in `join.css`.
Responsive images are generated without upscaling; do not hand-edit `_site`
or derivative caches. Keep useful visuals inline and supply meaningful alt text.
Give images in the same folder distinct names before the extension. For
example, `plant.jpg` and `plant.png` both generate `plant-240.webp`. The build
stops if two images share an output or if a generated file matches an original.

Jekyll's exclusion key is `exclude`, not `excludes`. Add entries to the existing
list in `_config.yml` rather than replacing it. Exclusion only affects the built
site; it does not make tracked source private. When removing a page or feature,
update navigation, translations, links, generators, and route tests together.
Do not apply template-wide deletion recipes to the customized lab site.
