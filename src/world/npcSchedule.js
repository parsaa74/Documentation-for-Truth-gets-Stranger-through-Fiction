import {
  TOWER_ROTATION,
  towerLocalToWorld,
} from '../config/site.js';

/**
 * Bremen Temporal & Spatial NPC Schedule Engine — Galopprennbahn Bremen (2026).
 *
 * Rationalizes the on-site presence, roofed shelter-seeking, and weather/time
 * pace of EVERY actor (5 named locals, 4 ambient park visitors, 5 Ludwig-Roselius-Allee
 * StVO commuters, and 2 Galopprennbahn pro road cyclists) across:
 *   - 24-hour Bremen daily rhythm & HfK exhibition hours (including evening Muybridge projections)
 *   - 5 seasonal climates (Exhibition Sep, Spring, Summer, Autumn, Winter)
 *   - 10 weather states (clear through North Sea rain, Weser thunderstorm, snow flurry & blizzard)
 *
 * Design invariants:
 *   - Pure, deterministic, strictly ZERO per-frame heap allocations when a caller-supplied
 *     `out` slot (or omitted module-level scratch slot) is used.
 *   - All shelter coordinates are verified against real 3D architecture (`architecture.js`,
 *     `roadsAndPlaces.js`, `realSiteElements.js`) so no NPC clips into walls, columns,
 *     boxwood hedges, benches, or stairs.
 *   - Named-NPC conversation & proximity guardrail (`isTalking || playerDist < 5.5`) ensures
 *     an interactive local never vanishes mid-conversation.
 */

// ---------------------------------------------------------------------------
// 1. Canonical Actor Roster
// ---------------------------------------------------------------------------

export const NPC_SCHEDULE_IDS = Object.freeze({
  named: Object.freeze(['maren', 'hannes', 'lina', 'tarek', 'svenja']),
  ambient: Object.freeze(['jogger_interval', 'jogger_tempo', 'dog_walker', 'park_stroller']),
  commuters: Object.freeze(['cyclist-0', 'cyclist-1', 'cyclist-2', 'cyclist-3', 'cyclist-4']),
  proCyclists: Object.freeze(['pro-cyclist-0', 'pro-cyclist-1']),
  all: Object.freeze([
    'maren',
    'hannes',
    'lina',
    'tarek',
    'svenja',
    'jogger_interval',
    'jogger_tempo',
    'dog_walker',
    'park_stroller',
    'cyclist-0',
    'cyclist-1',
    'cyclist-2',
    'cyclist-3',
    'cyclist-4',
    'pro-cyclist-0',
    'pro-cyclist-1',
  ]),
});

const NAMED_ID_SET = new Set(NPC_SCHEDULE_IDS.named);

// ---------------------------------------------------------------------------
// 2. Verified World-Space Architectural Shelters (computed once at module load)
// ---------------------------------------------------------------------------

function makeTowerShelter(id, label, lx, lz, facingYaw, plinthTopY = null) {
  const wp = towerLocalToWorld(lx, 0, lz);
  return Object.freeze({
    id,
    label,
    anchorX: Math.round(wp.x * 1000) / 1000,
    anchorZ: Math.round(wp.z * 1000) / 1000,
    facingYaw,
    plinthTopY,
  });
}

// Rennplatz Bus 25 north-side glass shelter (`roadsAndPlaces.js`: bsX=-104.0, bsZ=194.9, yaw=0.142)
// Roof spans local X [-2.30..+2.30], Z [-0.925..+0.925].
// Park bench collider occupies local X [-0.575..+1.275], Z [-0.70..+0.02].
// Standing at local (-1.08, -0.06) places Lina squarely inside the roofed glass windbreak,
// 0.50 m clear west of the bench, 0.68 m clear of the back glass, and 0.99 m clear of the west glass.
const RENNPLATZ_BS_X = -104.0;
const RENNPLATZ_BS_Z = 194.9;
const RENNPLATZ_BS_YAW = 0.142;
const _cosBs = Math.cos(RENNPLATZ_BS_YAW);
const _sinBs = Math.sin(RENNPLATZ_BS_YAW);
const _linaShelterX = Math.round((RENNPLATZ_BS_X + -1.08 * _cosBs + -0.06 * _sinBs) * 1000) / 1000;
const _linaShelterZ = Math.round((RENNPLATZ_BS_Z - -1.08 * _sinBs + -0.06 * _cosBs) * 1000) / 1000;

export const SHELTERS = Object.freeze({
  // Commentator Tower front ground-floor arched concrete portal (`architecture.js`: arch X=-2.68..+2.68,
  // Floor 1 slab Z=-2.47..+2.47, roof hood Z=-2.51..+2.51, glass corridor Z=-1.55, plinth topY=0.04)
  tower_overhang: makeTowerShelter(
    'tower_overhang',
    'Commentator Tower concrete arch overhang',
    0.85,
    -2.18,
    TOWER_ROTATION + Math.PI,
    0.04
  ),
  // 1907 Grandstand arched timber canopy — Bay 8 center (westmost bay clear of the boxwood hedge
  // ending at X=43.20; Columns at 43.32 & 48.14, loge railing at Z=-2.39, slate eave drip at Z=-3.23)
  grandstand_west_overhang: makeTowerShelter(
    'grandstand_west_overhang',
    '1907 Grandstand arched timber canopy (west bay)',
    45.73,
    -2.88,
    TOWER_ROTATION + Math.PI
  ),
  // 1907 Grandstand arched timber canopy — Bay 9 center (directly beside Hannes's patrol east end X=48)
  grandstand_canopy: makeTowerShelter(
    'grandstand_canopy',
    '1907 Grandstand arched timber canopy (center bay)',
    50.55,
    -2.88,
    TOWER_ROTATION + Math.PI
  ),
  // 1907 Grandstand arched timber canopy — Bay 11 center (easternmost bay nearest Tote Pavilion / Golf)
  grandstand_east_overhang: makeTowerShelter(
    'grandstand_east_overhang',
    '1907 Grandstand arched timber canopy (east bay)',
    60.20,
    -2.88,
    TOWER_ROTATION + 2.85
  ),
  // 1907 Grandstand rear turquoise glass conservatory canopy over Sattelplatz (X=+5.2..+63.2, Z=19.4..31.2)
  grandstand_conservatory: makeTowerShelter(
    'grandstand_conservatory',
    '1907 Grandstand rear glass conservatory canopy',
    24.0,
    25.2,
    TOWER_ROTATION
  ),
  // Rennplatz Bus 25 glass shelter on Ludwig-Roselius-Allee (shelter center [-104.0, 194.9])
  rennplatz_bus_shelter: Object.freeze({
    id: 'rennplatz_bus_shelter',
    label: 'Rennplatz BSAG Line 25 glass bus shelter',
    anchorX: _linaShelterX,
    anchorZ: _linaShelterZ,
    facingYaw: RENNPLATZ_BS_YAW,
    plinthTopY: null,
  }),
  // ATLANTIC Hotel terrace cantilevered glass-and-steel louvered pergola (`architecture.js`:
  // patio doors Z=-5.64, pergola roof X=-33.05..-5.13, Z=-8.09..-5.44)
  atlantic_canopy: makeTowerShelter(
    'atlantic_canopy',
    'ATLANTIC Hotel cantilevered terrace pergola canopy',
    -10.8,
    -6.95,
    TOWER_ROTATION + Math.PI
  ),
});

// ---------------------------------------------------------------------------
// 3. Pre-Interned Documentary Reasons (Zero Per-Frame String Allocations)
// ---------------------------------------------------------------------------

const REASON_MAREN_ACTIVE = 'Curating HfK Bremen exhibition outside Commentator Tower';
const REASON_MAREN_EVENING = 'Hosting evening Muybridge rear-projection viewing at Commentator Tower';
const REASON_MAREN_SHELTER = 'Sheltering under Commentator Tower overhang from Bremen weather';
const REASON_MAREN_OFF = 'Exhibition tower closed overnight (22:30–09:30)';

const REASON_HANNES_ACTIVE = 'Patrolling 1907 grandstand straightaway and Zielgerade turf';
const REASON_HANNES_SHELTER = 'Stepping under 1907 arched timber grandstand canopy out of heavy rain';
const REASON_HANNES_OFF = 'Groundskeeper off-duty outside daytime rounds (07:00–19:30)';

const REASON_LINA_ACTIVE = 'Pausing off Ludwig-Roselius-Allee red-brick bike lane by Rennplatz';
const REASON_LINA_SHELTER = 'Stepping inside Rennplatz Bus 25 glass shelter out of rain';
const REASON_LINA_OFF = 'Home in Neue Vahr overnight (21:00–07:30)';

const REASON_TAREK_ACTIVE = 'Conducting bioacoustics & Running Thunder meadow survey';
const REASON_TAREK_SHELTER = 'Sheltering under 1907 grandstand west overhang during severe weather';
const REASON_TAREK_OFF = 'Infield meadow survey concluded for the night (20:30–06:00)';

const REASON_SVENJA_ACTIVE = 'Coaching Bremen 9-hole infield golf beside Tote Pavilion';
const REASON_SVENJA_SHELTER = 'Sheltering under 1907 grandstand east overhang during thunderstorm';
const REASON_SVENJA_OFF_NIGHT = 'Infield golf coaching closed outside daytime hours (08:00–19:00)';
const REASON_SVENJA_OFF_SNOW = 'Infield golf course closed due to heavy winter snowstorm';

const REASON_GUARDRAIL_ACTIVE = 'Staying briefly to finish conversation with visitor';
const REASON_GUARDRAIL_SHELTER = 'Finishing conversation under nearby shelter until visitor departs';

const REASON_JOGGER_INT_ACTIVE = 'Running interval laps around the former racecourse loop';
const REASON_JOGGER_INT_OFF_TIME = 'Interval runner off-site outside morning/afternoon-evening sessions';
const REASON_JOGGER_INT_OFF_WEATHER = 'Interval runner skipping racecourse loop during severe storm';

const REASON_JOGGER_TEMPO_ACTIVE = 'Steady tempo run along the Galopprennbahn meadow perimeter';
const REASON_JOGGER_TEMPO_OFF_TIME = 'Tempo runner off-site overnight (20:30–06:30)';
const REASON_JOGGER_TEMPO_OFF_WEATHER = 'Tempo runner skipping run during thunderstorm or blizzard';

const REASON_DOG_ACTIVE = 'Walking German Shepherd around Sattelplatz and Führring loop';
const REASON_DOG_OFF_TIME = 'Dog-walker off-site between morning, afternoon, and evening rounds';
const REASON_DOG_OFF_WEATHER = 'Dog-walker waiting out severe storm or blizzard indoors';

const REASON_STROLLER_ACTIVE = 'Strolling calmly between ATLANTIC Hotel terrace and grandstand promenade';
const REASON_STROLLER_OFF_TIME = 'Park visitor off-site outside pleasant daytime hours (09:30–19:30)';
const REASON_STROLLER_OFF_WEATHER = 'Park visitor skipping promenade stroll in heavy rain or storm';

const REASON_COMMUTER_LIT_ACTIVE = 'Commuting with StVZO lights along Ludwig-Roselius-Allee Radweg';
const REASON_COMMUTER_DAY_ACTIVE = 'Riding daytime errand along Ludwig-Roselius-Allee red-brick Radweg';
const REASON_COMMUTER_GRINDER_ACTIVE = 'Brisk fitness commute along Ludwig-Roselius-Allee eastbound Radweg';
const REASON_COMMUTER_OFF_TIME = 'Bremen cycleway commuter off-road during late-night quiet hours';
const REASON_COMMUTER_OFF_WEATHER = 'Skipping red-brick cycleway during severe thunderstorm or blizzard';

const REASON_PRO_ACTIVE = 'Road training session along the Galopprennbahn Bremen perimeter';
const REASON_PRO_OFF_TIME = 'Pro road cyclists off-track outside 06:30–20:00 training window';
const REASON_PRO_OFF_STORM = 'Pro road training cancelled due to Weser thunderstorm gusts';
const REASON_PRO_OFF_SNOW = 'Pro road training suspended due to snow/ice cover on tarmac';

const REASON_UNKNOWN_ACTIVE = 'Active on Galopprennbahn Bremen grounds';

// ---------------------------------------------------------------------------
// 4. Zero-GC Bremen Clock & Weather Extraction
// ---------------------------------------------------------------------------

const _clockScratch = { hour: 14, minute: 0, minuteOfDay: 840 };
const _defaultOut = createScheduleResult();
const _telemetryOut = createScheduleResult();

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Exact Europe/Berlin UTC offset in hours (+1 CET / +2 CEST) computed from a UTC Date
 * using pure integer arithmetic (zero allocations, follows EU 1996+ last-Sunday DST rules).
 */
function berlinUtcOffsetHours(dateUtc) {
  const month = dateUtc.getUTCMonth(); // 0=Jan .. 11=Dec
  if (month < 2 || month > 9) return 1;
  if (month > 2 && month < 9) return 2;
  const dom = dateUtc.getUTCDate();
  const dow = dateUtc.getUTCDay(); // 0=Sun .. 6=Sat
  const utcHour = dateUtc.getUTCHours();
  const dow31 = (dow + (31 - dom)) % 7;
  const lastSunday = 31 - dow31;
  if (month === 2) {
    return dom > lastSunday || (dom === lastSunday && utcHour >= 1) ? 2 : 1;
  }
  return dom < lastSunday || (dom === lastSunday && utcHour < 1) ? 2 : 1;
}

/**
 * Extract local Bremen `{ hour, minute, minuteOfDay }` into `out` (zero-GC).
 * Supports both explicit `weatherState.clock` (`{ hour, minute }`) and real
 * `WeatherController.getState()` snapshots (`exhibitionMinute`, `mode`, `dateUtc`, `timeLabel`).
 */
export function resolveBremenClock(weatherState, out = _clockScratch) {
  if (!weatherState) {
    out.hour = 14;
    out.minute = 0;
    out.minuteOfDay = 840;
    return out;
  }

  // 1. Explicit clock struct (`clock: { hour, minute }`)
  const clk = weatherState.clock;
  if (clk && Number.isFinite(clk.hour)) {
    const rawMin = clk.hour * 60 + (Number.isFinite(clk.minute) ? clk.minute : 0);
    const mod = ((rawMin % 1440) + 1440) % 1440;
    out.minuteOfDay = mod;
    out.hour = Math.floor(mod / 60);
    out.minute = Math.floor(mod - out.hour * 60);
    return out;
  }

  // 2. Exhibition / seasonal timeline (`exhibitionMinute` is local Bremen minutes from anchor 00:00)
  if (weatherState.mode !== 'live' && Number.isFinite(weatherState.exhibitionMinute)) {
    const mod = ((weatherState.exhibitionMinute % 1440) + 1440) % 1440;
    out.minuteOfDay = mod;
    out.hour = Math.floor(mod / 60);
    out.minute = Math.floor(mod - out.hour * 60);
    return out;
  }

  // 3. Live Bremen mode (`dateUtc` converted via exact Europe/Berlin CET/CEST DST rule)
  if (weatherState.dateUtc instanceof Date && Number.isFinite(weatherState.dateUtc.getTime())) {
    const d = weatherState.dateUtc;
    const offsetH = berlinUtcOffsetHours(d);
    const rawMin = (d.getUTCHours() + offsetH) * 60 + d.getUTCMinutes();
    const mod = ((rawMin % 1440) + 1440) % 1440;
    out.minuteOfDay = mod;
    out.hour = Math.floor(mod / 60);
    out.minute = Math.floor(mod - out.hour * 60);
    return out;
  }

  // 4. Fallback: parse HH:MM from timeLabel only if no numeric clock fields exist
  if (typeof weatherState.timeLabel === 'string') {
    const colonIdx = weatherState.timeLabel.lastIndexOf(':');
    if (colonIdx >= 2 && colonIdx + 2 < weatherState.timeLabel.length) {
      const hh = Number(weatherState.timeLabel.slice(colonIdx - 2, colonIdx));
      const mm = Number(weatherState.timeLabel.slice(colonIdx + 1, colonIdx + 3));
      if (Number.isFinite(hh) && Number.isFinite(mm)) {
        const mod = ((hh * 60 + mm) % 1440 + 1440) % 1440;
        out.minuteOfDay = mod;
        out.hour = Math.floor(mod / 60);
        out.minute = Math.floor(mod - out.hour * 60);
        return out;
      }
    }
  }

  // 5. Ultimate fallback inferred from daylight scalar
  const dl = Number.isFinite(weatherState.daylight) ? weatherState.daylight : 0.9;
  if (dl < 0.08) {
    out.hour = 23;
    out.minute = 0;
    out.minuteOfDay = 1380;
  } else if (dl < 0.35) {
    out.hour = 19;
    out.minute = 30;
    out.minuteOfDay = 1170;
  } else {
    out.hour = 14;
    out.minute = 0;
    out.minuteOfDay = 840;
  }
  return out;
}

function periodFromMinute(m) {
  if (m < 330) return 'late_night';          // 00:00–05:29
  if (m < 450) return 'dawn';                // 05:30–07:29
  if (m < 690) return 'morning';             // 07:30–11:29
  if (m < 840) return 'midday';              // 11:30–13:59
  if (m < 1110) return 'afternoon';          // 14:00–18:29
  if (m < 1350) return 'evening_exhibition'; // 18:30–22:29 (includes Muybridge projection hours)
  return 'night';                            // 22:30–23:59
}

/**
 * Classify Bremen local clock time into one of 7 documentary day periods.
 * Pure, zero heap allocations.
 *
 * @param {object|null|undefined} weatherState
 * @returns {'late_night'|'dawn'|'morning'|'midday'|'afternoon'|'evening_exhibition'|'night'}
 */
export function getBremenDayPeriod(weatherState) {
  const clk = resolveBremenClock(weatherState, _clockScratch);
  return periodFromMinute(clk.minuteOfDay);
}

function inSpan(minuteOfDay, startMin, endMin) {
  return minuteOfDay >= startMin && minuteOfDay <= endMin;
}

// ---------------------------------------------------------------------------
// 5. Result Factory & Canonical ID Resolution
// ---------------------------------------------------------------------------

/**
 * Create a reusable zero-GC schedule evaluation struct (call once at init per actor
 * or once per update loop).
 */
export function createScheduleResult() {
  return {
    present: true,
    mode: 'active',
    sheltered: false,
    anchorX: null,
    anchorZ: null,
    facingYaw: null,
    shelterId: null,
    speedMul: 1.0,
    period: 'afternoon',
    reason: REASON_UNKNOWN_ACTIVE,
  };
}

/**
 * Resolve an actor ID or runtime entity metadata to a canonical schedule ID.
 * Zero allocations.
 */
export function resolveScheduleId(id, meta = null) {
  if (typeof id === 'string' && id.length > 0) {
    if (
      id === 'maren' ||
      id === 'hannes' ||
      id === 'lina' ||
      id === 'tarek' ||
      id === 'svenja' ||
      id === 'jogger_interval' ||
      id === 'jogger_tempo' ||
      id === 'dog_walker' ||
      id === 'park_stroller' ||
      id === 'cyclist-0' ||
      id === 'cyclist-1' ||
      id === 'cyclist-2' ||
      id === 'cyclist-3' ||
      id === 'cyclist-4' ||
      id === 'pro-cyclist-0' ||
      id === 'pro-cyclist-1'
    ) {
      return id;
    }
    if (id === 'walker-0') return 'jogger_interval';
    if (id === 'walker-1') return 'jogger_tempo';
    if (id === 'walker-2') return 'dog_walker';
    if (id === 'walker-3') return 'park_stroller';
    if (id.startsWith('pro-cyclist')) return 'pro-cyclist-0';
  }

  if (meta) {
    if (typeof meta.scheduleId === 'string' && meta.scheduleId.length > 0) {
      return resolveScheduleId(meta.scheduleId, null);
    }
    if (typeof meta.id === 'string' && meta.id.length > 0 && meta.id !== id) {
      return resolveScheduleId(meta.id, null);
    }
    if (meta.role === 'pro_cyclist' || meta.archetype === 'pro_road' || meta.isProCyclist) {
      return 'pro-cyclist-0';
    }
    if (meta.archetype === 'sporty_ebike') return 'cyclist-0';
    if (meta.archetype === 'brisk_commuter') return 'cyclist-1';
    if (meta.archetype === 'lastenrad_hauler') return 'cyclist-2';
    if (meta.archetype === 'grinder_trekking') return 'cyclist-3';
    if (meta.archetype === 'relaxed_cruiser') return 'cyclist-4';
    if (meta.withDog) return 'dog_walker';
    if (meta.isJogger) return meta.intervalRunner ? 'jogger_interval' : 'jogger_tempo';
    if (meta.kind === 'walker' || meta.kind === 'stroller') return 'park_stroller';
  }

  return typeof id === 'string' ? id : 'unknown';
}

// ---------------------------------------------------------------------------
// 6. Weather & Time Pace Multipliers (Zero-GC Pure Math)
// ---------------------------------------------------------------------------

function computePedestrianPace(isJogger, rain, storm, snowCover, tempC, wind, daylight) {
  let mul = 1.0;
  if (isJogger) {
    // Joggers stay brisk in light drizzle, moderate slightly on slick wet turf/frost/heat
    if (rain > 0.05 && rain < 0.55) {
      mul += rain * 0.12;
    } else if (rain >= 0.55) {
      mul -= (rain - 0.45) * 0.16;
    }
    if (snowCover > 0.15 || tempC <= 0.5) {
      mul *= 0.88 - snowCover * 0.08;
    } else if (tempC > 26.0) {
      mul *= 0.93;
    }
    if (wind > 0.85) mul *= 0.96;
    if (daylight < 0.25) mul *= 0.94;
    return Math.round(clamp(mul, 0.72, 1.12) * 1000) / 1000;
  }

  // Walkers / patrolling groundskeeper / dog-walker / stroller:
  // Brisker pace in Bremen rain, careful footing on winter snow/ice, relaxed evening stride
  if (rain > 0.05) {
    mul += Math.min(0.16, rain * 0.16);
  }
  if (storm > 0.15) {
    mul += Math.min(0.08, storm * 0.08);
  }
  if (snowCover > 0.15 || tempC <= 0.5) {
    mul *= 0.88 - snowCover * 0.07;
  } else if (tempC > 26.0) {
    mul *= 0.94;
  }
  if (wind > 0.95) mul *= 0.97;
  if (daylight < 0.25) mul *= 0.95;
  return Math.round(clamp(mul, 0.75, 1.18) * 1000) / 1000;
}

function computeCommuterPace(rain, storm, snowCover, tempC, wind, daylight, mist) {
  let mul = 1.0;
  if (rain > 0.05) mul -= rain * 0.16;
  if (storm > 0.15) mul -= storm * 0.14;
  if (snowCover > 0.12 || tempC <= 0.5) {
    mul *= 0.86 - snowCover * 0.10;
  }
  if (wind > 0.95) mul *= 0.94;
  if (daylight < 0.20) mul *= 0.93;
  if (mist > 0.45) mul *= 0.94;
  return Math.round(clamp(mul, 0.55, 1.08) * 1000) / 1000;
}

function computeProCyclistPace(rain, wind, tempC, daylight, mist) {
  let mul = 1.0;
  if (rain > 0.05) mul -= rain * 0.16;
  if (wind > 0.90) mul -= Math.min(0.08, (wind - 0.90) * 0.08);
  if (tempC >= 10.0 && tempC <= 17.5 && rain < 0.05 && wind < 0.9) {
    mul += 0.03; // Crisp ideal North German aero training air
  }
  if (daylight < 0.35) mul *= 0.92;
  if (mist > 0.45) mul *= 0.92;
  return Math.round(clamp(mul, 0.72, 1.06) * 1000) / 1000;
}

function writeResult(out, present, mode, sheltered, shelter, speedMul, period, reason) {
  out.present = present;
  out.mode = mode;
  out.sheltered = sheltered;
  if (sheltered && shelter) {
    out.anchorX = shelter.anchorX;
    out.anchorZ = shelter.anchorZ;
    out.facingYaw = shelter.facingYaw;
    out.shelterId = shelter.id;
  } else {
    out.anchorX = null;
    out.anchorZ = null;
    out.facingYaw = null;
    out.shelterId = null;
  }
  out.speedMul = speedMul;
  out.period = period;
  out.reason = reason;
  return out;
}

// ---------------------------------------------------------------------------
// 7. Main Schedule Evaluator (Zero-GC Per-Frame API)
// ---------------------------------------------------------------------------

/**
 * Evaluate the real-time Bremen temporal & spatial schedule for any NPC, ambient walker,
 * LRA commuter cyclist, or Galopprennbahn pro road cyclist.
 *
 * Writes directly into `out` (or preallocated scratch if omitted) and returns `out`.
 * NEVER allocates on the heap.
 *
 * @param {string} id - Actor ID (e.g. 'maren', 'hannes', 'lina', 'tarek', 'svenja',
 *   'jogger_interval', 'jogger_tempo', 'dog_walker', 'park_stroller',
 *   'cyclist-0'..'cyclist-4', 'pro-cyclist-0', 'pro-cyclist-1')
 * @param {object|null|undefined} meta - Optional live actor metadata
 *   (`{ isTalking, playerDist, isJogger, intervalRunner, withDog, archetype, role }`)
 * @param {object|null|undefined} weatherState - Current `WeatherController.getState()` snapshot
 *   (or synthetic state with `clock: { hour, minute }`, `rainStrength`, `stormStrength`, etc.)
 * @param {object} [out] - Caller-supplied preallocated output object
 * @returns {{
 *   present: boolean,
 *   mode: 'active'|'sheltered'|'off_duty',
 *   sheltered: boolean,
 *   anchorX: number|null,
 *   anchorZ: number|null,
 *   facingYaw: number|null,
 *   shelterId: string|null,
 *   speedMul: number,
 *   period: string,
 *   reason: string
 * }}
 */
export function evaluateNpcSchedule(id, meta, weatherState, out = _defaultOut) {
  const target = out || _defaultOut;
  const canonId = resolveScheduleId(id, meta);

  const clk = resolveBremenClock(weatherState, _clockScratch);
  const minuteOfDay = clk.minuteOfDay;
  const period = periodFromMinute(minuteOfDay);

  const rain = Number.isFinite(weatherState?.rainStrength) ? weatherState.rainStrength : 0;
  const storm = Number.isFinite(weatherState?.stormStrength) ? weatherState.stormStrength : 0;
  const snowStrength = Number.isFinite(weatherState?.snowStrength) ? weatherState.snowStrength : 0;
  const snowCover = Number.isFinite(weatherState?.snowCover) ? weatherState.snowCover : 0;
  const wind = Number.isFinite(weatherState?.windStrength) ? weatherState.windStrength : 0.35;
  const mist = Number.isFinite(weatherState?.mistStrength) ? weatherState.mistStrength : 0;
  const tempC = Number.isFinite(weatherState?.weather?.temperature_2m)
    ? weatherState.weather.temperature_2m
    : 18.0;
  const season = weatherState?.effectiveSeason || weatherState?.season || 'auto';
  const daylight = Number.isFinite(weatherState?.daylight)
    ? weatherState.daylight
    : minuteOfDay >= 390 && minuteOfDay <= 1200
      ? 0.85
      : 0.05;

  const isHeavyRain = rain >= 0.55;
  const isStorm = storm >= 0.45;
  const isBlizzard = snowStrength >= 0.65 || (snowStrength >= 0.45 && snowCover >= 0.70);
  const isHeavySnowstorm = snowCover > 0.55 && snowStrength > 0.40;

  const isTalking = Boolean(meta?.isTalking || meta?.talking);
  const playerDist = Number.isFinite(meta?.playerDist) ? meta.playerDist : 999;
  const isNamedGuardrail = NAMED_ID_SET.has(canonId) && (isTalking || playerDist < 5.5);

  const shelterPace = isStorm || isBlizzard ? 1.18 : 1.12;

  // =========================================================================
  // A. FIVE NAMED INTERACTIVE 2026 BREMEN LOCALS
  // =========================================================================

  if (canonId === 'maren') {
    const onDuty = inSpan(minuteOfDay, 570, 1350); // 09:30–22:30 (evening Muybridge projections!)
    const shouldShelter = isHeavyRain || isStorm || isBlizzard;
    if (!onDuty) {
      if (isNamedGuardrail) {
        return shouldShelter
          ? writeResult(target, true, 'sheltered', true, SHELTERS.tower_overhang, shelterPace, period, REASON_GUARDRAIL_SHELTER)
          : writeResult(target, true, 'active', false, null, 1.0, period, REASON_GUARDRAIL_ACTIVE);
      }
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_MAREN_OFF);
    }
    if (shouldShelter) {
      return writeResult(target, true, 'sheltered', true, SHELTERS.tower_overhang, shelterPace, period, REASON_MAREN_SHELTER);
    }
    const reason = period === 'evening_exhibition' ? REASON_MAREN_EVENING : REASON_MAREN_ACTIVE;
    return writeResult(target, true, 'active', false, null, 1.0, period, reason);
  }

  if (canonId === 'hannes') {
    const onDuty = inSpan(minuteOfDay, 420, 1170); // 07:00–19:30
    const shouldShelter = isHeavyRain || isStorm || isBlizzard;
    if (!onDuty) {
      if (isNamedGuardrail) {
        return shouldShelter
          ? writeResult(target, true, 'sheltered', true, SHELTERS.grandstand_canopy, shelterPace, period, REASON_GUARDRAIL_SHELTER)
          : writeResult(target, true, 'active', false, null, 1.0, period, REASON_GUARDRAIL_ACTIVE);
      }
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_HANNES_OFF);
    }
    if (shouldShelter) {
      return writeResult(target, true, 'sheltered', true, SHELTERS.grandstand_canopy, shelterPace, period, REASON_HANNES_SHELTER);
    }
    const pace = computePedestrianPace(false, rain, storm, snowCover, tempC, wind, daylight);
    return writeResult(target, true, 'active', false, null, pace, period, REASON_HANNES_ACTIVE);
  }

  if (canonId === 'lina') {
    const onDuty = inSpan(minuteOfDay, 450, 1260); // 07:30–21:00
    const shouldShelter = rain >= 0.35 || storm >= 0.30 || isBlizzard;
    if (!onDuty) {
      if (isNamedGuardrail) {
        return shouldShelter
          ? writeResult(target, true, 'sheltered', true, SHELTERS.rennplatz_bus_shelter, shelterPace, period, REASON_GUARDRAIL_SHELTER)
          : writeResult(target, true, 'active', false, null, 1.0, period, REASON_GUARDRAIL_ACTIVE);
      }
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_LINA_OFF);
    }
    if (shouldShelter) {
      return writeResult(target, true, 'sheltered', true, SHELTERS.rennplatz_bus_shelter, shelterPace, period, REASON_LINA_SHELTER);
    }
    return writeResult(target, true, 'active', false, null, 1.0, period, REASON_LINA_ACTIVE);
  }

  if (canonId === 'tarek') {
    const onDuty = inSpan(minuteOfDay, 360, 1230); // 06:00–20:30 (dawn chorus through dusk survey)
    const shouldShelter = isStorm || isBlizzard;
    if (!onDuty) {
      if (isNamedGuardrail) {
        return shouldShelter
          ? writeResult(target, true, 'sheltered', true, SHELTERS.grandstand_west_overhang, shelterPace, period, REASON_GUARDRAIL_SHELTER)
          : writeResult(target, true, 'active', false, null, 1.0, period, REASON_GUARDRAIL_ACTIVE);
      }
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_TAREK_OFF);
    }
    if (shouldShelter) {
      return writeResult(target, true, 'sheltered', true, SHELTERS.grandstand_west_overhang, shelterPace, period, REASON_TAREK_SHELTER);
    }
    return writeResult(target, true, 'active', false, null, 1.0, period, REASON_TAREK_ACTIVE);
  }

  if (canonId === 'svenja') {
    const onDutyHours = inSpan(minuteOfDay, 480, 1140); // 08:00–19:00
    const offBySnow = isHeavySnowstorm;
    const shouldShelter = isStorm;
    if (!onDutyHours || offBySnow) {
      if (isNamedGuardrail) {
        return shouldShelter || offBySnow
          ? writeResult(target, true, 'sheltered', true, SHELTERS.grandstand_east_overhang, shelterPace, period, REASON_GUARDRAIL_SHELTER)
          : writeResult(target, true, 'active', false, null, 1.0, period, REASON_GUARDRAIL_ACTIVE);
      }
      return writeResult(
        target,
        false,
        'off_duty',
        false,
        null,
        0.0,
        period,
        offBySnow ? REASON_SVENJA_OFF_SNOW : REASON_SVENJA_OFF_NIGHT
      );
    }
    if (shouldShelter) {
      return writeResult(target, true, 'sheltered', true, SHELTERS.grandstand_east_overhang, shelterPace, period, REASON_SVENJA_SHELTER);
    }
    return writeResult(target, true, 'active', false, null, 1.0, period, REASON_SVENJA_ACTIVE);
  }

  // =========================================================================
  // B. AMBIENT BREMEN WALKERS, JOGGERS & DOG-WALKER
  // =========================================================================

  if (canonId === 'jogger_interval') {
    const inHours = inSpan(minuteOfDay, 360, 630) || inSpan(minuteOfDay, 720, 1260); // 06:00–10:30, 12:00–21:00
    if (!inHours) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_JOGGER_INT_OFF_TIME);
    }
    if (isStorm || isBlizzard) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_JOGGER_INT_OFF_WEATHER);
    }
    const pace = computePedestrianPace(true, rain, storm, snowCover, tempC, wind, daylight);
    return writeResult(target, true, 'active', false, null, pace, period, REASON_JOGGER_INT_ACTIVE);
  }

  if (canonId === 'jogger_tempo') {
    const inHours = inSpan(minuteOfDay, 390, 1230); // 06:30–20:30
    if (!inHours) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_JOGGER_TEMPO_OFF_TIME);
    }
    if (isStorm || isBlizzard) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_JOGGER_TEMPO_OFF_WEATHER);
    }
    const pace = computePedestrianPace(true, rain, storm, snowCover, tempC, wind, daylight);
    return writeResult(target, true, 'active', false, null, pace, period, REASON_JOGGER_TEMPO_ACTIVE);
  }

  if (canonId === 'dog_walker') {
    // Three authentic Bremen dog-walking blocks: 06:30–11:00, 13:00–16:30, 17:00–21:00
    const inHours =
      inSpan(minuteOfDay, 390, 660) ||
      inSpan(minuteOfDay, 780, 990) ||
      inSpan(minuteOfDay, 1020, 1260);
    if (!inHours) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_DOG_OFF_TIME);
    }
    if (isStorm || isBlizzard) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_DOG_OFF_WEATHER);
    }
    const pace = computePedestrianPace(false, rain, storm, snowCover, tempC, wind, daylight);
    return writeResult(target, true, 'active', false, null, pace, period, REASON_DOG_ACTIVE);
  }

  if (canonId === 'park_stroller') {
    const inHours = inSpan(minuteOfDay, 570, 1170); // 09:30–19:30
    const darkWinterEvening = season === 'winter' && daylight < 0.08 && minuteOfDay >= 1020;
    if (!inHours || darkWinterEvening) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_STROLLER_OFF_TIME);
    }
    if (isHeavyRain || isStorm || isBlizzard) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_STROLLER_OFF_WEATHER);
    }
    const pace = computePedestrianPace(false, rain, storm, snowCover, tempC, wind, daylight);
    return writeResult(target, true, 'active', false, null, pace, period, REASON_STROLLER_ACTIVE);
  }

  // =========================================================================
  // C. LUDWIG-ROSELIUS-ALLEE STVO COMMUTER CYCLISTS
  // =========================================================================

  if (canonId === 'cyclist-0' || canonId === 'cyclist-1') {
    // Sporty e-bike & brisk commuter: lit StVZO riders active 06:00–22:30 through evening/drizzle/rain
    const inHours = inSpan(minuteOfDay, 360, 1350);
    if (!inHours) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_COMMUTER_OFF_TIME);
    }
    if (isBlizzard) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_COMMUTER_OFF_WEATHER);
    }
    const pace = computeCommuterPace(rain, storm, snowCover, tempC, wind, daylight, mist);
    return writeResult(target, true, 'active', false, null, pace, period, REASON_COMMUTER_LIT_ACTIVE);
  }

  if (canonId === 'cyclist-2' || canonId === 'cyclist-4') {
    // Lastenrad cargo & relaxed cruiser: daytime 08:00–20:00, skip severe thunderstorms & blizzards
    const inHours = inSpan(minuteOfDay, 480, 1200);
    if (!inHours) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_COMMUTER_OFF_TIME);
    }
    if (isStorm || isBlizzard) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_COMMUTER_OFF_WEATHER);
    }
    const pace = computeCommuterPace(rain, storm, snowCover, tempC, wind, daylight, mist);
    return writeResult(target, true, 'active', false, null, pace, period, REASON_COMMUTER_DAY_ACTIVE);
  }

  if (canonId === 'cyclist-3') {
    // Trekking fitness grinder: 06:30–21:00, skips severe storms & blizzards
    const inHours = inSpan(minuteOfDay, 390, 1260);
    if (!inHours) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_COMMUTER_OFF_TIME);
    }
    if (storm >= 0.65 || isBlizzard) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_COMMUTER_OFF_WEATHER);
    }
    const pace = computeCommuterPace(rain, storm, snowCover, tempC, wind, daylight, mist);
    return writeResult(target, true, 'active', false, null, pace, period, REASON_COMMUTER_GRINDER_ACTIVE);
  }

  // =========================================================================
  // D. GALOPPRENNBAHN PRO ROAD CYCLISTS
  // =========================================================================

  if (canonId === 'pro-cyclist-0' || canonId === 'pro-cyclist-1') {
    const inHours = inSpan(minuteOfDay, 390, 1200); // 06:30–20:00
    if (!inHours) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_PRO_OFF_TIME);
    }
    if (storm >= 0.45) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_PRO_OFF_STORM);
    }
    if (snowCover >= 0.35 || isBlizzard) {
      return writeResult(target, false, 'off_duty', false, null, 0.0, period, REASON_PRO_OFF_SNOW);
    }
    const pace = computeProCyclistPace(rain, wind, tempC, daylight, mist);
    return writeResult(target, true, 'active', false, null, pace, period, REASON_PRO_ACTIVE);
  }

  // Fallback for any future uncatalogued entity
  return writeResult(target, true, 'active', false, null, 1.0, period, REASON_UNKNOWN_ACTIVE);
}

// ---------------------------------------------------------------------------
// 8. On-Demand Telemetry Snapshot for `window.__galoppWorld.getTelemetry()`
// ---------------------------------------------------------------------------

function classifyCategory(canonId) {
  if (NAMED_ID_SET.has(canonId)) return 'named';
  if (
    canonId === 'jogger_interval' ||
    canonId === 'jogger_tempo' ||
    canonId === 'dog_walker' ||
    canonId === 'park_stroller'
  ) {
    return 'ambient';
  }
  if (canonId.startsWith('pro-cyclist')) return 'proCyclists';
  return 'commuters';
}

function summarizeWeatherTag(weatherState) {
  if (!weatherState) return 'clear';
  const snowS = weatherState.snowStrength ?? 0;
  const snowC = weatherState.snowCover ?? 0;
  const storm = weatherState.stormStrength ?? 0;
  const rain = weatherState.rainStrength ?? 0;
  if (snowS >= 0.65 || (snowS >= 0.45 && snowC >= 0.70)) return 'blizzard';
  if (storm >= 0.45) return 'thunderstorm';
  if (snowS >= 0.15) return 'snow';
  if (rain >= 0.55) return 'heavy_rain';
  if (rain >= 0.12) return 'rain';
  if ((weatherState.mistStrength ?? 0) >= 0.5) return 'mist';
  if (snowC >= 0.35) return 'winter_clear';
  return 'clear';
}

/**
 * Produce a structured telemetry summary for `window.__galoppWorld.getTelemetry()`.
 *
 * Accepts:
 *  - omitted / null -> evaluates the full canonical 16-actor Bremen roster
 *  - array of IDs or entity descriptors (`[{ id, meta?, isTalking?, playerDist?, ... }]`)
 *  - grouped container `{ namedNpcs?, ambientWalkers?, cyclists?, proCyclists? }`
 */
export function getScheduleTelemetry(weatherState, entities = null) {
  const clk = resolveBremenClock(weatherState, _clockScratch);
  const period = periodFromMinute(clk.minuteOfDay);
  const hh = String(clk.hour).padStart(2, '0');
  const mm = String(clk.minute).padStart(2, '0');

  const entries = [];
  if (!entities) {
    for (let i = 0; i < NPC_SCHEDULE_IDS.all.length; i++) {
      entries.push({ id: NPC_SCHEDULE_IDS.all[i], meta: null });
    }
  } else if (Array.isArray(entities)) {
    for (let i = 0; i < entities.length; i++) {
      const item = entities[i];
      if (typeof item === 'string') {
        entries.push({ id: item, meta: null });
      } else if (item && typeof item === 'object') {
        entries.push({ id: resolveScheduleId(item.id || item.scheduleId, item), meta: item.meta || item });
      }
    }
  } else if (typeof entities === 'object') {
    const pushList = (list, fallbackPrefix = null) => {
      if (!Array.isArray(list)) return;
      for (let i = 0; i < list.length; i++) {
        const item = list[i];
        if (!item) continue;
        const rawId = item.scheduleId || item.id || (fallbackPrefix ? `${fallbackPrefix}-${i}` : null);
        entries.push({ id: resolveScheduleId(rawId, item), meta: item });
      }
    };
    pushList(entities.namedNpcs);
    pushList(entities.ambientWalkers, 'walker');
    pushList(entities.cyclists, 'cyclist');
    pushList(entities.proCyclists, 'pro-cyclist');
  }

  const byCategory = {
    named: { present: 0, sheltered: 0, offDuty: 0, total: 0 },
    ambient: { present: 0, offDuty: 0, total: 0 },
    commuters: { present: 0, offDuty: 0, total: 0 },
    proCyclists: { present: 0, offDuty: 0, total: 0 },
  };

  let present = 0;
  let active = 0;
  let sheltered = 0;
  let offDuty = 0;
  const shelteredIds = [];
  const offDutyIds = [];
  const actors = {};

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    const r = evaluateNpcSchedule(entry.id, entry.meta, weatherState, _telemetryOut);
    const catKey = classifyCategory(entry.id);
    const cat = byCategory[catKey];
    cat.total++;

    if (r.present) {
      present++;
      cat.present++;
      if (r.mode === 'sheltered') {
        sheltered++;
        if (catKey === 'named') cat.sheltered++;
        shelteredIds.push(entry.id);
      } else {
        active++;
      }
    } else {
      offDuty++;
      cat.offDuty++;
      offDutyIds.push(entry.id);
    }

    actors[entry.id] = {
      present: r.present,
      mode: r.mode,
      sheltered: r.sheltered,
      shelterId: r.shelterId,
      speedMul: r.speedMul,
      anchorX: r.anchorX,
      anchorZ: r.anchorZ,
      facingYaw: r.facingYaw,
      reason: r.reason,
    };
  }

  return {
    period,
    localTime: `${hh}:${mm}`,
    hour: clk.hour,
    minute: clk.minute,
    season: weatherState?.effectiveSeason || weatherState?.season || 'auto',
    weatherSummary: summarizeWeatherTag(weatherState),
    total: entries.length,
    present,
    active,
    sheltered,
    offDuty,
    byCategory,
    shelteredIds,
    offDutyIds,
    actors,
  };
}
