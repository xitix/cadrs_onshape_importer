import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXTRACTOR_ISSUES_URL,
  EXTRACTOR_REPO,
  INDEX_NAME,
  JSON_NAME,
  MAX_REPAIR_CHANGES,
  SCHEMA_VERSION,
  UPSTREAM_REPO,
  codeSpan,
  escapeMd,
  fileName,
  indexMarkdown,
  issueSearchUrl,
  ticketMarkdown,
  writeTickets,
} from '../src/tickets.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE = path.join(HERE, 'fixtures', 'tickets', 'sample-analysis.json');

async function readFixture() {
  return JSON.parse(await readFile(FIXTURE, 'utf8'));
}

const clone = (value) => structuredClone(value);

const FIRST_NAME =
  'onshape-import-extrude-none-of-its-n-selections-could-be-translated.md';
const SECOND_NAME = 'onshape-repair-added-sheet-metal-flange.md';
const THIRD_NAME = 'onshape-import-element-no-cadrs-equivalent-yet.md';

const ALL_HEADINGS = [
  '## Metadata',
  '## What happens',
  '## Affected documents',
  '## Examples',
  '## Local repair evidence',
  '## Onshape feature timeline',
  '## Notes',
  '## Proposed ticket',
  '## Steps to reproduce',
  '## Attachments / privacy',
];

function assertHeadingOrder(markdown, expected) {
  const positions = expected.map((heading) => markdown.indexOf(heading));
  assert.ok(
    positions.every((position) => position >= 0),
    `missing heading(s): ${expected
      .filter((heading) => !markdown.includes(heading))
      .join(', ')}`,
  );
  assert.deepEqual(
    [...positions].sort((a, b) => a - b),
    positions,
    'headings are out of order',
  );
}

/* -------------------------------------------------------------------------- */
/* fileName / helpers                                                         */
/* -------------------------------------------------------------------------- */

test('fileName maps importer keys to stable, safe Markdown filenames', () => {
  assert.equal(
    fileName('onshape-import:extrude:none-of-its-n-selections-could-be-translated'),
    FIRST_NAME,
  );
  assert.equal(fileName('onshape-repair:added:sheet-metal-flange'), SECOND_NAME);
  assert.equal(fileName('plain-key'), 'plain-key.md');
  assert.equal(fileName(''), 'ticket.md');
  assert.equal(fileName(null), 'ticket.md');
  assert.equal(fileName('a:b'), 'a-b.md');

  const safe = /^[A-Za-z0-9._-]+\.md$/;
  const weirdKeys = [
    'onshape import:sketch:1 model edge(s) not found',
    'a/b\\c',
    '../../etc/passwd',
    'café:naïve',
    '.hidden',
    '...',
    '???',
    'tab\tand newline\n',
  ];
  for (const key of weirdKeys) {
    const name = fileName(key);
    assert.match(name, safe, key);
    assert.ok(name.endsWith('.md'), key);
    assert.ok(!name.includes('/'), key);
    assert.ok(!name.includes('\\'), key);
    assert.ok(!name.startsWith('.'), key);
    assert.equal(name, fileName(key), `${key} must be stable`);
  }

  // Lossy substitutions are disambiguated with a deterministic hash suffix.
  assert.notEqual(fileName('1 edge(s)'), fileName('1 edge[s]'));
  assert.notEqual(fileName('a b'), fileName('a?b'));
  assert.ok(Buffer.byteLength(fileName('x'.repeat(2000))) < 255);
});

test('issueSearchUrl quotes the dedup key in an issue search', () => {
  const url = issueSearchUrl('onshape-import:extrude:reason', 'rvdende/cadrs');
  assert.equal(
    url,
    'https://github.com/rvdende/cadrs/issues?q=is%3Aissue%20%22onshape-import%3Aextrude%3Areason%22',
  );
  assert.equal(
    issueSearchUrl('x', 'https://github.com/owner/project'),
    'https://github.com/owner/project/issues?q=is%3Aissue%20%22x%22',
  );
  assert.equal(issueSearchUrl(''), 'https://github.com/rvdende/cadrs/issues');
});

test('escapeMd and codeSpan keep generated text structurally safe', () => {
  assert.equal(
    escapeMd('a*b_c`d[e]<f>~g\\h'),
    'a\\*b\\_c\\`d\\[e\\]\\<f\\>\\~g\\\\h',
  );
  // Ordinary prose (Unicode, punctuation such as arrows in parentheses) is left
  // alone; only structural Markdown/HTML characters are backslash-escaped.
  assert.equal(
    escapeMd('Extrude 3 — 1 × DISTANCE (to model geometry), dropped'),
    'Extrude 3 — 1 × DISTANCE (to model geometry), dropped',
  );
  assert.equal(escapeMd('a -> b'), 'a -\\> b');
  assert.equal(escapeMd(null), '');
  assert.equal(codeSpan('Extrude 3'), '`Extrude 3`');
  assert.equal(codeSpan('a`b'), '``a`b``');
  assert.equal(codeSpan('`x`'), '`` `x` ``');
  assert.equal(codeSpan('a\nb'), '`a b`');
  assert.equal(codeSpan(''), '');
});

/* -------------------------------------------------------------------------- */
/* ticketMarkdown: missing origin                                             */
/* -------------------------------------------------------------------------- */

test('ticketMarkdown renders a missing-feature ticket as a complete issue draft', async () => {
  const analysis = await readFixture();
  const ticket = analysis.tickets[0];
  const md = ticketMarkdown(ticket, analysis);

  // Header + HTML comment.
  assert.ok(
    md.startsWith(
      '# Onshape import: Extrude skipped when none of its selections can be translated\n\n<!--\n',
    ),
  );
  assert.ok(md.endsWith('\n'));
  assert.ok(!md.endsWith('\n\n'));
  const commentStart = md.indexOf('<!--');
  const commentEnd = md.indexOf('-->', commentStart);
  const comment = md.slice(commentStart, commentEnd + 3);
  assert.ok(comment.startsWith('<!--') && comment.endsWith('-->'));
  assert.ok(comment.includes('Generated offline from local analysis of the cadrs Onshape importer'));
  assert.ok(comment.includes('Search existing issues for the dedup key before filing'));
  assert.ok(comment.includes('Dedup key: onshape-import:extrude:none-of-its-n-selections-could-be-translated'));
  assert.ok(!comment.slice(4, -3).includes('--'), 'comment body must not contain --');

  // Metadata bullets.
  assert.ok(md.includes('- **Dedup key:** `onshape-import:extrude:none-of-its-n-selections-could-be-translated`'));
  assert.ok(md.includes('- **Title:** Onshape import: Extrude skipped when none of its selections can be translated'));
  assert.ok(md.includes('- **Labels:** `onshape-import`, `translation`'));
  assert.ok(md.includes('- **Severity:** high'));
  assert.ok(md.includes('- **Origin:** missing — the Onshape feature was not reproduced by the importer'));
  assert.ok(md.includes('- **Occurrences:** 3'));
  assert.ok(
    md.includes(
      '  - Demo Bracket — Onshape `111122223333444455556666`; cadrs `aaaa0000-0000-4000-8000-000000000001`',
    ),
  );
  assert.ok(md.includes(`- **Upstream tracker:** [${UPSTREAM_REPO}](https://github.com/${UPSTREAM_REPO}/issues)`));
  assert.ok(md.includes(`- **Extractor repo:** [${EXTRACTOR_REPO}](${EXTRACTOR_ISSUES_URL})`));
  assert.ok(md.includes(`[search existing issues for this key](${issueSearchUrl(ticket.key, UPSTREAM_REPO)})`));
  assert.ok(md.includes(`[search existing issues for this key](${issueSearchUrl(ticket.key, EXTRACTOR_REPO)})`));

  // What happens.
  assert.ok(md.includes('The affected Onshape features of type `extrude` are reported as **skipped**.'));
  assert.ok(md.includes('The reported reason is: _none of its N selections could be translated_.'));
  assert.ok(md.includes('Skipped or partial features are absent from, or incomplete in, the imported cadrs document'));
  assert.ok(md.includes('This ticket covers 3 occurrences across 1 element in 1 document.'));

  // Affected documents table.
  assert.ok(md.includes('| Document | Onshape document ID | cadrs document ID | Elements |'));
  assert.ok(
    md.includes(
      '| Demo Bracket | `111122223333444455556666` | `aaaa0000-0000-4000-8000-000000000001` | `Part Studio 1` |',
    ),
  );

  // Examples, including repaired status only where recorded.
  assert.ok(md.includes('### Example 1 — Demo Bracket / `Part Studio 1` / `Extrude 3` (`extrude`)'));
  assert.ok(md.includes('- **Element:** `Part Studio 1` (Part Studio)'));
  assert.ok(md.includes('- **Onshape feature:** `Extrude 3` (`extrude`)'));
  assert.ok(md.includes('- **Imported outcome:** skipped'));
  assert.ok(md.includes('- **Reason:** none of its 1 selections could be translated'));
  assert.ok(md.includes('### Example 2 — Demo Bracket / `Part Studio 1` / `Extrude 4` (`extrude`)'));
  assert.ok(md.includes('- **Repaired status:** not found in the locally repaired document — `Extrude 4` (`extrude`)'));
  assert.ok(md.includes('  - **Repair summary:** No matching feature was found in the locally repaired document.'));
  assert.equal((md.match(/\*\*Repaired status:\*\*/g) ?? []).length, 1);
  assert.ok(!md.includes('**Local repair outcome:**'));

  // Timeline table.
  assert.ok(md.includes('## Onshape feature timeline'));
  assert.ok(md.includes('| # | Feature | Type | Key parameters / notes | cadrs |'));
  assert.ok(md.includes('| 1 | Sketch 1 | `newSketch` | — | `ok` |'));
  assert.ok(md.includes('| 9 | **Extrude 3** | `extrude` | operationType=REMOVE, depth=25 mm | `skipped` |'));
  assert.ok(md.includes('| 10 | **Extrude 4** | `extrude` | operationType=REMOVE, depth=25 mm | `skipped` |'));
  assert.ok(md.includes('| 11 | Extrude 5 | `extrude` | operationType=REMOVE, depth=25 mm | `skipped` |'));
  assert.ok(md.includes('Rows for features cited in this ticket are shown in **bold**.'));

  // Notes.
  assert.ok(
    md.includes(
      '## Notes\n\n- Timeline rows are copied from the import report; row order matches the Onshape feature list.',
    ),
  );

  // Proposed ticket.
  assert.ok(md.includes('## Proposed ticket'));
  assert.ok(
    md.includes(
      '**Problem.** The cadrs Onshape importer reports Onshape features of type `extrude` as **skipped**. The reported reason is: _none of its N selections could be translated_.',
    ),
  );
  assert.ok(
    md.includes(
      '**Expected.** Importing the Onshape document should reproduce the affected features, or the importer should document the unsupported construct and any workaround.',
    ),
  );
  assert.ok(
    md.includes(
      '**Actual.** 3 occurrences were recorded in the analyzed run. Examples: `Extrude 3` (`extrude`) in `Part Studio 1` of Demo Bracket — skipped; `Extrude 4` (`extrude`) in `Part Studio 1` of Demo Bracket — skipped.',
    ),
  );
  assert.ok(
    md.includes(
      '**Request.** Add support for these features, or document the limitation so users know what will not be imported.',
    ),
  );

  // Steps to reproduce.
  assert.ok(md.includes('## Steps to reproduce'));
  assert.ok(md.includes('1. In Onshape, open Demo Bracket (Onshape document ID `111122223333444455556666`).'));
  assert.ok(md.includes('2. Import the document with the cadrs Onshape importer (version `0.1.10`).'));
  assert.ok(md.includes('3. In the imported cadrs document, inspect the affected features. The importer reports:'));
  assert.ok(
    md.includes(
      '   - `Part Studio 1` / `Extrude 3` (`extrude`): skipped — none of its 1 selections could be translated',
    ),
  );
  assert.ok(md.includes('4. Observe that the imported cadrs document is missing these features (or contains them only partially), so the result differs from Onshape.'));

  // Privacy note.
  assert.ok(md.includes('## Attachments / privacy'));
  assert.ok(md.includes('**Do not attach private Onshape or cadrs files**'));
  assert.ok(md.includes('unless the document owner has allowed it'));
  assert.ok(md.includes('nothing was uploaded'));

  // Conditional sections absent, no placeholder junk.
  assert.ok(!md.includes('## Local repair evidence'));
  for (const junk of ['undefined', '[object Object]', 'NaN']) {
    assert.ok(!md.includes(junk), `draft contains ${junk}`);
  }

  assertHeadingOrder(md, [
    '## Metadata',
    '## What happens',
    '## Affected documents',
    '## Examples',
    '## Onshape feature timeline',
    '## Notes',
    '## Proposed ticket',
    '## Steps to reproduce',
    '## Attachments / privacy',
  ]);
});

test('ticketMarkdown renders a repair ticket with evidence, capped field diffs and local-repair wording', async () => {
  const analysis = await readFixture();
  const ticket = analysis.tickets[1];
  const md = ticketMarkdown(ticket, analysis);

  assert.ok(md.startsWith('# Onshape repair: local repair adds a sheet metal flange and extends Sketch 3\n\n<!--\n'));
  assert.ok(md.includes('- **Labels:** `onshape-import`, `repair`, `sheet-metal`'));
  assert.ok(
    md.includes(
      '- **Origin:** repair — difference between the locally repaired cadrs document and the importer output',
    ),
  );

  // Repair explanation.
  assert.ok(md.includes('This ticket records a **local-repair difference**, not a direct importer error report.'));
  assert.ok(md.includes('the cadrs document was repaired locally; the repaired document was then compared with the output of the importer.'));
  assert.ok(md.includes('The feature diff contains 2 features (1 added, 1 changed). Affected feature types: `sheetMetalFlange`, `newSketch`.'));
  assert.ok(md.includes('These differences show capabilities or semantics that the importer does not yet reproduce.'));
  assert.ok(md.includes('the local repair is not attached'));
  assert.ok(
    md.includes(
      'The feature diff and field-level changes are listed under "Local repair evidence"; representative examples are listed under "Examples".',
    ),
  );

  // Examples use repair wording; repaired status comes from the objects.
  assert.ok(md.includes('- **Feature:** `Flange 1` (`sheetMetalFlange`)'));
  assert.ok(md.includes('- **Local repair outcome:** added'));
  assert.ok(!md.includes('**Onshape feature:**'));
  assert.ok(!md.includes('**Imported outcome:**'));
  assert.ok(
    md.includes(
      '- **Repaired status:** present in the locally repaired document — `Flange 1` (`sheetMetalFlange`), change: `added`',
    ),
  );
  assert.ok(md.includes('  - **Repair summary:** Locally added the sheet metal flange (distance 35 mm) on the sheet metal model.'));
  assert.ok(
    md.includes(
      '- **Repaired status:** covered by a changed feature in the locally repaired document — `Sketch 3` (`newSketch`), change: `changed`',
    ),
  );

  // Repair evidence with field-level lines, capped at 20 per entry.
  assert.equal(MAX_REPAIR_CHANGES, 20);
  assert.ok(md.includes('## Local repair evidence'));
  assert.ok(md.includes('### Repair evidence 1 — Demo Bracket / `Part Studio 1` / `Flange 1` (`sheetMetalFlange`)'));
  assert.ok(md.includes('- **Change:** `added`'));
  assert.ok(md.includes('- **Summary:** The importer skipped Flange 1; the repair adds a sheet metal flange feature (distance 35 mm, 90 deg bend).'));
  assert.ok(md.includes('- **Field-level changes (showing 20 of 22):**'));
  assert.ok(md.includes('  - `features[6].kind: (absent) -> sheetMetalFlange`'));
  assert.ok(md.includes('  - `features[6].name: (absent) -> "Flange 1"`'));
  assert.ok(md.includes('  - `features[6].parameters[4].name: (absent) -> reliefType`'));
  assert.ok(!md.includes('`features[6].parameters[5].name: (absent) -> reliefRatio`'));
  assert.ok(!md.includes('`features[6].id: (absent) -> feature-flange-1`'));
  assert.ok(md.includes('  - … 2 more changes not shown here (see `tickets.json` for the full list).'));

  assert.ok(md.includes('### Repair evidence 2 — Demo Bracket / `Part Studio 1` / `Sketch 3` (`newSketch`)'));
  assert.ok(md.includes('- **Change:** `changed`'));
  assert.ok(md.includes('- **Field-level changes (5):**'));
  assert.ok(md.includes('  - `points.length: 8 -> 12`'));
  assert.ok(md.includes('  - `points[8].x: (absent) -> 12.5`'));
  // Only the first evidence entry is truncated.
  assert.equal(
    (md.match(/more changes not shown here/g) ?? []).length,
    1,
  );

  // Proposed ticket, actual, request.
  assert.ok(
    md.includes(
      '**Problem.** A local manual repair of the imported cadrs document changed it relative to the importer output (feature changes: 1 added, 1 changed; types: `sheetMetalFlange`, `newSketch`). The importer did not produce the repaired features (or produced them differently), and the repair itself is not attached.',
    ),
  );
  assert.ok(
    md.includes(
      '**Actual.** The repaired and imported documents differ in 2 feature diffs (feature changes: 1 added, 1 changed). Examples: `Flange 1` (`sheetMetalFlange`) in `Part Studio 1` of Demo Bracket — added; `Sketch 3` (`newSketch`) in `Part Studio 1` of Demo Bracket — changed.',
    ),
  );
  assert.ok(
    md.includes(
      '**Request.** Please review whether the importer can reproduce these features; if not, document the limitation and the expected local repair.',
    ),
  );

  // Steps include the local repair and the comparison.
  assert.ok(md.includes('3. Locally repair the imported cadrs document by applying the feature changes listed under "Local repair evidence".'));
  assert.ok(md.includes('4. Compare the repaired cadrs document with the importer output. Observe the following differences:'));
  assert.ok(
    md.includes(
      '   - `Part Studio 1` / `Flange 1` (`sheetMetalFlange`): added — Locally added the sheet metal flange (distance 35 mm) on the sheet metal model.',
    ),
  );
  assert.ok(md.includes('5. Observe that the repaired document contains features that are absent from, or different in, the importer output.'));

  // Fixture repair ticket has timeline: null.
  assert.ok(!md.includes('## Onshape feature timeline'));
  assert.ok(md.includes('## Notes\n\n- Repair performed manually after the import; the repaired document is not attached.'));

  for (const junk of ['undefined', '[object Object]', 'NaN']) {
    assert.ok(!md.includes(junk), `draft contains ${junk}`);
  }

  assertHeadingOrder(md, [
    '## Metadata',
    '## What happens',
    '## Affected documents',
    '## Examples',
    '## Local repair evidence',
    '## Notes',
    '## Proposed ticket',
    '## Steps to reproduce',
    '## Attachments / privacy',
  ]);
});

test('repair examples omit an empty repaired status and use "Feature" wording', async () => {
  const analysis = await readFixture();
  const ticket = clone(analysis.tickets[1]);
  for (const example of ticket.examples) example.repaired = null;
  const md = ticketMarkdown(ticket, analysis);
  assert.ok(md.includes('- **Feature:** `Flange 1` (`sheetMetalFlange`)'));
  assert.ok(md.includes('- **Local repair outcome:** added'));
  assert.ok(!md.includes('**Onshape feature:**'));
  assert.ok(!md.includes('**Repaired status:**'));
  assert.ok(!md.includes('not recorded for this example'));
  assert.ok(md.includes('## Local repair evidence'));

  // Missing-origin tickets keep the "Onshape feature" label and current wording.
  const missingMd = ticketMarkdown(analysis.tickets[0], analysis);
  assert.ok(missingMd.includes('- **Onshape feature:** `Extrude 3` (`extrude`)'));
  assert.ok(missingMd.includes('- **Imported outcome:** skipped'));
});

test('added repair evidence with no field lines says the whole feature was added', async () => {
  const analysis = await readFixture();
  const ticket = clone(analysis.tickets[1]);
  ticket.repairEvidence = [
    {
      document: 'Demo Bracket',
      element: 'Part Studio 1',
      feature: 'Extrude 3',
      featureKind: 'Extrude',
      change: 'added',
      summary: 'Extrude (op Remove, depth 25 mm)',
      changes: [],
    },
    {
      document: 'Demo Bracket',
      element: 'Part Studio 1',
      feature: 'Sketch 3',
      featureKind: 'Sketch',
      change: 'changed',
      summary: 'curves 1→2 (+Line×1)',
      changes: [],
    },
  ];
  ticket.examples = [];
  ticket.occurrences = 2;
  const md = ticketMarkdown(ticket, analysis);
  assert.ok(md.includes('- **Field-level changes:** none recorded (whole feature added).'));
  assert.ok(md.includes('- **Field-level changes:** none recorded.'));
  assert.ok(md.includes('The feature diff contains 2 features (1 added, 1 changed).'));
  // repair ticket with no examples still has usable steps
  assert.ok(md.includes('3. Locally repair the imported cadrs document by applying the feature changes listed under "Local repair evidence".'));
  assert.ok(!md.includes('## Examples'));
});

test('ctx maxRepairChanges caps the field-level lines and explains the rest', async () => {
  const analysis = await readFixture();
  const md = ticketMarkdown(analysis.tickets[1], { ...analysis, maxRepairChanges: 2 });
  assert.ok(md.includes('- **Field-level changes (showing 2 of 22):**'));
  assert.ok(md.includes('  - `features[6].kind: (absent) -> sheetMetalFlange`'));
  assert.ok(md.includes('  - `features[6].name: (absent) -> "Flange 1"`'));
  assert.ok(!md.includes('`features[6].distance.unit: (absent) -> mm`'));
  assert.ok(md.includes('  - … 20 more changes not shown here (see `tickets.json` for the full list).'));
});

/* -------------------------------------------------------------------------- */
/* Real-analysis-shaped tickets (ticket.featureKinds etc.)                    */
/* -------------------------------------------------------------------------- */

test('ticket.featureKinds drives type wording and item/feature nouns', async () => {
  const analysis = await readFixture();

  // Missing tickets from the real analysis carry Onshape kinds on the ticket;
  // their examples often have featureKind === ''.
  const appTicket = clone(analysis.tickets[0]);
  appTicket.featureKinds = ['application'];
  appTicket.reason = 'no cadrs equivalent yet';
  appTicket.examples.forEach((example) => {
    example.featureKind = '';
    example.outcome = 'note';
    example.repaired = null;
  });
  const appMd = ticketMarkdown(appTicket, analysis);
  assert.ok(appMd.includes('The affected Onshape items of type `application` are reported as **note**.'));
  assert.ok(appMd.includes('Items recorded as notes are not represented in the imported cadrs document.'));
  assert.ok(
    appMd.includes(
      '**Problem.** The cadrs Onshape importer reports Onshape items of type `application` as **note**. The reported reason is: _no cadrs equivalent yet_.',
    ),
  );
  assert.ok(appMd.includes('**Request.** Add support for these items, or document the limitation so users know what will not be imported.'));

  // repair tickets: ticket kinds match the example kinds; do not duplicate them.
  const repairTicket = clone(analysis.tickets[1]);
  repairTicket.featureKinds = ['sheetMetalFlange', 'newSketch'];
  const repairMd = ticketMarkdown(repairTicket, analysis);
  assert.ok(repairMd.includes('Affected feature types: `sheetMetalFlange`, `newSketch`.'));
  assert.ok(!repairMd.includes('`sheetMetalFlange`, `newSketch`, `sheetMetalFlange`'));

  // Fall back to repairEvidence kinds when nothing else names a kind.
  const evidenceOnly = clone(analysis.tickets[0]);
  evidenceOnly.examples.forEach((example) => {
    example.featureKind = '';
  });
  evidenceOnly.repairEvidence = [
    {
      document: 'Demo Bracket',
      element: 'Part Studio 1',
      feature: 'Sketch 3',
      featureKind: 'newSketch',
      change: 'changed',
      summary: 'additional curves',
      changes: [],
    },
  ];
  const evidenceMd = ticketMarkdown(evidenceOnly, analysis);
  assert.ok(evidenceMd.includes('The affected Onshape features of type `newSketch` are reported as **skipped**.'));
});

test('outcome-missing tickets get a matching consequence sentence', async () => {
  const analysis = await readFixture();
  const ticket = clone(analysis.tickets[0]);
  ticket.featureKinds = ['part'];
  ticket.reason = 'part is missing';
  ticket.examples.forEach((example) => {
    example.featureKind = '';
    example.outcome = 'missing';
    example.repaired = null;
  });
  const md = ticketMarkdown(ticket, analysis);
  assert.ok(md.includes('The affected Onshape items of type `part` are reported as **missing**.'));
  assert.ok(md.includes('Some affected items are missing entirely from the imported cadrs document.'));
  assert.ok(md.includes('**Problem.** The cadrs Onshape importer reports Onshape items of type `part` as **missing**.'));
});

/* -------------------------------------------------------------------------- */
/* Markdown escaping in tables and comments                                   */
/* -------------------------------------------------------------------------- */

test('tables escape pipes and newlines; timeline rows only bold cited features', async () => {
  const analysis = await readFixture();
  const ticket = clone(analysis.tickets[0]);
  ticket.documents = [
    {
      name: 'Ind | Doc',
      onshapeId: 'doc-id-1',
      cadrsId: 'cadrs-id-1',
    },
  ];
  ticket.elements = [];
  ticket.examples = [
    {
      document: 'Ind | Doc',
      element: 'Part Studio | 1',
      elementKind: 'partstudio',
      feature: 'Extrude | 3',
      featureKind: 'extrude',
      outcome: 'skipped',
      reason: 'a | b',
      repaired: null,
    },
  ];
  ticket.timeline = [
    { n: 1, name: 'Extrude | 3', type: 'extrude', info: 'a=1 | b=2', cadrs: 'skipped' },
    { n: 2, name: 'Sketch 1', type: 'newSketch', info: '', cadrs: 'ok' },
  ];
  const md = ticketMarkdown(ticket, analysis);

  // Affected documents table: pipes escaped, including inside code spans.
  assert.ok(md.includes('| Ind \\| Doc | `doc-id-1` | `cadrs-id-1` | `Part Studio \\| 1` |'));
  // Timeline table: pipes escaped; cited row bold, other rows not.
  assert.ok(md.includes('| 1 | **Extrude \\| 3** | `extrude` | a=1 \\| b=2 | `skipped` |'));
  assert.ok(md.includes('| 2 | Sketch 1 | `newSketch` | — | `ok` |'));
  // Outside tables the same text is kept raw.
  assert.ok(md.includes('- **Reason:** a | b'));
  // Example headings use code spans, so raw pipes inside them are safe.
  assert.ok(md.includes('### Example 1 — Ind | Doc / `Part Studio | 1` / `Extrude | 3` (`extrude`)'));
});

test('index title cells keep raw inline-code backticks while escaping pipes', async () => {
  const analysis = await readFixture();
  const ticket = clone(analysis.tickets[0]);
  ticket.key = 'onshape-import:title-test:pipe';
  ticket.title = 'Onshape import: `application` | pipe [brackets]';
  ticket.origin = 'custom-origin';
  ticket.severity = 'unknown-level';
  analysis.tickets = [ticket];
  const idx = indexMarkdown(analysis);

  assert.ok(
    idx.includes(
      '| 1 | `onshape-import:title-test:pipe` | custom-origin | unknown-level | 3 | Onshape import: `application` \\| pipe [brackets] | [onshape-import-title-test-pipe.md](onshape-import-title-test-pipe.md) |',
    ),
    'INDEX title cell should keep backticks raw and only escape pipes/newlines',
  );
  assert.ok(!idx.includes('\\`'), 'INDEX must not contain escaped backticks');
  assert.ok(idx.includes('- **By origin:** missing: 0, repair: 0, custom-origin: 1'));
  assert.ok(idx.includes('- **By severity:** high: 0, medium: 0, low: 0, unknown-level: 1'));
});

test('HTML comments cannot be terminated early and unknown fields are harmless', async () => {
  const analysis = await readFixture();
  const ticket = clone(analysis.tickets[0]);
  ticket.key = 'onshape-import:comment--trap-->';
  ticket.title = 'A title with -- and <tags> and *stars*';
  ticket.relatedKeys = ['some-related-key'];
  ticket.extraTicketField = { nested: [1, 2, 3] };
  ticket.examples[0].extraExampleField = { keep: true };
  ticket.timeline[0].extraTimelineField = 'ignored';
  const md = ticketMarkdown(ticket, analysis);

  const start = md.indexOf('<!--');
  const end = md.indexOf('-->', start);
  const body = md.slice(start + 4, end);
  assert.ok(!body.includes('--'), 'HTML comment body must not contain --');
  assert.ok(body.includes('comment- -trap- ->'));
  // The suggested title stays verbatim in H1 and Metadata.
  assert.ok(md.startsWith('# A title with -- and <tags> and *stars*\n'));
  assert.ok(md.includes('- **Title:** A title with -- and <tags> and *stars*'));
  // The dedup key is shown raw in Metadata for searching.
  assert.ok(md.includes('- **Dedup key:** `onshape-import:comment--trap-->`'));
  assert.ok(md.includes('search existing issues for this key'));
  assert.ok(!md.includes('[object Object]'));
  assert.ok(!md.includes('undefined'));
});

/* -------------------------------------------------------------------------- */
/* Sparse / optional tickets                                                  */
/* -------------------------------------------------------------------------- */

test('ticketMarkdown handles sparse tickets and omits absent sections', async () => {
  const analysis = await readFixture();
  const minimal = {
    key: 'onshape-import:minimal:no-details',
    title: 'Minimal ticket',
    severity: 'low',
    origin: 'missing',
    labels: [],
    occurrences: 0,
    documents: [],
    examples: [],
    timeline: [],
    notes: [],
  };
  const md = ticketMarkdown(minimal, analysis);

  assert.ok(md.startsWith('# Minimal ticket\n\n<!--\n'));
  assert.ok(md.includes('- **Labels:** `onshape-import` _(suggested defaults)_'));
  assert.ok(md.includes('- **Documents:** _not recorded_'));
  assert.ok(md.includes('- **Occurrences:** 0'));
  for (const absent of [
    '## Affected documents',
    '## Examples',
    '## Local repair evidence',
    '## Onshape feature timeline',
    '## Notes',
  ]) {
    assert.ok(!md.includes(absent), `${absent} should be omitted`);
  }
  for (const present of [
    '## Metadata',
    '## What happens',
    '## Proposed ticket',
    '## Steps to reproduce',
    '## Attachments / privacy',
  ]) {
    assert.ok(md.includes(present), `${present} should be present`);
  }
  assert.ok(
    md.includes(
      '**Actual.** No occurrences or examples were recorded for this ticket in the analyzed run.',
    ),
  );
  // Without any context the draft still renders, explains its origin, and
  // invents neither a date nor a tool.
  const bareMd = ticketMarkdown(minimal);
  assert.ok(bareMd.includes('Generated offline from local analysis of the cadrs Onshape importer.'));
  assert.ok(!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(bareMd));
  assert.ok(bareMd.includes('- **Documents:** _not recorded_'));
  for (const junk of ['undefined', '[object Object]', 'NaN']) {
    assert.ok(!md.includes(junk), `draft contains ${junk}`);
    assert.ok(!bareMd.includes(junk), `bare draft contains ${junk}`);
  }

  // Context metadata (tool/date) is accepted; timeline: null/undefined is skipped.
  const withCtx = ticketMarkdown(minimal, {
    generatedAt: '2020-05-06T07:08:09.000Z',
    tool: { name: 'my-tool', version: '1.2' },
  });
  assert.ok(withCtx.includes('tool: my-tool 1.2'));
  assert.ok(withCtx.includes('at 2020-05-06T07:08:09.000Z'));
  assert.ok(!ticketMarkdown({ ...minimal, timeline: undefined }, analysis).includes('## Onshape feature timeline'));
  assert.ok(!ticketMarkdown({ ...minimal, timeline: null }, analysis).includes('## Onshape feature timeline'));

  // A repair ticket with no evidence and no examples still renders coherently.
  const repairMinimal = {
    ...minimal,
    key: 'onshape-repair:minimal',
    title: 'Minimal repair',
    origin: 'repair',
    labels: ['repair'],
  };
  const repairMd = ticketMarkdown(repairMinimal, analysis);
  assert.ok(repairMd.includes('This ticket records a **local-repair difference**'));
  assert.ok(repairMd.includes('The comparison identified feature-level differences between the repaired document and the importer output.'));
  assert.ok(!repairMd.includes('## Local repair evidence'));
  assert.ok(!repairMd.includes('## Examples'));
  assert.ok(repairMd.includes('**Actual.** The repaired and imported documents differ.'));
  assert.ok(repairMd.includes('Locally repair the imported cadrs document to match the repaired copy.'));
  for (const junk of ['undefined', '[object Object]', 'NaN']) {
    assert.ok(!repairMd.includes(junk), `repair draft contains ${junk}`);
  }
});

/* -------------------------------------------------------------------------- */
/* Context overrides and document merging                                     */
/* -------------------------------------------------------------------------- */

test('ctx overrides and documents fallback work for ticketMarkdown', async () => {
  const analysis = await readFixture();
  const ticket = analysis.tickets[0];

  // An object embedding the analysis is equivalent to passing the analysis.
  assert.equal(ticketMarkdown(ticket, { analysis }), ticketMarkdown(ticket, analysis));

  const overridden = ticketMarkdown(ticket, {
    generatedAt: '1999-12-31T23:59:58.000Z',
    tool: { name: 'other-tool', version: '4.2' },
    upstream: 'https://github.com/example/upstream',
    repo: 'example/extractor',
    run: { ...analysis.run, importerVersion: '9.9.9' },
  });
  assert.ok(overridden.includes('tool: other-tool 4.2'));
  assert.ok(overridden.includes('at 1999-12-31T23:59:58.000Z'));
  assert.ok(overridden.includes('- **Upstream tracker:** [example/upstream](https://github.com/example/upstream/issues)'));
  assert.ok(overridden.includes('- **Extractor repo:** [example/extractor](https://github.com/example/extractor/issues)'));
  assert.ok(overridden.includes('https://github.com/example/upstream/issues?q='));
  assert.ok(overridden.includes('version `9.9.9`'));
  // Ticket documents win over analysis documents for ids, while a ctx-supplied
  // document list fills in tickets that have only names.
  assert.ok(overridden.includes('Onshape `111122223333444455556666`; cadrs `aaaa0000-0000-4000-8000-000000000001`'));
  const nameOnly = clone(ticket);
  nameOnly.documents = [{ name: 'Demo Bracket' }];
  const nameOnlyMd = ticketMarkdown(nameOnly, {
    documents: [{ name: 'Demo Bracket', onshapeId: 'CTX-ID', cadrsId: 'CTX-CADRS' }],
  });
  assert.ok(nameOnlyMd.includes('Onshape `CTX-ID`; cadrs `CTX-CADRS`'));

  // Missing ticket.documents: fall back to example document names and merge
  // ids from analysis.documents.
  const fallback = clone(analysis.tickets[0]);
  delete fallback.documents;
  const fallbackMd = ticketMarkdown(fallback, analysis);
  assert.ok(
    fallbackMd.includes(
      '  - Demo Bracket — Onshape `111122223333444455556666`; cadrs `aaaa0000-0000-4000-8000-000000000001`',
    ),
  );
  assert.ok(
    fallbackMd.includes(
      '| Demo Bracket | `111122223333444455556666` | `aaaa0000-0000-4000-8000-000000000001` | `Part Studio 1` |',
    ),
  );

  // ticket.documents with only a name is filled in from analysis.documents.
  const named = clone(analysis.tickets[0]);
  named.documents = [{ name: 'Demo Bracket' }];
  assert.ok(
    ticketMarkdown(named, analysis).includes(
      'Onshape `111122223333444455556666`; cadrs `aaaa0000-0000-4000-8000-000000000001`',
    ),
  );

  // Documents without a cadrs id must not print null/undefined.
  const noCadrs = ticketMarkdown(analysis.tickets[2], analysis);
  assert.ok(noCadrs.includes('  - Bracket Demo — Onshape `aaaa1111bbbb2222cccc3333`'));
  assert.ok(noCadrs.includes('| Bracket Demo | `aaaa1111bbbb2222cccc3333` | — | `Drawing 1` |'));
  assert.ok(!noCadrs.includes('cadrs `null`'));
  assert.ok(!noCadrs.includes('cadrs `undefined`'));
});

test('ticketMarkdown without ctx still renders ticket-only information', async () => {
  const analysis = await readFixture();
  const md = ticketMarkdown(analysis.tickets[0]);
  assert.ok(md.startsWith('# Onshape import: Extrude skipped'));
  assert.ok(md.includes('Generated offline from local analysis of the cadrs Onshape importer.'));
  assert.ok(md.includes('- **Documents:**'));
  assert.ok(md.includes('Onshape `111122223333444455556666`; cadrs `aaaa0000-0000-4000-8000-000000000001`'));
  assert.ok(md.includes('| 9 | **Extrude 3** | `extrude` |'));
  assert.ok(md.includes('## Attachments / privacy'));
  assert.ok(!md.includes('undefined'));
});

/* -------------------------------------------------------------------------- */
/* indexMarkdown                                                              */
/* -------------------------------------------------------------------------- */

test('indexMarkdown lists metadata, counts, ticket rows and usage guidance', async () => {
  const analysis = await readFixture();
  const md = indexMarkdown(analysis);

  assert.ok(md.startsWith('# Onshape import ticket drafts\n'));
  assert.ok(md.endsWith('\n'));
  assert.ok(!md.endsWith('\n\n'));
  assert.ok(md.includes('- **Generated:** `2001-02-03T04:05:06.000Z`'));
  assert.ok(md.includes('- **Tool:** `onshape-ticket-extractor 0.1.0`'));
  assert.ok(md.includes('- **Importer version:** `0.1.10`'));
  assert.ok(md.includes('- **Run directory:** `runs/2026-01-02-03-04-05`'));
  assert.ok(md.includes('- **Source report:** `runs/2026-01-02-03-04-05/import-report.json`'));
  assert.ok(md.includes('[rvdende/cadrs](https://github.com/rvdende/cadrs)'));
  assert.ok(md.includes(`[${EXTRACTOR_REPO}](https://github.com/${EXTRACTOR_REPO})`));
  assert.ok(md.includes('- **Tickets:** 3'));
  assert.ok(md.includes('- **By origin:** missing: 2, repair: 1'));
  assert.ok(md.includes('- **By severity:** high: 1, medium: 1, low: 1'));

  assert.ok(md.includes('| # | Key | Origin | Severity | Occurrences | Title | Draft |'));
  assert.ok(
    md.includes(
      `| 1 | \`onshape-import:extrude:none-of-its-n-selections-could-be-translated\` | missing | high | 3 | Onshape import: Extrude skipped when none of its selections can be translated | [${FIRST_NAME}](${FIRST_NAME}) |`,
    ),
  );
  assert.ok(
    md.includes(
      `| 2 | \`onshape-repair:added:sheet-metal-flange\` | repair | medium | 2 | Onshape repair: local repair adds a sheet metal flange and extends Sketch 3 | [${SECOND_NAME}](${SECOND_NAME}) |`,
    ),
  );
  assert.ok(
    md.includes(
      `| 3 | \`onshape-import:element:no-cadrs-equivalent-yet\` | missing | low | 1 | Onshape import: drawing elements have no cadrs equivalent yet | [${THIRD_NAME}](${THIRD_NAME}) |`,
    ),
  );

  assert.ok(md.includes('## How to use these drafts'));
  const how = md.slice(md.indexOf('## How to use these drafts'));
  assert.ok(how.includes('Search before filing'));
  assert.ok(how.includes('dedup key'));
  assert.ok(how.includes('Do not attach private Onshape or cadrs files'));
  assert.ok(how.includes('unless the document owner allows it'));
  assert.ok(how.includes('rvdende/cadrs'));
  assert.ok(how.includes(EXTRACTOR_REPO));
  for (const junk of ['undefined', '[object Object]', 'NaN']) {
    assert.ok(!md.includes(junk), `index contains ${junk}`);
  }

  // Deterministic; order is preserved from analysis.tickets.
  assert.equal(indexMarkdown(clone(analysis)), md);
  const reversed = clone(analysis);
  reversed.tickets.reverse();
  const reversedMd = indexMarkdown(reversed);
  assert.ok(
    reversedMd.indexOf('onshape-import:element:no-cadrs-equivalent-yet') <
      reversedMd.indexOf('onshape-import:extrude:none-of-its-n-selections-could-be-translated'),
  );
});

test('indexMarkdown handles empty tickets and missing metadata without inventing values', async () => {
  const analysis = await readFixture();
  const empty = clone(analysis);
  empty.tickets = [];
  const emptyMd = indexMarkdown(empty);
  assert.ok(emptyMd.includes('- **Tickets:** 0'));
  assert.ok(emptyMd.includes('- **By origin:** missing: 0, repair: 0'));
  assert.ok(emptyMd.includes('- **By severity:** high: 0, medium: 0, low: 0'));
  assert.ok(emptyMd.includes('## Tickets\n\nNo tickets were generated in this run.'));
  assert.ok(!emptyMd.includes('| 1 |'));
  assert.ok(emptyMd.includes('## How to use these drafts'));

  const bare = clone(analysis);
  delete bare.generatedAt;
  delete bare.tool;
  delete bare.run;
  const bareMd = indexMarkdown(bare);
  assert.ok(bareMd.includes('- **Generated:** _not recorded_'));
  assert.ok(bareMd.includes('- **Tool:** _not recorded_'));
  assert.ok(bareMd.includes('- **Importer version:** _not recorded_'));
  assert.ok(bareMd.includes('- **Run directory:** _not recorded_'));
  assert.ok(bareMd.includes('- **Source report:** _not recorded_'));
  assert.ok(!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(bareMd));

  // A draft rendered without generatedAt/tool must not invent them either.
  const draft = ticketMarkdown(bare.tickets[0], bare);
  assert.ok(draft.includes('Generated offline from local analysis of the cadrs Onshape importer.'));
  assert.ok(!/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(draft));
});

/* -------------------------------------------------------------------------- */
/* writeTickets                                                               */
/* -------------------------------------------------------------------------- */

test('writeTickets writes ticket files, INDEX.md and tickets.json and returns absolute paths', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'onshape-tickets-'));
  try {
    const analysis = await readFixture();
    // Unknown fields on tickets and examples must survive in tickets.json.
    analysis.tickets[0].extraTicketField = { keep: true };
    analysis.tickets[0].examples[0].extraExampleField = ['x', 'y'];

    const outDir = path.join(tmp, 'nested', 'tickets');
    const result = await writeTickets(outDir, analysis);
    const expectedNames = [FIRST_NAME, SECOND_NAME, THIRD_NAME];

    assert.equal(result.dir, path.resolve(outDir));
    assert.equal(result.indexFile, path.join(result.dir, INDEX_NAME));
    assert.equal(result.jsonFile, path.join(result.dir, JSON_NAME));
    assert.equal(result.indexName, INDEX_NAME);
    assert.equal(result.jsonName, JSON_NAME);
    assert.deepEqual(result.fileNames, expectedNames);
    assert.deepEqual(
      result.files,
      expectedNames.map((name) => path.join(result.dir, name)),
    );
    assert.ok(path.isAbsolute(result.dir));
    assert.ok(result.files.every((file) => path.isAbsolute(file)));

    assert.ok((await stat(result.indexFile)).isFile());
    assert.equal(await readFile(result.indexFile, 'utf8'), indexMarkdown(analysis));
    for (let i = 0; i < expectedNames.length; i += 1) {
      const content = await readFile(result.files[i], 'utf8');
      assert.equal(content, ticketMarkdown(analysis.tickets[i], analysis));
      assert.ok(content.startsWith('# '));
      assert.ok(content.endsWith('\n'));
    }

    const raw = await readFile(result.jsonFile, 'utf8');
    assert.ok(raw.endsWith('\n'));
    const payload = JSON.parse(raw);
    assert.equal(payload.schema, 1);
    assert.equal(SCHEMA_VERSION, 1);
    assert.equal(payload.tool.name, 'onshape-ticket-extractor');
    assert.equal(payload.tool.version, '0.1.0');
    assert.equal(payload.generatedAt, '2001-02-03T04:05:06.000Z');
    assert.equal(payload.run.dir, 'runs/2026-01-02-03-04-05');
    assert.equal(payload.run.report, 'runs/2026-01-02-03-04-05/import-report.json');
    assert.equal(payload.upstream, UPSTREAM_REPO);
    assert.equal(payload.repo, EXTRACTOR_REPO);
    assert.equal(payload.indexFile, INDEX_NAME);
    assert.equal(payload.documents.length, 2);
    assert.equal(payload.documents[1].onshapeId, 'aaaa1111bbbb2222cccc3333');
    assert.deepEqual(
      payload.tickets.map((ticket) => ticket.key),
      analysis.tickets.map((ticket) => ticket.key),
    );
    payload.tickets.forEach((ticket, index) => {
      assert.equal(ticket.index, index + 1);
      assert.equal(ticket.file, expectedNames[index]);
    });
    // Extra analysis fields and unknown ticket/example fields are preserved.
    assert.equal(payload.schema, analysis.schema);
    assert.deepEqual(payload.tickets[0].relatedKeys, analysis.tickets[0].relatedKeys);
    assert.deepEqual(payload.tickets[0].extraTicketField, { keep: true });
    assert.deepEqual(payload.tickets[0].examples[0].extraExampleField, ['x', 'y']);
    assert.deepEqual(payload.tickets[1].relatedKeys, analysis.tickets[1].relatedKeys);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('writeTickets output is deterministic across runs and separate directories', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'onshape-tickets-'));
  try {
    const analysis = await readFixture();
    const first = await writeTickets(path.join(tmp, 'a'), analysis);
    const second = await writeTickets(path.join(tmp, 'b'), analysis);
    assert.equal(first.fileNames.join('|'), second.fileNames.join('|'));
    assert.equal(await readFile(first.indexFile, 'utf8'), await readFile(second.indexFile, 'utf8'));
    assert.equal(await readFile(first.jsonFile, 'utf8'), await readFile(second.jsonFile, 'utf8'));
    for (let i = 0; i < first.files.length; i += 1) {
      assert.equal(
        await readFile(first.files[i], 'utf8'),
        await readFile(second.files[i], 'utf8'),
      );
    }
    // No wall-clock date leaks into the output when generatedAt is fixed.
    const today = new Date().toISOString().slice(0, 10);
    if (today !== '2001-02-03') {
      const everything = [
        await readFile(first.indexFile, 'utf8'),
        await readFile(first.jsonFile, 'utf8'),
        ...(await Promise.all(first.files.map((file) => readFile(file, 'utf8')))),
      ].join('\n');
      assert.ok(!everything.includes(today), 'unexpected wall-clock date in output');
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('writeTickets resolves sanitized filename collisions deterministically', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'onshape-tickets-'));
  try {
    const analysis = await readFixture();
    const base = clone(analysis.tickets[0]);
    analysis.tickets = [
      { ...clone(base), key: 'onshape-import:a:b', title: 'First colliding ticket' },
      { ...clone(base), key: 'onshape-import:a-b', title: 'Second colliding ticket' },
      { ...clone(base), key: 'onshape-import:a:b', title: 'Third colliding ticket' },
    ];
    const result = await writeTickets(path.join(tmp, 'out'), analysis);
    assert.deepEqual(result.fileNames, [
      'onshape-import-a-b.md',
      'onshape-import-a-b-2.md',
      'onshape-import-a-b-3.md',
    ]);
    assert.equal(new Set(result.files).size, 3);
    for (const file of result.files) assert.ok((await stat(file)).isFile());
    assert.ok((await readFile(result.files[0], 'utf8')).startsWith('# First colliding ticket\n'));
    assert.ok((await readFile(result.files[1], 'utf8')).startsWith('# Second colliding ticket\n'));
    assert.ok((await readFile(result.files[2], 'utf8')).startsWith('# Third colliding ticket\n'));

    const index = await readFile(result.indexFile, 'utf8');
    assert.equal(index, indexMarkdown(analysis));
    assert.ok(index.includes('[onshape-import-a-b.md](onshape-import-a-b.md)'));
    assert.ok(index.includes('[onshape-import-a-b-2.md](onshape-import-a-b-2.md)'));
    assert.ok(index.includes('[onshape-import-a-b-3.md](onshape-import-a-b-3.md)'));

    const payload = JSON.parse(await readFile(result.jsonFile, 'utf8'));
    assert.deepEqual(
      payload.tickets.map((ticket) => ticket.file),
      result.fileNames,
    );

    // A second run makes the same choices.
    const again = await writeTickets(path.join(tmp, 'out2'), analysis);
    assert.deepEqual(again.fileNames, result.fileNames);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('writeTickets supports an empty analysis', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'onshape-tickets-'));
  try {
    const analysis = await readFixture();
    analysis.tickets = [];
    const result = await writeTickets(path.join(tmp, 'empty'), analysis);
    assert.deepEqual(result.files, []);
    assert.deepEqual(result.fileNames, []);
    assert.equal(await readFile(result.indexFile, 'utf8'), indexMarkdown(analysis));
    assert.ok((await readFile(result.indexFile, 'utf8')).includes('No tickets were generated in this run.'));
    const payload = JSON.parse(await readFile(result.jsonFile, 'utf8'));
    assert.deepEqual(payload.tickets, []);
    assert.equal(payload.schema, 1);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('writeTickets applies ctx overrides consistently to drafts, INDEX and tickets.json', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'onshape-tickets-'));
  try {
    const analysis = await readFixture();
    const ctx = {
      generatedAt: '2022-02-02T02:02:02.000Z',
      tool: { name: 'override-tool', version: '7.7' },
      run: { dir: 'override/run', importerVersion: '8.8.8', report: 'override/report.json' },
      upstream: 'acme/cadrs',
      repo: 'acme/extractor',
    };
    const result = await writeTickets(path.join(tmp, 'out'), analysis, ctx);
    const index = await readFile(result.indexFile, 'utf8');
    assert.equal(index, indexMarkdown(analysis, ctx));
    assert.ok(index.includes('- **Generated:** `2022-02-02T02:02:02.000Z`'));
    assert.ok(index.includes('- **Tool:** `override-tool 7.7`'));
    assert.ok(index.includes('- **Importer version:** `8.8.8`'));
    assert.ok(index.includes('- **Run directory:** `override/run`'));
    assert.ok(index.includes('- **Source report:** `override/report.json`'));
    assert.ok(index.includes('[acme/cadrs](https://github.com/acme/cadrs)'));
    assert.ok(index.includes('[acme/extractor](https://github.com/acme/extractor)'));
    assert.ok(index.includes('[acme/cadrs](https://github.com/acme/cadrs/issues)'));
    assert.ok(index.includes('[acme/extractor](https://github.com/acme/extractor/issues)'));

    const first = await readFile(result.files[0], 'utf8');
    assert.ok(first.includes('(tool: override-tool 7.7) at 2022-02-02T02:02:02.000Z'));
    assert.ok(first.includes('https://github.com/acme/cadrs/issues?q='));
    assert.ok(first.includes('(version `8.8.8`)'));

    const payload = JSON.parse(await readFile(result.jsonFile, 'utf8'));
    assert.equal(payload.generatedAt, '2022-02-02T02:02:02.000Z');
    assert.equal(payload.tool.name, 'override-tool');
    assert.equal(payload.run.dir, 'override/run');
    assert.equal(payload.upstream, 'acme/cadrs');
    assert.equal(payload.repo, 'acme/extractor');
    assert.equal(payload.schema, 1);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('renderers and writeTickets do not mutate their inputs', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'onshape-tickets-'));
  try {
    const analysis = await readFixture();
    const analysisSnapshot = clone(analysis);
    const ticket = analysis.tickets[1];
    const ticketSnapshot = clone(ticket);

    ticketMarkdown(ticket, analysis);
    ticketMarkdown(ticket, { generatedAt: '2020-01-01T00:00:00.000Z', tool: { name: 'x' } });
    ticketMarkdown(ticket);
    indexMarkdown(analysis);
    await writeTickets(path.join(tmp, 'out'), analysis);

    assert.deepEqual(ticket, ticketSnapshot);
    assert.deepEqual(analysis, analysisSnapshot);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});

test('malformed inputs are rejected before anything is written', async () => {
  const tmp = await mkdtemp(path.join(os.tmpdir(), 'onshape-tickets-'));
  try {
    const missing = path.join(tmp, 'never-created');
    await assert.rejects(writeTickets(missing, null), /analysis must be an object/);
    await assert.rejects(writeTickets(missing, { tickets: 'nope' }), /analysis\.tickets must be an array/);
    await assert.rejects(writeTickets(missing, { tickets: [null] }), /analysis\.tickets\[0\] must be an object/);
    await assert.rejects(stat(missing), /ENOENT/);

    assert.throws(() => ticketMarkdown(null), /ticket must be an object/);
    assert.throws(() => indexMarkdown(null), /analysis must be an object/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
