<!-- BEGIN KF AGENT POLICY: source=https://github.com/kfuku52/kf-agent-policy; version=15; sha256=5b1ab97e403fd5da6de89933816e78c124a0d6d6cfc52d395f8639cf4d33824d -->
# Common agent policy

Repository-specific instructions refine or override these defaults.

## Goal and deliverables

Identify the requested outcome, deliverables and observable acceptance criteria.
Use relevant examples and contracts to choose a check that could fail. For a review,
investigation or plan, deliver that analysis. For implementation, keep working
through verification within the authorized scope. Resolve routine choices
without asking for approval of intermediate steps.

## Execution and verification

- Choose the simplest approach that meets the criteria. For long work, check
  progress against them and resume unfinished items after interruptions.
- Exercise affected behavior in the actual target. Use the repository's checks
  for the change and phase. On failure, diagnose the cause, correct it within
  scope and rerun affected checks. Change approach if progress stalls. Never
  weaken checks or hide errors to get a pass.
- If a decision, permission or dependency blocks one part, finish independent
  work. Verify the outcome of an uncertain external write before retrying.
  Stop at verified completion, an explicit limit or a concrete blocker
  with no authorized way forward.
- Finish by checking each deliverable and reviewing the diff. Report results,
  evidence and any unmet criteria, including skipped checks and blockers.

## Document editing

In Word and similar editors, use the application's default user name for new
tracked changes and comments, with configured initials as-is where supported,
unless explicitly directed otherwise. Never guess missing values or use the
assistant's name as a fallback. Preserve attribution for the original creator
and existing reviewers. Verify attribution in the saved document.

## Repository constraints

- Inspect the worktree and preserve unrelated edits. Keep the task branch or
  use the default branch for new work unless directed otherwise.
- Preserve public APIs, formats and saved data unless a breaking change is
  authorized. Update affected consumers, tests and docs together.
- Validate at trust boundaries and after relevant mutation. Reuse internal
  guarantees. Add runtime checks for concrete failure modes or requirements.
  Keep one-off audits out of normal runs.
- Require demonstrated incompatibility for library pins or upper bounds.
  Keep reproducibility locks separate.

Use the matching skill in `.agents/skills/` for the work in scope.

| Work | Skill | Acceptance |
| --- | --- | --- |
| GitHub push or release | `prepare-github-push` | Version bumped for push, protections and scope preserved |
| Software performance | `benchmark-performance` | Comparable measurements and equivalent results |
| GitHub Actions | `optimize-github-actions` | Required coverage retained, no untrusted PR code on self-hosted runners |
<!-- END KF AGENT POLICY -->

# Repository-specific policy

- Direct pushes by Kenji Fukushima (`kfuku52`) to this repository's default
  branch are permitted when the user requests a commit and push. A GitHub
  notice that such a push bypassed a pull-request-only rule is expected and is
  not by itself a blocker. This exception does not authorize force pushes,
  branch-protection or ruleset changes, or bypasses for any other actor.

## Start here

- Use [CONTRIBUTING.md](CONTRIBUTING.md) for contributions, [INSTALL.md](INSTALL.md)
  for setup and [WORKFLOWS](docs/WORKFLOWS.md#local-development) for checks.
  Run commands from the repository root.
- This is a bilingual Jekyll website, not a scientific analysis pipeline.
  [CUSTOMIZE.md](CUSTOMIZE.md) maps content and its conventions. Rendering starts
  in `_layouts/` and `_includes/`; `_plugins/` owns build-time behavior;
  `assets/js/` and `_sass/` own browser behavior and styling.
- For repeatable change validation, use
  [.agents/skills/validate-site-change/SKILL.md](.agents/skills/validate-site-change/SKILL.md).
  Use `prepare-github-push` additionally when delivery is requested.

## Run and verify

- Select the checked-in Ruby, Node and Python versions; follow INSTALL for
  `bundle install`, `npm ci`, Python requirements and ImageMagick. Use `npm run dev`
  or `docker compose up --build` for the managed development server.
- `npm run checks:push -- --base origin/main` selects local checks for a known
  base plus uncommitted changes; `npm run checks:push` runs the full local suite.
  The [change-to-check guide](docs/WORKFLOWS.md#choosing-verification) specifies
  when production/browser checks are also needed and how to run without host runtimes.
- Formatting is `npm run prettier`; format only edited files with
  `npx prettier path/to/file --write`. There is no separate configured type-check
  or general lint command. Python syntax checks are part of `checks:push`.
- `npm run build` produces production `_site`; `npm run test:ui` and
  `npm run test:lighthouse` consume it. Use the documented isolated-build recipe
  when a development watcher or existing output must be preserved.
- For remote CI use one watcher and follow the
  [monitoring intervals](docs/WORKFLOWS.md#monitoring-remote-ci).

## Preserve site contracts

- Preserve bilingual `page_id`, `lang`, permalinks and shared member records;
  English is the default and Japanese uses `/ja/`. Preserve BibTeX keys and
  publication metadata rather than inferring changes to research claims.
  Scheduling uses `Asia/Tokyo`; see WORKFLOWS before changing publication dates.
- Do not hand-edit `_site`, `gh-pages`, generated image/CSS/search caches,
  `node_modules`, or `vendor`. `_data/repo_stats.json` is refreshed by trusted CI;
  do not refresh it incidentally during validation. Leave `.claude/settings.local.json`
  and other user-specific settings alone.
- The publication-access backend has its own
  [deployment and compatibility guide](automation/apps-script/publication-access-request/README.md).
  Preserve its endpoint and private properties/logs; a GitHub push does not deploy it.
- Deploy through the checked GitHub Actions workflow. Use `npm run checks:push`
  for local validation.
- Before delivery, review the diff and report checks actually run, checks omitted
  and why, and remaining failures. Bump root `VERSION` for a push (the existing
  site release sequence); do not synchronize unrelated package/backend versions.
