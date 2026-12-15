// Read a `.cadrs` package (or a bare document.ron) into a small, stable model
// that the comparison and report code can use without knowing RON.

import fs from 'node:fs';
import path from 'node:path';
import { parseRon, field, isStruct, isVariant } from './ron.mjs';
import { readZip, ZipError } from './zip.mjs';

export class CadrsError extends Error {}

export function isCadrsZip(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50;
}

// Load and parse a document from a `.cadrs` ZIP or a plain document.ron.
// Returns { path, source, document (AST), model (normalized), entries? }.
export function loadCadrs(file) {
  const resolved = path.resolve(file);
  let buf;
  try { buf = fs.readFileSync(resolved); } catch (e) { throw new CadrsError(`cannot read ${file}: ${e.message}`); }
  let ronText;
  let source = 'ron';
  let entries = null;
  if (isCadrsZip(buf)) {
    source = 'cadrs';
    let zip;
    try { zip = readZip(buf); } catch (e) { throw new CadrsError(`${file}: ${e.message}`); }
    entries = zip;
    const ron = zip.get('document.ron');
    if (!ron) throw new CadrsError(`${file}: package has no document.ron`);
    ronText = ron.toString('utf8');
  } else {
    ronText = buf.toString('utf8');
  }
  let ast;
  try { ast = parseRon(ronText); } catch (e) { throw new CadrsError(`${file}: ${e.message}`); }
  const docNode = field(ast, 'document');
  if (!docNode) throw new CadrsError(`${file}: RON has no document field (is this a cadrs document?)`);
  return { path: resolved, source, document: docNode, model: normalizeDocument(ast), entries };
}

// Parse a document.ron string (used by tests and by callers with in-memory data).
export function parseCadrsDocument(ronText, label = '<document.ron>') {
  const ast = parseRon(ronText);
  const docNode = field(ast, 'document');
  if (!docNode) throw new CadrsError(`${label}: RON has no document field`);
  return { document: docNode, model: normalizeDocument(ast) };
}

function stringOf(node) {
  if (!node) return null;
  if (node.t === 'string') return node.v;
  if (node.t === 'tuple' && node.items.length === 1) return stringOf(node.items[0]);
  if (node.t === 'variant') return stringOf(node.value);
  return null;
}

export function idOf(node) {
  if (!node) return null;
  if (node.t === 'string') return node.v;
  if (node.t === 'tuple' || node.t === 'list') {
    // ids are serialized as ("uuid"), sometimes via a struct with a uuid field.
    if (node.items && node.items.length) return stringOf(node.items[0]) ?? null;
    return null;
  }
  if (node.t === 'variant' && node.name === 'Some') return idOf(node.value);
  if (isStruct(node)) {
    const u = field(node, 'uuid') || field(node, 'id');
    return u ? idOf(u) : null;
  }
  return null;
}

// `Some(x)` -> x; `None` -> null.
export function unwrapSome(node) {
  if (!node) return null;
  if (isVariant(node) && node.name === 'Some') return node.value;
  if (node.t === 'ident' && node.v === 'None') return null;
  return node;
}

export function displayName(node) {
  const v = unwrapSome(node);
  if (!v) return null;
  if (v.t === 'string') return v.v;
  if (v.t === 'tuple') {
    for (const item of v.items) {
      const s = displayName(item);
      if (s) return s;
    }
  }
  return null;
}

function variantName(node) {
  if (!node) return 'unknown';
  if (node.t === 'variant') return node.name;
  if (node.t === 'ident') return node.v;
  return node.t;
}

function normalizeFeature(node) {
  const id = idOf(field(node, 'id'));
  const name = field(node, 'name')?.v ?? null;
  const kindNode = field(node, 'kind');
  const kind = variantName(kindNode);
  // Payloads are either a struct (PartStudio, Mate) or a tuple holding one
  // struct (Sketch, Extrude, ...). Keep the original node for exact diffs.
  let payload = isVariant(kindNode) ? kindNode.value : null;
  if (payload && payload.t === 'tuple' && payload.items.length === 1) payload = payload.items[0];
  return { id, name, kind, kindNode, payload, raw: node };
}

function normalizePart(node) {
  const part = field(node, 'part');
  const ref = isStruct(part) ? part : null;
  const featureId = ref ? idOf(field(ref, 'feature')) : null;
  const indexNode = ref ? field(ref, 'index') : null;
  const index = indexNode && typeof indexNode.v === 'number' ? indexNode.v : null;
  return {
    name: displayName(field(node, 'name')),
    featureId,
    index,
    hidden: field(node, 'hidden')?.v ?? false,
    key: `${featureId ?? '?'}:${index ?? '?'}`,
    raw: node,
  };
}

function normalizeInstance(node) {
  const src = field(node, 'source');
  let kind = 'unknown', elementId = null, partFeature = null, partIndex = null;
  if (isVariant(src)) {
    kind = src.name;
    const payload = src.value && src.value.t === 'tuple' && src.value.items.length === 1 ? src.value.items[0] : src.value;
    elementId = idOf(field(payload, 'element'));
    const part = field(payload, 'part');
    if (isStruct(part)) {
      partFeature = idOf(field(part, 'feature'));
      const pi = field(part, 'index');
      partIndex = pi && typeof pi.v === 'number' ? pi.v : null;
    }
  }
  return {
    id: idOf(field(node, 'id')),
    name: displayName(field(node, 'name')),
    sourceKind: kind,
    elementId,
    partFeature,
    partIndex,
    index: field(node, 'index')?.v ?? null,
    key: idOf(field(node, 'id')) ?? `${kind}:${elementId}:${partFeature}:${partIndex}`,
    raw: node,
  };
}

function normalizeMate(node) {
  const kindNode = field(node, 'kind');
  const kind = variantName(kindNode);
  let mateType = null;
  const payload = isVariant(kindNode) ? kindNode.value : null;
  if (payload) {
    const p = payload.t === 'tuple' && payload.items.length === 1 ? payload.items[0] : payload;
    const mt = isStruct(p) ? field(p, 'mate_type') : null;
    if (mt) mateType = mt.t === 'ident' ? mt.v : mt.name ?? null;
  }
  return {
    id: idOf(field(node, 'id')),
    name: field(node, 'name')?.v ?? null,
    kind,
    mateType,
    raw: node,
  };
}

function normalizeElement(node) {
  const id = idOf(field(node, 'id'));
  const name = field(node, 'name')?.v ?? null;
  const kindNode = field(node, 'kind');
  const kind = variantName(kindNode);
  let payload = isVariant(kindNode) ? kindNode.value : null;
  if (payload && payload.t === 'tuple' && payload.items.length === 1) payload = payload.items[0];

  const featuresNode = isStruct(payload) ? field(payload, 'features') : null;
  const features = (featuresNode?.items || []).map(normalizeFeature);
  const partsNode = isStruct(payload) ? field(payload, 'parts') : null;
  const parts = (partsNode?.items || []).map(normalizePart);

  const assemblyNode = field(node, 'assembly');
  let assembly = null;
  if (isStruct(assemblyNode)) {
    const instances = (field(assemblyNode, 'instances')?.items || []).map(normalizeInstance);
    const mates = (field(assemblyNode, 'mates')?.items || []).map(normalizeMate);
    assembly = { instances, mates };
  }

  return { id, name, kind, features, parts, assembly, raw: node, kindNode, payload };
}

export function normalizeDocument(ast) {
  const doc = field(ast, 'document');
  if (!doc) throw new CadrsError('not a cadrs document: missing top-level document');
  const elements = (field(doc, 'elements')?.items || []).map(normalizeElement);
  return {
    version: field(ast, 'version')?.v ?? null,
    meta: field(ast, 'meta') ?? null,
    id: idOf(field(doc, 'id')),
    name: field(doc, 'name')?.v ?? null,
    units: field(doc, 'units') ?? null,
    elements,
    raw: ast,
    documentNode: doc,
  };
}

// Human-oriented lookup used by the comparison report: which feature owns a
// given part reference (per Part Studio).
export function featureByPartReference(element, part) {
  if (!part) return null;
  return element.features.find((f) => f.id === part.featureId) || null;
}
