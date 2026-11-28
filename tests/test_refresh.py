import json
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import Mock

from scripts.refresh import DAY, TOPICS, dates_between, extend_history, read_archive, refresh


def example_response(title, start, end):
    return {"items": [
        {"project": "en.wikipedia", "article": title, "granularity": "daily",
         "timestamp": day.strftime("%Y%m%d00"), "access": "all-access",
         "agent": "user", "views": day.day}
        for day in dates_between(start, end)
    ]}


class RefreshTests(unittest.TestCase):
    today = date(2026, 2, 1)

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.archive = Path(directory.name) / "data" / "pageviews.json"

    def test_initial_window_lag_and_exact_series(self):
        fetch = Mock(side_effect=example_response)
        self.assertEqual(refresh(self.archive, self.today, fetch), (date(2026, 1, 1), date(2026, 1, 30)))
        days = read_archive(self.archive)
        self.assertEqual(len(days), 30)
        self.assertEqual(fetch.call_count, len(TOPICS))
        self.assertEqual(days[-1]["views"], {t["id"]: 30 for t in TOPICS})

    def test_rerun_is_byte_identical_and_skips_network(self):
        refresh(self.archive, self.today, example_response)
        before = self.archive.read_bytes()
        fetch = Mock()
        self.assertIsNone(refresh(self.archive, self.today, fetch))
        fetch.assert_not_called()
        self.assertEqual(before, self.archive.read_bytes())

    def test_gap_catches_up_in_order_without_replacing_history(self):
        refresh(self.archive, self.today, example_response)
        history = read_archive(self.archive)
        end = self.today + 35 * DAY
        refresh(self.archive, end, example_response)
        days = read_archive(self.archive)
        self.assertEqual(days[:len(history)], history)
        self.assertEqual(len(days), 60)
        refresh(self.archive, end, example_response)
        self.assertEqual(read_archive(self.archive)[-1]["date"], (end - 2 * DAY).isoformat())

    def test_bad_source_leaves_archive_untouched(self):
        refresh(self.archive, self.today, example_response)
        before = self.archive.read_bytes()
        def remove_observation(title, start, end):
            data = example_response(title, start, end)
            if title == TOPICS[-1]["title"]:
                data["items"].pop()
            return data
        with self.assertRaisesRegex(ValueError, "Missing"):
            refresh(self.archive, self.today + DAY, remove_observation)
        self.assertEqual(before, self.archive.read_bytes())

    def test_unexpected_counts_filters_and_timestamps_fail_closed(self):
        for kwargs in ({"views": -1}, {"views": True}, {"views": "1"}, {"access": "desktop"},
                       {"agent": "spider"}, {"article": "Other"}, {"project": "fr.wikipedia"},
                       {"timestamp": "2026010101"}, {"granularity": "monthly"}):
            with self.subTest(kwargs):
                def invalid(title, start, end):
                    data = example_response(title, start, end)
                    data["items"][0].update(kwargs)
                    return data
                with self.assertRaises(ValueError):
                    refresh(self.archive, self.today, invalid)
                self.assertFalse(self.archive.exists())

    def test_zero_views_and_unordered_series_are_valid(self):
        def unordered(title, start, end):
            data = example_response(title, start, end)
            data["items"][0]["views"] = 0
            data["items"].reverse()
            return data
        refresh(self.archive, self.today, unordered)
        days = read_archive(self.archive)
        self.assertEqual(set(days[0]["views"].values()), {0})
        self.assertLess(days[0]["date"], days[1]["date"])

    def test_duplicate_upstream_timestamp_is_rejected(self):
        def duplicate(title, start, end):
            data = example_response(title, start, end)
            data["items"][0] = data["items"][-1]
            return data
        with self.assertRaisesRegex(ValueError, "duplicate"):
            refresh(self.archive, self.today, duplicate)
        self.assertFalse(self.archive.exists())

    def test_existing_date_gap_stops_before_network(self):
        refresh(self.archive, self.today, example_response)
        broken = json.loads(self.archive.read_text())
        broken["days"].pop(1)
        self.archive.write_text(json.dumps(broken))
        fetch = Mock()
        with self.assertRaisesRegex(ValueError, "contiguous"):
            refresh(self.archive, self.today + DAY, fetch)
        fetch.assert_not_called()

    def test_backfill_requests_only_missing_history_and_runs_once(self):
        refresh(self.archive, self.today, example_response)
        history = read_archive(self.archive)
        fetch = Mock(side_effect=example_response)
        result = extend_history(self.archive, fetch=fetch)
        self.assertEqual(result, (date(2025, 11, 2), date(2025, 12, 31)))
        self.assertTrue(all(call.args[1:] == result for call in fetch.call_args_list))
        expanded = read_archive(self.archive)
        self.assertEqual(len(expanded), 90)
        self.assertEqual(expanded[60:], history)
        fetch.reset_mock()
        before = self.archive.read_bytes()
        self.assertIsNone(extend_history(self.archive, fetch=fetch))
        fetch.assert_not_called()
        self.assertEqual(self.archive.read_bytes(), before)

    def test_partial_backfill_preserves_the_entire_existing_file(self):
        refresh(self.archive, self.today, example_response)
        before = self.archive.read_bytes()
        def incomplete(title, start, end):
            data = example_response(title, start, end)
            if title == TOPICS[-1]["title"]:
                data["items"].pop()
            return data
        with self.assertRaises(ValueError):
            extend_history(self.archive, fetch=incomplete)
        self.assertEqual(self.archive.read_bytes(), before)
