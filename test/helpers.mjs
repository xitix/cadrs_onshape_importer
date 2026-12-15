// Test helpers: build small synthetic cadrs documents (RON) and .cadrs ZIPs
// without committing any real Onshape design data.

import fs from 'node:fs';
import zlib from 'node:zlib';

export const q = (s) => JSON.stringify(String(s));

export function sketchFeature({ id, name, plane = 'Top', pointCount = 2, curveCount = 1, constructionCurve = false, constraints = ['Horizontal'], dimensions = [] }) {
  const points = [];
  for (let i = 0; i < pointCount; i++) points.push(`(value: Some((pos: (x: ${i}.0, y: ${i + 1}.0))), version: 1)`);
  const curves = [];
  for (let i = 0; i < curveCount; i++) curves.push(`(value: Some((kind: Line(a: (idx: 1, version: 1), b: (idx: 2, version: 1)), construction: false)), version: 1)`);
  if (constructionCurve) curves.push(`(value: Some((kind: Line(a: (idx: 1, version: 1), b: (idx: 2, version: 1)), construction: true)), version: 1)`);
  const cons = constraints.map((kind) => `(value: Some(${kind}((a: 1))), version: 1)`);
  const dims = dimensions.map((kind) => `(value: Some((kind: ${kind}(a: (idx: 1, version: 1), b: (idx: 2, version: 1)), value: 10.0, offset: 0.0, along: 0.0, driven: false)), version: 1)`);
  const geom = `(points: [${points.join(', ')}], curves: [${curves.join(', ')}], dimensions: [${dims.join(', ')}], constraints: [${cons.join(', ')}])`;
  return `(id: (${q(id)}), name: ${q(name)}, kind: Sketch((plane: Some(${plane}), disable_imprinting: false, geometry: ${geom})))`;
}

export function extrudeFeature({ id, name, op = 'New', depth = 25, symmetric = false, sketchIds = ['sketch1'], regions = 0 }) {
  const sketches = sketchIds.map((s) => `(${q(s)})`).join(', ');
  const regs = Array.from({ length: regions }, (_, i) => `(value: ${i}, version: 1)`).join(', ');
  return `(id: (${q(id)}), name: ${q(name)}, kind: Extrude((regions: [${regs}], sketches: [${sketches}], faces: [], body: Solid, thin: (thickness1: 5.0, thickness1_expr: "5 mm", thickness2: 0.0, thickness2_expr: "0 mm", flip_wall: false, mid_plane: false), op: ${op}, merge_all: false, merge_scope: [], end: Blind, depth: ${depth}.0, depth_expr: ${q(depth + ' mm')}, up_to: None, offset: None, flip: false, symmetric: ${symmetric}, start_offset: None, direction: None, second: None)))`;
}

export function partEntry({ featureId, name, index = 0 }) {
  const nm = name ? `Some((${q(name)}))` : 'None';
  return `(part: (feature: (${q(featureId)}), index: ${index}), name: ${nm}, hidden: false, appearance: Some(((rgb: (157, 207, 237), alpha: 255))))`;
}

export function partStudioElement({ id = 'ps1', name = 'Part Studio 1', features = [], parts = [] }) {
  return `(id: (${q(id)}), name: ${q(name)}, kind: PartStudio(features: [${features.join(', ')}], parts: [${parts.join(', ')}]))`;
}

export function assemblyInstance({ id, element = 'ps1', feature = 'extrude1', partIndex = 0, index = 1, fixed = true }) {
  return `(id: (${q(id)}), source: Part(element: (${q(element)}), part: (feature: (${q(feature)}), index: ${partIndex})), index: ${index}, pose: (rotation: ((1.0, 0.0, 0.0), (0.0, 1.0, 0.0), (0.0, 0.0, 1.0)), translation: (0.0, 0.0, 0.0)), fixed: ${fixed})`;
}

export function mate({ id, name, mateType = 'Cylindrical' }) {
  return `(id: (${q(id)}), name: ${q(name)}, kind: Mate((mate_type: ${mateType}, connectors: (), offset: None, limits: None)))`;
}

export function assemblyElement({ id = 'asm1', name = 'Assembly 1', instances = [], mates = [] }) {
  const parts = [];
  if (instances.length) parts.push(`instances: [${instances.join(', ')}]`);
  if (mates.length) parts.push(`mates: [${mates.join(', ')}]`);
  return `(id: (${q(id)}), name: ${q(name)}, kind: Assembly, assembly: (${parts.join(', ')}))`;
}

export function documentRon({ name = 'Bracket Demo', id = 'doc-test', elements = [] }) {
  return `(
    version: 5,
    meta: (created: 1, modified: 2, created_by: "test", modified_by: "test", owned_by: "test", last_opened: None, trashed: None),
    document: (
        id: (${q(id)}),
        name: ${q(name)},
        elements: [${elements.join(', ')}],
        units: (length: Millimeter, mass: Kilogram, decimals: 3, angle_decimals: 3),
    ),
)`;
}

// Minimal ZIP writer (stored or deflated entries). The extractor's reader does
// not check CRC32, so zeros are enough for these fixtures.
export function buildZip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, data, method = 0] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const comp = method === 8 ? zlib.deflateRawSync(raw) : raw;
    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);
    locals.push(local, comp);
    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);
    centrals.push(central);
    offset += local.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const cdOffset = offset;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, cd, eocd]);
}

// Write a .cadrs package with document.ron, manifest.ron and a tiny thumbnail.
export function writeCadrs(file, ronText, { method = 8 } = {}) {
  const zip = buildZip([
    ['document.ron', ronText, method],
    ['manifest.ron', '(version: 5)', 0],
    ['thumbnail.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]), 0],
  ]);
  fs.writeFileSync(file, zip);
}
