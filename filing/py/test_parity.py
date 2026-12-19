"""Runs the shared cases (filing/tests/cases.json) in Python; the JavaScript
twin is filing/js/parity.test.js. Both must give the same answers."""

import unittest

import band
import router

CASES = router.load_json(router.FILING / "tests" / "cases.json")


class ParityTest(unittest.TestCase):
    def test_objects_canonical_and_sha256(self):
        self.assertEqual(len(CASES["objects"]), len(router.REGISTRY))
        for case in CASES["objects"]:
            text = router.canonical_json(router.load_json(router.FILING / case["file"]))
            self.assertEqual(text, case["canonical"], case["file"])
            self.assertEqual(router.sha256_hex(text), case["sha256"], case["file"])

    def test_classify(self):
        for case in CASES["classify"]:
            r = band.classify(case["values"], case["band"], case["floor"])
            self.assertEqual(r["median"], case["median"], case["name"])
            self.assertEqual(r["outcome"], case["outcome"], case["name"])

    def test_relate(self):
        for case in CASES["relate"]:
            self.assertEqual(band.relate(case["a"], case["b"]), case["relation"], case)


if __name__ == "__main__":
    unittest.main()
