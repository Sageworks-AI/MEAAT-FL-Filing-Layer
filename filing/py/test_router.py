import copy
import json
import unittest

import router


class RouterTest(unittest.TestCase):
    def test_every_object_validates(self):
        loaded, failures = router.check_all()
        self.assertEqual(failures, {})
        self.assertEqual(len(loaded), len(router.REGISTRY))

    def test_compile_is_deterministic(self):
        first = router.build_manifest(router.check_all()[0])
        second = router.build_manifest(router.check_all()[0])
        self.assertEqual(first["digest"], second["digest"])
        self.assertEqual(json.dumps(first), json.dumps(second))
        self.assertEqual(router.check_object(first, "manifest.schema.json", "manifest"), [])

    def test_broken_band_is_rejected(self):
        band = router.load_json(router.OBJECTS / "client-a" / "bands.example.json")
        for floor, ceiling in ((9000, 9000), (9500, 9000)):
            broken = copy.deepcopy(band)
            broken["floor_pct_bp"], broken["ceiling_pct_bp"] = floor, ceiling
            problems = router.check_object(broken, "band.schema.json", "band")
            self.assertTrue(any("floor_pct_bp" in p for p in problems), problems)

    def test_float_is_rejected(self):
        band = router.load_json(router.OBJECTS / "client-a" / "bands.example.json")
        band["target"] = 30.5
        self.assertNotEqual(router.check_object(band, "band.schema.json", "band"), [])
        with self.assertRaises(ValueError):
            router.canonical_json({"amount": 1.5})

    def test_canonical_json(self):
        self.assertEqual(router.canonical_json({"b": 1, "a": [2, {"d": "é", "c": None}]}),
                         '{"a":[2,{"c":null,"d":"é"}],"b":1}')

    def test_objects_match_evidence(self):
        capture = router.load_json(router.FILING / "evidence" / "client-a-capture.json")
        for paper, card in capture["cards"].items():
            layout = router.load_json(router.OBJECTS / "client-a" / f"{paper}.month.json")
            self.assertEqual(layout["title"], card["title"])
            self.assertEqual(layout["columns"], card["columns"])
            got = [(s["id"], s["label"], [(r["id"], r["label"]) for r in s["rows"]]) for s in layout["sections"]]
            want = [(s["id"], s["label"], [(r["id"], r["label"]) for r in s["rows"]]) for s in card["sections"]]
            self.assertEqual(got, want, paper)
        receipt = router.load_json(router.OBJECTS / "client-a" / "receipt.json")
        self.assertEqual(receipt["columns"], capture["receipt"]["columns"])
        lanes = router.load_json(router.OBJECTS / "client-a" / "trace.lanes.json")
        self.assertEqual(lanes["lanes"], capture["trace"]["lanes"])

    def test_year_differs_from_month_only_by_id_scale_and_note(self):
        for paper in ("balance_sheet", "income_statement"):
            month = router.load_json(router.OBJECTS / "client-a" / f"{paper}.month.json")
            year = router.load_json(router.OBJECTS / "client-a" / f"{paper}.year.json")
            self.assertEqual(year["scale"], "year")
            for key in ("id", "scale", "note"):
                month.pop(key)
                year.pop(key)
            self.assertEqual(month, year)


if __name__ == "__main__":
    unittest.main()
