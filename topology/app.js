import * as THREE from 'three';
import { OrbitControls } from 'three/addons/OrbitControls.js';

const canvas = document.querySelector('#scene');
const loading = document.querySelector('#loading');
const yearValue = document.querySelector('#yearValue');
const sourceType = document.querySelector('#sourceType');
const phaseTitle = document.querySelector('#phaseTitle');
const yearNote = document.querySelector('#yearNote');
const courseValue = document.querySelector('#courseValue');
const surroundValue = document.querySelector('#surroundValue');
const waterValue = document.querySelector('#waterValue');
const evidenceLabel = document.querySelector('#evidenceLabel');
const timelineMode = document.querySelector('#timelineMode');
const timelineOutput = document.querySelector('#timelineOutput');
const slider = document.querySelector('#yearSlider');
const yearButtons = document.querySelector('#yearButtons');
const playButton = document.querySelector('#play');
const viewButtons = [...document.querySelectorAll('[data-view]')];
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const [data, heightImage] = await Promise.all([
  fetch('assets/topology.json').then(response => response.json()),
  loadImage('assets/dgm-height.png')
]);
const years = data.years;
const WORLD_WIDTH = data.worldMetres.width / 10;
const WORLD_DEPTH = data.worldMetres.depth / 10;
const HEIGHT_EXAGGERATION = 2.5;
const heightCanvas = document.createElement('canvas');
heightCanvas.width = heightImage.naturalWidth;
heightCanvas.height = heightImage.naturalHeight;
const heightContext = heightCanvas.getContext('2d', { willReadFrequently: true });
heightContext.drawImage(heightImage, 0, 0);
const heightPixels = heightContext.getImageData(0, 0, heightCanvas.width, heightCanvas.height).data;

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
  });
}

function terrainHeight(u, v) {
  const x = Math.max(0, Math.min(heightCanvas.width - 1, Math.round(u * (heightCanvas.width - 1))));
  const y = Math.max(0, Math.min(heightCanvas.height - 1, Math.round(v * (heightCanvas.height - 1))));
  const metres = heightPixels[(y * heightCanvas.width + x) * 4] / 255 * 12.5;
  return (metres - 3.75) / 10 * HEIGHT_EXAGGERATION;
}

function worldPoint(u, v, lift = 0) {
  return new THREE.Vector3(
    (u - .5) * WORLD_WIDTH,
    terrainHeight(u, v) + lift,
    (v - .5) * WORLD_DEPTH
  );
}

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.8));
renderer.setSize(innerWidth, innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b100d);
scene.fog = new THREE.FogExp2(0x0b100d, .0032);
const camera = new THREE.PerspectiveCamera(36, innerWidth / innerHeight, .1, 1200);
camera.position.set(108, 92, 145);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = .065;
controls.target.set(0, 0, 0);
controls.minDistance = 45;
controls.maxDistance = 620;
controls.maxPolarAngle = Math.PI * .485;

scene.add(new THREE.HemisphereLight(0xcbd8cb, 0x121712, 1.35));
const sun = new THREE.DirectionalLight(0xfff1d0, 2.2);
sun.position.set(-100, 180, 75);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -130;
sun.shadow.camera.right = 130;
sun.shadow.camera.top = 130;
sun.shadow.camera.bottom = -130;
scene.add(sun);

const textureLoader = new THREE.TextureLoader();
const fallbackFlags = new Array(years.length).fill(false);
const textures = await Promise.all(years.map(async (entry, index) => {
  try {
    const texture = await textureLoader.loadAsync(`assets/${entry.image}`);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    return texture;
  } catch {
    // Protected research frames are gitignored. The public-safe fallback is a
    // declared qualitative drawing, never a substitute presented as imagery.
    fallbackFlags[index] = true;
    return makeTopologyDiagram(entry);
  }
}));

function makeTopologyDiagram(entry) {
  const diagram = document.createElement('canvas');
  diagram.width = 1200;
  diagram.height = 711;
  const context = diagram.getContext('2d');
  context.fillStyle = '#d9d3c1';
  context.fillRect(0, 0, diagram.width, diagram.height);
  context.strokeStyle = 'rgba(30,39,31,.27)';
  context.lineWidth = 1;

  // Parcel/grid structure remains visible beneath the later urban envelope.
  for (let row = 0; row < 18; row++) {
    const y = 25 + row * 39;
    context.beginPath();
    context.moveTo(0, y + Math.sin(row) * 12);
    context.lineTo(diagram.width, y - Math.cos(row * 1.7) * 9);
    context.stroke();
  }
  for (let column = 0; column < 15; column++) {
    const x = 20 + column * 83;
    context.beginPath();
    context.moveTo(x, 0);
    context.lineTo(x + (column % 3 - 1) * 70, diagram.height);
    context.stroke();
  }

  // The urban field is deliberately diagrammatic: density encodes the
  // qualitative enclosure reading stored with each date, not building counts.
  const blockCount = Math.round(entry.urban * 150);
  let seed = entry.year;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  context.fillStyle = 'rgba(27,34,28,.68)';
  for (let i = 0; i < blockCount; i++) {
    let x, y;
    do {
      x = random() * diagram.width;
      y = random() * diagram.height;
    } while (x > 300 && x < 930 && y > 245 && y < 480);
    const w = 12 + random() * 55;
    const h = 5 + random() * 15;
    context.save();
    context.translate(x, y);
    context.rotate((random() - .5) * .35);
    context.fillRect(-w / 2, -h / 2, w, h);
    context.restore();
  }

  if (entry.year >= 1924) {
    context.strokeStyle = entry.year <= 2019 ? '#315bff' : 'rgba(49,91,255,.42)';
    context.lineWidth = entry.year <= 2019 ? 6 : 3;
    context.beginPath();
    context.ellipse(623, 351, 285, 91, 0, 0, Math.PI * 2);
    context.stroke();
    context.strokeStyle = 'rgba(49,91,255,.42)';
    context.lineWidth = 2;
    context.beginPath();
    context.ellipse(623, 351, 268, 76, 0, 0, Math.PI * 2);
    context.stroke();
    context.fillStyle = 'rgba(49,91,255,.2)';
    context.beginPath();
    context.ellipse(entry.year >= 2025 ? 760 : 610, 360, entry.year >= 2025 ? 82 : 55, 18, -.1, 0, Math.PI * 2);
    context.fill();
  }

  context.fillStyle = '#111712';
  context.fillRect(25, 25, 300, 74);
  context.fillStyle = '#d7ff43';
  context.font = '600 31px Moderat, Arial, sans-serif';
  context.fillText(`${entry.year} / TOPOLOGY DRAWING`, 43, 60);
  context.fillStyle = '#e6e2d5';
  context.font = '400 14px Moderat, Arial, sans-serif';
  context.fillText('SOURCE FRAME NOT DISTRIBUTED', 43, 83);

  const texture = new THREE.CanvasTexture(diagram);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return texture;
}

const terrainGeometry = new THREE.PlaneGeometry(WORLD_WIDTH, WORLD_DEPTH, 180, 178);
const terrainPositions = terrainGeometry.attributes.position;
const terrainUvs = terrainGeometry.attributes.uv;
for (let i = 0; i < terrainPositions.count; i++) {
  const u = terrainUvs.getX(i);
  const v = 1 - terrainUvs.getY(i);
  terrainPositions.setZ(i, terrainHeight(u, v));
}
terrainPositions.needsUpdate = true;
terrainGeometry.computeVertexNormals();

function makeTerrainMaterial(texture, opacity = 1) {
  return new THREE.MeshStandardMaterial({
    map: texture,
    color: 0xe3e0d5,
    roughness: .88,
    metalness: 0,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    depthWrite: opacity === 1
  });
}

const surfaceGroup = new THREE.Group();
scene.add(surfaceGroup);
const terrainA = new THREE.Mesh(terrainGeometry, makeTerrainMaterial(textures[0]));
terrainA.rotation.x = -Math.PI / 2;
terrainA.receiveShadow = true;
const terrainB = new THREE.Mesh(terrainGeometry, makeTerrainMaterial(textures[0], 0));
terrainB.rotation.x = -Math.PI / 2;
terrainB.position.y = .035;
terrainB.material.depthWrite = false;
surfaceGroup.add(terrainA, terrainB);

// A dark plinth establishes the map as a measured object rather than an
// infinitely extending landscape.
const plinth = new THREE.Mesh(
  new THREE.BoxGeometry(WORLD_WIDTH + 2, 2.8, WORLD_DEPTH + 2),
  new THREE.MeshStandardMaterial({ color: 0x121713, roughness: .96 })
);
plinth.position.y = -2.5;
plinth.receiveShadow = true;
surfaceGroup.add(plinth);

const edge = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(WORLD_WIDTH + 2, 2.8, WORLD_DEPTH + 2)),
  new THREE.LineBasicMaterial({ color: 0x717970, transparent: true, opacity: .42 })
);
edge.position.copy(plinth.position);
surfaceGroup.add(edge);

function signedPower(value, exponent) {
  return Math.sign(value) * Math.pow(Math.abs(value), exponent);
}

function courseUv(progress, inset = 0) {
  const angle = progress * Math.PI * 2;
  return {
    u: .519 + (.238 - inset) * signedPower(Math.cos(angle), .64),
    v: .493 + (.116 - inset * .55) * signedPower(Math.sin(angle), .64)
  };
}

function makeCourseGeometry(flatY = null, offsetX = 0, offsetZ = 0) {
  const points = [];
  for (let i = 0; i < 240; i++) {
    const uv = courseUv(i / 240);
    const point = flatY === null
      ? worldPoint(uv.u, uv.v, .38)
      : new THREE.Vector3((uv.u - .5) * WORLD_WIDTH, flatY, (uv.v - .5) * WORLD_DEPTH);
    point.x += offsetX;
    point.z += offsetZ;
    points.push(point);
  }
  return new THREE.BufferGeometry().setFromPoints(points);
}

const trackMaterial = new THREE.LineBasicMaterial({ color: 0xd7ff43, transparent: true, opacity: 0 });
const trackLine = new THREE.LineLoop(makeCourseGeometry(), trackMaterial);
surfaceGroup.add(trackLine);

const innerTrack = new THREE.LineLoop(
  (() => {
    const points = [];
    for (let i = 0; i < 240; i++) {
      const uv = courseUv(i / 240, .012);
      points.push(worldPoint(uv.u, uv.v, .4));
    }
    return new THREE.BufferGeometry().setFromPoints(points);
  })(),
  new THREE.LineBasicMaterial({ color: 0xd7ff43, transparent: true, opacity: 0 })
);
surfaceGroup.add(innerTrack);

const boundaryPoints = data.siteBoundary.map(([u, v]) => worldPoint(u, v, .5));
const boundaryLine = new THREE.Line(
  new THREE.BufferGeometry().setFromPoints(boundaryPoints),
  new THREE.LineDashedMaterial({ color: 0x315bff, dashSize: 1.2, gapSize: .75, transparent: true, opacity: .8 })
);
boundaryLine.computeLineDistances();
surfaceGroup.add(boundaryLine);

// North-south/east-west registration lines expose the shared georeferencing.
const registrationMaterial = new THREE.LineBasicMaterial({ color: 0xebe8dd, transparent: true, opacity: .2 });
for (const [a, b] of [
  [worldPoint(.5, 0, .2), worldPoint(.5, 1, .2)],
  [worldPoint(0, .5, .2), worldPoint(1, .5, .2)]
]) {
  surfaceGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, b]), registrationMaterial));
}

const stackGroup = new THREE.Group();
stackGroup.visible = false;
scene.add(stackGroup);
const stackMeshes = [];
const stackTracks = [];
const stackLabels = [];
const flatGeometry = new THREE.PlaneGeometry(WORLD_WIDTH, WORLD_DEPTH, 1, 1);

years.forEach((entry, index) => {
  const shiftX = (index - (years.length - 1) / 2) * 7;
  const shiftZ = (index - (years.length - 1) / 2) * -2.7;
  const level = index * 12;
  const material = new THREE.MeshBasicMaterial({
    map: textures[index],
    color: 0xffffff,
    transparent: true,
    opacity: index === 0 ? .9 : .24,
    side: THREE.DoubleSide,
    depthWrite: false
  });
  const mesh = new THREE.Mesh(flatGeometry, material);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(shiftX, level, shiftZ);
  mesh.renderOrder = index;
  stackGroup.add(mesh);
  stackMeshes.push(mesh);

  const line = new THREE.LineLoop(
    makeCourseGeometry(level + .18, shiftX, shiftZ),
    new THREE.LineBasicMaterial({ color: 0xd7ff43, transparent: true, opacity: index === 0 ? 0 : 0 })
  );
  line.renderOrder = index + 20;
  stackGroup.add(line);
  stackTracks.push(line);

  const label = makeYearSprite(entry.year);
  label.position.set(-WORLD_WIDTH / 2 + shiftX - 10, level + 2, -WORLD_DEPTH / 2 + shiftZ + 8);
  label.material.opacity = index === 0 ? 1 : .35;
  label.renderOrder = 50;
  stackGroup.add(label);
  stackLabels.push(label);
});

function makeYearSprite(year) {
  const labelCanvas = document.createElement('canvas');
  labelCanvas.width = 256;
  labelCanvas.height = 64;
  const context = labelCanvas.getContext('2d');
  context.fillStyle = '#0a0e0b';
  context.fillRect(0, 0, 256, 64);
  context.strokeStyle = '#d7ff43';
  context.lineWidth = 2;
  context.strokeRect(1, 1, 254, 62);
  context.fillStyle = '#d7ff43';
  context.font = '600 31px Moderat, Arial, sans-serif';
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(String(year), 128, 34);
  const texture = new THREE.CanvasTexture(labelCanvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false }));
  sprite.scale.set(21, 5.25, 1);
  return sprite;
}

let selectedIndex = 0;
let displayedIndex = 0;
let transition = 1;
let currentView = 'surface';
let playing = false;
let playElapsed = 0;
let lastFrame = performance.now();
let cameraTween = null;

function trackVisibility(index) {
  const year = years[index].year;
  if (year < 1924) return .04;
  if (year <= 2019) return .95;
  return .24;
}

function setYear(index, immediate = false) {
  index = THREE.MathUtils.clamp(Math.round(index), 0, years.length - 1);
  selectedIndex = index;
  const entry = years[index];
  yearValue.textContent = entry.year;
  sourceType.textContent = fallbackFlags[index] ? `${entry.source} · topology drawing` : entry.source;
  phaseTitle.textContent = entry.phase;
  yearNote.textContent = entry.note;
  courseValue.textContent = entry.course;
  surroundValue.textContent = entry.surround;
  waterValue.textContent = entry.water;
  evidenceLabel.textContent = fallbackFlags[index] ? 'DRAWING' : entry.source.includes('map') ? 'MAP' : entry.source.includes('orthophoto') ? 'ORTHO' : 'AERIAL';
  timelineOutput.textContent = `${String(index + 1).padStart(2, '0')} / ${String(years.length).padStart(2, '0')}`;
  slider.value = index;
  slider.style.setProperty('--position', `${index / (years.length - 1) * 100}%`);
  [...yearButtons.children].forEach((button, buttonIndex) => button.classList.toggle('active', buttonIndex === index));

  if (immediate) {
    displayedIndex = index;
    terrainA.material.map = textures[index];
    terrainB.material.opacity = 0;
    transition = 1;
  } else if (index !== displayedIndex || transition < 1) {
    terrainB.material.map = textures[index];
    terrainB.material.needsUpdate = true;
    transition = 0;
  }

  trackMaterial.opacity = trackVisibility(index);
  innerTrack.material.opacity = trackVisibility(index) * .55;
  stackMeshes.forEach((mesh, meshIndex) => {
    mesh.material.opacity = meshIndex === index ? .9 : .24;
    mesh.material.color.set(meshIndex === index ? 0xffffff : 0xb6bbb6);
  });
  stackTracks.forEach((line, lineIndex) => {
    line.material.opacity = lineIndex === index ? trackVisibility(index) : 0;
  });
  stackLabels.forEach((label, labelIndex) => { label.material.opacity = labelIndex === index ? 1 : .26; });
}

function setView(view) {
  currentView = view;
  surfaceGroup.visible = view === 'surface';
  stackGroup.visible = view === 'stack';
  viewButtons.forEach(button => button.classList.toggle('active', button.dataset.view === view));
  timelineMode.textContent = view === 'surface' ? 'Georeferenced terrain surface' : 'Exploded chronological stack';
  scene.fog.density = view === 'surface' ? .0032 : .00125;
  const position = view === 'surface'
    ? new THREE.Vector3(108, 92, 145)
    : new THREE.Vector3(300, 205, 300);
  const target = view === 'surface'
    ? new THREE.Vector3(0, 0, 0)
    : new THREE.Vector3(0, 56, 0);
  cameraTween = {
    fromPosition: camera.position.clone(),
    fromTarget: controls.target.clone(),
    position,
    target,
    elapsed: 0,
    duration: reduceMotion ? .001 : 1.15
  };
}

function togglePlay(force) {
  playing = typeof force === 'boolean' ? force : !playing;
  playElapsed = 0;
  playButton.classList.toggle('active', playing);
  playButton.querySelector('span').textContent = playing ? 'Pause chronology' : 'Play chronology';
}

years.forEach((entry, index) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = entry.year;
  button.addEventListener('click', () => { togglePlay(false); setYear(index); });
  yearButtons.append(button);
});
slider.addEventListener('input', () => { togglePlay(false); setYear(Number(slider.value)); });
viewButtons.forEach(button => button.addEventListener('click', () => setView(button.dataset.view)));
playButton.addEventListener('click', () => togglePlay());
window.addEventListener('keydown', event => {
  if (event.code === 'Space' && event.target.tagName !== 'INPUT') {
    event.preventDefault();
    togglePlay();
  }
  if (event.key === 'ArrowRight') { togglePlay(false); setYear((selectedIndex + 1) % years.length); }
  if (event.key === 'ArrowLeft') { togglePlay(false); setYear((selectedIndex - 1 + years.length) % years.length); }
});

function easeInOut(value) {
  return value < .5 ? 4 * value * value * value : 1 - Math.pow(-2 * value + 2, 3) / 2;
}

function animate(now) {
  const delta = Math.min((now - lastFrame) / 1000, .1);
  lastFrame = now;

  if (transition < 1) {
    transition = Math.min(1, transition + delta / (reduceMotion ? .01 : 1.15));
    const mix = easeInOut(transition);
    terrainA.material.opacity = 1 - mix;
    terrainB.material.opacity = mix;
    if (transition === 1) {
      displayedIndex = selectedIndex;
      terrainA.material.map = textures[displayedIndex];
      terrainA.material.needsUpdate = true;
      terrainA.material.opacity = 1;
      terrainB.material.opacity = 0;
    }
  }

  if (playing) {
    playElapsed += delta;
    if (playElapsed >= 2.6) {
      playElapsed = 0;
      const next = (selectedIndex + 1) % years.length;
      setYear(next);
    }
  }

  if (cameraTween) {
    cameraTween.elapsed += delta;
    const t = easeInOut(Math.min(1, cameraTween.elapsed / cameraTween.duration));
    camera.position.lerpVectors(cameraTween.fromPosition, cameraTween.position, t);
    controls.target.lerpVectors(cameraTween.fromTarget, cameraTween.target, t);
    if (t === 1) cameraTween = null;
  }

  controls.update();
  renderer.render(scene, camera);
  requestAnimationFrame(animate);
}

function resize() {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.8));
  renderer.setSize(innerWidth, innerHeight);
}
window.addEventListener('resize', resize);

const query = new URLSearchParams(location.search);
const requestedYear = Number(query.get('year'));
const initialIndex = years.findIndex(entry => entry.year === requestedYear);
setYear(initialIndex >= 0 ? initialIndex : 0, true);
if (query.get('view') === 'stack') setView('stack');
renderer.compile(scene, camera);
loading.classList.add('done');
requestAnimationFrame(animate);
