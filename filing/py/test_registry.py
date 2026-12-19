"""The registry lock and the brains of the manifest."""

import shutil
import tempfile
import unittest
from pathlib import Path

import router

# Every object's sha256 on main before the cleanup: brain tags must not change any object.
HASHES_BEFORE = {
    "client-a.balance_sheet.month": "7da10555825bf0c0888594f6f1f83b10dbe9d3ab9aef82b4369a6fda0446e12e",
    "client-a.balance_sheet.year": "f152b09cab3b55c0e6723d9c36030a4db19f86917265639576a6cee4e1bb6946",
    "client-a.band.candles-tuesday": "036fa5dd09454283c8840c720103aa41ba5ffdfb67cd66e79aa3cc729d623fd3",
    "client-a.cash_flow.month": "b89d498fa3f297cca4983a1ce992d7b81a2c832d0f045de57cc96fe23c0ba73d",
    "client-a.charts": "7f9f655bcb293319c140bf3410a178c0c84b81a2775fba6219f1f84e7b459623",
    "client-a.income_statement.month": "43ebdfb84e089a8c403129f07d5d683462ce4bd9990368aae606676676d655cc",
    "client-a.income_statement.year": "478de650b6ef426fc7c8215e1847dd2b3bbc240d39d4a77549e0ec9a6630132d",
    "client-a.receipt": "19b92df4aadac6867461a2a9f93690c4c939cf61241c22aa325a9500bdab3cf4",
    "client-a.relations": "3ece8db5ed293984b4fd8cc4340ecae2b96d63f5708ae384544c3660ec8a38a3",
    "client-a.trace.lanes": "5130a6ff588817e20f5faca8109eec059bbdb4625828a6d5ba7626d88384f01e",
    "client-a.trial_balance.month": "296ea55507c65954b8e43c4e528f7f8bb0b752d77b87b36d21f1a0e663dba539",
    "codex.rules": "f112e54146f3ab794d330ae7710e5a0d28dbabf9c53debb4d27c29314476258f",
}


class RegistryLockTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.objects = Path(self.tmp.name) / "objects"
        shutil.copytree(router.OBJECTS, self.objects)

    def tearDown(self):
        self.tmp.cleanup()

    def failures(self, registry=None):
        return router.check_all(self.objects, registry)[1]

    def test_the_copy_checks(self):
        self.assertEqual(self.failures(), {})

    def test_unregistered_file_fails(self):
        shutil.copy(self.objects / "client-a" / "charts.json", self.objects / "client-a" / "charts.copy.json")
        failures = self.failures()
        self.assertIn("client-a/charts.copy.json", failures)
        self.assertTrue(any("REGISTRY" in p for p in failures["client-a/charts.copy.json"]))

    def test_missing_registered_file_fails(self):
        (self.objects / "client-a" / "relations.json").unlink()
        failures = self.failures()
        self.assertIn("client-a/relations.json", failures)
        self.assertTrue(any("missing" in p for p in failures["client-a/relations.json"]))

    def test_file_in_another_folder_fails(self):
        (self.objects / "elsewhere").mkdir()
        shutil.copy(self.objects / "client-a" / "charts.json", self.objects / "elsewhere" / "charts.json")
        failures = self.failures()
        self.assertIn("elsewhere/charts.json", failures)
        self.assertTrue(any("brain folders" in p for p in failures["elsewhere/charts.json"]))

    def test_registry_brain_must_match_folder(self):
        registry = [e if e[0] != "codex/rules.json" else (e[0], e[1], e[2], "a") for e in router.REGISTRY]
        failures = self.failures(registry)
        self.assertTrue(any("brain" in p for p in failures["codex/rules.json"]))

    def test_check_command_fails_on_unregistered_file(self):
        extra = router.OBJECTS / "client-a" / "zz-unregistered.json"
        shutil.copy(router.OBJECTS / "client-a" / "charts.json", extra)
        try:
            self.assertEqual(router.main(["router.py", "check"]), 1)
        finally:
            extra.unlink()
        self.assertEqual(router.main(["router.py", "check"]), 0)


class BrainsTest(unittest.TestCase):
    def setUp(self):
        self.manifest = router.build_manifest(router.check_all()[0])

    def test_every_entry_has_its_brain(self):
        for o in self.manifest["objects"]:
            self.assertEqual(o["brain"], "shared" if o["id"] == "codex.rules" else "a", o["id"])
        self.assertEqual(sum(o["brain"] == "a" for o in self.manifest["objects"]), 11)

    def test_brain_digests(self):
        for brain in ("a", "shared"):
            hashes = [o["sha256"] for o in self.manifest["objects"] if o["brain"] == brain]
            self.assertEqual(self.manifest["brains"][brain], router.manifest_digest(hashes))
        self.assertNotIn("b", self.manifest["brains"])
        self.assertEqual(self.manifest, router.load_json(router.DIST / "manifest.json"))

    def test_object_hashes_unchanged(self):
        self.assertEqual({o["id"]: o["sha256"] for o in self.manifest["objects"]}, HASHES_BEFORE)


if __name__ == "__main__":
    unittest.main()
