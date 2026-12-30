---
name: realism-subagents
description: >-
  Router for Galopprennbahn Bremen's 50 token-efficient realism subagents in
  .agents/subagents/. Use when delegating, defining, or orchestrating realism work
  across lighting, PBR, weather, ecology, architecture, props, biomechanics, NPCs,
  traffic, physics, golf, spatial audio, camera, narrative, or Descartes' Razor QA.
---

# 50 Realism Subagents Router

Dispatch focused, low-token specialists on demand instead of bloating the main context window.

## Steps

1. **Locate the matching specialist(s).**
   Run `node scripts/subagents.mjs --cluster <slug>` or `--search "<topic>"`, or scan [`.agents/subagents/REGISTRY.md`](../../subagents/REGISTRY.md).
2. **Fetch compact definition payload.**
   Run `node scripts/subagents.mjs --show <id-or-name> --json` to retrieve the validated `Name`, `Model`, `EnableWriteTools`, `Description`, and ultra-compact `SystemPrompt` (~90–120 tokens).
3. **Register & invoke with progressive disclosure.**
   - Call `define_subagent` with the payload from step 2 (if not already registered in the session).
   - Call `invoke_subagent` using the recommended `Model` tier (`flash`, `inherit`, or `pro`) and a sharp task brief referencing the target state/coordinates. Each subagent automatically loads [`.agents/subagents/SHARED_PROTOCOL.md`](../../subagents/SHARED_PROTOCOL.md) and its own extensive guideline `.agents/subagents/<nn>-<name>.md` on turn 1.
4. **Prevent parallel write collisions.**
   - Disjoint `owned_files`: run in parallel with `Workspace: "inherit"`.
   - Overlapping `owned_files` (e.g., two `nature.js` specialists): run sequentially or pass `Workspace: "branch"`.
5. **Close with QA specialist #50.**
   For multi-agent realism passes, run `50-descartes-razor-qa` (`write_access: false`) last to verify `npm run build`, `npm run audit:perf`, live Chromium screenshots, and `docs/DEV_LEDGER.jsonl`.

## Clusters

1. `sky-light-atmosphere` (`01`–`05`)
2. `surfaces-materials-patina` (`06`–`10`)
3. `water-botanical-ecology` (`11`–`15`)
4. `architecture-heritage-exhibition` (`16`–`20`)
5. `documentary-props-infrastructure` (`21`–`25`)
6. `character-equine-cycling-biomechanics` (`26`–`30`)
7. `living-ecosystem-npc-traffic` (`31`–`35`)
8. `physics-traction-golf-ballistics` (`36`–`40`)
9. `spatial-audio-acoustics` (`41`–`45`)
10. `camera-ux-documentary-qa` (`46`–`50`)
