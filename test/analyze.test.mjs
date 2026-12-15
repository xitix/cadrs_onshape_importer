import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeRun, compareFiles, slug } from '../src/analyze.mjs';
import { writeCadrs, documentRon, sketchFeature, extrudeFeature, partEntry, partStudioElement, assemblyElement, assemblyInstance, mate } from './helpers.mjs';

function importedDoc() {
  return documentRon({
    name: 'Bracket Demo',
    elements: [
      partStudioElement({
        features: [
          sketchFeature({ id: 'sketch1', name: 'Sketch 1', curveCount: 1 }),
          extrudeFeature({ id: 'extrude0', name: 'Extrude 0', depth: 20 }),
        ],
        parts: [partEntry({ featureId: 'extrude0', name: 'Part 1' })],
      }),
      assemblyElement({
        instances: [assemblyInstance({ id: 'inst1', feature: 'extrude0' })],
        mates: [mate({ id: 'mate1', name: 'Cylindrical 1' })],
      }),
    ],
  });
}

function repairedDoc() {
  return documentRon({
    name: 'Bracket Demo',
    elements: [
      partStudioElement({
        features: [
          sketchFeature({ id: 'sketch1', name: 'Sketch 1', curveCount: 2 }),
          extrudeFeature({ id: 'extrude0', name: 'Extrude 0', depth: 20 }),
          extrudeFeature({ id: 'extrude1', name: 'Extrude 1', depth: 10 }),
        ],
        parts: [
          partEntry({ featureId: 'extrude0', name: 'Part 1' }),
          partEntry({ featureId: 'extrude1', name: 'Part 2' }),
        ],
      }),
      assemblyElement({
        instances: [
          assemblyInstance({ id: 'inst1', feature: 'extrude0' }),
          assemblyInstance({ id: 'inst2', feature: 'extrude1', index: 2 }),
        ],
        mates: [mate({ id: 'mate1', name: 'Cylindrical 1' })],
      }),
    ],
  });
}

function report() {
  return {
    kind: 'cadrs-onshape-import',
    schema: 1,
    tool: { name: 'cadrs-onshape', version: '0.2.9' },
    user: 'test',
    dry_run: false,
    summary: {
      documents: 1, failed_documents: 0, clean_part_studios: 0, defects: 6,
      features: { full: 2, partial: 0, skipped: 1, suppressed: 0, total: 3 },
      part_studios: 1, parts: { matched: 0, total: 2 }, tickets: 5,
    },
    documents: [{
      name: 'Bracket Demo', onshape_id: 'onshape-demo', cadrs_id: 'cadrs-demo', elapsed_s: 0.1,
      counts: {
        elements: 3, features: { full: 2, partial: 0, skipped: 1, suppressed: 0 },
        part_studios: 1, parts: { matched: 0, total: 2 },
      },
      elements: [
        {
          name: 'Part Studio 1', kind: 'partstudio', imported: true,
          counts: { full: 2, partial: 0, skipped: 1, suppressed: 0 },
          features: [
            { name: 'Sketch 1', kind: 'newSketch', outcome: 'full', notes: [] },
            { name: 'Extrude 0', kind: 'extrude', outcome: 'full', notes: [] },
            { name: 'Extrude 1', kind: 'extrude', outcome: 'skipped', notes: ['none of its 1 selections could be translated'] },
          ],
          parts: [], parts_matched: 0, notes: [], assembly: null,
        },
        {
          name: 'Assembly 1', kind: 'assembly', imported: true,
          counts: { full: 0, partial: 1, skipped: 0, suppressed: 0 },
          features: [{ name: 'Cylindrical 1', kind: 'mate', outcome: 'full', notes: [] }],
          parts: [], parts_matched: 0, notes: [],
          assembly: { instances: { placed: 1, total: 2 }, mates: { placed: 1, total: 1 } },
        },
        {
          name: 'Drawing 1', kind: 'application', imported: false,
          counts: { full: 0, partial: 0, skipped: 0, suppressed: 0 },
          features: [], parts: [], parts_matched: 0, notes: ['no cadrs equivalent yet'], assembly: null,
        },
      ],
      defects: [],
    }],
    tickets: [
      {
        key: 'onshape-import:extrude:none-of-n-selections-could-be-translated',
        severity: 'high', count: 1, feature_kinds: ['extrude'], outcomes: ['skipped'],
        reason: 'none of its N selections could be translated',
        examples: [{ document: 'Bracket Demo', element: 'Part Studio 1', feature: 'Extrude 1', outcome: 'skipped', reason: 'none of its 1 selections could be translated' }],
      },
      {
        key: 'onshape-import:part:missing-part', severity: 'high', count: 1,
        feature_kinds: ['part'], outcomes: ['missing'], reason: 'part is missing (Onshape has 123.4 mm³)',
        examples: [{ document: 'Bracket Demo', element: 'Part Studio 1', feature: 'Part 2', outcome: 'missing', reason: 'part is missing (Onshape has 123.4 mm³)' }],
      },
      {
        key: 'onshape-import:assembly:instances-not-placed', severity: 'high', count: 1,
        feature_kinds: ['assembly'], outcomes: ['partial'], reason: '1 of 2 instances placed',
        examples: [{ document: 'Bracket Demo', element: 'Assembly 1', feature: '', outcome: 'partial', reason: '1 of 2 instances placed' }],
      },
      {
        key: 'onshape-import:assembly:mates-not-imported', severity: 'medium', count: 1,
        feature_kinds: ['assembly'], outcomes: ['partial'], reason: '1 of 2 mates imported',
        examples: [{ document: 'Bracket Demo', element: 'Assembly 1', feature: '', outcome: 'partial', reason: '1 of 2 mates imported' }],
      },
      {
        key: 'onshape-import:element:no-cadrs-equivalent-yet', severity: 'high', count: 1,
        feature_kinds: ['application'], outcomes: ['note'], reason: 'no cadrs equivalent yet',
        examples: [{ document: 'Bracket Demo', element: 'Drawing 1', feature: 'Drawing 1', outcome: 'note', reason: 'no cadrs equivalent yet' }],
      },
    ],
  };
}

function makeRun({ withRepaired = true } = {}) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'onshape-analyze-'));
  const runDir = path.join(tmp, 'run');
  fs.mkdirSync(path.join(runDir, 'cadrs'), { recursive: true });
  fs.writeFileSync(path.join(runDir, 'import-report.json'), JSON.stringify(report(), null, 2));
  writeCadrs(path.join(runDir, 'cadrs', 'Bracket Demo.cadrs'), importedDoc());
  let repaired = null;
  if (withRepaired) {
    repaired = path.join(tmp, 'repaired');
    fs.mkdirSync(repaired);
    writeCadrs(path.join(repaired, 'Bracket Demo.cadrs'), repairedDoc());
  }
  return { tmp, runDir, repaired };
}

test('analyzeRun joins importer defects with repaired-document differences', () => {
  const { runDir, repaired } = makeRun();
  const a = analyzeRun({ runDir, repaired, now: '2026-01-01T00:00:00.000Z' });
  assert.equal(a.tool.name, 'cadrs-onshape-extractor');
  assert.equal(a.run.importerVersion, '0.2.9');
  assert.equal(a.documents.length, 1);
  assert.equal(a.documents[0].name, 'Bracket Demo');
  assert.equal(a.documents[0].runCadrs, path.join(runDir, 'cadrs', 'Bracket Demo.cadrs'));
  assert.equal(a.documents[0].repairedCadrs, path.join(repaired, 'Bracket Demo.cadrs'));
  assert.equal(a.summary.comparisons, 1);
  assert.equal(a.summary.missingTickets, 5);
  assert.equal(a.summary.repairTickets, 4);
  assert.equal(a.tickets.length, 9);
  assert.deepEqual(a.warnings, []);
  assert.deepEqual(a.documents[0].comparisonSummary.features, { added: 1, removed: 0, changed: 1, unchanged: 1 });

  const missing = new Map(a.tickets.filter((t) => t.origin === 'missing').map((t) => [t.key, t]));
  const extrude = missing.get('onshape-import:extrude:none-of-n-selections-could-be-translated');
  assert.equal(extrude.examples[0].repaired.status, 'present-in-repaired');
  assert.equal(extrude.examples[0].repaired.feature, 'Extrude 1');
  assert.equal(extrude.examples[0].repaired.change, 'added');
  assert.equal(extrude.repairEvidence.length, 1);
  assert.match(extrude.repairEvidence[0].summary, /Extrude \(op New, depth 10 mm/);
  assert.ok(extrude.relatedKeys.some((k) => k.startsWith('onshape-repair:added:feature:extrude')));
  assert.equal(extrude.timeline.length, 3);
  assert.equal(extrude.timeline[2].cadrs, 'skipped');
  assert.match(extrude.title, /Onshape import: `extrude`/);

  const part = missing.get('onshape-import:part:missing-part');
  assert.equal(part.examples[0].repaired.status, 'present-in-repaired');
  assert.equal(part.examples[0].repaired.change, 'added');
  assert.ok(part.relatedKeys.some((k) => k.startsWith('onshape-repair:added:part')));

  const instances = missing.get('onshape-import:assembly:instances-not-placed');
  assert.equal(instances.examples[0].repaired.status, 'covered-by-a-changed-feature');
  assert.equal(instances.examples[0].repaired.featureKind, 'instance');
  assert.ok(instances.relatedKeys.some((k) => k.startsWith('onshape-repair:added:instance')));

  // No mate changed, so a mate defect must not be marked as repaired.
  const mates = missing.get('onshape-import:assembly:mates-not-imported');
  assert.equal(mates.examples[0].repaired, null);
  assert.equal(mates.repairEvidence.length, 0);

  // Drawing elements are not in the .cadrs document at all.
  const drawing = missing.get('onshape-import:element:no-cadrs-equivalent-yet');
  assert.equal(drawing.examples[0].repaired, null);

  const repair = a.tickets.filter((t) => t.origin === 'repair');
  assert.equal(repair.length, 4);
  const addedExtrude = repair.find((t) => t.key === 'onshape-repair:added:feature:extrude');
  assert.equal(addedExtrude.severity, 'high'); // Onshape says Extrude 1 was skipped
  assert.equal(addedExtrude.occurrences, 1);
  assert.match(addedExtrude.title, /Repair diff: `Extrude` feature\(s\) added/);
  assert.match(addedExtrude.examples[0].reason, /Extrude/);
  const changedSketch = repair.find((t) => t.key === 'onshape-repair:changed:feature:sketch');
  assert.match(changedSketch.examples[0].reason, /curves 1→2/);
  assert.equal(changedSketch.repairEvidence[0].changes.length > 0, true);
  const addedPart = repair.find((t) => t.key === 'onshape-repair:added:part');
  assert.match(addedPart.examples[0].reason, /Part 2/);
  assert.equal(addedPart.severity, 'high');
});

test('a changed repaired feature is reported as changed-in-repaired, not as a fix', () => {
  const { runDir, repaired } = makeRun();
  const reportFile = path.join(runDir, 'import-report.json');
  const r = JSON.parse(fs.readFileSync(reportFile, 'utf8'));
  r.tickets.push({
    key: 'onshape-import:newsketch:n-model-edge-s-not-found', severity: 'medium', count: 1,
    feature_kinds: ['newSketch'], outcomes: ['partial'], reason: '1 model edge(s) not found',
    examples: [{ document: 'Bracket Demo', element: 'Part Studio 1', feature: 'Sketch 1', outcome: 'partial', reason: '1 model edge(s) not found' }],
  });
  fs.writeFileSync(reportFile, JSON.stringify(r, null, 2));
  const a = analyzeRun({ runDir, repaired, now: '2026-01-01T00:00:00.000Z' });
  const t = a.tickets.find((x) => x.key === 'onshape-import:newsketch:n-model-edge-s-not-found');
  assert.equal(t.examples[0].repaired.status, 'changed-in-repaired');
  assert.equal(t.examples[0].repaired.change, 'changed');
  assert.match(t.examples[0].repaired.summary, /curves 1→2/);
  assert.ok(t.relatedKeys.includes('onshape-repair:changed:feature:sketch'));
  assert.ok(t.notes.some((n) => /changed rather than newly added/.test(n)));
});

test('analyzeRun works without a repaired copy', () => {
  const { runDir } = makeRun({ withRepaired: false });
  const a = analyzeRun({ runDir, now: '2026-01-01T00:00:00.000Z' });
  assert.equal(a.summary.comparisons, 0);
  assert.equal(a.summary.missingTickets, 5);
  assert.equal(a.summary.repairTickets, 0);
  assert.equal(a.tickets.length, 5);
  for (const t of a.tickets) {
    assert.equal(t.origin, 'missing');
    for (const ex of t.examples) assert.equal(ex.repaired, null);
  }
  assert.equal(a.documents[0].repairedCadrs, null);
  assert.equal(a.documents[0].comparison, null);
});

test('analyzeRun labels missing parts and reports unmatched repaired files', () => {
  const { tmp, runDir, repaired } = makeRun();
  const other = path.join(tmp, 'Other.cadrs');
  writeCadrs(other, documentRon({ name: 'Other' }));
  fs.copyFileSync(other, path.join(repaired, 'Other.cadrs'));
  const a = analyzeRun({ runDir, repaired, now: '2026-01-01T00:00:00.000Z' });
  assert.ok(a.warnings.some((w) => /unmatched repaired/.test(w)));
});

test('compareFiles is a standalone diff with no report needed', () => {
  const { tmp, runDir, repaired } = makeRun();
  const cmp = compareFiles(path.join(runDir, 'cadrs', 'Bracket Demo.cadrs'), path.join(repaired, 'Bracket Demo.cadrs'), { now: '2026-01-01T00:00:00.000Z' });
  assert.equal(cmp.imported.name, 'Bracket Demo');
  assert.equal(cmp.repaired.name, 'Bracket Demo');
  assert.equal(cmp.diff.summary.features.added, 1);
  assert.equal(cmp.diff.summary.features.changed, 1);
});

test('slug is filesystem-safe', () => {
  assert.equal(slug('Sheet Metal 1/2: A_B'), 'sheet-metal-1-2-a-b');
  assert.equal(slug('---'), '');
});
