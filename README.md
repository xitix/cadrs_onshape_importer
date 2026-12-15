# cadrs_onshape_importer

Import Onshape projects into [cadrs](https://github.com/rvdende/cadrs), find the functions the
importer does not reproduce yet, compare the imported document with a locally repaired cadrs
document, and draft tickets for the missing functions or the differences.

This repository is the standalone home of the **cadrs Onshape Importer 0.1.10** sources
(preserved under [`sources/importer/`](sources/importer/)) and of the **Onshape extractor** that
turns an importer run into evidence and GitHub-issue-ready ticket drafts. It is separate from
the cadrs fork so the transfer/triage workflow can evolve without changing the cadrs UI or
kernel.

- **Status:** working extractor + complete 0.1.10 importer source snapshot.
- **Runtime for the extractor:** Node.js 18+; no npm dependencies.
- **Import step:** the cadrs Onshape Importer app / its `cadrs-onshape` binary (source included;
  provenance in [`docs/SOURCES.md`](docs/SOURCES.md)).

## What it does

1. **Import** scraped Onshape JSON with `cadrs-onshape` (through the extractor's `import`
   command, or with the importer app directly).
2. **Identify missing functions** from the importer's own JSON report: skipped or partially
   translated Onshape features, missing parts, unmatched mates/instances, volume/face
   mismatches.
3. **Compare with a locally repaired cadrs document**: element by element, feature by feature,
   and part/instance/mate by part/instance/mate, using ids first and kind+name as a fallback.
4. **Draft tickets**: one Markdown issue draft per deduplicated gap, for the upstream importer
   (missing functions) or for the difference observed in the repaired copy. Drafts are written
   offline; nothing is posted automatically.

The two ticket families are linked: when a missing-function example has a counterpart in the
repaired document, its ticket records the repaired status and evidence, and the repair ticket
lists the related missing-function keys.

## Quick start

```sh
# from this repository, no install needed
node bin/onshape-extractor.mjs --help
```

### Import a scraped Onshape project and analyze it

Scraping itself is done by the cadrs Onshape Importer app: its browser pane holds your Onshape
login and writes the raw JSON under `~/work/cadrs_onshape/raw/<document id>/`. Once the raw data
exists:

```sh
node bin/onshape-extractor.mjs import "$HOME/work/cadrs_onshape/raw" \
  --appimage "$HOME/AppImages/cadrs_onshape_importer.appimage" \
  --run runs/2026-12-15-09-00-00 \
  --repaired "$HOME/Documents/00_projects/cadrs_onshape_importer/repaired" \
  --out reports/example
```

`import` runs `cadrs-onshape import --json`, exports the `.cadrs` packages into
`<run>/cadrs/`, then runs the same analysis as `analyze`. Pass document ids after the raw folder
to import only those documents. `--binary` accepts an already-extracted `cadrs-onshape`;
`--appimage` extracts the AppImage once into the user cache
(`$XDG_CACHE_HOME/cadrs-onshape-extractor/...`). If no binary is found, put `cadrs-onshape` on
`PATH` or set `CADRS_ONSHAPE_BIN`.

### Analyze an existing run

A run folder is what the importer app writes under `~/work/cadrs_onshape/runs/<timestamp>/`:
`import-report.json`, `cadrs/*.cadrs`, and optionally the text/markdown reports.

```sh
node bin/onshape-extractor.mjs analyze \
  "$HOME/work/cadrs_onshape/runs/<timestamp>" \
  --repaired "$HOME/Documents/00_projects/cadrs_onshape_importer/repaired" \
  --out reports/example
```

`--repaired` may be one `.cadrs` package or a folder of them (recursively searched). Packages
are matched to report documents by file basename, then by the document name stored inside the
package; with a single document and a single candidate the pairing is obvious. Unmatched files
are reported as warnings. Without `--repaired`, the analysis still produces the importer's
missing-function tickets and a timeline, and skips the comparison.

### Compare two `.cadrs` files directly

```sh
node bin/onshape-extractor.mjs compare \
  "$REPAIRED_DIR/<document>.cadrs" \
  "$RUN_DIR/cadrs/<document>.cadrs" \
  --out reports/compare
```

The first file is the **repaired** document, the second the **imported** baseline. Without
`--out` the comparison Markdown is printed; `--json` prints the structured diff.

## Example walkthrough (local data)

A real document was imported with the 0.1.10 importer and then repaired by hand in cadrs. The
importer reported 24 features (11 full, 3 partial, 10 skipped) across 2 Part Studios and 2
assemblies; 0/3 parts matched Onshape. Comparing the repaired copy with the imported one gave:

| What | Result |
|---|---|
| Features | 13 → 21: 8 added, 0 removed, 1 changed, 12 unchanged |
| Added feature kinds | `SheetMetalModel`, `SheetMetal` (Flange), 2 `Extrude`, 2 `Sketch`, `Chamfer`, `Thread` |
| Changed feature | 1 `Sketch`: one construction line added; points/constraints unchanged |
| Added parts | 1 (the previously missing part, from the sheet-metal model) |
| Added assembly instances | 2 (one per assembly, referencing the new part; one restores a missing instance, the other is an extra root-level instance relative to Onshape) |
| Mates / removed features | unchanged / none |
| Generated tickets | 17 missing-function + 9 repair/difference = 26 |

The generated reports and tickets for this private document are intentionally **not committed**
(they contain the design's feature tree and Onshape/cadrs ids). They live under `reports/`
(gitignored); a sanitized walkthrough is in [`docs/EXAMPLE.md`](docs/EXAMPLE.md), and the full
independent walkthrough (with internal ids) is kept locally at
`reports/industrial-support-sensor/example-repair-analysis.md`. The extractor's tests use
synthetic documents, so `npm test` never needs private data.

Points a reviewer should take from the example:

- the importer skips sheet-metal start/flange, external thread and some sketch/extrude
  selections; the repaired copy contains hand-built counterparts, so cadrs already supports
  these feature kinds and the gap is on the importer side;
- the local repair adds features that do not map 1:1 to Onshape names (new sketches and a
  chamfer), which the repair tickets flag as workaround/unknown mapping;
- names are only a hint: an independent geometry check found that the repaired extrude names do
  not line up with the Onshape extrudes of the same name;
- the one changed sketch only gained a construction line; the dropped constraints and
  model-edge references remain open, so the ticket says "changed in repaired", not "fixed";
- the extractor trusts `import-report.json`; in this run the importer's text reports disagreed
  with the JSON, and some raw assembly features (a pattern/explode) and BOM tabs were not in the
  report at all. The independent walkthrough records those as possible additional gaps.

## How it works

```
Onshape (browser)  --scrape.js-->  raw/<doc-id>/*.json
                                      |
                                      v
                                cadrs-onshape import --json
                                      |
                                      v
run/<timestamp>/import-report.json + cadrs/*.cadrs
                                      |
          +---------------------------+-----------------------------+
          v                                                          v
  importer report defects                                    locally repaired .cadrs
  (missing/partial/mismatch)                                        |
          |                                                         v
          |                                           RON parser + semantic diff
          +-----------------------------+---------------------------+
                                        v
                     analysis.json / analysis.md
                                        v
                tickets/INDEX.md + one issue draft per gap
```

- **Run report**: the importer's `import-report.json` already groups defects by a stable
  key and gives examples. The extractor reuses those groups so missing-function tickets can be
  deduplicated with the importer's own ticket drafts.
- **RON reader** (`src/ron.mjs`): a small dependency-free parser for the subset cadrs writes
  (`document.ron`). **ZIP reader** (`src/zip.mjs`) opens `.cadrs` packages.
- **Semantic diff** (`src/diff.mjs`): elements are matched by id, then name; features by id,
  then kind+name; parts, assembly instances and mates the same way. Feature payloads are
  diffed field by field with numeric tolerance; sketch lists are compared as multisets so an
  inserted curve/constraint does not shift everything. Summaries are kind-aware (sketch
  geometry counts/kinds, extrude parameters, sheet-metal/thread/chamfer/hole parameters).
- **Analysis** (`src/analyze.mjs`): joins importer defects with the comparison, links missing
  and repair tickets, computes severity, and builds the ticket objects.
- **Tickets** (`src/tickets.mjs`): renders complete Markdown issue bodies, an `INDEX.md` and
  `tickets.json`. Existing draft keys are stable across runs.

### Outputs of `analyze` / `import`

| Path | Contents |
|---|---|
| `<out>/analysis.json` | full structured analysis: report refs, imported timelines, comparison diff, warnings, tickets |
| `<out>/analysis.md` | human-readable evidence report (timeline + comparison + ticket links) |
| `<out>/tickets/INDEX.md` | ticket index with origin, severity, occurrences, titles, dedup keys |
| `<out>/tickets/*.md` | one paste-ready GitHub issue draft per ticket |
| `<out>/tickets/tickets.json` | machine-readable copy of the analysis metadata and tickets |

`reports/` is gitignored. `--out` defaults to `reports/<run-folder-name>`.

### `compare` outputs

`<out>/comparison.json` and `<out>/comparison.md` (or stdout with no `--out`): summary counts,
element/feature/part/instance/mate changes, and field-level `path: before → after` lines.

## Ticket model

- **Missing-function tickets** keep the importer's dedup key:
  `onshape-import:<kind>:<normalized reason>` (for example
  `onshape-import:sheetmetalstart:sheet-metal-models-by-extrude-are-not-imported-yet`). Their
  title is `Onshape import: ...`; the body includes affected documents, examples, the repair
  evidence, the Onshape feature timeline, reproduction steps, and a privacy note.
- **Repair / difference tickets** use `onshape-repair:<change>:<entity>[:<kind>]`, for example
  `onshape-repair:added:feature:extrude` or `onshape-repair:changed:feature:sketch`. Their title
  is `Repair diff: ...`; the body explains that the difference is a local manual repair, not an
  importer report, and lists field-level changes.
- **Repaired status** on a missing example:
  - `present-in-repaired` — the same-named feature/part/mate was added in the repaired copy;
  - `changed-in-repaired` — the same-named feature/part/mate exists but changed; the change
    summary is shown and is not a claim that the specific defect was fixed;
  - `covered-by-a-changed-feature` — no same-named counterpart; something else in the element
    changed (for example instances, a part result, or the element's features);
  - `removed-in-repaired` / absent — no usable counterpart. For mate defects, an added
    instance is not treated as a repaired mate.
- **Severity** comes from the importer report for missing tickets. Repair tickets are `high`
  when they correspond to a skipped feature or add a missing part/instance; otherwise `medium`.
- **Filing**: the upstream importer tracker is [rvdende/cadrs](https://github.com/rvdende/cadrs/issues);
  extractor workflow issues can go to this repository. Drafts contain ready-made search links
  for both. Nothing is uploaded automatically.

## Source provenance

The installed AppImage `~/AppImages/cadrs_onshape_importer.appimage` (version 0.1.10) is a
**local build** from
[`xitix/cadrs`](https://github.com/xitix/cadrs) branch `onshape-importer-v2`, commit
`d265fc3003dd069003f3f60458df2f4539f3354a` (tag `onshape-importer-v0.1.10`, based on
`rvdende/cadrs` `445a6deb`). The modifiable sources are preserved under
[`sources/importer/`](sources/importer/) (`tools/onshape/` Electron app, `crates/cadrs_onshape/`,
the relevant `.github` files, and the required `cadrs_core` patch). Full hash evidence and
rebuild/overlay instructions are in [`docs/SOURCES.md`](docs/SOURCES.md) and
[`sources/README.md`](sources/README.md).

Note: the GitHub release asset for the same tag is a **different CI build** with a different
embedded `cadrs-onshape` binary. The installed AppImage is the local build, not the release
download. The extractor itself is independent of that binary; it reads the run report and
`.cadrs` packages.

## Builds (AppImage)

A fresh local AppImage build lives in `builds/`:

- `builds/cadrs_onshape_importer-0.1.10-local-20261215.AppImage` — 0.1.10 rebuilt from
  `sources/cadrs-fork` (tag `onshape-importer-v0.1.10`, commit `d265fc30`) overlaid with
  `sources/importer/`; SHA-256
  `f11f295b8b64a6e1b3a2732dc9fe47d2614b6ad6c0f5ffdaecad325c650eea24`; details in
  [`builds/README.md`](builds/README.md).
- The installed `~/AppImages/cadrs_onshape_importer.appimage` was **not** replaced. It remains
  the earlier local 0.1.10 build (`0a83e384…`).

Build it again with:

```sh
scripts/build-appimage.sh
```

The build needs the full cadrs fork checkout at `sources/cadrs-fork` (gitignored, about 8.7 GB)
with the app's `node_modules` and the Rust target cache. If it is missing, clone it first:

```sh
git clone --branch onshape-importer-v0.1.10 https://github.com/xitix/cadrs.git sources/cadrs-fork
(cd sources/cadrs-fork/tools/onshape/desktop && npm ci --no-audit --no-fund)
```

The script overlays `sources/importer/` over the checkout, runs the app tests and
`tools/onshape/build.sh`, then copies the new AppImage into `builds/` with a `.sha256` file.
`builds/` artifacts and the full checkout are gitignored. This is a rebuild of the 0.1.10
Electron importer; the extractor is a separate Node CLI and is not bundled into the AppImage.

## Repository layout

```
bin/onshape-extractor.mjs   CLI (analyze, compare, import)
src/ron.mjs                 dependency-free RON reader
src/zip.mjs                 minimal .cadrs ZIP reader
src/cadrs.mjs               RON -> normalized documents/features/parts/assembly
src/diff.mjs                semantic diff and feature summaries
src/analyze.mjs             importer report + comparison -> tickets
src/tickets.mjs             Markdown drafts, INDEX.md, tickets.json
src/report.mjs              analysis.md / comparison.md
scripts/build-appimage.sh   local AppImage build (needs sources/cadrs-fork)
sources/importer/           preserved 0.1.10 importer source snapshot
sources/cadrs-fork/         full fork build checkout (gitignored, ~8.7 GB)
builds/                     local AppImage builds, logs, caches (artifacts gitignored)
repaired/                   local repaired .cadrs packages (gitignored)
reports/                    generated analysis and tickets (gitignored)
docs/SOURCES.md             provenance, hashes, rebuild instructions
docs/EXAMPLE.md             sanitized walkthrough of the worked example
test/                       synthetic fixtures and tests (no private design data)
```

## Tests

```sh
npm test
# or: node --test test/*.test.mjs
```

The suite covers RON parsing, ZIP/cadrs loading, the semantic diff, ticket rendering and the
CLI end to end using small synthetic documents. No Onshape access, AppImage, Rust toolchain or
network is needed.

## Limitations and privacy

- The extractor does not scrape Onshape or rebuild geometry. It consumes the importer's JSON
  report and compares stored `document.ron` feature trees. A `present-in-repaired`,
  `changed-in-repaired` or `covered-by-a-changed-feature` status is evidence of a difference,
  not proof that the repaired document rebuilds to the intended shape.
- The Onshape side is what the importer report lists. Features or elements the importer does
  not report (the worked example's raw data had an assembly pattern/explode and BOM tabs that
  were not in the report) are not surfaced as tickets; auditing raw scrapes independently of
  the report is future work. Use `import-report.json` rather than the importer's text reports
  when they disagree.
- The RON reader is intentionally a subset of RON covering what cadrs writes today. Future
  document formats may need an update; the tests pin the current constructs.
- Matching repaired files relies on document names; keep one repaired package per report
  document. Multiple documents with the same name are ambiguous.
- Relationship between a repaired feature and a skipped Onshape feature is by name first, then
  related-key heuristics. Renamed workarounds are flagged in the ticket notes rather than
  silently assumed.
- Only scrape documents you own or have the right to copy. Ticket drafts include Onshape/cadrs
  document ids and feature names; review them before filing, and do not attach private `.cadrs`
  or scraped files unless the owner allows it. The generated `reports/` directory is not
  committed for this reason.

## License

MIT. The preserved importer sources are from `xitix/cadrs` / `rvdende/cadrs`; see the licenses in
that project. This repository's original extractor code and docs are MIT-licensed.
