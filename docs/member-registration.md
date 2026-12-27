# New member registration

Members who have agreed to join the lab can submit their information through the
[new member form](https://github.com/kenji-fukushima-lab/kenji-fukushima-lab.github.io/issues/new?template=3_member_registration.yml).
Name, role, GitHub username, and the earliest website publication date are required.
The date is `YYYY-MM-DD` in `Asia/Tokyo`; other fields and a photo are optional.
Enter the submitting account's username explicitly. Only Kenji can submit another
account's identity. Kenji uses the application to invite the member to the private
`kflab` repository; no separate email of GitHub account details is needed.
Existing members use the separate
[profile update form](https://github.com/kenji-fukushima-lab/kenji-fukushima-lab.github.io/issues/new?template=2_profile_update.yml).

The issue and attachments are public immediately. The requested date controls
website listing, not visibility in GitHub. Include only information that may be public.

## Approval and publication

1. Submit the issue. The bot creates a PR and links it in the issue. Fix any
   validation errors by editing the issue body. This updates the same PR.
2. Kenji (`kfuku52`) selects **Files changed → Review changes → Approve**
   and submits the review. This is the only approval needed. An issue comment
   cannot approve the PR.
3. The [submission workflow](WORKFLOWS.md#submission-workflows) checks the site
   and merges the approved revision automatically. If the issue or PR changes,
   review and approve the updated PR.
4. The first successful build after merge on or after the requested date publishes
   the profile. A date in the past is caught up by the next build. The daily
   Deploy run is scheduled for 00:00 Japan time and may start later.

## Stored data and scheduling

Registration creates `_profiles/current_members/<github-username>.md` from the
existing profile template and normalizes link fields using the existing updater.
It refuses existing filenames. Registration and profile updates reject GitHub
usernames already assigned to another member, including alumni. The comparison
ignores case and surrounding spaces.

Optional photos use the existing attachment validation, conversion, and image
budget under `assets/img/people/`.
The first photo uses `member-registration-<issue>-<github-username>.<extension>`
whether submitted at registration or later through the profile update form.
The first upload rejects an existing registration asset and preserves the default
image and other members' photos. Invalid photos leave the member record unchanged,
including any name or link edits submitted at the same time. Registration installs
the completed profile with one atomic rename.

The PR proposes `publish_on`, `registration_issue` and the fixed post-merge field
`registration_approved_by: kfuku52`. GitHub records the approval on the PR and
the squash commit links to that review. Existing profiles with a historical
`registration_approval_comment` remain valid.
The build rejects invalid or missing registration dates, hides registrations whose
approver is not `kfuku52`, and excludes future profiles before language coordination
and generators. The member list, homepage count, coauthor profile lookup, and search
therefore all use the same eligible records. Sources and uploaded assets in GitHub
remain public before the website publication date.

Manually maintained profiles without registration metadata keep their current
behavior. A reviewed manual profile can optionally use `publish_on` for scheduling.
Scheduled `draft: true` or `published: false` profiles stay excluded. Sources remain
in place; no date-triggered commits or file moves are needed.

Run `npm run checks:push -- --base origin/main` after changes. Focused regressions
are in `tests/test_create_member_registration_from_issue.py`,
`tests/js/submission.test.js`, and `test/scheduled_profiles_test.rb`;
use the documented production/browser checks
for the updated joining guide and member pages. Live GitHub event behavior requires
these files to be on the default branch.
