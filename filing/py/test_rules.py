import copy
import unittest

import router

RULES_FILE = router.OBJECTS / "codex" / "rules.json"


class RulesTest(unittest.TestCase):
    def setUp(self):
        self.rules = router.load_json(RULES_FILE)

    def check(self, obj):
        return router.check_object(obj, "rule.schema.json", "rules")

    def test_rule_book_validates(self):
        self.assertEqual(self.check(self.rules), [])
        ids = [r["id"] for r in self.rules["rules"]]
        self.assertEqual(len(ids), 23)
        self.assertEqual(len(set(ids)), 23)

    def test_duplicate_id_is_rejected(self):
        broken = copy.deepcopy(self.rules)
        broken["rules"].append(dict(broken["rules"][0]))
        self.assertTrue(any("used twice" in p for p in self.check(broken)))

    def test_prefix_source_mismatch_is_rejected(self):
        broken = copy.deepcopy(self.rules)
        broken["rules"].append({"id": "R-X", "source": "client", "rule": "a made-up rule"})
        self.assertNotEqual(self.check(broken), [])

    def test_codex_is_in_the_manifest(self):
        manifest = router.build_manifest(router.check_all()[0])
        entry = next(o for o in manifest["objects"] if o["kind"] == "rules")
        self.assertEqual((entry["id"], entry["file"]), ("codex.rules", "objects/codex/rules.json"))

    def test_rows_from_card_needs_empty_rows(self):
        receipt = router.load_json(router.OBJECTS / "client-a" / "receipt.json")
        self.assertEqual(receipt["sections"][0]["rows_from"], "card")
        broken = copy.deepcopy(receipt)
        broken["sections"][0]["rows"] = [{"id": "line_0", "label": "Cash", "order": 1}]
        self.assertNotEqual(router.check_object(broken, "paper-layout.schema.json", "paper_layout"), [])


if __name__ == "__main__":
    unittest.main()
