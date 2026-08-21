import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';
import { GLTFLoader } from 'three/addons/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';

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
let trackSurfaceMaterial = null;
let pointerSample = null;
let povYaw = 0;
let povPitch = 0;
let povViewYaw = 0;
let povViewPitch = 0;
let povStride = 0;
let povBobAmount = 0;
const povLocalPosition = new THREE.Vector3();
const povWorldPosition = new THREE.Vector3();
const povRenderedPosition = new THREE.Vector3();
const povVelocity = new THREE.Vector2();
const povForward = new THREE.Vector2();
const povRight = new THREE.Vector2();
const povUpAxis = new THREE.Vector3(0, 1, 0);
const movementKeys = new Set();
const reduceCameraMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
const POV_WALK_SPEED = 1.65;
const POV_RUN_SPEED = 4.8;
const WEATHER_FALLBACK = {
  temperature_2m: 16.4, relative_humidity_2m: 63, precipitation: .1,
  cloud_cover: 100, wind_speed_10m: 13.8, wind_direction_10m: 303, weather_code: 51
};
let currentWeather = { ...WEATHER_FALLBACK };

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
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
  sun.position.copy(towerPosition).addScaledVector(direction, 600);
  sun.target.position.copy(towerPosition).setY(4);
  sun.target.updateMatrixWorld();

  const daylight = THREE.MathUtils.smoothstep(solar.altitude, -6, 6);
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
const concrete = mat(0xd8d8d1);
const concreteDark = mat(0x9da19c);
const steel = mat(0x414944, { metalness: 0.52, roughness: 0.34 });
const glass = new THREE.MeshPhysicalMaterial({ color: 0x091715, metalness: 0.05, roughness: 0.18, transmission: 0.08, transparent: true, opacity: 0.92, side: THREE.DoubleSide });

const towerWidth = 6.5;
const towerDepth = 4.6;
const towerHeight = 13.127;
const windowRows = [5.8, 8.65, 11.65];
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
    if (object.isMesh) { object.castShadow = true; object.receiveShadow = true; }
  });
  officialShell.visible = currentView !== 'projector';
  manualShell.visible = currentView === 'projector';
  scene.add(officialShell);
}, undefined, error => console.warn('Official tower GLB could not be loaded; using cutaway proxy.', error));

// Ground photograph details layered at official LoD2 scale: arched base, deep
// balcony/parapet bands, panoramic glazing and the asymmetric top window.
const facadeDetails = new THREE.Group();
tower.add(facadeDetails);
const darkGlass = new THREE.MeshPhysicalMaterial({ color: 0x071211, roughness: .16, transmission: .08, transparent: true, opacity: .94, side: THREE.DoubleSide });
function facadePlane(width, height, x, y, material, z = -2.37) {
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(width, height), material);
  pane.position.set(x, y, z); pane.rotation.y = Math.PI; facadeDetails.add(pane); return pane;
}
// Three window bands visible in the supplied track-side photograph.
facadePlane(5.75, 1.5, 0, windowRows[0], darkGlass);
facadePlane(5.75, 1.55, 0, windowRows[1], darkGlass);
facadePlane(2.75, 1.22, 1.25, windowRows[2], darkGlass);
// Deep white bands and overhanging slabs.
for (const y of [4.67, 7.55, 10.48]) box(facadeDetails, [6.48, .7, .4], [0, y, -2.22], concrete);
for (const y of [4.25, 7.14, 10.08]) box(facadeDetails, [6.9, .15, 4.7], [0, y, 0], concreteDark);
box(facadeDetails, [7.15, .46, 4.9], [0, 12.88, 0], concrete);
// Mullions match the repeated narrow panes in the lower panoramic bands.
for (const y of [windowRows[0], windowRows[1]]) for (const x of [-1.9, -.95, 0, .95, 1.9]) box(facadeDetails, [.055, 1.5, .07], [x, y, -2.48], steel);
box(facadeDetails, [.06, 1.22, .07], [1.25, windowRows[2], -2.48], steel);
// Dark arched opening at ground level; the LoD2 shell itself has no openings.
const arch = new THREE.Shape();
arch.moveTo(-2.7, 0); arch.lineTo(-2.7, 2.75); arch.bezierCurveTo(-1.7, 3.8, 1.7, 3.8, 2.7, 2.75); arch.lineTo(2.7, 0); arch.closePath();
const archMesh = new THREE.Mesh(new THREE.ShapeGeometry(arch, 24), new THREE.MeshBasicMaterial({ color: 0x07100d, side: THREE.DoubleSide }));
archMesh.position.set(0, .03, -2.4); facadeDetails.add(archMesh);

// Three independent media players let movement fracture one moment across the
// three occupied floors. Canvas textures stand in for the later TouchDesigner feeds.
const horseVideoUrl = 'assets/video/muybridge-race-horse.webm';
const floorSpecs = [
  { width: 5.75, height: 1.5, x: 0, y: windowRows[0] },
  { width: 5.75, height: 1.55, x: 0, y: windowRows[1] },
  { width: 2.75, height: 1.22, x: 1.25, y: windowRows[2] }
];
const projectionFloors = floorSpecs.map((spec, floor) => {
  const canvas = document.createElement('canvas');
  canvas.width = 1024; canvas.height = 256;
  const context = canvas.getContext('2d');
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.MeshBasicMaterial({
    map: texture, transparent: true, opacity: .9, blending: THREE.AdditiveBlending,
    depthWrite: false, side: THREE.DoubleSide, toneMapped: false
  });
  const surface = facadePlane(spec.width, spec.height, spec.x, spec.y, material, -2.445);
  surface.renderOrder = 3;
  const video = document.createElement('video');
  video.src = horseVideoUrl; video.loop = true; video.muted = true;
  video.playsInline = true; video.preload = 'auto';
  video.addEventListener('loadeddata', () => {
    if (floor > 0 && video.duration) video.currentTime = (floor * .11) % video.duration;
    // The installation begins as a held frame. Only detected movement advances it.
    video.pause();
  }, { once: true });
  video.load();
  return { ...spec, floor, canvas, context, texture, material, surface, video, phase: floor * .11, hasFrame: false };
});

const towerWire = new THREE.BoxHelper(tower, 0xff6345);
towerWire.visible = false;
scene.add(towerWire);
const mappingGrid = new THREE.GridHelper(32, 16, 0xff6345, 0x6b735f);
mappingGrid.position.set(towerPosition.x, .08, towerPosition.z);
mappingGrid.visible = false;
scene.add(mappingGrid);

// Each floor needs its own rear-projection rig. The three short beams terminate
// on the inside face of their window bank and are exposed in the cutaway view.
function makeBeam(spec) {
  const projectorLocal = new THREE.Vector3(spec.x, spec.y, 1.55);
  const targetLocal = new THREE.Vector3(spec.x, spec.y, -2.12);
  const direction = targetLocal.clone().sub(projectorLocal);
  const length = direction.length();
  const beam = new THREE.Mesh(
    new THREE.CylinderGeometry(.08, spec.width * .53, length, 4, 1, true),
    new THREE.MeshBasicMaterial({ color: 0xd7ff2f, transparent: true, opacity: 0.065, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending })
  );
  beam.position.copy(projectorLocal).add(targetLocal).multiplyScalar(.5);
  beam.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  beam.visible = false;
  tower.add(beam);
  const projector = new THREE.Group();
  projector.position.copy(projectorLocal);
  box(projector, [1.05, .45, .75], [0, 0, 0], steel);
  box(projector, [.26, .26, .18], [0, 0, -.46], new THREE.MeshBasicMaterial({ color: 0xd7ff2f }));
  box(projector, [1.2, .1, .9], [0, -.3, .04], steel);
  tower.add(projector);
  return { beam, projector, position: projectorLocal, target: targetLocal };
}
const projectionRigs = floorSpecs.map(makeBeam);

function updateProjectionVisibility(solarAltitude) {
  // Rear projection has finite contrast: direct/civil daylight overwhelms it.
  // It begins to register after sunset and reaches full contrast near the end
  // of civil twilight. The nonlinear response avoids a theatrical hard switch.
  const twilight = THREE.MathUtils.smoothstep(-solarAltitude, -1.5, 5.5);
  projectionVisibility = Math.pow(twilight, 1.35);
  projectionFloors.forEach(floor => {
    floor.material.opacity = .9 * projectionVisibility;
    floor.surface.visible = projectionVisibility > .008;
  });
  projectionRigs.forEach(rig => {
    rig.beam.visible = (currentView === 'projector' || showGrid) && projectionVisibility > .008;
    rig.beam.material.opacity = .065 * projectionVisibility;
  });
}

function terrainAtTowerLocal(localX, localZ) {
  const world = new THREE.Vector3(localX, 0, localZ).applyAxisAngle(new THREE.Vector3(0, 1, 0), towerRotation).add(towerPosition);
  return terrainHeight(world.x, world.z);
}

function seededRandom(index, offset = 0) {
  return ((Math.sin(index * 127.1 + offset * 311.7) * 43758.5453) % 1 + 1) % 1;
}

// Adapted conceptually from the MIT-licensed FluffyGrass demo: alpha-cutout
// tuft cards are instanced densely, shaded from dark roots to varied tips and
// bent in the vertex shader. The implementation and generated mask are local.
const fluffyGrassUniforms = {
  time: { value: 0 },
  baseColor: { value: new THREE.Color(0x26371d) },
  tipColorA: { value: new THREE.Color(0x7fa46a) },
  tipColorB: { value: new THREE.Color(0x486339) },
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
  const cardA = new THREE.PlaneGeometry(.4, .34, 1, 2); cardA.translate(0, .17, 0);
  const cardB = cardA.clone(); cardB.rotateY(Math.PI * .5);
  const cardC = cardA.clone(); cardC.rotateY(Math.PI * .25);
  const geometry = mergeGeometries([cardA, cardB, cardC], false);
  cardA.dispose(); cardB.dispose(); cardC.dispose();

  const count = window.matchMedia('(max-width: 650px)').matches ? 7000 : 16000;
  const grass = new THREE.InstancedMesh(geometry, fluffyGrassMaterial, count);
  grass.name = 'Shader-instanced racecourse grass';
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    const lx = THREE.MathUtils.lerp(-89.5, 89.5, seededRandom(i, 21));
    const lz = THREE.MathUtils.lerp(-24.8, -10.2, seededRandom(i, 22));
    dummy.position.set(lx, terrainAtTowerLocal(lx, lz) + .03, lz);
    dummy.rotation.set(0, 0, 0);
    const width = .68 + seededRandom(i, 24) * .58;
    const height = .62 + seededRandom(i, 25) * .68;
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
    if ((lz > -27 && lz < -8) || (Math.abs(lx) < 8 && Math.abs(lz) < 8)) continue;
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

// A visible proxy for fence-mounted distance sensors. Pointer movement feeds this
// array today; OSC/WebSocket data from TouchDesigner can call injectMotion later.
const sensorNodes = [];
function addTrackSensors() {
  const sensorGroup = new THREE.Group();
  tower.add(sensorGroup);

  // The race corridor crosses the tower's viewing axis: its long direction is
  // local X, while the tower and projection face toward local -Z.
  const trackGeometry = new THREE.PlaneGeometry(180, 15, 90, 8);
  const trackPositions = trackGeometry.attributes.position;
  for (let i = 0; i < trackPositions.count; i++) {
    const lx = trackPositions.getX(i);
    const lz = -17.5 - trackPositions.getY(i);
    trackPositions.setZ(i, terrainAtTowerLocal(lx, lz) + .025);
  }
  trackPositions.needsUpdate = true;
  trackGeometry.computeVertexNormals();
  trackSurfaceMaterial = new THREE.MeshStandardMaterial({
    map: trackGrassTexture,
    bumpMap: trackGrassHeight,
    bumpScale: .075,
    emissiveMap: trackGrassTexture,
    emissive: 0x263a20,
    emissiveIntensity: .32,
    color: 0xc8d4bc,
    roughness: 1,
    metalness: 0
  });
  const trackSurface = new THREE.Mesh(trackGeometry, trackSurfaceMaterial);
  trackSurface.rotation.x = -Math.PI / 2;
  trackSurface.position.z = -17.5;
  trackSurface.receiveShadow = true;
  sensorGroup.add(trackSurface);
  addFluffyTrackGrass(sensorGroup);
  const laneMaterial = new THREE.MeshBasicMaterial({ color: 0xa9b98a, transparent: true, opacity: .24 });
  for (let x = -84; x <= 84; x += 8) box(sensorGroup, [3.7, .018, .07], [x, terrainAtTowerLocal(x, -17.5) + .05, -17.5], laneMaterial);

  const fenceMaterial = mat(0x37433b, { metalness: .45, roughness: .55 });
  for (const z of [-10, -25]) {
    for (let x = -85; x < 85; x += 10) {
      const y = terrainAtTowerLocal(x + 5, z);
      box(sensorGroup, [10.05, .055, .055], [x + 5, y + .72, z], fenceMaterial);
      box(sensorGroup, [10.05, .045, .045], [x + 5, y + 1.12, z], fenceMaterial);
    }
  }
  for (let side = 0; side < 2; side++) {
    const z = side ? -25 : -10;
    for (let i = 0; i < 18; i++) {
      const x = -85 + i * 10;
      const y = terrainAtTowerLocal(x, z);
      box(sensorGroup, [.055, 1.35, .055], [x, y + .675, z], fenceMaterial);
      const material = new THREE.MeshStandardMaterial({ color: 0x17221d, emissive: 0xd7ff2f, emissiveIntensity: .08, roughness: .3 });
      const sensor = new THREE.Mesh(new THREE.SphereGeometry(.12, 10, 8), material);
      sensor.position.set(x, y + 1.22, z); sensorGroup.add(sensor);
      sensorNodes.push({ mesh: sensor, material, x, pulse: 0 });
    }
  }
}
addTrackSensors();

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
    position: new THREE.Vector3(-22, terrainAtTowerLocal(-22, -17.5) + 1.72, -17.5).applyAxisAngle(new THREE.Vector3(0, 1, 0), towerRotation).add(towerPosition),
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
    povHud.classList.add('active');
    canvas.focus({ preventScroll: true });
    povLockState.textContent = 'w/s to move · click to look';
  } else {
    if (leavingPov && document.pointerLockElement === canvas) document.exitPointerLock?.();
    movementKeys.clear();
    povVelocity.set(0, 0);
    povBobAmount = 0;
    controls.enabled = true;
    camera.fov = 40; camera.updateProjectionMatrix();
    povHud.classList.remove('active');
    if (immediate) { camera.position.copy(preset.position); controls.target.copy(preset.target); }
    else cameraTween = { start: performance.now(), duration: 1150, fromP: camera.position.clone(), toP: preset.position.clone(), fromT: controls.target.clone(), toT: preset.target.clone() };
  }

  projectionRigs.forEach(rig => {
    rig.beam.visible = (name === 'projector' || showGrid) && projectionVisibility > .008;
    rig.projector.visible = true;
  });
  if (officialShell) officialShell.visible = name !== 'projector';
  manualShell.visible = !officialShell || name === 'projector';
  cutawayParts.forEach(part => { part.visible = name !== 'projector'; });
  towerLabel.visible = name === 'aerial';
  document.querySelectorAll('.view-switch button').forEach(b => b.classList.toggle('active', b.dataset.view === name));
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
}

function updatePov(delta) {
  if (currentView !== 'pov') return;
  const forwardInput = (movementKeys.has('KeyW') || movementKeys.has('ArrowUp') ? 1 : 0) - (movementKeys.has('KeyS') || movementKeys.has('ArrowDown') ? 1 : 0);
  const strafeInput = (movementKeys.has('KeyD') || movementKeys.has('ArrowRight') ? 1 : 0) - (movementKeys.has('KeyA') || movementKeys.has('ArrowLeft') ? 1 : 0);
  const hasInput = forwardInput !== 0 || strafeInput !== 0;
  const wantsToRun = hasInput && (movementKeys.has('ShiftLeft') || movementKeys.has('ShiftRight'));
  const targetSpeed = wantsToRun ? POV_RUN_SPEED : hasInput ? POV_WALK_SPEED : 0;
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
  const speedChangeRate = !hasInput ? 14 : targetSpeed > currentSpeed ? (wantsToRun ? 5.5 : 7) : 10;
  const speedDifference = targetSpeed - currentSpeed;
  const nextSpeed = currentSpeed + THREE.MathUtils.clamp(speedDifference, -speedChangeRate * delta, speedChangeRate * delta);
  if (hasInput) {
    povVelocity.set(targetVelocityX, targetVelocityZ).multiplyScalar(nextSpeed / targetSpeed);
  } else if (currentSpeed > 0) {
    povVelocity.multiplyScalar(nextSpeed / currentSpeed);
  }

  povLocalPosition.x += povVelocity.x * delta;
  povLocalPosition.z += povVelocity.y * delta;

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
  const targetBobAmount = reduceCameraMotion ? 0 : THREE.MathUtils.smoothstep(actualSpeed, .15, POV_WALK_SPEED * .8);
  povBobAmount += (targetBobAmount - povBobAmount) * (1 - Math.exp(-delta * 9));

  // A human gait alternates two footfalls per stride: the head rises during
  // single support, drops at each footfall, and sways once across both steps.
  const stepLength = THREE.MathUtils.lerp(.72, 1.25, runMix);
  if (actualSpeed > .04) povStride += actualSpeed * delta / stepLength;
  const stepPhase = povStride * Math.PI * 2;
  const support = -Math.cos(stepPhase);
  const sideToSide = Math.sin(stepPhase * .5);
  const verticalBob = support * THREE.MathUtils.lerp(.018, .042, runMix) * povBobAmount;
  const lateralSway = sideToSide * THREE.MathUtils.lerp(.014, .026, runMix) * povBobAmount;

  const eyeHeight = terrainAtTowerLocal(povLocalPosition.x, povLocalPosition.z) + 1.72;
  povLocalPosition.y += (eyeHeight - povLocalPosition.y) * (1 - Math.exp(-delta * 14));
  povRenderedPosition.copy(povLocalPosition);
  povRenderedPosition.y += verticalBob;
  povRenderedPosition.x += povRight.x * lateralSway;
  povRenderedPosition.z += povRight.y * lateralSway;
  camera.position.copy(povRenderedPosition.applyAxisAngle(povUpAxis, towerRotation).add(towerPosition));

  const lateralSpeed = povVelocity.x * povRight.x + povVelocity.y * povRight.y;
  const gaitPitch = reduceCameraMotion ? 0 : Math.sin(stepPhase) * .0025 * povBobAmount;
  const roll = reduceCameraMotion ? 0 : -lateralSpeed / POV_RUN_SPEED * .01 + sideToSide * .004 * povBobAmount;
  camera.rotation.set(povViewPitch + gaitPitch, povViewYaw, roll, 'YXZ');

  const targetFov = 62 + (reduceCameraMotion ? 0 : runMix * 2);
  const nextFov = camera.fov + (targetFov - camera.fov) * (1 - Math.exp(-delta * 5));
  if (Math.abs(nextFov - camera.fov) > .001) {
    camera.fov = nextFov;
    camera.updateProjectionMatrix();
  }

  if (actualSpeed > .1) {
    injectMotion(THREE.MathUtils.lerp(.35, 1, Math.min(1, actualSpeed / POV_RUN_SPEED)), THREE.MathUtils.clamp((povLocalPosition.x + 85) / 170, 0, 1));
  }
  const movementState = actualSpeed < .06 ? 'Standing' : runMix > .45 ? 'Running' : 'Walking';
  povSpeed.textContent = `${movementState} · ${actualSpeed.toFixed(1)} m/s · x ${povWorldPosition.x.toFixed(0)} · z ${povWorldPosition.z.toFixed(0)}`;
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
  updatePov(delta); updateRain(delta); updateMotion(delta, now); drawProjection(elapsed);
  if (controls.enabled) controls.update();
  renderer.render(scene, camera); requestAnimationFrame(animate);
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
  if (currentView !== 'pov' || !povControlCodes.includes(event.code)) return;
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
