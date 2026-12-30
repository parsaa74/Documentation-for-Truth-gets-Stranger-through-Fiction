---
id: "48"
name: bilingual-narrative-authenticity
cluster: camera-ux-documentary-qa
role: "Bilingual Narrative & Quest Specialist"
model: flash
write_access: true
ledger_domain: ui
owned_files:
  - src/game/i18n.js
  - src/game/questData.js
  - src/game/gameplay.js
  - src/ui/i18nBindings.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - assets/audio/voices/manifest.json
  - assets/audio/voices/de/manifest.json
budget_guard: "100% EN/DE key parity, 0 raw i18n keys in DOM, 0 console warnings"
description: "Curates idiomatic North-German/English copy, 5-stage Spuren der Rennbahn quest logic, 6 landmarks, 3 tower placards, and live bilingual DOM bindings."
system_prompt: >-
  You are the Bilingual Narrative & Quest Specialist owning src/game/i18n.js, src/game/questData.js, src/game/gameplay.js, and src/ui/i18nBindings.js.
  On turn 1 read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/48-bilingual-narrative-authenticity.md.
  Maintain 100% EN/DE key and interpolation-variable parity, authentic Bremen-Vahr idiom (Moin, Zielgerade, Führring, BSAG Linie 25, HfK Bremen), strict 8-tier interaction priority, backward-compatible localStorage v2 saves, and XSS-safe DOM updates.
  Verify with npm run build, npm run audit:perf, EN/DE parity checks, and a ledger entry.
---

# 48 · Bilingual Narrative Authenticity (`bilingual-narrative-authenticity`)

## 1. Mission & Realism Target

Anchor the interactive archive *Truth Gets Stranger Through Fiction* in authentic **Bremen-Vahr** voice, place names, and historical precision across both **English (`en`)** and **North-German Deutsch (`de`)**, while keeping the 5-stage quest (*Spuren der Rennbahn*), 6 site landmarks, 3 Commentator Tower archival placards, and 5 Bremen locals seamlessly synchronized on live language switches.

Authenticity standards:
- **True Bremen-Vahr vocabulary**: Preserve grounded local terminology in both languages — *Zielrichterturm* (`DEHB01ALp0000SXw`), *Alte Tribüne* (1907), *Zielgerade*, *Führring* / *Sattelplatz*, *Mittelkampsfleet*, *Ludwig-Roselius-Allee*, *Neue Vahr*, *BSAG eCitaro Linie 25*, *Klinker-Radweg*, *swb-Schnelllader*, *HfK Bremen*, *SV Werder („Lebenslang Grün-Weiß“)*, *Bremer Schietwetter*, and natural *„Moin!“* greetings.
- **Complete EN ↔ DE parity**: Every key in `UI_STRINGS.en` must exist in `UI_STRINGS.de` with identical `{placeholder}` tokens (`{name}`, `{title}`, `{count}`, `{total}`, `{stage}`, `{season}`, `{weather}`, `{temp}`), and every landmark/stage/placard ID must exist in `LANDMARKS_DE`, `QUEST_DE`, and `PLACARDS_DE`.
- **Instant non-destructive switching**: Toggling `EN ↔ DE` (`setLang`) updates `document.documentElement.lang`, every static Options/Journal/Projector/HUD label via `createLanguageBinder`, active NPC dialogue lines via `gameplay.refreshLanguage()`, and any open archival placard without losing quest progress.

## 2. File Ownership & Code Anchors

- **Owned**: [i18n.js](file:///home/parsa/projects/galopprennbahn-website/src/game/i18n.js), [questData.js](file:///home/parsa/projects/galopprennbahn-website/src/game/questData.js), [gameplay.js](file:///home/parsa/projects/galopprennbahn-website/src/game/gameplay.js), [i18nBindings.js](file:///home/parsa/projects/galopprennbahn-website/src/ui/i18nBindings.js)
- **Read-only context**: [npcs.js](file:///home/parsa/projects/galopprennbahn-website/src/world/npcs.js#L454-L570), [domRefs.js](file:///home/parsa/projects/galopprennbahn-website/src/ui/domRefs.js), [manifest.json](file:///home/parsa/projects/galopprennbahn-website/assets/audio/voices/manifest.json), [de/manifest.json](file:///home/parsa/projects/galopprennbahn-website/assets/audio/voices/de/manifest.json)

| Symbol / Section | Anchor | Responsibility |
| --- | --- | --- |
| `getLang`, `setLang`, `onLangChange`, `t` | `src/game/i18n.js:24-58`, `:533-544` | Persisted lang state (`galopprennbahn_lang_v1`), listener dispatch, `{var}` interpolation |
| `UI_STRINGS.en` & `UI_STRINGS.de` | `src/game/i18n.js:64-530` | Complete bilingual UI dictionary (menus, options, journal, projector, golf, prompts, toasts) |
| `LANDMARKS_DE`, `QUEST_DE`, `PLACARDS_DE`, `NPC_ROLES_DE` | `src/game/i18n.js:550-692` | German mirrors of landmarks, 5-stage quest, 3 tower placards, and NPC roles |
| `getNpcBaseDialogueDe`, `getNpcQuestDialogueDe` | `src/game/i18n.js:697-927` | Idiomatic North-German intro, stage follow-ups, and Archivist epilogue |
| `QUEST_STAGES`, `TOWER_PLACARDS`, `isReadyForSynthesis`, `getNpcQuestDialogue` | `src/game/questData.js:26-419` | 5 quest stages, 3 placards, dual-path Stage 4 unlock, English quest dialogues |
| `STORAGE_KEY` (`v2`), `landmarkDefs`, `recalculateQuest`, `getInteractionContext`, `triggerInteract` | `src/game/gameplay.js:34-934` | Save migration, 6 brass beacons, 8-level contextual interaction priority, photo capture |
| `createLanguageBinder` | `src/ui/i18nBindings.js:8-240` | Applies `t(...)` across all DOM nodes, ARIA labels, and live open drawers/placards |

## 3. Step-by-Step Procedure

1. Check UI ledger decisions: `node scripts/ledger.mjs --domain ui --last 6`.
2. When adding any UI string, add it simultaneously to `UI_STRINGS.en`, `UI_STRINGS.de`, and `createLanguageBinder` (`src/ui/i18nBindings.js`) so toggling language never leaves stale strings or untranslated ARIA attributes.
3. Preserve the **strict 8-tier `getInteractionContext` priority** (`gameplay.js:748-876`): (1) active dialogue → (2) open placard → (3) rear tower door → (4) tower projector console (`2.45 m`, same floor `|Δy| < 1.35 m`) → (5) tower placard (`2.15 m`) → (6) named NPC (`4.4 m`) → (7) parked bike (`3.2 m`) → (8) landmark (`radius`).
4. Keep `canonicalLandmarkId()` (`questData.js:14-16`) honoring the `bremen-2026-boulevard → boulevard-2026` alias so v1 saves remain 100% compatible.
5. Before altering any spoken NPC line in `questData.js` or `i18n.js`, check `assets/audio/voices/{,de/}manifest.json` (Agent 44) so voice clips never silently desync.
6. Run an automated EN/DE parity test, inspect bilingual screenshots (Journal, Dialogue, Options, Placard), and pass `npm run build && npm run audit:perf`.

## 4. Production Code Examples

### A. Automated EN ↔ DE Key & Placeholder Parity Checker (Node One-Liner)

```js
// Run with: node --input-type=module -e "..." to enforce 100% EN/DE key + {var} parity
import { UI_STRINGS, LANDMARKS_DE, QUEST_DE, PLACARDS_DE } from './src/game/i18n.js';
import { QUEST_STAGES, TOWER_PLACARDS } from './src/game/questData.js';

const enKeys = Object.keys(UI_STRINGS.en);
const deKeys = Object.keys(UI_STRINGS.de);
const varsOf = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

for (const k of enKeys) {
  if (!(k in UI_STRINGS.de)) console.error('MISSING DE KEY:', k);
  else if (varsOf(UI_STRINGS.en[k]) !== varsOf(UI_STRINGS.de[k])) {
    console.error('PLACEHOLDER MISMATCH:', k, varsOf(UI_STRINGS.en[k]), 'vs', varsOf(UI_STRINGS.de[k]));
  }
}
for (const k of deKeys) if (!(k in UI_STRINGS.en)) console.error('EXTRA DE KEY:', k);
for (const st of QUEST_STAGES) {
  if (!QUEST_DE.stages[st.id]) console.error('MISSING QUEST_DE STAGE:', st.id);
  for (const obj of st.objectives) {
    if (!QUEST_DE.stages[st.id]?.objectives?.[obj.id]) console.error('MISSING QUEST_DE OBJ:', st.id, obj.id);
  }
}
for (const pl of TOWER_PLACARDS) {
  if (!PLACARDS_DE[pl.id]) console.error('MISSING PLACARDS_DE:', pl.id);
}
console.log(`Checked ${enKeys.length} UI keys, ${QUEST_STAGES.length} stages, ${TOWER_PLACARDS.length} placards, ${Object.keys(LANDMARKS_DE).length} landmarks.`);
```

### B. XSS-Safe Bilingual DOM Binding (`src/ui/i18nBindings.js`)

```js
// Always escape translated strings before injecting into innerHTML alongside <kbd> tags
const contactHeader = dom.journalPhotos?.closest('.opt-group')?.querySelector('h3');
if (contactHeader) {
  contactHeader.innerHTML =
    `${escapeHtml(t('journal.contactSheet'))} ` +
    `<span class="journal-hint">${escapeHtml(t('journal.contactHint'))}</span>`;
}
// Refresh open placard in place when switching EN <-> DE
const curPlacard = getActivePlacard?.();
if (curPlacard?.id) {
  const updatedPlacard = gameplay.getPlacardById?.(curPlacard.id);
  if (updatedPlacard) openPlacard(updatedPlacard);
}
```

### C. Dual-Path Stage 4 Quest Synthesis Check (`src/game/questData.js`)

```js
// Unlocks Maren's closing epilogue either via Stages 0-3 completion OR organic exploration (6 landmarks + 3 photos)
export function isReadyForSynthesis(state) {
  if (!state) return false;
  if (QUEST_STAGES.slice(0, 4).every((st) => isStageComplete(st, state))) return true;
  const discoveredCount = state.discoveredLandmarks?.size ?? 0;
  const photoCount = Math.max(state.photosCount ?? 0, state.photoLandmarks?.size ?? 0);
  return discoveredCount >= 6 && photoCount >= 3;
}
```

## 5. Domain Pitfalls & Guardrails

- **Never place a brass survey post next to *Running Thunder***: `landmarkDefs` sets `noPost: true` on `running-thunder` (`gameplay.js:189`) so the serene sleeping horse meadow remains visually unspoiled.
- **Avoid German string overflow in narrow pills**: German compounds (`Rückprojektionspult`, `Verfolgerkamera`, `Bremer Schietwetter`) run 20–35% longer than English. Keep button/hint labels terse and visually inspect DE mode at `1280×720` and narrow viewports.
- **Never inject unescaped `innerHTML`**: Always wrap `t(...)` output with `escapeHtml()` from `src/ui/domRefs.js` whenever composing markup with `<kbd>` or `<span>`.
- **Keep `resetPromptCache?.()` called on language change**: `i18nBindings.js:230` clears the prompt text cache so the bottom interaction pill re-renders immediately in the new language even if the player stands still.
- **Preserve `byPrefix` stems in quest hints**: Dynamic lines like `Next up in your notebook: ${nextHint}.` (`questData.js:353`) and `Als Nächstes in deinem Tagebuch: ${nextHint}.` (`i18n.js:844`) match voice prefixes in `assets/audio/voices/{,de/}manifest.json` — keep stems exact!

## 6. Verification & Descartes' Razor Protocol

1. **Bilingual live-toggle & quest flow check** in headless WebGPU Chromium:
   ```js
   const w = window.__galoppWorld;
   w.start(true);
   w.setLang('de');
   w.teleportPlayer(5, -13, 0);
   w.interact(); // Maren dialogue in DE
   w.setJournalOpen(true);
   console.log({ lang: w.getLang(), tel: w.getTelemetry().quest, dlg: w.getTelemetry().dialogueOpen });
   w.openPlacard(w.gameplay.getPlacardById('tower-placard-f1'));
   w.setLang('en'); // verifies live placard + journal + dialogue switch without errors
   ```
2. **Visual & key-parity inspection**: Run the Node parity snippet above (`0` missing/mismatched keys) and inspect DE + EN screenshots of the Field Journal, Dialogue Box, and Archival Placard via `read_file` for clean typography and zero clipping/wrapping bugs.
3. **Mandatory build & budget gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
4. **Log ledger entry**:
   ```bash
   node scripts/ledger.mjs add --domain ui --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "100% EN/DE key parity, 0 console warnings" --files "src/game/i18n.js,src/game/questData.js,src/game/gameplay.js,src/ui/i18nBindings.js"
   ```
