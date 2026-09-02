import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { GLTFLoader } from 'three/addons/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';
import { WebGLPathTracer } from './vendor/three-gpu-pathtracer.js';

const canvas = document.querySelector('#scene');
const motionMeter = document.querySelector('#motionMeter');
const motionValue = document.querySelector('#motionValue');
const motionState = document.querySelector('#motionState');
const eveningTime = document.querySelector('#eveningTime');
const eveningTimeLabel = document.querySelector('#eveningTimeLabel');
const weatherState = document.querySelector('#weatherState');
const weatherMetrics = document.querySelector('#weatherMetrics');
const povHud = document.querySelector('#povHud');
const povLockState = document.querySelector('#povLockState');
const povSpeed = document.querySelector('#povSpeed');
const doorPrompt = document.querySelector('#doorPrompt');
const loading = document.querySelector('#sceneLoading');
const duration = 54;
const EXHIBITION_START_LOCAL_MS = Date.UTC(2026, 8, 18, 0, 0);
const EXHIBITION_END_MINUTE = 7 * 24 * 60 - 1;
const CEST_OFFSET_MS = 2 * 60 * 60 * 1000;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

let elapsed = 0;
let playing = true;
let showGrid = false;
let lastFrame = performance.now();
let currentView = 'audience';
let cameraTween = null;
let siteBuildings = null;
let motionLevel = 0;
let motionImpulse = 0;
let lastMotionEvent = 0;
let lastTemporalJump = 0;
let projectionVisibility = 0;
let weatherTimeline = null;
let windowWetness = 0;
let glassPathTracer = null;
let glassPathScene = null;
let glassPathEnvironment = null;
let glassPathMaterials = [];
let glassCameraChangedAt = performance.now();
const glassCameraMatrix = new THREE.Matrix4();
const glassProjectionMatrix = new THREE.Matrix4();
let trackSurfaceMaterial = null;
let pointerSample = null;
let povYaw = 0;
let povPitch = 0;
let povViewYaw = 0;
let povViewPitch = 0;
let povStride = 0;
let povBobAmount = 0;
let povJumpOffset = 0;
let povJumpVelocity = 0;
let povGrounded = true;
let povMotionBlur = 0;
let motionHistoryValid = false;
const povBlurDirection = new THREE.Vector2();
const povLocalPosition = new THREE.Vector3();
const povWorldPosition = new THREE.Vector3();
const povRenderedPosition = new THREE.Vector3();
const povVelocity = new THREE.Vector2();
const povDesiredVelocity = new THREE.Vector2();
const povForward = new THREE.Vector2();
const povRight = new THREE.Vector2();
const povUpAxis = new THREE.Vector3(0, 1, 0);
const movementKeys = new Set();
const rearDoors = [];
const reduceCameraMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const POV_WALK_SPEED = 1.65;
const POV_RUN_SPEED = 12.5;
const POV_JUMP_GRAVITY = 13.5;
const WEATHER_FALLBACK = {
  temperature_2m: 16.4, relative_humidity_2m: 63, precipitation: .1,
  cloud_cover: 100, wind_speed_10m: 13.8, wind_direction_10m: 303, weather_code: 51
};
let currentWeather = { ...WEATHER_FALLBACK };

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, stencil: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.setSize(canvas.clientWidth, canvas.clientHeight, false);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setClearColor(0x06100d, 1);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x17202a);
scene.fog = new THREE.FogExp2(0x20282b, 0.00125);
const camera = new THREE.PerspectiveCamera(40, canvas.clientWidth / canvas.clientHeight, 0.1, 2200);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.minDistance = 8;
controls.maxDistance = 950;
controls.maxPolarAngle = Math.PI * 0.495;
controls.target.set(-197, 7, 103);

// Walk-mode speed blur is rendered as a quarter/half-frame temporal-radial
// post effect. UI remains crisp because only the WebGL scene is processed.
let motionCurrentTarget = null;
let motionHistoryTarget = null;
const MOTION_RENDER_SCALE = .65;
const motionPostScene = new THREE.Scene();
const motionPostCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const motionBlurMaterial = new THREE.ShaderMaterial({
  uniforms: {
    currentFrame: { value: null },
    previousFrame: { value: null },
    blurStrength: { value: 0 },
    screenDirection: { value: povBlurDirection }
  },
  vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}',
  fragmentShader: `
uniform sampler2D currentFrame;
uniform sampler2D previousFrame;
uniform float blurStrength;
uniform vec2 screenDirection;
varying vec2 vUv;
void main() {
  vec3 sharp = texture2D(currentFrame, vUv).rgb;
  vec2 radial = vUv - 0.5;
  vec3 streaked = sharp * 0.16;
  for (int i = 1; i <= 8; i++) {
    float t = float(i) / 8.0;
    vec2 zoomOffset = radial * blurStrength * 0.072 * t;
    vec2 travelOffset = screenDirection * blurStrength * 0.026 * t;
    streaked += texture2D(currentFrame, clamp(vUv - zoomOffset - travelOffset, 0.0, 1.0)).rgb * 0.065;
    streaked += texture2D(previousFrame, clamp(vUv - zoomOffset * 1.35 - travelOffset * 1.8, 0.0, 1.0)).rgb * 0.04;
  }
  // Slight wavelength separation at full sprint strengthens the lens-like
  // radial streak without blurring the HTML controls and interaction prompt.
  vec2 chromaOffset = radial * blurStrength * 0.009;
  streaked.r = mix(streaked.r, texture2D(currentFrame, clamp(vUv - chromaOffset, 0.0, 1.0)).r, blurStrength * 0.32);
  streaked.b = mix(streaked.b, texture2D(currentFrame, clamp(vUv + chromaOffset, 0.0, 1.0)).b, blurStrength * 0.32);
  vec3 color = mix(sharp, streaked, smoothstep(0.0, 1.0, blurStrength));
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`,
  depthTest: false,
  depthWrite: false,
  toneMapped: false
});
const motionCopyMaterial = new THREE.ShaderMaterial({
  uniforms: { map: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}',
  fragmentShader: 'uniform sampler2D map; varying vec2 vUv; void main(){gl_FragColor=texture2D(map,vUv);}',
  depthTest: false,
  depthWrite: false,
  toneMapped: false
});
const motionPostQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), motionBlurMaterial);
const motionCopyQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), motionCopyMaterial);
motionPostScene.add(motionPostQuad);
const motionCopyScene = new THREE.Scene();
motionCopyScene.add(motionCopyQuad);
// Precompile so engaging sprint does not hitch on the first blurred frame.
renderer.compile(motionPostScene, motionPostCamera);
renderer.compile(motionCopyScene, motionPostCamera);

// Lighting is driven by a real solar calculation throughout the exhibition,
// Friday 18 September through Thursday 24 September 2026.
const hemi = new THREE.HemisphereLight(0x8fa7b5, 0x27231d, .8);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xffc083, 1.8);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -100; sun.shadow.camera.right = 100;
sun.shadow.camera.top = 100; sun.shadow.camera.bottom = -100;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 900;
scene.add(sun, sun.target);

const skyUniforms = {
  topColor: { value: new THREE.Color(0x182633) },
  horizonColor: { value: new THREE.Color(0xb46d50) },
  groundColor: { value: new THREE.Color(0x111615) },
  cloudColor: { value: new THREE.Color(0xc7cdd0) },
  cloudShadowColor: { value: new THREE.Color(0x566169) },
  cloudCover: { value: 0 },
  cloudOpacity: { value: 0 },
  weatherTime: { value: 0 },
  cloudWind: { value: new THREE.Vector2(.2, .1) }
};
// The outer glazing shader shares the calculated sky and solar state so its
// Fresnel reflection changes with viewing angle, time of day and rain.
const windowReflectionUniforms = {
  skyTop: skyUniforms.topColor,
  skyHorizon: skyUniforms.horizonColor,
  sunColor: { value: sun.color },
  sunDirection: { value: new THREE.Vector3(0, 1, 0) },
  daylight: { value: 0 },
  wetness: { value: 0 },
  time: { value: 0 }
};
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(1500, 48, 24),
  new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    vertexShader: 'varying vec3 vWorld; void main(){vWorld=(modelMatrix*vec4(position,1.0)).xyz;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: `
uniform vec3 topColor;
uniform vec3 horizonColor;
uniform vec3 groundColor;
uniform vec3 cloudColor;
uniform vec3 cloudShadowColor;
uniform float cloudCover;
uniform float cloudOpacity;
uniform float weatherTime;
uniform vec2 cloudWind;
varying vec3 vWorld;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}
float noise2d(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(hash(i),hash(i+vec2(1.0,0.0)),f.x),mix(hash(i+vec2(0.0,1.0)),hash(i+vec2(1.0,1.0)),f.x),f.y);
}
float fbm(vec2 p){float v=0.0,a=.55;for(int i=0;i<4;i++){v+=a*noise2d(p);p=p*2.03+17.17;a*=.48;}return v;}
void main(){
  vec3 direction=normalize(vWorld-cameraPosition);
  float h=direction.y;
  vec3 color=h<0.0?groundColor:mix(horizonColor,topColor,smoothstep(0.0,.62,h));
  vec2 cloudUv=direction.xz/(max(h,.08)+.32)*1.35+cloudWind*weatherTime*.006;
  float cloudNoise=fbm(cloudUv)+noise2d(cloudUv*5.4+8.3)*.16;
  float threshold=mix(1.03,.38,cloudCover);
  float cloudMask=smoothstep(threshold,threshold+.16,cloudNoise)*smoothstep(-.03,.16,h)*cloudOpacity;
  float underside=smoothstep(.35,.9,cloudNoise);
  vec3 shadedCloud=mix(cloudColor,cloudShadowColor,underside*.42+cloudCover*.18);
  color=mix(color,shadedCloud,clamp(cloudMask,0.0,.96));
  gl_FragColor=vec4(color,1.0);
}`,
    side: THREE.BackSide,
    depthWrite: false
  })
);
scene.add(sky);

// Coordinates match the official orthophoto bounding box.
const bounds = { west: 8.885, east: 8.902, south: 53.069, north: 53.078 };
const lat0 = (bounds.south + bounds.north) / 2;
const lon0 = (bounds.west + bounds.east) / 2;
const metresLon = 111320 * Math.cos(THREE.MathUtils.degToRad(lat0));
const metresLat = 111320;
const groundWidth = (bounds.east - bounds.west) * metresLon;
const groundDepth = (bounds.north - bounds.south) * metresLat;
const geoToWorld = (lon, lat) => new THREE.Vector3((lon - lon0) * metresLon, 0, (lat0 - lat) * metresLat);
const imageryTowerPosition = geoToWorld(8.89055, 53.07258);
// Official LoD2 center is 9.328 m east and 10.138 m south of the earlier aerial estimate.
const towerPosition = imageryTowerPosition.clone().add(new THREE.Vector3(9.328, 0, 10.138));
const towerRotation = THREE.MathUtils.degToRad(-21.95);
// The racecourse is not parallel to the grandstand. Measurements against the
// DOP10 inset put its visible white rails about 24–48 m northeast of the tower,
// on a 10.3° east-southeast heading.
const trackRotation = THREE.MathUtils.degToRad(-10.3);
const TRACK_NEAR_Z = -24;
const TRACK_FAR_Z = -48;
const TRACK_CENTER_Z = (TRACK_NEAR_Z + TRACK_FAR_Z) * .5;
const TRACK_WIDTH = TRACK_NEAR_Z - TRACK_FAR_Z;
const towerUtmOrigin = new THREE.Vector3(492676.423, 4.947, 5880339.965);
const officialContextRadius = 250;

// The former course is broadly level but not mathematically flat. Long, low
// undulations preserve the surveyed tower foundation while giving the field depth.
function rawTerrainHeight(x, z) {
  return Math.sin(x * .012) * .38 + Math.sin(z * .018 + .7) * .25 + Math.sin((x + z) * .032) * .09;
}
const towerTerrainDatum = rawTerrainHeight(towerPosition.x, towerPosition.z);
function terrainHeight(x, z) {
  const distanceToTower = Math.hypot(x - towerPosition.x, z - towerPosition.z);
  const foundationBlend = THREE.MathUtils.smoothstep(distanceToTower, 7, 22);
  return (rawTerrainHeight(x, z) - towerTerrainDatum) * foundationBlend;
}
function makeTerrainGeometry(width, depth, segmentsX, segmentsZ, centerX = 0, centerZ = 0) {
  const geometry = new THREE.PlaneGeometry(width, depth, segmentsX, segmentsZ);
  const positions = geometry.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const worldX = centerX + positions.getX(i);
    const worldZ = centerZ - positions.getY(i);
    positions.setZ(i, terrainHeight(worldX, worldZ));
  }
  positions.needsUpdate = true;
  geometry.computeVertexNormals();
  return geometry;
}

function solarPosition(date, latitude, longitude) {
  const rad = Math.PI / 180;
  const jd = date.getTime() / 86400000 + 2440587.5;
  const t = (jd - 2451545) / 36525;
  const l0 = (280.46646 + t * (36000.76983 + .0003032 * t)) % 360;
  const m = (357.52911 + t * (35999.05029 - .0001537 * t)) * rad;
  const eccentricity = .016708634 - t * (.000042037 + .0000001267 * t);
  const equation = Math.sin(m) * (1.914602 - t * (.004817 + .000014 * t)) + Math.sin(2 * m) * (.019993 - .000101 * t) + Math.sin(3 * m) * .000289;
  const trueLongitude = l0 + equation;
  const omega = (125.04 - 1934.136 * t) * rad;
  const lambda = (trueLongitude - .00569 - .00478 * Math.sin(omega)) * rad;
  const epsilon0 = 23 + (26 + (21.448 - t * (46.815 + t * (.00059 - t * .001813))) / 60) / 60;
  const epsilon = (epsilon0 + .00256 * Math.cos(omega)) * rad;
  const declination = Math.asin(Math.sin(epsilon) * Math.sin(lambda));
  const y = Math.tan(epsilon / 2) ** 2;
  const eqTime = 4 / rad * (y * Math.sin(2 * l0 * rad) - 2 * eccentricity * Math.sin(m) + 4 * eccentricity * y * Math.sin(m) * Math.cos(2 * l0 * rad) - .5 * y * y * Math.sin(4 * l0 * rad) - 1.25 * eccentricity * eccentricity * Math.sin(2 * m));
  let solarMinutes = (date.getUTCHours() * 60 + date.getUTCMinutes() + eqTime + 4 * longitude) % 1440;
  if (solarMinutes < 0) solarMinutes += 1440;
  const hourAngle = (solarMinutes / 4 - 180) * rad;
  const lat = latitude * rad;
  const cosZenith = Math.sin(lat) * Math.sin(declination) + Math.cos(lat) * Math.cos(declination) * Math.cos(hourAngle);
  const zenith = Math.acos(THREE.MathUtils.clamp(cosZenith, -1, 1));
  const altitude = 90 - zenith / rad;
  const azBase = Math.acos(THREE.MathUtils.clamp((Math.sin(lat) * Math.cos(zenith) - Math.sin(declination)) / (Math.cos(lat) * Math.sin(zenith)), -1, 1)) / rad;
  const azimuth = hourAngle > 0 ? (azBase + 180) % 360 : (540 - azBase) % 360;
  return { altitude, azimuth };
}

function weatherAtMinute(totalMinutes) {
  if (!weatherTimeline?.length) return { ...WEATHER_FALLBACK };
  const slot = THREE.MathUtils.clamp(totalMinutes / 360, 0, weatherTimeline.length - 1);
  const fromIndex = Math.floor(slot);
  const toIndex = Math.min(weatherTimeline.length - 1, fromIndex + 1);
  const blend = slot - fromIndex;
  const from = weatherTimeline[fromIndex], to = weatherTimeline[toIndex];
  const directionDelta = ((to.wind_direction_10m - from.wind_direction_10m + 540) % 360) - 180;
  return {
    temperature_2m: THREE.MathUtils.lerp(from.temperature_2m, to.temperature_2m, blend),
    relative_humidity_2m: THREE.MathUtils.lerp(from.relative_humidity_2m, to.relative_humidity_2m, blend),
    precipitation: THREE.MathUtils.lerp(from.precipitation, to.precipitation, blend),
    cloud_cover: THREE.MathUtils.lerp(from.cloud_cover, to.cloud_cover, blend),
    wind_speed_10m: THREE.MathUtils.lerp(from.wind_speed_10m, to.wind_speed_10m, blend),
    wind_direction_10m: (from.wind_direction_10m + directionDelta * blend + 360) % 360,
    weather_code: blend < .5 ? from.weather_code : to.weather_code
  };
}

function weatherDescription(weather) {
  if (weather.precipitation >= 4 || weather.weather_code >= 80) return 'Heavy showers';
  if (weather.precipitation >= .7) return 'Rain';
  if (weather.precipitation >= .05 || weather.weather_code >= 51) return 'Light drizzle';
  if (weather.relative_humidity_2m >= 97 && weather.wind_speed_10m < 5) return 'Mist';
  if (weather.cloud_cover >= 88) return 'Overcast';
  if (weather.cloud_cover >= 55) return 'Mostly cloudy';
  if (weather.cloud_cover >= 20) return 'Partly cloudy';
  return 'Clear';
}

function cardinalDirection(degrees) {
  const points = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return points[Math.round(degrees / 45) % 8];
}

function updateWeatherScene(weather, daylight) {
  currentWeather = weather;
  const cloud = THREE.MathUtils.clamp(weather.cloud_cover / 100, 0, 1);
  const humidity = THREE.MathUtils.clamp(weather.relative_humidity_2m / 100, 0, 1);
  const rainStrength = THREE.MathUtils.smoothstep(weather.precipitation, .03, 3.5);
  const wetness = THREE.MathUtils.clamp(rainStrength * .8 + THREE.MathUtils.smoothstep(humidity, .78, 1) * .28, 0, 1);
  windowWetness = wetness;
  windowReflectionUniforms.wetness.value = wetness;

  skyUniforms.cloudCover.value = cloud;
  skyUniforms.cloudOpacity.value = THREE.MathUtils.smoothstep(cloud, .08, .92);
  skyUniforms.cloudColor.value.set(0x59636c).lerp(new THREE.Color(0xd5dadd), daylight);
  skyUniforms.cloudShadowColor.value.set(0x1b252d).lerp(new THREE.Color(0x6b7478), daylight);
  const windFrom = THREE.MathUtils.degToRad(weather.wind_direction_10m);
  const worldWindX = -Math.sin(windFrom);
  const worldWindZ = Math.cos(windFrom);
  skyUniforms.cloudWind.value.set(worldWindX, worldWindZ).multiplyScalar(.3 + weather.wind_speed_10m / 18);

  // Overcast sky removes direct contrast but retains diffuse illumination.
  sun.intensity *= 1 - cloud * .72;
  hemi.intensity *= 1 - cloud * .14;
  hemi.color.lerp(new THREE.Color(0x9ba4a6), cloud * .38);
  skyUniforms.topColor.value.lerp(new THREE.Color(0x69777d), cloud * .3);
  skyUniforms.horizonColor.value.lerp(new THREE.Color(0x8b9494), cloud * .42);
  scene.fog.density = .00085 + humidity * .00048 + rainStrength * .00072;
  scene.fog.color.lerp(new THREE.Color(0x687273), cloud * .24 + rainStrength * .25);
  stars.material.opacity *= 1 - cloud * .9;

  ground.material.roughness = THREE.MathUtils.lerp(1, .58, wetness);
  ground.material.color.set(0x91a68a).lerp(new THREE.Color(0x526956), wetness * .52);
  detailGround.material.roughness = THREE.MathUtils.lerp(1, .55, wetness);
  detailGround.material.color.set(0x90aa84).lerp(new THREE.Color(0x4d6550), wetness * .55);
  if (trackSurfaceMaterial) {
    trackSurfaceMaterial.roughness = THREE.MathUtils.lerp(1, .62, wetness);
    trackSurfaceMaterial.color.set(0xc8d4bc).lerp(new THREE.Color(0x60745b), wetness * .5);
  }

  const localWindX = worldWindX * Math.cos(-towerRotation) + worldWindZ * Math.sin(-towerRotation);
  const localWindZ = -worldWindX * Math.sin(-towerRotation) + worldWindZ * Math.cos(-towerRotation);
  fluffyGrassUniforms.windDirection.value.set(localWindX, localWindZ).normalize();
  fluffyGrassUniforms.windStrength.value = THREE.MathUtils.clamp(weather.wind_speed_10m / 16, .12, 1.5);

  const sourceLabel = weatherTimeline ? 'EC46 outlook' : 'Loading EC46 outlook';
  weatherState.textContent = `${sourceLabel} · ${weatherDescription(weather)}`;
  weatherMetrics.textContent = `${weather.temperature_2m.toFixed(0)}°C · ${weather.precipitation.toFixed(1)} mm/6h · ${weather.wind_speed_10m.toFixed(0)} km/h ${cardinalDirection(weather.wind_direction_10m)}`;
}

async function loadWeatherOutlook() {
  try {
    const outlook = await fetch('assets/weather/bremen-ec46-2026-09-18-24.json').then(response => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    });
    weatherTimeline = outlook.data;
    weatherState.title = outlook.limitations;
    updateExhibitionTime(Number(eveningTime.value));
  } catch (error) {
    weatherState.textContent = 'Representative weather · forecast unavailable';
    weatherState.title = String(error);
  }
}

function updateExhibitionTime(totalMinutes) {
  const boundedMinutes = Math.round(THREE.MathUtils.clamp(totalMinutes, 0, EXHIBITION_END_MINUTE));
  // localDate intentionally stores Bremen wall-clock fields as UTC. The second
  // date is the real UTC instant used by the solar calculation (CEST = UTC+2).
  const localDate = new Date(EXHIBITION_START_LOCAL_MS + boundedMinutes * 60000);
  const date = new Date(localDate.getTime() - CEST_OFFSET_MS);
  const solar = solarPosition(date, 53.07258, 8.89055);
  const altitude = THREE.MathUtils.degToRad(solar.altitude);
  const azimuth = THREE.MathUtils.degToRad(solar.azimuth);
  const direction = new THREE.Vector3(Math.sin(azimuth) * Math.cos(altitude), Math.sin(altitude), -Math.cos(azimuth) * Math.cos(altitude));
  windowReflectionUniforms.sunDirection.value.copy(direction);
  sun.position.copy(towerPosition).addScaledVector(direction, 600);
  sun.target.position.copy(towerPosition).setY(4);
  sun.target.updateMatrixWorld();

  const daylight = THREE.MathUtils.smoothstep(solar.altitude, -6, 6);
  windowReflectionUniforms.daylight.value = daylight;
  const direct = THREE.MathUtils.smoothstep(solar.altitude, -.8, 5);
  const nearHorizon = 1 - THREE.MathUtils.smoothstep(Math.abs(solar.altitude), 1.5, 16);
  const twilightGate = THREE.MathUtils.smoothstep(solar.altitude, -8, 0);
  const goldenHour = nearHorizon * twilightGate;
  sun.intensity = direct * 3.1;
  sun.color.set(0xffad73).lerp(new THREE.Color(0xfff1d6), direct);
  hemi.intensity = .6 + daylight * .95;
  hemi.color.set(0x60758e).lerp(new THREE.Color(0xb7d2df), daylight);
  hemi.groundColor.set(0x1d2920).lerp(new THREE.Color(0x63745b), daylight);
  renderer.toneMappingExposure = .98 + daylight * .22;
  scene.fog.color.set(0x121b23).lerp(new THREE.Color(0x819590), daylight * .72);
  skyUniforms.topColor.value.set(0x091321).lerp(new THREE.Color(0x4d83a6), daylight);
  skyUniforms.horizonColor.value.set(0x162331).lerp(new THREE.Color(0xb8d1d8), daylight).lerp(new THREE.Color(0xe99a6d), goldenHour * .92);
  skyUniforms.groundColor.value.set(0x08100d).lerp(new THREE.Color(0x475743), daylight * .7);
  stars.material.opacity = THREE.MathUtils.smoothstep(-solar.altitude, 1, 7) * .55;
  updateWeatherScene(weatherAtMinute(boundedMinutes), daylight);
  updateProjectionVisibility(solar.altitude);
  updateGlassPathEnvironment();

  const hours = localDate.getUTCHours();
  const minutes = localDate.getUTCMinutes();
  const weekday = WEEKDAYS[localDate.getUTCDay()];
  eveningTimeLabel.textContent = `${weekday} ${localDate.getUTCDate()} Sep · ${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}`;
  eveningTimeLabel.title = `CEST · sun ${solar.altitude.toFixed(1)}° altitude / ${solar.azimuth.toFixed(0)}° azimuth · projection ${Math.round(projectionVisibility * 100)}%`;
}

const textureLoader = new THREE.TextureLoader();
const trackGrassTexture = textureLoader.load('assets/textures/racecourse-grass.jpg');
trackGrassTexture.colorSpace = THREE.SRGBColorSpace;
trackGrassTexture.wrapS = trackGrassTexture.wrapT = THREE.RepeatWrapping;
trackGrassTexture.repeat.set(30, 2.5);
trackGrassTexture.anisotropy = renderer.capabilities.getMaxAnisotropy();
const trackGrassHeight = textureLoader.load('assets/textures/racecourse-grass-height.jpg');
trackGrassHeight.wrapS = trackGrassHeight.wrapT = THREE.RepeatWrapping;
trackGrassHeight.repeat.copy(trackGrassTexture.repeat);
const trackGrassAlpha = textureLoader.load('assets/textures/racecourse-tuft-alpha.png');
const aerial = textureLoader.load(
  'assets/reference/site-orthophoto-2025.jpg',
  tex => { tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy(); loading.classList.add('done'); },
  undefined,
  () => { loading.querySelector('span').textContent = 'Aerial unavailable · using geometry'; loading.classList.add('done'); }
);
const ground = new THREE.Mesh(
  makeTerrainGeometry(groundWidth, groundDepth, 128, 96),
  new THREE.MeshStandardMaterial({ map: aerial, color: 0x91a68a, roughness: 1, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.position.y = -0.08;
ground.receiveShadow = true;
scene.add(ground);

// A second official DOP10 request provides near-source detail around the tower for audience view.
const detailBounds = { west: 8.8883, east: 8.8930, south: 53.0712, north: 53.0740 };
const detailWidth = (detailBounds.east - detailBounds.west) * metresLon;
const detailDepth = (detailBounds.north - detailBounds.south) * metresLat;
const detailCenter = geoToWorld((detailBounds.west + detailBounds.east) / 2, (detailBounds.south + detailBounds.north) / 2);
const detailTexture = textureLoader.load('assets/reference/tower-orthophoto-2025-detail.jpg', tex => { tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = renderer.capabilities.getMaxAnisotropy(); });
const detailGround = new THREE.Mesh(
  makeTerrainGeometry(detailWidth, detailDepth, 96, 64, detailCenter.x, detailCenter.z),
  new THREE.MeshStandardMaterial({ map: detailTexture, color: 0x90aa84, roughness: 1, metalness: 0 })
);
detailGround.rotation.x = -Math.PI / 2;
detailGround.position.set(detailCenter.x, -0.045, detailCenter.z);
scene.add(detailGround);

// Subtle raised boundary makes the georeferenced map legible in site view.
const groundEdge = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(groundWidth, 1.2, groundDepth)),
  new THREE.LineBasicMaterial({ color: 0x75847a, transparent: true, opacity: 0.25 })
);
groundEdge.position.y = -0.65;
scene.add(groundEdge);

function makeStars() {
  const positions = [];
  for (let i = 0; i < 650; i++) {
    const r = 650 + Math.random() * 450;
    const a = Math.random() * Math.PI * 2;
    positions.push(Math.cos(a) * r, 120 + Math.random() * 500, Math.sin(a) * r);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const stars = new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0xdde6e1, size: 1.1, transparent: true, opacity: 0, sizeAttenuation: true, depthWrite: false }));
  scene.add(stars);
  return stars;
}
const stars = makeStars();

function makeRainField() {
  const count = window.matchMedia('(max-width: 650px)').matches ? 450 : 1100;
  const positions = new Float32Array(count * 6);
  const drops = [];
  for (let i = 0; i < count; i++) {
    drops.push({
      x: THREE.MathUtils.lerp(-52, 52, seededRandom(i, 31)),
      y: THREE.MathUtils.lerp(0, 38, seededRandom(i, 32)),
      z: THREE.MathUtils.lerp(-42, 42, seededRandom(i, 33)),
      length: THREE.MathUtils.lerp(.35, 1.05, seededRandom(i, 34))
    });
  }
  const geometry = new THREE.BufferGeometry();
  const position = new THREE.BufferAttribute(positions, 3);
  position.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', position);
  const material = new THREE.LineBasicMaterial({ color: 0xaec8d4, transparent: true, opacity: 0, depthWrite: false });
  const mesh = new THREE.LineSegments(geometry, material);
  mesh.name = 'Timeline-driven rain';
  mesh.visible = false;
  mesh.frustumCulled = false;
  scene.add(mesh);
  return { mesh, material, position, drops };
}
const rainField = makeRainField();

function updateRain(delta) {
  const strength = THREE.MathUtils.smoothstep(currentWeather.precipitation, .03, 3.5);
  rainField.mesh.visible = strength > .01 && camera.position.y < 80;
  if (!rainField.mesh.visible) return;
  rainField.material.opacity = .12 + strength * .34;
  rainField.mesh.position.set(camera.position.x, 0, camera.position.z);
  const windFrom = THREE.MathUtils.degToRad(currentWeather.wind_direction_10m);
  const driftX = -Math.sin(windFrom) * currentWeather.wind_speed_10m / 3.6 * .16;
  const driftZ = Math.cos(windFrom) * currentWeather.wind_speed_10m / 3.6 * .16;
  const fallSpeed = 13 + strength * 11;
  const values = rainField.position.array;
  rainField.drops.forEach((drop, index) => {
    drop.y -= fallSpeed * delta;
    drop.x += driftX * delta;
    drop.z += driftZ * delta;
    if (drop.y < -.5) {
      drop.y += 39;
      drop.x = THREE.MathUtils.lerp(-52, 52, seededRandom(index + Math.floor(performance.now() * .001), 35));
      drop.z = THREE.MathUtils.lerp(-42, 42, seededRandom(index + Math.floor(performance.now() * .001), 36));
    }
    if (drop.x < -55) drop.x += 110; else if (drop.x > 55) drop.x -= 110;
    if (drop.z < -45) drop.z += 90; else if (drop.z > 45) drop.z -= 90;
    const offset = index * 6;
    values[offset] = drop.x; values[offset + 1] = drop.y; values[offset + 2] = drop.z;
    values[offset + 3] = drop.x - driftX * .08;
    values[offset + 4] = drop.y + drop.length;
    values[offset + 5] = drop.z - driftZ * .08;
  });
  rainField.position.needsUpdate = true;
}

async function loadBuildings() {
  try {
    const data = await fetch('assets/site-buildings.json').then(r => r.json());
    const geometries = [];
    for (const feature of data.features) {
      const cx = feature.ring.reduce((s, p) => s + p[0], 0) / feature.ring.length;
      const cz = feature.ring.reduce((s, p) => s + p[1], 0) / feature.ring.length;
      // Official LoD2 geometry replaces OSM proxies around the tower. OSM is
      // retained outside this radius to provide lightweight distant context.
      if (Math.hypot(cx - towerPosition.x, cz - towerPosition.z) <= officialContextRadius) continue;
      const shape = new THREE.Shape();
      feature.ring.forEach(([x, z], i) => i ? shape.lineTo(x, -z) : shape.moveTo(x, -z));
      shape.closePath();
      const geometry = new THREE.ExtrudeGeometry(shape, { depth: feature.height, bevelEnabled: false, curveSegments: 1 });
      geometry.rotateX(-Math.PI / 2);
      geometries.push(geometry);
    }
    const merged = mergeGeometries(geometries, false);
    geometries.forEach(g => g.dispose());
    siteBuildings = new THREE.Mesh(merged, new THREE.MeshStandardMaterial({ color: 0x303b35, roughness: 1, metalness: 0, transparent: true, opacity: 0.92 }));
    siteBuildings.receiveShadow = true;
    scene.add(siteBuildings);
  } catch (error) {
    console.warn('OSM context could not be loaded:', error);
  }
}
loadBuildings();

// Current official Bremen LoD2 buildings within 250 m of the tower. The model
// preserves measured footprints, roof forms and elevations from the March 2026
// CityGML release; its origin comes from the generated metadata JSON.
let officialContext = null;
new GLTFLoader().load('assets/models/commentator-tower-context-lod2.glb', gltf => {
  officialContext = gltf.scene;
  officialContext.name = 'Official Bremen LoD2 tower surroundings';
  const contextUtmOrigin = new THREE.Vector3(492645.793, 2.88, 5880324.5875);
  officialContext.position.set(
    towerPosition.x + contextUtmOrigin.x - towerUtmOrigin.x,
    towerPosition.y + contextUtmOrigin.y - towerUtmOrigin.y,
    towerPosition.z - contextUtmOrigin.z + towerUtmOrigin.z
  );
  officialContext.traverse(object => {
    if (!object.isMesh) return;
    object.castShadow = true;
    object.receiveShadow = true;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach(material => {
      if (material.name.includes('Roof')) material.color.set(0x414b46);
      else if (material.name.includes('Ground') || material.name.includes('Base')) material.color.set(0x303936);
      else material.color.set(0x838c86);
      material.roughness = .94;
    });
  });
  scene.add(officialContext);
}, undefined, error => console.warn('Official LoD2 site context could not be loaded; using distant OSM context only.', error));

function mat(color, options = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: options.roughness ?? 0.78, metalness: options.metalness ?? 0.02, transparent: options.transparent || false, opacity: options.opacity ?? 1, side: options.side ?? THREE.FrontSide });
}
function box(parent, size, position, material, rotation = null) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...position);
  if (rotation) mesh.rotation.set(...rotation);
  mesh.castShadow = true; mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

// Image-derived reconstruction: a compact enclosed four-level box with a flat roof
// and paired horizontal windows, matching the three available oblique aerial views.
const tower = new THREE.Group();
tower.position.copy(towerPosition);
tower.rotation.y = towerRotation;
scene.add(tower);
// The September 2026 ground photograph shows a heavily weathered, cool-grey
// shell rather than the clean white mass implied by LoD2. Small procedural maps
// preserve that patina at every distance without adding another image download.
function makeFacadeFinish(kind = 'render') {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  const image = context.createImageData(size, size);
  const masonry = kind === 'masonry';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const index = (y * size + x) * 4;
      const grain = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      const noise = (grain - Math.floor(grain) - .5) * (masonry ? 9 : 13);
      const streak = Math.sin(x * .19 + Math.sin(x * .047) * 3.1) * 4 * Math.pow(y / size, 1.7);
      const damp = Math.max(0, (y / size - .78) / .22) * (masonry ? 23 : 31);
      const base = masonry ? 194 : 185;
      image.data[index] = THREE.MathUtils.clamp(base + noise - damp - streak * .35, 0, 255);
      image.data[index + 1] = THREE.MathUtils.clamp(base + 2 + noise - damp - streak * .2, 0, 255);
      image.data[index + 2] = THREE.MathUtils.clamp(base - 1 + noise - damp, 0, 255);
      image.data[index + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  if (masonry) {
    context.strokeStyle = 'rgba(72,78,75,.38)';
    context.lineWidth = 2;
    const course = 32;
    for (let y = course; y < size; y += course) {
      context.beginPath(); context.moveTo(0, y); context.lineTo(size, y); context.stroke();
      const offset = (y / course) % 2 ? 0 : 43;
      for (let x = offset; x < size; x += 86) {
        context.beginPath(); context.moveTo(x, y - course); context.lineTo(x, y); context.stroke();
      }
    }
  } else {
    const gradient = context.createLinearGradient(0, 0, 0, size);
    gradient.addColorStop(0, 'rgba(255,255,255,.07)');
    gradient.addColorStop(.68, 'rgba(75,84,80,0)');
    gradient.addColorStop(1, 'rgba(41,51,46,.18)');
    context.fillStyle = gradient; context.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
}
const renderedConcreteMap = makeFacadeFinish();
const masonryConcreteMap = makeFacadeFinish('masonry');
const concrete = mat(0xd0d2cc, { roughness: .96, metalness: 0 });
concrete.map = renderedConcreteMap;
const concreteDark = mat(0x8e9690, { roughness: .98, metalness: 0 });
concreteDark.map = renderedConcreteMap;
const masonryConcrete = mat(0xd1d2cb, { roughness: .98, metalness: 0 });
masonryConcrete.map = masonryConcreteMap;
const steel = mat(0x363e3b, { metalness: 0.52, roughness: 0.34 });
const agedGalvanized = mat(0x87918e, { metalness: .68, roughness: .48 });
const shutterMaterial = mat(0x252c2b, { metalness: .35, roughness: .54 });
const glass = new THREE.MeshPhysicalMaterial({
  color: 0x9bb8b4, metalness: 0, roughness: .1, transmission: .86,
  thickness: .008, ior: 1.5, attenuationColor: new THREE.Color(0x6f9690),
  attenuationDistance: 1.4, specularIntensity: 1, specularColor: new THREE.Color(0xe9ffff),
  opacity: 1, side: THREE.DoubleSide, depthWrite: false
});

// LoD2 supplies authoritative massing but no openings. These restrained window
// runs are aligned to the named OSM footprints and the track-facing façades
// visible in aerial-02/04, restoring scale without inventing interior geometry.
const venueFacadeDetails = new THREE.Group();
venueFacadeDetails.name = 'Photo-aligned hotel and grandstand glazing';
scene.add(venueFacadeDetails);
const venueGlass = new THREE.MeshPhysicalMaterial({ color: 0x162326, emissive: 0x0b1112, emissiveIntensity: .12, roughness: .28, metalness: .08, transmission: .03, transparent: true, opacity: .84 });
function addWindowRun(start, end, rows, columns, windowHeight) {
  const dx = end.x - start.x, dz = end.y - start.y;
  const length = Math.hypot(dx, dz);
  const angle = -Math.atan2(dz, dx);
  const normalX = dz / length, normalZ = -dx / length;
  const geometry = new THREE.BoxGeometry(length / columns * .62, windowHeight, .075);
  const windows = new THREE.InstancedMesh(geometry, venueGlass, rows.length * columns);
  const dummy = new THREE.Object3D();
  let index = 0;
  for (const y of rows) {
    for (let column = 0; column < columns; column++) {
      const t = (column + .5) / columns;
      dummy.position.set(
        THREE.MathUtils.lerp(start.x, end.x, t) + normalX * .1,
        y,
        THREE.MathUtils.lerp(start.y, end.y, t) + normalZ * .1
      );
      dummy.rotation.set(0, angle, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      windows.setMatrixAt(index++, dummy.matrix);
    }
  }
  windows.instanceMatrix.needsUpdate = true;
  windows.receiveShadow = true;
  venueFacadeDetails.add(windows);
}
// The hotel frontage steps in plan and section, so each run follows an actual
// long LoD2 wall rather than flattening the complex into one invented plane.
addWindowRun(new THREE.Vector2(-273.528, 68.486), new THREE.Vector2(-238.501, 82.325), [1.5, 4.45], 14, 1.15);
addWindowRun(new THREE.Vector2(-277.898, 79.521), new THREE.Vector2(-215.993, 104.353), [8.1, 10.8, 13.5], 25, 1.15);
addWindowRun(new THREE.Vector2(-205.072, 99.972), new THREE.Vector2(-190.951, 105.55), [1.5, 4.35], 6, 1.15);
addWindowRun(new THREE.Vector2(-183.109, 113.121), new THREE.Vector2(-128.959, 134.464), [3.05, 5.55], 24, 1.2);

const towerWidth = 6.5;
const towerDepth = 4.6;
const towerHeight = 13.127;
const windowRows = [5.8, 8.65, 11.65];

// HfK's public loan list only says “Acer 6517”. H6517ST is the provisional
// exact variant because its 0.50:1 lens is the only member of that family that
// can cover the measured 5.97 m bands within the tower's ~4.5 m shell depth.
// Confirm the suffix on the loan unit before production.
const PROJECTOR_PROFILE = {
  model: 'Acer H6517ST (provisional HfK loan profile)',
  ansiLumens: 3000,
  nativeAspect: 16 / 9,
  throwRatio: .5,
  contrast: 10000,
  agedLampFactor: .78,
  illuminationUniformity: .85,
  filmEfficiency: .42,
  filmReflectance: .18,
  glassTransmission: .82,
  screenGain: .9
};
function calibratedFloorSpec(spec) {
  const fullFrameHeight = spec.width / PROJECTOR_PROFILE.nativeAspect;
  const fullFrameArea = spec.width * fullFrameHeight;
  const deliveredLumens = PROJECTOR_PROFILE.ansiLumens * PROJECTOR_PROFILE.agedLampFactor *
    PROJECTOR_PROFILE.illuminationUniformity * PROJECTOR_PROFILE.filmEfficiency *
    PROJECTOR_PROFILE.glassTransmission;
  return {
    ...spec,
    fullFrameHeight,
    throwDistance: spec.width * PROJECTOR_PROFILE.throwRatio,
    screenLuminance: deliveredLumens * PROJECTOR_PROFILE.screenGain / (Math.PI * fullFrameArea)
  };
}
// Perspective measurements from commentator-tower-ground-reference.png, scaled
// by the official 6.526 m façade width. Accuracy is approximately ±0.15 m.
const floorSpecs = [
  { width: 5.97, height: 1.14, x: 0, y: windowRows[0] },
  { width: 5.97, height: 1.18, x: 0, y: windowRows[1] },
  // Local -X appears on the right when the track-facing façade is viewed.
  { width: 2.63, height: 1.40, x: -1.40, y: windowRows[2] }
].map(calibratedFloorSpec);

const REAR_STAIR_CENTER = new THREE.Vector2(1.82, 3.48);
const REAR_STAIR_LEVELS = [.18, 4.27, 7.14, 10.08, 12.72];
const TOWER_STORY_FLOORS = [4.34, 7.22, 10.16];
const REAR_STAIR_INNER_RADIUS = .14;
const REAR_STAIR_OUTER_RADIUS = 1.18;
const REAR_STAIR_START_ANGLE = -Math.PI * .5;
const PHOTO_STAIR_CENTER_X = 4.0;
const PHOTO_STAIR_LOWER_Z = -3.05;
const PHOTO_STAIR_UPPER_Z = 2.07;
const PHOTO_STAIR_RISE = 4.02;
const PHOTO_STAIR_STEP_COUNT = 24;
const PHOTO_STAIR_WIDTH = .92;
const PHOTO_STAIR_LANDING_Y = 4.23;
const shellApertureMaterial = new THREE.MeshBasicMaterial({
  colorWrite: false,
  depthWrite: false,
  depthTest: false,
  side: THREE.DoubleSide,
  stencilWrite: true,
  stencilRef: 1,
  stencilFunc: THREE.AlwaysStencilFunc,
  stencilFail: THREE.KeepStencilOp,
  stencilZFail: THREE.KeepStencilOp,
  stencilZPass: THREE.ReplaceStencilOp
});

// External galvanized spiral stair on the rear (+Z) elevation. Every flight
// makes one complete turn between structural levels, so each tread sequence
// arrives exactly at its landing and rear access door.
function makeRearSpiralStair() {
  const stair = new THREE.Group();
  stair.name = 'Rear spiral staircase and operable access doors';
  const center = new THREE.Vector3(REAR_STAIR_CENTER.x, 0, REAR_STAIR_CENTER.y);
  const topY = REAR_STAIR_LEVELS.at(-1);
  const outerRadius = REAR_STAIR_OUTER_RADIUS;
  const innerRadius = REAR_STAIR_INNER_RADIUS;
  const treadCenterRadius = (outerRadius + innerRadius) * .5;
  const treadLength = outerRadius - innerRadius;
  const stairSteel = mat(0x747d79, { metalness: .68, roughness: .42 });
  const stairDarkSteel = mat(0x38413e, { metalness: .74, roughness: .36 });
  const landingMaterial = mat(0x69736f, { metalness: .58, roughness: .5 });
  const rearDoorGlass = new THREE.MeshPhysicalMaterial({
    color: 0xe8f2ef, roughness: .07, transmission: .94, thickness: .01,
    ior: 1.5, transparent: true, opacity: .2, depthWrite: false
  });
  const railPoints = [];
  const outerStringerPoints = [];
  const innerStringerPoints = [];
  const treadSamples = [];

  // Variable step counts maintain a near-constant riser while preserving one
  // full turn per floor despite the unequal floor-to-floor dimensions.
  for (let segment = 0; segment < REAR_STAIR_LEVELS.length - 1; segment++) {
    const fromY = REAR_STAIR_LEVELS[segment];
    const toY = REAR_STAIR_LEVELS[segment + 1];
    const segmentSteps = Math.max(12, Math.round((toY - fromY) / .17));
    for (let step = 0; step < segmentSteps; step++) {
      const progress = step / segmentSteps;
      treadSamples.push({
        y: THREE.MathUtils.lerp(fromY, toY, progress),
        angle: REAR_STAIR_START_ANGLE + (segment + progress) * Math.PI * 2
      });
    }
  }
  treadSamples.push({
    y: topY,
    angle: REAR_STAIR_START_ANGLE + (REAR_STAIR_LEVELS.length - 1) * Math.PI * 2
  });

  const post = new THREE.Mesh(new THREE.CylinderGeometry(.085, .085, topY + .25, 14), stairDarkSteel);
  post.position.set(center.x, (topY + .25) * .5, center.z);
  post.castShadow = true; post.receiveShadow = true;
  stair.add(post);

  treadSamples.forEach(({ y, angle }, index) => {
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const tread = box(
      stair,
      [treadLength, .065, .34],
      [center.x + cos * treadCenterRadius, y, center.z + sin * treadCenterRadius],
      stairSteel,
      [0, -angle, 0]
    );
    tread.name = `Spiral tread ${index + 1}`;
    railPoints.push(new THREE.Vector3(center.x + cos * outerRadius, y + .96, center.z + sin * outerRadius));
    outerStringerPoints.push(new THREE.Vector3(center.x + cos * (outerRadius - .08), y - .1, center.z + sin * (outerRadius - .08)));
    innerStringerPoints.push(new THREE.Vector3(center.x + cos * (innerRadius + .08), y - .09, center.z + sin * (innerRadius + .08)));
    if (index % 3 === 0) {
      const baluster = new THREE.Mesh(new THREE.CylinderGeometry(.025, .025, .96, 8), stairDarkSteel);
      baluster.position.set(center.x + cos * outerRadius, y + .48, center.z + sin * outerRadius);
      baluster.castShadow = true;
      stair.add(baluster);
    }
  });

  function addHelix(points, radius, material) {
    const curve = new THREE.CatmullRomCurve3(points);
    const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, points.length * 3, radius, 7, false), material);
    tube.castShadow = true; tube.receiveShadow = true;
    stair.add(tube);
  }
  addHelix(railPoints, .038, stairDarkSteel);
  addHelix(outerStringerPoints, .045, stairDarkSteel);
  addHelix(innerStringerPoints, .035, stairDarkSteel);

  REAR_STAIR_LEVELS.forEach((level, index) => {
    box(stair, [2.18, .11, .8], [center.x, level, 2.72], landingMaterial);
    if (index > 0 && index < REAR_STAIR_LEVELS.length - 1) {
      const doorwayBottom = level + .055;
      const aperture = new THREE.Mesh(new THREE.PlaneGeometry(1.04, 1.96), shellApertureMaterial);
      aperture.position.set(center.x, doorwayBottom + .98, 2.325);
      aperture.renderOrder = -100;
      stair.add(aperture);

      // Static frame remains in the façade while the glazed leaf rotates about
      // its left hinge and swings outward over the landing.
      for (const frameX of [center.x - .55, center.x + .55]) {
        box(stair, [.065, 2.02, .09], [frameX, doorwayBottom + 1.01, 2.34], stairDarkSteel);
      }
      box(stair, [1.16, .065, .09], [center.x, doorwayBottom + 2.02, 2.34], stairDarkSteel);

      const door = new THREE.Group();
      door.name = `Operable rear door floor ${index}`;
      door.position.set(center.x - .51, doorwayBottom, 2.37);
      box(door, [.065, 1.94, .065], [.032, .97, 0], stairDarkSteel);
      box(door, [.065, 1.94, .065], [.988, .97, 0], stairDarkSteel);
      box(door, [1.02, .065, .065], [.51, 1.907, 0], stairDarkSteel);
      box(door, [1.02, .065, .065], [.51, .033, 0], stairDarkSteel);
      box(door, [1.02, .09, .065], [.51, .67, 0], stairDarkSteel);
      box(door, [.89, .56, .045], [.51, .34, 0], stairSteel);
      box(door, [.86, 1.12, .035], [.51, 1.27, 0], rearDoorGlass);
      const handle = new THREE.Mesh(new THREE.SphereGeometry(.045, 10, 8), stairDarkSteel);
      handle.position.set(.88, .92, .075);
      door.add(handle);
      stair.add(door);
      rearDoors.push({ group: door, level: doorwayBottom, centerX: center.x, open: false, targetAngle: 0 });
    }
  });

  for (const x of [center.x - .96, center.x + .96]) {
    const support = new THREE.Mesh(new THREE.CylinderGeometry(.045, .055, topY, 10), stairDarkSteel);
    support.position.set(x, topY * .5, 2.72);
    support.castShadow = true;
    stair.add(support);
  }

  tower.add(stair);
  return stair;
}
const rearSpiralStair = makeRearSpiralStair();
const manualShell = new THREE.Group();
tower.add(manualShell);
// Solid rear and side shell used only for the explanatory interior cutaway.
const cutawayParts = [];
box(manualShell, [towerWidth, 1.05, towerDepth], [0, .525, 0], concreteDark);
box(manualShell, [towerWidth, towerHeight, .3], [0, towerHeight / 2, 2.15], concrete);
box(manualShell, [.36, towerHeight, towerDepth], [-3.07, towerHeight / 2, 0], concrete);
cutawayParts.push(box(manualShell, [.36, towerHeight, towerDepth], [3.07, towerHeight / 2, 0], concrete));
// Front façade: heavy white perimeter, central pier and horizontal wall bands around openings.
box(manualShell, [.46, towerHeight, .32], [-3.04, towerHeight / 2, -2.15], concrete);
box(manualShell, [.46, towerHeight, .32], [3.04, towerHeight / 2, -2.15], concrete);
const bandRanges = [[0,4.95],[6.58,7.78],[9.48,10.88],[12.38,towerHeight]];
for (const [from, to] of bandRanges) box(manualShell, [5.65, to - from, .32], [0, (from + to) / 2, -2.15], concrete);
box(manualShell, [6.72, .3, 4.82], [0, 12.9, 0], concrete);
for (const y of windowRows) {
  cutawayParts.push(box(manualShell, [.08, 1.2, 1.55], [3.27, y, -.6], glass));
  box(manualShell, [.08, 1.2, 1.55], [-3.27, y, -.6], glass);
}

// Load the authoritative Bremen LoD2 outer shell. The hand-built shell remains only
// as a removable cutaway because CityGML does not contain windows or the interior.
let officialShell = null;
new GLTFLoader().load('assets/models/commentator-tower-lod2.glb', gltf => {
  officialShell = gltf.scene;
  officialShell.name = 'Official Bremen LoD2 commentator tower';
  officialShell.position.copy(towerPosition);
  officialShell.traverse(object => {
    if (!object.isMesh) return;
    object.castShadow = true;
    object.receiveShadow = true;
    // The LoD2 mesh has no modeled openings. Window masks write stencil 1;
    // rejecting those pixels on the shell creates real apertures through which
    // the room geometry can be seen.
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    materials.forEach(material => {
      material.side = THREE.DoubleSide;
      if (material.name.includes('Wall')) {
        material.color.set(0xb8bcb7);
        material.roughness = .96;
      } else if (material.name.includes('Roof')) {
        material.color.set(0x68716e);
        material.roughness = .72;
        material.metalness = .18;
      }
      material.stencilWrite = true;
      material.stencilRef = 1;
      material.stencilFunc = THREE.NotEqualStencilFunc;
      material.stencilFail = THREE.KeepStencilOp;
      material.stencilZFail = THREE.KeepStencilOp;
      material.stencilZPass = THREE.KeepStencilOp;
    });
  });
  officialShell.visible = currentView !== 'projector';
  manualShell.visible = currentView === 'projector';
  scene.add(officialShell);
}, undefined, error => console.warn('Official tower GLB could not be loaded; using cutaway proxy.', error));

// Ground photograph details layered at official LoD2 scale: arched base, deep
// balcony/parapet bands, panoramic glazing and the asymmetric top window.
const facadeDetails = new THREE.Group();
tower.add(facadeDetails);
// Physical pane under the projection film. Three.js recommends transmission,
// IOR and thickness rather than lowering opacity for glass, preserving the
// strong grazing-angle reflection of a highly transmissive surface.
const darkGlass = new THREE.MeshPhysicalMaterial({
  color: 0xf1f8f6, metalness: 0, roughness: .045, transmission: .98,
  thickness: .012, ior: 1.52, attenuationColor: new THREE.Color(0xe7f3ef),
  attenuationDistance: 20, specularIntensity: 1, specularColor: new THREE.Color(0xf4ffff),
  transparent: true, opacity: .1, side: THREE.DoubleSide, depthWrite: false
});
function facadePlane(width, height, x, y, material, z = -2.37) {
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  pane.position.set(x, y, z); pane.rotation.y = Math.PI; facadeDetails.add(pane); return pane;
}

// A lightweight outer coating supplies the view-dependent sky/sun reflection
// that screen-space transmission alone cannot show against the dark interior.
// Fine streaks become more visible in rain without obscuring the projected film.
const glassReflectionMaterial = new THREE.ShaderMaterial({
  uniforms: windowReflectionUniforms,
  vertexShader: `
varying vec2 vGlassUv;
varying vec3 vGlassWorldPosition;
varying vec3 vGlassWorldNormal;
void main() {
  vGlassUv = uv;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vGlassWorldPosition = worldPosition.xyz;
  vGlassWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}`,
  fragmentShader: `
uniform vec3 skyTop;
uniform vec3 skyHorizon;
uniform vec3 sunColor;
uniform vec3 sunDirection;
uniform float daylight;
uniform float wetness;
uniform float time;
varying vec2 vGlassUv;
varying vec3 vGlassWorldPosition;
varying vec3 vGlassWorldNormal;
float hash21(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
void main() {
  vec3 viewDirection = normalize(cameraPosition - vGlassWorldPosition);
  vec3 glassNormal = normalize(vGlassWorldNormal);
  if (!gl_FrontFacing) glassNormal *= -1.0;
  float facing = abs(dot(glassNormal, viewDirection));
  float fresnel = 0.035 + 0.34 * pow(1.0 - facing, 5.0);
  vec3 reflectedDirection = reflect(-viewDirection, glassNormal);
  float skyAmount = smoothstep(-0.12, 0.62, reflectedDirection.y);
  vec3 reflection = mix(skyHorizon, skyTop, skyAmount);
  reflection *= mix(0.82, 1.08, smoothstep(0.04, 0.96, vGlassUv.y));
  float sunGlint = pow(max(dot(reflectedDirection, normalize(sunDirection)), 0.0), 180.0);
  float narrowStreak = smoothstep(0.975, 1.0, sin(vGlassUv.x * 115.0 + hash21(vec2(floor(vGlassUv.x * 34.0), 2.0)) * 6.2831) * 0.5 + 0.5);
  float settling = hash21(floor(vGlassUv * vec2(90.0, 28.0)));
  float rainTrace = narrowStreak * smoothstep(0.67, 1.0, settling) * wetness;
  float coatingVariation = mix(0.92, 1.08, hash21(floor(vGlassUv * vec2(180.0, 48.0)) + floor(time * 0.15)));
  float baseReflection = mix(0.018, 0.06, daylight);
  float alpha = (baseReflection + fresnel * mix(0.45, 0.9, daylight) + sunGlint * 0.7 + rainTrace * 0.11) * coatingVariation;
  gl_FragColor = vec4(reflection + sunColor * sunGlint * 1.6 + vec3(rainTrace * 0.12), clamp(alpha, 0.0, 0.72));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  transparent: true,
  depthWrite: false,
  side: THREE.DoubleSide,
  toneMapped: true
});

// Three window bands visible in the supplied track-side photograph.
const towerWindowPanes = floorSpecs.map(spec =>
  // The physical pane is the outermost layer; diffusion film sits just inside.
  facadePlane(spec.width, spec.height, spec.x, spec.y, darkGlass, -2.47)
);
towerWindowPanes.forEach(pane => { pane.renderOrder = 1; });

// The official LoD2 shell contains no window holes. Invisible front-facing
// stencil masks cut only its window pixels, revealing the integrated rooms.
const windowApertures = floorSpecs.map(spec => {
  const aperture = facadePlane(spec.width - .06, spec.height - .05, spec.x, spec.y, shellApertureMaterial, -2.43);
  aperture.renderOrder = -100;
  return aperture;
});

const roomWall = mat(0x343b38, { roughness: .94, metalness: 0 });
const roomFloor = mat(0x222927, { roughness: .82, metalness: .04 });
const roomFurniture = mat(0x171d1b, { roughness: .62, metalness: .18 });
const monitorGlass = new THREE.MeshStandardMaterial({
  color: 0x182724, emissive: 0x6ba993, emissiveIntensity: .55, roughness: .24, metalness: .08
});
const ceilingLightMaterial = new THREE.MeshStandardMaterial({
  color: 0xe5e1d3, emissive: 0xfff1cf, emissiveIntensity: 1.3, roughness: .7
});
function makeIntegratedTowerInterior() {
  const interior = new THREE.Group();
  interior.name = 'Integrated commentator tower interior';

  // One continuous interior envelope follows the tower shell. Floor slabs use
  // the same elevations as the exterior balcony bands, rather than wrapping a
  // separate little box around every window opening.
  const width = 5.94;
  // Keep every structural surface behind the real façade plane. The previous
  // front edge protruded through the shell and read as boxes on the elevation.
  const frontZ = -2.08;
  const backZ = 2.08;
  const depth = backZ - frontZ;
  const centerZ = (frontZ + backZ) * .5;
  const slabLevels = [4.27, 7.14, 10.08, 12.78];
  const storyFloors = TOWER_STORY_FLOORS;
  const storyCeilings = [7.05, 9.99, 12.69];
  const envelopeBottom = slabLevels[0];
  const envelopeTop = slabLevels[3];
  const envelopeHeight = envelopeTop - envelopeBottom;

  box(interior, [.08, envelopeHeight, depth], [-width * .5, (envelopeBottom + envelopeTop) * .5, centerZ], roomWall);
  box(interior, [.08, envelopeHeight, depth], [width * .5, (envelopeBottom + envelopeTop) * .5, centerZ], roomWall);
  // Screen-space stencil apertures also affect farther shell fragments along
  // the same camera ray. A segmented inner rear wall prevents a front window
  // from revealing the tower's outside/back face while retaining real openings
  // at the three rear stair doors.
  const rearDoorLeft = REAR_STAIR_CENTER.x - .55;
  const rearDoorRight = REAR_STAIR_CENTER.x + .55;
  const roomLeft = -width * .5;
  const roomRight = width * .5;
  storyFloors.forEach((floorY, floor) => {
    const ceilingY = storyCeilings[floor];
    const leftWidth = rearDoorLeft - roomLeft;
    const rightWidth = roomRight - rearDoorRight;
    box(interior, [leftWidth, ceilingY - floorY, .08], [(roomLeft + rearDoorLeft) * .5, (floorY + ceilingY) * .5, backZ], roomWall);
    box(interior, [rightWidth, ceilingY - floorY, .08], [(rearDoorRight + roomRight) * .5, (floorY + ceilingY) * .5, backZ], roomWall);
    const headerBottom = floorY + 2.04;
    if (ceilingY > headerBottom) box(interior, [1.1, ceilingY - headerBottom, .08], [REAR_STAIR_CENTER.x, (headerBottom + ceilingY) * .5, backZ], roomWall);
  });
  slabLevels.forEach(level => box(interior, [width, .13, depth], [0, level, centerZ], roomFloor));

  floorSpecs.forEach((spec, floor) => {
    const floorY = storyFloors[floor];
    const ceilingY = storyCeilings[floor];
    const deskWidth = Math.min(spec.width * .7, floor === 2 ? 1.9 : 4.25);
    const deskX = spec.x;

    // Furniture is placed at normal room heights measured from the shared
    // structural slab, so it no longer floats relative to the façade opening.
    box(interior, [deskWidth, .08, .64], [deskX, floorY + .74, -.28], roomFurniture);
    for (const legX of [deskX - deskWidth * .43, deskX + deskWidth * .43]) {
      box(interior, [.07, .72, .48], [legX, floorY + .36, -.28], roomFurniture);
    }

    const monitorCount = floor === 2 ? 2 : 4;
    for (let i = 0; i < monitorCount; i++) {
      const t = (i + .5) / monitorCount;
      const monitorX = deskX - deskWidth * .5 + deskWidth * t;
      box(interior, [.38, .28, .04], [monitorX, floorY + 1.12, -.23], monitorGlass);
      box(interior, [.035, .2, .035], [monitorX, floorY + .91, -.17], roomFurniture);
    }

    // Rear console and ceiling strip reinforce the full room depth while
    // remaining subordinate to the projected image.
    box(interior, [Math.min(width * .38, deskWidth), .07, .5], [deskX * .35, floorY + .71, .64], roomFurniture);
    box(interior, [Math.min(2.7, deskWidth * .75), .035, .13], [deskX, ceilingY - .06, -.35], ceilingLightMaterial);
    const roomLight = new THREE.PointLight(0xffedc9, floor === 2 ? 1.15 : .82, 4.4, 2);
    roomLight.position.set(deskX, ceilingY - .18, -.22);
    interior.add(roomLight);
  });

  tower.add(interior);
  return interior;
}
const visibleInterior = makeIntegratedTowerInterior();
// Photograph-matched block parapets, projecting balcony noses and black drip
// lines make each storey read as a separate, slightly cantilevered volume.
for (const y of [4.67, 7.55]) box(facadeDetails, [6.48, .7, .4], [0, y, -2.22], masonryConcrete);
box(facadeDetails, [6.48, .7, .4], [0, 10.48, -2.22], concrete);
for (const y of [4.25, 7.14, 10.08]) {
  box(facadeDetails, [6.98, .17, 4.82], [0, y, 0], concreteDark);
  box(facadeDetails, [6.92, .045, .08], [0, y - .105, -2.49], shutterMaterial);
}

// The top is a deep corrugated-metal hood in the new close photograph, not a
// plain concrete slab. A dark soffit and fine standing ribs retain its profile
// in silhouette and in grazing evening light.
box(facadeDetails, [7.36, .68, 4.96], [0, 12.76, 0], agedGalvanized);
box(facadeDetails, [7.38, .09, 4.98], [0, 12.39, 0], shutterMaterial);
for (let index = 0; index <= 52; index++) {
  const x = THREE.MathUtils.lerp(-3.63, 3.63, index / 52);
  box(facadeDetails, [.025, .64, .045], [x, 12.76, -2.505], agedGalvanized);
}

function addFacadeFrame(spec, divisions, transom = false) {
  const frameDepth = .075;
  const left = spec.x - spec.width * .5;
  const right = spec.x + spec.width * .5;
  const bottom = spec.y - spec.height * .5;
  const top = spec.y + spec.height * .5;
  box(facadeDetails, [spec.width + .08, .075, frameDepth], [spec.x, bottom, -2.495], steel);
  box(facadeDetails, [spec.width + .08, .075, frameDepth], [spec.x, top, -2.495], steel);
  for (const x of [left, ...divisions, right]) box(facadeDetails, [.065, spec.height, frameDepth], [x, spec.y, -2.495], steel);
  if (transom) box(facadeDetails, [spec.width, .055, frameDepth], [spec.x, spec.y + spec.height * .32, -2.495], steel);
}
addFacadeFrame(floorSpecs[0], [-1.9, -.95, 0, .95, 1.9], true);
addFacadeFrame(floorSpecs[1], [-1.9, -.95, 0, .95, 1.9], true);
addFacadeFrame(floorSpecs[2], [floorSpecs[2].x], false);

// The left half of the upper control room is a recessed horizontal roller
// shutter. It is as visually important as the asymmetric two-pane window.
const shutterX = 1.39;
const shutterWidth = 2.62;
box(facadeDetails, [shutterWidth, 1.32, .055], [shutterX, windowRows[2], -2.46], shutterMaterial);
for (let index = 0; index < 24; index++) {
  const y = windowRows[2] - .63 + index * 1.26 / 23;
  box(facadeDetails, [shutterWidth - .08, .018, .035], [shutterX, y, -2.495], steel);
}
for (const x of [shutterX - shutterWidth * .5, shutterX + shutterWidth * .5]) {
  box(facadeDetails, [.075, 1.38, .075], [x, windowRows[2], -2.49], steel);
}

// The base is genuinely open in the photograph. Stencil out the LoD2 wall,
// recess a glazed link and add the visible mullions and diagonal steel bracing.
const arch = new THREE.Shape();
arch.moveTo(-2.7, 0); arch.lineTo(-2.7, 2.75); arch.bezierCurveTo(-1.7, 3.8, 1.7, 3.8, 2.7, 2.75); arch.lineTo(2.7, 0); arch.closePath();
const archAperture = new THREE.Mesh(new THREE.ShapeGeometry(arch, 32), shellApertureMaterial);
archAperture.position.set(0, .03, -2.43); archAperture.renderOrder = -101; facadeDetails.add(archAperture);
const archRecess = new THREE.Mesh(
  new THREE.ShapeGeometry(arch, 32),
  new THREE.MeshPhysicalMaterial({ color: 0x263936, roughness: .2, metalness: .04, transmission: .38, transparent: true, opacity: .72, depthWrite: false, side: THREE.DoubleSide })
);
archRecess.position.set(0, .03, -2.25); archRecess.renderOrder = 0; facadeDetails.add(archRecess);
for (const x of [-2.35, -1.18, 0, 1.18, 2.35]) box(facadeDetails, [.055, 2.65, .065], [x, 1.35, -2.31], steel);
for (const y of [.72, 1.58, 2.42]) box(facadeDetails, [5.15, .055, .065], [0, y, -2.31], steel);
function addArchBrace(from, to) {
  const dx = to[0] - from[0], dy = to[1] - from[1];
  box(facadeDetails, [Math.hypot(dx, dy), .035, .04], [(from[0] + to[0]) * .5, (from[1] + to[1]) * .5, -2.285], steel, [0, 0, Math.atan2(dy, dx)]);
}
addArchBrace([-2.28, .22], [-.1, 2.55]);
addArchBrace([2.28, .22], [.1, 2.55]);

// A conventional straight exterior stair is clearly visible on the tower's
// left flank. The earlier spiral remains available only in exploratory modes.
function makePhotoAlignedSideStair() {
  const stair = new THREE.Group();
  stair.name = 'Photo-aligned lower side stair';
  const run = PHOTO_STAIR_UPPER_Z - PHOTO_STAIR_LOWER_Z;
  for (let index = 0; index < PHOTO_STAIR_STEP_COUNT; index++) {
    const progress = index / (PHOTO_STAIR_STEP_COUNT - 1);
    box(stair, [PHOTO_STAIR_WIDTH, .06, .34], [PHOTO_STAIR_CENTER_X, .12 + progress * PHOTO_STAIR_RISE, PHOTO_STAIR_LOWER_Z + progress * run], agedGalvanized);
    if (index % 3 === 0) {
      for (const x of [PHOTO_STAIR_CENTER_X - .5, PHOTO_STAIR_CENTER_X + .5]) box(stair, [.035, .84, .035], [x, .56 + progress * PHOTO_STAIR_RISE, PHOTO_STAIR_LOWER_Z + progress * run], steel);
    }
  }
  box(stair, [1, .1, 1.02], [PHOTO_STAIR_CENTER_X, PHOTO_STAIR_LANDING_Y - .05, 2.3], agedGalvanized);

  // Short bridge overlaps both the side landing and the existing rear-stair
  // landing. It clears the façade instead of driving the treads through it and
  // turns both stairs into one continuous circulation route.
  const connectorCenterX = 3.08;
  const connectorWidth = 1.48;
  box(stair, [connectorWidth, .11, .82], [connectorCenterX, 4.27, 2.72], agedGalvanized);
  for (const x of [connectorCenterX - connectorWidth * .5, connectorCenterX + connectorWidth * .5]) {
    box(stair, [.035, .86, .035], [x, 4.72, 3.14], steel);
  }
  const connectorRail = new THREE.Mesh(
    new THREE.TubeGeometry(new THREE.LineCurve3(new THREE.Vector3(2.34, 5.16, 3.14), new THREE.Vector3(3.82, 5.16, 3.14)), 12, .032, 7, false),
    steel
  );
  connectorRail.castShadow = true; connectorRail.receiveShadow = true; stair.add(connectorRail);

  const lower = new THREE.Vector3(PHOTO_STAIR_CENTER_X, .08, PHOTO_STAIR_LOWER_Z - .1);
  const upper = new THREE.Vector3(PHOTO_STAIR_CENTER_X, PHOTO_STAIR_RISE + .14, PHOTO_STAIR_UPPER_Z + .07);
  const handLower = new THREE.Vector3(PHOTO_STAIR_CENTER_X, .98, PHOTO_STAIR_LOWER_Z - .1);
  const handUpper = new THREE.Vector3(PHOTO_STAIR_CENTER_X, PHOTO_STAIR_RISE + 1.04, PHOTO_STAIR_UPPER_Z + .07);
  function addRail(from, to, radius) {
    const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(from, to), 24, radius, 7, false), steel);
    tube.castShadow = true; tube.receiveShadow = true; stair.add(tube);
  }
  for (const xOffset of [-.48, .48]) {
    addRail(lower.clone().add(new THREE.Vector3(xOffset, 0, 0)), upper.clone().add(new THREE.Vector3(xOffset, 0, 0)), .035);
    addRail(handLower.clone().add(new THREE.Vector3(xOffset, 0, 0)), handUpper.clone().add(new THREE.Vector3(xOffset, 0, 0)), .032);
  }
  tower.add(stair);
  return stair;
}
const photoAlignedSideStair = makePhotoAlignedSideStair();

// Drainage, a slim aerial and sparse ledge growth carry the small asymmetries
// visible in the close view without turning the reconstruction into a ruin.
const drainMaterial = mat(0x59635f, { metalness: .48, roughness: .58 });
box(facadeDetails, [.085, 4.05, .085], [3.25, 2.05, -2.27], drainMaterial);
box(facadeDetails, [.035, 1.15, .035], [3.18, 12.05, -2.18], drainMaterial);
const weedMaterial = mat(0x344937, { roughness: 1, metalness: 0 });
function addLedgeWeed(rootX, rootY, scale = 1) {
  [[0, .58], [-.21, .38], [.24, .44], [-.3, .63], [.17, .74]].forEach(([offset, height], index) => {
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(.012, .018, height * scale, 6), weedMaterial);
    stem.position.set(rootX + offset * scale, rootY + height * scale * .5, -2.52 - index * .002);
    stem.rotation.z = -offset * .55;
    facadeDetails.add(stem);
  });
}
addLedgeWeed(-2.35, 7.24, .72);
addLedgeWeed(-2.75, 10.18, .48);

// Three independent media players let movement fracture one moment across the
// three occupied floors. Canvas textures stand in for the later TouchDesigner feeds.
const horseVideoUrl = 'assets/video/muybridge-race-horse.webm';

// Rear-projection film scatters light rather than behaving like a television.
// Keep Three.js's color-managed MeshBasicMaterial pipeline, then add a small
// multi-tap diffusion halo, projector hotspot and view-angle falloff.
function makeProjectionFilmMaterial(texture) {
  const material = new THREE.MeshBasicMaterial({
    map: texture, color: 0xf2eee3, transparent: true, opacity: .9, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, toneMapped: true
  });
  material.onBeforeCompile = shader => {
    shader.uniforms.projectionTexel = { value: new THREE.Vector2(1 / 1024, 1 / 256) };
    shader.uniforms.projectionTime = { value: 0 };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
varying vec3 vProjectionWorldPosition;
varying vec3 vProjectionWorldNormal;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vProjectionWorldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
vProjectionWorldNormal = normalize(mat3(modelMatrix) * normal);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec2 projectionTexel;
uniform float projectionTime;
varying vec3 vProjectionWorldPosition;
varying vec3 vProjectionWorldNormal;
float projectionHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }`)
      .replace('#include <map_fragment>', `
#ifdef USE_MAP
  vec2 blurStep = projectionTexel * vec2(7.0, 3.5);
  vec4 projectedCenter = texture2D(map, vMapUv);
  vec4 projectedScatter =
    texture2D(map, vMapUv + vec2( blurStep.x, 0.0)) +
    texture2D(map, vMapUv + vec2(-blurStep.x, 0.0)) +
    texture2D(map, vMapUv + vec2(0.0,  blurStep.y)) +
    texture2D(map, vMapUv + vec2(0.0, -blurStep.y)) +
    texture2D(map, vMapUv + blurStep) +
    texture2D(map, vMapUv - blurStep) +
    texture2D(map, vMapUv + vec2(blurStep.x, -blurStep.y)) +
    texture2D(map, vMapUv + vec2(-blurStep.x, blurStep.y));
  projectedScatter *= 0.125;
  float facing = abs(dot(normalize(vProjectionWorldNormal), normalize(cameraPosition - vProjectionWorldPosition)));
  float viewingGain = mix(0.42, 1.0, pow(facing, 0.45));
  vec2 panePosition = vMapUv * 2.0 - 1.0;
  float projectorHotspot = 1.0 - 0.2 * clamp(dot(panePosition, panePosition), 0.0, 1.0);
  float filmGrain = mix(0.975, 1.025, projectionHash(floor(gl_FragCoord.xy * 0.5) + floor(projectionTime * 8.0)));
  // A grey rear-projection film has a soft modulation transfer function and a
  // slightly green lamp/film transmission, not display-like perfect whites.
  vec3 diffusedProjection = projectedCenter.rgb * 0.68 + projectedScatter.rgb * 0.3;
  diffusedProjection *= vec3(1.0, 0.97, 0.9);
  diffuseColor *= vec4(diffusedProjection * viewingGain * projectorHotspot * filmGrain, projectedCenter.a * viewingGain);
#endif`);
    material.userData.shader = shader;
  };
  material.customProgramCacheKey = () => 'rear-projection-diffusion-film-v2';
  return material;
}

// A low-energy, expanded blur approximates the projector point-spread function
// and light scattered by the film onto the reveal and mullion edges. This is
// deliberately separate from the image surface so blacks stay black.
function makeProjectionBloomMaterial(texture, spec) {
  return new THREE.ShaderMaterial({
    uniforms: {
      map: { value: texture },
      sourceScale: { value: new THREE.Vector2(spec.width / (spec.width + .34), spec.height / (spec.height + .24)) },
      bloomOpacity: { value: 0 }
    },
    vertexShader: 'varying vec2 vBloomUv; void main(){vBloomUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: `
uniform sampler2D map;
uniform vec2 sourceScale;
uniform float bloomOpacity;
varying vec2 vBloomUv;
vec3 boundedSample(vec2 uv) {
  vec2 inside = step(vec2(0.0), uv) * step(uv, vec2(1.0));
  return texture2D(map, clamp(uv, 0.0, 1.0)).rgb * inside.x * inside.y;
}
void main() {
  vec2 sourceUv = (vBloomUv - 0.5) / sourceScale + 0.5;
  vec2 radius = vec2(0.026, 0.055);
  vec3 glow = boundedSample(sourceUv) * 0.14;
  glow += boundedSample(sourceUv + vec2( radius.x, 0.0)) * 0.11;
  glow += boundedSample(sourceUv + vec2(-radius.x, 0.0)) * 0.11;
  glow += boundedSample(sourceUv + vec2(0.0,  radius.y)) * 0.11;
  glow += boundedSample(sourceUv + vec2(0.0, -radius.y)) * 0.11;
  glow += boundedSample(sourceUv + radius) * 0.08;
  glow += boundedSample(sourceUv - radius) * 0.08;
  glow += boundedSample(sourceUv + vec2(radius.x, -radius.y)) * 0.08;
  glow += boundedSample(sourceUv + vec2(-radius.x, radius.y)) * 0.08;
  float luminance = dot(glow, vec3(0.2126, 0.7152, 0.0722));
  float edgeFade = smoothstep(0.0, 0.16, vBloomUv.x) * smoothstep(0.0, 0.16, 1.0-vBloomUv.x) *
    smoothstep(0.0, 0.2, vBloomUv.y) * smoothstep(0.0, 0.2, 1.0-vBloomUv.y);
  gl_FragColor = vec4(glow * vec3(0.9, 0.96, 0.86) * 0.15, luminance * bloomOpacity * edgeFade);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
    toneMapped: true
  });
}

const projectionFloors = floorSpecs.map((spec, floor) => {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 256;
  const context = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = makeProjectionFilmMaterial(texture);
  const surface = facadePlane(spec.width, spec.height, spec.x, spec.y, material, -2.445);
  surface.renderOrder = 3;
  const bloomMaterial = makeProjectionBloomMaterial(texture, spec);
  const bloomSurface = facadePlane(spec.width + .34, spec.height + .24, spec.x, spec.y, bloomMaterial, -2.486);
  bloomSurface.renderOrder = 2;
  const reflectionSurface = facadePlane(spec.width, spec.height, spec.x, spec.y, glassReflectionMaterial, -2.492);
  reflectionSurface.renderOrder = 4;
  const spillLight = new THREE.PointLight(0xf3eee1, 0, 2.8, 2);
  spillLight.position.set(spec.x, spec.y, -2.62);
  tower.add(spillLight);
  const video = document.createElement('video');
  video.src = horseVideoUrl; video.loop = true; video.muted = true;
  video.playsInline = true; video.preload = 'auto';
  video.addEventListener('loadeddata', () => {
    if (floor > 0 && video.duration) video.currentTime = (floor * .11) % video.duration;
    // The installation begins as a held frame. Only detected movement advances it.
    video.pause();
  }, { once: true });
  video.load();
  return { ...spec, floor, canvas, context, texture, material, surface, bloomMaterial, bloomSurface, reflectionSurface, spillLight, video, phase: floor * .11, hasFrame: false };
});

// three-gpu-pathtracer progressively resolves the outer glass reflection while
// the camera is still. It traces only closed pane volumes into a transparent
// target, then composites that target over the live raster scene. The video,
// grass and weather therefore remain interactive and unsupported instancing or
// custom shaders never enter the path-tracing BVH.
function pathGlassSegments(spec, floor) {
  const edge = .035;
  const mullionWidth = .075;
  const left = spec.x - spec.width * .5 + edge;
  const right = spec.x + spec.width * .5 - edge;
  const mullions = floor < 2 ? [-1.9, -.95, 0, .95, 1.9] : [spec.x];
  const segments = [];
  let from = left;
  for (const mullion of mullions) {
    const to = Math.max(from, mullion - mullionWidth * .5);
    if (to - from > .04) segments.push({ x: (from + to) * .5, width: to - from });
    from = Math.min(right, mullion + mullionWidth * .5);
  }
  if (right - from > .04) segments.push({ x: (from + right) * .5, width: right - from });
  return segments;
}

function createGlassPathEnvironment() {
  const width = 256, height = 128;
  const texture = new THREE.DataTexture(new Float32Array(width * height * 4), width, height, THREE.RGBAFormat, THREE.FloatType);
  texture.name = 'Path-traced Bremen sky reflection';
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.minFilter = texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

function updateGlassPathEnvironment() {
  if (!glassPathEnvironment) return;
  const { data, width, height } = glassPathEnvironment.image;
  const top = skyUniforms.topColor.value;
  const horizon = skyUniforms.horizonColor.value;
  const groundSky = skyUniforms.groundColor.value;
  const cloudLight = skyUniforms.cloudColor.value;
  const cloudShade = skyUniforms.cloudShadowColor.value;
  const sunDirection = windowReflectionUniforms.sunDirection.value;
  const cloudCover = skyUniforms.cloudCover.value;
  const cloudOpacity = skyUniforms.cloudOpacity.value;
  const sunStrength = sun.intensity / 3.1;
  const color = new THREE.Color();
  const cloudColor = new THREE.Color();

  for (let y = 0; y < height; y++) {
    const v = (y + .5) / height;
    const phi = (1 - v) * Math.PI;
    const directionY = Math.cos(phi);
    const sinPhi = Math.sin(phi);
    for (let x = 0; x < width; x++) {
      const u = (x + .5) / width;
      const theta = (u - .5) * Math.PI * 2;
      const directionX = sinPhi * Math.cos(theta);
      const directionZ = sinPhi * Math.sin(theta);
      if (directionY < 0) color.copy(groundSky);
      else color.copy(horizon).lerp(top, THREE.MathUtils.smoothstep(directionY, 0, .68));

      // Periodic low-frequency waves avoid a seam in the equirectangular map
      // while producing broad, weather-dependent cloud banks in reflections.
      const wave = .5 + .22 * Math.sin(theta * 3 + directionY * 8.7) +
        .16 * Math.sin(theta * 7 - directionY * 13.1 + 1.7) +
        .09 * Math.sin(theta * 13 + directionY * 23.3 + .4);
      const cloudThreshold = THREE.MathUtils.lerp(.82, .28, cloudCover);
      const cloudMask = THREE.MathUtils.smoothstep(wave, cloudThreshold, cloudThreshold + .18) *
        THREE.MathUtils.smoothstep(directionY, -.02, .16) * cloudOpacity;
      cloudColor.copy(cloudLight).lerp(cloudShade, THREE.MathUtils.smoothstep(wave, .48, .92) * .48 + cloudCover * .18);
      color.lerp(cloudColor, THREE.MathUtils.clamp(cloudMask, 0, .94));

      const sunDot = Math.max(0, directionX * sunDirection.x + directionY * sunDirection.y + directionZ * sunDirection.z);
      const sunDisc = Math.pow(sunDot, 1800) * 18 * sunStrength;
      const sunHalo = Math.pow(sunDot, 90) * 1.4 * sunStrength;
      const offset = (y * width + x) * 4;
      data[offset] = color.r + sun.color.r * (sunDisc + sunHalo);
      data[offset + 1] = color.g + sun.color.g * (sunDisc + sunHalo);
      data[offset + 2] = color.b + sun.color.b * (sunDisc + sunHalo);
      data[offset + 3] = 1;
    }
  }
  glassPathEnvironment.needsUpdate = true;
  glassPathMaterials.forEach(material => {
    material.roughness = THREE.MathUtils.lerp(.04, .11, windowWetness);
  });
  if (glassPathTracer) {
    glassPathTracer.updateMaterials();
    // Force a rebuild of the environment importance distribution after the
    // DataTexture pixels change, while retaining the same allocated texture.
    glassPathScene.environment = null;
    glassPathTracer.updateEnvironment();
    glassPathScene.environment = glassPathEnvironment;
    glassPathTracer.updateEnvironment();
  }
}

function initializeGlassPathTracer() {
  if (!renderer.capabilities.isWebGL2) return;
  try {
    glassPathScene = new THREE.Scene();
    glassPathEnvironment = createGlassPathEnvironment();
    glassPathScene.environment = glassPathEnvironment;
    glassPathScene.environmentIntensity = 1.05;
    const pathTower = new THREE.Group();
    pathTower.position.copy(towerPosition);
    pathTower.rotation.y = towerRotation;
    glassPathScene.add(pathTower);

    floorSpecs.forEach((spec, floor) => {
      pathGlassSegments(spec, floor).forEach(segment => {
        // The repository's transmission preset is adapted to a 12 mm closed
        // pane: dielectric IOR, full transmission and Beer-Lambert tinting.
        const material = new THREE.MeshPhysicalMaterial({
          color: 0xf4ffff,
          metalness: 0,
          roughness: .04,
          transmission: 1,
          thickness: .012,
          ior: 1.52,
          attenuationColor: new THREE.Color(0xc5e1dc),
          attenuationDistance: 8,
          specularIntensity: 1
        });
        glassPathMaterials.push(material);
        const pane = new THREE.Mesh(new THREE.BoxGeometry(segment.width, spec.height - .05, .012), material);
        pane.position.set(segment.x, spec.y, -2.47);
        pathTower.add(pane);
      });
    });

    glassPathTracer = new WebGLPathTracer(renderer);
    glassPathTracer.bounces = 3;
    glassPathTracer.transmissiveBounces = 6;
    glassPathTracer.filterGlossyFactor = .35;
    glassPathTracer.multipleImportanceSampling = false;
    // The transparent Fresnel result is stochastic. Trace a deliberately low-
    // resolution reflection layer and hold the analytic fallback until enough
    // samples exist, yielding a smooth result rather than isolated fireflies.
    glassPathTracer.renderScale = window.matchMedia('(max-width: 650px)').matches ? .2 : .25;
    glassPathTracer.tiles.set(2, 2);
    glassPathTracer.minSamples = 24;
    glassPathTracer.renderDelay = 70;
    glassPathTracer.fadeDuration = 220;
    glassPathTracer.rasterizeScene = false;
    // WebGLPathTracer defaults to a no-blend fullscreen copy once its fade is
    // complete. This target intentionally has a transparent background, so
    // preserve normal alpha compositing at every accumulation stage.
    glassPathTracer.renderToCanvasCallback = (target, pathRenderer, quad) => {
      const autoClear = pathRenderer.autoClear;
      pathRenderer.autoClear = false;
      quad.material.blending = THREE.NormalBlending;
      quad.render(pathRenderer);
      pathRenderer.autoClear = autoClear;
    };
    glassPathTracer.setScene(glassPathScene, camera);
    glassCameraMatrix.copy(camera.matrixWorld);
    glassProjectionMatrix.copy(camera.projectionMatrix);
    updateGlassPathEnvironment();
  } catch (error) {
    glassPathTracer = null;
    console.warn('Progressive path-traced glass is unavailable; using the Fresnel glass fallback.', error);
  }
}
initializeGlassPathTracer();

const towerWire = new THREE.BoxHelper(tower, 0xff6345);
towerWire.visible = false;
scene.add(towerWire);
const mappingGrid = new THREE.GridHelper(32, 16, 0xff6345, 0x6b735f);
mappingGrid.position.set(towerPosition.x, .08, towerPosition.z);
mappingGrid.visible = false;
scene.add(mappingGrid);

// Each floor needs its own rear-projection rig. The three short beams terminate
// on the inside face of their window bank and are exposed in the cutaway view.
function projectionFrustumGeometry(width, height, length) {
  const nearX = .025, nearZ = .014, farX = width * .5, farZ = height * .5;
  const y0 = -length * .5, y1 = length * .5;
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([
    -nearX, y0, -nearZ, nearX, y0, -nearZ, nearX, y0, nearZ, -nearX, y0, nearZ,
    -farX, y1, -farZ, farX, y1, -farZ, farX, y1, farZ, -farX, y1, farZ
  ], 3));
  geometry.setIndex([
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7
  ]);
  geometry.computeVertexNormals();
  return geometry;
}
function makeBeam(spec) {
  const targetLocal = new THREE.Vector3(spec.x, spec.y, -2.12);
  const projectorLocal = new THREE.Vector3(spec.x, spec.y, targetLocal.z + spec.throwDistance);
  const direction = targetLocal.clone().sub(projectorLocal);
  const length = direction.length();
  const beam = new THREE.Mesh(
    projectionFrustumGeometry(spec.width, spec.fullFrameHeight, length),
    new THREE.MeshBasicMaterial({ color: 0xe6efff, transparent: true, opacity: 0.045, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  beam.position.copy(projectorLocal).add(targetLocal).multiplyScalar(.5);
  beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  beam.visible = false;
  tower.add(beam);
  const projector = new THREE.Group();
  projector.name = PROJECTOR_PROFILE.model;
  projector.position.copy(projectorLocal);
  // Published H6517ST chassis: 314 × 93 × 223 mm.
  box(projector, [.314, .093, .223], [0, 0, 0], steel);
  box(projector, [.05, .05, .025], [0, 0, -.124], new THREE.MeshBasicMaterial({ color: 0xdbe9ff }));
  box(projector, [.48, .035, .34], [0, -.075, .02], steel);
  tower.add(projector);
  return { beam, projector, position: projectorLocal, target: targetLocal, spec };
}
const projectionRigs = floorSpecs.map(makeBeam);

function estimatedAmbientLux(solarAltitude) {
  // Approximate clear-sky horizontal illuminance through civil twilight. The
  // exponential branch avoids the previous theatrical on/off dusk threshold.
  const clearLux = solarAltitude >= 0
    ? Math.min(100000, 400 * Math.exp(solarAltitude * .16))
    : 400 * Math.pow(10, solarAltitude * .35);
  const cloud = THREE.MathUtils.clamp(currentWeather.cloud_cover / 100, 0, 1);
  const cloudFactor = solarAltitude > -6 ? 1 - cloud * .66 : 1;
  return Math.max(.06 + cloud * .05, clearLux * cloudFactor);
}

function updateProjectionVisibility(solarAltitude) {
  const ambientLux = estimatedAmbientLux(solarAltitude);
  let visibilitySum = 0;
  projectionFloors.forEach(floor => {
    // Neutral-grey film reflects ambient light into the same viewing path as
    // projected light. Contrast therefore rises continuously as outdoor lux
    // falls, and the narrower top pane is brighter with the same 3000 lm unit.
    const ambientLuminance = ambientLux * PROJECTOR_PROFILE.filmReflectance / Math.PI;
    const signalContrast = floor.screenLuminance / (floor.screenLuminance + ambientLuminance);
    const nightOutput = .58 + .42 * (1 - Math.exp(-floor.screenLuminance / 24));
    floor.visibility = Math.pow(signalContrast, .86) * nightOutput;
    floor.material.opacity = .94 * floor.visibility;
    floor.surface.visible = floor.visibility > .004;
    floor.bloomMaterial.uniforms.bloomOpacity.value = .22 * floor.visibility;
    floor.bloomSurface.visible = floor.visibility > .025;
    // Approximate outward spill from the luminous film onto nearby concrete.
    // The smaller top frame has much higher cd/m² and therefore more spill.
    floor.spillLight.intensity = floor.visibility * THREE.MathUtils.clamp(floor.screenLuminance * .02, .12, .8);
    visibilitySum += floor.visibility;
  });
  projectionVisibility = visibilitySum / projectionFloors.length;
  projectionRigs.forEach((rig, index) => {
    const floorVisibility = projectionFloors[index].visibility;
    rig.beam.visible = (currentView === 'projector' || showGrid) && floorVisibility > .004;
    rig.beam.material.opacity = .045 * floorVisibility;
  });
}

function terrainAtTowerLocal(localX, localZ) {
  const world = new THREE.Vector3(localX, 0, localZ).applyAxisAngle(povUpAxis, towerRotation).add(towerPosition);
  return terrainHeight(world.x, world.z);
}

function terrainAtTrackLocal(localX, localZ) {
  const world = new THREE.Vector3(localX, 0, localZ).applyAxisAngle(povUpAxis, trackRotation).add(towerPosition);
  return terrainHeight(world.x, world.z);
}

function towerLocalToTrackLocal(localX, localZ) {
  return new THREE.Vector3(localX, 0, localZ)
    .applyAxisAngle(povUpAxis, towerRotation - trackRotation);
}

function seededRandom(index, offset = 0) {
  return ((Math.sin(index * 127.1 + offset * 311.7) * 43758.5453) % 1 + 1) % 1;
}

// Adapted conceptually from the MIT-licensed FluffyGrass demo: alpha-cutout
// tuft cards are instanced densely, shaded from dark roots to varied tips and
// bent in the vertex shader. The implementation and generated mask are local.
const fluffyGrassUniforms = {
  time: { value: 0 },
  baseColor: { value: new THREE.Color(0x3d5631) },
  tipColorA: { value: new THREE.Color(0x83a672) },
  tipColorB: { value: new THREE.Color(0x587346) },
  windDirection: { value: new THREE.Vector2(1, 0) },
  windStrength: { value: .6 }
};
function makeFluffyGrassMaterial() {
  const material = new THREE.MeshLambertMaterial({
    color: 0xffffff,
    emissive: 0x101a0c,
    emissiveIntensity: .32,
    alphaMap: trackGrassAlpha,
    alphaTest: .28,
    alphaToCoverage: true,
    side: THREE.DoubleSide,
    dithering: true
  });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, {
      uGrassTime: fluffyGrassUniforms.time,
      uGrassBaseColor: fluffyGrassUniforms.baseColor,
      uGrassTipColorA: fluffyGrassUniforms.tipColorA,
      uGrassTipColorB: fluffyGrassUniforms.tipColorB,
      uGrassWindDirection: fluffyGrassUniforms.windDirection,
      uGrassWindStrength: fluffyGrassUniforms.windStrength
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
uniform float uGrassTime;
uniform vec2 uGrassWindDirection;
uniform float uGrassWindStrength;
varying float vGrassHeight;
varying float vGrassVariation;`)
      .replace('#include <begin_vertex>', `
vec3 transformed = vec3(position);
float grassHeight = clamp(uv.y, 0.0, 1.0);
vec2 grassOrigin = instanceMatrix[3].xz;
float grassPhase = dot(grassOrigin, uGrassWindDirection * .16);
float windSpeed = .65 + uGrassWindStrength * 1.25;
float broadWind = sin(uGrassTime * windSpeed + grassPhase);
float fineWind = sin(uGrassTime * windSpeed * 2.1 + grassPhase * 2.7) * .32;
float grassBend = pow(grassHeight, 1.7) * (broadWind + fineWind) * (.035 + uGrassWindStrength * .055);
transformed.x += grassBend * uGrassWindDirection.x;
transformed.z += grassBend * uGrassWindDirection.y;
vGrassHeight = grassHeight;
vGrassVariation = fract(sin(dot(grassOrigin, vec2(12.9898, 78.233))) * 43758.5453);
`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform vec3 uGrassBaseColor;
uniform vec3 uGrassTipColorA;
uniform vec3 uGrassTipColorB;
varying float vGrassHeight;
varying float vGrassVariation;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
vec3 grassTip = mix(uGrassTipColorA, uGrassTipColorB, vGrassVariation);
vec3 grassGradient = mix(uGrassBaseColor, grassTip, smoothstep(0.05, 0.92, vGrassHeight));
diffuseColor.rgb *= grassGradient * mix(0.82, 1.12, vGrassVariation);`);
  };
  material.customProgramCacheKey = () => 'racecourse-fluffy-grass-v2';
  return material;
}
const fluffyGrassMaterial = makeFluffyGrassMaterial();

function addFluffyTrackGrass(parent) {
  // Dense alpha-cutout tufts retain close-range depth while staying near the
  // clipped height visible in the racecourse photographs.
  const cardA = new THREE.PlaneGeometry(.27, .17, 1, 2); cardA.translate(0, .085, 0);
  const cardB = cardA.clone(); cardB.rotateY(Math.PI * .5);
  const cardC = cardA.clone(); cardC.rotateY(Math.PI * .25);
  const geometry = mergeGeometries([cardA, cardB, cardC], false);
  cardA.dispose(); cardB.dispose(); cardC.dispose();

  const count = window.matchMedia('(max-width: 650px)').matches ? 10000 : 24000;
  const grass = new THREE.InstancedMesh(geometry, fluffyGrassMaterial, count);
  grass.name = 'Shader-instanced racecourse grass';
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const lx = THREE.MathUtils.lerp(-89.5, 89.5, seededRandom(i, 21));
    const lz = THREE.MathUtils.lerp(TRACK_FAR_Z + .2, TRACK_NEAR_Z - .2, seededRandom(i, 22));
    dummy.position.set(lx, terrainAtTrackLocal(lx, lz) + .03, lz);
    dummy.rotation.set(0, 0, 0);
    const width = .74 + seededRandom(i, 24) * .42;
    const height = .62 + seededRandom(i, 25) * .36;
    dummy.scale.set(width, height, width);
    dummy.updateMatrix();
    grass.setMatrixAt(i, dummy.matrix);
  }
  grass.instanceMatrix.needsUpdate = true;
  grass.receiveShadow = true;
  parent.add(grass);
}

function addGrassField() {
  const bladeA = new THREE.PlaneGeometry(.055, .32); bladeA.translate(0, .16, 0);
  const bladeB = bladeA.clone(); bladeB.rotateY(Math.PI / 2);
  const geometry = mergeGeometries([bladeA, bladeB], false);
  bladeA.dispose(); bladeB.dispose();
  const material = new THREE.MeshStandardMaterial({ color: 0x567b4c, roughness: 1, metalness: 0, side: THREE.DoubleSide });
  const grass = new THREE.InstancedMesh(geometry, material, 1400);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  let count = 0;
  for (let i = 0; i < 1900 && count < 1400; i++) {
    const lx = THREE.MathUtils.lerp(-110, 110, seededRandom(i, 1));
    const lz = THREE.MathUtils.lerp(-90, 55, seededRandom(i, 2));
    const trackLocal = towerLocalToTrackLocal(lx, lz);
    const overlapsTrack = Math.abs(trackLocal.x) < 91 && trackLocal.z > TRACK_FAR_Z - 1 && trackLocal.z < TRACK_NEAR_Z + 1;
    if (overlapsTrack || (Math.abs(lx) < 8 && Math.abs(lz) < 8)) continue;
    dummy.position.set(lx, terrainAtTowerLocal(lx, lz) + .015, lz);
    dummy.rotation.set(0, seededRandom(i, 3) * Math.PI, 0);
    const scale = .65 + seededRandom(i, 4) * 1.1;
    dummy.scale.set(scale, scale, scale);
    dummy.updateMatrix(); grass.setMatrixAt(count, dummy.matrix);
    color.setHSL(.27 + seededRandom(i, 5) * .045, .3 + seededRandom(i, 6) * .22, .23 + seededRandom(i, 7) * .12);
    grass.setColorAt(count, color);
    count++;
  }
  grass.count = count;
  grass.instanceMatrix.needsUpdate = true;
  if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
  grass.receiveShadow = true;
  tower.add(grass);
}
addGrassField();

// Tracking is infrastructure-agnostic. No glowing field sensors are modeled:
// a protected tower-mounted phone/camera can call the same trackMotion hook.
const sensorNodes = [];
function addTrackInfrastructure() {
  const racecourseGroup = new THREE.Group();
  racecourseGroup.name = 'DOP10-aligned racecourse straight';
  racecourseGroup.position.copy(towerPosition);
  racecourseGroup.rotation.y = trackRotation;
  scene.add(racecourseGroup);

  // This transform is independent of the tower: the two mapped rail lines
  // diverge visibly from the grandstand frontage in the orthophoto.
  const trackGeometry = new THREE.PlaneGeometry(180, TRACK_WIDTH, 90, 12);
  const trackPositions = trackGeometry.attributes.position;
  for (let i = 0; i < trackPositions.count; i++) {
    const lx = trackPositions.getX(i);
    const lz = TRACK_CENTER_Z - trackPositions.getY(i);
    trackPositions.setZ(i, terrainAtTrackLocal(lx, lz) + .025);
  }
  trackPositions.needsUpdate = true;
  trackGeometry.computeVertexNormals();
  trackSurfaceMaterial = new THREE.MeshStandardMaterial({
    map: trackGrassTexture,
    bumpMap: trackGrassHeight,
    bumpScale: .035,
    emissiveMap: trackGrassTexture,
    emissive: 0x263a20,
    emissiveIntensity: .32,
    color: 0xc8d4bc,
    roughness: 1,
    metalness: 0
  });
  const trackSurface = new THREE.Mesh(trackGeometry, trackSurfaceMaterial);
  trackSurface.rotation.x = -Math.PI / 2;
  trackSurface.position.z = TRACK_CENTER_Z;
  trackSurface.receiveShadow = true;
  racecourseGroup.add(trackSurface);
  addFluffyTrackGrass(racecourseGroup);

  // Overlay the two white fence traces already visible in the orthophoto.
  // Five-metre bays follow the subtly undulating turf profile.
  const nearRail = mat(0xe3e5dc, { metalness: .08, roughness: .72 });
  const farRail = mat(0xd8d4c4, { metalness: .03, roughness: .86 });
  for (const [z, material] of [[TRACK_NEAR_Z, nearRail], [TRACK_FAR_Z, farRail]]) {
    for (let x = -87.5; x < 87.5; x += 5) {
      const centerX = x + 2.5;
      const y = terrainAtTrackLocal(centerX, z);
      box(racecourseGroup, [5.08, .1, .1], [centerX, y + .68, z], material);
      box(racecourseGroup, [5.08, .075, .075], [centerX, y + 1.02, z], material);
    }
    for (let x = -87.5; x <= 87.5; x += 5) {
      const y = terrainAtTrackLocal(x, z);
      box(racecourseGroup, [.1, 1.18, .1], [x, y + .59, z], material);
    }
  }
}
addTrackInfrastructure();

// Fifteen instances of the supplied rigged GLB replace the earlier procedural
// horse shapes. Three shared idle poses, randomized positions and varied
// headings keep the stationary herd from looking duplicated; only a barely
// perceptible breathing/weight-shift motion is applied in place.
const whiteHorses = [];
const whiteHorseField = new THREE.Group();
whiteHorseField.name = 'Fifteen white GLB horses';
whiteHorseField.position.copy(towerPosition);
whiteHorseField.rotation.y = trackRotation;
scene.add(whiteHorseField);
const whiteHorseBodyMaterial = new THREE.MeshStandardMaterial({
  color: 0xf8f8f2, emissive: 0x3b3b36, emissiveIntensity: .18, roughness: .68, metalness: 0,
  side: THREE.DoubleSide
});
const whiteHorseEyeMaterial = new THREE.MeshStandardMaterial({ color: 0x111513, roughness: .28, metalness: .04 });
const whiteHorseHairMaterial = new THREE.MeshStandardMaterial({
  color: 0xe6e7df, emissive: 0x252521, emissiveIntensity: .12, roughness: .86,
  side: THREE.DoubleSide, transparent: false, alphaTest: .48
});

function bakeHorsePose(source) {
  const geometries = {};
  const vertex = new THREE.Vector3();
  source.updateMatrixWorld(true);
  source.traverse(object => {
    if (!object.isSkinnedMesh) return;
    object.skeleton.update();
    const baked = object.geometry.clone();
    const positions = baked.attributes.position;
    for (let i = 0; i < positions.count; i++) {
      object.getVertexPosition(i, vertex);
      positions.setXYZ(i, vertex.x, vertex.y, vertex.z);
    }
    positions.needsUpdate = true;
    baked.deleteAttribute('skinIndex');
    baked.deleteAttribute('skinWeight');
    baked.morphAttributes = {};
    baked.applyMatrix4(object.matrixWorld);
    baked.computeVertexNormals();
    baked.computeBoundingBox();
    geometries[object.material.name] = baked;
  });
  return geometries;
}

new GLTFLoader().load('assets/models/Untitled.glb', gltf => {
  const idleClip = gltf.animations.find(clip => /idle/i.test(clip.name)) || gltf.animations[0];
  gltf.scene.traverse(object => {
    if (object.isMesh && object.material?.name === 'M_Hair' && object.material.map) {
      whiteHorseHairMaterial.alphaMap = object.material.map;
      whiteHorseHairMaterial.alphaMap.needsUpdate = true;
    }
  });

  // Bake three quiet moments from the supplied idle clip. Each horse receives
  // one fixed pose, adding standing variation without gait or travel.
  const poseCount = 3;
  const poseFrames = [];
  const sourceMixer = new THREE.AnimationMixer(gltf.scene);
  if (idleClip) sourceMixer.clipAction(idleClip).play();
  for (let pose = 0; pose < poseCount; pose++) {
    if (idleClip) sourceMixer.setTime(idleClip.duration * (.12 + pose * .31));
    poseFrames.push(bakeHorsePose(gltf.scene));
  }

  const materialNames = ['M_Body', 'M_Eye', 'M_Hair'];
  const referenceBounds = new THREE.Box3().makeEmpty();
  materialNames.forEach(name => {
    const geometry = poseFrames[0][name];
    if (geometry?.boundingBox) referenceBounds.union(geometry.boundingBox);
  });
  const referenceCenter = referenceBounds.getCenter(new THREE.Vector3());
  const referenceSize = referenceBounds.getSize(new THREE.Vector3());
  const normalizeScale = 1 / Math.max(.001, referenceSize.y);
  poseFrames.forEach(frame => materialNames.forEach(name => {
    const geometry = frame[name];
    if (!geometry) return;
    geometry.translate(-referenceCenter.x, -referenceBounds.min.y, -referenceCenter.z);
    geometry.scale(normalizeScale, normalizeScale, normalizeScale);
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
  }));

  const materials = {
    M_Body: whiteHorseBodyMaterial,
    M_Eye: whiteHorseEyeMaterial,
    M_Hair: whiteHorseHairMaterial
  };
  const occupiedPositions = [];
  for (let i = 0; i < 15; i++) {
    const poseIndex = Math.min(poseCount - 1, Math.floor(seededRandom(i, 84) * poseCount));
    const model = new THREE.Group();
    materialNames.forEach(name => {
      if (!poseFrames[poseIndex][name]) return;
      const mesh = new THREE.Mesh(poseFrames[poseIndex][name], materials[name]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      model.add(mesh);
    });
    const targetHeight = THREE.MathUtils.lerp(1.5, 1.76, seededRandom(i, 81));
    model.scale.setScalar(targetHeight);

    // Rejection sampling breaks the former grid while retaining enough space
    // that the detailed models do not overlap.
    let x = 0, z = 0;
    for (let attempt = 0; attempt < 30; attempt++) {
      const seedIndex = i * 37 + attempt * 11;
      x = THREE.MathUtils.lerp(-82, 82, seededRandom(seedIndex, 85));
      z = THREE.MathUtils.lerp(TRACK_FAR_Z + 6, TRACK_NEAR_Z - 4, seededRandom(seedIndex, 86));
      if (occupiedPositions.every(position => Math.hypot(x - position.x, (z - position.z) * 1.7) > 6.2)) break;
    }
    occupiedPositions.push({ x, z });

    const group = new THREE.Group();
    group.name = `White GLB horse ${i + 1}`;
    group.add(model);
    group.rotation.y = THREE.MathUtils.lerp(-Math.PI, Math.PI, seededRandom(i, 87));
    const baseTiltX = THREE.MathUtils.lerp(-.012, .012, seededRandom(i, 88));
    const baseTiltZ = THREE.MathUtils.lerp(-.016, .016, seededRandom(i, 89));
    group.rotation.x = baseTiltX;
    group.rotation.z = baseTiltZ;
    group.position.set(x, terrainAtTrackLocal(x, z) + .03, z);
    whiteHorseField.add(group);
    whiteHorses.push({
      group, model, x, z, baseScale: targetHeight, baseTiltX, baseTiltZ,
      phase: seededRandom(i, 83) * Math.PI * 2
    });
  }
}, undefined, error => console.warn('Supplied horse GLB could not be loaded.', error));

function updateWhiteHorses(delta, now) {
  whiteHorses.forEach(horse => {
    const idlePhase = now * .00055 + horse.phase;
    const groundY = terrainAtTrackLocal(horse.x, horse.z) + .03;
    horse.group.position.set(horse.x, groundY + Math.sin(idlePhase) * .006, horse.z);
    horse.group.rotation.z = horse.baseTiltZ + Math.sin(idlePhase * .73) * .0025;
    horse.group.rotation.x = horse.baseTiltX + Math.cos(idlePhase * .61) * .0015;
    const breath = 1 + Math.sin(idlePhase * 1.17) * .0018;
    horse.model.scale.set(horse.baseScale / Math.sqrt(breath), horse.baseScale * breath, horse.baseScale / Math.sqrt(breath));
  });
}

function labelSprite(text, sub, position) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 112;
  const x = c.getContext('2d'); x.fillStyle = 'rgba(7,12,9,.82)'; x.fillRect(0, 0, 512, 112);
  x.strokeStyle = '#d7ff2f'; x.strokeRect(1, 1, 510, 110); x.fillStyle = '#d7ff2f'; x.font = '500 25px Moderat, Arial'; x.fillText(text, 22, 43);
  x.fillStyle = '#a9b0a9'; x.font = '17px Moderat, Arial'; x.fillText(sub, 22, 77);
  const texture = new THREE.CanvasTexture(c); texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.position.copy(position); sprite.scale.set(20, 4.4, 1); scene.add(sprite); return sprite;
}
const towerLabel = labelSprite('Commentator tower', '53.07258° n · 8.89055° e', towerPosition.clone().add(new THREE.Vector3(0, 19, 0)));
towerLabel.visible = false;

const presets = {
  audience: {
    position: new THREE.Vector3(32, 11, -48).applyAxisAngle(new THREE.Vector3(0, 1, 0), towerRotation).add(towerPosition),
    target: towerPosition.clone().setY(6.5)
  },
  projector: {
    position: new THREE.Vector3(30, 8.5, 0).applyAxisAngle(new THREE.Vector3(0, 1, 0), towerRotation).add(towerPosition),
    target: new THREE.Vector3(0, windowRows[0], -.3).applyAxisAngle(new THREE.Vector3(0, 1, 0), towerRotation).add(towerPosition)
  },
  aerial: {
    // Oblique context view frames the official hotel, grandstand and lounge
    // geometry; unlike the former top-down view, their measured heights read.
    position: towerPosition.clone().add(new THREE.Vector3(150, 115, -150)),
    target: towerPosition.clone().add(new THREE.Vector3(-15, 4, 0))
  },
  pov: {
    // Start on the track with the tower in view. Movement is camera-relative,
    // so the visitor can turn off the track and explore the full site.
    position: new THREE.Vector3(-22, terrainAtTrackLocal(-22, TRACK_CENTER_Z) + 1.72, TRACK_CENTER_Z).applyAxisAngle(povUpAxis, trackRotation).add(towerPosition),
    target: new THREE.Vector3(8, 3.2, -7).applyAxisAngle(new THREE.Vector3(0, 1, 0), towerRotation).add(towerPosition)
  }
};

function ease(t) { return t * t * (3 - 2 * t); }
function requestPovPointerLock() {
  try {
    const request = canvas.requestPointerLock?.();
    if (request?.catch) request.catch(() => {});
  } catch {}
}
function setView(name, immediate = false) {
  const leavingPov = currentView === 'pov' && name !== 'pov';
  currentView = name;
  const preset = presets[name];

  if (name === 'pov') {
    cameraTween = null;
    controls.enabled = false;
    camera.position.copy(preset.position);
    camera.fov = 62; camera.updateProjectionMatrix();
    camera.rotation.order = 'YXZ';
    camera.lookAt(preset.target);
    povPitch = povViewPitch = camera.rotation.x;
    povYaw = povViewYaw = camera.rotation.y;
    povLocalPosition.copy(camera.position).sub(towerPosition).applyAxisAngle(povUpAxis, -towerRotation);
    povVelocity.set(0, 0);
    povStride = 0;
    povBobAmount = 0;
    povJumpOffset = 0;
    povJumpVelocity = 0;
    povGrounded = true;
    povMotionBlur = 0;
    motionHistoryValid = false;
    povHud.classList.add('active');
    canvas.focus({ preventScroll: true });
    povLockState.textContent = 'w/s to move · click to look';
  } else {
    if (leavingPov && document.pointerLockElement === canvas) document.exitPointerLock?.();
    movementKeys.clear();
    povVelocity.set(0, 0);
    povBobAmount = 0;
    povJumpOffset = 0;
    povJumpVelocity = 0;
    povGrounded = true;
    povMotionBlur = 0;
    motionHistoryValid = false;
    controls.enabled = true;
    camera.fov = 40; camera.updateProjectionMatrix();
    povHud.classList.remove('active');
    if (immediate) { camera.position.copy(preset.position); controls.target.copy(preset.target); }
    else cameraTween = { start: performance.now(), duration: 1150, fromP: camera.position.clone(), toP: preset.position.clone(), fromT: controls.target.clone(), toT: preset.target.clone() };
  }

  projectionRigs.forEach((rig, index) => {
    rig.beam.visible = (name === 'projector' || showGrid) && projectionFloors[index].visibility > .004;
    rig.projector.visible = true;
  });
  if (officialShell) officialShell.visible = name !== 'projector';
  manualShell.visible = !officialShell || name === 'projector';
  rearSpiralStair.visible = name === 'projector' || name === 'pov' || name === 'aerial';
  cutawayParts.forEach(part => { part.visible = name !== 'projector'; });
  towerLabel.visible = name === 'aerial';
  if (name !== 'pov') doorPrompt.classList.remove('active');
  document.querySelectorAll('.view-switch button').forEach(b => b.classList.toggle('active', b.dataset.view === name));
}

function nearestRearDoor(maxDistance = 2.15) {
  if (currentView !== 'pov') return null;
  const footY = povLocalPosition.y - povJumpOffset - 1.72;
  let nearest = null;
  let nearestDistance = maxDistance;
  rearDoors.forEach(door => {
    const horizontal = Math.hypot(povLocalPosition.x - door.centerX, povLocalPosition.z - 2.43);
    const vertical = Math.abs(footY - door.level);
    const distance = Math.hypot(horizontal, vertical * 1.35);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = door;
    }
  });
  return nearest;
}

function toggleNearestRearDoor() {
  const door = nearestRearDoor();
  if (!door) return;
  door.open = !door.open;
  // Rear doors swing outward onto the landing, away from the room circulation.
  door.targetAngle = door.open ? -Math.PI * .56 : 0;
}

function jumpPov() {
  if (currentView !== 'pov' || !povGrounded) return;
  const sprintAmount = THREE.MathUtils.smoothstep(povVelocity.length(), POV_WALK_SPEED, POV_RUN_SPEED);
  povJumpVelocity = THREE.MathUtils.lerp(5.1, 6.35, sprintAmount);
  povGrounded = false;
  povBobAmount *= .25;
}

function updateRearDoors(delta) {
  rearDoors.forEach(door => {
    const blend = 1 - Math.exp(-delta * 6.5);
    door.group.rotation.y += (door.targetAngle - door.group.rotation.y) * blend;
    if (Math.abs(door.targetAngle - door.group.rotation.y) < .001) door.group.rotation.y = door.targetAngle;
  });
  const nearbyDoor = nearestRearDoor();
  doorPrompt.classList.toggle('active', Boolean(nearbyDoor));
  if (nearbyDoor) doorPrompt.textContent = nearbyDoor.open ? 'E · close rear door' : 'E · open rear door';
}

function injectMotion(amount = 1, normalizedX = .5) {
  motionImpulse = Math.min(1.4, Math.max(motionImpulse, amount));
  lastMotionEvent = performance.now();
  const trackX = THREE.MathUtils.lerp(-85, 85, THREE.MathUtils.clamp(normalizedX, 0, 1));
  sensorNodes.forEach(node => {
    const proximity = Math.max(0, 1 - Math.abs(node.x - trackX) / 18);
    node.pulse = Math.max(node.pulse, proximity * amount);
  });
}

// Stable external hook for a later TouchDesigner WebSocket/OSC bridge:
// window.trackMotion(0..1, normalizedTrackPosition).
window.trackMotion = injectMotion;

function updateMotion(delta, now) {
  motionImpulse *= Math.exp(-delta * 1.55);
  motionLevel += (motionImpulse - motionLevel) * Math.min(1, delta * 9);
  const energy = THREE.MathUtils.clamp(motionLevel, 0, 1);

  // At rest every floor holds its current frame. Movement releases the clocks;
  // walking advances them slowly, while running creates divergent time streams.
  const baseRate = .08 + energy * .92;
  const rates = [baseRate + energy * 1.7, Math.max(.08, baseRate - energy * .7), baseRate + energy * 2.6];
  projectionFloors.forEach((floor, i) => {
    if (!playing || energy < .025) {
      if (!floor.video.paused) floor.video.pause();
      return;
    }
    floor.video.playbackRate = rates[i];
    if (floor.video.paused) floor.video.play().catch(() => {});
  });
  if (energy > .16 && now - lastTemporalJump > Math.max(120, 480 - energy * 340)) {
    lastTemporalJump = now;
    projectionFloors.forEach((floor, i) => {
      if (!floor.video.duration || floor.video.readyState < 2) return;
      const direction = i === 1 ? -1 : 1;
      const jump = direction * energy * (.12 + Math.random() * .72) * (i + 1);
      floor.video.currentTime = (floor.video.currentTime + floor.video.duration + jump) % floor.video.duration;
      floor.phase += jump;
    });
  }

  sensorNodes.forEach(node => {
    node.pulse *= Math.exp(-delta * 4.2);
    node.material.emissiveIntensity = .08 + node.pulse * 5;
    node.mesh.scale.setScalar(1 + node.pulse * 1.8);
  });
  const percentage = Math.round(energy * 100);
  motionMeter.style.setProperty('--motion', `${percentage}%`);
  motionValue.textContent = percentage.toString().padStart(3, '0');
  const active = now - lastMotionEvent < 950;
  motionState.textContent = active ? 'Moving · released' : energy > .05 ? 'Decay' : 'Still · frame held';
  motionState.classList.toggle('active', active);
}

function drawProjection(t) {
  const energy = THREE.MathUtils.clamp(motionLevel, 0, 1);
  projectionFloors.forEach((floor, floorIndex) => {
    const { canvas, context: ctx, texture, video } = floor;
    const w = canvas.width, h = canvas.height;
    const frameReady = video.readyState >= 2;
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    const fade = !frameReady && floor.hasFrame ? .025 : energy > .04 ? .36 + (1 - energy) * .34 : 1;
    ctx.fillStyle = fade === 1 ? '#010403' : `rgba(1,4,3,${fade})`;
    ctx.fillRect(0, 0, w, h);

    if (frameReady) {
      floor.hasFrame = true;
      ctx.save();
      ctx.globalCompositeOperation = 'screen';
      ctx.globalAlpha = .72 + energy * .2;
      ctx.filter = `grayscale(1) invert(1) contrast(${1.55 + energy * 1.8}) brightness(${.7 + energy * .35})`;
      ctx.drawImage(video, 0, 0, w, h);
      ctx.restore();

      // Horizontal slices use each floor's independently displaced source frame.
      const slices = 9 + Math.floor(energy * 18);
      for (let i = 0; i < slices && energy > .035; i++) {
        const sy = Math.floor(i * video.videoHeight / slices);
        const sh = Math.ceil(video.videoHeight / slices);
        const dy = Math.floor(i * h / slices);
        const dh = Math.ceil(h / slices) + 1;
        const wave = Math.sin(t * 8 + i * 2.31 + floor.phase * 5);
        const jump = wave * energy * (20 + floorIndex * 17) + (Math.random() - .5) * energy * 18;
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = .14 + energy * .5;
        ctx.filter = `grayscale(1) invert(1) contrast(2.3) sepia(1) saturate(5) hue-rotate(${floorIndex * 92 + i * 3}deg)`;
        ctx.drawImage(video, 0, sy, video.videoWidth, sh, jump, dy, w, dh);
        ctx.restore();
      }
    } else if (!floor.hasFrame) {
      ctx.fillStyle = '#d7ff2f'; ctx.font = '20px Moderat, Arial';
      ctx.fillText('Loading horse memory…', 28, 142);
    }

    // Signal dropout, scan lines and per-floor temporal readout.
    if (energy > .1) {
      ctx.fillStyle = `rgba(215,255,47,${energy * .38})`;
      for (let i = 0; i < Math.floor(energy * 22); i++) {
        const y = (i * 71 + floorIndex * 29 + Math.floor(t * 90)) % h;
        ctx.fillRect(0, y, w, 1 + (i % 3));
      }
      ctx.fillStyle = `rgba(1,4,3,${energy * .85})`;
      for (let i = 0; i < Math.floor(energy * 6); i++) {
        const x = (i * 197 + floorIndex * 83 + Math.floor(t * 210)) % w;
        ctx.fillRect(x, 0, 2 + i * 2, h);
      }
    }
    ctx.fillStyle = `rgba(215,255,47,${.26 + energy * .45})`;
    ctx.font = '13px Moderat, Arial';
    const timecode = video.readyState >= 2 ? video.currentTime.toFixed(2).padStart(5, '0') : '--.--';
    ctx.fillText(`Floor 0${3 - floorIndex} / t ${timecode} / Δ ${floor.phase.toFixed(2)}`, 20, 24);

    if (!showGrid) {
      // Real lenses and rear-projection screens lose luminance toward their
      // edges. Multiplying the canvas alpha keeps this optical falloff visible
      // without turning black video pixels into an opaque window covering.
      ctx.save();
      ctx.globalCompositeOperation = 'destination-in';
      const horizontalFalloff = ctx.createLinearGradient(0, 0, w, 0);
      horizontalFalloff.addColorStop(0, 'rgba(255,255,255,.58)');
      horizontalFalloff.addColorStop(.16, 'rgba(255,255,255,.9)');
      horizontalFalloff.addColorStop(.5, 'rgba(255,255,255,1)');
      horizontalFalloff.addColorStop(.84, 'rgba(255,255,255,.9)');
      horizontalFalloff.addColorStop(1, 'rgba(255,255,255,.58)');
      ctx.fillStyle = horizontalFalloff;
      ctx.fillRect(0, 0, w, h);
      const verticalFalloff = ctx.createLinearGradient(0, 0, 0, h);
      verticalFalloff.addColorStop(0, 'rgba(255,255,255,.72)');
      verticalFalloff.addColorStop(.48, 'rgba(255,255,255,1)');
      verticalFalloff.addColorStop(1, 'rgba(255,255,255,.68)');
      ctx.fillStyle = verticalFalloff;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    if (showGrid) {
      ctx.strokeStyle = 'rgba(255,90,60,.9)'; ctx.lineWidth = 2;
      for (let x = 0; x <= w; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
      for (let y = 0; y <= h; y += 32) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    }
    texture.needsUpdate = true;
  });
}

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  camera.aspect = w / h; camera.updateProjectionMatrix(); renderer.setSize(w, h, false); renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
  if (motionCurrentTarget) {
    const drawingSize = new THREE.Vector2();
    renderer.getDrawingBufferSize(drawingSize);
    motionCurrentTarget.setSize(Math.floor(drawingSize.x * MOTION_RENDER_SCALE), Math.floor(drawingSize.y * MOTION_RENDER_SCALE));
    motionHistoryTarget.setSize(Math.floor(drawingSize.x * MOTION_RENDER_SCALE), Math.floor(drawingSize.y * MOTION_RENDER_SCALE));
    motionHistoryValid = false;
  }
  if (glassPathTracer) {
    glassPathTracer.updateCamera();
    glassCameraChangedAt = performance.now();
  }
}

function matrixChanged(matrix, previous, epsilon = 1e-7) {
  const currentElements = matrix.elements;
  const previousElements = previous.elements;
  for (let i = 0; i < 16; i++) if (Math.abs(currentElements[i] - previousElements[i]) > epsilon) return true;
  return false;
}

const glassCameraLocalPosition = new THREE.Vector3();
function syncGlassPathCamera(now) {
  if (!glassPathTracer) return;
  camera.updateMatrixWorld();
  if (matrixChanged(camera.matrixWorld, glassCameraMatrix) || matrixChanged(camera.projectionMatrix, glassProjectionMatrix)) {
    glassCameraMatrix.copy(camera.matrixWorld);
    glassProjectionMatrix.copy(camera.projectionMatrix);
    glassPathTracer.updateCamera();
    glassCameraChangedAt = now;
  }
}

function ensureMotionTargets() {
  if (motionCurrentTarget) return;
  const drawingSize = new THREE.Vector2();
  renderer.getDrawingBufferSize(drawingSize);
  const options = {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: true
  };
  const width = Math.max(1, Math.floor(drawingSize.x * MOTION_RENDER_SCALE));
  const height = Math.max(1, Math.floor(drawingSize.y * MOTION_RENDER_SCALE));
  motionCurrentTarget = new THREE.WebGLRenderTarget(width, height, options);
  motionHistoryTarget = new THREE.WebGLRenderTarget(width, height, options);
  motionCurrentTarget.texture.name = 'Current sprint frame';
  motionHistoryTarget.texture.name = 'Previous sprint frame';
}

function copyCurrentMotionFrame() {
  motionCopyMaterial.uniforms.map.value = motionCurrentTarget.texture;
  renderer.setRenderTarget(motionHistoryTarget);
  renderer.clear();
  renderer.render(motionCopyScene, motionPostCamera);
}

function renderMotionBlurredScene() {
  ensureMotionTargets();
  projectionFloors.forEach(floor => { floor.reflectionSurface.visible = true; });
  renderer.setRenderTarget(motionCurrentTarget);
  renderer.clear();
  renderer.render(scene, camera);
  if (!motionHistoryValid) {
    copyCurrentMotionFrame();
    motionHistoryValid = true;
  }
  motionBlurMaterial.uniforms.currentFrame.value = motionCurrentTarget.texture;
  motionBlurMaterial.uniforms.previousFrame.value = motionHistoryTarget.texture;
  motionBlurMaterial.uniforms.blurStrength.value = povMotionBlur;
  renderer.setRenderTarget(null);
  renderer.clear();
  renderer.render(motionPostScene, motionPostCamera);
  copyCurrentMotionFrame();
  renderer.setRenderTarget(null);
}

function renderSceneWithGlass(now) {
  if (currentView === 'pov' && povMotionBlur > .012) {
    renderMotionBlurredScene();
    return;
  }
  motionHistoryValid = false;
  if (!glassPathTracer) {
    renderer.render(scene, camera);
    return;
  }
  glassCameraLocalPosition.copy(camera.position).sub(towerPosition).applyAxisAngle(povUpAxis, -towerRotation);
  const pathTracingActive = (currentView === 'audience' || currentView === 'pov') &&
    glassCameraLocalPosition.z < -2.55 && now - glassCameraChangedAt > 110;
  const progressiveReflectionVisible = pathTracingActive && glassPathTracer.samples >= glassPathTracer.minSamples;
  projectionFloors.forEach(floor => { floor.reflectionSurface.visible = !progressiveReflectionVisible; });

  // Always redraw the interactive raster layer. WebGLPathTracer then alpha-
  // composites only reflected rays from its transparent glass-only scene.
  renderer.render(scene, camera);
  if (pathTracingActive) glassPathTracer.renderSample();
}

function nearestHeight(levels, currentHeight) {
  return levels.reduce((best, level) => Math.abs(level - currentHeight) < Math.abs(best - currentHeight) ? level : best, levels[0]);
}

function walkSurfaceHeight(localX, localZ, currentEyeY) {
  const terrain = terrainAtTowerLocal(localX, localZ);
  const currentFootY = currentEyeY - 1.72;
  const dx = localX - REAR_STAIR_CENTER.x;
  const dz = localZ - REAR_STAIR_CENTER.y;
  const radius = Math.hypot(dx, dz);

  // The photograph-matched straight stair is a discrete walk surface rather
  // than decoration. Quantizing progress to the same 24 tread elevations gives
  // each visible step a physical top; the height gate prevents stepping onto
  // the flight from underneath or snapping up when approaching from its side.
  const photoStairRun = PHOTO_STAIR_UPPER_Z - PHOTO_STAIR_LOWER_Z;
  const withinPhotoStairWidth = Math.abs(localX - PHOTO_STAIR_CENTER_X) < PHOTO_STAIR_WIDTH * .5 + .08;
  const withinPhotoStairRun = localZ > PHOTO_STAIR_LOWER_Z - .2 && localZ < PHOTO_STAIR_UPPER_Z + .2;
  if (withinPhotoStairWidth && withinPhotoStairRun) {
    const progress = THREE.MathUtils.clamp((localZ - PHOTO_STAIR_LOWER_Z) / photoStairRun, 0, 1);
    const treadIndex = Math.round(progress * (PHOTO_STAIR_STEP_COUNT - 1));
    const stairHeight = .15 + treadIndex / (PHOTO_STAIR_STEP_COUNT - 1) * PHOTO_STAIR_RISE;
    if (Math.abs(stairHeight - currentFootY) < .62) return stairHeight;
  }
  if (Math.abs(localX - PHOTO_STAIR_CENTER_X) < .55 && localZ > 1.78 && localZ < 2.84) {
    if (Math.abs(PHOTO_STAIR_LANDING_Y - currentFootY) < .64) return PHOTO_STAIR_LANDING_Y;
  }
  // Connector from the photo stair to the first rear landing.
  if (localX > 2.3 && localX < 4.05 && localZ > 2.27 && localZ < 3.17) {
    const connectorHeight = REAR_STAIR_LEVELS[1] + .055;
    if (Math.abs(connectorHeight - currentFootY) < .64) return connectorHeight;
  }

  // Follow the helical tread surface. At any azimuth there is one candidate
  // per floor flight; selecting the candidate nearest the current foot height
  // keeps movement continuous across each full turn and landing.
  if (radius > REAR_STAIR_INNER_RADIUS - .08 && radius < REAR_STAIR_OUTER_RADIUS + .16) {
    const angle = Math.atan2(dz, dx);
    const turnProgress = THREE.MathUtils.euclideanModulo(angle - REAR_STAIR_START_ANGLE, Math.PI * 2) / (Math.PI * 2);
    const candidates = [];
    for (let segment = 0; segment < REAR_STAIR_LEVELS.length - 1; segment++) {
      candidates.push(THREE.MathUtils.lerp(REAR_STAIR_LEVELS[segment], REAR_STAIR_LEVELS[segment + 1], turnProgress) + .035);
    }
    const stairHeight = nearestHeight(candidates, currentFootY);
    if (Math.abs(stairHeight - currentFootY) < .62) return stairHeight;
  }

  // Landing bridges and interior floor slabs preserve elevation while crossing
  // an open rear door.
  if (Math.abs(localX - REAR_STAIR_CENTER.x) < 1.16 && localZ > 2.25 && localZ < 3.18) {
    const landingHeight = nearestHeight(REAR_STAIR_LEVELS.map(level => level + .055), currentFootY);
    if (Math.abs(landingHeight - currentFootY) < .72) return landingHeight;
  }
  if (Math.abs(localX) < 2.93 && localZ > -2.04 && localZ < 2.27 && currentFootY > 3.5) {
    const storyHeight = nearestHeight(TOWER_STORY_FLOORS, currentFootY);
    if (Math.abs(storyHeight - currentFootY) < .82) return storyHeight;
  }
  return terrain;
}

function updatePov(delta) {
  if (currentView !== 'pov') return;
  const forwardInput = (movementKeys.has('KeyW') || movementKeys.has('ArrowUp') ? 1 : 0) - (movementKeys.has('KeyS') || movementKeys.has('ArrowDown') ? 1 : 0);
  const strafeInput = (movementKeys.has('KeyD') || movementKeys.has('ArrowRight') ? 1 : 0) - (movementKeys.has('KeyA') || movementKeys.has('ArrowLeft') ? 1 : 0);
  const hasInput = forwardInput !== 0 || strafeInput !== 0;
  const wantsToRun = hasInput && (movementKeys.has('ShiftLeft') || movementKeys.has('ShiftRight'));
  const onPhotoStairPlan = Math.abs(povLocalPosition.x - PHOTO_STAIR_CENTER_X) < .56 &&
    povLocalPosition.z > PHOTO_STAIR_LOWER_Z - .3 && povLocalPosition.z < 2.86;
  // A 45 km/h sprint can cross several risers in one rendered frame and skip
  // their height gates. Brake to a plausible stair pace as soon as the player
  // enters the flight or landing, while retaining normal acceleration outside.
  const photoStairSpeedLimit = 2;
  if (onPhotoStairPlan && povVelocity.length() > photoStairSpeedLimit) povVelocity.setLength(photoStairSpeedLimit);
  let targetSpeed = wantsToRun ? POV_RUN_SPEED : hasInput ? POV_WALK_SPEED : 0;
  if (onPhotoStairPlan) targetSpeed = Math.min(targetSpeed, photoStairSpeedLimit);
  const inputLength = Math.hypot(forwardInput, strafeInput) || 1;

  const lookBlend = 1 - Math.exp(-delta * 28);
  povViewYaw += (povYaw - povViewYaw) * lookBlend;
  povViewPitch += (povPitch - povViewPitch) * lookBlend;

  // Build horizontal movement axes from the visible camera yaw. Pitch never
  // reverses the motor: looking up or down still moves forward across ground.
  const localViewYaw = povViewYaw - towerRotation;
  povForward.set(-Math.sin(localViewYaw), -Math.cos(localViewYaw));
  povRight.set(Math.cos(localViewYaw), -Math.sin(localViewYaw));
  const targetVelocityX = (povForward.x * forwardInput + povRight.x * strafeInput) / inputLength * targetSpeed;
  const targetVelocityZ = (povForward.y * forwardInput + povRight.y * strafeInput) / inputLength * targetSpeed;

  // Speed has human acceleration and braking, while heading responds directly
  // to the camera. Turning can therefore never leave W travelling sideways.
  const currentSpeed = povVelocity.length();
  const speedChangeRate = !hasInput ? 18 : targetSpeed > currentSpeed ? (wantsToRun ? 16 : 8) : 14;
  const speedDifference = targetSpeed - currentSpeed;
  const nextSpeed = currentSpeed + THREE.MathUtils.clamp(speedDifference, -speedChangeRate * delta, speedChangeRate * delta);
  if (hasInput) {
    povDesiredVelocity.set(targetVelocityX, targetVelocityZ).multiplyScalar(nextSpeed / targetSpeed);
    const turnBlend = 1 - Math.exp(-delta * (wantsToRun ? 9 : 15));
    povVelocity.lerp(povDesiredVelocity, turnBlend);
    if (povVelocity.lengthSq() > 1e-6) povVelocity.setLength(nextSpeed);
  } else if (currentSpeed > 0) {
    povVelocity.multiplyScalar(nextSpeed / currentSpeed);
  }

  const previousLocalX = povLocalPosition.x;
  const previousLocalZ = povLocalPosition.z;
  povLocalPosition.x += povVelocity.x * delta;
  povLocalPosition.z += povVelocity.y * delta;

  // Upper rooms can only be crossed at an open rear access door. Windows and
  // side walls stay solid; the photo stair now connects to this rear landing.
  const footYBeforeMove = povLocalPosition.y - povJumpOffset - 1.72;
  if (footYBeforeMove > 3.5) {
    const wasInside = Math.abs(previousLocalX) < 2.93 && previousLocalZ > -2.04 && previousLocalZ < 2.27;
    const isInside = Math.abs(povLocalPosition.x) < 2.93 && povLocalPosition.z > -2.04 && povLocalPosition.z < 2.27;
    if (wasInside !== isInside) {
      const matchingDoor = rearDoors.find(door =>
        Math.abs(door.level - footYBeforeMove) < .72 &&
        Math.abs(povLocalPosition.x - door.centerX) < .62 &&
        Math.abs(door.group.rotation.y) > .7
      );
      const crossedRearDoor = previousLocalZ > 2.05 || povLocalPosition.z > 2.05;
      if (!matchingDoor || !crossedRearDoor) {
        povLocalPosition.x = previousLocalX;
        povLocalPosition.z = previousLocalZ;
        povVelocity.set(0, 0);
      }
    }
  }

  // Walk anywhere on the georeferenced site instead of being locked inside
  // the race-track lane. Only the outer edge of the available terrain stops us.
  povWorldPosition.copy(povLocalPosition).applyAxisAngle(povUpAxis, towerRotation).add(towerPosition);
  const unclampedWorldX = povWorldPosition.x;
  const unclampedWorldZ = povWorldPosition.z;
  povWorldPosition.x = THREE.MathUtils.clamp(povWorldPosition.x, -groundWidth * .5 + 3, groundWidth * .5 - 3);
  povWorldPosition.z = THREE.MathUtils.clamp(povWorldPosition.z, -groundDepth * .5 + 3, groundDepth * .5 - 3);
  if (povWorldPosition.x !== unclampedWorldX || povWorldPosition.z !== unclampedWorldZ) povVelocity.set(0, 0);
  povLocalPosition.copy(povWorldPosition).sub(towerPosition).applyAxisAngle(povUpAxis, -towerRotation);

  const actualSpeed = povVelocity.length();
  const runMix = THREE.MathUtils.smoothstep(actualSpeed, POV_WALK_SPEED + .35, POV_RUN_SPEED);
  // Keep sprint rendering on the normal scene path. The off-screen temporal
  // blur pass altered perceived exposure, so it is disabled rather than
  // attempting to compensate brightness inside the effect shader.
  const targetMotionBlur = 0;
  const blurResponse = targetMotionBlur > povMotionBlur ? 6.5 : 10;
  povMotionBlur += (targetMotionBlur - povMotionBlur) * (1 - Math.exp(-delta * blurResponse));
  const targetBobAmount = reduceCameraMotion || !povGrounded ? 0 : THREE.MathUtils.smoothstep(actualSpeed, .15, POV_WALK_SPEED * .8);
  povBobAmount += (targetBobAmount - povBobAmount) * (1 - Math.exp(-delta * 9));

  // A human gait alternates two footfalls per stride: the head rises during
  // single support, drops at each footfall, and sways once across both steps.
  // One phase represents a complete left/right stride. Length grows
  // nonlinearly from 1.65 m while walking to an exaggerated 9.2 m at full
  // sprint, producing long bounds instead of rapid baby-step cycling.
  const strideExtension = Math.pow(runMix, 1.35);
  const stepLength = THREE.MathUtils.lerp(1.65, 9.2, strideExtension);
  if (actualSpeed > .04) povStride += actualSpeed * delta / stepLength;
  const stepPhase = povStride * Math.PI * 2;
  // Two vertical support pulses and one lateral transfer per complete stride:
  // left foot, right foot, then the cycle repeats.
  const support = -Math.cos(stepPhase * 2);
  const sideToSide = Math.sin(stepPhase);
  const verticalBob = support * THREE.MathUtils.lerp(.018, .085, runMix) * povBobAmount;
  const lateralSway = sideToSide * THREE.MathUtils.lerp(.014, .05, runMix) * povBobAmount;
  const forwardSurge = Math.sin(stepPhase) * THREE.MathUtils.lerp(.012, .24, strideExtension) * povBobAmount;

  const baseEyeHeight = walkSurfaceHeight(povLocalPosition.x, povLocalPosition.z, povLocalPosition.y - povJumpOffset) + 1.72;
  let smoothedBaseEye = povLocalPosition.y - povJumpOffset;
  smoothedBaseEye += (baseEyeHeight - smoothedBaseEye) * (1 - Math.exp(-delta * 14));
  if (!povGrounded) {
    povJumpVelocity -= POV_JUMP_GRAVITY * delta;
    povJumpOffset += povJumpVelocity * delta;
    if (povJumpOffset <= 0 && povJumpVelocity < 0) {
      povJumpOffset = 0;
      povJumpVelocity = 0;
      povGrounded = true;
      povStride = Math.round(povStride * 2) / 2;
    }
  }
  povLocalPosition.y = smoothedBaseEye + povJumpOffset;
  povRenderedPosition.copy(povLocalPosition);
  povRenderedPosition.y += verticalBob;
  povRenderedPosition.x += povRight.x * lateralSway + povForward.x * forwardSurge;
  povRenderedPosition.z += povRight.y * lateralSway + povForward.y * forwardSurge;
  camera.position.copy(povRenderedPosition.applyAxisAngle(povUpAxis, towerRotation).add(towerPosition));

  const lateralSpeed = povVelocity.x * povRight.x + povVelocity.y * povRight.y;
  const forwardSpeed = povVelocity.x * povForward.x + povVelocity.y * povForward.y;
  if (actualSpeed > .01) {
    povBlurDirection.set(lateralSpeed / actualSpeed, -forwardSpeed / actualSpeed * .08);
  } else {
    povBlurDirection.set(0, 0);
  }
  const gaitPitch = reduceCameraMotion ? 0 : Math.sin(stepPhase * 2) * .0025 * povBobAmount;
  const roll = reduceCameraMotion ? 0 : -lateralSpeed / POV_RUN_SPEED * .01 + sideToSide * .004 * povBobAmount;
  camera.rotation.set(povViewPitch + gaitPitch, povViewYaw, roll, 'YXZ');

  const targetFov = 62 + (reduceCameraMotion ? 0 : runMix * 16);
  const nextFov = camera.fov + (targetFov - camera.fov) * (1 - Math.exp(-delta * 8));
  if (Math.abs(nextFov - camera.fov) > .001) {
    camera.fov = nextFov;
    camera.updateProjectionMatrix();
  }

  if (actualSpeed > .1) {
    injectMotion(THREE.MathUtils.lerp(.35, 1, Math.min(1, actualSpeed / POV_RUN_SPEED)), THREE.MathUtils.clamp((povLocalPosition.x + 85) / 170, 0, 1));
  }
  const movementState = !povGrounded ? 'Airborne' : actualSpeed < .06 ? 'Standing' : runMix > .45 ? 'Sprinting' : 'Walking';
  povSpeed.textContent = `${movementState} · ${actualSpeed.toFixed(1)} m/s · ${(actualSpeed * 3.6).toFixed(0)} km/h · x ${povWorldPosition.x.toFixed(0)} · z ${povWorldPosition.z.toFixed(0)}`;
}

function animate(now) {
  const rawDelta = Math.min(.25, (now - lastFrame) / 1000);
  const delta = Math.min(.1, rawDelta); lastFrame = now;
  if (playing) elapsed = (elapsed + delta) % duration;
  if (cameraTween) {
    const t = Math.min(1, (now - cameraTween.start) / cameraTween.duration), e = ease(t);
    camera.position.lerpVectors(cameraTween.fromP, cameraTween.toP, e); controls.target.lerpVectors(cameraTween.fromT, cameraTween.toT, e);
    if (t === 1) cameraTween = null;
  }
  fluffyGrassUniforms.time.value = now * .001;
  skyUniforms.weatherTime.value = now * .001;
  windowReflectionUniforms.time.value = now * .001;
  projectionFloors.forEach(floor => {
    const shader = floor.material.userData.shader;
    if (shader) shader.uniforms.projectionTime.value = now * .001;
  });
  updatePov(delta); updateRearDoors(delta); updateWhiteHorses(delta, now); updateRain(delta); updateMotion(delta, now); drawProjection(elapsed);
  if (controls.enabled) controls.update();
  syncGlassPathCamera(now);
  renderSceneWithGlass(now); requestAnimationFrame(animate);
}
eveningTime.addEventListener('input', event => updateExhibitionTime(Number(event.target.value)));
canvas.addEventListener('pointerdown', event => {
  if (currentView === 'pov') {
    if (document.pointerLockElement !== canvas) requestPovPointerLock();
  } else injectMotion(.7, event.offsetX / canvas.clientWidth);
});
canvas.addEventListener('pointermove', event => {
  if (currentView === 'pov') return;
  const now = performance.now();
  if (pointerSample) {
    const dt = Math.max(8, now - pointerSample.time);
    const speed = Math.hypot(event.clientX - pointerSample.x, event.clientY - pointerSample.y) / dt;
    if (speed > .035) injectMotion(Math.min(1, speed * 1.7), event.offsetX / canvas.clientWidth);
  }
  pointerSample = { x: event.clientX, y: event.clientY, time: now };
});
canvas.addEventListener('pointerleave', () => { pointerSample = null; });
document.addEventListener('mousemove', event => {
  if (currentView !== 'pov' || document.pointerLockElement !== canvas) return;
  const movementX = THREE.MathUtils.clamp(event.movementX, -500, 500);
  const movementY = THREE.MathUtils.clamp(event.movementY, -500, 500);
  povYaw -= movementX * .0019;
  povPitch = THREE.MathUtils.clamp(povPitch - movementY * .0019, -Math.PI * .47, Math.PI * .47);
});
const povControlCodes = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'];
window.addEventListener('keydown', event => {
  if (currentView !== 'pov') return;
  if (event.code === 'KeyE') {
    if (!event.repeat) toggleNearestRearDoor();
    event.preventDefault();
    return;
  }
  if (event.code === 'Space') {
    if (!event.repeat) jumpPov();
    event.preventDefault();
    return;
  }
  if (!povControlCodes.includes(event.code)) return;
  movementKeys.add(event.code);
  event.preventDefault();
});
window.addEventListener('keyup', event => movementKeys.delete(event.code));
window.addEventListener('blur', () => movementKeys.clear());
document.addEventListener('pointerlockchange', () => {
  const locked = document.pointerLockElement === canvas;
  povLockState.textContent = locked ? 'Mouse captured' : 'Click scene to look';
  povHud.classList.toggle('locked', locked);
});
document.querySelectorAll('.view-switch button').forEach(button => button.addEventListener('click', () => setView(button.dataset.view)));
window.addEventListener('resize', resize);
document.addEventListener('visibilitychange', () => { lastFrame = performance.now(); });

updateExhibitionTime(Number(eveningTime.value));
setView('audience', true);
resize();
loadWeatherOutlook();
requestAnimationFrame(animate);
