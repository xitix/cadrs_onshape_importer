// Human-readable Markdown for an analysis (and for a standalone comparison).
// Tickets get their own files via tickets.mjs; this report is the evidence view.

import { fileName as ticketFileName } from './tickets.mjs';

function mdCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function code(value) {
  const s = String(value ?? '');
  return '`' + s.replace(/`/g, "'") + '`';
}

function featureOutcomeSummary(counts) {
  if (!counts) return '';
  const f = counts.features || counts;
  return `${f.full ?? 0} full, ${f.partial ?? 0} partial, ${f.skipped ?? 0} skipped${f.suppressed ? `, ${f.suppressed} suppressed` : ''}`;
}

function importedTimeline(md, doc) {
  const imp = doc.imported;
  if (!imp || !imp.elements) return;
  md.push('### Imported feature timeline', '');
  for (const el of imp.elements) {
    const kind = el.kind || 'element';
    md.push(`#### ${el.name} (${kind})`, '');
    if (el.counts) md.push(`- Result: ${featureOutcomeSummary(el.counts)}${el.assembly ? `; instances ${el.assembly.instances?.placed ?? '?'}/${el.assembly.instances?.total ?? '?'}, mates ${el.assembly.mates?.placed ?? '?'}/${el.assembly.mates?.total ?? '?'}` : ''}`);
    if (el.notes?.length) md.push(`- Notes: ${el.notes.map(mdCell).join('; ')}`);
    if (!el.features?.length) {
      if (el.notes?.length) md.push('');
      else md.push('_No features reported for this element._', '');
      continue;
    }
    md.push('', '| # | Feature | Onshape type | cadrs | Notes |', '|---|---|---|---|---|');
    el.features.forEach((f, i) => {
      md.push(`| ${i + 1} | ${mdCell(f.name)} | ${code(f.kind)} | ${mdCell(f.outcome)} | ${mdCell((f.notes || []).join('; '))} |`);
    });
    md.push('');
  }
}

function comparisonSection(md, doc) {
  md.push('### Local comparison (imported vs repaired)', '');
  if (!doc.comparison) {
    md.push('_No repaired .cadrs document was matched to this document; the comparison was skipped._', '');
    return;
  }
  const s = doc.comparison.summary || {};
  const imp = doc.imported?.counts || {};
  md.push(`- Imported features: ${featureOutcomeSummary(imp)}; parts matched ${imp.parts?.matched ?? '?'}/${imp.parts?.total ?? '?'}`);
  md.push(`- Compared with: ${code(doc.repairedCadrs || '(repaired file)')}`);
  if (doc.comparison.document) {
    const d = doc.comparison.document;
    md.push(`- Document ids differ (${code(d.imported.id)} vs ${code(d.repaired.id)}); this is expected for a repaired copy. Meta/timestamps are ignored.`);
    if (d.nameChanged) md.push('- Document name changed between the two copies.');
    if (d.unitsChanged) md.push('- Document units changed between the two copies.');
  }
  md.push(`- Added / removed / changed — features: ${s.features?.added ?? 0} / ${s.features?.removed ?? 0} / ${s.features?.changed ?? 0}; parts: ${s.parts?.added ?? 0} / ${s.parts?.removed ?? 0} / ${s.parts?.changed ?? 0}; instances: ${s.instances?.added ?? 0} / ${s.instances?.removed ?? 0} / ${s.instances?.changed ?? 0}; mates: ${s.mates?.added ?? 0} / ${s.mates?.removed ?? 0} / ${s.mates?.changed ?? 0}`);
  md.push(`- Unchanged features: ${s.features?.unchanged ?? 0}`);
  if (!doc.comparison.changes?.length) {
    md.push('', '_No feature, part, instance or mate differences were found._', '');
    return;
  }
  md.push('', '| Entity | Change | Element | Feature / part / instance | Kind | What differs |', '|---|---|---|---|---|---|');
  for (const c of doc.comparison.changes) {
    md.push(`| ${mdCell(c.entity)} | ${mdCell(c.change)} | ${mdCell(c.element)} | ${mdCell(c.name || c.id || '')} | ${code(c.featureKind || '')} | ${mdCell(c.summary)} |`);
  }
  md.push('');
  md.push('_Feature differences compare the stored RON feature payloads (plane, geometry, constraints, parameters); list insertions are matched by content. The extractor does not rebuild or re-measure the part._', '');
}

export function analysisMarkdown(analysis) {
  const md = [];
  const tool = analysis.tool || {};
  md.push(`# Onshape extractor report — ${analysis.documents.map((d) => d.name).join(', ') || '(no documents)'}`, '');
  md.push(`Generated ${analysis.generatedAt} by ${tool.name || 'cadrs-onshape-extractor'}${tool.version ? ` ${tool.version}` : ''}.`, '');
  md.push(`- Run folder: ${code(analysis.run.dir)}`);
  md.push(`- Import report: ${code(analysis.run.report)}${analysis.run.importerVersion ? ` (importer ${analysis.run.importerVersion})` : ''}`);
  md.push(`- Documents: ${analysis.documents.length}; missing-function tickets: ${analysis.summary?.missingTickets ?? 0}; repair/difference tickets: ${analysis.summary?.repairTickets ?? 0}; compared documents: ${analysis.summary?.comparisons ?? 0}`);
  if (analysis.warnings?.length) {
    md.push('', '**Warnings**', '');
    for (const w of analysis.warnings) md.push(`- ${w}`);
  }
  const totalImport = analysis.summary?.import;
  if (totalImport?.features) {
    md.push('', `Importer totals: ${featureOutcomeSummary(totalImport.features)}; parts matched ${totalImport.parts?.matched ?? '?'}/${totalImport.parts?.total ?? '?'}; defects ${totalImport.defects ?? '?'}.`, '');
  }
  md.push('', '## Documents', '');
  for (const doc of analysis.documents) {
    md.push(`## ${doc.name}`, '');
    md.push(`- Onshape id: ${code(doc.onshapeId || '?')}; cadrs id: ${code(doc.cadrsId || '?')}`);
    md.push(`- Imported .cadrs: ${code(doc.runCadrs || '(not found)')}`);
    md.push(`- Repaired .cadrs: ${doc.repairedCadrs ? code(doc.repairedCadrs) : '(none)'}`);
    md.push('');
    importedTimeline(md, doc);
    comparisonSection(md, doc);
    const related = (analysis.tickets || []).filter((t) => (t.documents || []).some((d) => d.name === doc.name));
    if (related.length) {
      md.push('### Tickets touching this document', '');
      for (const t of related) {
        let file = t.key.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') + '.md';
        try { file = ticketFileName(t.key); } catch { /* fall back to the simple slug */ }
        md.push(`- [${t.title}](tickets/${file}) — ${t.origin}, ${t.severity}`);
      }
      md.push('');
    }
  }
  md.push('## Caveats', '');
  md.push('- The import side is the importer\'s own JSON report; this tool does not re-scrape Onshape or re-import by itself.');
  md.push('- The comparison side is a structural diff of the two `document.ron` files. It proves a feature or parameter changed; it does not prove the repaired copy rebuilds to the intended Onshape geometry.');
  md.push('- A "present-in-repaired" status only means a feature with the same name exists in the repaired element; a "covered-by-a-changed-feature" status means something in that element differs. Neither is a measurement of a rebuild.');
  md.push('- Status and result mismatches (volume, faces, missing parts) are reported by the importer against Onshape; the repaired file was not measured.');
  md.push('- Do not attach private Onshape scrapes or .cadrs files to public issues unless you have the right to share them.');
  md.push('');
  return md.join('\n');
}

function diffSummaryLines(diff) {
  const s = diff.summary;
  return [
    `- Elements: ${s.elements.matched} matched, ${s.elements.added} added, ${s.elements.removed} removed`,
    `- Features: ${s.features.added} added, ${s.features.removed} removed, ${s.features.changed} changed, ${s.features.unchanged} unchanged`,
    `- Parts: ${s.parts.added} added, ${s.parts.removed} removed, ${s.parts.changed} changed`,
    `- Instances: ${s.instances.added} added, ${s.instances.removed} removed, ${s.instances.changed} changed`,
    `- Mates: ${s.mates.added} added, ${s.mates.removed} removed, ${s.mates.changed} changed`,
  ];
}

export function comparisonMarkdown(comparison) {
  const { diff } = comparison;
  const md = [];
  md.push('# cadrs comparison — local repair vs imported document', '');
  md.push(`Generated ${comparison.generatedAt} by ${comparison.tool?.name || 'cadrs-onshape-extractor'}${comparison.tool?.version ? ` ${comparison.tool.version}` : ''}.`, '');
  md.push(`- Imported: ${code(comparison.imported.file)} (name ${JSON.stringify(comparison.imported.name)}, id ${code(comparison.imported.id || '?')})`);
  md.push(`- Repaired: ${code(comparison.repaired.file)} (name ${JSON.stringify(comparison.repaired.name)}, id ${code(comparison.repaired.id || '?')})`);
  if (diff.document?.nameChanged) md.push('- Document names differ.');
  if (diff.document?.unitsChanged) md.push('- Document units differ.');
  md.push('', ...diffSummaryLines(diff), '');
  if (!diff.changes.length) {
    md.push('_No feature, part, instance or mate differences were found._', '');
  } else {
    md.push('| Entity | Change | Element | Feature / part / instance | Kind | What differs |', '|---|---|---|---|---|---|');
    for (const c of diff.changes) md.push(`| ${mdCell(c.entity)} | ${mdCell(c.change)} | ${mdCell(c.element)} | ${mdCell(c.name || c.id || '')} | ${code(c.featureKind || '')} | ${mdCell(c.summary)} |`);
    md.push('', '### Field changes', '');
    for (const c of diff.changes) {
      if (!c.changes?.length) continue;
      md.push(`#### ${c.entity} ${c.change}: ${c.element} / ${c.name || c.id}`, '');
      for (const ch of c.changes.slice(0, 30)) {
        const text = ch.kind === 'length' ? `${ch.path}: ${ch.before} → ${ch.after}` : ch.kind === 'added' ? `${ch.path}: + ${ch.after || '(item)'}` : ch.kind === 'removed' ? `${ch.path}: − ${ch.before || '(item)'}` : `${ch.path || '(value)'}: ${ch.before} → ${ch.after}`;
        md.push(`- ${text}`);
      }
      if (c.changes.length > 30) md.push(`- …and ${c.changes.length - 30} more`);
      md.push('');
    }
  }
  md.push('## Notes', '');
  md.push('- This compares stored feature trees; it does not rebuild either document or measure geometry.');
  md.push('- Features are matched by id, then by kind/name for unmatched ones; ids are shown in the JSON output.');
  md.push('');
  return md.join('\n');
}
