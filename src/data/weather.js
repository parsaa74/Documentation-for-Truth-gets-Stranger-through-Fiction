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
};

export const WEATHER_PRESETS = {
  auto: null,
  clear: {
    label: 'Clear Golden Sky',
    temperature_2m: 19.5,
    relative_humidity_2m: 48,
    dew_point_2m: 8.5,
    precipitation: 0.0,
    cloud_cover: 16,
    cloud_cover_low: 8,
    cloud_cover_mid: 10,
    cloud_cover_high: 18,
    wind_speed_10m: 18.5,
    wind_gusts_10m: 28.0,
    wind_direction_10m: 265,
    soil_moisture: 0.18,
    visibility_m: 35000,
    weather_code: 1,
  },
  bremen_overcast: {
    label: 'Bremen Overcast',
    temperature_2m: 14.8,
    relative_humidity_2m: 80,
    dew_point_2m: 11.4,
    precipitation: 0.08,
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
  },
  rain_shower: {
    label: 'North Sea Rain',
    temperature_2m: 12.6,
    relative_humidity_2m: 93,
    dew_point_2m: 11.6,
    precipitation: 2.8,
    cloud_cover: 98,
    cloud_cover_low: 96,
    cloud_cover_mid: 85,
    cloud_cover_high: 60,
    wind_speed_10m: 28.0,
    wind_gusts_10m: 48.0,
    wind_direction_10m: 252,
    soil_moisture: 0.48,
    visibility_m: 5800,
    weather_code: 63,
  },
  mist: {
    label: 'Vahr Dawn Mist',
    temperature_2m: 9.2,
    relative_humidity_2m: 98,
    dew_point_2m: 8.9,
    precipitation: 0.0,
    cloud_cover: 48,
    cloud_cover_low: 72,
    cloud_cover_mid: 18,
    cloud_cover_high: 12,
    wind_speed_10m: 4.5,
    wind_gusts_10m: 8.0,
    wind_direction_10m: 115,
    soil_moisture: 0.42,
    visibility_m: 2400,
    weather_code: 45,
  },
};

export function solarPosition(date, latitude = TOWER_LAT, longitude = TOWER_LON) {
  const rad = Math.PI / 180;
  const jd = date.getTime() / 86400000 + 2440587.5;
  const t = (jd - 2451545) / 36525;
  const l0 = (280.46646 + t * (36000.76983 + 0.0003032 * t)) % 360;
  const m = (357.52911 + t * (35999.05029 - 0.0001537 * t)) * rad;
  const eccentricity = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const equation =
    Math.sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(2 * m) * (0.019993 - 0.000101 * t) +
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
  const altitude = 90 - zenith / rad;
  const denom = Math.max(1e-6, Math.cos(lat) * Math.sin(zenith));
  const azBase =
    Math.acos(THREE.MathUtils.clamp((Math.sin(lat) * Math.cos(zenith) - Math.sin(declination)) / denom, -1, 1)) /
    rad;
  const azimuth = hourAngle > 0 ? (azBase + 180) % 360 : (540 - azBase) % 360;
  return { altitude, azimuth };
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

export function weatherDescription(weather) {
  if (weather.precipitation >= 4 || weather.weather_code >= 80) return 'Heavy showers';
  if (weather.precipitation >= 0.7 || (weather.weather_code >= 61 && weather.weather_code <= 67)) return 'Rain';
  if (weather.precipitation >= 0.05 || (weather.weather_code >= 51 && weather.weather_code <= 57)) return 'Light drizzle';
  if (weather.weather_code === 45 || weather.weather_code === 48 || (weather.relative_humidity_2m >= 96 && weather.wind_speed_10m < 7)) return 'Mist';
  if (weather.cloud_cover >= 88) return 'Overcast';
  if (weather.cloud_cover >= 55) return 'Mostly cloudy';
  if (weather.cloud_cover >= 20) return 'Partly cloudy';
  return 'Clear';
}

export function cardinalDirection(degrees) {
  const points = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return points[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];
}

export function estimatedAmbientLux(solarAltitude, cloudCoverPct) {
  const clearLux =
    solarAltitude >= 0
      ? Math.min(100000, 400 * Math.exp(solarAltitude * 0.16))
      : 400 * Math.pow(10, solarAltitude * 0.35);
  const cloud = THREE.MathUtils.clamp(cloudCoverPct / 100, 0, 1);
  const cloudFactor = solarAltitude > -6 ? 1 - cloud * 0.66 : 1;
  return Math.max(0.06 + cloud * 0.05, clearLux * cloudFactor);
}

export class WeatherController {
  constructor() {
    this.mode = 'exhibition'; // 'exhibition' | 'live'
    this.exhibitionMinute = DEFAULT_EXHIBITION_MINUTE;
    this.overridePreset = 'auto';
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
    // Pre-fetch live Bremen telemetry in the background so switching to Live is instant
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
        `&current=temperature_2m,relative_humidity_2m,dew_point_2m,precipitation,rain,weather_code,cloud_cover,wind_speed_10m,wind_direction_10m,wind_gusts_10m` +
        `&hourly=cloud_cover_low,cloud_cover_mid,cloud_cover_high,soil_moisture_0_to_1cm,visibility` +
        `&forecast_days=1&timezone=Europe%2FBerlin`;
      const res = await fetch(omUrl);
      if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
      const json = await res.json();
      const cur = json.current || {};
      const hourly = json.hourly || {};
      const hourIdx = Math.min(new Date().getHours(), (hourly.time?.length || 1) - 1);
      this.liveWeather = {
        temperature_2m: cur.temperature_2m ?? WEATHER_FALLBACK.temperature_2m,
        relative_humidity_2m: cur.relative_humidity_2m ?? WEATHER_FALLBACK.relative_humidity_2m,
        dew_point_2m: cur.dew_point_2m ?? WEATHER_FALLBACK.dew_point_2m,
        precipitation: cur.precipitation ?? 0,
        cloud_cover: cur.cloud_cover ?? WEATHER_FALLBACK.cloud_cover,
        cloud_cover_low: hourly.cloud_cover_low?.[hourIdx] ?? cur.cloud_cover ?? 50,
        cloud_cover_mid: hourly.cloud_cover_mid?.[hourIdx] ?? (cur.cloud_cover ?? 50) * 0.6,
        cloud_cover_high: hourly.cloud_cover_high?.[hourIdx] ?? (cur.cloud_cover ?? 50) * 0.4,
        wind_speed_10m: cur.wind_speed_10m ?? WEATHER_FALLBACK.wind_speed_10m,
        wind_gusts_10m: cur.wind_gusts_10m ?? (cur.wind_speed_10m ?? 12) * 1.5,
        wind_direction_10m: cur.wind_direction_10m ?? WEATHER_FALLBACK.wind_direction_10m,
        soil_moisture: hourly.soil_moisture_0_to_1cm?.[hourIdx] ?? 0.3,
        visibility_m: hourly.visibility?.[hourIdx] ?? 18000,
        weather_code: cur.weather_code ?? 3,
      };
      this.liveSource = 'Live Bremen · DWD ICON';
      this.liveUpdatedAt = new Date();
      if (this.mode === 'live') this.emit();
      return this.liveWeather;
    } catch {
      // Fallback to DWD Bright Sky direct station feed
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
          cloud_cover: bs.cloud_cover ?? WEATHER_FALLBACK.cloud_cover,
          cloud_cover_low: bs.cloud_cover ?? 60,
          wind_speed_10m: bs.wind_speed_10 ?? bs.wind_speed_60 ?? WEATHER_FALLBACK.wind_speed_10m,
          wind_gusts_10m: bs.wind_gust_speed_10 ?? (bs.wind_speed_10 ?? 14) * 1.5,
          wind_direction_10m: bs.wind_direction_10 ?? WEATHER_FALLBACK.wind_direction_10m,
          visibility_m: bs.visibility ?? 15000,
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

  setMode(mode) {
    this.mode = mode === 'live' ? 'live' : 'exhibition';
    if (this.mode === 'live' && !this.liveWeather) {
      this.fetchLiveBremenWeather().catch(() => {});
    }
    this.emit();
  }

  setExhibitionMinute(minute) {
    this.exhibitionMinute = Math.round(THREE.MathUtils.clamp(minute, 0, EXHIBITION_END_MINUTE));
    if (this.mode !== 'exhibition') this.mode = 'exhibition';
    this.emit();
  }

  setWeatherPreset(presetKey) {
    this.overridePreset = presetKey in WEATHER_PRESETS ? presetKey : 'auto';
    this.emit();
  }

  _weatherAtExhibitionMinute(totalMinutes) {
    const tl = this.exhibitionTimeline;
    if (!tl?.length) return { ...WEATHER_FALLBACK };
    const slot = THREE.MathUtils.clamp(totalMinutes / 360, 0, tl.length - 1);
    const i0 = Math.floor(slot);
    const i1 = Math.min(tl.length - 1, i0 + 1);
    const t = slot - i0;
    const a = tl[i0];
    const b = tl[i1];
    const dirDelta = ((b.wind_direction_10m - a.wind_direction_10m + 540) % 360) - 180;
    const temp = THREE.MathUtils.lerp(a.temperature_2m, b.temperature_2m, t);
    const rh = THREE.MathUtils.lerp(a.relative_humidity_2m, b.relative_humidity_2m, t);
    const precip = THREE.MathUtils.lerp(a.precipitation, b.precipitation, t);
    const cloud = THREE.MathUtils.lerp(a.cloud_cover, b.cloud_cover, t);
    const wind = THREE.MathUtils.lerp(a.wind_speed_10m, b.wind_speed_10m, t);
    return {
      temperature_2m: temp,
      relative_humidity_2m: rh,
      dew_point_2m: temp - (100 - rh) / 5,
      precipitation: precip,
      cloud_cover: cloud,
      cloud_cover_low: cloud * 0.85,
      cloud_cover_mid: cloud * 0.65,
      cloud_cover_high: cloud * 0.45,
      wind_speed_10m: wind,
      wind_gusts_10m: wind * 1.55,
      wind_direction_10m: (a.wind_direction_10m + dirDelta * t + 360) % 360,
      soil_moisture: THREE.MathUtils.clamp(0.22 + precip * 0.08 + (rh / 100) * 0.14, 0.15, 0.55),
      visibility_m: THREE.MathUtils.lerp(24000, 4500, THREE.MathUtils.smoothstep(precip, 0, 3.5)),
      weather_code: t < 0.5 ? a.weather_code : b.weather_code,
    };
  }

  getState() {
    let dateUtc;
    let timeLabel;
    let sourceLabel;
    let weather;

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
      const localDate = new Date(EXHIBITION_START_LOCAL_MS + this.exhibitionMinute * 60000);
      dateUtc = new Date(localDate.getTime() - CEST_OFFSET_MS);
      const weekday = WEEKDAYS[localDate.getUTCDay()];
      const hh = String(localDate.getUTCHours()).padStart(2, '0');
      const mm = String(localDate.getUTCMinutes()).padStart(2, '0');
      timeLabel = `${weekday} ${localDate.getUTCDate()} Sep · ${hh}:${mm}`;
      weather = this._weatherAtExhibitionMinute(this.exhibitionMinute);
      sourceLabel = this.exhibitionTimeline ? 'EC46 outlook' : 'Exhibition scenario';
    }

    if (this.overridePreset !== 'auto' && WEATHER_PRESETS[this.overridePreset]) {
      weather = { ...WEATHER_PRESETS[this.overridePreset] };
      sourceLabel = `Override · ${WEATHER_PRESETS[this.overridePreset].label}`;
    }

    const solar = solarPosition(dateUtc, TOWER_LAT, TOWER_LON);
    const sunDirection = solarDirectionVector(solar);
    const daylight = THREE.MathUtils.smoothstep(solar.altitude, -6, 6);
    const directSun = THREE.MathUtils.smoothstep(solar.altitude, -0.8, 6);
    const nearHorizon = 1 - THREE.MathUtils.smoothstep(Math.abs(solar.altitude), 1.5, 16);
    const goldenHour = nearHorizon * THREE.MathUtils.smoothstep(solar.altitude, -8, 0);

    const cloud = THREE.MathUtils.clamp(weather.cloud_cover / 100, 0, 1);
    const humidity = THREE.MathUtils.clamp(weather.relative_humidity_2m / 100, 0, 1);
    const rainStrength = THREE.MathUtils.smoothstep(weather.precipitation, 0.03, 3.2);
    const soilFactor = THREE.MathUtils.smoothstep(weather.soil_moisture ?? 0.28, 0.2, 0.48);
    const wetness = THREE.MathUtils.clamp(
      rainStrength * 0.78 + THREE.MathUtils.smoothstep(humidity, 0.76, 1) * 0.28 + soilFactor * 0.24,
      0,
      1
    );
    const dewSpread = Math.max(0, weather.temperature_2m - (weather.dew_point_2m ?? weather.temperature_2m - 4));
    const mistStrength = THREE.MathUtils.clamp(
      (1 - THREE.MathUtils.smoothstep(dewSpread, 0.4, 4.2)) * (1 - THREE.MathUtils.smoothstep(weather.wind_speed_10m, 6, 22)),
      0,
      1
    );

    const windRad = THREE.MathUtils.degToRad(weather.wind_direction_10m);
    const windVector = new THREE.Vector2(-Math.sin(windRad), Math.cos(windRad));
    const windStrength = THREE.MathUtils.clamp(weather.wind_speed_10m / 16, 0.14, 1.85);
    const ambientLux = estimatedAmbientLux(solar.altitude, weather.cloud_cover);

    return {
      mode: this.mode,
      exhibitionMinute: this.exhibitionMinute,
      dateUtc,
      timeLabel,
      sourceLabel,
      weather,
      description: weatherDescription(weather),
      cardinalWind: cardinalDirection(weather.wind_direction_10m),
      solar,
      sunDirection,
      daylight,
      directSun,
      goldenHour,
      cloud,
      humidity,
      rainStrength,
      wetness,
      mistStrength,
      windVector,
      windStrength,
      ambientLux,
    };
  }
}
