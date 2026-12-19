import json
import re
import tempfile
import unittest
from pathlib import Path

import router


class BundleTest(unittest.TestCase):
    def test_rebuilt_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "meaat-filing.browser.mjs"
            router.build_bundle(out)
            text = out.read_text(encoding="utf-8")
        self.assertIsNone(re.search(r"\bimport\b", text))
        self.assertNotIn("node:", text)
        header, body = router.split_bundle(text)
        self.assertTrue(header[0].startswith("// MEAAT filing layer — browser build"))
        self.assertEqual(router.header_value(header, "body sha256"), router.sha256_hex(body))

        manifest = router.load_json(router.DIST / "manifest.json")
        self.assertEqual(router.header_value(header, "manifest digest"), manifest["digest"])
        line = next(l for l in body.split("\n") if l.startswith("export const OBJECTS = "))
        objects = json.loads(line[len("export const OBJECTS = "):].rstrip(";"))
        want = {o["id"]: o["sha256"] for o in manifest["objects"] if o["brain"] in ("a", "shared")}
        got = {i: router.sha256_hex(router.canonical_json(o)) for i, o in objects.items()}
        self.assertEqual(got, want)

    def test_header_names_the_brain(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "meaat-filing.browser.mjs"
            router.build_bundle(out)
            header, _ = router.split_bundle(out.read_text(encoding="utf-8"))
        manifest = router.load_json(router.DIST / "manifest.json")
        self.assertEqual(len(header), 8)
        self.assertEqual(header[1], "// brain: a (+ shared)")
        self.assertEqual(router.header_value(header, "brain digest"), manifest["brains"]["a"])

    def test_brain_b_builds_nothing_yet(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "meaat-filing-agents.browser.mjs"
            self.assertIsNone(router.build_bundle(out, brain="b"))
            self.assertFalse(out.exists())
        self.assertEqual(router.main(["router.py", "bundle", "--brain", "b"]), 0)
        self.assertFalse(router.BUNDLES["b"].exists())

    def test_forbidden_text_is_caught(self):
        self.assertNotEqual(router.forbidden_problems("import x from 'y';"), [])
        self.assertNotEqual(router.forbidden_problems("const c = 'node:crypto';"), [])
        self.assertEqual(router.forbidden_problems("export const A = 1;"), [])


if __name__ == "__main__":
    unittest.main()
