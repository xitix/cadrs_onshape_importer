import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeCadrs, documentRon, sketchFeature, extrudeFeature, partEntry, partStudioElement } from './helpers.mjs';

const BIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'onshape-extractor.mjs');

function makeRun() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'onshape-cli-'));
  const runDir = path.join(tmp, 'run');
  fs.mkdirSync(path.join(runDir, 'cadrs'), { recursive: true });
  const imported = documentRon({
    name: 'CLI Demo',
    elements: [partStudioElement({ features: [sketchFeature({ id: 'sketch1', name: 'Sketch 1' })], parts: [] })],
  });
  const repaired = documentRon({
    name: 'CLI Demo',
    elements: [partStudioElement({ features: [sketchFeature({ id: 'sketch1', name: 'Sketch 1', curveCount: 2 }), extrudeFeature({ id: 'extrude1', name: 'Extrude 1' })], parts: [partEntry({ featureId: 'extrude1', name: 'Part 1' })] })],
  });
  writeCadrs(path.join(runDir, 'cadrs', 'CLI Demo.cadrs'), imported);
  const repDir = path.join(tmp, 'repaired');
  fs.mkdirSync(repDir);
  writeCadrs(path.join(repDir, 'CLI Demo.cadrs'), repaired);
  const report = {
    kind: 'cadrs-onshape-import', schema: 1, tool: { name: 'cadrs-onshape', version: '0.2.9' }, user: 'test',
    summary: { documents: 1, features: { full: 1, partial: 0, skipped: 1, suppressed: 0, total: 2 }, parts: { matched: 0, total: 1 }, defects: 2, tickets: 1 },
    documents: [{
      name: 'CLI Demo', onshape_id: 'onshape-cli', cadrs_id: 'cadrs-cli', counts: {},
      elements: [{
        name: 'Part Studio 1', kind: 'partstudio', imported: true,
        counts: { full: 1, partial: 0, skipped: 1, suppressed: 0 },
        features: [
          { name: 'Sketch 1', kind: 'newSketch', outcome: 'full', notes: [] },
          { name: 'Extrude 1', kind: 'extrude', outcome: 'skipped', notes: ['none of its 1 selections could be translated'] },
        ],
        parts: [], notes: [], assembly: null,
      }],
      defects: [],
    }],
    tickets: [{
      key: 'onshape-import:extrude:none-of-its-n-selections-could-be-translated', severity: 'high', count: 1,
      feature_kinds: ['extrude'], outcomes: ['skipped'], reason: 'none of its N selections could be translated',
      examples: [{ document: 'CLI Demo', element: 'Part Studio 1', feature: 'Extrude 1', outcome: 'skipped', reason: 'none of its 1 selections could be translated' }],
    }],
  };
  fs.writeFileSync(path.join(runDir, 'import-report.json'), JSON.stringify(report));
  return { tmp, runDir, repDir };
}

test('CLI analyze writes analysis, report and tickets', () => {
  const { tmp, runDir, repDir } = makeRun();
  const outDir = path.join(tmp, 'out');
  const stdout = execFileSync(process.execPath, [BIN, 'analyze', runDir, '--repaired', repDir, '--out', outDir], { encoding: 'utf8' });
  assert.match(stdout, /Analyzed 1 document/);
  assert.match(stdout, /Missing-function tickets: 1/);
  assert.match(stdout, /repair\/difference tickets: 3/); // added feature, added part, changed feature
  assert.ok(fs.existsSync(path.join(outDir, 'analysis.json')));
  assert.ok(fs.existsSync(path.join(outDir, 'analysis.md')));
  const index = path.join(outDir, 'tickets', 'INDEX.md');
  assert.ok(fs.existsSync(index));
  const analysis = JSON.parse(fs.readFileSync(path.join(outDir, 'analysis.json'), 'utf8'));
  assert.equal(analysis.tickets.length, 4);
  const md = fs.readFileSync(path.join(outDir, 'analysis.md'), 'utf8');
  assert.match(md, /Local comparison/);
  assert.match(md, /Extrude 1/);
  const indexText = fs.readFileSync(index, 'utf8');
  assert.match(indexText, /onshape-import:extrude/);
  assert.match(indexText, /onshape-repair:added:feature:extrude/);
});

test('CLI analyze --json prints the analysis and --no-tickets skips drafts', () => {
  const { tmp, runDir, repDir } = makeRun();
  const outDir = path.join(tmp, 'out');
  const stdout = execFileSync(process.execPath, [BIN, 'analyze', runDir, '--repaired', repDir, '--out', outDir, '--json', '--no-tickets'], { encoding: 'utf8' });
  const analysis = JSON.parse(stdout);
  assert.equal(analysis.documents[0].name, 'CLI Demo');
  assert.equal(analysis.tickets.length, 4);
  assert.ok(fs.existsSync(path.join(outDir, 'analysis.json')));
  assert.ok(!fs.existsSync(path.join(outDir, 'tickets')));
});

test('CLI compare is standalone and supports --json and --out', () => {
  const { tmp, runDir, repDir } = makeRun();
  const imported = path.join(runDir, 'cadrs', 'CLI Demo.cadrs');
  const repaired = path.join(repDir, 'CLI Demo.cadrs');
  const stdout = execFileSync(process.execPath, [BIN, 'compare', repaired, imported, '--json'], { encoding: 'utf8' });
  const cmp = JSON.parse(stdout);
  assert.equal(cmp.diff.summary.features.added, 1);
  assert.equal(cmp.diff.summary.features.changed, 1);
  const outDir = path.join(tmp, 'cmp-out');
  const text = execFileSync(process.execPath, [BIN, 'compare', repaired, imported, '--out', outDir], { encoding: 'utf8' });
  assert.match(text, /Wrote/);
  assert.ok(fs.existsSync(path.join(outDir, 'comparison.json')));
  assert.ok(fs.existsSync(path.join(outDir, 'comparison.md')));
  const md = fs.readFileSync(path.join(outDir, 'comparison.md'), 'utf8');
  assert.match(md, /curves 1→2/);
});

test('CLI help and version', () => {
  const help = execFileSync(process.execPath, [BIN, '--help'], { encoding: 'utf8' });
  assert.match(help, /onshape-extractor analyze/);
  assert.match(help, /onshape-extractor compare/);
  assert.match(help, /onshape-extractor import/);
  const version = execFileSync(process.execPath, [BIN, '--version'], { encoding: 'utf8' }).trim();
  assert.equal(version, '0.1.0');
});
