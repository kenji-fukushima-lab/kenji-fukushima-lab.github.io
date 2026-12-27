# CI, development, and publishing

`Deploy site` builds each site artifact once. UI tests, Lighthouse, deployment,
and the independent `Link health` workflow consume that artifact.

## Validation and deployment

1. **Changed paths** reads `.github/ci-paths.json` and actual page permalinks.
   Pushes to main and pull requests use the same classification. The workflow
   has no earlier `paths` filter that could silently omit a public root file or
   an Apps Script `.gs` change. Documentation, backend, and unit-test-only changes
   run fast checks without Jekyll. Changes to `tests/ui/` or `playwright.config.js`
   also build and run browser tests. Feeds and ownership files are built and
   published without scoring XML. A `VERSION`-only change publishes current
   build metadata. Changes limited to feed, sitemap, or responsive-image
   validators exercise the production output without deploying.
2. **Fast checks and production build** uses the same conservative selector as
   local checks: documentation selects Prettier, isolated unit tests select their
   runtime, and runtime/build/unknown changes select every local check. Ruby,
   Python, and ImageMagick setup follows the selected checks and build needs.
   Deployable runs refresh GitHub statistics and repository logos. The build restores caches and uses
   `npm run build` to run Jekyll, optimize CSS, and validate the public file set.
   CI also validates feeds, sitemap targets, image dimensions, and local links.
3. **UI and accessibility** tests the artifact with Playwright and axe. Every
   listed English/Japanese route is checked on the default desktop viewport.
   The CI job installs the Chromium headless shell and its system dependencies.
   Regular push and pull-request runs pair representative routes with mobile or
   dark mode; the weekly and manual runs check both modes on the extended route
   set. Target size and visible/accessibility-name agreement are explicitly tested.
4. **Lighthouse** starts with one sample per affected route on pushes and pull
   requests. When only the performance category score fails, it collects two more
   samples for that route and applies the same threshold to the median.
   Weekly and manual runs check each of their three samples individually. Global changes
   use the full baseline in the shared manifest; unknown/deleted page mappings
   also fall back to that set. A newly added member registration and its newly
   added, matching registration photo select both languages' home, People and
   research network pages if those are the only site changes. A selected Japanese
   page is measured in Japanese.
   Known contrast, link styling, target-size, and accessible-name audits are
   required independently of the category score.
5. **Deploy** publishes only after all applicable checks pass, never for pull
   requests. It verifies that the public deployment marker serves the expected
   commit. The daily run refreshes data; Sunday's UTC schedule additionally runs
   the full browser and Lighthouse suites (Monday 00:00 Japan time). Manual
   Deploy runs also select full coverage; the optional `axe_path` input can
   narrow the accessibility route sweep.
6. **Link health** starts after a successful trusted main-branch Deploy run.
   When that run produced a site artifact, it downloads the same SHA's artifact
   and checks generated HTML plus every bibliography URL, including DOI and fields not rendered on a page. It neither
   reinstalls the build toolchain nor rebuilds Jekyll. Its failures remain visible
   in a separate check and do not block publication because a third-party server
   times out. The JSON artifact retains exact statuses, including 404 and
   timeouts; do not hide them by expanding exclusions without investigation.
   A docs/backend-only run has no artifact, so its following Link health run
   skips the scan. Its green status is not a new external-link measurement.

Production artifacts are retained for one day. Failure diagnostics and link
reports are retained for seven days. A manual Link health run selects an
unexpired successful main artifact; if none exists, run Deploy first. Pull
request artifacts are never processed by the `workflow_run` job, whose token
has only read access to contents and Actions.
Concurrent superseded site/link runs are cancelled. Feature-branch pushes do
not duplicate pull-request CI.

### Repository logos

The daily Deploy run starts at 00:00 Japan time. Deployable site pushes and
manual Deploy runs also refresh both Resources pages. An upstream push takes
effect on the next successful build. No program-side workflow or token is needed.

Before Jekyll runs, `.github/scripts/fetch_repo_logos.py` downloads the public
PNG files listed in [the logo mapping](../_data/repository_logos.json) from
each repository's default branch. If a download or image check fails, it tries
the currently published WebP, then the checked-in copy. The log reports the
source used for each logo. A missing logo with no fallback stops the build.

Only the deployment checkout is updated. Visitors load the WebP files from the
lab site with a content hash in each URL. Local and pull-request builds use
the committed copies. To preview a refresh without modifying them, run
`python3 .github/scripts/fetch_repo_logos.py --output-dir tmp/preview-logos`.

### Monitoring remote CI

Use one watcher per run, polling every five minutes (300 seconds) by default:

```bash
gh run watch RUN_ID --exit-status --interval 300
```

For long-running builds and test suites, use `--interval 600` (ten minutes).
While a watcher is active, reuse its output instead of also querying
`gh run view` or `gh pr checks`. Fetch the relevant failure log after a failed
job completes. During active failure diagnosis, a shorter interval may be used
temporarily; restore the normal cadence afterward.

## Local development

See [INSTALL.md](../INSTALL.md) for the common Docker/Dev Container runtime and
native setup. Ruby 3.3.5, Node 22, and Python 3.13 are specified in version files;
keep those files, Docker stages, and CI consistent when upgrading runtimes.
The production build, browser checks, and Dependency Audit use `ubuntu-24.04`.
Before changing the runner image or Ruby version, confirm that
[ruby-builder](https://github.com/ruby/ruby-builder/releases) publishes the
matching Ubuntu x64 archive and verify the build and browser checks on the
target image.

```bash
npm ci
npm run hooks:install
docker compose up --build
```

The pre-commit hook formats staged files and protects partially staged files.
The pre-push hook selects local checks from every outgoing ref's old/new commit
pair. The selection lives in `.github/scripts/select_local_checks.py`:

| Changed paths                                                                                   | Local checks                     |
| ----------------------------------------------------------------------------------------------- | -------------------------------- |
| `AGENTS.md`, `README.md`, `CONTRIBUTING.md`, `INSTALL.md`, `LICENSE`, or Markdown under `docs/` | Formatting                       |
| Python unit-test files                                                                          | Syntax, Python tests, formatting |
| JavaScript unit-test files                                                                      | JavaScript tests, formatting     |
| Ruby unit-test files                                                                            | Ruby tests, formatting           |
| Runtime source, fixtures, dependencies, build/CI, or any unknown path                           | All seven checks                 |

`FAQ.md`, `CUSTOMIZE.md`, agent skills, and `VERSION` are not in the local
document allowlist and currently select all seven checks.

Mixed changes take the union. Renames include both paths. Missing history, new
refs, non-HEAD/tag pushes, or a dirty worktree fall back to all checks. These
validate the current worktree; remote CI independently validates the pushed
commit. Deleted or unchanged refs alone need no local suite. No successful-run
cache is used, so changed inputs cannot reuse a stale result.

Run all syntax/unit, offline bibliography, image-budget and formatting checks:

```bash
npm run checks:push
```

For a known local comparison base, including staged, unstaged and untracked
changes, run `npm run checks:push -- --base origin/main`. Inspect selection
without running checks with `python3 .github/scripts/select_local_checks.py
--base origin/main --json`. `--full` explicitly selects all checks. Required
production/browser verification for frontend or build changes is unchanged.

It does not contact bibliography websites. A Ruby installation with the locked
gems and ImageMagick is used first; otherwise the common Compose image and
persistent bundle volume run Ruby tests. Rebuild the image when Dockerfile/runtime requirements
change. Locked gems missing from an existing volume are installed without
rewriting `Gemfile.lock`. For an intentional dependency update, use
`BUNDLE_FROZEN=false bundle update <gem>` explicitly, then review the lockfile.

### Choosing verification

Run commands from the repository root after [setup](../INSTALL.md). The local
selector above is the minimum suite, not a substitute for generated-page checks:

| Change                                                             | Additional verification beyond selected local checks                                                                                                                              |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Contributor docs or agent skills                                   | Check referenced commands/paths; no site build for prose alone                                                                                                                    |
| Python, JavaScript or Ruby behavior                                | Exercise the affected regression in `tests/`, `tests/js/` or `test/`; use the existing `npm run test:unit:python`, `npm run test:unit:js`, or `npm run test:unit:ruby` entrypoint |
| Content, templates, browser assets, plugins or build configuration | Production build, generated-output validators below, affected English/Japanese pages, UI and relevant Lighthouse routes                                                           |
| `tests/ui/` or Playwright configuration                            | Production build and `npm run test:ui`                                                                                                                                            |
| Publication-access backend                                         | Local unit/digest checks and the [backend guide](../automation/apps-script/publication-access-request/README.md); live deployment is separate                                     |

For the CI route decision, pass changed repository-relative paths, one per line,
to `.github/scripts/classify_ci_changes.py --event push`. For example:

```bash
printf '%s\n' _layouts/bib.liquid | python3 .github/scripts/classify_ci_changes.py --event push
```

Include both sides of renames/deletions and new files. The output gives
`build_required`, `browser_required`, `lighthouse_required` and `lighthouse_urls`;
use those URLs for `LHCI_URL_PATHS`. To exercise the new-registration rule, pass
`git diff --no-renames --name-status` output with `--name-status` so the selector
can distinguish added files from edits. Local and CI selection are intentionally
separate: an unknown local path runs all local checks but need not build a site.
There is no configured standalone type checker or general-purpose lint suite;
Prettier checks formatting, not program behavior.

**Cost and network:** with dependencies installed, `checks:push` uses local
fixtures and skips external bibliography URLs. A missing Ruby environment may
invoke Docker and install gems. Image builds, package/browser installation,
production builds and browser audits are separate work; cold image conversion
and search indexing can take longer, and pages can load third-party resources.
External bibliography scanning, dependency audits and GitHub-statistics refresh
are not prerequisites for a documentation edit. Do not refresh real data or
submit a live publication-access request as a smoke test.

If host runtimes are unavailable, the existing Compose service can also run the
whole local suite, not just its automatic Ruby fallback. After building the image
and installing Node dependencies in the mounted checkout:

```bash
docker compose build
docker compose run --rm --no-deps jekyll npm ci
docker compose run --rm --no-deps jekyll npm run checks:push
```

These commands run at `/srv/jekyll` in the container. The first two may download
dependencies; reuse an already prepared environment. A successful suite ends with
`Selected local worktree checks passed.` and exit status zero. Missing runtimes,
packages or a Docker daemon are setup failures, not reasons to skip checks.

## Production and browser checks

With native dependencies installed, build the production output before testing.
Playwright starts a separate port-8081 server and refuses to reuse an existing server.
Stop the development watcher when building into the shared `_site` directory;
otherwise choose a separate Jekyll destination and set `SITE_DIRECTORY` for tests.
The test server checks `build-info.json` and rejects development output:

```bash
npm run build
npx playwright install chromium
npm run test:ui
npm run test:lighthouse
```

Or build with the common container and run browser tests using the host Node:

```bash
docker compose run --rm --no-deps jekyll npm run build
npx playwright install chromium
npm run test:ui
```

Local and pull-request builds use the checked-in GitHub statistics snapshot.
Deployable GitHub Actions runs refresh it for their site artifact.

Both browser commands need host Python for their HTTP servers. Playwright
serves existing `_site` output on port 8081; it does not rebuild the site.
`AXE_EXTENDED=1 npm run test:ui` runs the weekly/manual mobile and dark-mode
route sweep locally. `AXE_PATHS` still narrows the axe sweep to selected paths.
`PLAYWRIGHT_BASE_URL=http://127.0.0.1:8097` changes both the target and managed
server port. Keep the managed base URL at the server root (no path prefix).
`SITE_DIRECTORY` selects an isolated production output directory
for both Playwright and Lighthouse. Use `PLAYWRIGHT_EXTERNAL_SERVER=1` only to intentionally test a
separately managed server. An existing Chrome can be selected:

```bash
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm run test:ui
```

Lighthouse separately discovers an installed Chrome/Chromium. If needed, set
`CHROME_PATH` to its executable; installing Playwright Chromium alone does not
configure Lighthouse. For example, on macOS with Google Chrome installed:

```bash
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" npm run test:lighthouse
```

Lighthouse requires `curl` and an available port 4000 for its own loopback
server; `PLAYWRIGHT_BASE_URL` does not change that port. `LHCI_URL_PATHS` is a
comma-separated list of site paths starting with `/`, defaulting to the
`lighthouse_paths` list in `.github/ci-paths.json`.

The local Lighthouse command defaults to three individually validated samples
per path, as do weekly and manual CI runs. With `LHCI_NUMBER_OF_RUNS=1`, an
initial sample whose only error is a low performance category score triggers
two more samples for that route. The median performance score must meet the
same threshold in `.lighthouserc.cjs`. All other assertions are checked on
each sample, including LCP and resource budgets. Category scores are fractions
from 0 to 1, LCP is in milliseconds, and resource budgets use transferred bytes and request counts.
`error` assertions fail the command; `warn` assertions only print warnings.
Reports are `lighthouse-results-ci/<path-slug>-<run>.json` (`home` for `/`),
with server output in `http-server.log` in that directory. The runner replaces
previous `lighthouse-results-ci/` and `.lighthouseci/` results only after its own
server binds port 4000 and serves the production home page. If another process
owns the port, the runner stops before sending any requests.
CI uploads the original and additional samples for any run that retried,
including successful retries. Reports from a failed run are also uploaded.

To reproduce the faster push/PR coverage locally, run:

```bash
LHCI_URL_PATHS=/ja/people/ LHCI_NUMBER_OF_RUNS=1 npm run test:lighthouse
```

Build before browser checks and always run `npm run css:purge` if Jekyll was
invoked directly. `css:purge` accepts an optional positional output directory after `--` and
defaults to `_site`; it does not read `SITE_DIRECTORY`. The CSS step keeps dynamic JavaScript states and original
stylesheet ordering, then writes content-hashed variants for page families.
Run it after Jekyll. The CSS step expects a generated `index.html` and the three
base stylesheets. It treats the directory name literally and refuses to rewrite
symlinked HTML or CSS. You can rerun it on the same output. Do not edit or
commit `_site`.

### Isolated production output

Jekyll deletes files it no longer generates. Use a new or empty directory for
`npm run build`, or reuse an earlier build with its `index.html` and
`build-info.json` intact. Keep unrelated files outside the output directory.
If a build stopped before writing those files, choose a fresh destination.

With native dependencies installed, this subshell keeps output outside the
checkout and stops at the first failure. Use the same sequence inside the Compose
service if using its runtimes; container temporary output disappears on exit.

```bash
(
  set -eu
  site_check_dir=$(mktemp -d)
  trap 'rm -rf "$site_check_dir"' EXIT
  npm run build -- --destination "$site_check_dir"
  python3 .github/scripts/validate_generated_feeds.py "$site_check_dir/feed.xml" "$site_check_dir/ja/feed.xml"
  python3 .github/scripts/validate_generated_sitemap.py "$site_check_dir/sitemap.xml" "$site_check_dir" --origin https://kenji-fukushima-lab.github.io
  python3 .github/scripts/validate_responsive_images.py "$site_check_dir"
  # For changes requiring browser coverage, run these before the directory is removed:
  # SITE_DIRECTORY="$site_check_dir" npm run test:ui
  # SITE_DIRECTORY="$site_check_dir" npm run test:lighthouse
)
```

Success means Jekyll and CSS processing finish, each validator exits zero, and
production `build-info.json`, search indexes, feeds and pages were produced.
This uses normal reusable Jekyll caches but leaves `_site` untouched. Browser
reports still use `test-results/` and `lighthouse-results-ci/`; the Lighthouse
runner replaces its previous reports. CI additionally checks generated local
links with Lychee. Passing these validators alone does not claim UI, Lighthouse,
external-link or live-deployment verification.

The Atom validator checks each feed's HTTPS identity, unique article IDs
matching their links, and timezone-aware revision dates. For a nonempty feed,
`updated` must match the latest revision among its entries. The two feed
endpoints have distinct self links and share the Japanese blog's feed ID.

The sitemap validator expects one URL per generated file. For example,
`/ja/` and `/ja/index.html` refer to the same page. Use the canonical
permalink and encode spaces as `%20`. Malformed percent escapes, dot segments,
queries, and fragments fail validation.

Responsive image generation, figures, Markdown images, blog thumbnails, and
preload hints share
`_plugins/responsive_image_manifest.rb`. Descriptors use actual dimensions;
images are not upscaled, and requested widths that collapse to the same native
width share one candidate. Cache keys include
image content, conversion options and the ImageMagick version. Same-name file
replacement invalidates in-process dimension caches. Keep `.jekyll-cache` for
normal development; clearing it intentionally measures a cold build.
CI checks every local `srcset`/`imagesrcset` width against the generated file,
including derivatives not loaded in a particular browser viewport.

## Scheduled posts

Place dated Markdown in `_scheduled/en-us/` or `_scheduled/ja/`. The filename
must be `YYYY-MM-DD-title.md`; a valid ISO `date` in front matter can override
the filename's date with a timestamp or explicit offset. Naive dates use
`Asia/Tokyo`, also the site's time zone. Both the filename and any overriding
date must use a valid `YYYY-MM-DD` calendar date. An impossible date fails the
build even when the other date is valid. The override takes precedence from
the exact second it becomes due.

The single daily `Deploy site` run is scheduled for 00:00 Japan time (15:00 UTC
the previous day). GitHub may start it later. `_plugins/scheduled_posts.rb`
reads due and overdue posts through Jekyll's native publisher before feed
generation and language coordination. Push/manual builds also publish posts
whose timestamps have passed. Sources remain in
`_scheduled` after publication; edit them there, or move them to `_posts` in a
normal reviewed change. Duplicate paths across the two directories fail the build.

No workflow commits or pushes scheduled content, and no branch-protection change
or privileged publishing token is needed. This is necessary because the current
main protection does not allow direct `GITHUB_TOKEN` pushes. The manual
`schedule-posts.yml` entry point simply dispatches the full Deploy pipeline;
there is no second daily build. A missed run is caught up on the next build.

Future-dated files already in `_posts` remain excluded by Jekyll until eligible;
the feed and sitemap use those native documents and their actual permalinks.
`published: false` suppresses production publication. `_scheduled` also respects
`draft: true`. Future/draft source committed to this public repository is still
public even when it is absent from the built site.

## Submission workflows

[Member registration](member-registration.md),
[publications](../CUSTOMIZE.md#publications-and-resource-links),
[repositories](../CUSTOMIZE.md#github-repositories-on-resources) and
[genomes](../CUSTOMIZE.md#genome-listings-on-resources) use
`submission.yml`. The workflow reads open issue forms on creation, editing or
reopening. It runs trusted default-branch scripts, validates the fields and
updates a single bot PR per issue and form. Publication and Resources requests
must match a GitHub login in `_profiles/current_members/`. Only public repositories
qualify for addition or update. Removal works even if the original repository is gone.

Publication PRs may modify `_bibliography/papers.bib` and add the current
issue's `assets/img/publication_preview/submission-<number>.webp` only.
Crossref metadata is fetched on addition during submission. The generated
bibliography goes through the same validation as manual edits. Genome PRs can
modify only `_data/genomes.yml`. The merge job rejects unrelated changes and
file renames in either kind of PR.

Kenji (`kfuku52`) chooses **Review changes → Approve** on that PR.
This satisfies the existing code owner review requirement. No issue command,
second reviewer or manual merge is needed. The review starts the normal PR
build, browser and Lighthouse checks in `deploy.yml`, independently of any
initial bot PR run waiting for permission. The review run never publishes its
artifact. A separate job uses trusted default-branch code to recheck the bot,
source branch, file scope, open issue body, latest approval and exact PR head.
Edits require fresh approval. Close the issue to stop automatic merging.

The merge uses GitHub's protected merge API with the reviewed SHA. Conflicts,
unresolved conversations, failed checks and stale approvals block automatic
merging. Correct the issue and approve the updated PR or rerun a failed check
for an unchanged, approved PR after addressing the cause. The merge job
dispatches a fresh Deploy build on the default branch because a merge with
`GITHUB_TOKEN` does not start a push run. If dispatch fails after merge, run
Deploy site on `main`. Publication and Resources updates appear after a successful deployment.
New registrations also wait for `publish_on` at 00:00 Japan time. Issues, PRs
and attachments are public immediately.

Blog/profile issue forms create or update reviewable PRs using `GITHUB_TOKEN`.
The repository must allow Actions to create pull requests; this setting was
enabled when checked on 2026-08-31. See the
[blog guide](blog-submission.md) and
[profile guide](https://github.com/kenji-fukushima-lab/kenji-fukushima-lab.github.io/wiki/Profile-Update-Instructions).

Submission jobs set Checkout's `persist-credentials: false` and let the PR action
configure Git authentication from its explicit token. Checkout v6+ stores credentials
in a separate included file, which `create-pull-request` v6 does not remove; keeping
both credentials produces duplicate Authorization headers and HTTP 400 errors.
Preserve this setting when updating either action, and verify PR creation after
authentication changes. See [Checkout's credential behavior](https://github.com/actions/checkout#checkout-v6).

For blog and existing profile updates, bot-created or updated PRs can have workflows
waiting for a user with write access to select **Approve workflows to run**.
Review the diff before approving, and confirm checks ran for the current PR
revision before merging. A successful submission workflow only confirms PR
generation, not site validation or publication. See
[GitHub's workflow-trigger rules](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow#triggering-a-workflow-from-a-workflow).

## Other workflows and troubleshooting

`codeql.yml` scans code and `dependency-audit.yml` audits locked Ruby/Node
packages and the locked Python dependencies. The Ruby audit reads `Gemfile.lock`
directly, so only the audit tool is installed. The build job's `npm ci` reports
Node advisories. Its downstream Playwright and Lighthouse jobs install the same
lockfile with `--no-audit` to avoid repeat registry requests.
The publication-access Apps Script is deployed separately: see its
[deployment guide](../automation/apps-script/publication-access-request/README.md).
A GitHub push alone does not update that web app.

Preflight and deployment use shallow checkouts. Preflight fetches exact push
endpoints or enough PR history to establish the merge base; production builds
retain full history for sitemap timestamps. Missing history fails classification.
Build metadata caches persist compiled JavaScript, taxonomy decisions and sitemap
Git answers between runs. Each build saves an updated cache; it does not freeze
time-sensitive records under an immutable source-only key.

Start with `npm run checks:push`. Download `formatting-diff`,
`browser-failure-*`, `lighthouse-failure-*` or `lighthouse-retry-*` (JSON), or `link-health-*` as
appropriate. A link timeout is not evidence of a broken site build. Recheck the
remote service and distinguish transient failures from a confirmed missing URL.

## Build efficiency measurements

Cache-busting digests are shared within one site read and cleared by Jekyll's
`after_reset` hook. Watch rebuilds therefore see changed assets and edited,
added or removed `_sass` files, including replacements with preserved timestamps. Each site
owns its cache. The URL format and MD5 content hashes remain compatible.

CSS processing extracts each HTML/JavaScript file once, reusing tokens for the
global and page-family passes. Only the global pass removes unused keyframes
so component styles can reference animations defined in a shared stylesheet.
Declare animations in CSS, including those triggered by JavaScript classes.
The page-family pass retains dynamic states, translation grouping, stylesheet
ordering and content hashes. The image-budget check lets `find`
select oversized files before invoking `stat`; the byte limit is unchanged.

Reproduce measurements using fresh Jekyll output **before** CSS processing:

```bash
JEKYLL_ENV=production bundle exec jekyll build --destination tmp/perf-raw
bundle exec ruby tests/benchmarks/cache-bust.rb tmp/perf-raw
node tests/benchmarks/purge-page-css.cjs tmp/perf-raw
bash .github/scripts/check-image-budget.sh
```

The cache benchmark uses actual generated asset references, one warmup and five
measured samples. It accepts an optional saved plugin path for comparison.
The CSS benchmark uses one warmup and three measured subprocesses, copying the
same HTML/JS/CSS inputs to a fresh temporary directory each time. It reports a
SHA-256 fingerprint of every output file. Its optional second argument selects
another CSS runner; keep that runner's configuration at its expected relative
paths. Compare medians and output fingerprints with identical inputs/runtimes.

On 2026-10-15, against `ece340dfa`, the 157-page production output contained
2,925 cache-busted references. Local results were:

| Workload                                                                                | Before  | After   | Equivalence                                                      |
| --------------------------------------------------------------------------------------- | ------- | ------- | ---------------------------------------------------------------- |
| Cache-busting, Ruby 3.3.5 in the ARM64 Compose runtime                                  | 12.22 s | 0.075 s | All generated URLs have the same fingerprint                     |
| Image budget, macOS ARM64, Bash, repository images, one warmup + three samples          | 3.88 s  | 0.015 s | Same acceptance and diagnostics, including exact byte boundaries |
| CSS peak RSS, macOS ARM64, Node 22.17.0, three alternating runs with `/usr/bin/time -l` | 208 MiB | 189 MiB | All 285 HTML/JS/CSS output files have the same fingerprint       |

CSS wall-time samples overlapped; these measurements support reduced memory
use, without establishing a CSS speedup or an end-to-end/CI speedup. Shared
digest storage is bounded by the assets referenced in one build. CSS retains
page HTML and token sets while processing families, but no joined script copy.

The repository review also covered bibliography/sitemap generators, responsive
images, browser scripts, local verification, Actions and submission/backend
automation. Existing image caches, lazy external widgets, request deduplication,
single-build CI artifacts and scheduled-build sharing were retained. Repeated
BibTeX parsing took 0.11–0.14 s for six reads in a local Compose probe, so no
shared mutable bibliography cache was introduced. Git history remains available
for sitemap timestamps, and required test coverage is unchanged. Live service
latency, external-link health and remote runner timings require separate checks.

Additional caches preserve the underlying producers and formats:

- Terser keys include source content, options, compiler/wrapper hashes, Node and
  Ruby versions. Cached output is checked against its digest; compile failures
  stop the build. Watch rebuilds compare content even when timestamps match.
- Taxonomy decisions expire after 30 days, including negative results. Legacy
  boolean caches retain their actual file age on migration. API failures are
  not persisted as taxonomy decisions.
- Sitemap caches retain exact per-file Git answers. Changes in every intervening
  commit invalidate affected paths, including reverted changes and merges.
- YouTube archive data is fetched once per bilingual build and refreshed on
  each watch rebuild.

Resources renders GitHub statistics at build time. Graph data URLs use content
hashes that ignore the generation timestamp.
Crossref uses four workers and eight-second timeouts. Successful counts,
including zero, persist for 24 hours. Failures defer retries for one minute.
Selecting the Crossref sort again after that interval retries failed requests.
The badge displays a dash for a missing value and uses the same count as the
sort when a value is available. The status reports incomplete updates.
Unavailable local storage still permits in-memory caching and normal operation.
The Apps Script request handler reads date and expiry columns first, then
fetches the range of eligible records under the existing script lock.

Reproduce the additional component benchmarks against the same production data:

```bash
bundle exec ruby tests/benchmarks/terser-cache.rb tmp/perf-raw
python3 .github/scripts/serve_site.py --directory tmp/perf-raw --port 8099
# In another terminal, select an installed Chrome if needed:
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  node tests/benchmarks/network-search.cjs dd3f3eb06
```

The Terser benchmark uses one warmup and five measured samples for the same 39
static scripts and checks all compiled bytes against uncached output and the
optional built directory. On the ARM64 Compose runtime (Ruby 3.3.5, Node 22.23.2),
median compile time was 5.106 s uncached and 0.0036 s with a warm disk cache.
The network benchmark uses Chrome on macOS ARM64, a 1440×1400 viewport, one
warmup and three runs of 30 alternating searches. On the same 245-node,
2,725-edge graph, median synchronous search time fell from 16.5 to 4.9 ms
(p95 19.6 to 5.5 ms), with identical node/edge search emphasis.
Warm full-build probes made zero Terser compile calls, one Git query instead
of 31, and one YouTube request instead of two. These component measurements
do not establish an end-to-end or remote CI speedup.

The publication dashboard renders its final bars immediately; filtering does not
start another chart animation. Compare startup CPU work while checking chart
values, colors, dimensions and publication ordering with:

```bash
CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  node tests/benchmarks/publications-startup.cjs f7f7765ea
```

This uses the same served production page, a 390×844 viewport, fourfold CPU
throttling, one warmup per variant and five alternating samples. Chrome
155.0.8059.40 on macOS ARM64 measured median main-thread task time of 809 ms
before and 605 ms after; script time was 337 ms and 183 ms. All compared chart
data, colors, dimensions and publication ordering matched. This component
measurement does not predict a particular Lighthouse score on another machine.

## Audit regression coverage

CI treats moves as deletion plus addition so both old and new paths affect build
selection. The classifier reads Git's quoted filenames, including Japanese names,
from both `git diff --name-status` and `git ls-files`. Root visitor HTML receives
browser and Lighthouse checks. Changes to either 404 page run the Playwright
and accessibility tests without scoring the error page in Lighthouse.
XML, robots.txt, and `google<hex>.html` ownership files retain lightweight validation.
Selected Lighthouse URLs are also added to the default axe route sweep.

Production builds reject developer documents and test output with
`.github/scripts/validate_site_artifact.py`. Direct Jekyll/container builds should
run this command on their output too. The normal `npm run build` and CI already do.

Link health retains its failure status and original JSON. Its job summary groups
unique failing URLs by domain and separates timeouts from HTTP errors. Cached
errors sharing a timeout URL count once as a timeout. A trusted-branch cache
preserves the first and last observed failure time across runs; cache expiry
starts a new observation period. An absent URL is removed from this history,
without claiming it returned HTTP 200. Diagnostics do not change the scan's
exclusions or pass/fail rules.
