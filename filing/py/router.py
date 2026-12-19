"""Filing router: checks every filing object against its schema and compiles the manifest.

    python filing/py/router.py check     validate every object; exit 1 with a list on failure
    python filing/py/router.py compile   check, then write filing/dist/manifest.json
    python filing/py/router.py digest    print the manifest digest of the objects (for CI parity)
    python filing/py/router.py bundle    write Brain A's filing/dist/meaat-filing.browser.mjs (run compile first)
    python filing/py/router.py bundle --brain b
                                         write Brain B's filing/dist/meaat-filing-agents.browser.mjs
                                         (exits 0 and writes nothing while brain b has no objects)

Standard library plus 'jsonschema'. Objects are defined once, in JSON, under
filing/objects/; this router never keeps its own copy of them.
"""

import datetime
import hashlib
import json
import re
import sys
from pathlib import Path

FILING = Path(__file__).resolve().parent.parent
SCHEMAS = FILING / "schemas"
OBJECTS = FILING / "objects"
DIST = FILING / "dist"
MAX_SAFE = 2**53 - 1

# The registry: every object file, the schema it answers to, its manifest kind
# and its brain. `check` fails on any object file that is not listed here.
REGISTRY = [
    ("client-a/balance_sheet.month.json", "paper-layout.schema.json", "paper_layout", "a"),
    ("client-a/balance_sheet.year.json", "paper-layout.schema.json", "paper_layout", "a"),
    ("client-a/income_statement.month.json", "paper-layout.schema.json", "paper_layout", "a"),
    ("client-a/income_statement.year.json", "paper-layout.schema.json", "paper_layout", "a"),
    ("client-a/cash_flow.month.json", "paper-layout.schema.json", "paper_layout", "a"),
    ("client-a/trial_balance.month.json", "paper-layout.schema.json", "paper_layout", "a"),
    ("client-a/receipt.json", "paper-layout.schema.json", "paper_layout", "a"),
    ("client-a/trace.lanes.json", "trace-lanes.schema.json", "trace_lanes", "a"),
    ("client-a/charts.json", "chart.schema.json", "charts", "a"),
    ("client-a/bands.example.json", "band.schema.json", "band", "a"),
    ("client-a/relations.json", "relation.schema.json", "relations", "a"),
    ("codex/rules.json", "rule.schema.json", "rules", "shared"),
]

# The brain each object folder belongs to. Brain A: client layouts; Brain B:
# agents (reserved, no objects yet); shared: the rule book both brains use.
FOLDER_BRAINS = {"client-a": "a", "client-b": "b", "codex": "shared"}
BRAINS = ("a", "b", "shared")


def folder_brain(rel):
    """The brain of an object file's folder (its first path part), or None if the folder is not a brain's."""
    parts = rel.split("/")
    return FOLDER_BRAINS.get(parts[0]) if len(parts) > 1 else None

# Objects whose shape has no "id" field get their manifest id here.
FIXED_IDS = {"codex/rules.json": "codex.rules"}
RULE_SOURCES = {"R": "engine", "C": "client", "F": "filing"}


def object_id(rel, obj):
    """The manifest id of an object: its own "id", or the fixed one for its file."""
    return FIXED_IDS.get(rel) or obj["id"]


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
    elif kind == "rules":
        ids = [r["id"] for r in obj["rules"]]
        for dup in sorted({i for i in ids if ids.count(i) > 1}):
            problems.append(f"rule id {dup} is used twice")
        for r in obj["rules"]:
            want = RULE_SOURCES.get(r["id"][:1])
            if r["source"] != want:
                problems.append(f"rule {r['id']} has source {r['source']!r}; its prefix needs {want!r}")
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


def check_all(objects_dir=None, registry=None):
    """Validates every registered object; returns (loaded, failures).

    Fails on an object file that is not registered, a registered file that is
    missing, a file outside the brain folders, and a registry brain that does
    not match its folder's brain.
    """
    objects_dir = OBJECTS if objects_dir is None else Path(objects_dir)
    registry = REGISTRY if registry is None else registry
    failures = {}
    loaded = []
    validators = {}
    registered = {entry[0] for entry in registry}
    on_disk = {p.relative_to(objects_dir).as_posix() for p in objects_dir.rglob("*.json")}
    folders = ", ".join(f + "/" for f in FOLDER_BRAINS)
    for rel in sorted(on_disk):
        if folder_brain(rel) is None:
            failures.setdefault(rel, []).append(f"object file is outside the brain folders ({folders})")
    for rel in sorted(on_disk - registered):
        failures.setdefault(rel, []).append("object file is not in the router's REGISTRY")
    for rel, schema_name, kind, brain in registry:
        want = folder_brain(rel)
        if want is None:
            failures.setdefault(rel, []).append(f"registry entry is outside the brain folders ({folders})")
            continue
        if brain != want:
            failures.setdefault(rel, []).append(f"registry says brain {brain!r} but its folder's brain is {want!r}")
            continue
        path = objects_dir / rel
        if not path.exists():
            failures.setdefault(rel, []).append("registered object file is missing")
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
    ids = [object_id(rel, obj) for rel, _, obj in loaded]
    for dup in sorted({i for i in ids if ids.count(i) > 1}):
        failures.setdefault("(all)", []).append(f"object id {dup} is used twice")
    return loaded, failures


def build_manifest(loaded):
    objects = []
    for rel, kind, obj in loaded:
        objects.append({
            "id": object_id(rel, obj),
            "kind": kind,
            "brain": folder_brain(rel),
            "file": "objects/" + rel,
            "sha256": sha256_hex(canonical_json(obj)),
        })
    objects.sort(key=lambda o: o["id"])
    brains = {}
    for brain in BRAINS:
        hashes = [o["sha256"] for o in objects if o["brain"] == brain]
        if hashes:
            brains[brain] = manifest_digest(hashes)
    return {
        "format": "meaat-filing-manifest",
        "version": 1,
        "objects": objects,
        "digest": manifest_digest([o["sha256"] for o in objects]),
        "brains": brains,
    }


def _report(failures):
    print("filing check FAILED:", file=sys.stderr)
    for rel, problems in sorted(failures.items()):
        for p in problems:
            print(f"  {rel}: {p}", file=sys.stderr)


# ---------------------------------------------------------------- bundle --
# One-file browser build: the JavaScript filing SDK and arrange() joined into a
# single module with every object and the manifest embedded. The client copies
# it byte-for-byte into its vendor/ folder: no build step, no server.

JS = FILING / "js"
BUNDLE = DIST / "meaat-filing.browser.mjs"
BUNDLES = {"a": BUNDLE, "b": DIST / "meaat-filing-agents.browser.mjs"}
BUNDLE_FORMAT_LINE = "// MEAAT filing layer — browser build (format meaat-filing-browser v1)"
HEADER_LINES = 8
SIBLING_IMPORT = re.compile(r"^import\s*\{[^}]*\}\s*from\s*'\./filing-sdk\.js';\n", re.M)
FORBIDDEN = (re.compile(r"\bimport\b"), re.compile(r"node:"))

OPEN_FILING = """
/** The shared rule book (R- engine, C- client, F- filing). */
export const RULES = OBJECTS['codex.rules'];

/** The filing layer in one call: objects, manifest, rule(id), layout(paper, scale) and arrange(card, scale). */
export function openFiling() {
  const list = Object.values(OBJECTS);
  const layout = (paper, scale) => getLayout(list, paper, scale);
  return Object.freeze({
    objects: OBJECTS,
    manifest: MANIFEST,
    layout,
    rule(id) {
      const found = RULES.rules.find((r) => r.id === id);
      return found ? { id: found.id, source: found.source, rule: found.rule } : null;
    },
    async arrange(card, scale) {
      const type = card && card.type;
      const found = layout(type, scale);
      if (!found) {
        return { ok: false, errors: ['[C-UNKNOWN] no filing layout for ' + type + ' at scale ' + scale], cites: ['C-UNKNOWN'] };
      }
      return arrange(card, found);
    },
  });
}
"""


def bundle_body(loaded, manifest):
    """The bundle text below the header (loaded = the objects this brain's file carries)."""
    sdk = (JS / "filing-sdk.js").read_text(encoding="utf-8")
    arr = (JS / "arrange.js").read_text(encoding="utf-8")
    arr, n = SIBLING_IMPORT.subn("", arr)
    if n != 1:
        raise ValueError("arrange.js: expected exactly one line taking names from ./filing-sdk.js")
    objects = {object_id(rel, obj): obj for rel, _, obj in loaded}
    parts = [
        "// ---- filing/js/filing-sdk.js ----\n", sdk.rstrip("\n") + "\n\n",
        "// ---- filing/js/arrange.js ----\n", arr.rstrip("\n") + "\n\n",
        "// ---- filing objects (canonical JSON, keyed by manifest id) and manifest ----\n",
        "export const OBJECTS = " + canonical_json(objects) + ";\n",
        "export const MANIFEST = " + canonical_json(manifest) + ";\n",
        OPEN_FILING,
    ]
    return "".join(parts)


def forbidden_problems(text):
    problems = []
    for pattern in FORBIDDEN:
        for m in pattern.finditer(text):
            line = text.count("\n", 0, m.start()) + 1
            problems.append(f"line {line}: '{m.group(0)}' is not allowed in the browser bundle")
    return problems


def split_bundle(text):
    """Returns (header lines, body) of a bundle text."""
    lines = text.split("\n")
    header = lines[:HEADER_LINES]
    body = "\n".join(lines[HEADER_LINES:])
    return header, body


def header_value(header, name):
    prefix = f"// {name}: "
    for line in header:
        if line.startswith(prefix):
            return line[len(prefix):]
    return None


def build_bundle(out_path=None, brain="a"):
    """Builds one brain's browser file (its objects plus the shared ones).

    Returns (path, body_sha256, size), or None if the brain has no objects yet
    (nothing is written then). Raises ValueError on a problem.
    """
    if brain not in BUNDLES:
        raise ValueError(f"unknown brain {brain!r}: use a or b")
    loaded, failures = check_all()
    if failures:
        _report(failures)
        raise ValueError("objects do not check")
    manifest = build_manifest(loaded)
    committed = DIST / "manifest.json"
    if not committed.exists() or load_json(committed) != manifest:
        raise ValueError("filing/dist/manifest.json is missing or stale: run `python filing/py/router.py compile` first")
    if brain not in manifest["brains"]:
        return None
    carried = [entry for entry in loaded if folder_brain(entry[0]) in (brain, "shared")]
    body = bundle_body(carried, manifest)
    problems = forbidden_problems(body)
    if problems:
        raise ValueError("; ".join(problems))
    body_sha = sha256_hex(body)
    built = None
    out_path = Path(out_path) if out_path is not None else BUNDLES[brain]
    if out_path.exists():  # same body as before: keep its build date, so a rebuild is byte-identical
        old_header, old_body = split_bundle(out_path.read_text(encoding="utf-8"))
        if sha256_hex(old_body) == body_sha and header_value(old_header, "body sha256") == body_sha:
            built = header_value(old_header, "built")
    if built is None:
        built = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    header = [
        BUNDLE_FORMAT_LINE,
        f"// brain: {brain} (+ shared)",
        f"// manifest digest: {manifest['digest']}",
        f"// brain digest: {manifest['brains'][brain]}",
        f"// built: {built}",
        f"// body sha256: {body_sha}",
        "// Do not edit by hand. Rebuild with: python filing/py/router.py bundle.",
        "// Copy byte-for-byte into the client's vendor/.",
    ]
    assert len(header) == HEADER_LINES
    text = "\n".join(header) + "\n" + body
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    return out_path, body_sha, len(text.encode("utf-8"))


def main(argv):
    cmd = argv[1] if len(argv) > 1 else ""
    if cmd not in ("check", "compile", "digest", "bundle"):
        print(__doc__.strip(), file=sys.stderr)
        return 2
    if cmd == "bundle":
        args = argv[2:]
        brain = "a"
        if args[:1] == ["--brain"]:
            if len(args) < 2:
                print("filing bundle FAILED: --brain needs a or b", file=sys.stderr)
                return 1
            brain, args = args[1], args[2:]
        try:
            built = build_bundle(Path(args[0]) if args else None, brain)
        except ValueError as e:
            print(f"filing bundle FAILED: {e}", file=sys.stderr)
            return 1
        if built is None:
            print(f"brain {brain}: no objects yet, nothing built")
            return 0
        path, body_sha, size = built
        print(f"wrote {path}: {size} bytes, body sha256 {body_sha}")
        return 0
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
