"""Prepare a public genome listing without changing existing viewer anchors."""

from pathlib import Path
import re

import yaml

from catalog_submission import InputError, link, plain, run

GENOMES = Path("_data/genomes.yml")
ACTION = "ゲノムの操作 / Genome action"
ASSEMBLY = "アセンブリ / Assembly ID"
REPLACEMENT = "更新後のアセンブリ / Replacement assembly ID"
FIELDS = {
    "species": "学名 / Scientific name",
    "sequence": "ビューア用の代表配列 / Representative sequence accession",
    "bioproject": "BioProject",
    "coge": "CoGe Genome ID",
    "publication_url": "関連論文 / Publication DOI or URL",
    "publication_citation": "引用表記 / Short citation",
}
PATTERNS = {
    "assembly": r"GC[AF]_[0-9]{9}\.[1-9][0-9]*",
    "sequence": r"(?!GC[AF]_)(?:NZ_)?[A-Z]{1,6}_?[0-9]{5,12}\.[1-9][0-9]*",
    "bioproject": r"PRJ[A-Z]{2}[1-9][0-9]*",
    "coge": r"[1-9][0-9]{0,12}",
}


def identifier(field, value):
    if not re.fullmatch(PATTERNS[field], value.upper()):
        raise InputError(f"Check the {field} identifier. Assembly and sequence accessions must include the version.")
    return value.upper()


def generate(fields, number):
    action = {"追加 / Add": "Add", "更新 / Update": "Update"}.get(fields.get(ACTION))
    if not action:
        raise InputError("Choose Add or Update.")
    current = identifier("assembly", fields.get(ASSEMBLY, ""))
    replacement = fields.get(REPLACEMENT, "")
    if replacement and (action != "Update" or not fields.get(FIELDS["sequence"])):
        raise InputError("A replacement assembly requires Update and its representative sequence accession.")
    assembly = identifier("assembly", replacement) if replacement else current

    data = yaml.safe_load(GENOMES.read_text(encoding="utf-8"))
    existing = [item for item in data if item["assembly"] == current]
    if action == "Update" and len(existing) != 1:
        raise InputError("Enter the exact assembly and version currently listed on Resources.")
    if action == "Add":
        viewer_id = assembly.lower().replace("_", "-").replace(".", "-")
        item = {"id": viewer_id}
    else:
        item = existing[0]
    if any(other is not item and (other["assembly"] == assembly or other["id"] == item["id"]) for other in data):
        raise InputError("Assembly or viewer already listed. Use Update for a new version.")

    before = item.copy()
    item["assembly"] = assembly
    for field, label in FIELDS.items():
        value = fields.get(label, "")
        if not value:
            continue
        if value.upper() == "CLEAR":
            item.pop(field, None)
            if field == "publication_url":
                item.pop("publication_citation", None)
        elif field in PATTERNS:
            item[field] = identifier(field, value)
            if field == "coge":
                item[field] = int(value)
        elif field == "publication_url":
            item[field] = link(value)
        else:
            item[field] = plain(value, field, 180)
    if not item.get("species") or not item.get("sequence"):
        raise InputError("A scientific name and representative sequence accession are required.")
    if bool(item.get("publication_url")) != bool(item.get("publication_citation")):
        raise InputError("Supply both a publication link and a short citation, or CLEAR the link.")
    if item == before:
        raise InputError("No genome listing change detected.")
    if action == "Add":
        data.append(item)

    GENOMES.write_text(yaml.safe_dump(data, sort_keys=False, allow_unicode=True, width=4096), encoding="utf-8")
    title = f"{action} genome {assembly} on Resources"
    body = f"[NCBI assembly](https://www.ncbi.nlm.nih.gov/datasets/genome/{assembly}/) · Viewer accession `{item['sequence']}`"
    return title, body, [GENOMES]


if __name__ == "__main__":
    run(generate)
