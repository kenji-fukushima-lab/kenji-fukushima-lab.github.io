#!/usr/bin/env python3
"""Prepare a new member profile for Kenji to approve on the generated PR."""

from __future__ import annotations

import datetime
import json
import os
import pathlib
import re
import sys
import tempfile
import traceback

SCRIPT_DIR = pathlib.Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import create_profile_update_from_issue as profiles

PUBLICATION_DATE_TITLE = "公開希望日 / Publication Date (YYYY-MM-DD, Asia/Tokyo)"
APPROVER = "kfuku52"


def load_submission() -> dict:
    if os.environ.get("GITHUB_EVENT_NAME") != "issues":
        raise profiles.InputError("Registration requires an issue form.")
    payload = json.loads(pathlib.Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf-8"))
    issue = payload.get("issue", {})
    if payload.get("action") not in ("opened", "edited", "reopened") or issue.get("state") != "open" or "pull_request" in issue:
        raise profiles.InputError("Registration requires an open issue.")
    return issue


def publication_date(sections: dict[str, str]) -> str:
    value = sections.get(PUBLICATION_DATE_TITLE, "").strip()
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise profiles.InputError("Publication date is required in YYYY-MM-DD format (Asia/Tokyo).")
    try:
        datetime.date.fromisoformat(value)
    except ValueError as exc:
        raise profiles.InputError("Publication date must be a valid calendar date.") from exc
    return value


def main() -> int:
    issue = load_submission()
    sections = profiles.parse_sections(issue.get("body", ""))
    publish_on = publication_date(sections)
    author = issue["user"]["login"]
    updates = profiles.extract_updates(sections, author, author.lower() in profiles.MAINTAINERS)
    if not updates.get("name"):
        raise profiles.InputError("Name is required for a new member.")
    if updates.get("position_key") not in profiles.POSITION_KEYS - {"future", "alumni"}:
        raise profiles.InputError("Choose the new member's role; future and alumni are not registration roles.")
    username = updates.get("github", "")
    if not username or not profiles.GITHUB_USERNAME_PATTERN.fullmatch(username):
        raise profiles.InputError("A valid GitHub username is required for member registration.")
    updates["github"] = username
    photo_source = profiles.extract_profile_photo_source(sections)
    profile_path = profiles.PROFILES_ROOT / "current_members" / f"{username.lower()}.md"
    if profile_path.exists() or profiles.github_login_in_use(username):
        raise profiles.InputError("This member already has a profile. Use the profile update form instead.")

    # Reuse the established member schema and attachment checks. Submitted values
    # cannot set the publication approval or select an arbitrary file path.
    paths = [profile_path.relative_to(profiles.REPO_ROOT).as_posix()]
    warnings = []
    updates.update({
        "publish_on": publish_on,
        "registration_issue": str(issue["number"]),
        # Proposed post-merge metadata. The approval itself is the GitHub PR review.
        "registration_approved_by": APPROVER,
    })

    template = profiles.PROFILES_ROOT / "template" / "template.md"
    profile_path.parent.mkdir(parents=True, exist_ok=True)
    # A failed photo must not leave a readable, partially generated member record.
    # Stage on the same filesystem so the final rename is atomic.
    with tempfile.TemporaryDirectory(prefix=".member-registration-", dir=profile_path.parent) as directory:
        staged_profile = pathlib.Path(directory) / profile_path.name
        staged_profile.write_text(template.read_text(encoding="utf-8"), encoding="utf-8")
        profiles.apply_updates(staged_profile, updates)

        if photo_source:
            asset, image, warnings, _changed = profiles.save_profile_photo_attachment(
                staged_profile, updates, photo_source[0]
            )
            profiles.apply_updates(staged_profile, {"image": image})
            paths.append(asset)
        staged_profile.replace(profile_path)

    body = (
        f"Register the GitHub account `{username}` on the members page.\n\n"
        f"- Earliest website publication: **{publish_on} (Asia/Tokyo)**\n"
        f"- Profile: `{paths[0]}`\n\n"
        "The proposed approver field takes effect only after approval and merge. "
        "The issue, PR and attachments are public immediately."
    )
    if warnings:
        body += "\n\nAttachment processing:\n" + "\n".join(f"- {warning}" for warning in warnings)
    for key, value in {
        "generated_profile": paths[0],
        "add_paths": "\n".join(paths),
        "pr_title": f"Register member {username} for publication on {publish_on}",
        "pr_body": body,
    }.items():
        profiles.write_output(key, value)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except profiles.InputError as exc:
        profiles.write_output("error_message", str(exc))
        print(str(exc), file=sys.stderr)
        sys.exit(1)
    except Exception:
        profiles.write_output("error_message", "Registration failed. Check the workflow logs or contact Kenji.")
        traceback.print_exc()
        sys.exit(1)
