import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest import mock

import yaml
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
with mock.patch.object(sys, "path", [str(ROOT / ".github/scripts"), *sys.path]):
    import catalog_submission as catalog
    import create_genome_from_issue as genome
    import create_publication_from_issue as paper


def form_fields(template, values, login="LabMember"):
    form = yaml.safe_load((ROOT / ".github/ISSUE_TEMPLATE" / f"{template}.yml").read_text())
    body = "\r\n\r\n".join(
        f"### {item['attributes']['label']}\r\n\r\n{values.get(item['id'], '_No response_')}"
        for item in form["body"]
        if "id" in item
    )
    return catalog.member_fields({"user": {"login": login}, "body": body})


class CatalogTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(directory.name)
        path = Path("_profiles/current_members/member.md")
        path.parent.mkdir(parents=True)
        path.write_text("---\ngithub: labmember # account\n---\n")


class MembershipTest(CatalogTest):
    def test_forms_reject_unlisted_accounts(self):
        for template in ("5_publication", "6_genome_resource"):
            with self.assertRaisesRegex(catalog.InputError, "current lab profile"):
                form_fields(template, {}, "other")


class GenomeTest(CatalogTest):
    def setUp(self):
        super().setUp()
        genome.GENOMES.parent.mkdir()
        self.original = (ROOT / genome.GENOMES).read_text()
        genome.GENOMES.write_text(self.original)
        self.add = dict(
            action="追加 / Add", assembly="GCF_123456789.2", species="Example species", sequence="NC_123456.2"
        )

    def submit(self, **values):
        return genome.generate(form_fields("6_genome_resource", values), 45)

    def read(self):
        return yaml.safe_load(genome.GENOMES.read_text())

    def test_add_update_and_reset_with_stable_viewer(self):
        _, _, paths = self.submit(
            **self.add, bioproject="PRJDB1234", coge="12345", publication="10.1234/example", citation="Authors (2026)"
        )
        self.assertEqual(paths, [genome.GENOMES])
        row = self.read()[-1]
        self.assertEqual(row["publication_url"], "https://doi.org/10.1234/example")
        self.assertEqual(row["bioproject"], "PRJDB1234")
        self.assertEqual(row["coge"], 12345)
        self.assertRegex(row["id"], r"^[a-z0-9-]+$")
        self.submit(
            action="更新 / Update",
            assembly=row["assembly"],
            new_assembly="GCF_123456789.3",
            sequence="NC_123456.3",
            publication="CLEAR",
            coge="CLEAR",
        )
        rows = self.read()
        self.assertEqual(rows[:-1], yaml.safe_load(self.original))
        self.assertEqual(
            rows[-1],
            dict(
                id=row["id"],
                assembly="GCF_123456789.3",
                species=row["species"],
                sequence="NC_123456.3",
                bioproject="PRJDB1234",
            ),
        )

    def test_invalid_accessions_missing_fields_markup_and_duplicates_leave_file_untouched(self):
        old = self.read()[0]["assembly"]
        for change in [
            {"assembly": old},
            {"assembly": "GCF_123456789"},
            {"sequence": ""},
            {"sequence": "NC_1234.1&x=1"},
            {"sequence": old},
            {"species": "<script>x</script>"},
            {"bioproject": "foo"},
            {"coge": "2.5"},
            {"publication": "javascript:alert(1)", "citation": "Test"},
            {"publication": "https://example.org/test"},
            {"citation": "Missing URL"},
            {"new_assembly": "GCF_123456789.3"},
            {"action": "更新 / Update"},
            {"action": "更新 / Update", "assembly": old, "new_assembly": "GCF_123456789.3", "sequence": ""},
            {"action": "更新 / Update", "assembly": old, "new_assembly": self.read()[1]["assembly"]},
        ]:
            with self.subTest(change=change), self.assertRaises(catalog.InputError):
                self.submit(**{**self.add, **change})
        self.assertEqual(genome.GENOMES.read_text(), self.original)


class PublicationTest(CatalogTest):
    def setUp(self):
        super().setUp()
        paper.PAPERS.parent.mkdir()
        self.original = """@article{kept,
    title = {Existing <i>title</i>},
    author = {Smith, Alex and Doe, Pat},
    corresponding_authors = {Doe, Pat},
    journal = {Journal},
    year = {2025},
    doi = {https://doi.org/10.1234/Old},
    article_type = {review},
    note = {Preserve this field},
}
"""
        paper.PAPERS.write_text(self.original)
        self.add = dict(action="追加 / Add", identifier="https://doi.org/10.1234/new", article_type="original")
        self.work = {
            "DOI": "10.1234/NEW",
            "title": ["A study of\n <i>Example</i>"],
            "author": [{"family": "Example", "given": "Alice"}, {"family": "Sample", "given": "Jo"}],
            "container-title": ["Example journal"],
            "published": {"date-parts": [[2026, 3]]},
            "issue": "2",
            "volume": "4",
            "page": "33-45",
        }
        opener = mock.patch.object(
            paper.urllib.request,
            "urlopen",
            side_effect=lambda *args, **kwargs: io.BytesIO(json.dumps({"message": self.work}).encode()),
        )
        self.opener = opener.start()
        self.addCleanup(opener.stop)

    def submit(self, **values):
        return paper.generate(form_fields("5_publication", values), 45)

    def read(self):
        return paper.bib.parse_bib_entries(paper.PAPERS.read_text())

    def test_doi_import_author_positions_links_and_github_image(self):
        image = io.BytesIO()
        Image.new("RGB", (1000, 500), "navy").save(image, "PNG")
        with mock.patch.object(paper.attachments, "download_attachment", return_value=(image.getvalue(), "image/png")):
            _, _, paths = self.submit(
                **self.add,
                highlight="last",
                cofirst="1,2",
                corresponding="2",
                equal="1, 2",
                code="https://github.com/lab/tool",
                metadata="pages: 1-20\npreprint: 10.1234/preprint\npmid: 123",
                abstract="Our own\nsummary.",
                preview="![plot](https://github.com/user-attachments/assets/test)",
            )
        self.assertEqual(self.opener.call_args.args[0].full_url, "https://api.crossref.org/works/10.1234/new")
        self.assertTrue(paper.PAPERS.read_text().endswith(self.original))
        new = self.read()[0]
        self.assertEqual(new.key, "publication45")
        for key, value in {
            "doi": "10.1234/new",
            "month": "mar",
            "year": "2026",
            "title": "A study of <i>Example</i>",
            "author": "Example, Alice and Sample, Jo",
            "highlight": "Sample, Jo",
            "corresponding_authors": "Sample, Jo",
            "cofirst_authors": "Example, Alice and Sample, Jo",
            "equal_contribution_authors": "Example, Alice and Sample, Jo",
            "code": "https://github.com/lab/tool",
            "pages": "1-20",
            "preprint": "https://doi.org/10.1234/preprint",
            "pmid": "123",
            "abstract": "Our own summary.",
            "preview": "submission-45.webp",
        }.items():
            self.assertEqual(new.fields[key], value, key)
        self.assertEqual(paths, [paper.PAPERS, paper.PREVIEWS / "submission-45.webp"])
        with Image.open(paths[1]) as preview:
            self.assertEqual(preview.format, "WEBP")
            self.assertEqual(preview.size, (960, 480))

    def test_update_preserves_key_and_untouched_fields_without_crossref(self):
        self.submit(
            action="修正 / Update",
            identifier="10.1234/old",
            article_type="変更なし / Keep current",
            metadata="year: 2026\nmonth: 1",
            corresponding="CLEAR",
            code="lab/tool",
        )
        self.submit(action="修正 / Update", identifier="kept", code="CLEAR", equal="1, last")
        self.opener.assert_not_called()
        item = self.read()[0]
        self.assertEqual(item.key, "kept")
        self.assertEqual(item.fields["year"], "2026")
        self.assertNotIn("corresponding_authors", item.fields)
        self.assertNotIn("code", item.fields)
        self.assertIn("    note = {Preserve this field},", paper.PAPERS.read_text())
        self.assertIn("    title = {Existing <i>title</i>},", paper.PAPERS.read_text())
        self.assertEqual(item.fields["equal_contribution_authors"], item.fields["author"])

    def test_manual_citation_and_duplicate_detection(self):
        manual = dict(
            action="追加 / Add",
            identifier="MANUAL",
            article_type="preprint",
            metadata="title: A title\nauthor: Example, Alex\njournal: bioRxiv\nyear: 2025",
        )
        self.submit(**manual)
        self.assertEqual(self.read()[0].fields["journal"], "bioRxiv")
        with self.assertRaisesRegex(catalog.InputError, "Same title"):
            self.submit(**manual)
        self.opener.assert_not_called()

    def test_rejects_duplicate_mismatched_and_invalid_metadata_without_writing(self):
        for change in [
            {"identifier": "10.1234/OLD"},
            {"identifier": "https://example.org/10.1234/untrusted"},
            {"identifier": "10.1234/mismatch"},
            {"identifier": "MANUAL"},
            {"cofirst": "0"},
            {"corresponding": "3"},
            {"equal": "text"},
            {"metadata": "pages: x}, title = {extra"},
            {"metadata": "url: javascript:alert(1)"},
            {"metadata": "year: 2025\nyear: 2026"},
            {"metadata": "html: https://example.com/"},
            {"metadata": "title: <script>bad</script>"},
            {"abstract": "{% include foo %}"},
            {"code": "../tool"},
            {"preview": "![test](https://example.org/image.png)"},
            {"action": "修正 / Update", "identifier": "kept", "metadata": "author: One, New"},
        ]:
            with self.subTest(change=change), self.assertRaises(catalog.InputError):
                self.submit(**{**self.add, **change})
        self.assertEqual(paper.PAPERS.read_text(), self.original)
        self.assertFalse(paper.PREVIEWS.exists())

    def test_crossref_failure_is_actionable_and_other_metadata_is_not_imported(self):
        self.opener.side_effect = TimeoutError()
        with self.assertRaisesRegex(catalog.InputError, "MANUAL"):
            self.submit(**self.add)
        self.assertEqual(paper.PAPERS.read_text(), self.original)
