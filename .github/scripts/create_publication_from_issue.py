"""Build a bibliography patch from a lab member's public issue form."""

import html
import http.client
import io
import json
from pathlib import Path
import re
from urllib.parse import quote
import urllib.request

from PIL import Image, ImageOps

import create_blog_post_from_issue as attachments
import create_profile_update_from_issue as profiles
import validate_papers_bib as bib
from catalog_submission import InputError, doi, link, plain, repository_name, run

PAPERS = Path("_bibliography/papers.bib")
PREVIEWS = Path("assets/img/publication_preview")
ACTION = "論文の操作 / Publication action"
IDENTIFIER = "論文の識別子 / DOI or existing key"
TYPE = "論文種別 / Article type"
METADATA = "書誌情報の補足・訂正 / Citation overrides"
PREVIEW = "プレビュー画像 / Preview image"
CODE = "関連リポジトリ / GitHub repository"
SUMMARY = "英語の要旨 / English summary"
ROLES = {
    "highlight": "ラボ在籍時に貢献した著者 / Lab contributors",
    "cofirst_authors": "共筆頭著者 / Co-first authors",
    "corresponding_authors": "責任著者 / Corresponding authors",
    "equal_contribution_authors": "同等貢献著者 / Equal contributions",
}
TYPES = {
    "original",
    "preprint",
    "review",
    "opinion",
    "news & views",
    "primer",
    "species spotlight",
    "dispatch",
    "book chapter",
}
MONTHS = "jan feb mar apr may jun jul aug sep oct nov dec".split()
REQUIRED = {"title", "author", "journal", "year"}
OPTIONAL = {"volume", "number", "pages", "month", "pmid", "url", "preprint", "html", "doi"}


def lookup(identifier):
    request = urllib.request.Request(
        "https://api.crossref.org/works/" + quote(identifier, safe="/"),
        headers={
            "Accept": "application/json",
            "User-Agent": "FukushimaLabWebsite/1.0 (https://kenji-fukushima-lab.github.io/)",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=20) as response:
            work = json.loads(response.read(2_000_000))["message"]
        if work["DOI"].lower() != identifier.lower():
            raise ValueError("DOI mismatch")
        names = []
        for author in work.get("author", []):
            name = ", ".join(filter(None, [author.get("family") or author.get("name"), author.get("given")]))
            if not name:
                raise ValueError("missing author")
            names.append(name)
        result = {
            "title": (work.get("title") or [""])[0],
            "author": " and ".join(names),
            "journal": (work.get("container-title") or [(work.get("institution") or [{}])[0].get("name")])[0],
            "volume": work.get("volume"),
            "number": work.get("issue"),
            "pages": work.get("page") or work.get("article-number"),
        }
        date = (work.get("published") or work.get("published-online") or work.get("issued") or {}).get(
            "date-parts", [[]]
        )[0]
        if date:
            result["year"] = str(date[0])
            if len(date) > 1:
                result["month"] = str(date[1])
        return {key: " ".join(html.unescape(str(value)).split()) for key, value in result.items() if value}
    except (OSError, http.client.HTTPException, ValueError, KeyError, TypeError, AttributeError, IndexError) as exc:
        raise InputError(
            "Cannot verify this DOI with Crossref. Check it, retry later, or use MANUAL with a full citation and doi."
        ) from exc


def overrides(raw):
    result = {}
    for line in raw.splitlines():
        if not line.strip():
            continue
        key, _, value = line.partition(":")
        key, value = key.strip().lower(), value.strip()
        if key not in REQUIRED | OPTIONAL or key in result or not value:
            raise InputError("Use one supported citation field per line, e.g. year: 2026. Do not repeat fields.")
        if value.upper() == "CLEAR" and key in REQUIRED:
            raise InputError("Title, author, journal and year cannot be cleared.")
        result[key] = "" if value.upper() == "CLEAR" else value
    return result


def citation_value(key, value):
    if not value:
        return ""
    if key == "doi":
        return doi(value)
    if key in ("url", "preprint", "html"):
        url = link(value)
        if key == "html" and not re.fullmatch(r"https://pmc\.ncbi\.nlm\.nih\.gov/articles/PMC[0-9]+/?", url):
            raise InputError("Use the PubMed Central article URL for html.")
        return url
    if key == "year" and not re.fullmatch(r"[12][0-9]{3}", value):
        raise InputError("Use a four-digit publication year.")
    if key == "month":
        if not re.fullmatch(r"0?[1-9]|1[012]", value):
            raise InputError("Month must be a number from 1 to 12.")
        return MONTHS[int(value) - 1]
    if key == "pmid" and not re.fullmatch(r"[1-9][0-9]*", value):
        raise InputError("Use only the digits of the PubMed ID.")
    if key == "title":
        # Preserve scientific italics, never insert arbitrary publisher HTML.
        value = re.sub(r"<(/?)(?:jats:)?(?:i|italic)>", r"<\1i>", value, flags=re.I)
        plain(value.replace("<i>", "").replace("</i>", ""), key, 2000)
        if value.count("<i>") != value.count("</i>"):
            raise InputError("Check the italic tags in the title.")
        return value
    return plain(value, key, 20000 if key == "author" else 500)


def role_names(value, authors):
    if value.upper() == "CLEAR":
        return ""
    positions = set()
    for part in value.split(","):
        part = part.strip().lower()
        if part == "last":
            part = str(len(authors))
        if not re.fullmatch(r"[1-9][0-9]{0,4}", part) or int(part) > len(authors):
            raise InputError(f"Specify authors by position (1 to {len(authors)}, comma-separated) or last.")
        positions.add(int(part))
    return " and ".join(authors[i - 1] for i in sorted(positions))


def preview_bytes(raw):
    try:
        source = profiles.extract_attached_image(raw)
        if not source:
            raise InputError("Missing preview")
        data, _ = attachments.download_attachment(source[0])
        with Image.open(io.BytesIO(data), formats=["PNG", "JPEG", "WEBP"]) as image:
            if image.is_animated or image.width * image.height > 36_000_000:
                raise InputError("Invalid dimensions")
            image.thumbnail((960, 960), Image.Resampling.LANCZOS)
            preview = ImageOps.exif_transpose(image).convert("RGBA")
        preview.info.clear()
        out = io.BytesIO()
        preview.save(out, format="WEBP", quality=85)
        if out.tell() > 900_000:
            raise InputError("Oversized preview")
        return out.getvalue()
    except (
        OSError,
        ValueError,
        SyntaxError,
        http.client.HTTPException,
        Image.DecompressionBombError,
        InputError,
        attachments.InputError,
    ) as exc:
        raise InputError(
            "Drag and drop one static PNG, JPEG or WebP preview into the issue. Check its size and availability."
        ) from exc


def patch_entry(source, entry, key, changes):
    def field(name, value):
        rendered = value if name == "month" else "{" + value + "}"
        return f"    {name} = {rendered},\n"

    if not entry:
        rows = "".join(field(k, v) for k, v in changes.items() if v)
        return f"@article{{{key},\n{rows}}}\n\n" + source

    # Preserve other records and the existing raw BibTeX, including formatting,
    # custom fields and LaTeX escapes. Only replace explicitly edited rows.
    header = re.search(r"^@\w+\{" + re.escape(key) + r",\s*?\n", source, re.M)
    if not header:
        raise InputError("This entry needs manual BibTeX editing.")
    end = bib.find_matching_brace(source, source.index("{", header.start()))
    body = source[header.end() : end]
    extra = []
    for name, value in changes.items():
        if entry.fields.get(name, "") == value:
            continue
        row = field(name, value) if value else ""
        if name in entry.fields:
            pattern = rf"^[ \t]*{name}[ \t]*=[^\n]*\n"
            body, count = re.subn(pattern, lambda _: row, body, flags=re.M)
            if count != 1:
                raise InputError("This field needs manual BibTeX editing.")
        else:
            extra.append(row)
    return source[: header.end()] + "".join(extra) + body + source[end:]


def generate(fields, number):
    source = PAPERS.read_text(encoding="utf-8")
    entries = bib.parse_bib_entries(source)
    operation = fields.get(ACTION)
    identifier = fields.get(IDENTIFIER, "")
    kind = fields.get(TYPE, "")
    manual = overrides(fields.get(METADATA, ""))
    by_doi = {bib.normalize_doi(e.fields["doi"]).lower(): e for e in entries if e.fields.get("doi")}
    changes = {}
    entry = None
    if operation == "追加 / Add":
        action = "Add"
        key = f"publication{number}"
        if kind not in TYPES:
            raise InputError("Select an article type for a new publication.")
        changes["article_type"] = kind
        if identifier.upper() != "MANUAL":
            normalized = doi(identifier)
            if normalized.lower() in by_doi:
                raise InputError("DOI already listed. Use Update.")
            if "doi" in manual:
                raise InputError("For additions, enter the DOI once in the DOI field.")
            changes["doi"] = normalized
            changes.update(lookup(normalized))
        changes.update({"dimensions": "true", "altmetric": "true"})
    elif operation == "修正 / Update":
        action = "Update"
        entry = next((e for e in entries if e.key == identifier), None) or by_doi.get(doi(identifier).lower())
        if not entry:
            raise InputError("No existing entry matches this DOI or BibTeX key.")
        key = entry.key
        if kind and kind != "変更なし / Keep current":
            if kind not in TYPES:
                raise InputError("Choose an article type from the list.")
            changes["article_type"] = kind
    else:
        raise InputError("Choose Add or Update.")

    changes.update(manual)
    for name in (REQUIRED | OPTIONAL).intersection(changes):
        changes[name] = citation_value(name, changes[name])
    proposed = {**(entry.fields if entry else {}), **changes}
    if not entry and any(not proposed.get(k) for k in REQUIRED):
        raise InputError("Supply missing title, author, journal or year in Citation overrides.")
    if proposed.get("doi") and by_doi.get(bib.normalize_doi(proposed["doi"]).lower()) not in (None, entry):
        raise InputError("Another publication already has this DOI.")
    # Check manual entries without a DOI against the existing bibliography too.
    if not entry:

        def signature(record):
            title = re.sub(r"</?i>", "", record["title"])
            return " ".join(title.casefold().split()), record["year"], record["article_type"].lower()

        if any(signature(e.fields) == signature(proposed) for e in entries):
            raise InputError("Same title, year and article type already listed. Check for a duplicate.")
    authors = [name.strip() for name in proposed["author"].split(" and ")]
    for name, label in ROLES.items():
        if fields.get(label):
            changes[name] = role_names(fields[label], authors)
        elif entry and "author" in manual and entry.fields.get(name):
            if not set(entry.fields[name].split(" and ")).issubset(authors):
                raise InputError(f"Check {label} against the revised author list or enter CLEAR.")
    if fields.get(CODE):
        changes["code"] = (
            "" if fields[CODE].upper() == "CLEAR" else "https://github.com/" + repository_name(fields[CODE])
        )
    if fields.get(SUMMARY):
        summary = " ".join(fields[SUMMARY].split())
        changes["abstract"] = "" if summary.upper() == "CLEAR" else plain(summary, "summary", 6000)

    image = PREVIEWS / f"submission-{number}.webp"
    preview = fields.get(PREVIEW, "")
    if preview:
        changes["preview"] = "" if preview.upper() == "CLEAR" else image.name
    candidate = patch_entry(source, entry, key, changes)
    if candidate == source:
        raise InputError("No publication changes detected.")
    try:
        parsed = bib.parse_bib_entries(candidate)
    except ValueError as exc:
        raise InputError("The proposed citation could not be parsed.") from exc
    if len(parsed) != len(entries) + (entry is None) or any(
        check(parsed).errors for check in (bib.validate_required_fields, bib.validate_duplicates, bib.validate_dois)
    ):
        raise InputError("Check required fields, DOI and duplicate entries.")
    paths = [PAPERS]
    if changes.get("preview"):
        if image.exists():
            raise InputError("This issue already has a published preview. Submit a new correction.")
        data = preview_bytes(preview)
        image.parent.mkdir(parents=True, exist_ok=True)
        image.write_bytes(data)
        paths.append(image)
    PAPERS.write_text(candidate, encoding="utf-8")
    reference = bib.normalize_doi(proposed.get("doi", "")) or key
    title = f"{action} paper {reference}"
    body = f"Check the citation and author roles in `{PAPERS}` (key `{key}`)."
    if proposed.get("doi"):
        body += f"\n\nDOI: https://doi.org/{bib.normalize_doi(proposed['doi'])}"
    return title, body, paths


if __name__ == "__main__":
    run(generate)
