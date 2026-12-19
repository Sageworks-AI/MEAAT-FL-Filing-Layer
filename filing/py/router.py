"""Filing router: checks every filing object against its schema and compiles the manifest.

    python filing/py/router.py check     validate every object; exit 1 with a list on failure
    python filing/py/router.py compile   check, then write filing/dist/manifest.json
    python filing/py/router.py digest    print the manifest digest of the objects (for CI parity)

Standard library plus 'jsonschema'. Objects are defined once, in JSON, under
filing/objects/; this router never keeps its own copy of them.
"""

import hashlib
import json
import sys
from pathlib import Path

FILING = Path(__file__).resolve().parent.parent
SCHEMAS = FILING / "schemas"
OBJECTS = FILING / "objects"
DIST = FILING / "dist"
MAX_SAFE = 2**53 - 1

# Which schema each object file answers to, and its manifest kind.
REGISTRY = [
    ("client-a/balance_sheet.month.json", "paper-layout.schema.json", "paper_layout"),
    ("client-a/balance_sheet.year.json", "paper-layout.schema.json", "paper_layout"),
    ("client-a/income_statement.month.json", "paper-layout.schema.json", "paper_layout"),
    ("client-a/income_statement.year.json", "paper-layout.schema.json", "paper_layout"),
    ("client-a/cash_flow.month.json", "paper-layout.schema.json", "paper_layout"),
    ("client-a/trial_balance.month.json", "paper-layout.schema.json", "paper_layout"),
    ("client-a/receipt.json", "paper-layout.schema.json", "paper_layout"),
    ("client-a/trace.lanes.json", "trace-lanes.schema.json", "trace_lanes"),
    ("client-a/charts.json", "chart.schema.json", "charts"),
    ("client-a/bands.example.json", "band.schema.json", "band"),
    ("client-a/relations.json", "relation.schema.json", "relations"),
]


def _check_numbers(value, where):
    """Integers only: no floats, nothing past the range both languages read exactly."""
    if isinstance(value, float):
        raise ValueError(f"{where}: {value!r} is not an integer (money is integer thebe, percentages integer bp)")
    if isinstance(value, int) and not isinstance(value, bool) and abs(value) > MAX_SAFE:
        raise ValueError(f"{where}: {value} is outside the safe integer range")
    if isinstance(value, dict):
        for k, v in value.items():
            _check_numbers(v, f"{where}.{k}")
    elif isinstance(value, list):
        for i, v in enumerate(value):
            _check_numbers(v, f"{where}[{i}]")


def canonical_json(obj):
    """Keys sorted, no spaces, UTF-8, integers only."""
    _check_numbers(obj, "$")
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def sha256_hex(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def manifest_digest(hashes):
    """sha256 of the object hashes, sorted, joined with a newline."""
    return sha256_hex("\n".join(sorted(hashes)))


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def _validator(schema_name):
    from jsonschema import Draft202012Validator

    schema = load_json(SCHEMAS / schema_name)
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def _unique_orders(items, where):
    problems = []
    orders = [it["order"] for it in items]
    if len(set(orders)) != len(orders):
        problems.append(f"{where}: order values repeat {orders}")
    ids = [it["id"] for it in items]
    if len(set(ids)) != len(ids):
        problems.append(f"{where}: ids repeat {ids}")
    return problems


def rule_problems(obj, kind):
    """Rules JSON Schema cannot say (comparing two fields, uniqueness by key)."""
    problems = []
    if kind == "band":
        if obj["floor_pct_bp"] >= obj["ceiling_pct_bp"]:
            problems.append(f"floor_pct_bp {obj['floor_pct_bp']} must be below ceiling_pct_bp {obj['ceiling_pct_bp']}")
    elif kind == "paper_layout":
        problems += _unique_orders(obj["sections"], "sections")
        for s in obj["sections"]:
            problems += _unique_orders(s["rows"], f"section {s['id']} rows")
    elif kind == "charts":
        ids = [c["id"] for c in obj["charts"]]
        if len(set(ids)) != len(ids):
            problems.append(f"chart ids repeat {ids}")
    elif kind == "relations":
        words = [r["word"] for r in obj["relations"]]
        if len(set(words)) != len(words):
            problems.append(f"relation words repeat {words}")
    return problems


def check_object(obj, schema_name, kind, validator=None):
    """Returns a list of problems for one object (empty = valid)."""
    validator = validator or _validator(schema_name)
    problems = []
    for err in sorted(validator.iter_errors(obj), key=lambda e: list(e.absolute_path)):
        where = "/".join(str(p) for p in err.absolute_path) or "(root)"
        problems.append(f"{where}: {err.message}")
    try:
        _check_numbers(obj, "$")
    except ValueError as e:
        problems.append(str(e))
    if not problems:
        problems += rule_problems(obj, kind)
    return problems


def check_all():
    """Validates every registered object; returns (loaded, failures)."""
    failures = {}
    loaded = []
    validators = {}
    registered = {rel for rel, _, _ in REGISTRY}
    on_disk = {p.relative_to(OBJECTS).as_posix() for p in OBJECTS.rglob("*.json")}
    for rel in sorted(on_disk - registered):
        failures[rel] = ["object file is not in the router's REGISTRY"]
    for rel, schema_name, kind in REGISTRY:
        path = OBJECTS / rel
        if not path.exists():
            failures[rel] = ["file is missing"]
            continue
        try:
            obj = load_json(path)
        except ValueError as e:
            failures[rel] = [f"not JSON: {e}"]
            continue
        if schema_name not in validators:
            validators[schema_name] = _validator(schema_name)
        problems = check_object(obj, schema_name, kind, validators[schema_name])
        if problems:
            failures[rel] = problems
        else:
            loaded.append((rel, kind, obj))
    ids = [obj["id"] for _, _, obj in loaded]
    for dup in sorted({i for i in ids if ids.count(i) > 1}):
        failures.setdefault("(all)", []).append(f"object id {dup} is used twice")
    return loaded, failures


def build_manifest(loaded):
    objects = []
    for rel, kind, obj in loaded:
        objects.append({
            "id": obj["id"],
            "kind": kind,
            "file": "objects/" + rel,
            "sha256": sha256_hex(canonical_json(obj)),
        })
    objects.sort(key=lambda o: o["id"])
    return {
        "format": "meaat-filing-manifest",
        "version": 1,
        "objects": objects,
        "digest": manifest_digest([o["sha256"] for o in objects]),
    }


def _report(failures):
    print("filing check FAILED:", file=sys.stderr)
    for rel, problems in sorted(failures.items()):
        for p in problems:
            print(f"  {rel}: {p}", file=sys.stderr)


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd not in ("check", "compile", "digest"):
        print(__doc__.strip(), file=sys.stderr)
        return 2
    loaded, failures = check_all()
    if failures:
        _report(failures)
        return 1
    if cmd == "check":
        print(f"filing check ok: {len(loaded)} objects valid")
        return 0
    manifest = build_manifest(loaded)
    if cmd == "digest":
        print(manifest["digest"])
        return 0
    problems = check_object(manifest, "manifest.schema.json", "manifest")
    if problems:
        _report({"dist/manifest.json": problems})
        return 1
    DIST.mkdir(parents=True, exist_ok=True)
    with open(DIST / "manifest.json", "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
        f.write("\n")
    print(f"wrote filing/dist/manifest.json: {len(manifest['objects'])} objects, digest {manifest['digest']}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
