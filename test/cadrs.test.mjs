import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readZip } from '../src/zip.mjs';
import { loadCadrs, parseCadrsDocument, CadrsError } from '../src/cadrs.mjs';
import { buildZip, writeCadrs, documentRon, sketchFeature, extrudeFeature, partEntry, partStudioElement, assemblyElement, assemblyInstance } from './helpers.mjs';

test('readZip reads stored and deflated entries', () => {
  const zip = buildZip([
    ['a.txt', 'hello', 0],
    ['b/ron.txt', '(x: 1)', 8],
  ]);
  const entries = readZip(zip);
  assert.equal(entries.get('a.txt').toString(), 'hello');
  assert.equal(entries.get('b/ron.txt').toString(), '(x: 1)');
  assert.equal(entries.get('missing'), undefined);
});

test('loadCadrs reads a .cadrs package and normalizes features', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onshape-cadrs-'));
  const file = path.join(dir, 'Bracket Demo.cadrs');
  const ron = documentRon({
    name: 'Bracket Demo',
    elements: [
      partStudioElement({
        features: [sketchFeature({ id: 'sketch1', name: 'Sketch 1' }), extrudeFeature({ id: 'extrude1', name: 'Extrude 1' })],
        parts: [partEntry({ featureId: 'extrude1', name: 'Part 1' })],
      }),
      assemblyElement({ instances: [assemblyInstance({ id: 'inst1' })], mates: [] }),
    ],
  });
  writeCadrs(file, ron);
  const loaded = loadCadrs(file);
  assert.equal(loaded.source, 'cadrs');
  assert.equal(loaded.model.name, 'Bracket Demo');
  assert.equal(loaded.model.elements.length, 2);
  const ps = loaded.model.elements[0];
  assert.equal(ps.kind, 'PartStudio');
  assert.equal(ps.features.length, 2);
  assert.equal(ps.features[0].kind, 'Sketch');
  assert.match(ps.features[0].name, /Sketch 1/);
  assert.equal(ps.features[1].kind, 'Extrude');
  assert.equal(ps.parts.length, 1);
  assert.equal(ps.parts[0].name, 'Part 1');
  assert.equal(ps.parts[0].featureId, 'extrude1');
  const asm = loaded.model.elements[1];
  assert.equal(asm.kind, 'Assembly');
  assert.equal(asm.assembly.instances.length, 1);
  assert.equal(asm.assembly.instances[0].sourceKind, 'Part');
  assert.equal(asm.assembly.instances[0].elementId, 'ps1');
});

test('loadCadrs accepts a bare document.ron too', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onshape-ron-'));
  const file = path.join(dir, 'document.ron');
  fs.writeFileSync(file, documentRon({ name: 'Bare', elements: [] }));
  const loaded = loadCadrs(file);
  assert.equal(loaded.source, 'ron');
  assert.equal(loaded.model.name, 'Bare');
  assert.deepEqual(loaded.model.elements, []);
});

test('parseCadrsDocument exposes the generic AST as well as the model', () => {
  const { model } = parseCadrsDocument(documentRon({ elements: [] }));
  assert.equal(model.version, 5);
  assert.equal(model.units.t, 'struct');
});

test('bad packages fail with a useful message', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'onshape-bad-'));
  const notZip = path.join(dir, 'broken.cadrs');
  fs.writeFileSync(notZip, 'not a zip');
  assert.throws(() => loadCadrs(notZip), CadrsError);
  const folder = path.join(dir, 'folder.cadrs');
  fs.mkdirSync(folder);
  assert.throws(() => loadCadrs(folder), CadrsError);
});
