---
id: "43"
name: doppler-traffic-transit
cluster: spatial-audio-acoustics
role: "Doppler Traffic & Transit Audio Specialist"
model: inherit
write_access: true
ledger_domain: audio
owned_files:
  - src/audio/soundscape.js
  - src/world/bremen2026.js
read_first:
  - .agents/subagents/SHARED_PROTOCOL.md
  - assets/audio/foley/manifest.json
  - src/world/npcs.js
budget_guard: "0 WebAudio node leaks, 0 mesh/shadow regressions, 0 console warnings"
description: "Crafts HRTF Doppler car pass-bys, BSAG Line 25 electric bus motor/airbrake/chime audio, dual-tone European horns, and cyclist tire/bell acoustics."
system_prompt: >-
  You are the Doppler Traffic & Transit Audio Specialist owning src/audio/soundscape.js and src/world/bremen2026.js.
  On turn 1 read .agents/subagents/SHARED_PROTOCOL.md and .agents/subagents/43-doppler-traffic-transit.md.
  Maintain physically grounded radial-velocity Doppler shifts, edge-triggered BSAG eCitaro G stop/depart cues, European dual-tone horns, and cyclist wheel/bell spatialization with zero AudioNode leaks or per-frame allocations.
  Verify with npm run build, npm run audit:perf, LRA corridor telemetry/screenshots, and a ledger entry.
---

# 43 · Doppler Traffic & Transit (`doppler-traffic-transit`)

## 1. Mission & Realism Target

Capture the authentic 2026 soundscape of Ludwig-Roselius-Allee bordering Galopprennbahn Bremen: quiet electric Mercedes/Audi sedans gliding over dry or rain-slick asphalt, the articulated **BSAG eCitaro G Line 25** electric bus kneeling at the Rennplatz stop, red-brick cycleway commuters ringing brass bells, and polite-to-urgent European dual-tone horns when pedestrians step into traffic.

Realism targets:
- **True radial-velocity Doppler**: Compute line-of-sight velocity `vRad = (car.vx * dx + car.vz * dz) / dist` to pitch-shift `passCarFilter` smoothly as vehicles approach (`vRad < 0`, brighter) and recede (`vRad > 0`, lower), plus wet-asphalt spray brightness scaled by `weatherState.wetness`.
- **BSAG Line 25 electric transit fidelity**: Layer dual slightly detuned traction oscillators (`busOsc1` sine + `busOsc2` triangle at `1.013×` pitch), pneumatic kneeling air-brake hiss (`bus_airbrake.ogg` with procedural fallback), Bremen's iconic `880 Hz → 660 Hz` departure chime, and delayed HRTF stop announcements (`bsagArrive` at `650 ms`, `bsagDepart` at `300 ms`).
- **One-shot edge hygiene**: `bremen2026.getAudioSnapshot()` consumes and resets `busJustStopped` and `busJustDeparted` once per frame so stop cues fire exactly once per dwell cycle.

## 2. File Ownership & Code Anchors

- **Owned**: [soundscape.js](file:///home/parsa/projects/galopprennbahn-website/src/audio/soundscape.js), [bremen2026.js](file:///home/parsa/projects/galopprennbahn-website/src/world/bremen2026.js)
- **Read-only context**: [manifest.json](file:///home/parsa/projects/galopprennbahn-website/assets/audio/foley/manifest.json), [npcs.js](file:///home/parsa/projects/galopprennbahn-website/src/world/npcs.js#L1344-L1364), [main.js](file:///home/parsa/projects/galopprennbahn-website/src/main.js#L2021-L2060)

| Symbol / Section | Anchor | Responsibility |
| --- | --- | --- |
| `trafficAmbiencePanner`, `passCarPanner`, `busPanner`, `cyclistPanner` | `src/audio/soundscape.js:349-469` | Persistent HRTF panners & continuous beds for boulevard rumble, pass-by tires, bus inverter, cyclist whirr |
| `bikeTireGain`, `bikeHubGain` | `src/audio/soundscape.js:504-525` | Player bicycle tire hiss & freewheel hub hum on `sfxBus` |
| `triggerBusBrakeHiss`, `triggerBusDepartureChime` | `src/audio/soundscape.js:913-974` | Real `bus_airbrake.ogg` + procedural airbrake hiss & BSAG 2-tone departure chime |
| `update` (sections 3, 4, 5, 9, 11) | `src/audio/soundscape.js:1281-1588` | LRA ambient traffic, Doppler pass-by, BSAG bus cues, NPC cyclist whirr/bell, player bike hum |
| `playCarHorn`, `playBrakeHiss`, `playBell` | `src/audio/soundscape.js:1779-1940` | Spatial one-shots with temporary `PannerNode` teardown |
| `getAudioSnapshot` | `src/world/bremen2026.js:1047-1107` | Returns `{ lraPoint, nearestCar, bus }` and clears one-shot bus edge flags |
| Traffic & bus reactive audio hooks | `src/world/bremen2026.js:1298-1326`, `:1432-1510` | Emergency brake hiss, polite/double horn escalation, bus stop dwell & departure triggers |

## 3. Step-by-Step Procedure

1. Query ledger history: `node scripts/ledger.mjs --domain audio --last 6`.
2. Verify `bremen2026.getAudioSnapshot(camera.position)` supplies finite `x, y, z, vx, vz, speed, dist` for `nearestCar` and `bus`. Note that `a.vx = Math.sin(p.yaw) * a.curSpeed` and `a.vz = Math.cos(p.yaw) * a.curSpeed` (`bremen2026.js:1367-1368`).
3. Tune Doppler response (`343 / (343 + vRad * exaggeration)`) and wet-asphalt spray filters (`wetness`) without pushing `passCarFilter.frequency` outside `[240, 2600] Hz`.
4. Ensure all bus voice timers (`bsagArriveTimer`, `bsagDepartTimer`) are cleared in `clearBusVoiceTimers()` on mute (`setEnabled(false)`) and before re-scheduling.
5. Verify transient `PannerNode`s created in `playCarHorn`, `playBrakeHiss`, and `playBell` disconnect cleanly via `setTimeout` after envelope tail completion.
6. Test standing along Ludwig-Roselius-Allee (`[-104, 198]`) in dry sun and rain, plus standing in front of an approaching car to verify polite → double horn escalation.

## 4. Production Code Examples

### A. Radial-Velocity Doppler Bandpass Shift (`soundscape.js`)

```js
// Section 4 of update() in src/audio/soundscape.js
const car = bremenSnap?.nearestCar;
const carPt = extractPoint(car);
if (carPt && passCarPanner && (car.speed ?? 0) > 0.3) {
  const dx = carPt.x - _camPos.x;
  const dy = carPt.y - _camPos.y;
  const dz = carPt.z - _camPos.z;
  const dist = Number.isFinite(car.dist) ? car.dist : hasListener ? Math.hypot(dx, dy, dz) : 999;
  if (dist < 110) {
    setPannerPosition(passCarPanner, carPt.x, carPt.y, carPt.z, t, 0.05);
    const speedNorm = THREE.MathUtils.clamp((car.speed ?? 0) / 14, 0, 1.3);
    let dopplerMul = 1.0;
    if (hasListener && dist > 0.5 && Number.isFinite(car.vx) && Number.isFinite(car.vz)) {
      // Negative radial velocity = approaching (higher pitch), positive = receding (lower pitch)
      const vRad = (car.vx * dx + car.vz * dz) / dist;
      dopplerMul = THREE.MathUtils.clamp(343 / (343 + vRad * 2.4), 0.72, 1.38);
    }
    const baseFreq = (480 + speedNorm * 420 + wetness * 280) * dopplerMul;
    passCarFilter.frequency.setTargetAtTime(THREE.MathUtils.clamp(baseFreq, 240, 2600), t, 0.08);
    const distFade = 1 - THREE.MathUtils.smoothstep(dist, 35, 105);
    passCarGain.gain.setTargetAtTime(speedNorm * (0.28 + wetness * 0.14) * distFade, t, 0.08);
  } else {
    passCarGain.gain.setTargetAtTime(0.0, t, 0.15);
  }
}
```

### B. BSAG Line 25 Edge-Triggered Stop & Departure Audio (`bremen2026.js` → `soundscape.js`)

```js
// In src/world/bremen2026.js: set edge flags on state transition, clear inside getAudioSnapshot()
if (busStopTimer > 0) {
  busStopTimer -= dt;
  if (busStopTimer <= 0) {
    busStopTimer = 0;
    busJustDeparted = true; // consumed once by soundscape.update() -> chime + depart announcement
    busTargetSpeed = 2.5;
  }
} else if (distToStop < 2.2 && !busWasAtStop) {
  busStopTimer = 7.0;
  busWasAtStop = true;
  busJustStopped = true; // consumed once by soundscape.update() -> airbrake hiss + arrive announcement
}
```

### C. Spatial One-Shot Horn Cleanup Pattern (`soundscape.js`)

```js
// Always disconnect temporary PannerNode after the final oscillator pulse finishes
const outNode = pt ? createSpatialPanner(8, 120, 1.35) : sfxBus;
if (pt) {
  setPannerPosition(outNode, pt.x, pt.y + 0.9, pt.z, t, 0);
  outNode.connect(sfxBus);
  setTimeout(() => {
    try { outNode.disconnect(); } catch { /* already disconnected */ }
  }, 900); // > max pulse end (0.24 + 0.22 + 0.04 = 0.50 s)
}
```

## 5. Domain Pitfalls & Guardrails

- **Never forget `vx`/`vz` sign convention**: `dx = carPt.x - _camPos.x` points *from listener to car*. Therefore a car approaching the listener has `dot(v, d) < 0`, so `343 / (343 + vRad * k)` correctly yields `> 1.0`. Flipping `dx` inverts Doppler!
- **Enforce horn & hiss cooldowns in `bremen2026.js`**: Always gate reactive triggers with `a.hornCooldown`, `a.hissCooldown`, `busHornCooldown`, and `busHissCooldown` (`3.2–5.2 s`) so a yielding queue never turns into a horn chorus.
- **Do not leak `getAudioSnapshot()` consumers**: Only `src/main.js` calls `bremen2026.getAudioSnapshot(camera.position)` once per frame because it resets `busJustStopped` and `busJustDeparted`. If debugging via telemetry, use `window.__galoppWorld.getTrafficStates()`.
- **Route transit voices to `voiceBus`, mechanical cues to `interiorFilter`/`sfxBus`**: `busVoicePanner` connects to `voiceBus` (governed by the Voices slider), while `busPanner` connects to `interiorFilter` so bus rumble muffles indoors.
- **Respect culled vehicle motion**: Even when a car is visually culled (`a.culled`), `bremen2026.js` keeps advancing `a.x`/`a.z` so approaching traffic smoothly un-culls without audio teleport pops.

## 6. Verification & Descartes' Razor Protocol

1. **Boulevard transit & Doppler telemetry sweep** in headless Chromium:
   ```js
   const w = window.__galoppWorld;
   w.start(true);
   w.teleportPlayer(-104, 198, Math.PI); // Ludwig-Roselius-Allee bus stop & red-brick cycleway
   w.setWeatherPreset('rain_shower');
   const traffic = w.getTrafficStates();
   const cyclists = w.getCyclistStates();
   console.log({ trafficCount: traffic.length, cyclistCount: cyclists.length, sample: traffic[0] });
   ```
2. **Visual & grounding check**: Capture a headless WebGPU screenshot at `(-104, 198)` showing LRA traffic, the BSAG eCitaro G, and red-brick cyclists; inspect via `read_file` to verify zero car/bus ground-clipping or shadow budget regressions.
3. **Mandatory build & perf gate**:
   ```bash
   npm run build && npm run audit:perf
   ```
   Confirm `<= 1800` meshes, `<= 400` shadow casters, `<= 4.5M` tris, `0` errors, `0` warnings.
4. **Log ledger entry**:
   ```bash
   node scripts/ledger.mjs add --domain audio --title "..." --decision "..." --tradeoff "..." --pitfall "..." --metrics "0 console errors, 0 warnings" --files "src/audio/soundscape.js,src/world/bremen2026.js"
   ```
