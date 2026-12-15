#!/usr/bin/env node
// Onshape extractor — import Onshape projects, find missing features, compare
// with locally repaired cadrs documents, and draft tickets.
//
//   onshape-extractor analyze <run-dir> [--repaired <file-or-dir>] [--out <dir>] [--json]
//   onshape-extractor compare <repaired.cadrs> <imported.cadrs> [--out <dir>] [--json]
//   onshape-extractor import <raw-dir> [names...] [--run <dir>] [--binary <cadrs-onshape>] ...

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { analyzeRun, compareFiles, TOOL } from '../src/analyze.mjs';
import { analysisMarkdown, comparisonMarkdown } from '../src/report.mjs';
import { writeTickets } from '../src/tickets.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');

function usage() {
  return `onshape-extractor ${TOOL.version} — Onshape -> cadrs import analysis and ticket drafts

Usage:
  onshape-extractor analyze <run-dir> [options]
      Read <run-dir>/import-report.json (written by cadrs-onshape import --json),
      find the imported .cadrs packages under <run-dir>/cadrs/, optionally match a
      locally repaired copy, and write analysis.json, analysis.md and tickets/.
      Options:
        --repaired <file|dir>  repaired .cadrs package, or a folder of them
        --out <dir>            output folder (default: reports/<run-folder-name>)
        --no-tickets           do not write ticket drafts
        --json                 print the analysis JSON to stdout

  onshape-extractor compare <repaired.cadrs> <imported.cadrs> [options]
      Standalone feature/part/instance diff of two .cadrs packages.
      Options:
        --out <dir>            write comparison.json and comparison.md there
        --json                 print the comparison JSON to stdout

  onshape-extractor import <raw-dir> [document ids...] [options]
      Import scraped Onshape JSON with a cadrs-onshape binary, export the .cadrs
      packages, then analyze them (like analyze). Scraping itself is done by the
      cadrs Onshape Importer app (its browser pane has your Onshape login).
      Options:
        --run <dir>            run folder to create (default: runs/<timestamp>)
        --binary <path>        cadrs-onshape binary (default: $CADRS_ONSHAPE_BIN, a
                               local .extract/.../cadrs-onshape, or cadrs-onshape on PATH)
        --appimage <path>      extract a cadrs_onshape_importer AppImage into the cache
                               and use its embedded cadrs-onshape binary
        --data-dir <dir>       cadrs document store (default: <run-dir>/store)
        --repaired <file|dir>  repaired .cadrs package(s) to compare with
        --out <dir>            analysis output folder (default: reports/<run-folder-name>)
        --json                 print the analysis JSON to stdout

Common:
  -h, --help                 show this help
  --version                  print the version
`;
}

function fail(message, code = 2) {
  console.error(`onshape-extractor: ${message}`);
  process.exit(code);
}

function parseArgs(argv) {
  const args = [...argv];
  const out = { _: [], flags: {} };
  const boolean = new Set(['json', 'no-tickets', 'help', 'version', 'quiet']);
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-h') { out.flags.help = true; continue; }
    if (a === '--help') { out.flags.help = true; continue; }
    if (a === '--version') { out.flags.version = true; continue; }
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      if (eq > 0) { out.flags[a.slice(2, eq)] = a.slice(eq + 1); continue; }
      const key = a.slice(2);
      if (boolean.has(key)) { out.flags[key] = true; continue; }
      if (i + 1 >= args.length) fail(`option ${a} needs a value`);
      out.flags[key] = args[++i];
      continue;
    }
    out._.push(a);
  }
  return out;
}

function runPath(p) { return path.resolve(process.cwd(), p); }

async function cmdAnalyze(args) {
  const { _, flags } = args;
  const runDir = _[0];
  if (!runDir) fail('analyze needs a run folder: onshape-extractor analyze <run-dir>');
  const outDir = flags.out ? runPath(flags.out) : path.resolve(process.cwd(), 'reports', path.basename(path.resolve(runDir)));
  const analysis = analyzeRun({ runDir, repaired: flags.repaired || null });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'analysis.json'), JSON.stringify(analysis, null, 2) + '\n');
  fs.writeFileSync(path.join(outDir, 'analysis.md'), analysisMarkdown(analysis));
  let ticketResult = null;
  if (!flags['no-tickets']) {
    ticketResult = await writeTickets(path.join(outDir, 'tickets'), analysis);
  }
  if (flags.json) {
    process.stdout.write(JSON.stringify(analysis, null, 2) + '\n');
  } else {
    const s = analysis.summary;
    console.log(`Analyzed ${s.documents} document(s) from ${analysis.run.dir}`);
    console.log(`Missing-function tickets: ${s.missingTickets}; repair/difference tickets: ${s.repairTickets}; compared documents: ${s.comparisons}`);
    for (const w of analysis.warnings) console.log(`warning: ${w}`);
    console.log(`Report: ${path.join(outDir, 'analysis.md')}`);
    console.log(`JSON:   ${path.join(outDir, 'analysis.json')}`);
    if (ticketResult) console.log(`Tickets: ${ticketResult.indexFile} (${ticketResult.files.length} drafts)`);
  }
  return 0;
}

function cmdCompare(args) {
  const { _, flags } = args;
  const [repairedFile, importedFile] = _;
  if (!repairedFile || !importedFile) fail('compare needs two files: onshape-extractor compare <repaired.cadrs> <imported.cadrs>');
  if (!fs.existsSync(repairedFile)) fail(`no such file: ${repairedFile}`);
  if (!fs.existsSync(importedFile)) fail(`no such file: ${importedFile}`);
  let comparison;
  try {
    comparison = compareFiles(importedFile, repairedFile);
  } catch (e) {
    fail(e.message, 1);
  }
  const md = comparisonMarkdown(comparison);
  if (flags.out) {
    const outDir = runPath(flags.out);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'comparison.json'), JSON.stringify(comparison, null, 2) + '\n');
    fs.writeFileSync(path.join(outDir, 'comparison.md'), md);
    if (!flags.json) {
      console.log(`Wrote ${path.join(outDir, 'comparison.md')} and comparison.json`);
      const s = comparison.diff.summary;
      console.log(`features +${s.features.added} -${s.features.removed} ~${s.features.changed}; parts +${s.parts.added} -${s.parts.removed} ~${s.parts.changed}; instances +${s.instances.added} -${s.instances.removed} ~${s.instances.changed}`);
    }
  }
  if (flags.json) process.stdout.write(JSON.stringify(comparison, null, 2) + '\n');
  else if (!flags.out) process.stdout.write(md);
  return 0;
}

// Find a cadrs-onshape binary. Does not download anything: point at the
// importer AppImage with --appimage, at a binary with --binary, or put
// cadrs-onshape on PATH.
function findBinary(flags) {
  if (flags.binary) {
    const p = path.resolve(flags.binary);
    if (!fs.existsSync(p)) throw new Error(`--binary not found: ${p}`);
    return p;
  }
  if (process.env.CADRS_ONSHAPE_BIN) {
    const p = path.resolve(process.env.CADRS_ONSHAPE_BIN);
    if (!fs.existsSync(p)) throw new Error(`CADRS_ONSHAPE_BIN not found: ${p}`);
    return p;
  }
  if (flags.appimage) return binaryFromAppImage(path.resolve(flags.appimage));
  const local = path.join(REPO, '.extract', 'squashfs-root', 'resources', 'bin', 'cadrs-onshape');
  if (fs.existsSync(local)) return local;
  const found = spawnSync('sh', ['-c', 'command -v cadrs-onshape'], { encoding: 'utf8' });
  if (found.status === 0 && found.stdout.trim()) return found.stdout.trim();
  throw new Error('no cadrs-onshape binary found; pass --binary <path>, --appimage <AppImage> or set CADRS_ONSHAPE_BIN');
}

function binaryFromAppImage(appimage) {
  if (!fs.existsSync(appimage)) throw new Error(`AppImage not found: ${appimage}`);
  const cacheRoot = process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache');
  const dir = path.join(cacheRoot, 'cadrs-onshape-extractor', path.basename(appimage));
  const binary = path.join(dir, 'squashfs-root', 'resources', 'bin', 'cadrs-onshape');
  if (fs.existsSync(binary)) return binary;
  fs.mkdirSync(dir, { recursive: true });
  const res = spawnSync(appimage, ['--appimage-extract'], { cwd: dir, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`cannot extract ${appimage}: ${(res.stderr || '').slice(0, 400)}`);
  if (!fs.existsSync(binary)) throw new Error(`extracted ${appimage} but did not find resources/bin/cadrs-onshape`);
  return binary;
}

function spawnOrFail(binary, argv, opts = {}) {
  const res = spawnSync(binary, argv, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  if (res.error) throw new Error(`cannot run ${binary}: ${res.error.message}`);
  return res;
}

async function cmdImport(args) {
  const { _, flags } = args;
  const rawDir = _[0];
  if (!rawDir) fail('import needs the scraped raw folder: onshape-extractor import <raw-dir> [ids...]');
  if (!fs.existsSync(rawDir)) fail(`no such raw folder: ${rawDir}`);
  let binary;
  try { binary = findBinary(flags); } catch (e) { fail(e.message); }
  const names = _.slice(1);
  const runDir = flags.run ? runPath(flags.run) : path.resolve(process.cwd(), 'runs', new Date().toISOString().replace(/[:.]/g, '-').replace('T', '-').slice(0, 19));
  const dataDir = flags['data-dir'] ? runPath(flags['data-dir']) : path.join(runDir, 'store');
  fs.mkdirSync(runDir, { recursive: true });
  const reportFile = path.join(runDir, 'import-report.json');
  const cadrsDir = path.join(runDir, 'cadrs');
  fs.mkdirSync(cadrsDir, { recursive: true });

  const importArgs = ['import', ...names, '--raw', path.resolve(rawDir), '--data-dir', dataDir, '--json', reportFile];
  if (flags.timeout) importArgs.push('--timeout', String(flags.timeout));
  console.log(`Importing with ${binary} ...`);
  const imp = spawnOrFail(binary, importArgs, { stdio: ['ignore', 'pipe', 'pipe'] });
  fs.writeFileSync(path.join(runDir, 'import.txt'), (imp.stdout || '') + (imp.stderr || ''));
  if (imp.status !== 0) {
    process.stderr.write((imp.stderr || imp.stdout || '').slice(-4000));
    fail(`cadrs-onshape import failed (exit ${imp.status}); see ${path.join(runDir, 'import.txt')}`, 1);
  }
  const exp = spawnOrFail(binary, ['export', '--all', '--raw', path.resolve(rawDir), '--data-dir', dataDir, '--out', cadrsDir], { stdio: ['ignore', 'pipe', 'pipe'] });
  fs.writeFileSync(path.join(runDir, 'export.txt'), (exp.stdout || '') + (exp.stderr || ''));
  if (exp.status !== 0) {
    process.stderr.write((exp.stderr || exp.stdout || '').slice(-4000));
    fail(`cadrs-onshape export failed (exit ${exp.status}); see ${path.join(runDir, 'export.txt')}`, 1);
  }
  const outDir = flags.out ? runPath(flags.out) : path.resolve(process.cwd(), 'reports', path.basename(runDir));
  const analysis = analyzeRun({ runDir, repaired: flags.repaired || null });
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'analysis.json'), JSON.stringify(analysis, null, 2) + '\n');
  fs.writeFileSync(path.join(outDir, 'analysis.md'), analysisMarkdown(analysis));
  let ticketResult = null;
  if (!flags['no-tickets']) ticketResult = await writeTickets(path.join(outDir, 'tickets'), analysis);
  if (flags.json) {
    process.stdout.write(JSON.stringify(analysis, null, 2) + '\n');
  } else {
    console.log(`Imported into ${runDir}`);
    console.log(`Report: ${path.join(outDir, 'analysis.md')}`);
    console.log(`Tickets: ${ticketResult ? ticketResult.indexFile : '(skipped)'}`);
  }
  return 0;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.flags.version) { console.log(TOOL.version); return 0; }
  if (args.flags.help || args._.length === 0) { process.stdout.write(usage()); return 0; }
  const [command, ...rest] = args._;
  const sub = { _: rest, flags: args.flags };
  switch (command) {
    case 'analyze': return cmdAnalyze(sub);
    case 'compare': return cmdCompare(sub);
    case 'import': return cmdImport(sub);
    default: fail(`unknown command: ${command}\n\n${usage()}`);
  }
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code; }).catch((e) => {
  console.error(`onshape-extractor: ${e.stack || e.message || e}`);
  process.exitCode = 1;
});
