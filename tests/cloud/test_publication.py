import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from dulwich import porcelain
from dulwich.client import LocalGitClient
from dulwich.repo import Repo

from api.refresh import handler
from scripts.cloud_publish import ARCHIVE_PATH, AUTHOR, MAIN, publish


class CloudPublicationTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.remote = str(self.root / "remote")
        repo = Repo.init(self.remote, mkdir=True, default_branch=b"main")
        self.addCleanup(repo.close)
        self.repo = repo
        path = Path(self.remote) / ARCHIVE_PATH
        path.parent.mkdir()
        path.write_text("baseline")
        porcelain.add(repo, paths=[ARCHIVE_PATH])
        self.initial = porcelain.commit(repo, b"Seed", author=AUTHOR, committer=AUTHOR)
        self.client = LocalGitClient()

    def test_publishes_exactly_one_file_and_idempotent_rerun(self):
        def update(path):
            if path.read_text() == "observed":
                return None
            path.write_text("observed")
            (path.parent / "unrelated").write_text("untracked")
            return "Collect observations"
        self.assertEqual(publish(self.client, self.remote, update), "published")
        commit = self.repo[self.repo.head()]
        self.assertEqual(commit.parents, [self.initial])
        self.assertEqual(commit.author, AUTHOR)
        tree = self.repo[commit.tree]
        data = self.repo[tree[b"data"][1]]
        self.assertEqual(list(data), [b"pageviews.json"])
        self.assertEqual(self.repo[data[b"pageviews.json"][1]].data, b"observed")
        self.assertEqual(publish(self.client, self.remote, update), "current")
        self.assertEqual(self.repo.head(), commit.id)

    def test_concurrent_change_is_preserved_by_fresh_clone_retry(self):
        seen = []
        def update(path):
            seen.append(path.read_text())
            if len(seen) == 1:
                (Path(self.remote) / ARCHIVE_PATH).write_text("concurrent")
                porcelain.add(self.repo, [ARCHIVE_PATH])
                porcelain.commit(self.repo, b"Other contribution", author=AUTHOR, committer=AUTHOR)
            path.write_text(seen[-1] + " plus new data")
            return "Append observations"
        self.assertEqual(publish(self.client, self.remote, update), "published")
        self.assertEqual(seen, ["baseline", "concurrent"])
        self.assertEqual(self.repo[self.repo[self.repo.head()].parents[0]].message, b"Other contribution")

    def test_collection_failure_leaves_remote_tip_unchanged(self):
        with self.assertRaises(ValueError):
            publish(self.client, self.remote, Mock(side_effect=ValueError("incomplete")))
        self.assertEqual(self.repo.refs[MAIN], self.initial)

    def test_http_authentication_precedes_ssh_and_errors_are_redacted(self):
        request = Mock()
        request.headers = {}
        with patch.dict(os.environ, {"CRON_SECRET": "expected"}), patch("api.refresh.github_client") as ssh:
            handler.do_GET(request)
            request.reply.assert_called_with(401, "unauthorized")
            ssh.assert_not_called()
            request.headers["Authorization"] = "Bearer expected"
            ssh.side_effect = ValueError("sensitive")
            with patch("builtins.print") as log:
                handler.do_GET(request)
            request.reply.assert_called_with(503, "refresh_failed")
            self.assertNotIn("sensitive", str(log.call_args))
