import importlib.util
import pathlib
import sys
import tempfile
import unittest


SCRIPT = pathlib.Path(__file__).parents[1] / ".github" / "scripts" / "validate_generated_feeds.py"
SPEC = importlib.util.spec_from_file_location("validate_generated_feeds", SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


VALID_FEED = b"""<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <link href="https://example.test/feed.xml" rel="self" type="application/atom+xml" />
  <id>https://example.test/feed.xml</id>
  <updated>2026-10-01T15:00:00Z</updated>
  <entry>
    <title>New post</title>
    <link href="https://example.test/blog/new-post/" rel="alternate" type="text/html" />
    <id>https://example.test/blog/new-post/</id>
    <updated>2026-10-02T00:00:00+09:00</updated>
  </entry>
</feed>
"""
VALID_ENTRY = VALID_FEED[VALID_FEED.index(b"<entry>"):VALID_FEED.index(b"</feed>")]


class GeneratedFeedValidationTest(unittest.TestCase):
    def validate(self, content):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory) / "feed.xml"
            path.write_bytes(content)
            return MODULE.validate_feed(path)

    def test_accepts_a_well_formed_atom_feed(self):
        self.assertEqual([], self.validate(VALID_FEED))

    def test_accepts_empty_localized_feed_with_shared_identity_and_own_self_link(self):
        empty = VALID_FEED.split(b"<entry>")[0] + b"</feed>"
        localized = empty.replace(b'/feed.xml"', b'/ja/feed.xml"')
        self.assertEqual([], self.validate(localized))

    def test_requires_a_feed_identifier_even_when_the_self_link_is_valid(self):
        errors = self.validate(VALID_FEED.replace(b"<id>https://example.test/feed.xml</id>", b""))
        self.assertEqual(1, len(errors))
        self.assertIn("feed id", errors[0])

    def test_requires_one_stable_id_per_entry(self):
        identity = b"<id>https://example.test/blog/new-post/</id>"
        for value in (b"", identity * 2, b"<id>https://example.test/blog/other/</id>"):
            with self.subTest(value=value):
                errors = self.validate(VALID_FEED.replace(identity, value))
                self.assertEqual(1, len(errors))
                self.assertIn("entry 1", errors[0])
                self.assertIn("id", errors[0])

    def test_rejects_duplicate_articles_within_one_feed(self):
        errors = self.validate(VALID_FEED.replace(b"</feed>", VALID_ENTRY + b"</feed>"))
        self.assertEqual(1, len(errors))
        self.assertIn("entry 2", errors[0])
        self.assertIn("duplicate", errors[0])

    def test_feed_tracks_the_latest_revision_even_when_it_is_not_the_first_entry(self):
        revised = VALID_ENTRY.replace(b"new-post", b"older-post").replace(b"2026-10-02", b"2026-10-03")
        stale = VALID_FEED.replace(b"</feed>", revised + b"</feed>")
        errors = self.validate(stale)
        self.assertEqual(1, len(errors))
        self.assertIn("latest", errors[0])
        self.assertEqual([], self.validate(stale.replace(b"2026-10-01", b"2026-10-02")))

    def test_rejects_missing_ambiguous_and_invalid_revision_times(self):
        for time in (b"2026-10-01T15:00:00Z", b"2026-10-02T00:00:00+09:00"):
            element = b"<updated>" + time + b"</updated>"
            for value in (b"", element * 2, b"<updated>2026-10-01T15:00:00</updated>", b"<updated>2026-02-30T00:00:00Z</updated>"):
                with self.subTest(time=time, value=value):
                    errors = self.validate(VALID_FEED.replace(element, value))
                    self.assertEqual(1, len(errors))
                    self.assertIn("updated", errors[0])

    def test_reports_unsupported_xml_encodings(self):
        for encoding in (b"unknown-encoding", b"UTF-7"):
            with self.subTest(encoding=encoding):
                errors = self.validate(VALID_FEED.replace(b"utf-8", encoding))
                self.assertEqual(1, len(errors))
                self.assertIn("invalid XML", errors[0])

    def test_requires_an_absolute_https_self_link(self):
        for href in (b"", b"/feed.xml", b"http://example.test/feed.xml"):
            with self.subTest(href=href):
                errors = self.validate(VALID_FEED.replace(b"https://example.test/feed.xml", href, 1))
                self.assertEqual(1, len(errors))
                self.assertIn("invalid self URL", errors[0])

    def test_reports_malformed_alternate_links_without_aborting_validation(self):
        for href in (b"https://[bad/", b"https://:443/", b"https://example.test:bad/", b"https://example.test/two words/"):
            with self.subTest(href=href):
                errors = self.validate(VALID_FEED.replace(b"https://example.test/blog/new-post/", href, 1))
                self.assertEqual(1, len(errors))
                self.assertIn("entry 1 has an invalid alternate URL", errors[0])

    def test_rejects_the_unclosed_link_regression(self):
        malformed = VALID_FEED.replace(
            b'rel="self" type="application/atom+xml" />',
            b'rel="self" type="application/atom+xml">',
        )

        errors = self.validate(malformed)

        self.assertEqual(1, len(errors))
        self.assertIn("invalid XML", errors[0])

    def test_requires_one_alternate_link_per_entry(self):
        missing = VALID_FEED.replace(
            b'<link href="https://example.test/blog/new-post/" rel="alternate" type="text/html" />',
            b"",
        )

        errors = self.validate(missing)

        self.assertEqual(1, len(errors))
        self.assertIn("exactly one alternate link", errors[0])


if __name__ == "__main__":
    unittest.main()
