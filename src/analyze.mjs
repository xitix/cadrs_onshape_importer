// Turn an importer run folder (plus optional locally repaired .cadrs packages)
// into a structured analysis and a set of deduplicated ticket drafts.
//
// The importer report already knows which Onshape features were skipped or
// only partly translated. This module adds the other half: what changed in a
// locally repaired copy, and how those changes map back to the importer's
// defects.

import fs from 'node:fs';
import path from 'node:path';
import { loadCadrs, CadrsError } from './cadrs.mjs';
import { diffDocuments } from './diff.mjs';

const DEFAULT_TOOL = { name: 'cadrs-onshape-extractor', version: '0.1.0' };
let pkgTool = null;
try {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  pkgTool = { name: pkg.name || DEFAULT_TOOL.name, version: pkg.version || DEFAULT_TOOL.version };
} catch { /* package.json is optional when the modules are used directly */ }

export const TOOL = pkgTool || DEFAULT_TOOL;

// Onshape feature kind -> the variant cadrs uses for the same feature.
export const ONSHAPE_TO_CADRS = {
  newSketch: 'Sketch', sketch: 'Sketch',
  extrude: 'Extrude', revolve: 'Revolve', sweep: 'Sweep', loft: 'Loft',
  hole: 'Hole', chamfer: 'Chamfer', fillet: 'Fillet', shell: 'Shell', draft: 'Draft',
  thicken: 'Thicken', split: 'Split', mirror: 'Mirror', pattern: 'Pattern',
  sheetMetalStart: 'SheetMetalModel', sheetMetalFlange: 'SheetMetal', sheetMetalModel: 'SheetMetalModel',
  externalThread: 'Thread', thread: 'Thread', mate: 'Mate', mateConnector: 'MateConnector',
  plane: 'Plane', boolean: 'Boolean', deletePart: 'DeletePart', modifyFillet: 'Fillet',
};

function packageTool() { return TOOL; }

export function slug(value, max = 72) {
  let out = '';
  for (const c of String(value)) {
    if (/[A-Za-z0-9]/.test(c)) out += c.toLowerCase();
    else if (!out.endsWith('-')) out += '-';
  }
  return out.replace(/^-+|-+$/g, '').slice(0, max).replace(/-+$/g, '');
}

function normalizeReason(text) {
  return String(text || '').toLowerCase().replace(/[0-9]+(?:\.[0-9]+)?/g, 'n').replace(/\s+/g, ' ').trim();
}

function titleCaseKind(kind) {
  return String(kind);
}

function missingTitle(group) {
  const kinds = group.feature_kinds || [];
  let what;
  if (kinds.length === 1 && ['part', 'assembly', 'element', 'mate'].includes(kinds[0])) {
    what = kinds[0] === 'part' ? 'part geometry' : kinds[0] === 'assembly' ? 'assembly' : `\`${kinds[0]}\``;
  } else if (kinds.length) {
    what = kinds.map((k) => `\`${k}\``).join(', ');
  } else {
    what = 'feature';
  }
  const title = `Onshape import: ${what} — ${group.reason || group.key}`;
  return title.length > 150 ? title.slice(0, 147) + '…' : title;
}

function listCadrsFiles(root, maxDepth = 2) {
  const out = [];
  const walk = (dir, depth) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (ent.name === 'node_modules' || ent.name === '.git') continue;
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { if (depth > 1) walk(p, depth - 1); }
      else if (/\.cadrs$/i.test(ent.name)) out.push(p);
    }
  };
  if (!fs.existsSync(root)) return out;
  const st = fs.statSync(root);
  if (st.isFile()) return /\.cadrs$/i.test(root) ? [root] : [];
  walk(root, maxDepth);
  return out.sort();
}

// Pick which .cadrs file belongs to each report document. Automatic matching
// tries the file basename first, then the document name inside the package;
// with a single document and a single candidate the pairing is unambiguous.
function matchCadrsFiles(files, reportDocs) {
  const result = new Map(); // doc name -> file
  const unused = new Set(files);
  const byBase = (doc) => files.find((f) => path.basename(f, path.extname(f)).toLowerCase() === String(doc.name).toLowerCase());
  for (const doc of reportDocs) {
    const f = byBase(doc);
    if (f) { result.set(doc.name, f); unused.delete(f); }
  }
  // Match the rest by the name stored inside the package.
  for (const f of [...unused]) {
    let model;
    try { model = loadCadrs(f).model; } catch { continue; }
    const doc = reportDocs.find((d) => !result.has(d.name) && d.name === model.name);
    if (doc) { result.set(doc.name, f); unused.delete(f); }
  }
  if (reportDocs.length === 1 && !result.has(reportDocs[0].name) && files.length === 1) {
    result.set(reportDocs[0].name, files[0]);
    unused.delete(files[0]);
  }
  return { byDoc: result, unused: [...unused] };
}

function timelineFor(reportDoc, elementName) {
  const el = (reportDoc.elements || []).find((e) => e.name === elementName);
  if (!el || !el.features || !el.features.length) return null;
  return el.features.map((f, i) => ({
    n: i + 1,
    name: f.name,
    type: f.kind,
    info: (f.notes || []).join('; '),
    cadrs: f.outcome,
  }));
}

function timelineForChange(reportDoc, change) {
  return timelineFor(reportDoc, change.element);
}

function docRef(doc) {
  return { name: doc.name, onshapeId: doc.onshape_id || doc.onshapeId || '', cadrsId: doc.cadrs_id || doc.cadrsId || '' };
}

// A stable key for a comparison change, used to connect missing tickets and
// repair tickets that talk about the same diff.
function changeKey(change) {
  return [change.entity, change.element || '', change.change, change.name || change.id || ''].join('|');
}

function kindMatches(groupKinds, cadrsKind, entity) {
  for (const k of groupKinds || []) {
    if (k === entity) return true;
    if (ONSHAPE_TO_CADRS[k] && ONSHAPE_TO_CADRS[k] === cadrsKind) return true;
    if (String(k).toLowerCase() === String(cadrsKind).toLowerCase()) return true;
  }
  return false;
}

// Find the repaired-side counterpart of one importer-report example.
// Returns { status, feature, featureKind, change, summary } or null.
function repairedCounterpart(example, group, cmp, reportDoc) {
  if (!cmp || !cmp.diff) return null;
  const el = cmp.diff.elements.find((e) => e.name === example.element);
  if (!el) return null;
  const kinds = group.feature_kinds || [];

  // Feature-level defect: the repaired document has a feature with the same
  // name in the same element.
  if (example.feature && el.features) {
    const exact = el.features.find((f) => f.name === example.feature);
    if (exact) {
      return {
        status: exact.change === 'added' ? 'present-in-repaired' : exact.change === 'changed' ? 'changed-in-repaired' : exact.change === 'removed' ? 'removed-in-repaired' : 'not-found',
        feature: exact.name,
        featureKind: exact.featureKind,
        change: exact.change,
        summary: exact.summary,
      };
    }
  }

  // Part defects: parts can lose their names when they are repaired, so an
  // added part in the same Part Studio counts as covering Onshape's missing part.
  if (kinds.includes('part')) {
    if (example.feature && /^Part\b/i.test(example.feature)) {
      const exactPart = el.parts?.find((p) => p.name === example.feature);
      if (exactPart) {
        return { status: exactPart.change === 'added' ? 'present-in-repaired' : exactPart.change === 'changed' ? 'changed-in-repaired' : 'removed-in-repaired', feature: exactPart.name || example.feature, featureKind: 'part', change: exactPart.change, summary: exactPart.summary };
      }
    }
    if (/missing-part/i.test(group.key)) {
      const added = (el.parts || []).find((p) => p.change === 'added');
      if (added) return { status: 'present-in-repaired', feature: added.name || example.feature || 'part', featureKind: 'part', change: 'added', summary: added.summary };
      return null;
    }
    // Volume/face/position mismatches: the element changed, but the extractor
    // does not re-measure geometry, so only say that the repaired copy differs.
    const any = (el.features || []).find((f) => f.change === 'changed' || f.change === 'added') || (el.parts || []).find((p) => p.change === 'changed' || p.change === 'added');
    if (any) {
      return { status: 'covered-by-a-changed-feature', feature: any.name || example.feature || '(element changes)', featureKind: any.featureKind || 'part', change: any.change || 'changed', summary: `the repaired element differs from the import (${any.summary}); geometry was not re-measured` };
    }
    return null;
  }

  // Assembly: added instances explain instance defects; mates need a mate change.
  if (kinds.includes('assembly')) {
    const addedInstances = (el.assembly?.instances || []).filter((c) => c.change === 'added' || c.change === 'changed');
    const mateChanges = (el.assembly?.mates || []).filter((c) => c.change === 'added' || c.change === 'changed');
    const isMateTicket = /mates-not-imported/.test(group.key);
    const chosen = isMateTicket ? mateChanges : addedInstances;
    if (chosen.length) return { status: 'covered-by-a-changed-feature', feature: isMateTicket ? 'assembly mates' : 'assembly instances', featureKind: isMateTicket ? 'mate' : 'instance', change: chosen[0].change, summary: chosen.map((c) => c.summary).join('; ') };
    return null;
  }
  if (kinds.includes('mate')) {
    const exact = el.assembly?.mates?.find((m) => m.name === example.feature);
    if (exact) return { status: exact.change === 'added' ? 'present-in-repaired' : exact.change === 'changed' ? 'changed-in-repaired' : 'removed-in-repaired', feature: exact.name, featureKind: 'mate', change: exact.change, summary: exact.summary };
    const any = (el.assembly?.mates || []).find((m) => m.change === 'changed' || m.change === 'added');
    if (any) return { status: 'covered-by-a-changed-feature', feature: any.name, featureKind: 'mate', change: any.change, summary: any.summary };
    return null;
  }
  if (kinds.includes('element')) return null;
  return null;
}

function formatChange(c) {
  if (c.kind === 'length') return `${c.path}: ${c.before} → ${c.after}`;
  if (c.kind === 'added') return `${c.path}: + ${c.after || '(item)'}`;
  if (c.kind === 'removed') return `${c.path}: − ${c.before || '(item)'}`;
  if (c.kind === 'truncated') return c.after;
  return `${c.path || '(value)'}: ${c.before} → ${c.after}`;
}

function changeEvidence(change, max = 20) {
  const list = (change.changes || []).map(formatChange);
  const out = list.slice(0, max);
  if (list.length > max) out.push(`…and ${list.length - max} more field change(s)`);
  return out;
}

function findEvidenceChange(cmp, ex) {
  if (!cmp || !ex || !ex.repaired) return null;
  const changes = (cmp.diff.changes || []).filter((c) => c.element === ex.element);
  const featureKind = ex.repaired.featureKind;
  if (featureKind === 'part') {
    return changes.find((c) => c.entity === 'part' && c.name === ex.repaired.feature) || changes.find((c) => c.entity === 'part') || null;
  }
  if (featureKind === 'instance') return changes.find((c) => c.entity === 'instance' && c.change === 'added') || changes.find((c) => c.entity === 'instance') || null;
  if (featureKind === 'mate') return changes.find((c) => c.entity === 'mate' && c.name === ex.repaired.feature) || changes.find((c) => c.entity === 'mate') || null;
  return changes.find((c) => c.entity === 'feature' && c.name === ex.repaired.feature) ||
    changes.find((c) => c.entity === 'feature' && c.featureKind === featureKind) || null;
}

// Build the analysis object. `opts.now` can pin generatedAt for tests.
export function analyzeRun(opts) {
  const runDir = path.resolve(opts.runDir);
  const reportFile = opts.reportFile ? path.resolve(opts.reportFile) : path.join(runDir, 'import-report.json');
  let report;
  try { report = JSON.parse(fs.readFileSync(reportFile, 'utf8')); } catch (e) { throw new Error(`cannot read import report ${reportFile}: ${e.message}`); }
  if (!report || !Array.isArray(report.documents)) throw new Error(`${reportFile}: not a cadrs-onshape import report (no documents array)`);
  const reportDocs = report.documents;
  const warnings = [];
  const now = opts.now || new Date().toISOString();

  // Imported packages.
  const runCandidates = listCadrsFiles(path.join(runDir, 'cadrs'), 1);
  if (!runCandidates.length) runCandidates.push(...listCadrsFiles(runDir, 1));
  const importedFiles = matchCadrsFiles(runCandidates, reportDocs);
  for (const f of importedFiles.unused) warnings.push(`unmatched imported .cadrs file: ${f}`);

  // Repaired packages.
  let repairedByDoc = new Map();
  let repairedUnused = [];
  if (opts.repaired) {
    const repairedCandidates = listCadrsFiles(path.resolve(opts.repaired), 3);
    if (!repairedCandidates.length) throw new Error(`no .cadrs files found under ${opts.repaired}`);
    const m = matchCadrsFiles(repairedCandidates, reportDocs);
    repairedByDoc = m.byDoc;
    repairedUnused = m.unused;
    for (const f of repairedUnused) warnings.push(`unmatched repaired .cadrs file: ${f}`);
    for (const doc of reportDocs) if (!repairedByDoc.has(doc.name)) warnings.push(`no repaired .cadrs matched document ${JSON.stringify(doc.name)}`);
  }

  // Load and compare each document.
  const comparisons = new Map(); // doc name -> { cmp, imported, repaired }
  for (const doc of reportDocs) {
    const impFile = importedFiles.byDoc.get(doc.name);
    const repFile = repairedByDoc.get(doc.name) || null;
    if (!impFile) {
      warnings.push(`no imported .cadrs found for ${JSON.stringify(doc.name)}; comparison skipped`);
      continue;
    }
    if (!repFile) continue;
    let imported, repaired;
    try {
      imported = loadCadrs(impFile);
      repaired = loadCadrs(repFile);
    } catch (e) {
      warnings.push(`cannot compare ${JSON.stringify(doc.name)}: ${e.message}`);
      continue;
    }
    if (imported.model.name !== repaired.model.name) warnings.push(`document names differ: imported ${JSON.stringify(imported.model.name)} vs repaired ${JSON.stringify(repaired.model.name)}`);
    const diff = diffDocuments(imported.model, repaired.model);
    for (const c of diff.changes) c.document = doc.name;
    comparisons.set(doc.name, { diff, imported, repaired, importedFile: impFile, repairedFile: repFile });
  }

  // Missing-function tickets from the importer report, enriched with repair status.
  const missingGroups = report.tickets || [];
  const changeToMissingKeys = new Map();
  const tickets = [];
  const docByName = new Map(reportDocs.map((d) => [d.name, d]));

  for (const group of missingGroups) {
    const examples = (group.examples || []).map((ex) => {
      const reportDoc = docByName.get(ex.document);
      const cmp = comparisons.get(ex.document);
      const repaired = repairedCounterpart(ex, group, cmp, reportDoc);
      if (repaired) {
        const c = findEvidenceChange(cmp, { element: ex.element, repaired });
        if (c) {
          const k = changeKey(c);
          if (!changeToMissingKeys.has(k)) changeToMissingKeys.set(k, new Set());
          changeToMissingKeys.get(k).add(group.key);
        }
      }
      return {
        document: ex.document,
        element: ex.element,
        elementKind: ex.element_kind || (reportDoc?.elements || []).find((e) => e.name === ex.element)?.kind || '',
        feature: ex.feature || '',
        featureKind: ex.feature_kind || '',
        outcome: ex.outcome || '',
        reason: ex.reason || '',
        repaired,
      };
    });
    const docs = [...new Set(examples.map((e) => e.document))].map((name) => docRef(docByName.get(name) || { name }));
    const repairEvidence = [];
    const seenEvidence = new Set();
    for (const ex of examples) {
      if (!ex.repaired) continue;
      const cmp = comparisons.get(ex.document);
      if (!cmp) continue;
      const c = findEvidenceChange(cmp, ex);
      if (c) {
        const k = `${ex.document}|${c.entity}|${c.element}|${c.name || c.id}|${c.change}`;
        if (seenEvidence.has(k)) continue;
        seenEvidence.add(k);
        repairEvidence.push({
          document: ex.document, element: c.element, feature: c.name || c.id,
          featureKind: c.featureKind, change: c.change, summary: c.summary,
          changes: changeEvidence(c),
        });
        const k2 = changeKey(c);
        if (!changeToMissingKeys.has(k2)) changeToMissingKeys.set(k2, new Set());
        changeToMissingKeys.get(k2).add(group.key);
      }
    }
    const first = examples[0];
    const reportDoc = first ? docByName.get(first.document) : null;
    const repairKinds = new Set(repairEvidence.map((e) => e.featureKind));
    const notes = [];
    if (repairEvidence.length) notes.push('Some examples have a local-repair counterpart; see the repair fields. That does not prove the repaired document rebuilds correctly.');
    if (repairEvidence.some((e) => e.change === 'changed')) notes.push('Some matched repaired features were changed rather than newly added. The change summary shows what differs; the specific defect may still be present, and the repaired copy was not re-imported or re-measured.');
    const ticket = {
      key: group.key,
      title: missingTitle(group),
      severity: group.severity || 'medium',
      origin: 'missing',
      reason: group.reason || '',
      labels: ['onshape-import', 'translation', ...(group.outcomes || []).filter((o) => ['skipped', 'partial'].includes(o))],
      occurrences: group.count ?? examples.length,
      documents: docs,
      elements: [...new Set(examples.map((e) => e.element).filter(Boolean))],
      examples,
      repairEvidence,
      timeline: first && reportDoc ? timelineFor(reportDoc, first.element) : null,
      notes,
      featureKinds: group.feature_kinds || [],
      relatedKeys: [],
    };
    tickets.push(ticket);
  }

  // Repair/difference tickets: every added, removed or changed feature, part,
  // instance or mate in the repaired copy, grouped by change + kind.
  const repairGroups = new Map();
  for (const doc of reportDocs) {
    const cmp = comparisons.get(doc.name);
    if (!cmp) continue;
    for (const change of cmp.diff.changes) {
      const entity = change.entity;
      let kind = entity; // part | instance | mate | element
      if (entity === 'feature') kind = change.featureKind;
      if (entity === 'element') kind = change.featureKind || 'element';
      const key = entity === 'feature'
        ? `onshape-repair:${change.change}:feature:${slug(kind) || 'unknown'}`
        : entity === 'element'
          ? `onshape-repair:${change.change}:element:${slug(kind) || 'unknown'}`
          : `onshape-repair:${change.change}:${entity}`;
      let g = repairGroups.get(key);
      if (!g) {
        g = {
          key, origin: 'repair', change: change.change, entity, kind,
          severity: 'medium', examples: [], repairEvidence: [], documents: new Set(),
          elements: new Set(), relatedKeys: new Set(), featureKinds: new Set(),
          outcomes: new Set(), matchedOnshapeKinds: new Set(),
        };
        repairGroups.set(key, g);
      }
      g.documents.add(doc.name);
      g.elements.add(change.element);
      if (change.featureKind) g.featureKinds.add(change.featureKind);
      g.outcomes.add(change.outcome || change.change);
      g.examples.push({
        document: doc.name, element: change.element, elementKind: change.elementKind,
        feature: change.name || change.id || '', featureKind: change.featureKind || entity,
        outcome: change.change, reason: change.summary, repaired: null,
      });
      g.repairEvidence.push({
        document: doc.name, element: change.element, feature: change.name || change.id || '',
        featureKind: change.featureKind || entity, change: change.change,
        summary: change.summary, changes: changeEvidence(change),
      });
      const related = changeToMissingKeys.get(changeKey(change));
      if (related) for (const k of related) g.relatedKeys.add(k);
    }
  }

  // Relate repair tickets to missing tickets by feature kind when no exact
  // example matched (e.g. a new Sketch that stands in for skipped sketches).
  for (const g of repairGroups.values()) {
    for (const mt of tickets) {
      if (mt.origin !== 'missing') continue;
      const sameElement = mt.examples.some((ex) => g.elements.has(ex.element) && g.documents.has(ex.document));
      if (!sameElement) continue;
      const matchingKind = mt.featureKinds.some((k) => kindMatches([k], g.kind, g.entity));
      if (matchingKind) g.relatedKeys.add(mt.key);
    }
  }

  for (const g of repairGroups.values()) {
    const docs = [...g.documents].map((name) => docRef(docByName.get(name) || { name }));
    const reportDoc = docByName.get([...g.documents][0]);
    const firstEx = g.examples[0];
    // Onshape outcome of the first example, when the repaired feature name is
    // in the Onshape timeline (a feature that was skipped/partial before repair).
    const onshapeTimeline = reportDoc ? timelineFor(reportDoc, firstEx.element) : null;
    const matchedRows = g.examples.map((ex) => {
      const d = docByName.get(ex.document);
      const tl = d ? timelineFor(d, ex.element) : null;
      return tl?.find((r) => r.name === ex.feature) || null;
    }).filter(Boolean);
    const skippedMatch = matchedRows.some((r) => r.cadrs === 'skipped' || r.cadrs === 'partial');
    if (g.entity === 'feature' && skippedMatch) g.severity = matchedRows.some((r) => r.cadrs === 'skipped') ? 'high' : 'medium';
    if (g.entity === 'part' && g.change === 'added') g.severity = 'high';
    if (g.entity === 'instance' && g.change === 'added') g.severity = 'high';
    if (g.entity === 'mate') g.severity = 'medium';

    let title;
    const q = (s) => `\`${s}\``;
    if (g.entity === 'feature') {
      const onshapeKinds = [...new Set(matchedRows.map((r) => r.type).filter(Boolean))];
      const onshape = onshapeKinds.length ? ` (Onshape ${onshapeKinds.map(q).join(', ')})` : '';
      if (g.change === 'added') title = `Repair diff: ${q(g.kind)} feature(s) added by the local repair${onshape}`;
      else if (g.change === 'changed') title = `Repair diff: ${q(g.kind)} feature changed between importer and local repair${onshape}`;
      else title = `Repair diff: ${q(g.kind)} feature(s) removed by the local repair${onshape}`;
    } else if (g.entity === 'part') {
      title = g.change === 'added' ? 'Repair diff: part added by the local repair (the importer missed it)' : g.change === 'removed' ? 'Repair diff: part removed by the local repair' : 'Repair diff: part changed by the local repair';
    } else if (g.entity === 'instance') {
      title = g.change === 'added' ? 'Repair diff: assembly instance added by the local repair' : g.change === 'removed' ? 'Repair diff: assembly instance removed by the local repair' : 'Repair diff: assembly instance changed by the local repair';
    } else if (g.entity === 'mate') {
      title = g.change === 'added' ? 'Repair diff: mate added by the local repair' : g.change === 'removed' ? 'Repair diff: mate removed by the local repair' : 'Repair diff: mate changed by the local repair';
    } else {
      title = `Repair diff: element ${g.change} (${g.kind})`;
    }
    const notes = [
      'This ticket describes a difference between the importer\'s .cadrs output and a locally repaired copy of the same document.',
      'The extractor compares the stored document geometry/feature tree; it does not rebuild or re-measure the part.',
      'Use the related import tickets to see the importer defect that the repair worked around or fixed.',
    ];
    if (g.change === 'added' && g.entity === 'feature' && !skippedMatch) notes.push('The added feature name is not in the Onshape timeline for this element (or the timeline was unavailable): it may be a workaround or a feature the importer dropped and renamed.');
    if (g.change === 'added' && g.entity === 'feature' && skippedMatch) notes.push('The added feature name matches a skipped or partial Onshape feature, but the name alone is not proof that it recreates that construct: check the feature summary and parameters before treating the mapping as exact.');
    const ticket = {
      key: g.key,
      title,
      severity: g.severity,
      origin: 'repair',
      reason: '',
      labels: ['onshape-repair', 'comparison', g.change],
      occurrences: g.examples.length,
      documents: docs,
      elements: [...g.elements],
      examples: g.examples,
      repairEvidence: g.repairEvidence,
      timeline: onshapeTimeline,
      notes,
      featureKinds: [...g.featureKinds],
      relatedKeys: [...g.relatedKeys].sort(),
    };
    tickets.push(ticket);
  }

  // Link the other direction: a missing-feature ticket points at the repair
  // tickets that show a local counterpart for one of its examples.
  const repairForMissing = new Map();
  for (const t of tickets) {
    if (t.origin !== 'repair') continue;
    for (const mk of t.relatedKeys || []) {
      if (!repairForMissing.has(mk)) repairForMissing.set(mk, new Set());
      repairForMissing.get(mk).add(t.key);
    }
  }
  for (const t of tickets) {
    if (t.origin === 'missing') t.relatedKeys = [...(repairForMissing.get(t.key) || [])].sort();
  }

  // Sort: missing first by severity and occurrences, then repair by severity.
  const sev = { high: 0, medium: 1, low: 2 };
  tickets.sort((a, b) => (a.origin === b.origin ? 0 : a.origin === 'missing' ? -1 : 1) ||
    ((sev[a.severity] ?? 3) - (sev[b.severity] ?? 3)) ||
    ((b.occurrences || 0) - (a.occurrences || 0)) ||
    a.key.localeCompare(b.key));

  const documents = reportDocs.map((doc) => {
    const cmp = comparisons.get(doc.name);
    return {
      ...docRef(doc),
      runCadrs: importedFiles.byDoc.get(doc.name) || null,
      repairedCadrs: repairedByDoc.get(doc.name) || null,
      counts: doc.counts || null,
      imported: {
        counts: doc.counts || null,
        elements: (doc.elements || []).map((e) => ({
          name: e.name, kind: e.kind, imported: e.imported !== false, counts: e.counts || null,
          notes: e.notes || [], assembly: e.assembly || null,
          features: (e.features || []).map((f) => ({ name: f.name, kind: f.kind, outcome: f.outcome, notes: f.notes || [] })),
        })),
      },
      comparisonSummary: cmp ? cmp.diff.summary : null,
      comparison: cmp ? cmp.diff : null,
    };
  });

  return {
    schema: 1,
    tool: packageTool(),
    generatedAt: now,
    run: {
      dir: runDir,
      report: reportFile,
      importerVersion: report.tool?.version || report.tool || '',
      importerUser: report.user || '',
    },
    summary: {
      documents: reportDocs.length,
      tickets: tickets.length,
      missingTickets: tickets.filter((t) => t.origin === 'missing').length,
      repairTickets: tickets.filter((t) => t.origin === 'repair').length,
      comparisons: comparisons.size,
      import: report.summary || null,
      warnings,
    },
    documents,
    tickets,
    warnings,
  };
}

// Standalone two-document comparison, without an importer run report. Returns
// {schema, tool, generatedAt, imported, repaired, diff}.
export function compareFiles(importedFile, repairedFile, opts = {}) {
  const imported = loadCadrs(importedFile);
  const repaired = loadCadrs(repairedFile);
  const diff = diffDocuments(imported.model, repaired.model);
  return {
    schema: 1,
    tool: packageTool(),
    generatedAt: opts.now || new Date().toISOString(),
    imported: { file: path.resolve(importedFile), name: imported.model.name, id: imported.model.id },
    repaired: { file: path.resolve(repairedFile), name: repaired.model.name, id: repaired.model.id },
    diff,
  };
}

export { listCadrsFiles, normalizeReason, titleCaseKind };
