"""Rewrites the 'objects' part of filing/tests/cases.json from the object files.

    python filing/tools/make_cases.py

Python computes the canonical JSON and sha256 of every registered object; the
JavaScript parity test then has to reach the very same text and hash on its
own. Run this after changing an object file.
"""

import json
import sys
from pathlib import Path

FILING = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(FILING / "py"))

import router  # noqa: E402

path = FILING / "tests" / "cases.json"
cases = router.load_json(path)
cases["objects"] = []
for rel, _schema, _kind, _brain in router.REGISTRY:
    text = router.canonical_json(router.load_json(router.OBJECTS / rel))
    cases["objects"].append({"file": "objects/" + rel, "canonical": text, "sha256": router.sha256_hex(text)})
with open(path, "w", encoding="utf-8") as f:
    json.dump(cases, f, indent=2, ensure_ascii=False)
    f.write("\n")
print(f"wrote {path.relative_to(FILING.parent)}: {len(cases['objects'])} object cases")
