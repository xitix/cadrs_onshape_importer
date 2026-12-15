// Semantic comparison of two cadrs documents: elements, Part Studio features
// and parts, and assembly instances and mates. The imported document is the
// baseline; the locally repaired document is what we compare against.

import { canonical, field, isStruct, isVariant, shortValue } from './ron.mjs';
import { unwrapSome, displayName } from './cadrs.mjs';

const NUM_EPS = 1e-9;

function numbersClose(a, b) {
  if (a.v === null || b.v === null || !Number.isFinite(a.v) || !Number.isFinite(b.v)) return a.raw === b.raw;
  const scale = Math.max(1, Math.abs(a.v), Math.abs(b.v));
  return Math.abs(a.v - b.v) <= NUM_EPS * scale;
}

export function astEqual(a, b) {
  if (a === b) return true;
  if (!a || !b) return false;
  if (canonical(a) === canonical(b)) return true;
  if (a.t !== b.t) return false;
  switch (a.t) {
    case 'number': return numbersClose(a, b);
    case 'ident': return a.v === b.v;
    case 'string': case 'bool': case 'char': return a.v === b.v;
    case 'unit': return true;
    case 'variant': return a.name === b.name && astEqual(a.value, b.value);
    case 'tuple': case 'list':
      if (a.items.length !== b.items.length) return false;
      for (let i = 0; i < a.items.length; i++) if (!astEqual(a.items[i], b.items[i])) return false;
      return true;
    case 'struct': {
      if (a.fields.length !== b.fields.length) return false;
      const bm = new Map(b.fields.map((f) => [f.key, f.value]));
      for (const f of a.fields) {
        if (!bm.has(f.key)) return false;
        if (!astEqual(f.value, bm.get(f.key))) return false;
      }
      return true;
    }
    case 'map': {
      if (a.entries.length !== b.entries.length) return false;
      const bm = new Map(b.entries.map((e) => [canonical(e.key), e.value]));
      for (const e of a.entries) {
        const k = canonical(e.key);
        if (!bm.has(k) || !astEqual(e.value, bm.get(k))) return false;
      }
      return true;
    }
    default: return false;
  }
}

// Recursively collect human-readable changes. Lists of unequal length are
// compared as multisets so an inserted item shows up as `+ item` rather than
// shifting every following index; equal-length lists are compared item by item.
export function diffAst(a, b, path, out = [], opts = {}) {
  const max = opts.max ?? 200;
  const push = (entry) => {
    if (out.length < max) out.push(entry);
    else if (out.length === max) out.push({ path, kind: 'truncated', before: '', after: `more than ${max} changes` });
  };
  if (astEqual(a, b)) return out;
  if (!a || !b || a.t !== b.t) {
    push({ path, kind: 'changed', before: shortValue(a), after: shortValue(b) });
    return out;
  }
  if (a.t === 'struct') {
    const bm = new Map(b.fields.map((f) => [f.key, f.value]));
    const am = new Map(a.fields.map((f) => [f.key, f.value]));
    const join = (k) => (path ? `${path}.${k}` : k);
    for (const [k, v] of am) {
      if (!bm.has(k)) push({ path: join(k), kind: 'removed', before: shortValue(v), after: '' });
      else diffAst(v, bm.get(k), join(k), out, opts);
    }
    for (const [k, v] of bm) if (!am.has(k)) push({ path: join(k), kind: 'added', before: '', after: shortValue(v) });
    return out;
  }
  if (a.t === 'tuple') {
    const n = Math.max(a.items.length, b.items.length);
    if (a.items.length !== b.items.length) push({ path, kind: 'length', before: String(a.items.length), after: String(b.items.length) });
    for (let i = 0; i < n; i++) {
      if (i >= a.items.length) push({ path: `${path}[${i}]`, kind: 'added', before: '', after: shortValue(b.items[i]) });
      else if (i >= b.items.length) push({ path: `${path}[${i}]`, kind: 'removed', before: shortValue(a.items[i]), after: '' });
      else diffAst(a.items[i], b.items[i], `${path}[${i}]`, out, opts);
    }
    return out;
  }
  if (a.t === 'list') {
    if (a.items.length === b.items.length) {
      for (let i = 0; i < a.items.length; i++) diffAst(a.items[i], b.items[i], `${path}[${i}]`, out, opts);
      return out;
    }
    push({ path, kind: 'length', before: String(a.items.length), after: String(b.items.length) });
    const { added, removed } = multisetDelta(a.items, b.items);
    const m = /(?:^|\.)geometry\.(points|curves|dimensions|constraints)$/.exec(path);
    const describeItem = (it) => (m ? sketchItemLabel(it, m[1]) : shortValue(it));
    for (const it of removed) push({ path: `${path}[-]`, kind: 'removed', before: describeItem(it), after: '' });
    for (const it of added) push({ path: `${path}[+]`, kind: 'added', before: '', after: describeItem(it) });
    return out;
  }
  if (a.t === 'variant') {
    if (a.name !== b.name) push({ path, kind: 'changed', before: a.name, after: b.name });
    else diffAst(a.value, b.value, path, out, opts);
    return out;
  }
  if (a.t === 'map') {
    push({ path, kind: 'changed', before: shortValue(a), after: shortValue(b) });
    return out;
  }
  push({ path, kind: 'changed', before: shortValue(a), after: shortValue(b) });
  return out;
}

function multisetDelta(aItems, bItems) {
  const counts = new Map();
  for (const it of aItems) {
    const k = canonical(it);
    counts.set(k, (counts.get(k) || 0) + 1);
  }
  const added = [];
  for (const it of bItems) {
    const k = canonical(it);
    const n = counts.get(k) || 0;
    if (n > 0) counts.set(k, n - 1);
    else added.push(it);
  }
  const removed = [];
  for (const it of aItems) {
    const k = canonical(it);
    const n = counts.get(k) || 0;
    if (n > 0) { removed.push(it); counts.set(k, n - 1); }
  }
  return { added, removed };
}

// A feature's payload is usually `Kind((struct))`; SheetMetal wraps a variant
// (`Flange(...)`) whose payload holds the actual fields.
export function payloadInfo(feature) {
  let node = feature.payload;
  let subtype = null;
  if (isVariant(node)) {
    subtype = node.name;
    node = node.value;
    while (node && (node.t === 'tuple' || node.t === 'list') && node.items && node.items.length === 1) node = node.items[0];
  }
  while (node && (node.t === 'tuple' || node.t === 'list') && node.items && node.items.length === 1) node = node.items[0];
  return { node, subtype, struct: isStruct(node) ? node : null };
}

function scalarOf(node) {
  if (!node) return null;
  if (node.t === 'ident') return node.v;
  if (node.t === 'variant') return node.name;
  if (node.t === 'string') return node.v;
  if (node.t === 'number' || node.t === 'bool') return node.raw ?? String(node.v);
  return null;
}

// Kind of a sketch list item (curve, constraint, dimension, point).
function sketchItemKind(item, listName) {
  const some = unwrapSome(field(item, 'value'));
  if (!some) return null;
  let node = some;
  if (node.t === 'tuple' || node.t === 'list') node = node.items[0];
  if (!node) return null;
  if (isVariant(node)) return node.name;
  if (isStruct(node)) {
    const k = field(node, 'kind');
    if (isVariant(k)) return k.name;
    if (listName === 'points') return 'Point';
    if (listName === 'dimensions') return 'Dimension';
    return null;
  }
  return null;
}

function sketchItemLabel(item, listName) {
  const some = unwrapSome(field(item, 'value'));
  if (!some) return 'None';
  let node = some;
  if (node.t === 'tuple' || node.t === 'list') node = node.items[0];
  if (!node) return 'unknown';
  if (isVariant(node)) return node.name;
  if (isStruct(node)) {
    const k = field(node, 'kind');
    const kind = isVariant(k) ? k.name : (listName === 'points' ? 'Point' : listName === 'dimensions' ? 'Dimension' : 'unknown');
    if (listName === 'curves' && field(node, 'construction')?.v) return `${kind} (construction)`;
    return kind;
  }
  return 'unknown';
}

function sketchListInfo(geometry, listName) {
  const node = field(geometry, listName);
  const items = node?.items || [];
  const kinds = new Map();
  for (const it of items) {
    const k = sketchItemKind(it, listName) ?? 'unknown';
    kinds.set(k, (kinds.get(k) || 0) + 1);
  }
  return { items, kinds };
}

function kindSummary(map) {
  return [...map].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k, n]) => `${k}×${n}`);
}

function sketchGeometrySummary(feature) {
  const geometry = field(payloadInfo(feature).struct, 'geometry');
  if (!isStruct(geometry)) return null;
  return {
    points: sketchListInfo(geometry, 'points'),
    curves: sketchListInfo(geometry, 'curves'),
    dimensions: sketchListInfo(geometry, 'dimensions'),
    constraints: sketchListInfo(geometry, 'constraints'),
  };
}

export function describeFeature(feature, featureNames) {
  const { struct, subtype } = payloadInfo(feature);
  const k = feature.kind + (subtype ? `/${subtype}` : '');
  const s = struct;
  const get = (name) => (s ? field(s, name) : null);
  const sc = (name) => scalarOf(get(name));
  const listLen = (name) => (get(name)?.items ? get(name).items.length : 0);
  switch (feature.kind) {
    case 'Sketch': {
      const plane = get('plane');
      const ps = describePlane(plane, featureNames);
      const g = sketchGeometrySummary(feature);
      const counts = g ? `; ${g.points.items.length} points, ${g.curves.items.length} curves, ${g.dimensions.items.length} dimensions, ${g.constraints.items.length} constraints` : '';
      return `Sketch (plane ${ps}${counts})`;
    }
    case 'Extrude': {
      const regions = listLen('regions'), faces = listLen('faces');
      const src = [`${listLen('sketches')} sketch(es)`];
      if (regions) src.push(`${regions} region(s)`);
      if (faces) src.push(`${faces} face(s)`);
      return `Extrude (op ${sc('op') ?? '?'}${sc('depth_expr') ? `, depth ${sc('depth_expr')}` : ''}${get('symmetric')?.v ? ', symmetric' : ''}; ${src.join(', ')})`;
    }
    case 'SheetMetalModel':
      return `SheetMetalModel (operation ${sc('operation') ?? '?'}${sc('depth_expr') ? `, depth ${sc('depth_expr')}` : ''}${get('symmetric')?.v ? ', symmetric' : ''})`;
    case 'SheetMetal':
      return `${k} (${sc('distance_expr') ? `distance ${sc('distance_expr')}` : ''}${sc('angle_expr') ? `, angle ${sc('angle_expr')}` : ''}${sc('offset_expr') ? `, offset ${sc('offset_expr')}` : ''})`;
    case 'Thread':
      return `Thread (standard ${sc('standard') ?? '?'}, size ${sc('size') ?? '?'}, pitch ${sc('pitch') ?? '?'}${sc('length_expr') ? `, length ${sc('length_expr')}` : ''})`;
    case 'Chamfer':
      return `Chamfer (kind ${sc('kind') ?? sc('measurement') ?? '?'}${sc('distance_expr') ? `, distance ${sc('distance_expr')}` : ''}${sc('angle_expr') ? `, angle ${sc('angle_expr')}` : ''}; ${listLen('entities')} edge(s))`;
    case 'Hole': {
      const spec = get('spec');
      const specText = isStruct(spec)
        ? [scalarOf(field(spec, 'standard')), scalarOf(field(spec, 'style')), scalarOf(field(spec, 'hole_type')), scalarOf(field(spec, 'size'))].filter(Boolean).join('/')
        : '';
      return `Hole (${specText || 'spec'}${specText ? '; ' : ''}${listLen('points')} point(s))`;
    }
    default: {
      if (!s) return k;
      const bits = [];
      for (const f of s.fields) {
        const v = scalarOf(f.value);
        if (v !== null) bits.push(`${f.key}=${v}`);
        else if (f.value.t === 'list') bits.push(`${f.key}[${f.value.items.length}]`);
        if (bits.length >= 6) break;
      }
      return bits.length ? `${k} (${bits.join(', ')})` : k;
    }
  }
}

function unwrapPlane(node, featureNames) {
  let n = unwrapSome(node);
  for (let i = 0; i < 4 && n; i++) {
    if (n.t === 'tuple' || n.t === 'list') { if (n.items && n.items.length === 1) { n = n.items[0]; continue; } }
    if (n.t === 'variant' && n.name === 'Face') {
      let p = n.value;
      if (p && (p.t === 'tuple' || p.t === 'list') && p.items && p.items.length === 1) p = p.items[0];
      if (isStruct(p)) {
        const f = field(p, 'feature');
        const id = f && (f.t === 'string' ? f.v : f.items && f.items[0] && f.items[0].v);
        const resolved = id && featureNames ? featureNames.get(id) : null;
        return `Face of feature ${resolved || (id ? id.slice(0, 8) : '?')}`;
      }
      return 'Face';
    }
    break;
  }
  if (!n) return 'none';
  if (n.t === 'ident') return n.v;
  if (n.t === 'variant') return n.name;
  return shortValue(n, 40);
}

function describePlane(node, featureNames) {
  if (!node) return 'none';
  return unwrapPlane(node, featureNames);
}

function sketchSummary(a, b, changes, featureNames) {
  const ga = sketchGeometrySummary(a);
  const gb = sketchGeometrySummary(b);
  const bits = [];
  const planeA = field(payloadInfo(a).struct, 'plane');
  const planeB = field(payloadInfo(b).struct, 'plane');
  if (!astEqual(planeA, planeB)) bits.push(`plane ${describePlane(planeA, featureNames)} → ${describePlane(planeB, featureNames)}`);
  if (ga && gb) {
    for (const name of ['points', 'curves', 'dimensions', 'constraints']) {
      const la = ga[name], lb = gb[name];
      if (la.items.length === lb.items.length) {
        let changed = 0;
        for (let i = 0; i < la.items.length; i++) if (!astEqual(la.items[i], lb.items[i])) changed++;
        if (changed) bits.push(`${name}: ${changed} changed`);
        continue;
      }
      const { added, removed } = multisetDelta(la.items, lb.items);
      const addedKinds = new Map(), removedKinds = new Map();
      for (const it of added) { const k = sketchItemLabel(it, name); addedKinds.set(k, (addedKinds.get(k) || 0) + 1); }
      for (const it of removed) { const k = sketchItemLabel(it, name); removedKinds.set(k, (removedKinds.get(k) || 0) + 1); }
      let text = `${name} ${la.items.length}→${lb.items.length}`;
      const plus = kindSummary(addedKinds), minus = kindSummary(removedKinds);
      if (plus.length) text += ` (+${plus.join(', ')})`;
      if (minus.length) text += ` (−${minus.join(', ')})`;
      bits.push(text);
    }
  }
  const other = changes.filter((c) => !/^geometry\.(points|curves|dimensions|constraints)/.test(c.path));
  for (const c of other.slice(0, 3)) bits.push(`${c.path}: ${c.before} → ${c.after}`);
  return bits.length ? bits.join('; ') : 'payload differs';
}

const EXTRUDE_FIELDS = ['op', 'end', 'symmetric', 'thin', 'body', 'flip', 'merge_all', 'merge_scope', 'sketches', 'regions', 'faces', 'up_to', 'start_offset', 'second'];

function extrudeSummary(a, b) {
  const sa = payloadInfo(a).struct, sb = payloadInfo(b).struct;
  if (!sa || !sb) return 'payload differs';
  const bits = [];
  const depthA = field(sa, 'depth'), depthB = field(sb, 'depth');
  const depthExprA = field(sa, 'depth_expr'), depthExprB = field(sb, 'depth_expr');
  if (!astEqual(depthA, depthB) || !astEqual(depthExprA, depthExprB)) {
    bits.push(`depth ${scalarOf(depthExprA) ?? scalarOf(depthA)}→${scalarOf(depthExprB) ?? scalarOf(depthB)}`);
  }
  for (const key of EXTRUDE_FIELDS) {
    const va = field(sa, key), vb = field(sb, key);
    if (astEqual(va, vb)) continue;
    if (va && vb && va.t === 'list' && vb.t === 'list') {
      bits.push(`${key} ${va.items.length}→${vb.items.length}`);
      continue;
    }
    if (va && vb && va.t === 'struct' && vb.t === 'struct') {
      const c = diffAst(va, vb, key, []);
      bits.push(`${key}: ${c.slice(0, 3).map((x) => `${x.path.replace(/^[^.]*\.?/, '')} ${x.before}→${x.after}`).join(', ')}`);
      continue;
    }
    bits.push(`${key} ${scalarOf(va) ?? shortValue(va)}→${scalarOf(vb) ?? shortValue(vb)}`);
  }
  return bits.length ? bits.join('; ') : 'payload differs';
}

const GENERIC_FIELDS = ['operation', 'kind', 'measurement', 'distance_expr', 'distance', 'distance2_expr', 'angle_expr', 'angle', 'offset_expr', 'end', 'length_expr', 'diameter_expr', 'standard', 'size', 'pitch', 'symmetric', 'flip', 'alignment', 'entities', 'edges', 'points', 'sketches', 'curves', 'bends'];

function genericSummary(a, b, changes) {
  const sa = payloadInfo(a).struct, sb = payloadInfo(b).struct;
  const bits = [];
  if (sa && sb) {
    for (const key of GENERIC_FIELDS) {
      const va = field(sa, key), vb = field(sb, key);
      if (!va && !vb) continue;
      if (astEqual(va, vb)) continue;
      if (va && vb && va.t === 'list' && vb.t === 'list') bits.push(`${key} ${va.items.length}→${vb.items.length}`);
      else if (va && vb && va.t === 'struct' && vb.t === 'struct') bits.push(`${key}: changed`);
      else bits.push(`${key} ${scalarOf(va) ?? shortValue(va)}→${scalarOf(vb) ?? shortValue(vb)}`);
    }
  }
  if (!bits.length) {
    for (const c of changes.slice(0, 4)) bits.push(`${c.path}: ${c.before} → ${c.after}`);
  }
  return bits.length ? bits.join('; ') : 'payload differs';
}

// Diff two features of the same kind. Returns { summary, changes }.
export function diffFeature(a, b, opts = {}) {
  if (a.kind !== b.kind) {
    return {
      summary: `kind ${a.kind} → ${b.kind}`,
      changes: [{ path: 'kind', kind: 'changed', before: a.kind, after: b.kind }],
    };
  }
  // Compare payloads, not the wrapper: ids and names are reported separately
  // and a changed index position does not hide the field that changed.
  const changes = diffAst(a.payload, b.payload, '', [], { max: opts.max ?? 120 });
  const filtered = changes;
  const nameChanged = a.name !== b.name;
  if (!filtered.length && !nameChanged) {
    return { summary: 'feature id changed (same name and payload)', changes: [] };
  }
  let summary;
  if (a.kind === 'Sketch') summary = sketchSummary(a, b, filtered, opts.featureNames);
  else if (a.kind === 'Extrude') summary = extrudeSummary(a, b);
  else summary = genericSummary(a, b, filtered);
  const nameA = a.name, nameB = b.name;
  if (nameA !== nameB) summary = `name ${JSON.stringify(nameA)} → ${JSON.stringify(nameB)}; ${summary}`;
  return { summary, changes: filtered };
}

function mapFeatures(items) {
  const byId = new Map();
  const byName = new Map();
  for (const f of items) {
    if (f.id) byId.set(f.id, f);
    const nk = `${f.kind}\u0000${f.name}`;
    if (!byName.has(nk)) byName.set(nk, []);
    byName.get(nk).push(f);
  }
  return { byId, byName };
}

function matchItems(aItems, bItems, idFn, fallbackKeyFn) {
  const bById = new Map();
  for (const b of bItems) { const k = idFn(b); if (k && !bById.has(k)) bById.set(k, b); }
  const pairs = [];
  const usedA = new Set(), usedB = new Set();
  for (const a of aItems) {
    const k = idFn(a);
    const b = k ? bById.get(k) : null;
    if (b && !usedB.has(b)) { pairs.push({ a, b, by: 'id' }); usedA.add(a); usedB.add(b); }
  }
  if (fallbackKeyFn) {
    const bByFallback = new Map();
    for (const b of bItems) {
      if (usedB.has(b)) continue;
      const k = fallbackKeyFn(b);
      if (k && !bByFallback.has(k)) bByFallback.set(k, []);
      if (k) bByFallback.get(k).push(b);
    }
    for (const a of aItems) {
      if (usedA.has(a)) continue;
      const k = fallbackKeyFn(a);
      const list = k ? bByFallback.get(k) : null;
      if (list && list.length) {
        const b = list.shift();
        if (!usedB.has(b)) { pairs.push({ a, b, by: 'fallback' }); usedA.add(a); usedB.add(b); }
      }
    }
  }
  return {
    pairs,
    removed: aItems.filter((a) => !usedA.has(a)),
    added: bItems.filter((b) => !usedB.has(b)),
  };
}

function featureFallback(f) { return f.name ? `${f.kind}\u0000${f.name}` : null; }

function describeElementRef(model, elementId) {
  return model.elements.find((e) => e.id === elementId) || null;
}

function describeInstance(instance, model) {
  const el = instance.elementId ? describeElementRef(model, instance.elementId) : null;
  let partText = '';
  if (el) {
    const part = (el.parts || []).find((p) => p.featureId === instance.partFeature && p.index === instance.partIndex);
    const feat = part?.featureId ? el.features.find((f) => f.id === part.featureId) : null;
    const partName = part?.name || (feat ? feat.name : null) || (instance.partFeature ? `feature ${instance.partFeature.slice(0, 8)}` : null);
    partText = ` of ${el.name}${partName ? ` / ${partName}` : ''}`;
  }
  const src = instance.sourceKind === 'Part' ? `Part${partText}` : instance.sourceKind === 'Assembly' ? `Assembly${partText}` : instance.sourceKind;
  return `${src}${instance.index != null ? ` (instance index ${instance.index})` : ''}`;
}

function describeMate(mate) {
  return `${mate.kind}${mate.mateType ? `/${mate.mateType}` : ''}${mate.name ? ` "${mate.name}"` : ''}`;
}

function changesSummary(changes, max = 4) {
  if (!changes.length) return 'changed';
  const bits = changes.slice(0, max).map((c) => {
    if (c.kind === 'length') return `${c.path}: ${c.before}→${c.after}`;
    if (c.kind === 'added') return `${c.path} +${c.after}`;
    if (c.kind === 'removed') return `${c.path} −${c.before}`;
    return `${c.path || 'value'}: ${c.before}→${c.after}`;
  });
  return bits.join('; ') + (changes.length > max ? `; +${changes.length - max} more` : '');
}

function diffCollection(aItems, bItems, { idFn, fallbackKeyFn, describe, entity, element, elementKind, label, opts }) {
  const m = matchItems(aItems, bItems, idFn, fallbackKeyFn);
  const out = [];
  for (const { a, b, by } of m.pairs) {
    if (astEqual(a.raw, b.raw)) continue;
    const changes = diffAst(a.raw, b.raw, '', [], { max: opts.max ?? 80 }).filter((c) => c.path !== '.id');
    let summary;
    if (entity === 'instance') {
      const what = [];
      if (!astEqual(field(a.raw, 'pose'), field(b.raw, 'pose'))) what.push('pose changed');
      if (!astEqual(field(a.raw, 'source'), field(b.raw, 'source'))) what.push('source changed');
      if (!astEqual(field(a.raw, 'fixed'), field(b.raw, 'fixed'))) what.push('fixed changed');
      if (!astEqual(field(a.raw, 'index'), field(b.raw, 'index'))) what.push('index changed');
      summary = what.length ? what.join('; ') : changesSummary(changes);
    } else {
      summary = changesSummary(changes);
    }
    out.push({ entity, element, elementKind, change: 'changed', id: a.id ?? b.id, name: a.name ?? b.name ?? null, featureKind: a.kind ?? label, idChanged: by === 'fallback' && a.id !== b.id, summary, changes });
  }
  for (const a of m.removed) {
    const changes = [];
    out.push({ entity, element, elementKind, change: 'removed', id: a.id ?? null, name: a.name ?? null, featureKind: a.kind ?? label, summary: describe(a), changes });
  }
  for (const b of m.added) {
    const changes = [];
    out.push({ entity, element, elementKind, change: 'added', id: b.id ?? null, name: b.name ?? null, featureKind: b.kind ?? label, summary: describe(b), changes });
  }
  return out;
}

// Diff two normalized documents. `imported` is the baseline (usually the
// importer's output) and `repaired` is the locally edited copy.
export function diffDocuments(imported, repaired, opts = {}) {
  const out = {
    summary: {
      elements: { matched: 0, added: 0, removed: 0 },
      features: { added: 0, removed: 0, changed: 0, unchanged: 0 },
      parts: { added: 0, removed: 0, changed: 0 },
      instances: { added: 0, removed: 0, changed: 0 },
      mates: { added: 0, removed: 0, changed: 0 },
    },
    document: {
      imported: { name: imported.name, id: imported.id },
      repaired: { name: repaired.name, id: repaired.id },
      idDiffers: imported.id !== repaired.id,
      nameChanged: imported.name !== repaired.name,
      unitsChanged: canonical(imported.units) !== canonical(repaired.units),
      ignored: ['meta', 'document.id'],
    },
    elements: [],
    changes: [],
  };
  const unmatchedB = new Map(repaired.elements.map((e) => [e.id, e]));
  const usedB = new Set();
  const elementPairs = [];
  for (const a of imported.elements) {
    let b = unmatchedB.get(a.id);
    if (!b || usedB.has(b)) {
      // Fallback: same name, unique among the still-unmatched elements.
      const candidates = repaired.elements.filter((e) => !usedB.has(e) && e.name === a.name);
      if (candidates.length === 1) b = candidates[0];
      else b = null;
    }
    if (b) { usedB.add(b); elementPairs.push({ a, b, by: 'id' }); }
    else elementPairs.push({ a, b: null });
  }
  for (const b of repaired.elements) if (!usedB.has(b)) elementPairs.push({ a: null, b });

  for (const pair of elementPairs) {
    const { a, b } = pair;
    if (!a) {
      out.summary.elements.added++;
      const el = { id: b.id, name: b.name, kind: b.kind, change: 'added', features: [], parts: [], assembly: b.assembly, notes: [] };
      out.elements.push(el);
      out.changes.push({ entity: 'element', element: b.name, elementKind: b.kind, change: 'added', id: b.id, name: b.name, featureKind: b.kind, summary: `element added (${b.kind})`, changes: [] });
      continue;
    }
    if (!b) {
      out.summary.elements.removed++;
      const el = { id: a.id, name: a.name, kind: a.kind, change: 'removed', features: [], parts: [], assembly: a.assembly, notes: [] };
      out.elements.push(el);
      out.changes.push({ entity: 'element', element: a.name, elementKind: a.kind, change: 'removed', id: a.id, name: a.name, featureKind: a.kind, summary: `element removed (${a.kind})`, changes: [] });
      continue;
    }

    out.summary.elements.matched++;
    const el = {
      id: a.id,
      name: a.name,
      kind: a.kind,
      change: 'matched',
      features: [],
      parts: [],
      partsSummary: { added: 0, removed: 0, changed: 0 },
      assembly: null,
      notes: [],
    };
    if (a.id !== b.id) el.notes.push(`same name, different element id (${a.id} → ${b.id})`);
    if (a.name !== b.name) el.notes.push(`element renamed: ${JSON.stringify(a.name)} → ${JSON.stringify(b.name)}`);
    if (a.kind !== b.kind) el.notes.push(`element kind changed: ${a.kind} → ${b.kind}`);

    // Features (Part Studio).
    const featureNames = new Map();
    for (const f of [...a.features, ...b.features]) if (f.id && f.name) featureNames.set(f.id, f.name);
    const fm = matchItems(a.features, b.features, (f) => f.id, featureFallback);
    const featureChanges = [];
    for (const { a: fa, b: fb, by } of fm.pairs) {
      if (astEqual(fa.raw, fb.raw)) {
        out.summary.features.unchanged++;
        continue;
      }
      out.summary.features.changed++;
      const { summary, changes } = diffFeature(fa, fb, { ...opts, featureNames });
      const note = by === 'fallback' && fa.id !== fb.id ? `matched by name (id ${fa.id} → ${fb.id}); ` : '';
      const item = {
        entity: 'feature', element: a.name, elementKind: a.kind, change: 'changed',
        id: fa.id ?? fb.id, name: fb.name ?? fa.name, featureKind: fa.kind, nameChanged: fa.name !== fb.name,
        idChanged: fa.id !== fb.id, summary: note + summary, changes,
      };
      featureChanges.push(item);
      out.changes.push(item);
    }
    for (const fa of fm.removed) {
      out.summary.features.removed++;
      const item = { entity: 'feature', element: a.name, elementKind: a.kind, change: 'removed', id: fa.id, name: fa.name, featureKind: fa.kind, summary: describeFeature(fa, featureNames), changes: [] };
      featureChanges.push(item);
      out.changes.push(item);
    }
    for (const fb of fm.added) {
      out.summary.features.added++;
      const item = { entity: 'feature', element: a.name, elementKind: a.kind, change: 'added', id: fb.id, name: fb.name, featureKind: fb.kind, summary: describeFeature(fb, featureNames), changes: [] };
      featureChanges.push(item);
      out.changes.push(item);
    }
    el.features = featureChanges;

    // Parts.
    const pm = matchItems(a.parts, b.parts, (p) => p.key, (p) => (p.name ? p.name : null));
    const partChanges = [];
    for (const { a: pa, b: pb } of pm.pairs) {
      if (astEqual(pa.raw, pb.raw)) continue;
      out.summary.parts.changed++;
      const changes = diffAst(pa.raw, pb.raw, '', [], { max: 60 });
      const item = { entity: 'part', element: a.name, elementKind: a.kind, change: 'changed', id: pa.key, name: pb.name ?? pa.name, featureKind: 'part', summary: changesSummary(changes), changes };
      partChanges.push(item);
      out.changes.push(item);
    }
    for (const pa of pm.removed) {
      out.summary.parts.removed++;
      const feat = a.features.find((f) => f.id === pa.featureId);
      const item = { entity: 'part', element: a.name, elementKind: a.kind, change: 'removed', id: pa.key, name: pa.name, featureKind: 'part', summary: `part ${JSON.stringify(pa.name ?? 'unnamed')}${feat ? ` (from ${feat.kind} ${JSON.stringify(feat.name)})` : ''} removed`, changes: [] };
      partChanges.push(item);
      out.changes.push(item);
    }
    for (const pb of pm.added) {
      out.summary.parts.added++;
      const feat = b.features.find((f) => f.id === pb.featureId);
      const item = { entity: 'part', element: a.name, elementKind: a.kind, change: 'added', id: pb.key, name: pb.name, featureKind: 'part', summary: `part ${JSON.stringify(pb.name ?? 'unnamed')} added${feat ? ` (from ${feat.kind} ${JSON.stringify(feat.name)})` : ''}`, changes: [] };
      partChanges.push(item);
      out.changes.push(item);
    }
    el.parts = partChanges;

    // Assembly instances and mates.
    if (a.assembly || b.assembly) {
      const ia = a.assembly?.instances || [];
      const ib = b.assembly?.instances || [];
      const ma = a.assembly?.mates || [];
      const mb = b.assembly?.mates || [];
      const instanceChanges = diffCollection(ia, ib, {
        idFn: (x) => x.id, fallbackKeyFn: null,
        describe: (x) => describeInstance(x, ib.includes(x) ? repaired : imported) || 'instance', entity: 'instance', element: a.name, elementKind: a.kind, label: 'instance', opts,
      });
      const mateChanges = diffCollection(ma, mb, {
        idFn: (x) => x.id, fallbackKeyFn: (x) => (x.name ? `${x.kind}\u0000${x.name}` : null),
        describe: describeMate, entity: 'mate', element: a.name, elementKind: a.kind, label: 'mate', opts,
      });
      out.summary.instances.added += instanceChanges.filter((c) => c.change === 'added').length;
      out.summary.instances.removed += instanceChanges.filter((c) => c.change === 'removed').length;
      out.summary.instances.changed += instanceChanges.filter((c) => c.change === 'changed').length;
      out.summary.mates.added += mateChanges.filter((c) => c.change === 'added').length;
      out.summary.mates.removed += mateChanges.filter((c) => c.change === 'removed').length;
      out.summary.mates.changed += mateChanges.filter((c) => c.change === 'changed').length;
      // Assemblies have no "features" list; expose mates as their features so
      // the report can show them in one place, and keep instances separate.
      el.features = [...mateChanges];
      el.assembly = { instances: instanceChanges, mates: mateChanges };
      el.notes.push(`assembly: ${ia.length} → ${ib.length} instances, ${ma.length} → ${mb.length} mates`);
      out.changes.push(...instanceChanges, ...mateChanges);
    }
    out.elements.push(el);
  }
  return out;
}

// Resolve the feature name for a part reference; exposed for report code.
export { describeInstance, describeMate, payloadInfo as featurePayloadInfo, displayName };
