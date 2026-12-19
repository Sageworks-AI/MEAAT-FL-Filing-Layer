# MindsEye-Micro-Layout
Tiny ledger-first repo that reads the layout of Word (.docx) files, not just the words, and shows documents as side-by-side windows. Append-only ledger, 20 baseline shapes, MindScript stub, MindsEye branching. Engine on main, reader on second. v1.0 micro-layout.

## Filing layer (Client A)
`filing/` describes, as labelled and schema-checked JSON, every paper, trace lane, chart and band the MEAAT client shows; it never draws pages and never computes money.
Four parts, one job each: the engine computes money, the filing repo lays out, the agents read the papers, the client only draws.
JSON is the law: every object is defined once under `filing/objects/`, its shape under `filing/schemas/` (JSON Schema 2020-12); money is integer thebe, percentages integer basis points.
Python routes inside the repo: `filing/py/router.py` checks every object and compiles `filing/dist/manifest.json`.
JavaScript is what the browser loads: `filing/js/filing-sdk.js` (zero dependencies) reads layouts as data; `filing/tests/cases.json` proves both languages agree.
Run the checks: `pip install jsonschema==4.23.0 && python filing/py/router.py check && python filing/py/router.py compile && python -m unittest discover -s filing/py -p 'test_*.py' && python filing/py/router.py bundle && node --test filing/js/*.test.js` (the `filing` workflow runs the same).
Browser file: `filing/dist/meaat-filing.browser.mjs`, one ES module with no imports (SDK, `arrange()`, every object and the manifest); the client copies it byte-for-byte into its `vendor/`.
Rebuild it with `python filing/py/router.py compile && python filing/py/router.py bundle`; CI fails if the committed file is stale.
The one call a client makes before drawing: `await openFiling().arrange(card, 'month')`, which returns the paper's sections and rows in the filing order and labels.
The rule: amounts come from the engine untouched; a row or section the layout does not list is shown as unlisted, never dropped, and one the card lacks is reported as missing, never invented.
The shared rule book is `filing/objects/codex/rules.json`: R- rules from the engine, C- from the client, F- from the filing layer; the R- and C- sentences are identical to the client's own.
Every arranged plan lists the laws it followed in `cites` (for example `F-ORDER`, `F-PASS`, `F-UNLISTED`, `F-MISSING`, `F-CARD`).
Receipts use `rows_from: 'card'`: their rows and section label come from the engine card, in the card's order.
