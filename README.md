# MindsEye-Micro-Layout
Tiny ledger-first repo that reads the layout of Word (.docx) files, not just the words, and shows documents as side-by-side windows. Append-only ledger, 20 baseline shapes, MindScript stub, MindsEye branching. Engine on main, reader on second. v1.0 micro-layout.

## Filing layer (Client A)
`filing/` describes, as labelled and schema-checked JSON, every paper, trace lane, chart and band the MEAAT client shows; it never draws pages and never computes money.
Four parts, one job each: the engine computes money, the filing repo lays out, the agents read the papers, the client only draws.
JSON is the law: every object is defined once under `filing/objects/`, its shape under `filing/schemas/` (JSON Schema 2020-12); money is integer thebe, percentages integer basis points.
Python routes inside the repo: `filing/py/router.py` checks every object and compiles `filing/dist/manifest.json`.
JavaScript is what the browser loads: `filing/js/filing-sdk.js` (zero dependencies) reads layouts as data; `filing/tests/cases.json` proves both languages agree.
Run the checks: `pip install jsonschema==4.23.0 && python filing/py/router.py check && python filing/py/router.py compile && python -m unittest discover -s filing/py -p 'test_*.py' && node --test filing/js/` (the `filing` workflow runs the same).
