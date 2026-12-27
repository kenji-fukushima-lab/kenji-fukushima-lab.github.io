"""Shared input and output rules for lab members' public catalogue requests."""

from pathlib import Path
import re
import sys
from urllib.parse import urlsplit

import create_profile_update_from_issue as profiles
from create_profile_update_from_issue import InputError
from validate_papers_bib import normalize_doi


def member_fields(issue):
    login = issue["user"]["login"].lower()
    if not login or not any(
        profiles.github_login(profiles.read_profile_data(path)) == login
        for path in Path("_profiles/current_members").glob("*.md")
    ):
        raise InputError("Use the GitHub account listed on your current lab profile.")
    return profiles.parse_sections(issue["body"])


def repository_name(value):
    name = value.removeprefix("https://github.com/").removesuffix("/")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9_.-]{1,100}", name) or name.split("/")[1] in (
        ".",
        "..",
    ):
        raise InputError("Use owner/repo or https://github.com/owner/repo.")
    return name


def plain(value, field, limit=350):
    if not value.isprintable() or len(value) > limit or any(c in value for c in "<>{}\\"):
        raise InputError(f"Use plain text for {field} (up to {limit} characters, no markup).")
    return value


def doi(value):
    normalized = normalize_doi(re.sub(r"^doi:\s*", "", value, flags=re.I))
    if not re.fullmatch(r"10\.[0-9]{4,9}/[-._;()/:+A-Za-z0-9]+", normalized) or len(normalized) > 255:
        raise InputError("Enter a DOI such as 10.1234/example, or its doi.org URL.")
    return normalized


def link(value):
    if value.startswith("10.") or value.lower().startswith("doi:"):
        return "https://doi.org/" + doi(value)
    try:
        parts = urlsplit(value)
    except ValueError as exc:
        raise InputError("Invalid publication URL.") from exc
    if (
        parts.scheme != "https"
        or not re.fullmatch(r"[A-Za-z0-9.-]+\.[A-Za-z]{2,}", parts.netloc)
        or re.search(r"""[\s"'<>\\{}]""", value)
    ):
        raise InputError("Use a public HTTPS URL or a DOI for the publication.")
    return value


def run(generate):
    try:
        issue = profiles.load_issue_from_event()
        title, body, paths = generate(member_fields(issue), issue["number"])
    except InputError as exc:
        profiles.write_output("error_message", str(exc))
        sys.exit(1)
    profiles.write_output("pr_title", title)
    profiles.write_output("pr_body", body)
    profiles.write_output("add_paths", "\n".join(map(str, paths)))
