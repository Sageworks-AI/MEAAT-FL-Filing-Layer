# MEAAT-FL — MindsEye Account Audit Trail, Filing Layer

The filing layer decides how accounting papers are laid out (the order of sections and rows, their labels, month or year scale) before the client draws them. It works only on data: it never draws a page and never computes money. Amounts, totals and refs pass from the engine untouched.

## The ecosystem
- [MEAAT engine](https://github.com/Sageworks-AI/MindsEye-Account-Audit-Trail-MEAAT) computes the books.
- MEAAT-FL (this repo) lays out the papers.
- [MEAAT-CA client](https://github.com/Sageworks-AI/MEAAT-CA-MindsEye-Account-Audit-Trail-Client-Access) draws them.
- Agents (Brain B) will read them.

## Two brains, one repo
- **Brain A**: client layouts, in `filing/objects/client-a/`.
- **Brain B**: agents, in `filing/objects/client-b/` (coming; no objects yet).
- **Shared**: the rule book, in `filing/objects/codex/`.

Each brain has its own browser file and its own digest (`brains` in `filing/dist/manifest.json`). Brain A's file is `filing/dist/meaat-filing.browser.mjs`; Brain B's will be `filing/dist/meaat-filing-agents.browser.mjs`. A brain's file carries its own objects plus the shared ones, so agent changes never change the client's file or fingerprint.

## The law
- JSON defines every object once, under `filing/objects/`.
- JSON Schema (draft 2020-12, `filing/schemas/`) checks the shape of each object.
- Python routes and builds inside the repo (`filing/py/router.py`). It fails on any object file that is not in its registry.
- JavaScript is what browsers load (`filing/js/`, zero dependencies).
- A parity test (`filing/tests/cases.json`) proves Python and JavaScript read every object identically.
- Money is integer thebe and percentages are integer basis points.

## The rule book
`filing/objects/codex/rules.json` holds 23 rules: 11 R- from the engine, 5 C- from the client and 7 F- from the filing layer. The R- and C- sentences are identical to the client's own. The filing layer's rules:
- **F-ORDER**: the filing layer alone decides the order and labels of a paper; the client only draws
- **F-PASS**: amounts, totals and refs pass from the engine card untouched; the filing layer never computes money
- **F-UNLISTED**: a row or section the layout does not list is shown marked unlisted, never dropped
- **F-MISSING**: a row or section the layout expects but the card lacks is reported, never invented
- **F-CARD**: a section with rows from the card takes its rows and label from the card, in the card's order
- **F-SEAL**: the browser file carries the manifest digest and its body sha256; a copy that does not match is refused
- **F-LAW**: every object is defined once in JSON; Python and JavaScript must read it identically

Every arranged plan lists the rules it followed in `cites`.

## Use it
1. Copy `filing/dist/meaat-filing.browser.mjs` byte-for-byte into your `vendor/`. It is one ES module with no imports.
2. Arrange an engine card before drawing it: `const plan = await openFiling().arrange(card, 'month')`.
3. Draw `plan.sections` in order. Rows marked `unlisted` are shown, never dropped, and `plan.missing` reports what the card lacked.

## Run the checks
```bash
pip install jsonschema==4.23.0
python filing/py/router.py check
python filing/py/router.py compile
python filing/py/router.py bundle
python -m unittest discover -s filing/py -p 'test_*.py'
node --test filing/js/*.test.js
```
The `filing` workflow runs the same steps, and fails if the committed manifest or browser file is stale.

## History
This repo began as MindsEye-Micro-Layout, a reader for the layout of Word documents. That version is preserved at the tag `micro-layout-final` and on the `second` branch.

## License
MIT (see `LICENSE`).
