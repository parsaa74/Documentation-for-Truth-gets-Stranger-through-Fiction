import * as THREE from 'three/webgpu';
import {
  CEST_OFFSET_MS,
  DEFAULT_EXHIBITION_MINUTE,
  EXHIBITION_END_MINUTE,
  EXHIBITION_START_LOCAL_MS,
  TOWER_LAT,
  TOWER_LON,
} from '../config/site.js';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const CET_OFFSET_MS = 1 * 60 * 60 * 1000;

export const SEASON_ORDER = ['spring', 'summer', 'autumn', 'winter'];

export const SEASONS = {
  auto: {
    id: 'auto',
    label: 'Exhibition (Sep)',
    monthLabel: 'Sep',
    anchorLocalMs: EXHIBITION_START_LOCAL_MS,
    utcOffsetMs: CEST_OFFSET_MS,
    baseTempC: 18.0,
    presetMinutes: { day: 975, dusk: 1180, night: 1365 },
    daylightSpan: { sunrise: 425, sunset: 1175 },
    snowBase: 0.0,
    frostBase: 0.0,
    iceBase: 0.0,
    foliageSpring: 0.0,
    foliageAutumn: 0.24,
    foliageBare: 0.0,
    blossomBase: 0.0,
    leafFallBase: 0.06,
    pollenBase: 0.15,
    birdActivity: 1.0,
    dynamicCycle: ['clear', 'partly_cloudy', 'bremen_overcast', 'drizzle', 'mist', 'golden_haze'],
  },
  spring: {
    id: 'spring',
    label: 'Spring',
    monthLabel: 'Apr',
    anchorLocalMs: Date.UTC(2026, 3, 24, 0, 0), // Fri 24 Apr 2026 (late April Bremen blossoms)
    utcOffsetMs: CEST_OFFSET_MS,
    baseTempC: 14.5,
    presetMinutes: { day: 930, dusk: 1225, night: 1380 },
    daylightSpan: { sunrise: 364, sunset: 1243 },
    snowBase: 0.0,
    frostBase: 0.05,
    iceBase: 0.0,
    foliageSpring: 1.0,
    foliageAutumn: 0.0,
    foliageBare: 0.0,
    blossomBase: 1.0,
    leafFallBase: 0.0,
    pollenBase: 0.32,
    birdActivity: 1.38,
    dynamicCycle: ['partly_cloudy', 'clear', 'drizzle', 'rain_shower', 'mist', 'clear'],
  },
  summer: {
    id: 'summer',
    label: 'Summer',
    monthLabel: 'Jul',
    anchorLocalMs: Date.UTC(2026, 6, 18, 0, 0), // Sat 18 Jul 2026 (midsummer Bremen)
    utcOffsetMs: CEST_OFFSET_MS,
    baseTempC: 24.8,
    presetMinutes: { day: 990, dusk: 1285, night: 1410 },
    daylightSpan: { sunrise: 324, sunset: 1301 },
    snowBase: 0.0,
    frostBase: 0.0,
    iceBase: 0.0,
    foliageSpring: 0.0,
    foliageAutumn: 0.04,
    foliageBare: 0.0,
    blossomBase: 0.0,
    leafFallBase: 0.0,
    pollenBase: 1.0,
    birdActivity: 1.15,
    dynamicCycle: ['clear', 'golden_haze', 'partly_cloudy', 'thunderstorm', 'rain_shower', 'clear'],
  },
  autumn: {
    id: 'autumn',
    label: 'Autumn',
    monthLabel: 'Oct',
    anchorLocalMs: Date.UTC(2026, 9, 18, 0, 0), // Sun 18 Oct 2026 (golden copper Bremen autumn)
    utcOffsetMs: CEST_OFFSET_MS,
    baseTempC: 11.4,
    presetMinutes: { day: 910, dusk: 1086, night: 1320 },
    daylightSpan: { sunrise: 478, sunset: 1099 },
    snowBase: 0.0,
    frostBase: 0.12,
    iceBase: 0.0,
    foliageSpring: 0.0,
    foliageAutumn: 1.0,
    foliageBare: 0.16,
    blossomBase: 0.0,
    leafFallBase: 1.0,
    pollenBase: 0.0,
    birdActivity: 0.68,
    dynamicCycle: ['golden_haze', 'bremen_overcast', 'mist', 'rain_shower', 'partly_cloudy', 'clear'],
  },
  winter: {
    id: 'winter',
    label: 'Winter',
    monthLabel: 'Jan',
    anchorLocalMs: Date.UTC(2026, 0, 18, 0, 0), // Sun 18 Jan 2026 (crisp Bremen winter)
    utcOffsetMs: CET_OFFSET_MS,
    baseTempC: -1.4,
    presetMinutes: { day: 810, dusk: 988, night: 1230 },
    daylightSpan: { sunrise: 510, sunset: 1006 },
    snowBase: 0.68,
    frostBase: 0.92,
    iceBase: 0.92,
    foliageSpring: 0.0,
    foliageAutumn: 0.35,
    foliageBare: 0.74,
    blossomBase: 0.0,
    leafFallBase: 0.0,
    pollenBase: 0.0,
    birdActivity: 0.24,
    dynamicCycle: ['clear', 'bremen_overcast', 'snow_flurry', 'blizzard', 'mist', 'snow_flurry'],
  },
};

export function seasonFromDate(date) {
  const m = date.getMonth(); // 0..11
  if (m === 11 || m <= 1) return 'winter';
  if (m >= 2 && m <= 4) return 'spring';
  if (m >= 5 && m <= 7) return 'summer';
  return 'autumn';
}

export const WEATHER_FALLBACK = {
  temperature_2m: 16.4,
  relative_humidity_2m: 68,
  dew_point_2m: 10.6,
  precipitation: 0.1,
  cloud_cover: 78,
  cloud_cover_low: 58,
  cloud_cover_mid: 42,
  cloud_cover_high: 25,
  wind_speed_10m: 14.2,
  wind_gusts_10m: 23.0,
  wind_direction_10m: 292,
  soil_moisture: 0.31,
  visibility_m: 18000,
  weather_code: 51,
  snowfall: 0.0,
  storm_intensity: 0.0,
  haze_boost: 0.0,
};

export const WEATHER_ORDER = [
  'clear',
  'partly_cloudy',
  'golden_haze',
  'bremen_overcast',
  'drizzle',
  'rain_shower',
  'thunderstorm',
  'mist',
  'snow_flurry',
  'blizzard',
];

export const WEATHER_PRESETS = {
  auto: null,
  clear: {
    label: 'Clear Sky',
    tempDelta: 1.8,
    temperature_2m: 19.5,
    relative_humidity_2m: 48,
    dew_point_2m: 8.5,
    precipitation: 0.0,
    snowfall: 0.0,
    cloud_cover: 14,
    cloud_cover_low: 6,
    cloud_cover_mid: 10,
    cloud_cover_high: 16,
    wind_speed_10m: 14.0,
    wind_gusts_10m: 22.0,
    wind_direction_10m: 265,
    soil_moisture: 0.18,
    visibility_m: 36000,
    weather_code: 1,
    storm_intensity: 0.0,
    haze_boost: 0.08,
  },
  partly_cloudy: {
    label: 'Bremen Breeze',
    tempDelta: 0.4,
    temperature_2m: 18.2,
    relative_humidity_2m: 62,
    dew_point_2m: 10.5,
    precipitation: 0.0,
    snowfall: 0.0,
    cloud_cover: 48,
    cloud_cover_low: 36,
    cloud_cover_mid: 42,
    cloud_cover_high: 28,
    wind_speed_10m: 24.0,
    wind_gusts_10m: 38.0,
    wind_direction_10m: 278,
    soil_moisture: 0.24,
    visibility_m: 28000,
    weather_code: 2,
    storm_intensity: 0.0,
    haze_boost: 0.0,
  },
  golden_haze: {
    label: 'Warm Golden Haze',
    tempDelta: 3.4,
    temperature_2m: 22.4,
    relative_humidity_2m: 58,
    dew_point_2m: 13.6,
    precipitation: 0.0,
    snowfall: 0.0,
    cloud_cover: 24,
    cloud_cover_low: 12,
    cloud_cover_mid: 18,
    cloud_cover_high: 44,
    wind_speed_10m: 7.5,
    wind_gusts_10m: 12.0,
    wind_direction_10m: 215,
    soil_moisture: 0.16,
    visibility_m: 11500,
    weather_code: 1,
    storm_intensity: 0.0,
    haze_boost: 0.92,
  },
  bremen_overcast: {
    label: 'Bremen Overcast',
    tempDelta: -2.2,
    temperature_2m: 14.8,
    relative_humidity_2m: 80,
    dew_point_2m: 11.4,
    precipitation: 0.04,
    snowfall: 0.0,
    cloud_cover: 92,
    cloud_cover_low: 84,
    cloud_cover_mid: 68,
    cloud_cover_high: 40,
    wind_speed_10m: 18.0,
    wind_gusts_10m: 31.0,
    wind_direction_10m: 288,
    soil_moisture: 0.36,
    visibility_m: 14000,
    weather_code: 3,
    storm_intensity: 0.0,
    haze_boost: 0.0,
  },
  drizzle: {
    label: 'Coastal Drizzle',
    tempDelta: -3.0,
    temperature_2m: 13.6,
    relative_humidity_2m: 91,
    dew_point_2m: 12.1,
    precipitation: 0.55,
    snowfall: 0.0,
    cloud_cover: 95,
    cloud_cover_low: 90,
    cloud_cover_mid: 74,
    cloud_cover_high: 48,
    wind_speed_10m: 16.5,
    wind_gusts_10m: 26.0,
    wind_direction_10m: 270,
    soil_moisture: 0.44,
    visibility_m: 7200,
    weather_code: 53,
    storm_intensity: 0.0,
    haze_boost: 0.0,
  },
  rain_shower: {
    label: 'North Sea Rain',
    tempDelta: -4.2,
    temperature_2m: 12.6,
    relative_humidity_2m: 93,
    dew_point_2m: 11.6,
    precipitation: 2.8,
    snowfall: 0.0,
    cloud_cover: 98,
    cloud_cover_low: 96,
    cloud_cover_mid: 85,
    cloud_cover_high: 60,
    wind_speed_10m: 28.0,
    wind_gusts_10m: 48.0,
    wind_direction_10m: 252,
    soil_moisture: 0.48,
    visibility_m: 5600,
    weather_code: 63,
    storm_intensity: 0.0,
    haze_boost: 0.0,
  },
  thunderstorm: {
    label: 'Weser Thunderstorm',
    tempDelta: -2.0,
    temperature_2m: 16.2,
    relative_humidity_2m: 95,
    dew_point_2m: 15.4,
    precipitation: 5.4,
    snowfall: 0.0,
    cloud_cover: 100,
    cloud_cover_low: 100,
    cloud_cover_mid: 96,
    cloud_cover_high: 90,
    wind_speed_10m: 42.0,
    wind_gusts_10m: 68.0,
    wind_direction_10m: 242,
    soil_moisture: 0.56,
    visibility_m: 3400,
    weather_code: 95,
    storm_intensity: 1.0,
    haze_boost: 0.0,
  },
  mist: {
    label: 'Vahr Marsh Mist',
    tempDelta: -4.8,
    temperature_2m: 9.2,
    relative_humidity_2m: 98,
    dew_point_2m: 8.9,
    precipitation: 0.0,
    snowfall: 0.0,
    cloud_cover: 52,
    cloud_cover_low: 76,
    cloud_cover_mid: 20,
    cloud_cover_high: 14,
    wind_speed_10m: 4.5,
    wind_gusts_10m: 8.0,
    wind_direction_10m: 115,
    soil_moisture: 0.42,
    visibility_m: 2100,
    weather_code: 45,
    storm_intensity: 0.0,
    haze_boost: 0.0,
  },
  snow_flurry: {
    label: 'Light Snowfall',
    tempDelta: -3.2,
    maxTempC: -1.4,
    temperature_2m: -1.6,
    relative_humidity_2m: 88,
    dew_point_2m: -3.2,
    precipitation: 0.0,
    snowfall: 1.4,
    cloud_cover: 88,
    cloud_cover_low: 82,
    cloud_cover_mid: 70,
    cloud_cover_high: 45,
    wind_speed_10m: 14.0,
    wind_gusts_10m: 22.0,
    wind_direction_10m: 48,
    soil_moisture: 0.34,
    visibility_m: 4600,
    weather_code: 73,
    storm_intensity: 0.0,
    haze_boost: 0.0,
    snowCoverFloor: 0.55,
  },
  blizzard: {
    label: 'Winter Snowstorm',
    tempDelta: -5.5,
    maxTempC: -4.8,
    temperature_2m: -5.2,
    relative_humidity_2m: 94,
    dew_point_2m: -6.1,
    precipitation: 0.0,
    snowfall: 4.2,
    cloud_cover: 100,
    cloud_cover_low: 98,
    cloud_cover_mid: 92,
    cloud_cover_high: 75,
    wind_speed_10m: 38.0,
    wind_gusts_10m: 62.0,
    wind_direction_10m: 34,
    soil_moisture: 0.42,
    visibility_m: 1550,
    weather_code: 75,
    storm_intensity: 0.22,
    haze_boost: 0.0,
    snowCoverFloor: 0.96,
  },
};

function lerpWeatherObjects(a, b, t) {
  const dirDelta = (((b.wind_direction_10m ?? 260) - (a.wind_direction_10m ?? 260) + 540) % 360) - 180;
  return {
    label: t < 0.5 ? a.label : b.label,
    temperature_2m: THREE.MathUtils.lerp(a.temperature_2m, b.temperature_2m, t),
    relative_humidity_2m: THREE.MathUtils.lerp(a.relative_humidity_2m, b.relative_humidity_2m, t),
    dew_point_2m: THREE.MathUtils.lerp(a.dew_point_2m, b.dew_point_2m, t),
    precipitation: THREE.MathUtils.lerp(a.precipitation ?? 0, b.precipitation ?? 0, t),
    snowfall: THREE.MathUtils.lerp(a.snowfall ?? 0, b.snowfall ?? 0, t),
    cloud_cover: THREE.MathUtils.lerp(a.cloud_cover, b.cloud_cover, t),
    cloud_cover_low: THREE.MathUtils.lerp(a.cloud_cover_low ?? a.cloud_cover, b.cloud_cover_low ?? b.cloud_cover, t),
    cloud_cover_mid: THREE.MathUtils.lerp(a.cloud_cover_mid ?? a.cloud_cover * 0.65, b.cloud_cover_mid ?? b.cloud_cover * 0.65, t),
    cloud_cover_high: THREE.MathUtils.lerp(a.cloud_cover_high ?? a.cloud_cover * 0.45, b.cloud_cover_high ?? b.cloud_cover * 0.45, t),
    wind_speed_10m: THREE.MathUtils.lerp(a.wind_speed_10m, b.wind_speed_10m, t),
    wind_gusts_10m: THREE.MathUtils.lerp(a.wind_gusts_10m ?? a.wind_speed_10m * 1.5, b.wind_gusts_10m ?? b.wind_speed_10m * 1.5, t),
    wind_direction_10m: ((a.wind_direction_10m ?? 260) + dirDelta * t + 360) % 360,
    soil_moisture: THREE.MathUtils.lerp(a.soil_moisture ?? 0.28, b.soil_moisture ?? 0.28, t),
    visibility_m: THREE.MathUtils.lerp(a.visibility_m ?? 18000, b.visibility_m ?? 18000, t),
    weather_code: t < 0.5 ? (a.weather_code ?? 1) : (b.weather_code ?? 1),
    storm_intensity: THREE.MathUtils.lerp(a.storm_intensity ?? 0, b.storm_intensity ?? 0, t),
    haze_boost: THREE.MathUtils.lerp(a.haze_boost ?? 0, b.haze_boost ?? 0, t),
    snowCoverFloor: THREE.MathUtils.lerp(a.snowCoverFloor ?? 0, b.snowCoverFloor ?? 0, t),
  };
}

export function solarPosition(date, latitude = TOWER_LAT, longitude = TOWER_LON) {
  const rad = Math.PI / 180;
  const jd = date.getTime() / 86400000 + 2440587.5;
  const t = (jd - 2451545) / 36525;
  const l0 = (280.46646 + t * (36000.76983 + 0.0003032 * t)) % 360;
  const m = (357.52911 + t * (35999.05029 - 0.0001537 * t)) * rad;
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const equation =
    Math.sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * m) * (0.019993 - t * 0.000101) +
    Math.sin(3 * m) * 0.000289;
  const trueLongitude = l0 + equation;
  const omega = (125.04 - 1934.136 * t) * rad;
  const lambda = (trueLongitude - 0.00569 - 0.00478 * Math.sin(omega)) * rad;
  const epsilon0 = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
  const epsilon = (epsilon0 + 0.00256 * Math.cos(omega)) * rad;
  const declination = Math.asin(Math.sin(epsilon) * Math.sin(lambda));
  const y = Math.tan(epsilon / 2) ** 2;
  const eqTime =
    (4 / rad) *
    (y * Math.sin(2 * l0 * rad) -
      2 * eccentricity * Math.sin(m) +
      4 * eccentricity * y * Math.sin(m) * Math.cos(2 * l0 * rad) -
      0.5 * y * y * Math.sin(4 * l0 * rad) -
      1.25 * eccentricity * eccentricity * Math.sin(2 * m));
  let solarMinutes = (date.getUTCHours() * 60 + date.getUTCMinutes() + eqTime + 4 * longitude) % 1440;
  if (solarMinutes < 0) solarMinutes += 1440;
  const hourAngle = (solarMinutes / 4 - 180) * rad;
  const lat = latitude * rad;
  const cosZenith =
    Math.sin(lat) * Math.sin(declination) +
    Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle);
  const zenith = Math.acos(THREE.MathUtils.clamp(cosZenith, -1, 1));
  const geomAltitude = 90 - zenith / rad;

  // Saemundsson atmospheric refraction near the flat Weser horizon (arcminutes -> degrees)
  let refractionDeg = 0;
  if (geomAltitude > -1.2) {
    const h = Math.max(geomAltitude, -0.5);
    const refrAngle = Math.min(89.85, h + 10.3 / (h + 5.11));
    refractionDeg = Math.max(0, 1.02 / Math.tan(refrAngle * rad) / 60);
    refractionDeg *= THREE.MathUtils.smoothstep(geomAltitude, -1.2, 0.2);
  }
  const altitude = geomAltitude + refractionDeg;

  // Kasten-Young (1989) relative optical air mass for physical Rayleigh & ozone extinction
  const clampedAlt = Math.max(0.25, altitude);
  const airMass =
    1 / (Math.sin(clampedAlt * rad) + 0.50572 * Math.pow(clampedAlt + 6.07995, -1.6364));

  const denom = Math.max(1e-6, Math.cos(lat) * Math.sin(zenith));
  const azBase =
    Math.acos(THREE.MathUtils.clamp((Math.sin(lat) * Math.cos(zenith) - Math.sin(declination)) / denom, -1, 1)) /
    rad;
  const azimuth = hourAngle > 0 ? (azBase + 180) % 360 : (540 - azBase) % 360;
  return { altitude, geomAltitude, azimuth, airMass };
}

export function solarDirectionVector(solar, target = new THREE.Vector3()) {
  const altitude = THREE.MathUtils.degToRad(solar.altitude);
  const azimuth = THREE.MathUtils.degToRad(solar.azimuth);
  return target.set(
    Math.sin(azimuth) * Math.cos(altitude),
    Math.sin(altitude),
    -Math.cos(azimuth) * Math.cos(altitude)
  );
}

/** Date- and site-coupled lunar ephemeris (altitude, azimuth, synodic phase & illumination) at Bremen. */
export function lunarPosition(date, latitude = TOWER_LAT, longitude = TOWER_LON) {
  const rad = Math.PI / 180;
  const jd = date.getTime() / 86400000 + 2440587.5;
  const d = jd - 2451545.0;

  // Truncated astronomical lunar ecliptic coordinates (ELP2000 principal terms)
  const L = (218.316 + 13.176396 * d) * rad;
  const M = (134.963 + 13.064993 * d) * rad;
  const F = (93.272 + 13.22935 * d) * rad;
  const eclLon = L + 6.289 * rad * Math.sin(M);
  const eclLat = 5.128 * rad * Math.sin(F);
  const eps = 23.4397 * rad;

  const ra = Math.atan2(
    Math.sin(eclLon) * Math.cos(eps) - Math.tan(eclLat) * Math.sin(eps),
    Math.cos(eclLon)
  );
  const dec = Math.asin(
    THREE.MathUtils.clamp(
      Math.sin(eclLat) * Math.cos(eps) + Math.cos(eclLat) * Math.sin(eps) * Math.sin(eclLon),
      -1,
      1
    )
  );

  const gmst = (280.16 + 360.9856235 * d) * rad;
  const ha = gmst + longitude * rad - ra;
  const lat = latitude * rad;
  const altitude =
    Math.asin(
      THREE.MathUtils.clamp(
        Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha),
        -1,
        1
      )
    ) / rad;
  const azimuth =
    (Math.atan2(
      -Math.cos(dec) * Math.sin(ha),
      Math.cos(lat) * Math.sin(dec) - Math.sin(lat) * Math.cos(dec) * Math.cos(ha)
    ) /
      rad +
      360) %
    360;

  // Synodic phase angle (0 = new moon, PI = full moon) & illuminated fraction
  const sunM = (357.528 + 0.9856003 * d) * rad;
  const sunLon = (280.46 + 0.9856474 * d + 1.915 * Math.sin(sunM) + 0.02 * Math.sin(2 * sunM)) * rad;
  const phaseAngle = (((eclLon - sunLon) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const illumination = 0.5 * (1 - Math.cos(phaseAngle));

  return { altitude, azimuth, phaseAngle, illumination };
}

export function weatherDescription(weather) {
  const wmo = weather.weather_code ?? 0;
  const snow = weather.snowfall ?? 0;
  const storm = weather.storm_intensity ?? 0;
  if (snow >= 2.8 || wmo === 75 || wmo === 86) return 'Snowstorm';
  if (snow >= 0.15 || (wmo >= 71 && wmo <= 77) || wmo === 85) return 'Snowfall';
  if (storm >= 0.45 || wmo >= 95) return 'Thunderstorm';
  if ((weather.haze_boost ?? 0) >= 0.5) return 'Golden haze';
  if (weather.precipitation >= 4 || wmo >= 80) return 'Heavy showers';
  if (weather.precipitation >= 0.9 || (wmo >= 61 && wmo <= 67)) return 'Rain';
  if (weather.precipitation >= 0.08 || (wmo >= 51 && wmo <= 57)) return 'Drizzle';
  if (wmo === 45 || wmo === 48 || (weather.relative_humidity_2m >= 96 && weather.wind_speed_10m < 7)) return 'Mist';
  if (weather.cloud_cover >= 88) return 'Overcast';
  if (weather.cloud_cover >= 55) return 'Mostly cloudy';
  if (weather.cloud_cover >= 22) return 'Partly cloudy';
  return 'Clear';
}

export function weatherDescriptionKey(weather) {
  const wmo = weather.weather_code ?? 0;
  const snow = weather.snowfall ?? 0;
  const storm = weather.storm_intensity ?? 0;
  if (snow >= 2.8 || wmo === 75 || wmo === 86) return 'blizzard';
  if (snow >= 0.15 || (wmo >= 71 && wmo <= 77) || wmo === 85) return 'snow_flurry';
  if (storm >= 0.45 || wmo >= 95) return 'thunderstorm';
  if ((weather.haze_boost ?? 0) >= 0.5) return 'golden_haze';
  if (weather.precipitation >= 4 || wmo >= 80) return 'heavy_rain';
  if (weather.precipitation >= 0.9 || (wmo >= 61 && wmo <= 67)) return 'rain_shower';
  if (weather.precipitation >= 0.08 || (wmo >= 51 && wmo <= 57)) return 'drizzle';
  if (wmo === 45 || wmo === 48 || (weather.relative_humidity_2m >= 96 && weather.wind_speed_10m < 7)) return 'mist';
  if (weather.cloud_cover >= 88) return 'bremen_overcast';
  if (weather.cloud_cover >= 22) return 'partly_cloudy';
  return 'clear';
}

export function cardinalDirection(degrees) {
  const points = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return points[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];
}

export function estimatedAmbientLux(solarAltitude, cloudCoverPct, lunarIllum = 0, lunarAltitude = -10) {
  const clearLux =
    solarAltitude >= 0
      ? Math.min(100000, 400 * Math.exp(solarAltitude * 0.16))
      : 400 * Math.pow(10, solarAltitude * 0.35);
  const cloud = THREE.MathUtils.clamp(cloudCoverPct / 100, 0, 1);
  const cloudFactor = solarAltitude > -6 ? 1 - cloud * 0.66 : 1;
  const moonElev = THREE.MathUtils.smoothstep(lunarAltitude, -2, 35);
  const moonLux = 0.24 * THREE.MathUtils.clamp(lunarIllum, 0, 1) * moonElev * (1 - cloud * 0.72);
  return Math.max(0.06 + cloud * 0.05 + moonLux, clearLux * cloudFactor + moonLux);
}

export class WeatherController {
  constructor() {
    this.mode = 'exhibition'; // 'exhibition' | 'live'
    this.season = 'auto'; // 'auto' | 'spring' | 'summer' | 'autumn' | 'winter'
    this.exhibitionMinute = DEFAULT_EXHIBITION_MINUTE;
    this.overridePreset = 'auto';
    this.climateOverride = null;
    this.dynamicWeather = false;
    this._dynamicClockSec = 0;
    this._dynamicEmitAcc = 0;
    this.exhibitionTimeline = null;
    this.exhibitionLimitations = '';
    this.liveWeather = null;
    this.liveSource = 'Open-Meteo DWD ICON';
    this.liveUpdatedAt = null;
    this.liveFetchPending = false;
    this.listeners = new Set();
    this._liveInterval = null;
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit() {
    const state = this.getState();
    this.listeners.forEach((fn) => fn(state));
  }

  async init() {
    await this.loadExhibitionOutlook();
    this.emit();
    this.fetchLiveBremenWeather().catch(() => {});
    this._liveInterval = setInterval(() => {
      if (this.mode === 'live') this.fetchLiveBremenWeather().catch(() => {});
    }, 10 * 60 * 1000);
  }

  async loadExhibitionOutlook() {
    try {
      const res = await fetch('./assets/weather/bremen-ec46-2026-09-18-24.json');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      this.exhibitionTimeline = json.data;
      this.exhibitionLimitations = json.limitations || '';
    } catch (err) {
      console.warn('Exhibition weather outlook unavailable; using fallback.', err);
    }
  }

  async fetchLiveBremenWeather() {
    if (this.liveFetchPending) return this.liveWeather;
    this.liveFetchPending = true;
    try {
      const omUrl =
        `https://api.open-meteo.com/v1/forecast?latitude=${TOWER_LAT}&longitude=${TOWER_LON}` +
        `&current=temperature_2m,relative_humidity_2m,dew_point_2m,precipitation,rain,snowfall,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
        `&hourly=cloud_cover_low,cloud_cover_mid,cloud_cover_high,soil_moisture_0_to_1cm,visibility` +
        `&forecast_days=1&timezone=Europe%2FBerlin`;
      const res = await fetch(omUrl);
      if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
      const json = await res.json();
      const cur = json.current || {};
      const hourly = json.hourly || {};
      const hourIdx = Math.min(new Date().getHours(), (hourly.time?.length || 1) - 1);
      const wmo = cur.weather_code ?? 3;
      const isSnowWmo = (wmo >= 71 && wmo <= 77) || wmo === 85 || wmo === 86;
      const snowfall = cur.snowfall ?? (isSnowWmo ? Math.max(0.8, cur.precipitation ?? 0.8) : 0);
      this.liveWeather = {
        temperature_2m: cur.temperature_2m ?? WEATHER_FALLBACK.temperature_2m,
        relative_humidity_2m: cur.relative_humidity_2m ?? WEATHER_FALLBACK.relative_humidity_2m,
        dew_point_2m: cur.dew_point_2m ?? WEATHER_FALLBACK.dew_point_2m,
        precipitation: cur.rain ?? cur.precipitation ?? 0,
        snowfall,
        cloud_cover: cur.cloud_cover ?? WEATHER_FALLBACK.cloud_cover,
        cloud_cover_low: hourly.cloud_cover_low?.[hourIdx] ?? cur.cloud_cover ?? 50,
        cloud_cover_mid: hourly.cloud_cover_mid?.[hourIdx] ?? (cur.cloud_cover ?? 50) * 0.6,
        cloud_cover_high: hourly.cloud_cover_high?.[hourIdx] ?? (cur.cloud_cover ?? 50) * 0.4,
        wind_speed_10m: cur.wind_speed_10m ?? WEATHER_FALLBACK.wind_speed_10m,
        wind_gusts_10m: cur.wind_gusts_10m ?? (cur.wind_speed_10m ?? 12) * 1.5,
        wind_direction_10m: cur.wind_direction_10m ?? WEATHER_FALLBACK.wind_direction_10m,
        soil_moisture: hourly.soil_moisture_0_to_1cm?.[hourIdx] ?? 0.3,
        visibility_m: hourly.visibility?.[hourIdx] ?? 18000,
        weather_code: wmo,
        storm_intensity: wmo >= 95 ? 0.9 : 0.0,
        haze_boost: 0.0,
      };
      this.liveSource = 'Live Bremen · DWD ICON';
      this.liveUpdatedAt = new Date();
      if (this.mode === 'live') this.emit();
      return this.liveWeather;
    } catch {
      try {
        const bsRes = await fetch(
          `https://api.brightsky.dev/current_weather?lat=${TOWER_LAT}&lon=${TOWER_LON}`
        );
        if (!bsRes.ok) throw new Error(`Bright Sky HTTP ${bsRes.status}`);
        const bs = (await bsRes.json()).weather || {};
        this.liveWeather = {
          ...WEATHER_FALLBACK,
          temperature_2m: bs.temperature ?? WEATHER_FALLBACK.temperature_2m,
          relative_humidity_2m: bs.relative_humidity ?? WEATHER_FALLBACK.relative_humidity_2m,
          dew_point_2m: bs.dew_point ?? WEATHER_FALLBACK.dew_point_2m,
          precipitation: bs.precipitation_60 ?? bs.precipitation_10 ?? 0,
          snowfall: bs.condition === 'snow' || bs.condition === 'sleet' ? 1.2 : 0,
          cloud_cover: bs.cloud_cover ?? WEATHER_FALLBACK.cloud_cover,
          cloud_cover_low: bs.cloud_cover ?? 60,
          wind_speed_10m: bs.wind_speed_10 ?? bs.wind_speed_60 ?? WEATHER_FALLBACK.wind_speed_10m,
          wind_gusts_10m: bs.wind_gust_speed_10 ?? (bs.wind_speed_10 ?? 14) * 1.5,
          wind_direction_10m: bs.wind_direction_10 ?? WEATHER_FALLBACK.wind_direction_10m,
          visibility_m: bs.visibility ?? 15000,
          storm_intensity: bs.condition === 'thunderstorm' ? 0.9 : 0.0,
        };
        this.liveSource = 'Live Bremen · DWD Station';
        this.liveUpdatedAt = new Date();
        if (this.mode === 'live') this.emit();
        return this.liveWeather;
      } catch (err2) {
        console.warn('Live Bremen weather fetch failed; keeping local model.', err2);
        return null;
      }
    } finally {
      this.liveFetchPending = false;
    }
  }

  getActiveSeasonConfig() {
    if (this.season !== 'auto' && SEASONS[this.season]) {
      return SEASONS[this.season];
    }
    if (this.mode === 'live') {
      return SEASONS[seasonFromDate(new Date())];
    }
    return SEASONS.auto;
  }

  getPresetMinute(kind = 'day') {
    const cfg = this.getActiveSeasonConfig();
    return cfg.presetMinutes[kind] ?? cfg.presetMinutes.day;
  }

  setMode(mode) {
    this.mode = mode === 'live' ? 'live' : 'exhibition';
    if (this.mode === 'live' && !this.liveWeather) {
      this.fetchLiveBremenWeather().catch(() => {});
    }
    this.emit();
  }

  setSeason(nextSeason, options = {}) {
    const resolved = nextSeason in SEASONS ? nextSeason : 'auto';
    const prevCfg = this.getActiveSeasonConfig();
    const prevMinuteOfDay = this.exhibitionMinute % 1440;
    const prevDayIdx = Math.floor(this.exhibitionMinute / 1440);

    this.season = resolved;
    const nextCfg = this.getActiveSeasonConfig();

    // Preserve relative solar phase (daylight / dusk / night) when switching seasons in non-live mode
    if (this.mode !== 'live' && options.preserveSolarPhase !== false && prevCfg.id !== nextCfg.id) {
      const pSpan = prevCfg.daylightSpan;
      const nSpan = nextCfg.daylightSpan;
      let mappedMin;
      if (prevMinuteOfDay >= pSpan.sunrise && prevMinuteOfDay <= pSpan.sunset) {
        const u = (prevMinuteOfDay - pSpan.sunrise) / Math.max(1, pSpan.sunset - pSpan.sunrise);
        mappedMin = Math.round(nSpan.sunrise + u * (nSpan.sunset - nSpan.sunrise));
      } else {
        // Nighttime: preserve distance after sunset or before sunrise
        const prevNightLen = 1440 - (pSpan.sunset - pSpan.sunrise);
        const nextNightLen = 1440 - (nSpan.sunset - nSpan.sunrise);
        const afterSunset =
          prevMinuteOfDay > pSpan.sunset
            ? prevMinuteOfDay - pSpan.sunset
            : prevMinuteOfDay + (1440 - pSpan.sunset);
        const u = afterSunset / Math.max(1, prevNightLen);
        mappedMin = Math.round((nSpan.sunset + u * nextNightLen) % 1440);
      }
      this.exhibitionMinute = THREE.MathUtils.clamp(prevDayIdx * 1440 + mappedMin, 0, EXHIBITION_END_MINUTE);
    }

    this.emit();
  }

  cycleSeason() {
    const idx = SEASON_ORDER.indexOf(this.season);
    const next = SEASON_ORDER[(idx + 1) % SEASON_ORDER.length];
    this.setSeason(next);
    return next;
  }

  setExhibitionMinute(minute) {
    this.exhibitionMinute = Math.round(THREE.MathUtils.clamp(minute, 0, EXHIBITION_END_MINUTE));
    if (this.mode !== 'exhibition') this.mode = 'exhibition';
    this.emit();
  }

  setWeatherPreset(presetKey) {
    this.overridePreset = presetKey in WEATHER_PRESETS ? presetKey : 'auto';
    if (this.overridePreset !== 'auto') {
      this.dynamicWeather = false;
    }
    this.emit();
  }

  setClimateOverride(patch) {
    this.climateOverride = patch && typeof patch === 'object' ? { ...patch } : null;
    this.emit();
  }

  cycleWeatherPreset() {
    const cur = this.overridePreset;
    const idx = WEATHER_ORDER.indexOf(cur);
    const next = WEATHER_ORDER[(idx + 1) % WEATHER_ORDER.length];
    this.setWeatherPreset(next);
    return next;
  }

  setDynamicWeather(enabled) {
    const next = Boolean(enabled);
    if (next === this.dynamicWeather) return this.dynamicWeather;
    this.dynamicWeather = next;
    if (this.dynamicWeather) {
      this.overridePreset = 'auto';
      this._dynamicEmitAcc = 0;
    }
    this.emit();
    return this.dynamicWeather;
  }

  /** Advance smooth seasonal dynamic weather cycle when enabled (throttled emits for zero CPU overhead). */
  tick(delta) {
    if (!this.dynamicWeather) return;
    this._dynamicClockSec += delta;
    this._dynamicEmitAcc += delta;
    if (this._dynamicEmitAcc >= 0.25) {
      this._dynamicEmitAcc = 0;
      this.emit();
    }
  }

  _buildSeasonAdjustedPreset(presetKey, seasonCfg) {
    const base = WEATHER_PRESETS[presetKey] || WEATHER_PRESETS.clear;
    const out = { ...base };
    let temp = seasonCfg.baseTempC + (base.tempDelta ?? 0);
    if (typeof base.maxTempC === 'number') {
      temp = Math.min(temp, base.maxTempC);
    }
    // Keep dew point physically consistent with adjusted seasonal temperature
    const spread = Math.max(0.3, (base.temperature_2m ?? 15) - (base.dew_point_2m ?? 10));
    out.temperature_2m = temp;
    out.dew_point_2m = temp - spread;

    // In freezing Winter, heavy rain naturally turns into wet sleet/snow mix
    if (seasonCfg.id === 'winter' && temp <= 0.4 && out.precipitation > 0.2 && (out.snowfall ?? 0) <= 0) {
      out.snowfall = Math.min(2.6, out.precipitation * 0.72);
      out.precipitation = out.precipitation * 0.35;
    }
    return out;
  }

  _sampleDynamicWeather(seasonCfg) {
    const cycle = seasonCfg.dynamicCycle || SEASONS.auto.dynamicCycle;
    const holdSec = 52;
    const blendSec = 18;
    const segmentSec = holdSec + blendSec;
    const totalCycleSec = segmentSec * cycle.length;
    const pos = ((this._dynamicClockSec % totalCycleSec) + totalCycleSec) % totalCycleSec;
    const idx = Math.floor(pos / segmentSec);
    const localSec = pos - idx * segmentSec;
    const keyA = cycle[idx % cycle.length];
    const keyB = cycle[(idx + 1) % cycle.length];
    const wA = this._buildSeasonAdjustedPreset(keyA, seasonCfg);
    if (localSec <= holdSec) {
      return { weather: wA, activeKey: keyA };
    }
    const rawT = (localSec - holdSec) / blendSec;
    const smoothT = rawT * rawT * (3 - 2 * rawT);
    const wB = this._buildSeasonAdjustedPreset(keyB, seasonCfg);
    return {
      weather: lerpWeatherObjects(wA, wB, smoothT),
      activeKey: smoothT < 0.5 ? keyA : keyB,
    };
  }

  _weatherAtExhibitionMinute(totalMinutes, seasonCfg) {
    const tl = this.exhibitionTimeline;
    if (!tl?.length) return this._buildSeasonAdjustedPreset('clear', seasonCfg);
    const slot = THREE.MathUtils.clamp(totalMinutes / 360, 0, tl.length - 1);
    const i0 = Math.floor(slot);
    const i1 = Math.min(tl.length - 1, i0 + 1);
    const t = slot - i0;
    const a = tl[i0];
    const b = tl[i1];
    const dirDelta = ((b.wind_direction_10m - a.wind_direction_10m + 540) % 360) - 180;
    const rawTemp = THREE.MathUtils.lerp(a.temperature_2m, b.temperature_2m, t);
    // Offset EC46 Sep temperature baseline (~16.5°C) onto the active season's climate
    const seasonShift = seasonCfg.id === 'auto' ? 0 : seasonCfg.baseTempC - 16.5;
    const temp = rawTemp + seasonShift;
    const rh = THREE.MathUtils.lerp(a.relative_humidity_2m, b.relative_humidity_2m, t);
    let precip = THREE.MathUtils.lerp(a.precipitation, b.precipitation, t);
    let snowfall = 0;
    if (temp <= 0.5 && precip > 0.05) {
      snowfall = Math.min(2.8, precip * 1.1);
      precip = precip * 0.15;
    } else if (seasonCfg.id === 'winter' && temp <= -0.5 && a.cloud_cover > 75) {
      snowfall = 0.45;
    }
    const cloud = THREE.MathUtils.lerp(a.cloud_cover, b.cloud_cover, t);
    const wind = THREE.MathUtils.lerp(a.wind_speed_10m, b.wind_speed_10m, t);
    return {
      temperature_2m: temp,
      relative_humidity_2m: rh,
      dew_point_2m: temp - (100 - rh) / 5,
      precipitation: precip,
      snowfall,
      cloud_cover: cloud,
      cloud_cover_low: cloud * 0.85,
      cloud_cover_mid: cloud * 0.65,
      cloud_cover_high: cloud * 0.45,
      wind_speed_10m: wind,
      wind_gusts_10m: wind * 1.55,
      wind_direction_10m: (a.wind_direction_10m + dirDelta * t + 360) % 360,
      soil_moisture: THREE.MathUtils.clamp(0.22 + precip * 0.08 + (rh / 100) * 0.14, 0.15, 0.55),
      visibility_m: THREE.MathUtils.lerp(24000, 4500, THREE.MathUtils.smoothstep(precip + snowfall, 0, 3.5)),
      weather_code: snowfall > 0.2 ? 73 : t < 0.5 ? a.weather_code : b.weather_code,
      storm_intensity: 0.0,
      haze_boost: 0.0,
    };
  }

  getState() {
    let dateUtc;
    let timeLabel;
    let sourceLabel;
    let weather;
    const seasonCfg = this.getActiveSeasonConfig();
    const effectiveSeason = seasonCfg.id; // 'auto' (exhibition Sep) | 'spring' | 'summer' | 'autumn' | 'winter'

    if (this.mode === 'live') {
      dateUtc = new Date();
      const bremenFmt = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Berlin',
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      timeLabel = `Live · ${bremenFmt.format(dateUtc)}`;
      weather = this.liveWeather ? { ...this.liveWeather } : { ...WEATHER_FALLBACK };
      sourceLabel = this.liveWeather ? this.liveSource : 'Live Bremen (syncing…)';
    } else {
      const localDate = new Date(seasonCfg.anchorLocalMs + this.exhibitionMinute * 60000);
      dateUtc = new Date(localDate.getTime() - seasonCfg.utcOffsetMs);
      const weekday = WEEKDAYS[localDate.getUTCDay()];
      const monthStr = MONTHS_SHORT[localDate.getUTCMonth()];
      const hh = String(localDate.getUTCHours()).padStart(2, '0');
      const mm = String(localDate.getUTCMinutes()).padStart(2, '0');
      timeLabel = `${weekday} ${localDate.getUTCDate()} ${monthStr} · ${hh}:${mm}`;
      weather = this._weatherAtExhibitionMinute(this.exhibitionMinute, seasonCfg);
      sourceLabel =
        effectiveSeason === 'auto'
          ? this.exhibitionTimeline
            ? 'EC46 outlook'
            : 'Exhibition scenario'
          : `${seasonCfg.label} climate`;
    }

    let activeWeatherKey = this.overridePreset;
    if (this.dynamicWeather) {
      const dyn = this._sampleDynamicWeather(seasonCfg);
      weather = dyn.weather;
      activeWeatherKey = dyn.activeKey;
      sourceLabel = `Dynamic · ${seasonCfg.label}`;
    } else if (this.overridePreset !== 'auto' && WEATHER_PRESETS[this.overridePreset]) {
      weather = this._buildSeasonAdjustedPreset(this.overridePreset, seasonCfg);
      sourceLabel = `Override · ${WEATHER_PRESETS[this.overridePreset].label}`;
    }

    const solar = solarPosition(dateUtc, TOWER_LAT, TOWER_LON);
    const sunDirection = solarDirectionVector(solar);
    const lunar = lunarPosition(dateUtc, TOWER_LAT, TOWER_LON);
    const moonDirection = solarDirectionVector(lunar);
    const geomAlt = solar.geomAltitude ?? solar.altitude;
    const daylight = THREE.MathUtils.smoothstep(geomAlt, -6, 6);
    const directSun = THREE.MathUtils.smoothstep(solar.altitude, -0.5, 6);
    const nearHorizon = 1 - THREE.MathUtils.smoothstep(Math.abs(solar.altitude), 1.5, 16);
    const hazeStrength = THREE.MathUtils.clamp(weather.haze_boost ?? 0, 0, 1);
    const goldenHour = THREE.MathUtils.clamp(
      nearHorizon * THREE.MathUtils.smoothstep(geomAlt, -8, 0) +
        hazeStrength * daylight * 0.42,
      0,
      1
    );
    // Civil/nautical twilight envelope (-9.5°..+8.5°, peaking around -2°..+2°) for Belt of Venus & Chappuis ozone
    const twilight = THREE.MathUtils.clamp(
      THREE.MathUtils.smoothstep(geomAlt, -9.5, -1.2) *
        (1 - THREE.MathUtils.smoothstep(geomAlt, 1.5, 8.5)),
      0,
      1
    );

    const cloud = THREE.MathUtils.clamp(weather.cloud_cover / 100, 0, 1);
    const humidity = THREE.MathUtils.clamp(weather.relative_humidity_2m / 100, 0, 1);
    const snowStrength = THREE.MathUtils.smoothstep(weather.snowfall ?? 0, 0.05, 3.6);
    const rainStrength = THREE.MathUtils.smoothstep(weather.precipitation ?? 0, 0.03, 3.2) * (1 - snowStrength * 0.85);
    const stormStrength = THREE.MathUtils.clamp(
      (weather.storm_intensity ?? 0) +
        (weather.weather_code >= 96 ? 1.0 : weather.weather_code >= 95 ? 0.88 : 0),
      0,
      1
    );

    // Snow cover & frost & pond ice physics
    const tempC = weather.temperature_2m;
    const freezeFactor = 1 - THREE.MathUtils.smoothstep(tempC, -2.0, 2.5);
    const presetSnowFloor = weather.snowCoverFloor ?? 0;
    const thawPenalty = effectiveSeason === 'winter' ? rainStrength * 0.36 : 0;
    const snowCover = THREE.MathUtils.clamp(
      Math.max(
        seasonCfg.snowBase - thawPenalty,
        presetSnowFloor,
        snowStrength * (0.48 + freezeFactor * 0.48)
      ),
      0,
      1
    );
    const frostAmount = THREE.MathUtils.clamp(
      Math.max(seasonCfg.frostBase * freezeFactor, snowCover * 0.85, (1 - THREE.MathUtils.smoothstep(tempC, -1, 3.5)) * 0.65),
      0,
      1
    );
    const iceStrength = THREE.MathUtils.clamp(
      Math.max(seasonCfg.iceBase * (1 - rainStrength * 0.35), snowCover > 0.72 ? (snowCover - 0.5) * 1.6 : 0) *
        THREE.MathUtils.clamp(freezeFactor + (effectiveSeason === 'winter' ? 0.55 : 0), 0, 1),
      0,
      1
    );

    const soilFactor = THREE.MathUtils.smoothstep(weather.soil_moisture ?? 0.28, 0.2, 0.48);
    // Freezing snow suppresses liquid road/turf wetness
    const wetness = THREE.MathUtils.clamp(
      (rainStrength * 0.78 + THREE.MathUtils.smoothstep(humidity, 0.76, 1) * 0.28 + soilFactor * 0.24) *
        (1 - snowCover * 0.78),
      0,
      1
    );

    const dewSpread = Math.max(0, tempC - (weather.dew_point_2m ?? tempC - 4));
    const mistStrength = THREE.MathUtils.clamp(
      (1 - THREE.MathUtils.smoothstep(dewSpread, 0.4, 4.2)) *
        (1 - THREE.MathUtils.smoothstep(weather.wind_speed_10m, 6, 22)),
      0,
      1
    );

    // Short-lived Weser squall-front gust surges & convective outflow veering (active only during storms)
    let squallGust = 0;
    let effectiveWindKmh = weather.wind_speed_10m;
    let effectiveWindDir = weather.wind_direction_10m;
    if (stormStrength > 0.15) {
      const tSec = (typeof performance !== 'undefined' ? performance.now() : Date.now()) * 0.001;
      const primarySurge = Math.pow(0.5 + 0.5 * Math.sin(tSec * 0.37 + Math.sin(tSec * 0.13) * 1.4), 2.2);
      const sharpEddy = Math.pow(0.5 + 0.5 * Math.sin(tSec * 0.91 + 1.1), 3.0);
      squallGust = THREE.MathUtils.clamp((primarySurge * 0.72 + sharpEddy * 0.36) * stormStrength, 0, 1);
      const gustCeiling = Math.max(weather.wind_gusts_10m ?? weather.wind_speed_10m * 1.5, weather.wind_speed_10m);
      effectiveWindKmh = THREE.MathUtils.lerp(weather.wind_speed_10m, gustCeiling, squallGust * 0.72);
      effectiveWindDir = (weather.wind_direction_10m + Math.sin(tSec * 0.29) * 9.0 * stormStrength + 360) % 360;
    }

    const windRad = THREE.MathUtils.degToRad(effectiveWindDir);
    const windVector = new THREE.Vector2(-Math.sin(windRad), Math.cos(windRad));
    const windStrength = THREE.MathUtils.clamp(
      THREE.MathUtils.clamp(weather.wind_speed_10m / 16, 0.14, 2.35) + squallGust * 0.42,
      0.14,
      2.75
    );
    const ambientLux = estimatedAmbientLux(solar.altitude, weather.cloud_cover, lunar.illumination, lunar.altitude);

    // Season shader weights (normalized so 'auto' keeps exact original Sep exhibition palette)
    const seasonBlend = {
      spring: effectiveSeason === 'spring' ? 1 : 0,
      summer: effectiveSeason === 'summer' ? 1 : 0,
      autumn: effectiveSeason === 'autumn' ? 1 : 0,
      winter: effectiveSeason === 'winter' ? 1 : 0,
    };

    // Seasonal foliage & airborne particle drivers (with optional mild-winter documentary climate override)
    const co = this.climateOverride;
    const finalSnowCover = co?.snowCover != null ? THREE.MathUtils.clamp(co.snowCover, 0, 1) : snowCover;
    const finalFrostAmount = co?.frostAmount != null ? THREE.MathUtils.clamp(co.frostAmount, 0, 1) : frostAmount;
    const finalIceStrength = co?.iceStrength != null ? THREE.MathUtils.clamp(co.iceStrength, 0, 1) : iceStrength;
    const finalWetness = co?.wetness != null ? THREE.MathUtils.clamp(co.wetness, 0, 1) : wetness;
    const foliageSpring = co?.foliageSpring != null ? co.foliageSpring : seasonCfg.foliageSpring;
    const foliageAutumn = co?.foliageAutumn != null ? co.foliageAutumn : seasonCfg.foliageAutumn;
    const foliageBare = co?.foliageBare != null ? co.foliageBare : seasonCfg.foliageBare;
    const blossomStrength = seasonCfg.blossomBase * (1 - rainStrength * 0.6) * (1 - snowStrength);
    const leafFallStrength = THREE.MathUtils.clamp(
      seasonCfg.leafFallBase * (0.55 + windStrength * 0.65) * (1 - snowStrength * 0.9),
      0,
      1.35
    );
    const pollenStrength = seasonCfg.pollenBase * (1 - rainStrength * 0.85) * (1 - snowStrength);
    const coldBreath = THREE.MathUtils.clamp(1 - THREE.MathUtils.smoothstep(tempC, -4.0, 5.5), 0, 1);

    const desc = weatherDescription(weather);
    const descKey = weatherDescriptionKey(weather);
    const seasonTitle = seasonCfg.label;
    const summaryLabel = `${seasonTitle} · ${desc} · ${Math.round(tempC)}°C`;

    return {
      mode: this.mode,
      season: this.season,
      effectiveSeason,
      seasonLabel: seasonTitle,
      seasonBlend,
      weatherPreset: this.overridePreset,
      activeWeatherKey,
      dynamicWeather: this.dynamicWeather,
      exhibitionMinute: this.exhibitionMinute,
      dateUtc,
      timeLabel,
      sourceLabel,
      label: summaryLabel,
      weather,
      description: desc,
      descriptionKey: descKey,
      cardinalWind: cardinalDirection(effectiveWindDir),
      windSpeedKmh: effectiveWindKmh,
      solar,
      sunDirection,
      lunar,
      moonDirection,
      daylight,
      directSun,
      goldenHour,
      twilight,
      cloud,
      humidity,
      rainStrength,
      snowStrength,
      snowCover: finalSnowCover,
      frostAmount: finalFrostAmount,
      iceStrength: finalIceStrength,
      stormStrength,
      squallGust,
      hazeStrength,
      wetness: finalWetness,
      mistStrength,
      foliageSpring,
      foliageAutumn,
      foliageBare,
      blossomStrength,
      leafFallStrength,
      pollenStrength,
      birdActivity: seasonCfg.birdActivity,
      coldBreath,
      isFreezing: tempC <= 0.5 && finalIceStrength > 0.2,
      isSnowy: finalSnowCover > 0.28 || snowStrength > 0.12,
      windVector,
      windStrength,
      ambientLux,
    };
  }
}
