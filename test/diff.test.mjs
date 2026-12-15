import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCadrsDocument } from '../src/cadrs.mjs';
import { diffDocuments, diffAst, astEqual, describeFeature } from '../src/diff.mjs';
import { parseRon } from '../src/ron.mjs';
import { documentRon, sketchFeature, extrudeFeature, partEntry, partStudioElement, assemblyElement, assemblyInstance, mate } from './helpers.mjs';

function importedDoc() {
  return parseCadrsDocument(documentRon({
    name: 'Bracket Demo',
    elements: [
      partStudioElement({
        features: [
          sketchFeature({ id: 'sketch1', name: 'Sketch 1', curveCount: 1 }),
          extrudeFeature({ id: 'extrude1', name: 'Extrude 1', depth: 25, symmetric: false }),
        ],
        parts: [partEntry({ featureId: 'extrude1', name: 'Part 1' })],
      }),
      assemblyElement({
        instances: [assemblyInstance({ id: 'inst1', feature: 'extrude1' })],
        mates: [mate({ id: 'mate1', name: 'Cylindrical 1' })],
      }),
    ],
  })).model;
}

function repairedDoc() {
  return parseCadrsDocument(documentRon({
    name: 'Bracket Demo',
    elements: [
      partStudioElement({
        features: [
          sketchFeature({ id: 'sketch1', name: 'Sketch 1', curveCount: 2 }),
          extrudeFeature({ id: 'extrude1', name: 'Extrude 1', depth: 30, symmetric: true }),
          extrudeFeature({ id: 'extrude2', name: 'Extrude 2', depth: 10, sketchIds: ['sketch1'] }),
        ],
        parts: [
          partEntry({ featureId: 'extrude1', name: 'Part 1' }),
          partEntry({ featureId: 'extrude2', name: 'Part 2' }),
        ],
      }),
      assemblyElement({
        instances: [assemblyInstance({ id: 'inst1', feature: 'extrude1' }), assemblyInstance({ id: 'inst2', feature: 'extrude2', index: 2 })],
        mates: [mate({ id: 'mate1', name: 'Cylindrical 1', mateType: 'Planar' }), mate({ id: 'mate2', name: 'Planar 1', mateType: 'Planar' })],
      }),
    ],
  })).model;
}

test('diffAst reports scalar changes and list insertions', () => {
  const a = parseRon('(x: 1, list: [1, 2], nested: (y: 2.0))');
  const b = parseRon('(x: 2, list: [1, 2, 3], nested: (y: 2.000000000001))');
  const changes = diffAst(a, b, '', []);
  assert.ok(changes.some((c) => c.path === 'x' && c.kind === 'changed'));
  assert.ok(changes.some((c) => c.path === 'list' && c.kind === 'length'));
  assert.ok(changes.some((c) => c.path === 'list[+]' && c.kind === 'added'));
  // The tiny float difference is within tolerance and should not be reported.
  assert.ok(!changes.some((c) => c.path.startsWith('nested')));
  assert.equal(astEqual(parseRon('0.1'), parseRon('0.100001')), false); // too far for the 1e-9 relative tolerance
  assert.equal(astEqual(parseRon('(x: 0.1)'), parseRon('(x: 0.10000000001)')), true);
});

test('diffDocuments finds added and changed features, parts, instances and mates', () => {
  const diff = diffDocuments(importedDoc(), repairedDoc());
  assert.deepEqual(diff.summary.features, { added: 1, removed: 0, changed: 2, unchanged: 0 });
  assert.deepEqual(diff.summary.parts, { added: 1, removed: 0, changed: 0 });
  assert.equal(diff.summary.instances.added, 1);
  assert.equal(diff.summary.mates.added, 1);
  assert.equal(diff.summary.mates.changed, 1);
  assert.equal(diff.summary.elements.matched, 2);
  assert.equal(diff.document.idDiffers, false);
  assert.equal(diff.document.nameChanged, false);

  const sketch = diff.changes.find((c) => c.entity === 'feature' && c.name === 'Sketch 1');
  assert.equal(sketch.change, 'changed');
  assert.match(sketch.summary, /curves 1→2/);
  assert.ok(sketch.changes.some((c) => c.path === 'geometry.curves'));
  const extrude = diff.changes.find((c) => c.entity === 'feature' && c.name === 'Extrude 1');
  assert.match(extrude.summary, /depth 25 mm→30 mm/);
  assert.match(extrude.summary, /symmetric false→true/);
  const added = diff.changes.find((c) => c.entity === 'feature' && c.name === 'Extrude 2');
  assert.equal(added.change, 'added');
  assert.match(added.summary, /Extrude \(op New, depth 10 mm/);
  const part = diff.changes.find((c) => c.entity === 'part' && c.change === 'added');
  assert.match(part.summary, /Part 2/);
  const inst = diff.changes.find((c) => c.entity === 'instance' && c.change === 'added');
  assert.match(inst.summary, /Part Studio 1 \/ Part 2/);
  assert.ok(diff.changes.some((c) => c.entity === 'mate' && c.change === 'changed'));
  assert.ok(diff.changes.some((c) => c.entity === 'mate' && c.change === 'added'));
});

test('a construction-only sketch change is labelled as construction', () => {
  const a = parseCadrsDocument(documentRon({
    elements: [partStudioElement({ features: [sketchFeature({ id: 'sketch1', name: 'Sketch 1', curveCount: 1 })] })],
  })).model;
  const b = parseCadrsDocument(documentRon({
    elements: [partStudioElement({ features: [sketchFeature({ id: 'sketch1', name: 'Sketch 1', curveCount: 1, constructionCurve: true })] })],
  })).model;
  const diff = diffDocuments(a, b);
  const change = diff.changes.find((c) => c.entity === 'feature');
  assert.match(change.summary, /curves 1→2 \(\+Line \(construction\)×1\)/);
  assert.ok(change.changes.some((c) => c.kind === 'added' && c.after === 'Line (construction)'));
});

test('diffDocuments sees no changes for identical documents', () => {
  const diff = diffDocuments(importedDoc(), importedDoc());
  assert.deepEqual(diff.summary.features, { added: 0, removed: 0, changed: 0, unchanged: 2 });
  assert.deepEqual(diff.summary.parts, { added: 0, removed: 0, changed: 0 });
  assert.equal(diff.changes.length, 0);
});

test('features are matched by name when ids were regenerated', () => {
  const a = parseCadrsDocument(documentRon({
    elements: [partStudioElement({ features: [sketchFeature({ id: 'old-id', name: 'Sketch 1' })] })],
  })).model;
  const b = parseCadrsDocument(documentRon({
    elements: [partStudioElement({ features: [sketchFeature({ id: 'new-id', name: 'Sketch 1' })] })],
  })).model;
  const diff = diffDocuments(a, b);
  assert.equal(diff.summary.features.changed, 1);
  const change = diff.changes.find((c) => c.entity === 'feature');
  assert.equal(change.idChanged, true);
  assert.match(change.summary, /matched by name/);
  assert.match(change.summary, /feature id changed/);
});

test('an element added on the repaired side is reported', () => {
  const a = parseCadrsDocument(documentRon({ elements: [] })).model;
  const b = parseCadrsDocument(documentRon({ elements: [partStudioElement({ features: [] })] })).model;
  const diff = diffDocuments(a, b);
  assert.equal(diff.summary.elements.added, 1);
  assert.equal(diff.changes[0].entity, 'element');
  assert.equal(diff.changes[0].change, 'added');
});

test('describeFeature summarises geometry and parameters', () => {
  const model = repairedDoc();
  const ps = model.elements[0];
  assert.match(describeFeature(ps.features[0]), /Sketch \(plane Top; 2 points, 2 curves/);
  assert.match(describeFeature(ps.features[1]), /Extrude \(op New, depth 30 mm, symmetric/);
  assert.match(describeFeature(ps.features[2]), /depth 10 mm/);
});
