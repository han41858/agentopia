import runpy
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

publish = runpy.run_path(str(Path(__file__).with_name("production-release.py")))["publish"]


class ReleaseTest(unittest.TestCase):
    sha = "a" * 40
    tag = "prod-" + sha

    def release(self, tag, run, id):
        return {
            "id": id, "tag_name": tag, "body": f"<!-- agentopia-production-run:{run} -->",
            "author": {"login": "github-actions[bot]"}, "draft": False, "prerelease": False,
        }

    def ref(self, tag, sha):
        return {"ref": "refs/tags/" + tag, "object": {"sha": sha}}

    def paths(self, api):
        return [call.args[0] for call in api.call_args_list]

    def test_publish_then_prune_only_managed_releases_and_tags_on_all_pages(self):
        old_tag = "prod-" + "b" * 40
        old = self.release(old_tag, 1, 11)
        manual = dict(old, id=12, tag_name="prod-" + "c" * 40, author={"login": "owner"})
        api = Mock(side_effect=[
            [[manual], [old]], [], {}, {"id": 13}, None, [self.ref(old_tag, "b" * 40)], None,
        ])
        with patch.dict(publish.__globals__, api=api):
            publish(self.sha, 2)
        self.assertEqual(self.paths(api), [
            "releases?per_page=100", f"git/matching-refs/tags/{self.tag}", "git/refs", "releases",
            "releases/11", f"git/matching-refs/tags/{old_tag}", f"git/refs/tags/{old_tag}",
        ])
        self.assertIn(f"sha={self.sha}", api.call_args_list[2].args)
        self.assertEqual(api.call_args_list[4].args[1:], ("-X", "DELETE"))
        self.assertEqual(api.call_args.args[1:], ("-X", "DELETE"))

    def test_pruned_release_without_tag_is_not_an_error(self):
        old_tag = "prod-" + "b" * 40
        longer = self.ref(old_tag + "-note", "b" * 40)
        api = Mock(side_effect=[[[self.release(old_tag, 1, 11)]], [], {}, {"id": 13}, None, [longer]])
        with patch.dict(publish.__globals__, api=api):
            publish(self.sha, 2)
        self.assertEqual(self.paths(api)[-2:], ["releases/11", f"git/matching-refs/tags/{old_tag}"])

    def test_delayed_run_keeps_newer_release_and_leaves_no_tag(self):
        latest = self.release("prod-" + "b" * 40, 3, 10)
        api = Mock(side_effect=[[[latest]]])
        with patch.dict(publish.__globals__, api=api):
            publish(self.sha, 2)
        self.assertEqual(self.paths(api), ["releases?per_page=100"])

    def test_delayed_run_prunes_its_own_older_release_and_tag(self):
        own = self.release(self.tag, 1, 9)
        latest = self.release("prod-" + "b" * 40, 3, 10)
        api = Mock(side_effect=[[[latest, own]], None, [self.ref(self.tag, self.sha)], None])
        with patch.dict(publish.__globals__, api=api):
            publish(self.sha, 2)
        self.assertEqual(self.paths(api), [
            "releases?per_page=100", "releases/9", f"git/matching-refs/tags/{self.tag}",
            f"git/refs/tags/{self.tag}",
        ])

    def test_failed_publication_keeps_previous_release_and_tag(self):
        old = self.release("prod-" + "b" * 40, 1, 11)
        api = Mock(side_effect=[[[old]], [], {}, RuntimeError("publish failed")])
        with patch.dict(publish.__globals__, api=api), self.assertRaises(RuntimeError):
            publish(self.sha, 2)
        self.assertEqual(api.call_count, 4)

    def test_redeployment_updates_release_without_replacing_tag(self):
        old = self.release(self.tag, 1, 11)
        api = Mock(side_effect=[[[old]], [self.ref(self.tag, self.sha)], old])
        with patch.dict(publish.__globals__, api=api):
            publish(self.sha, 2)
        self.assertEqual(api.call_args.args[:3], ("releases/11", "-X", "PATCH"))
        self.assertEqual(api.call_count, 3)

    def test_tag_on_another_commit_stops_before_publication(self):
        api = Mock(side_effect=[[[]], [self.ref(self.tag, "b" * 40)]])
        with patch.dict(publish.__globals__, api=api), self.assertRaises(ValueError):
            publish(self.sha, 2)
        self.assertEqual(api.call_count, 2)


if __name__ == "__main__":
    unittest.main()
