#!/usr/bin/env python3
"""Prepare a single Resources listing change in a clean submission checkout."""

import json
from pathlib import Path
import re
import sys

import create_profile_update_from_issue as profiles
import fetch_repo_logos as logos
from fetch_repo_stats import REPOSITORY_LINE, fetch_repository, parse_repositories

ACTION = "掲載操作 / Resource action"
REPOSITORY = "対象リポジトリ / Repository"
NEW_NAME = "移転・改名後のリポジトリ / New repository name"
DESCRIPTION = "英語の説明 / English description"
LOGO = "ロゴのパス / Logo path"
ACTIONS = {"追加 / Add": "Add", "変更 / Update": "Update", "削除 / Remove": "Remove"}
LIST = Path("_data/repositories.yml")
ABOUT = Path("_data/repo_about.yml")
SOURCES = Path("_data/repository_logos.json")
InputError = profiles.InputError


def repository_name(value):
    name = value.removeprefix("https://github.com/").removesuffix("/")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}", name) or name.split("/")[1] in (".", ".."):
        raise InputError("Use owner/repo or https://github.com/owner/repo.")
    return name


def public_repository(name):
    try:
        data = fetch_repository(name)  # Unauthenticated: only public repositories are eligible.
    except RuntimeError as exc:
        raise InputError("Cannot read this public GitHub repository. Check the name or retry later.") from exc
    canonical = data.get("full_name", "")
    if data.get("private") is not False or canonical.lower() != name.lower():
        raise InputError("Enter the current public repository name. For a transfer or rename, fill in New repository name.")
    return repository_name(canonical)


def update_description(old, new, description):
    # Each override is a single, quoted YAML entry. Preserve unrelated rows,
    # including their order, quoting and any inline comments.
    lines = ABOUT.read_text(encoding="utf-8").splitlines(keepends=True)
    prefix = f'"{old}":'
    index = next((i for i, line in enumerate(lines) if line.startswith(prefix)), len(lines))
    if new is None or description.upper() == "CLEAR":
        del lines[index:index + 1]
    elif description:
        lines[index:index + 1] = [f'"{new}": {json.dumps(description, ensure_ascii=False)}\n']
    elif index < len(lines):
        lines[index] = f'"{new}":' + lines[index][len(prefix):]
    return "".join(lines)


def generate(issue):
    login = issue["user"]["login"].lower()
    if not login or not any(
        profiles.github_login(profiles.read_profile_data(path)) == login
        for path in Path("_profiles/current_members").glob("*.md")
    ):
        raise InputError("Use the GitHub account listed on your current lab profile.")

    fields = profiles.parse_sections(issue["body"])
    action = ACTIONS.get(fields.get(ACTION))
    if not action:
        raise InputError("Choose Add, Update or Remove.")
    requested = repository_name(fields.get(REPOSITORY, ""))
    rename = fields.get(NEW_NAME, "")
    description = fields.get(DESCRIPTION, "")
    logo = fields.get(LOGO, "")
    if (action != "Update" and rename) or (action == "Remove" and (logo or description)):
        raise InputError("New repository name is only for updates. Leave all optional fields blank for removal.")
    if description and (not description.isprintable() or len(description) > 350):
        raise InputError("Use one line of up to 350 characters for the description.")
    if logo and logo.upper() != "CLEAR" and not logos.valid_logo_path(logo):
        raise InputError("Use a relative PNG path from the repository root, such as docs/assets/logo-square.png.")

    listed = {name.lower(): name for name in parse_repositories(LIST)}
    old = listed.get(requested.lower())
    if old and action == "Add":
        raise InputError("Already listed. Choose Update to make changes.")
    if not old and action != "Add":
        raise InputError("Use the currently listed owner/repo for an update or removal.")
    if action == "Remove" and len(listed) == 1:
        raise InputError("The site requires at least one listed repository.")
    # A removed repository may no longer exist, even on GitHub.
    new = None if action == "Remove" else public_repository(repository_name(rename) if rename else requested)
    if new and listed.get(new.lower()) not in (None, old):
        raise InputError("The destination repository is already listed.")

    sources = logos.logo_sources()
    previous = sources.pop(old, None)
    path = (logo or previous) if new and logo.upper() != "CLEAR" else None
    changes = {}
    if path:
        sources[new] = path
        if old != new or logo:
            try:
                changes[logos.LOGOS / f"{new}.webp"] = logos.fetch_logo(new, path)
            except logos.IMAGE_ERRORS as exc:
                raise InputError("Cannot load this path on the default branch as a static square PNG (max 2048 px, 4 MiB).") from exc
    if previous and (not path or old != new):
        changes[logos.LOGOS / f"{old}.webp"] = None
    if previous != path or (path and old != new):
        ordered = dict(sorted(sources.items(), key=lambda pair: pair[0].lower()))
        changes[SOURCES] = (json.dumps(ordered, ensure_ascii=False, indent=2) + "\n").encode()

    if old != new:
        rows = LIST.read_text(encoding="utf-8").splitlines(keepends=True)
        if old:
            for i, row in enumerate(rows):
                item = REPOSITORY_LINE.fullmatch(row.strip())
                if item and item.group(2) == old:
                    rows[i] = row.replace(old, new, 1) if new else ""
                    break
        else:
            rows.append(f"  - {new}\n")
        changes[LIST] = "".join(rows).encode()
    if description or old != new:
        changes[ABOUT] = update_description(old, new, description).encode()

    paths = []
    for file, data in changes.items():
        if data is None:
            file.unlink()
        elif not file.exists() or data != file.read_bytes():
            file.parent.mkdir(parents=True, exist_ok=True)
            file.write_bytes(data)
        else:
            continue
        paths.append(str(file))
    if not paths:
        raise InputError("No listing change detected. Enter a new value or CLEAR to reset an optional field.")
    return f"{action} {old or new} on Resources", paths


def main():
    issue = profiles.load_issue_from_event()
    title, paths = generate(issue)
    profiles.write_output("pr_title", title)
    profiles.write_output("add_paths", "\n".join(paths))
    profiles.write_output("pr_body", f"{title}. Check the listing and logo changes in Files changed.")


if __name__ == "__main__":
    try:
        main()
    except InputError as exc:
        profiles.write_output("error_message", str(exc))
        sys.exit(1)
