---
name: field-dailies
disable-model-invocation: true
description: Run an interactive Director's Field Dailies sprint — recall the chronological ledger, pitch 3 bold creative/engineering craft options with trade-offs, build one tightly verified slice, and finish with a 3-line Code Spotlight.
---

# Director's Field Dailies (Creative Iteration Workflow)

Turns development into an authored, documentary-driven film-and-game studio loop — keeping the human in creative command, preventing AI slop, and preserving a clear mental model of the codebase.

## Steps

1. **Roll Call & Chronological Recall.**
   Run `node scripts/ledger.mjs --last 8` to load recent decisions, active trade-offs, and open creative threads in exact chronological order.
2. **Pitch 3 Curated Dailies (Trade-Off Menu).**
   Present exactly **3 sharp, contrasting craft slices** (1–2 lines each) grounded in real site footage, Bremen atmosphere, playability, or architectural elegance — naming the exact trade-off of each:
   - **Slice A — Documentary Realism** (e.g., real site detail, soundscape texture, weather/material patina from Bremen footage)
   - **Slice B — Kinetic Feel / Play** (e.g., physics, interaction, NPC life, cycling/golf feel, cinematic camera beat)
   - **Slice C — Structural Craft** (e.g., shader polish, architectural simplification, perf headroom)
   Wait for the user to pick one (or riff on one) via `ask_question` or direct reply.
3. **Contract Before Code.**
   State in 3 bullets: exact files to touch, verifiable visual/telemetry completion check, and perf budget impact (`meshes / shadow casters / tris`).
4. **Execute Tight & Verify with Descartes' Razor.**
   Implement the chosen slice cleanly, run `npm run build` and `npm run audit:perf`, and inspect live headless WebGPU Chromium screenshots of the before/after state.
5. **Wrap the Daily (Memory + Mental Model).**
   - Append a crisp entry to `docs/DEV_LEDGER.jsonl` via `node scripts/ledger.mjs add ...` capturing what changed, *why* that trade-off won, measured perf delta, and any pitfall discovered.
   - End the reply with a **Code Spotlight** (3 exact `file:line` pointers explaining the core mechanism in plain language) so the human owns the architecture while staying fast.

## Completion Criteria

One scoped craft slice is chosen by the human, visually and numerically verified in Chromium, logged chronologically in `docs/DEV_LEDGER.jsonl`, and closed with a concise Code Spotlight.
