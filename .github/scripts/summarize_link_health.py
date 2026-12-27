#!/usr/bin/env python3
"""Deduplicate link failures without treating timeouts as missing pages."""
import argparse
from collections import Counter
from datetime import datetime, timezone
import json
from pathlib import Path
import re
from urllib.parse import urlsplit


def http_error_code(status):
    code = status.get('code')
    if code is not None:
        return str(code) if re.fullmatch(r'[45][0-9]{2}', str(code)) else None
    # A port, path segment or elapsed time can also be a three-digit number.
    match = re.search(
        r'(?:^\s*\[?|\b(?:HTTP(?:/[0-9.]+)?|status(?: code)?)[:\s]+)([45][0-9]{2})\b',
        status.get('text', ''), re.IGNORECASE,
    )
    return match[1] if match else None


def summarize(report, previous, now):
    failures = {}
    for kind, key in [('error', 'error_map'), ('timeout', 'timeout_map')]:
        for source, entries in report.get(key, {}).items():
            for entry in entries:
                url = entry['url']
                item = failures.setdefault(url, {'category': kind, 'sources': set(), 'statuses': set(),
                                                 'http_codes': set()})
                if kind == 'timeout':
                    item['category'] = 'timeout'
                item['sources'].add(source)
                status = entry.get('status', {})
                item['statuses'].add(status.get('text', 'Unknown error'))
                code = http_error_code(status)
                if kind != 'timeout' and code:
                    item['http_codes'].add(code)
                    item['category'] = 'http_error'
    history = {}
    for url, item in sorted(failures.items()):
        old = previous.get(url, {})
        history[url] = {**item, 'sources': sorted(item['sources']), 'statuses': sorted(item['statuses']),
                        'http_codes': sorted(item['http_codes']),
                        'first_failed': old.get('first_failed', now), 'last_failed': now}
    # Keep only currently failing URLs. An absent URL may be fixed, removed, or excluded;
    # do not claim that it returned HTTP 200 (lychee can omit success details).
    return history


def domain_label(url):
    try:
        return urlsplit(url).hostname or '(no domain)'
    except ValueError:
        # A malformed URL must not prevent reporting the other failures.
        return '(invalid URL)'


def table_url(value):
    return value.replace('|', '%7C').replace('<', '%3C').replace('>', '%3E').replace('\n', '').replace('\r', '')


def markdown(history):
    if not history:
        return '## External link diagnostics\n\n0 unique failing URLs.\n'

    counts = Counter(item['category'] for item in history.values())
    domains = Counter(domain_label(url) for url in history)
    unit = 'URL' if len(history) == 1 else 'URLs'
    categories = ', '.join(f'{kind}={count}' for kind, count in sorted(counts.items()))
    lines = ['## External link diagnostics', '', f'{len(history)} unique failing {unit} ({categories})', '',
             'Timeouts and cached errors do not establish that a page is missing.', '']
    codes = Counter(code for item in history.values() for code in item['http_codes'])
    if codes:
        lines += ['| HTTP status | Unique URLs |', '| --- | ---: |']
        lines += [f'| {code} | {count} |' for code, count in sorted(codes.items())]
        lines += ['', 'A URL counts once per observed HTTP status.', '']
    lines += ['| Domain | Unique URLs |', '| --- | ---: |']
    lines += [f'| {table_url(host)} | {count} |' for host, count in sorted(domains.items())]
    lines += ['', '| URL | Category | HTTP | First observed failure (UTC) | Last observed failure (UTC) |',
              '| --- | --- | --- | --- | --- |']
    for url, item in history.items():
        safe = table_url(url)
        statuses = ', '.join(item['http_codes']) or '—'
        lines.append(f"| <{safe}> | {item['category']} | {statuses} | {item['first_failed']} | {item['last_failed']} |")
    return '\n'.join(lines) + '\n'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('report', type=Path)
    parser.add_argument('--history', type=Path, default=Path('link-health-history.json'))
    parser.add_argument('--output', type=Path, default=Path('link-health-summary.md'))
    args = parser.parse_args()
    report = json.loads(args.report.read_text())
    previous = json.loads(args.history.read_text()) if args.history.exists() else {}
    now = datetime.now(timezone.utc).isoformat(timespec='seconds')
    history = summarize(report, previous, now)
    args.history.write_text(json.dumps(history, indent=2) + '\n')
    args.output.write_text(markdown(history))
    print(f'{len(history)} unique failing external URLs; diagnostic history updated')


if __name__ == '__main__':
    main()
