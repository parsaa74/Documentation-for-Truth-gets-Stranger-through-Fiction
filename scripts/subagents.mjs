#!/usr/bin/env node
/**
 * Token-Efficient Realism Subagent Registry, Validator & CLI
 * for Galopprennbahn Bremen.
 *
 * Parses `.agents/subagents/[0-9][0-9]-*.md`, enforces token budgets and real
 * codebase path integrity, builds `registry.json` + `REGISTRY.md`, and emits
 * compact payloads for `define_subagent` / `invoke_subagent`.
 *
 * Usage:
 *   node scripts/subagents.mjs --list
 *   node scripts/subagents.mjs --cluster sky-light-atmosphere
 *   node scripts/subagents.mjs --model flash
 *   node scripts/subagents.mjs --search "puddle"
 *   node scripts/subagents.mjs --show 07
 *   node scripts/subagents.mjs --build
 *   node scripts/subagents.mjs --validate
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const SUBAGENTS_DIR = path.join(REPO_ROOT, '.agents/subagents');
const REGISTRY_JSON = path.join(SUBAGENTS_DIR, 'registry.json');
const REGISTRY_MD = path.join(SUBAGENTS_DIR, 'REGISTRY.md');

const REQUIRED_KEYS = [
  'id',
  'name',
  'cluster',
  'role',
  'model',
  'write_access',
  'ledger_domain',
  'owned_files',
  'read_first',
  'budget_guard',
  'description',
  'system_prompt',
];

const VALID_MODELS = new Set(['flash', 'inherit', 'pro']);
const MAX_SYSTEM_PROMPT_WORDS = 105;
const MAX_DESCRIPTION_WORDS = 32;
const MIN_GUIDELINE_LINES = 100;
const MIN_CODE_BLOCKS = 2;

const CLUSTER_TITLES = {
  'sky-light-atmosphere': '1. Sky, Light & Atmospheric Realism',
  'surfaces-materials-patina': '2. Surfaces, Materials & Micro-Patina Realism',
  'water-botanical-ecology': '3. Water, Botanical & Ecological Realism',
  'architecture-heritage-exhibition': '4. Architecture, Heritage & Exhibition Realism',
  'documentary-props-infrastructure': '5. Documentary Site Props & 2026 Bremen Infrastructure',
  'character-equine-cycling-biomechanics': '6. Character, Equine & Cycling Biomechanics',
  'living-ecosystem-npc-traffic': '7. Living Ecosystem, NPC AI & Bremen Traffic',
  'physics-traction-golf-ballistics': '8. Physics, Surface Traction & Golf Ballistics',
  'spatial-audio-acoustics': '9. Spatial HRTF Soundscape & Bremen Acoustics',
  'camera-ux-documentary-qa': '10. Cinema Camera, Tactile UX & Documentary QA',
};

function unquote(val) {
  const s = val.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\n/g, '\n');
  }
  return s;
}

function parseFrontmatter(raw) {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) return { meta: null, body: raw };
  const fmLines = match[1].split(/\r?\n/);
  const body = match[2];
  const meta = {};

  let i = 0;
  while (i < fmLines.length) {
    const line = fmLines[i];
    if (!line.trim() || line.trim().startsWith('#')) {
      i++;
      continue;
    }
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (!kv) {
      i++;
      continue;
    }
    const key = kv[1];
    const rest = kv[2].trim();

    if (rest === '>-' || rest === '>' || rest === '|' || rest === '|-') {
      const folded = rest.startsWith('>');
      const block = [];
      i++;
      while (i < fmLines.length && (/^\s+/.test(fmLines[i]) || fmLines[i].trim() === '')) {
        block.push(fmLines[i].replace(/^\s+/, ''));
        i++;
      }
      meta[key] = folded
        ? block
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim()
        : block.join('\n').trim();
      continue;
    }

    if (rest === '') {
      const list = [];
      i++;
      while (i < fmLines.length && /^\s*-\s+/.test(fmLines[i])) {
        list.push(unquote(fmLines[i].replace(/^\s*-\s+/, '')));
        i++;
      }
      meta[key] = list;
      continue;
    }

    if (rest.startsWith('[') && rest.endsWith(']')) {
      const inner = rest.slice(1, -1).trim();
      meta[key] = inner ? inner.split(',').map((item) => unquote(item)) : [];
      i++;
      continue;
    }

    if (rest === 'true') meta[key] = true;
    else if (rest === 'false') meta[key] = false;
    else meta[key] = unquote(rest);
    i++;
  }

  return { meta, body };
}

function countWords(text) {
  return String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
}

function approxTokens(text) {
  return Math.ceil(countWords(text) * 1.32);
}

function loadSubagents() {
  if (!fs.existsSync(SUBAGENTS_DIR)) return [];
  const files = fs
    .readdirSync(SUBAGENTS_DIR)
    .filter((f) => /^\d{2}-[a-z0-9-]+\.md$/.test(f))
    .sort();

  return files.map((file) => {
    const absPath = path.join(SUBAGENTS_DIR, file);
    const relPath = `.agents/subagents/${file}`;
    const raw = fs.readFileSync(absPath, 'utf8');
    const { meta, body } = parseFrontmatter(raw);
    const lines = raw.split(/\r?\n/).length;
    const codeBlocks = (body.match(/^```/gm) || []).length / 2;
    const headings = (body.match(/^##\s+.+$/gm) || []).map((h) => h.replace(/^##\s+/, '').trim());
    return {
      file,
      relPath,
      absPath,
      meta: meta || {},
      body,
      stats: {
        lines,
        codeBlocks: Math.floor(codeBlocks),
        headings,
        systemPromptWords: countWords(meta?.system_prompt),
        systemPromptTokens: approxTokens(meta?.system_prompt),
        descriptionWords: countWords(meta?.description),
        descriptionTokens: approxTokens(meta?.description),
        guidelineTokens: approxTokens(body),
      },
    };
  });
}

function parseFlags(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) out[k] = true;
      else {
        out[k] = next;
        i++;
      }
    }
  }
  return out;
}

function validateAgents(agents) {
  const failures = [];
  const warnings = [];
  const seenIds = new Set();
  const seenNames = new Set();

  if (agents.length !== 50) {
    failures.push(`Expected 50 numbered subagent files, found ${agents.length}`);
  }

  for (const a of agents) {
    const m = a.meta;
    const tag = a.file;

    for (const k of REQUIRED_KEYS) {
      if (m[k] === undefined || m[k] === null || m[k] === '') {
        failures.push(`${tag}: missing frontmatter key "${k}"`);
      }
    }

    if (m.id) {
      if (seenIds.has(m.id)) failures.push(`${tag}: duplicate id "${m.id}"`);
      seenIds.add(m.id);
    }
    if (m.name) {
      if (seenNames.has(m.name)) failures.push(`${tag}: duplicate name "${m.name}"`);
      seenNames.add(m.name);
      if (!/^[a-z0-9-]+$/.test(m.name)) failures.push(`${tag}: invalid name slug "${m.name}"`);
    }
    if (m.model && !VALID_MODELS.has(m.model)) {
      failures.push(`${tag}: invalid model "${m.model}" (expected flash|inherit|pro)`);
    }
    if (typeof m.write_access !== 'boolean') {
      failures.push(`${tag}: write_access must be boolean`);
    }

    if (a.stats.systemPromptWords > MAX_SYSTEM_PROMPT_WORDS) {
      failures.push(
        `${tag}: system_prompt too verbose (${a.stats.systemPromptWords} words > ${MAX_SYSTEM_PROMPT_WORDS})`
      );
    }
    if (a.stats.descriptionWords > MAX_DESCRIPTION_WORDS) {
      failures.push(
        `${tag}: description too verbose (${a.stats.descriptionWords} words > ${MAX_DESCRIPTION_WORDS})`
      );
    }
    if (!String(m.system_prompt || '').includes('SHARED_PROTOCOL.md')) {
      failures.push(`${tag}: system_prompt must cite SHARED_PROTOCOL.md`);
    }

    for (const field of ['owned_files', 'read_first']) {
      const list = Array.isArray(m[field]) ? m[field] : [];
      if (!list.length) {
        failures.push(`${tag}: ${field} must be a non-empty list`);
      }
      for (const rel of list) {
        const clean = rel.replace(/\/$/, '');
        const full = path.join(REPO_ROOT, clean);
        if (!fs.existsSync(full)) {
          failures.push(`${tag}: ${field} path does not exist on disk -> "${rel}"`);
        }
      }
    }

    if (a.stats.lines < MIN_GUIDELINE_LINES) {
      failures.push(`${tag}: guideline too thin (${a.stats.lines} lines < ${MIN_GUIDELINE_LINES})`);
    }
    if (a.stats.codeBlocks < MIN_CODE_BLOCKS) {
      failures.push(`${tag}: too few code examples (${a.stats.codeBlocks} < ${MIN_CODE_BLOCKS})`);
    }
    if (a.stats.headings.length < 6) {
      warnings.push(`${tag}: expected 6 H2 sections, found ${a.stats.headings.length}`);
    }
  }

  return { failures, warnings };
}

function buildRegistryArtifacts(agents) {
  const manifest = {
    version: 1,
    project: 'galopprennbahn-website',
    sharedProtocol: '.agents/subagents/SHARED_PROTOCOL.md',
    count: agents.length,
    modelTiers: {
      flash: agents.filter((a) => a.meta.model === 'flash').length,
      inherit: agents.filter((a) => a.meta.model === 'inherit').length,
      pro: agents.filter((a) => a.meta.model === 'pro').length,
    },
    tokenSummary: {
      avgSystemPromptTokens: Math.round(
        agents.reduce((s, a) => s + a.stats.systemPromptTokens, 0) / Math.max(1, agents.length)
      ),
      maxSystemPromptTokens: Math.max(0, ...agents.map((a) => a.stats.systemPromptTokens)),
      avgGuidelineTokens: Math.round(
        agents.reduce((s, a) => s + a.stats.guidelineTokens, 0) / Math.max(1, agents.length)
      ),
      totalCodeExamples: agents.reduce((s, a) => s + a.stats.codeBlocks, 0),
    },
    subagents: agents.map((a) => ({
      id: a.meta.id,
      name: a.meta.name,
      cluster: a.meta.cluster,
      role: a.meta.role,
      model: a.meta.model,
      writeAccess: Boolean(a.meta.write_access),
      ledgerDomain: a.meta.ledger_domain,
      ownedFiles: a.meta.owned_files,
      readFirst: a.meta.read_first,
      budgetGuard: a.meta.budget_guard,
      description: a.meta.description,
      systemPrompt: a.meta.system_prompt,
      guidelinePath: a.relPath,
      stats: {
        lines: a.stats.lines,
        codeBlocks: a.stats.codeBlocks,
        systemPromptTokens: a.stats.systemPromptTokens,
        guidelineTokens: a.stats.guidelineTokens,
      },
    })),
  };

  fs.writeFileSync(REGISTRY_JSON, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  const clusters = new Map();
  for (const a of agents) {
    const c = a.meta.cluster || 'uncategorized';
    if (!clusters.has(c)) clusters.set(c, []);
    clusters.get(c).push(a);
  }

  const md = [];
  md.push('# Galopprennbahn Bremen — 50 Realism Subagents Registry');
  md.push('');
  md.push(
    'Token-efficient progressive-disclosure roster of **50 specialized realism subagents** organized across 10 non-overlapping domains. Every subagent inherits [`SHARED_PROTOCOL.md`](SHARED_PROTOCOL.md) once on spawn and keeps its `system_prompt` under ~120 tokens while disclosing deep domain procedures and verified Three.js `0.187.0` (`three/webgpu` + `three/tsl`) code examples on demand.'
  );
  md.push('');
  md.push('## Token-Efficiency & Model Tier Summary');
  md.push('');
  md.push(`- **Total subagents**: ${manifest.count}`);
  md.push(
    `- **Model tiers**: \`flash\` (${manifest.modelTiers.flash}) · \`inherit\` (${manifest.modelTiers.inherit}) · \`pro\` (${manifest.modelTiers.pro})`
  );
  md.push(
    `- **Mean / Max \`system_prompt\`**: ~${manifest.tokenSummary.avgSystemPromptTokens} / ~${manifest.tokenSummary.maxSystemPromptTokens} tokens`
  );
  md.push(`- **Total production code examples**: ${manifest.tokenSummary.totalCodeExamples}`);
  md.push(
    `- **CLI**: \`npm run subagents -- --list\`, \`--cluster <slug>\`, \`--show <id>\`, \`--validate\`, \`--build\``
  );
  md.push('');
  md.push('## Parallel Dispatch Safety');
  md.push('');
  md.push(
    'Subagents with disjoint `owned_files` can run in parallel safely inside the shared workspace. When launching two subagents that touch the same file (for example, two specialists in `src/world/nature.js`), assign isolated `workspace: "branch"` or sequence them via `run_workflow`.'
  );
  md.push('');

  for (const [clusterKey, list] of clusters.entries()) {
    const heading = CLUSTER_TITLES[clusterKey] || clusterKey;
    md.push(`## ${heading} (\`${clusterKey}\`)`);
    md.push('');
    md.push('| ID | Name | Model | Owned Files | Focus | Guideline |');
    md.push('| --- | --- | --- | --- | --- | --- |');
    for (const a of list) {
      const m = a.meta;
      const owned = (m.owned_files || []).map((f) => `\`${f}\``).join(', ');
      md.push(
        `| ${m.id} | \`${m.name}\` | \`${m.model}\` | ${owned} | ${m.description} | [${a.file}](${a.file}) |`
      );
    }
    md.push('');
  }

  fs.writeFileSync(REGISTRY_MD, md.join('\n'), 'utf8');
  return manifest;
}

// --- CLI Entrypoint ---
const flags = parseFlags(process.argv.slice(2));
const agents = loadSubagents();

if (flags.validate) {
  const { failures, warnings } = validateAgents(agents);
  const avgSys = Math.round(
    agents.reduce((s, a) => s + a.stats.systemPromptTokens, 0) / Math.max(1, agents.length)
  );
  const maxSys = Math.max(0, ...agents.map((a) => a.stats.systemPromptTokens));
  const totalBlocks = agents.reduce((s, a) => s + a.stats.codeBlocks, 0);
  const tiers = {
    flash: agents.filter((a) => a.meta.model === 'flash').length,
    inherit: agents.filter((a) => a.meta.model === 'inherit').length,
    pro: agents.filter((a) => a.meta.model === 'pro').length,
  };
  console.log('=== Realism Subagent Roster Audit ===');
  console.log(
    `Loaded: ${agents.length}/50 | Tiers: flash=${tiers.flash} inherit=${tiers.inherit} pro=${tiers.pro}`
  );
  console.log(
    `System Prompt Tokens: avg=~${avgSys} max=~${maxSys} (limit <=${Math.ceil(MAX_SYSTEM_PROMPT_WORDS * 1.32)}) | Code Blocks: ${totalBlocks}`
  );
  if (warnings.length) {
    console.log(`\nWarnings (${warnings.length}):`);
    for (const w of warnings) console.log(`  [WARN] ${w}`);
  }
  if (failures.length) {
    console.error(`\nFailures (${failures.length}):`);
    for (const f of failures) console.error(`  [FAIL] ${f}`);
    process.exit(1);
  }
  console.log('\n[PASS] All 50 realism subagents passed schema, path, code-example, and token-efficiency gates.');
  process.exit(0);
}

if (flags.build) {
  const { failures } = validateAgents(agents);
  if (failures.length) {
    console.error('Refusing to build registry while validation has failures:');
    for (const f of failures) console.error(`  [FAIL] ${f}`);
    process.exit(1);
  }
  const manifest = buildRegistryArtifacts(agents);
  console.log(
    `Built .agents/subagents/registry.json and REGISTRY.md (${manifest.count} subagents, avg ~${manifest.tokenSummary.avgSystemPromptTokens} system-prompt tokens, ${manifest.tokenSummary.totalCodeExamples} code examples).`
  );
  process.exit(0);
}

if (flags.show) {
  const q = String(flags.show).toLowerCase();
  const hit = agents.find(
    (a) =>
      String(a.meta.id).toLowerCase() === q ||
      String(a.meta.name).toLowerCase() === q ||
      a.file.toLowerCase().startsWith(q)
  );
  if (!hit) {
    console.error(`Subagent "${flags.show}" not found.`);
    process.exit(1);
  }
  const payload = {
    Name: hit.meta.name,
    Role: hit.meta.role,
    Model: hit.meta.model,
    EnableWriteTools: Boolean(hit.meta.write_access),
    Description: hit.meta.description,
    SystemPrompt: hit.meta.system_prompt,
    GuidelinePath: hit.relPath,
    OwnedFiles: hit.meta.owned_files,
    ReadFirst: hit.meta.read_first,
    TokenStats: hit.stats,
  };
  if (flags.json) {
    console.log(JSON.stringify(payload, null, 2));
  } else {
    console.log(`#${hit.meta.id} ${hit.meta.name} [${hit.meta.model}] — ${hit.meta.role}`);
    console.log(`Guideline:  ${hit.relPath} (${hit.stats.lines} lines, ${hit.stats.codeBlocks} code blocks)`);
    console.log(`Owned:      ${(hit.meta.owned_files || []).join(', ')}`);
    console.log(`Read First: ${(hit.meta.read_first || []).join(', ')}`);
    console.log(`Budget:     ${hit.meta.budget_guard}`);
    console.log(`SysPrompt (~${hit.stats.systemPromptTokens} tok): ${hit.meta.system_prompt}`);
  }
  process.exit(0);
}

let filtered = agents;
if (flags.cluster) {
  const c = String(flags.cluster).toLowerCase();
  filtered = filtered.filter((a) => String(a.meta.cluster || '').toLowerCase().includes(c));
}
if (flags.model) {
  const m = String(flags.model).toLowerCase();
  filtered = filtered.filter((a) => String(a.meta.model || '').toLowerCase() === m);
}
if (flags.search) {
  const q = String(flags.search).toLowerCase();
  filtered = filtered.filter((a) =>
    `${a.file} ${JSON.stringify(a.meta)} ${a.body}`.toLowerCase().includes(q)
  );
}

if (flags.json) {
  console.log(
    JSON.stringify(
      filtered.map((a) => ({
        id: a.meta.id,
        name: a.meta.name,
        cluster: a.meta.cluster,
        model: a.meta.model,
        ownedFiles: a.meta.owned_files,
        description: a.meta.description,
        guidelinePath: a.relPath,
        systemPromptTokens: a.stats.systemPromptTokens,
      })),
      null,
      2
    )
  );
  process.exit(0);
}

for (const a of filtered) {
  const m = a.meta;
  console.log(
    `${String(m.id).padStart(2, '0')} | ${String(m.name).padEnd(32)} | ${String(m.model).padEnd(7)} | ~${String(a.stats.systemPromptTokens).padStart(3)}tok | ${m.cluster}`
  );
}
console.log(`\nTotal: ${filtered.length} subagent(s)`);
