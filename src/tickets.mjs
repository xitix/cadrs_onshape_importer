/**
 * tickets.mjs — turn analysis tickets into GitHub-issue-ready Markdown drafts.
 *
 * Output layer of the cadrs Onshape importer analysis. Pure rendering functions
 * plus one writer; no network access and no external dependencies.
 *
 * Public API:
 *   fileName(key)                    safe, stable, collision-resistant .md filename
 *   ticketMarkdown(ticket, ctx?)     one complete issue draft
 *   indexMarkdown(analysis, ctx?)    INDEX.md content for all tickets
 *   writeTickets(outDir, analysis, ctx?)
 *                                    writes <fileName(key)>.md per ticket, INDEX.md,
 *                                    and tickets.json; returns absolute paths
 *   escapeMd(text), codeSpan(text), issueSearchUrl(key, repo?)
 *   constants: SCHEMA_VERSION, UPSTREAM_REPO, UPSTREAM_ISSUES_URL,
 *              EXTRACTOR_REPO, EXTRACTOR_ISSUES_URL, MAX_REPAIR_CHANGES
 *
 * `ctx` is optional and may be either the analysis object itself or an object
 * with `{ analysis, generatedAt, tool, run, documents, upstream, repo,
 * maxRepairChanges }`; explicit ctx fields win over analysis fields. When `ctx`
 * is omitted for `ticketMarkdown`, everything that can be derived from the
 * ticket itself is still rendered.
 *
 * `writeTickets` returns
 *   { dir, files, fileNames, indexFile, jsonFile, indexName, jsonName }
 * where `dir`, every `files[i]`, `indexFile` and `jsonFile` are absolute paths
 * and `fileNames` / `indexName` / `jsonName` are basenames.
 *
 * Determinism: every date comes from `analysis.generatedAt` (or ctx); nothing
 * calls Date.now(). Ticket order is preserved. Same input -> byte-identical
 * output.
 */

import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const SCHEMA_VERSION = 1;

/** Upstream project: existing Onshape importer issues are filed here. */
export const UPSTREAM_REPO = 'rvdende/cadrs';
export const UPSTREAM_ISSUES_URL = 'https://github.com/rvdende/cadrs/issues';

/** Repository that contains this extractor; drafts may also be posted here. */
export const EXTRACTOR_REPO = 'xitix/cadrs_onshape_importer';
export const EXTRACTOR_ISSUES_URL =
  'https://github.com/xitix/cadrs_onshape_importer/issues';

/** Field-level `path: before -> after` lines shown per repair-evidence entry. */
export const MAX_REPAIR_CHANGES = 20;

export const INDEX_NAME = 'INDEX.md';
export const JSON_NAME = 'tickets.json';

const MAX_FILE_STEM = 160;
const SAFE_FILE_CHARS = /[^A-Za-z0-9._-]/g;

/* -------------------------------------------------------------------------- */
/* Small value / text helpers                                                 */
/* -------------------------------------------------------------------------- */

function isObj(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Coerce a value to display text without throwing on odd input. */
function textOf(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value instanceof Date) return value.toISOString();
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Single-line text: collapse whitespace (including newlines) and trim. */
function inline(value) {
  return textOf(value).replace(/[ \t\r\n]+/g, ' ').trim();
}

/** Positive integer or fallback. */
function numberOr(value, fallback, min = 0) {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.floor(n));
}

/** "1 occurrence" / "3 occurrences". */
function pluralize(count, singular, pluralForm) {
  const plural = pluralForm ?? `${singular}s`;
  return `${count} ${count === 1 ? singular : plural}`;
}

/** "a", "a and b", "a, b, and c" for already-formatted items. */
function joinWithAnd(items) {
  const list = items.filter((item) => item !== '');
  if (list.length <= 1) return list[0] ?? '';
  if (list.length === 2) return `${list[0]} and ${list[1]}`;
  return `${list.slice(0, -1).join(', ')}, and ${list[list.length - 1]}`;
}

function uniqueValues(values) {
  const out = [];
  const seen = new Set();
  for (const value of values) {
    if (seen.has(value)) continue;
    seen.add(value);
    out.push(value);
  }
  return out;
}

/** Map value -> count, preserving first-seen order. */
function countValues(values) {
  const counts = new Map();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  return counts;
}

/* -------------------------------------------------------------------------- */
/* Markdown escaping                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Escape inline Markdown punctuation in prose so that generated text cannot
 * accidentally become emphasis, a link, inline code, or raw HTML. Plain words,
 * Unicode, punctuation such as `:` `;` `.` and `-` are left untouched.
 * Pipes are NOT escaped here; table cells handle those separately.
 */
export function escapeMd(value) {
  return textOf(value).replace(/([\\`*_{}\[\]<>~])/g, '\\$1');
}

/**
 * Render `value` as a Markdown code span, choosing a backtick fence that is
 * longer than any backtick run in the content. Empty values render as ''.
 */
export function codeSpan(value) {
  const raw = textOf(value);
  if (raw === '') return '';
  const s = raw.replace(/\s*\r?\n\s*/g, ' ');
  const runs = s.match(/`+/g) ?? [];
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
  const fence = '`'.repeat(longest + 1);
  const pad =
    s.startsWith('`') ||
    s.endsWith('`') ||
    s.startsWith(' ') ||
    s.endsWith(' ') ||
    s === ''
      ? ' '
      : '';
  return `${fence}${pad}${s}${pad}${fence}`;
}

/** One table cell: escape pipes, turn newlines into <br>, never be empty. */
function tableCell(value) {
  const s = textOf(value)
    .replace(/\r?\n/g, '<br>')
    .replace(/\|/g, '\\|')
    .trim();
  return s === '' ? '—' : s;
}

/** Text safe to place inside an HTML comment (`--` is not allowed there). */
function commentSafe(value) {
  return inline(value).replace(/--/g, '- -');
}

/* -------------------------------------------------------------------------- */
/* filenames                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Stable, safe `.md` filename for a ticket key.
 *
 * `:` becomes `-`; every other character outside `[A-Za-z0-9._-]` becomes `-`;
 * `.md` is appended. Keys made only of colons plus safe characters therefore
 * map predictably (e.g. `onshape-import:extrude:reason` ->
 * `onshape-import-extrude-reason.md`). Because lossy substitutions could make
 * different keys collide, any lossy key (or an over-long one) gets a short
 * sha256 suffix derived from the original key. Collisions that remain possible
 * through the specified `:` -> `-` rule are resolved by `writeTickets` /
 * `indexMarkdown` by appending `-2`, `-3`, ... in ticket order.
 */
export function fileName(key) {
  const raw = textOf(key);
  if (raw === '') return 'ticket.md';
  const colonSafe = raw.replace(/:/g, '-');
  let stem = colonSafe.replace(SAFE_FILE_CHARS, '-');
  let lossy = stem !== colonSafe;
  if (stem === '' || /^\.+$/.test(stem)) {
    stem = 'ticket';
    lossy = true;
  }
  // Never create a hidden dotfile by accident.
  if (stem.startsWith('.')) {
    stem = `_${stem.replace(/^\.+/, '')}`;
    lossy = true;
  }
  if (stem.length > MAX_FILE_STEM) {
    stem = stem.slice(0, MAX_FILE_STEM);
    lossy = true;
  }
  if (lossy) {
    const hash = createHash('sha256').update(raw).digest('hex').slice(0, 8);
    const trimmed = stem.replace(/[-.]+$/g, '') || 'ticket';
    stem = `${trimmed}-${hash}`;
  }
  return `${stem}.md`;
}

/**
 * Filenames for a ticket list, resolving duplicate sanitized names
 * deterministically with `-2`, `-3`, ... suffixes. Shared by INDEX rendering
 * and writeTickets so links always match written files.
 */
function resolveFileNames(tickets) {
  const used = new Set();
  return tickets.map((ticket, index) => {
    const key = inline(ticket.key) || `ticket-${index + 1}`;
    const base = fileName(key);
    if (!used.has(base)) {
      used.add(base);
      return base;
    }
    const stem = base.endsWith('.md') ? base.slice(0, -3) : base;
    let n = 2;
    let candidate = `${stem}-${n}.md`;
    while (used.has(candidate)) {
      n += 1;
      candidate = `${stem}-${n}.md`;
    }
    used.add(candidate);
    return candidate;
  });
}

/* -------------------------------------------------------------------------- */
/* Context / analysis plumbing                                                */
/* -------------------------------------------------------------------------- */

function repoSlug(value, fallback) {
  let v = value;
  if (isObj(v)) v = v.repo ?? v.slug ?? v.url;
  const s = inline(v);
  if (!s) return fallback;
  const match = s.match(/github\.com[/:]([^/\s]+)\/([^/#?\s]+)/i);
  if (match) return `${match[1]}/${match[2].replace(/\.git$/i, '')}`;
  const slug = s.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '');
  return slug || fallback;
}

/**
 * GitHub issue search URL for a dedup key. The key is quoted as an exact
 * phrase in an `is:issue` search, so the link is useful before the key exists
 * in any issue and finds it afterwards.
 */
export function issueSearchUrl(key, repo = UPSTREAM_REPO) {
  const slug = repoSlug(repo, UPSTREAM_REPO);
  const k = inline(key);
  if (!k) return `https://github.com/${slug}/issues`;
  return `https://github.com/${slug}/issues?q=${encodeURIComponent(
    `is:issue "${k}"`,
  )}`;
}

function normalizeTool(value) {
  if (typeof value === 'string' && value.trim() !== '') return { name: value.trim() };
  return isObj(value) ? value : null;
}

function toolLabel(tool) {
  const t = normalizeTool(tool);
  if (!t) return '';
  const name = inline(t.name);
  const version = inline(t.version);
  if (!name && !version) return '';
  if (!version) return name;
  if (!name) return `version ${version}`;
  return name.includes(version) ? name : `${name} ${version}`;
}

/**
 * Resolve optional overrides and analysis defaults into one shape. Never mutates
 * input and never invents dates.
 */
function resolveContext(ctx) {
  const c = isObj(ctx) ? ctx : {};
  const embedded = isObj(c.analysis)
    ? c.analysis
    : Array.isArray(c.tickets) || Array.isArray(c.documents)
      ? c
      : null;
  const pick = (name) => (c[name] !== undefined ? c[name] : embedded?.[name]);
  const generatedAt = pick('generatedAt');
  const rawDocs = pick('documents');
  const rawRun = pick('run');
  const tool = normalizeTool(pick('tool'));
  return {
    generatedAt:
      generatedAt instanceof Date ? generatedAt.toISOString() : inline(generatedAt),
    tool,
    toolLabel: toolLabel(tool),
    run: isObj(rawRun) ? rawRun : null,
    documents: Array.isArray(rawDocs) ? rawDocs.filter(isObj) : [],
    upstream: repoSlug(pick('upstream'), UPSTREAM_REPO),
    repo: repoSlug(pick('repo'), EXTRACTOR_REPO),
    maxRepairChanges: numberOr(c.maxRepairChanges, MAX_REPAIR_CHANGES, 1),
  };
}

/** Context for functions that receive `analysis` as a separate argument. */
function contextFor(analysis, ctx) {
  const c = isObj(ctx) ? ctx : {};
  return resolveContext({ ...c, analysis: isObj(analysis) ? analysis : c.analysis });
}

/** Context passed down to ticketMarkdown while preserving ctx overrides. */
function ctxWithAnalysis(ctx, analysis) {
  const c = isObj(ctx) ? ctx : {};
  return { ...c, analysis: isObj(analysis) ? analysis : c.analysis };
}

function ticketsOf(analysis, fnName) {
  if (!isObj(analysis)) {
    throw new TypeError(`${fnName}: analysis must be an object`);
  }
  const tickets = analysis.tickets ?? [];
  if (!Array.isArray(tickets)) {
    throw new TypeError(`${fnName}: analysis.tickets must be an array`);
  }
  tickets.forEach((ticket, i) => {
    if (!isObj(ticket)) {
      throw new TypeError(`${fnName}: analysis.tickets[${i}] must be an object`);
    }
  });
  return tickets;
}

/* -------------------------------------------------------------------------- */
/* Ticket facts                                                               */
/* -------------------------------------------------------------------------- */

const ELEMENT_KIND_LABELS = new Map([
  ['partstudio', 'Part Studio'],
  ['partStudio', 'Part Studio'],
  ['assembly', 'Assembly'],
  ['drawing', 'Drawing'],
  ['application', 'Application'],
  ['mate', 'Mate'],
  ['feature', 'Feature'],
  ['part', 'Part'],
]);

const NON_FEATURE_KINDS = new Set([
  'application',
  'drawing',
  'assembly',
  'mate',
  'element',
  'partstudio',
  'part',
]);

const REPAIRED_STATUS_LABELS = new Map([
  ['present-in-repaired', 'present in the locally repaired document'],
  ['covered-by-a-changed-feature', 'covered by a changed feature in the locally repaired document'],
  ['not-found', 'not found in the locally repaired document'],
  ['added-in-repaired', 'added in the locally repaired document'],
  ['changed-in-repaired', 'changed in the locally repaired document'],
  ['removed-in-repaired', 'removed in the locally repaired document'],
]);

function elementKindLabel(kind) {
  const k = inline(kind);
  if (!k) return '';
  return ELEMENT_KIND_LABELS.get(k) ?? ELEMENT_KIND_LABELS.get(k.toLowerCase()) ?? k;
}

/** "feature" or "item", depending on what the affected Onshape objects are. */
function itemNoun(featureKinds, origin) {
  if (origin === 'repair') return 'feature';
  return featureKinds.some((kind) => NON_FEATURE_KINDS.has(kind.toLowerCase()))
    ? 'item'
    : 'feature';
}

function subjectFor(noun, plural = true) {
  if (noun === 'item') return plural ? 'items' : 'item';
  return plural ? 'features' : 'feature';
}

function defaultLabels(origin) {
  return origin === 'repair' ? ['onshape-import', 'repair'] : ['onshape-import'];
}

/**
 * Normalise ticket documents: ticket.documents wins, merged with matching
 * analysis documents (for ids), with examples' document names as a fallback.
 */
function documentsFrom(analysisDocs, ticket, examples) {
  const byName = new Map();
  for (const doc of analysisDocs) {
    const name = inline(doc.name);
    if (name && !byName.has(name)) byName.set(name, doc);
  }
  const out = [];
  const seen = new Set();
  const add = (value) => {
    let doc;
    if (typeof value === 'string') {
      const name = inline(value);
      if (!name) return;
      doc = { ...(byName.get(name) ?? {}), name };
    } else if (isObj(value)) {
      const name = inline(value.name);
      if (!name) return;
      doc = { ...(byName.get(name) ?? {}), ...value, name };
    } else {
      return;
    }
    const dedupe = `${inline(doc.name)}\u0000${inline(doc.onshapeId)}\u0000${inline(doc.cadrsId)}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);
    out.push(doc);
  };
  const raw = Array.isArray(ticket.documents) ? ticket.documents : [];
  for (const value of raw) add(value);
  if (out.length === 0) {
    for (const example of examples) add(example.document);
  }
  return out;
}

function findDocument(docs, name) {
  const wanted = inline(name);
  if (!wanted) return null;
  return docs.find((doc) => inline(doc.name) === wanted) ?? null;
}

function elementsByDocument(ticket, examples, docs) {
  const map = new Map();
  const add = (docName, element) => {
    const d = inline(docName);
    const e = inline(element);
    if (!d || !e) return;
    if (!map.has(d)) map.set(d, []);
    const list = map.get(d);
    if (!list.includes(e)) list.push(e);
  };
  for (const example of examples) add(example.document, example.element);
  const ticketElements = Array.isArray(ticket.elements)
    ? ticket.elements.map((el) => inline(el)).filter(Boolean)
    : [];
  if (ticketElements.length) {
    const docNames = docs.map((doc) => inline(doc.name)).filter(Boolean);
    if (map.size === 0) {
      for (const docName of docNames) {
        for (const element of ticketElements) add(docName, element);
      }
    } else if (docNames.length === 1) {
      for (const element of ticketElements) add(docNames[0], element);
    }
  }
  return map;
}

function analyzeTicket(ticket, context) {
  const examples = Array.isArray(ticket.examples)
    ? ticket.examples.filter(isObj)
    : [];
  const evidence = Array.isArray(ticket.repairEvidence)
    ? ticket.repairEvidence.filter(isObj)
    : [];
  const timeline = Array.isArray(ticket.timeline)
    ? ticket.timeline.filter(isObj)
    : [];
  const docs = documentsFrom(context.documents, ticket, examples);
  const origin = inline(ticket.origin) || 'missing';
  const title =
    inline(ticket.title) || inline(ticket.key) || 'Onshape import issue';
  const key = inline(ticket.key);
  const severity = inline(ticket.severity) || 'unknown';
  const rawOccurrences = Number(ticket.occurrences);
  const occurrences =
    Number.isFinite(rawOccurrences) && rawOccurrences >= 0
      ? Math.floor(rawOccurrences)
      : examples.length;
  const providedLabels = Array.isArray(ticket.labels)
    ? ticket.labels.map((label) => inline(label)).filter(Boolean)
    : [];
  const labels = providedLabels.length ? providedLabels : defaultLabels(origin);
  const labelsFromData = providedLabels.length > 0;
  const notes = Array.isArray(ticket.notes)
    ? ticket.notes.map((note) => textOf(note)).filter((note) => note.trim() !== '')
    : [];
  // The analysis may carry the authoritative Onshape feature kinds on the
  // ticket (`featureKinds`); examples often leave `featureKind` empty. Repair
  // tickets use cadrs feature kinds on both ticket and examples/evidence.
  // Only fall back to repairEvidence kinds when nothing else names a kind.
  const ticketKinds = Array.isArray(ticket.featureKinds)
    ? ticket.featureKinds.map((kind) => inline(kind)).filter(Boolean)
    : [];
  const featureKinds = uniqueValues(
    [
      ...ticketKinds,
      ...examples.map((example) => inline(example.featureKind)),
    ].filter(Boolean),
  );
  if (featureKinds.length === 0) {
    featureKinds.push(
      ...uniqueValues(
        evidence.map((entry) => inline(entry.featureKind)).filter(Boolean),
      ),
    );
  }
  const outcomeList = uniqueValues(
    examples.map((example) => inline(example.outcome)).filter(Boolean),
  );
  const reasons = uniqueValues(
    [inline(ticket.reason), ...examples.map((example) => inline(example.reason))].filter(
      Boolean,
    ),
  );
  const ticketElements = Array.isArray(ticket.elements)
    ? ticket.elements.map((el) => inline(el)).filter(Boolean)
    : [];
  const elements = uniqueValues([
    ...ticketElements,
    ...examples.map((example) => inline(example.element)).filter(Boolean),
  ]);
  const evidenceChanges = countValues(
    evidence.map((entry) => inline(entry.change) || 'changed'),
  );
  const exampleChanges = countValues(
    examples
      .map((example) => inline(example.outcome))
      .filter((outcome) => ['added', 'changed', 'removed'].includes(outcome)),
  );
  const changeCounts = evidenceChanges.size ? evidenceChanges : exampleChanges;
  const noun = itemNoun(featureKinds, origin);

  return {
    ticket,
    context,
    examples,
    evidence,
    timeline,
    docs,
    elementsByDoc: elementsByDocument(ticket, examples, docs),
    title,
    key,
    origin,
    severity,
    occurrences,
    labels,
    labelsFromData,
    notes,
    featureKinds,
    outcomeList,
    reasons,
    elements,
    changeCounts,
    noun,
  };
}

/* -------------------------------------------------------------------------- */
/* Shared fragments                                                           */
/* -------------------------------------------------------------------------- */

function documentRef(doc) {
  const name = escapeMd(inline(doc.name)) || 'Unnamed document';
  const bits = [];
  const onshapeId = inline(doc.onshapeId);
  if (onshapeId) bits.push(`Onshape ${codeSpan(onshapeId)}`);
  else bits.push('Onshape id not recorded');
  const cadrsId = inline(doc.cadrsId);
  if (cadrsId) bits.push(`cadrs ${codeSpan(cadrsId)}`);
  return `${name} — ${bits.join('; ')}`;
}

function trackerEntries(context) {
  const upstream = context.upstream;
  const repo = context.repo;
  const upstreamEntry = {
    label: 'Upstream tracker',
    repo: upstream,
    note: 'the cadrs issue tracker where importer issues are filed',
  };
  if (repo === upstream) {
    return [
      {
        label: 'Upstream tracker',
        repo: upstream,
        note: 'the cadrs issue tracker where importer issues are filed; drafts may also be posted here',
      },
    ];
  }
  return [
    upstreamEntry,
    {
      label: 'Extractor repo',
      repo,
      note: 'drafts may also be posted or tracked in the extractor repository',
    },
  ];
}

function examplesInline(examples, limit = 3) {
  if (!Array.isArray(examples) || examples.length === 0) return '';
  const shown = examples.slice(0, limit).map((example) => {
    const feature = inline(example.feature);
    const featureKind = inline(example.featureKind);
    const element = inline(example.element);
    const document = inline(example.document);
    const outcome = inline(example.outcome);
    const parts = [];
    if (feature) {
      parts.push(
        `${codeSpan(feature)}${featureKind ? ` (${codeSpan(featureKind)})` : ''}`,
      );
    } else if (element) {
      parts.push(codeSpan(element));
    } else if (featureKind) {
      parts.push(codeSpan(featureKind));
    } else {
      parts.push('affected feature');
    }
    if (element && feature) parts.push(`in ${codeSpan(element)}`);
    if (document) parts.push(`of ${escapeMd(document)}`);
    let out = parts.join(' ');
    if (outcome) out += ` — ${escapeMd(outcome)}`;
    return out;
  });
  let text = `Examples: ${shown.join('; ')}.`;
  if (examples.length > shown.length) {
    text += ` ${pluralize(
      examples.length - shown.length,
      'more example',
    )} in the Examples section.`;
  }
  return text;
}

function repairedDetail(repaired) {
  const bits = [];
  const feature = inline(repaired.feature);
  const kind = inline(repaired.featureKind);
  const change = inline(repaired.change);
  if (feature && kind) bits.push(`${codeSpan(feature)} (${codeSpan(kind)})`);
  else if (feature) bits.push(codeSpan(feature));
  else if (kind) bits.push(codeSpan(kind));
  if (change) bits.push(`change: ${codeSpan(change)}`);
  return bits.length ? ` — ${bits.join(', ')}` : '';
}

function repairedStatusLine(repaired) {
  const status = inline(repaired.status);
  let statusText;
  if (status) {
    statusText =
      REPAIRED_STATUS_LABELS.get(status) ?? `status ${codeSpan(status)} recorded`;
  } else {
    statusText = 'repair comparison recorded';
  }
  return `${statusText}${repairedDetail(repaired)}`;
}

/* -------------------------------------------------------------------------- */
/* Ticket sections                                                            */
/* -------------------------------------------------------------------------- */

function commentBlock(view, context) {
  const tool = context.toolLabel ? ` (tool: ${commentSafe(context.toolLabel)})` : '';
  const date = context.generatedAt ? ` at ${commentSafe(context.generatedAt)}` : '';
  const lines = ['<!--'];
  lines.push(
    `Generated offline from local analysis of the cadrs Onshape importer${tool}${date}.`,
  );
  lines.push(
    'Nothing was uploaded; this is a draft, and private Onshape/cadrs files are not attached.',
  );
  lines.push(
    'Search existing issues for the dedup key before filing (a ready-made search link is in Metadata below).',
  );
  if (view.key) lines.push(`Dedup key: ${commentSafe(view.key)}`);
  lines.push('-->');
  return lines.join('\n');
}

function metadataBlock(view, context) {
  const lines = ['## Metadata', ''];
  lines.push(`- **Dedup key:** ${view.key ? codeSpan(view.key) : '_not recorded_'}`);
  lines.push(`- **Title:** ${view.title}`);
  lines.push(
    `- **Labels:** ${
      view.labels.length ? view.labels.map((label) => codeSpan(label)).join(', ') : '_none suggested_'
    }${view.labelsFromData ? '' : ' _(suggested defaults)_'}`,
  );
  lines.push(`- **Severity:** ${escapeMd(view.severity)}`);
  lines.push(`- **Origin:** ${originDescription(view.origin)}`);
  lines.push(`- **Occurrences:** ${view.occurrences}`);
  if (view.docs.length) {
    lines.push('- **Documents:**');
    for (const doc of view.docs) lines.push(`  - ${documentRef(doc)}`);
  } else {
    lines.push('- **Documents:** _not recorded_');
  }
  for (const entry of trackerEntries(context)) {
    const issuesUrl = `https://github.com/${entry.repo}/issues`;
    const searchUrl = view.key ? issueSearchUrl(view.key, entry.repo) : issuesUrl;
    lines.push(
      `- **${entry.label}:** [${entry.repo}](${issuesUrl}) — ${entry.note}; [search existing issues for this key](${searchUrl})`,
    );
  }
  return lines.join('\n');
}

function originDescription(origin) {
  if (origin === 'missing') {
    return 'missing — the Onshape feature was not reproduced by the importer';
  }
  if (origin === 'repair') {
    return 'repair — difference between the locally repaired cadrs document and the importer output';
  }
  return escapeMd(origin) || 'unknown';
}

function whatHappensBlock(view) {
  const lines = ['## What happens', ''];
  if (view.origin === 'repair') {
    lines.push(
      'This ticket records a **local-repair difference**, not a direct importer error report. After the import, the cadrs document was repaired locally; the repaired document was then compared with the output of the importer.',
    );
    lines.push('');
    const facts = [];
    if (view.changeCounts.size) {
      const total = [...view.changeCounts.values()].reduce((sum, n) => sum + n, 0);
      const counts = [...view.changeCounts]
        .map(([change, n]) => `${n} ${escapeMd(change)}`)
        .join(', ');
      facts.push(
        `The feature diff contains ${pluralize(total, 'feature')} (${counts}).`,
      );
    }
    if (view.featureKinds.length) {
      facts.push(
        `Affected feature types: ${view.featureKinds.map((kind) => codeSpan(kind)).join(', ')}.`,
      );
    }
    if (facts.length) {
      lines.push(facts.join(' '));
    } else if (view.reasons.length) {
      lines.push(
        `The comparison identified a feature-level difference: _${escapeMd(view.reasons[0])}_.`,
      );
    } else {
      lines.push(
        'The comparison identified feature-level differences between the repaired document and the importer output.',
      );
    }
    lines.push('');
    lines.push(
      'These differences show capabilities or semantics that the importer does not yet reproduce. They are evidence for the upstream maintainers, not a patch: they do not necessarily represent the only or best fix, and the local repair is not attached.',
    );
    if (view.evidence.length) {
      lines.push('');
      lines.push(
        'The feature diff and field-level changes are listed under "Local repair evidence"; representative examples are listed under "Examples".',
      );
    } else if (view.examples.length) {
      lines.push('');
      lines.push('The affected features are listed under "Examples".');
    }
    return lines.join('\n');
  }

  // origin=missing (and any unknown origin): missing capability / translation issue.
  lines.push(
    'The cadrs Onshape importer does not fully reproduce this part of the Onshape document.',
  );
  lines.push('');
  const subject = subjectFor(view.noun);
  const typePhrase = view.featureKinds.length
    ? ` of type ${view.featureKinds.map((kind) => codeSpan(kind)).join(', ')}`
    : '';
  if (view.outcomeList.length) {
    const outcomes = joinWithAnd(
      view.outcomeList.map((outcome) => `**${escapeMd(outcome)}**`),
    );
    lines.push(`The affected Onshape ${subject}${typePhrase} are reported as ${outcomes}.`);
  } else {
    lines.push(
      `The affected Onshape ${subject}${typePhrase} are reported with the following issue.`,
    );
  }
  if (view.reasons.length) {
    lines.push('');
    lines.push(`The reported reason is: _${escapeMd(view.reasons[0])}_.`);
  }
  const outcomeSet = new Set(view.outcomeList);
  const consequences = [];
  if (outcomeSet.has('skipped') || outcomeSet.has('partial')) {
    consequences.push(
      `Skipped or partial ${subject} are absent from, or incomplete in, the imported cadrs document, so the resulting model may differ from the Onshape document.`,
    );
  }
  if (outcomeSet.has('note')) {
    consequences.push(
      `${subject[0].toUpperCase()}${subject.slice(1)} recorded as notes are not represented in the imported cadrs document.`,
    );
  }
  if (outcomeSet.has('mismatch')) {
    consequences.push(
      `Imported results for some of these ${subject} differ from the Onshape document.`,
    );
  }
  if (outcomeSet.has('missing')) {
    consequences.push(
      `Some affected ${subject} are missing entirely from the imported cadrs document.`,
    );
  }
  if (consequences.length === 0) {
    consequences.push(
      'The imported cadrs document may therefore differ from the Onshape document.',
    );
  }
  lines.push('');
  lines.push(consequences.join(' '));
  lines.push('');
  const scopeBits = [];
  if (view.elements.length) {
    scopeBits.push(`across ${pluralize(view.elements.length, 'element')}`);
  }
  if (view.docs.length) {
    scopeBits.push(`in ${pluralize(view.docs.length, 'document')}`);
  }
  const scope = scopeBits.length ? ` ${scopeBits.join(' ')}` : '';
  lines.push(
    `This ticket covers ${pluralize(view.occurrences, 'occurrence')}${scope}.`,
  );
  return lines.join('\n');
}

function affectedDocumentsBlock(view) {
  if (view.docs.length === 0) return '';
  const lines = [
    '## Affected documents',
    '',
    '| Document | Onshape document ID | cadrs document ID | Elements |',
    '| --- | --- | --- | --- |',
  ];
  for (const doc of view.docs) {
    const onshapeId = inline(doc.onshapeId);
    const cadrsId = inline(doc.cadrsId);
    const elements = view.elementsByDoc.get(inline(doc.name)) ?? [];
    lines.push(
      `| ${tableCell(escapeMd(inline(doc.name)))} | ${tableCell(
        onshapeId ? codeSpan(onshapeId) : '',
      )} | ${tableCell(cadrsId ? codeSpan(cadrsId) : '')} | ${tableCell(
        elements.map((element) => codeSpan(element)).join(', '),
      )} |`,
    );
  }
  lines.push('');
  lines.push(
    'The imported and locally repaired cadrs files are local files and are not attached; see "Attachments / privacy".',
  );
  return lines.join('\n');
}

function examplesBlock(view) {
  if (view.examples.length === 0) return '';
  const lines = ['## Examples', ''];
  lines.push(
    'Representative examples from the analyzed run. Local private files are not attached.',
  );
  view.examples.forEach((example, index) => {
    const docName = inline(example.document);
    const element = inline(example.element);
    const feature = inline(example.feature);
    const featureKind = inline(example.featureKind);
    const outcome = inline(example.outcome);
    const reason = inline(example.reason);
    const doc = findDocument(view.docs, docName);
    const heading = [];
    if (docName) heading.push(escapeMd(docName));
    if (element) heading.push(codeSpan(element));
    if (feature) {
      heading.push(
        `${codeSpan(feature)}${featureKind ? ` (${codeSpan(featureKind)})` : ''}`,
      );
    } else if (featureKind) {
      heading.push(codeSpan(featureKind));
    }
    lines.push('');
    lines.push(`### Example ${index + 1} — ${heading.join(' / ') || 'example'}`);
    lines.push('');
    if (doc) {
      lines.push(`- **Document:** ${documentRef(doc)}`);
    } else if (docName) {
      lines.push(`- **Document:** ${escapeMd(docName)}`);
    }
    if (element) {
      const kind = elementKindLabel(example.elementKind);
      lines.push(
        `- **Element:** ${codeSpan(element)}${kind ? ` (${escapeMd(kind)})` : ''}`,
      );
    }
    if (feature || featureKind) {
      const bits = [];
      if (feature) bits.push(codeSpan(feature));
      if (featureKind) bits.push(`(${codeSpan(featureKind)})`);
      // On repair tickets the feature is described from the repaired document,
      // so avoid calling it an "Onshape feature".
      const label = view.origin === 'repair' ? 'Feature' : 'Onshape feature';
      lines.push(`- **${label}:** ${bits.join(' ')}`);
    }
    if (outcome) {
      const label =
        view.origin === 'repair' ? 'Local repair outcome' : 'Imported outcome';
      lines.push(`- **${label}:** ${escapeMd(outcome)}`);
    }
    if (reason) lines.push(`- **Reason:** ${escapeMd(reason)}`);
    if (isObj(example.repaired)) {
      const repaired = example.repaired;
      lines.push(`- **Repaired status:** ${repairedStatusLine(repaired)}`);
      const summary = inline(repaired.summary);
      if (summary) lines.push(`  - **Repair summary:** ${escapeMd(summary)}`);
    }
    // If a repair ticket has no repaired comparison object for an example, the
    // "Local repair outcome" above and the repair evidence carry the story;
    // do not emit an empty "Repaired status: not recorded" line.
  });
  return lines.join('\n');
}

function repairEvidenceBlock(view, context) {
  if (view.evidence.length === 0) return '';
  const cap = context.maxRepairChanges;
  const lines = ['## Local repair evidence', ''];
  lines.push(
    'These feature-level differences were found by comparing the locally repaired cadrs document with the document produced by the importer. The repair was a local manual edit after import (not attached); the differences are evidence for the upstream maintainers, not a patch.',
  );
  view.evidence.forEach((entry, index) => {
    const docName = inline(entry.document);
    const element = inline(entry.element);
    const feature = inline(entry.feature);
    const featureKind = inline(entry.featureKind);
    const change = inline(entry.change);
    const summary = inline(entry.summary);
    const heading = [];
    if (docName) heading.push(escapeMd(docName));
    if (element) heading.push(codeSpan(element));
    if (feature) {
      heading.push(
        `${codeSpan(feature)}${featureKind ? ` (${codeSpan(featureKind)})` : ''}`,
      );
    } else if (featureKind) {
      heading.push(codeSpan(featureKind));
    }
    lines.push('');
    lines.push(
      `### Repair evidence ${index + 1} — ${heading.join(' / ') || 'feature diff'}`,
    );
    lines.push('');
    if (change) lines.push(`- **Change:** ${codeSpan(change)}`);
    if (summary) lines.push(`- **Summary:** ${escapeMd(summary)}`);
    const changes = Array.isArray(entry.changes)
      ? entry.changes
          .map((line) => inline(line))
          .filter((line) => line !== '')
      : [];
    if (changes.length === 0) {
      lines.push(
        change === 'added'
          ? '- **Field-level changes:** none recorded (whole feature added).'
          : '- **Field-level changes:** none recorded.',
      );
      return;
    }
    const shown = changes.slice(0, cap);
    const label =
      changes.length > shown.length
        ? `showing ${shown.length} of ${changes.length}`
        : String(changes.length);
    lines.push(`- **Field-level changes (${label}):**`);
    for (const line of shown) lines.push(`  - ${codeSpan(line)}`);
    if (changes.length > shown.length) {
      lines.push(
        `  - … ${pluralize(
          changes.length - shown.length,
          'more change',
        )} not shown here (see \`${JSON_NAME}\` for the full list).`,
      );
    }
  });
  return lines.join('\n');
}

function timelineBlock(view) {
  if (view.timeline.length === 0) return '';
  const cited = new Set(
    view.examples.map((example) => inline(example.feature)).filter(Boolean),
  );
  const hasCited = view.timeline.some((row) => cited.has(inline(row.name)));
  const lines = ['## Onshape feature timeline', ''];
  lines.push(
    hasCited
      ? 'Feature history from the import report. Rows for features cited in this ticket are shown in **bold**.'
      : 'Feature history from the import report.',
  );
  lines.push('');
  lines.push('| # | Feature | Type | Key parameters / notes | cadrs |');
  lines.push('| ---: | --- | --- | --- | --- |');
  view.timeline.forEach((row, index) => {
    const n = row.n === null || row.n === undefined || row.n === '' ? index + 1 : row.n;
    const name = inline(row.name);
    let nameCell = '';
    if (name) {
      nameCell = cited.has(name) ? `**${escapeMd(name)}**` : escapeMd(name);
    }
    const type = inline(row.type);
    const info = inline(row.info);
    const cadrs = inline(row.cadrs);
    lines.push(
      `| ${tableCell(textOf(n))} | ${tableCell(nameCell)} | ${tableCell(
        type ? codeSpan(type) : '',
      )} | ${tableCell(info ? escapeMd(info) : '')} | ${tableCell(
        cadrs ? codeSpan(cadrs) : '',
      )} |`,
    );
  });
  return lines.join('\n');
}

function notesBlock(view) {
  if (view.notes.length === 0) return '';
  const lines = ['## Notes', ''];
  for (const note of view.notes) {
    const parts = note.replace(/\r\n?/g, '\n').split('\n');
    lines.push(`- ${parts[0].replace(/\s+$/g, '')}`);
    for (let i = 1; i < parts.length; i += 1) {
      lines.push(parts[i] === '' ? '' : `  ${parts[i]}`);
    }
  }
  return lines.join('\n').replace(/\n+$/g, '');
}

function proposedBlock(view) {
  const lines = ['## Proposed ticket', ''];
  const subject = subjectFor(view.noun);
  const typePhrase = view.featureKinds.length
    ? ` of type ${view.featureKinds.map((kind) => codeSpan(kind)).join(', ')}`
    : '';
  if (view.origin === 'repair') {
    const changeText = view.changeCounts.size
      ? [...view.changeCounts]
          .map(([change, n]) => `${n} ${escapeMd(change)}`)
          .join(', ')
      : '';
    const problem = [
      'A local manual repair of the imported cadrs document changed it relative to the importer output',
      changeText
        ? ` (feature changes: ${changeText}${view.featureKinds.length ? `; types: ${view.featureKinds.map((kind) => codeSpan(kind)).join(', ')}` : ''})`
        : view.featureKinds.length
          ? ` (types: ${view.featureKinds.map((kind) => codeSpan(kind)).join(', ')})`
          : '',
      '. The importer did not produce the repaired features (or produced them differently), and the repair itself is not attached.',
    ].join('');
    lines.push(`**Problem.** ${problem}`);
    lines.push('');
    lines.push(
      '**Expected.** The importer should reproduce the repaired features from the same Onshape document, or document that this construct is unsupported and expected to be repaired manually.',
    );
    lines.push('');
    const actualBits = [];
    if (view.evidence.length) {
      actualBits.push(
        `The repaired and imported documents differ in ${pluralize(
          view.evidence.length,
          'feature diff',
          'feature diffs',
        )}`,
      );
    } else {
      actualBits.push('The repaired and imported documents differ');
    }
    let actual = `**Actual.** ${actualBits.join('')}`;
    if (view.changeCounts.size) {
      actual += ` (feature changes: ${changeText})`;
    }
    actual += '.';
    const examples = examplesInline(view.examples);
    if (examples) actual += ` ${examples}`;
    lines.push(actual);
    lines.push('');
    lines.push(
      '**Request.** Please review whether the importer can reproduce these features; if not, document the limitation and the expected local repair.',
    );
    return lines.join('\n');
  }

  const outcomePhrase = view.outcomeList.length
    ? joinWithAnd(
        view.outcomeList.map((outcome) => `**${escapeMd(outcome)}**`),
      )
    : '';
  let problem;
  if (outcomePhrase) {
    problem = `The cadrs Onshape importer reports Onshape ${subject}${typePhrase} as ${outcomePhrase}.`;
  } else {
    problem = `The cadrs Onshape importer does not fully reproduce Onshape ${subject}${typePhrase}.`;
  }
  if (view.reasons.length) {
    problem += ` The reported reason is: _${escapeMd(view.reasons[0])}_.`;
  }
  lines.push(`**Problem.** ${problem}`);
  lines.push('');
  lines.push(
    `**Expected.** Importing the Onshape document should reproduce the affected ${subject}, or the importer should document the unsupported construct and any workaround.`,
  );
  lines.push('');
  const occ = view.occurrences;
  let actual;
  if (occ > 0 || view.examples.length > 0) {
    actual = `**Actual.** ${pluralize(occ, 'occurrence')} ${
      occ === 1 ? 'was' : 'were'
    } recorded in the analyzed run.`;
    const examples = examplesInline(view.examples);
    actual += examples ? ` ${examples}` : ' No examples were recorded.';
  } else {
    actual =
      '**Actual.** No occurrences or examples were recorded for this ticket in the analyzed run.';
  }
  lines.push(actual);
  lines.push('');
  lines.push(
    `**Request.** Add support for these ${subject}, or document the limitation so users know what will not be imported.`,
  );
  return lines.join('\n');
}

function exampleStepLine(example, view) {
  const element = inline(example.element);
  const feature = inline(example.feature);
  const featureKind = inline(example.featureKind);
  const outcome = inline(example.outcome);
  const reason = inline(example.reason);
  const bits = [];
  if (element) bits.push(codeSpan(element));
  if (feature) bits.push(codeSpan(feature));
  let label = bits.length ? bits.join(' / ') : '';
  if (!label) {
    label = featureKind ? codeSpan(featureKind) : 'affected feature';
  }
  const kind =
    feature && featureKind ? ` (${codeSpan(featureKind)})` : '';
  let detail = reason;
  if (!detail && view.origin === 'repair' && isObj(example.repaired)) {
    detail = inline(example.repaired.summary);
  }
  return `${label}${kind}: ${outcome || 'reported'}${detail ? ` — ${escapeMd(detail)}` : ''}`;
}

function stepsBlock(view, context) {
  const lines = ['## Steps to reproduce', ''];
  const steps = [];
  if (view.docs.length) {
    const docRefs = view.docs.map((doc) => {
      const name = escapeMd(inline(doc.name)) || 'Unnamed document';
      const id = inline(doc.onshapeId);
      return `${name}${id ? ` (Onshape document ID ${codeSpan(id)})` : ''}`;
    });
    steps.push(`In Onshape, open ${joinWithAnd(docRefs)}.`);
  } else {
    steps.push('Open the Onshape document referenced in this ticket.');
  }
  const version = context.run ? inline(context.run.importerVersion) : '';
  steps.push(
    `Import the document with the cadrs Onshape importer${
      version ? ` (version ${codeSpan(version)})` : ''
    }.`,
  );
  if (view.origin === 'repair') {
    steps.push(
      view.evidence.length
        ? 'Locally repair the imported cadrs document by applying the feature changes listed under "Local repair evidence".'
        : view.examples.length
          ? 'Locally repair the imported cadrs document as described under "Examples".'
          : 'Locally repair the imported cadrs document to match the repaired copy.',
    );
  }
  if (view.examples.length) {
    const shown = view.examples.slice(0, 5);
    const bullets = shown.map(
      (example) => `   - ${exampleStepLine(example, view)}`,
    );
    if (view.origin === 'repair') {
      steps.push(
        `Compare the repaired cadrs document with the importer output. Observe the following differences:\n${bullets.join('\n')}`,
      );
    } else {
      steps.push(
        `In the imported cadrs document, inspect the affected features. The importer reports:\n${bullets.join('\n')}`,
      );
    }
    if (view.examples.length > shown.length) {
      steps.push(
        `The remaining ${pluralize(
          view.examples.length - shown.length,
          'example',
        )} are listed in the Examples section above.`,
      );
    }
  }
  if (view.origin === 'repair') {
    steps.push(
      'Observe that the repaired document contains features that are absent from, or different in, the importer output.',
    );
  } else {
    steps.push(
      'Observe that the imported cadrs document is missing these features (or contains them only partially), so the result differs from Onshape.',
    );
  }
  steps.forEach((step, index) => {
    lines.push(`${index + 1}. ${step}`);
  });
  return lines.join('\n');
}

const PRIVACY_BLOCK = [
  '## Attachments / privacy',
  '',
  '- **Do not attach private Onshape or cadrs files** — imported or repaired `.cadrs` documents, Onshape exports, or screenshots containing design data — unless the document owner has allowed it and the maintainers ask for a minimal reproduction.',
  '- This draft was generated offline; nothing was uploaded. The imported and repaired documents are local files and are not attached.',
  '- Prefer a minimal reproduction (a small Onshape document, or a trimmed feature/timeline excerpt). The evidence above — feature names, types, reasons, timeline rows, and field-level `path: before -> after` lines — is usually enough to triage.',
  '- Onshape and cadrs document IDs are included above so maintainers with access can find the source; remove them if the document is not public.',
].join('\n');

/* -------------------------------------------------------------------------- */
/* Public renderers                                                           */
/* -------------------------------------------------------------------------- */

/**
 * Render one ticket as a complete GitHub issue draft.
 *
 * @param {object} ticket Ticket object from analysis.tickets.
 * @param {object} [ctx] Analysis object or `{ analysis, ...overrides }`.
 * @returns {string} Markdown ending in a single newline.
 */
export function ticketMarkdown(ticket, ctx = {}) {
  if (!isObj(ticket)) {
    throw new TypeError('ticketMarkdown: ticket must be an object');
  }
  const context = resolveContext(ctx);
  const view = analyzeTicket(ticket, context);
  const blocks = [
    `# ${view.title}`,
    commentBlock(view, context),
    metadataBlock(view, context),
    whatHappensBlock(view),
    affectedDocumentsBlock(view),
    examplesBlock(view),
    repairEvidenceBlock(view, context),
    timelineBlock(view),
    notesBlock(view),
    proposedBlock(view),
    stepsBlock(view, context),
    PRIVACY_BLOCK,
  ].filter((block) => block !== '');
  return `${blocks.join('\n\n').replace(/\n+$/g, '')}\n`;
}

function countLine(counts, preferredOrder) {
  const keys = [
    ...preferredOrder,
    ...[...counts.keys()].filter((key) => !preferredOrder.includes(key)),
  ];
  return keys.map((key) => `${escapeMd(key)}: ${counts.get(key) ?? 0}`).join(', ');
}

/**
 * Render INDEX.md for an analysis.
 *
 * @param {object} analysis Analysis object (`tickets` may be empty).
 * @param {object} [ctx] Optional overrides.
 * @returns {string} Markdown ending in a single newline.
 */
export function indexMarkdown(analysis, ctx = {}) {
  const tickets = ticketsOf(analysis, 'indexMarkdown');
  const context = contextFor(analysis, ctx);
  const fileNames = resolveFileNames(tickets);
  const originCounts = countValues(
    tickets.map((ticket) => inline(ticket.origin) || 'unknown'),
  );
  const severityCounts = countValues(
    tickets.map((ticket) => inline(ticket.severity) || 'unknown'),
  );
  const run = context.run ?? {};
  const runDir = inline(run.dir);
  const report = inline(run.report);
  const importerVersion = inline(run.importerVersion);

  const lines = ['# Onshape import ticket drafts', ''];
  lines.push(
    'GitHub-issue-ready drafts generated offline from an analysis of the cadrs Onshape importer. Nothing here was uploaded.',
  );
  lines.push('');
  lines.push(
    `- **Generated:** ${context.generatedAt ? codeSpan(context.generatedAt) : '_not recorded_'}`,
  );
  lines.push(
    `- **Tool:** ${context.toolLabel ? codeSpan(context.toolLabel) : '_not recorded_'}`,
  );
  lines.push(
    `- **Importer version:** ${importerVersion ? codeSpan(importerVersion) : '_not recorded_'}`,
  );
  lines.push(
    `- **Run directory:** ${runDir ? codeSpan(runDir) : '_not recorded_'}`,
  );
  lines.push(
    `- **Source report:** ${report ? codeSpan(report) : '_not recorded_'}`,
  );
  lines.push(
    `- **Upstream issue tracker:** [${context.upstream}](https://github.com/${context.upstream}) — existing importer issues are filed here.`,
  );
  if (context.repo !== context.upstream) {
    lines.push(
      `- **Extractor repository:** [${context.repo}](https://github.com/${context.repo}) — drafts may also be posted or tracked here.`,
    );
  }
  lines.push(
    `- **Files:** [${INDEX_NAME}](${INDEX_NAME}) · [${JSON_NAME}](${JSON_NAME}) (machine-readable analysis metadata and tickets)`,
  );
  lines.push('');
  lines.push('## Summary');
  lines.push('');
  lines.push(`- **Tickets:** ${tickets.length}`);
  lines.push(
    `- **By origin:** ${countLine(originCounts, ['missing', 'repair'])}`,
  );
  lines.push(
    `- **By severity:** ${countLine(severityCounts, ['high', 'medium', 'low'])}`,
  );
  lines.push('');
  lines.push('## Tickets');
  lines.push('');
  if (tickets.length === 0) {
    lines.push('No tickets were generated in this run.');
  } else {
    lines.push('| # | Key | Origin | Severity | Occurrences | Title | Draft |');
    lines.push('| ---: | --- | --- | --- | ---: | --- | --- |');
    tickets.forEach((ticket, index) => {
      const key = inline(ticket.key);
      const file = fileNames[index];
      const title = inline(ticket.title) || key || 'Onshape import issue';
      const rawOccurrences = Number(ticket.occurrences);
      const occurrences = Number.isFinite(rawOccurrences) && rawOccurrences >= 0
        ? Math.floor(rawOccurrences)
        : Array.isArray(ticket.examples)
          ? ticket.examples.filter(isObj).length
          : 0;
      // Titles may deliberately contain inline code (e.g. `extrude`), so the
      // title cell escapes only pipes and newlines via tableCell; do not run
      // escapeMd() on it or GitHub shows the backslashes literally.
      lines.push(
        `| ${index + 1} | ${tableCell(
          key ? codeSpan(key) : '',
        )} | ${tableCell(escapeMd(inline(ticket.origin) || 'unknown'))} | ${tableCell(
          escapeMd(inline(ticket.severity) || 'unknown'),
        )} | ${tableCell(textOf(occurrences))} | ${tableCell(title)} | [${file}](${file}) |`,
      );
    });
  }
  lines.push('');
  lines.push('## How to use these drafts');
  lines.push('');
  lines.push(
    '1. **Search before filing.** For each draft, search the existing issues for its dedup key first (the Key column above). Each draft repeats its key under Metadata and includes ready-made search links for both trackers. If an existing issue already covers the finding, add your evidence there instead of opening a duplicate.',
  );
  lines.push(
    `2. **Choose the tracker.** Translation and construction differences produced by the cadrs Onshape importer belong with the upstream importer in [${context.upstream}](https://github.com/${context.upstream}/issues). Problems with this extractor's analysis or workflow can be tracked in [${context.repo}](https://github.com/${context.repo}/issues); a draft may be posted there as well. Do not file the same finding twice.`,
  );
  lines.push(
    '3. **Paste and review.** Every ticket `.md` file is a complete issue body. Use the title and labels from its Metadata section, then adjust severity and wording if needed. The HTML comment at the top renders invisibly on GitHub and can be removed if your tracker dislikes it.',
  );
  lines.push(
    '4. **Attach only what you may share.** Do not attach private Onshape or cadrs files (imported or repaired `.cadrs` documents, exports, or screenshots containing design data) unless the document owner allows it and the maintainers ask for a minimal reproduction. Most evidence is already inline: feature names and types, normalized reasons, timeline rows, and field-level `path: before -> after` lines.',
  );
  lines.push(
    '5. **Review local metadata.** `INDEX.md`, `tickets.json`, and the drafts were generated from local files; `tickets.json` mirrors the analysis input and may contain local paths and document ids. Review before committing or sharing publicly.',
  );
  return `${lines.join('\n').replace(/\n+$/g, '')}\n`;
}

function ticketsJsonPayload(analysis, context, tickets, fileNames) {
  return {
    ...analysis,
    schema: SCHEMA_VERSION,
    tool: context.tool ?? null,
    generatedAt: context.generatedAt || null,
    run: context.run ?? null,
    upstream: context.upstream,
    repo: context.repo,
    documents:
      context.documents.length > 0
        ? context.documents
        : Array.isArray(analysis.documents)
          ? analysis.documents
          : [],
    indexFile: INDEX_NAME,
    tickets: tickets.map((ticket, index) => ({
      ...ticket,
      index: index + 1,
      file: fileNames[index],
    })),
  };
}

/**
 * Write one `<fileName(key)>.md` per ticket, plus INDEX.md and tickets.json.
 *
 * @param {string} outDir Destination directory (created recursively).
 * @param {object} analysis Analysis object.
 * @param {object} [ctx] Optional overrides.
 * @returns {Promise<{dir:string, files:string[], fileNames:string[],
 *   indexFile:string, jsonFile:string, indexName:string, jsonName:string}>}
 */
export async function writeTickets(outDir, analysis, ctx = {}) {
  const tickets = ticketsOf(analysis, 'writeTickets');
  const context = contextFor(analysis, ctx);
  const dir = path.resolve(textOf(outDir) || '.');
  await mkdir(dir, { recursive: true });

  const fileNames = resolveFileNames(tickets);
  const files = [];
  for (let i = 0; i < tickets.length; i += 1) {
    const full = path.join(dir, fileNames[i]);
    await writeFile(
      full,
      ticketMarkdown(tickets[i], ctxWithAnalysis(ctx, analysis)),
      'utf8',
    );
    files.push(full);
  }

  const indexFile = path.join(dir, INDEX_NAME);
  await writeFile(indexFile, indexMarkdown(analysis, ctx), 'utf8');

  const jsonFile = path.join(dir, JSON_NAME);
  const payload = ticketsJsonPayload(analysis, context, tickets, fileNames);
  await writeFile(jsonFile, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

  return {
    dir,
    files,
    fileNames,
    indexFile,
    jsonFile,
    indexName: INDEX_NAME,
    jsonName: JSON_NAME,
  };
}
