#!/usr/bin/env node
/**
 * Chronological Experience & Decision Ledger CLI for Galopprennbahn Bremen.
 *
 * Stores curated architectural decisions, field observations, trade-offs,
 * visual pitfalls, and measured performance deltas in chronological order
 * (`docs/DEV_LEDGER.jsonl`) so agents recall *what happened when and why*
 * without bloated skill folders or order-blind vector RAG.
 *
 * Usage:
 *   node scripts/ledger.mjs --last 6
 *   node scripts/ledger.mjs --domain camera
 *   node scripts/ledger.mjs --search "wall clip"
 *   node scripts/ledger.mjs add --domain world --title "..." --decision "..." --tradeoff "..." --pitfall "..." --files "a.js,b.js"
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LEDGER_PATH = path.resolve(__dirname, '../docs/DEV_LEDGER.jsonl');

function readEntries() {
  if (!fs.existsSync(LEDGER_PATH)) return [];
  return fs
    .readFileSync(LEDGER_PATH, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l, idx) => ({ idx: idx + 1, ...JSON.parse(l) }));
}

function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        out[k] = true;
      } else {
        out[k] = next;
        i++;
      }
    }
  }
  return out;
}

const args = process.argv.slice(2);
const cmd = args[0] && !args[0].startsWith('--') ? args[0] : 'query';
const flags = parseFlags(cmd === 'query' ? args : args.slice(1));

if (cmd === 'add') {
  if (!flags.title || !flags.decision) {
    console.error('Usage: node scripts/ledger.mjs add --domain <world|perf|kinematics|camera|audio|ui> --title "..." --decision "..." [--tradeoff "..."] [--pitfall "..."] [--metrics "..."] [--files "a.js,b.js"]');
    process.exit(1);
  }
  const entry = {
    ts: new Date().toISOString().slice(0, 16) + 'Z',
    domain: String(flags.domain || 'general').toLowerCase(),
    title: String(flags.title),
    decision: String(flags.decision),
    ...(flags.tradeoff ? { tradeoff: String(flags.tradeoff) } : {}),
    ...(flags.pitfall ? { pitfall: String(flags.pitfall) } : {}),
    ...(flags.metrics ? { metrics: String(flags.metrics) } : {}),
    ...(flags.files
      ? {
          files: String(flags.files)
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
        }
      : {}),
  };
  fs.mkdirSync(path.dirname(LEDGER_PATH), { recursive: true });
  fs.appendFileSync(LEDGER_PATH, JSON.stringify(entry) + '\n', 'utf8');
  console.log(`Logged #${readEntries().length} [${entry.domain}] ${entry.title}`);
  process.exit(0);
}

let entries = readEntries();
if (flags.domain) {
  const doms = String(flags.domain)
    .toLowerCase()
    .split(',')
    .map((s) => s.trim());
  entries = entries.filter((e) => doms.includes(String(e.domain || '').toLowerCase()));
}
if (flags.search) {
  const q = String(flags.search).toLowerCase();
  entries = entries.filter((e) => JSON.stringify(e).toLowerCase().includes(q));
}
if (flags.exclude) {
  const ex = String(flags.exclude).toLowerCase();
  entries = entries.filter((e) => !JSON.stringify(e).toLowerCase().includes(ex));
}
const lastN = Number(flags.last || 0);
if (lastN > 0) entries = entries.slice(-lastN);

if (flags.json) {
  console.log(JSON.stringify(entries, null, 2));
  process.exit(0);
}

if (!entries.length) {
  console.log('(no matching ledger entries)');
  process.exit(0);
}

for (const e of entries) {
  console.log(`#${e.idx} [${e.ts}] (${e.domain}) ${e.title}`);
  console.log(`   decision: ${e.decision}`);
  if (e.tradeoff) console.log(`   tradeoff: ${e.tradeoff}`);
  if (e.pitfall) console.log(`   pitfall:  ${e.pitfall}`);
  if (e.metrics) console.log(`   metrics:  ${e.metrics}`);
  if (e.files?.length) console.log(`   files:    ${e.files.join(', ')}`);
}
