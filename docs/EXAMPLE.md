# Worked example: imported vs locally repaired

This walks through one real (private) Onshape document that was imported with the cadrs Onshape
Importer 0.1.10 and then repaired by hand in cadrs. Only aggregate facts and generic feature
kinds are shown here; the imported and repaired `.cadrs` files, the scraped JSON, all document
ids and all feature ids stay local and are not committed. The generated outputs are kept under
`reports/` (gitignored), together with the full independent walkthrough.

## Inputs

- an importer run folder with `import-report.json` and `cadrs/<document>.cadrs`);
- a locally repaired `<document>.cadrs` package of the same document.

The comparison was run with:

```sh
node bin/onshape-extractor.mjs analyze "$RUN_DIR" \
  --repaired "$REPAIRED_DIR" --out reports/example
```

## Import side (from the importer's report)

- 1 document, 2 Part Studios, 2 assemblies;
- 24 reported features: **11 full, 3 partial, 10 skipped**;
- 3 Onshape parts, **0 matched**;
- 17 missing-feature ticket groups (25 defect records).

The importer report is the source of truth for these numbers. In this run the importer's
human-readable `bug-report.md` and `missing-summary.txt` disagreed with the JSON on one Part
Studio timeline and on some totals; the extractor uses `import-report.json` only.

## Repaired-vs-imported delta

| Measure | Result |
|---|---|
| Features | 13 → 21: **8 added, 0 removed, 1 changed**, 12 unchanged |
| Added feature kinds | 1 `SheetMetalModel`, 1 `SheetMetal` (Flange), 2 `Extrude`, 2 `Sketch`, 1 `Chamfer`, 1 `Thread` |
| Changed feature | one `Sketch`: **one construction line added**, points/constraints unchanged |
| Parts | +1 (a previously missing part, created by the sheet-metal model) |
| Assembly instances | +2 (one per assembly, referencing the new part; one restores a missing instance, the other is an extra root-level instance relative to Onshape) |
| Mates | unchanged (1 → 1) |
| Elements | 4 matched, 0 added, 0 removed |

The added features are not a one-to-one copy of the skipped Onshape features:

- five added features reuse the **name** of a skipped Onshape feature (sheet-metal model,
  flange, two extrudes, external thread) — the repaired document demonstrates that cadrs can
  represent these constructs, so the gap is on the importer side;
- three added features have **new names** not present in the Onshape timeline (two sketches and
  a chamfer) — the repair tickets flag these as workarounds whose mapping is unknown;
- names are only a hint: an independent geometry check found that the repaired extrude names do
  not line up with the Onshape extrudes of the same name, and that one skipped cut's sketch has
  no repaired counterpart. This is why the repair tickets include the feature summary and
  parameters rather than claiming exact equivalence.

The changed sketch only gained a construction line; the dropped model-edge references and the
`MIDPOINT` constraints reported by the importer are still missing. The repair did **not** restore
those parts. This is why the extractor labels the missing example
`changed-in-repaired` (not "fixed") and prints the change summary.

## What the repair proves and what it does not

- It shows that cadrs already supports sheet-metal start/flange, sketches on faces,
  remove-extrudes from sketch regions, chamfer, external thread, the resulting second part and
  assembly instances of that part. Those are importer-side gaps, not kernel gaps.
- It does not prove the repaired document rebuilds to the Onshape geometry: `.cadrs` stores
  feature trees and metadata but no B-rep/tessellation. The extractor never rebuilds or
  re-measures either document.
- Some Onshape gaps remain in the repaired file: skipped sketches/cuts without a counterpart,
  a missing planar mate, and the three drawing elements. A missing-feature ticket can therefore
  have some examples with a local counterpart and others without — the example status is
  per-occurrence.
- The extractor trusts the importer report for the Onshape side. In this run the scraped data
  contained assembly features (a pattern and an explode) that the report did not list, and BOM
  tabs that were not among the reported elements. The independent local walkthrough records
  these as possible gaps; the extractor does not yet audit raw scrapes independently of the
  report.

## Tickets produced

For this example the extractor wrote 26 drafts:

- **17 missing-function tickets** — the importer's own groups, enriched with a local-repair
  status, repair evidence, and links to related repair tickets;
- **9 repair/difference tickets** — one per (change, kind): 6 added feature kinds
  (`Extrude`, `Sketch`, `SheetMetal`, `SheetMetalModel`, `Thread`, `Chamfer`), 1 added part,
  1 added assembly instance, 1 changed sketch.

Highlights a maintainer can act on:

- `onshape-import:sheetmetalstart:sheet-metal-models-by-extrude-are-not-imported-yet` now has a
  repaired `SheetMetalModel` counterpart with its depth/operation parameters;
- `onshape-import:part:missing-part` has a repaired added part, and the assembly instance
  tickets have the repaired instances that reference it;
- the changed sketch is captured by
  `onshape-repair:changed:feature:sketch` with the exact field changes;
- the repaired-copy-only features and the extra root-level assembly instance are captured by
  the repair tickets, including the `Chamfer` workaround that has no Onshape feature.

Ticket drafts are local files and are not posted automatically. They include document and
feature names; redact what you need and do not attach private `.cadrs` or scraped files before
filing.

## Reproduce

```sh
# after generating the run and the repaired copy
node bin/onshape-extractor.mjs analyze "$RUN_DIR" --repaired "$REPAIRED_DIR" --out reports/example
# or, standalone:
node bin/onshape-extractor.mjs compare "$REPAIRED_DIR/<document>.cadrs" "$RUN_DIR/cadrs/<document>.cadrs"
npm test
```
