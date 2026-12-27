import importlib.util
from pathlib import Path
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / '.github/scripts/summarize_link_health.py'
SPEC = importlib.util.spec_from_file_location('links', SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class LinkSummaryTest(unittest.TestCase):
    def test_timeout_wins_over_duplicate_cached_errors_and_keeps_first_date(self):
        url = 'https://example.test/a'
        report = {'error_map': {'a.html': [{'url': url, 'status': {'text': 'Error (cached)'}}],
                                'b.html': [{'url': url, 'status': {'text': 'Error (cached)'}}]},
                  'timeout_map': {'a.html': [{'url': url, 'status': {'text': 'Timeout'}}]}}
        result = MODULE.summarize(report, {url: {'first_failed': 'first'}, 'removed': {}}, 'last')
        self.assertEqual([url], list(result))
        self.assertEqual('timeout', result[url]['category'])
        self.assertEqual('first', result[url]['first_failed'])
        self.assertEqual('last', result[url]['last_failed'])
        self.assertEqual(['a.html', 'b.html'], result[url]['sources'])
        self.assertIn('1 unique failing URL (timeout=1)', MODULE.markdown(result))

    def test_http_failures_are_distinct_from_unclassified_errors(self):
        report = {'error_map': {'a': [{'url': 'https://example.test/missing', 'status': {'text': '404 Not Found'}}]}}
        result = MODULE.summarize(report, {}, 'today')
        self.assertEqual('http_error', next(iter(result.values()))['category'])

    def test_counts_unique_urls_per_http_status_including_cached_failures(self):
        missing = 'https://example.test/missing'
        busy = 'https://example.test/busy'
        cached = {'url': busy, 'status': {'code': 503, 'text': 'Error (cached)'}}
        report = {'error_map': {
            'a': [cached, {'url': missing, 'status': {'text': '404 Not Found'}}],
            'b': [cached, {'url': busy, 'status': {'text': 'Server returned HTTP/2 503'}}],
        }}
        old = {busy: {'first_failed': 'earlier', 'statuses': ['old failure']}}
        history = MODULE.summarize(report, old, 'today')
        self.assertEqual(['503'], history[busy]['http_codes'])
        self.assertEqual(['404'], history[missing]['http_codes'])
        summary = MODULE.markdown(history)
        self.assertIn('| 404 | 1 |', summary)
        self.assertIn('| 503 | 1 |', summary)
        self.assertIn(f'| <{busy}> | http_error | 503 | earlier | today |', summary)

    def test_conflicting_codes_and_timeout_preserve_each_observation(self):
        url = 'https://example.test/a'
        report = {'error_map': {'a': [{'url': url, 'status': {'code': code}} for code in ('503', 404)]},
                  'timeout_map': {'b': [{'url': url, 'status': {'text': 'Timeout'}}]}}
        history = MODULE.summarize(report, {}, 'today')
        self.assertEqual('timeout', history[url]['category'])
        self.assertEqual(['404', '503'], history[url]['http_codes'])
        self.assertIn('1 unique failing URL (timeout=1)', MODULE.markdown(history))

    def test_http_statuses_are_not_inferred_from_ports_paths_or_durations(self):
        for status, category in (
            ({'text': 'Connection refused at example.test:443'}, 'error'),
            ({'text': 'Error loading https://example.test/404.html'}, 'error'),
            ({'text': 'Aborted after 500 ms'}, 'error'),
            ({'code': 200, 'text': 'Missing fragment'}, 'error'),
            ({'code': 410, 'text': 'Gone'}, 'http_error'),
            ({'text': 'Server returned HTTP/2 503'}, 'http_error'),
            ({'text': 'Status code: 404'}, 'http_error'),
        ):
            with self.subTest(status=status):
                url = 'https://example.test/link'
                result = MODULE.summarize({'error_map': {'a': [{'url': url, 'status': status}]}}, {}, 'today')
                self.assertEqual(category, result[url]['category'])

    def test_summary_groups_by_domain_without_merging_individual_urls(self):
        urls = ['https://EXAMPLE.test:443/a', 'https://example.test/b', 'https://sub.example.test/c']
        report = {'error_map': {'a': [{'url': url, 'status': {'text': '404 Not Found'}} for url in urls]}}
        summary = MODULE.markdown(MODULE.summarize(report, {}, 'today'))
        self.assertIn('| example.test | 2 |', summary)
        self.assertIn('| sub.example.test | 1 |', summary)
        for url in urls:
            self.assertIn(f'<{url}>', summary)

    def test_clean_report_has_no_empty_diagnostic_tables(self):
        summary = MODULE.markdown({})
        self.assertIn('0 unique failing URLs', summary)
        self.assertNotIn('|', summary)

    def test_malformed_urls_do_not_break_the_domain_table(self):
        urls = ['https://[broken', 'https://bad|host/path', 'https://example.test/ok']
        report = {'error_map': {'a': [{'url': url} for url in urls]}}
        summary = MODULE.markdown(MODULE.summarize(report, {}, 'today'))
        self.assertIn('3 unique failing URLs (error=3)', summary)
        self.assertIn('| (invalid URL) | 1 |', summary)
        self.assertIn('| bad%7Chost | 1 |', summary)
        self.assertIn('<https://example.test/ok>', summary)
