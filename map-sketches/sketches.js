const stage = document.querySelector('#mapStage');
const canvas = document.querySelector('#overlay');
const ctx = canvas.getContext('2d');
const layers = {
  1860: document.querySelector('.map-1860'),
  1924: document.querySelector('.map-1924'),
  2025: document.querySelector('.map-2025')
};
const modeButtons = [...document.querySelectorAll('[data-mode]')];
const timeBlend = document.querySelector('#timeBlend');
const yearScrub = document.querySelector('#yearScrub');
const speedScrub = document.querySelector('#speedScrub');
const timeOutput = document.querySelector('#timeOutput');
const spanOutput = document.querySelector('#spanOutput');
const speedOutput = document.querySelector('#speedOutput');
const mapYear = document.querySelector('#mapYear');
const mapState = document.querySelector('#mapState');
const scanLabel = document.querySelector('#scanLabel');
const readoutKicker = document.querySelector('#readoutKicker');
const readoutValue = document.querySelector('#readoutValue');
const readoutText = document.querySelector('#readoutText');
const studyNumber = document.querySelector('#studyNumber');
const studyTitle = document.querySelector('#studyTitle');
const controls = {
  strata: document.querySelector('#timeControl'),
  span: document.querySelector('#spanControl'),
  motion: document.querySelector('#motionControl')
};

const SOURCE_WIDTH = 1800;
const SOURCE_HEIGHT = 1067;
const BOUNDS = { west: 8.881, east: 8.908, south: 53.0655, north: 53.0815 };
const COLORS = { ink: '#111411', paper: '#eeeade', acid: '#d7ff43', blue: '#315bff', red: '#ff4e2f' };
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
let mode = 'strata';
let strataTime = 0;
let width = 1;
let height = 1;
let imageScale = 1;
let imageOffsetX = 0;
let imageOffsetY = 0;
let pointer = { x: .515, y: .49, active: false };
let motionPhase = .08;
let previousFrame = performance.now();

function setRangeFill(input) {
  const min = Number(input.min);
  const max = Number(input.max);
  const position = (Number(input.value) - min) / (max - min) * 100;
  input.style.setProperty('--position', `${position}%`);
}

function resizeCanvas() {
  const rect = stage.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  width = rect.width;
  height = rect.height;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  imageScale = Math.max(width / SOURCE_WIDTH, height / SOURCE_HEIGHT);
  imageOffsetX = (width - SOURCE_WIDTH * imageScale) / 2;
  imageOffsetY = (height - SOURCE_HEIGHT * imageScale) / 2;
}

function imagePoint(u, v) {
  return {
    x: imageOffsetX + u * SOURCE_WIDTH * imageScale,
    y: imageOffsetY + v * SOURCE_HEIGHT * imageScale
  };
}

function sourcePoint(screenX, screenY) {
  return {
    x: (screenX - imageOffsetX) / (SOURCE_WIDTH * imageScale),
    y: (screenY - imageOffsetY) / (SOURCE_HEIGHT * imageScale)
  };
}

// Interpretive trace of the outer 1924 course. A superellipse approximates
// the long straights and tighter turns visible in the georeferenced raster.
function coursePoint(progress, inset = 0) {
  const angle = progress * Math.PI * 2;
  const exponent = .64;
  const signedPower = value => Math.sign(value) * Math.pow(Math.abs(value), exponent);
  const rx = .238 - inset;
  const ry = .116 - inset * .55;
  const u = .519 + rx * signedPower(Math.cos(angle));
  const v = .493 + ry * signedPower(Math.sin(angle));
  return imagePoint(u, v);
}

function drawCourse(color, alpha = 1, inset = 0, lineWidth = 1.4) {
  ctx.beginPath();
  for (let i = 0; i <= 240; i++) {
    const point = coursePoint(i / 240, inset);
    if (i === 0) ctx.moveTo(point.x, point.y);
    else ctx.lineTo(point.x, point.y);
  }
  ctx.closePath();
  ctx.strokeStyle = color;
  ctx.globalAlpha = alpha;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function drawLabel(text, x, y, color = COLORS.ink, align = 'left') {
  ctx.font = '600 10px Moderat, Arial, sans-serif';
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function drawStrata() {
  const point = imagePoint(pointer.x, pointer.y);
  ctx.save();
  ctx.strokeStyle = COLORS.blue;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 5]);
  ctx.beginPath();
  ctx.moveTo(point.x, 0);
  ctx.lineTo(point.x, height);
  ctx.moveTo(0, point.y);
  ctx.lineTo(width, point.y);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.fillStyle = COLORS.blue;
  ctx.fillRect(point.x - 4, point.y - 4, 8, 8);
  const longitude = BOUNDS.west + pointer.x * (BOUNDS.east - BOUNDS.west);
  const latitude = BOUNDS.north - pointer.y * (BOUNDS.north - BOUNDS.south);
  const labelOnRight = point.x < width * .7;
  const labelX = labelOnRight ? point.x + 13 : point.x - 13;
  const align = labelOnRight ? 'left' : 'right';
  drawLabel(`${latitude.toFixed(5)}° N`, labelX, point.y - 8, COLORS.blue, align);
  drawLabel(`${longitude.toFixed(5)}° E`, labelX, point.y + 7, COLORS.blue, align);

  drawCourse(COLORS.ink, .38, 0, 1);
  const tower = imagePoint(.361, .54);
  ctx.beginPath();
  ctx.arc(tower.x, tower.y, 5, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.red;
  ctx.fill();
  drawLabel('COMMENTATOR TOWER', tower.x + 10, tower.y, COLORS.red);
  ctx.restore();
}

function drawSpan() {
  const year = Number(yearScrub.value);
  const active = year - 1907;
  drawCourse(COLORS.blue, .9, 0, 1.5);
  drawCourse(COLORS.blue, .5, .013, 1);

  for (let i = 0; i < 111; i++) {
    const p = i / 111;
    const point = coursePoint(p);
    const ahead = coursePoint((p + .0015) % 1);
    const tangentX = ahead.x - point.x;
    const tangentY = ahead.y - point.y;
    const length = Math.hypot(tangentX, tangentY) || 1;
    const normalX = tangentY / length;
    const normalY = -tangentX / length;
    const selected = i <= active;
    const tick = i % 10 === 0 || i === active ? 10 : 5;
    ctx.beginPath();
    ctx.moveTo(point.x + normalX * 3, point.y + normalY * 3);
    ctx.lineTo(point.x + normalX * tick, point.y + normalY * tick);
    ctx.strokeStyle = selected ? COLORS.acid : 'rgba(17,20,17,.45)';
    ctx.lineWidth = i === active ? 3 : 1;
    ctx.stroke();
  }

  const current = coursePoint(active / 111);
  ctx.beginPath();
  ctx.arc(current.x, current.y, 7, 0, Math.PI * 2);
  ctx.fillStyle = COLORS.acid;
  ctx.fill();
  ctx.strokeStyle = COLORS.ink;
  ctx.lineWidth = 2;
  ctx.stroke();
  drawLabel(String(year), current.x + (current.x > width * .7 ? -13 : 13), current.y - 12, COLORS.ink, current.x > width * .7 ? 'right' : 'left');

  const first = coursePoint(0);
  const last = coursePoint(111 / 112);
  drawLabel('1907 / BEGIN', first.x - 10, first.y - 17, COLORS.blue, 'right');
  drawLabel('2018 / END', last.x - 9, last.y + 18, COLORS.blue, 'right');
}

function drawMotion(delta) {
  const speed = Number(speedScrub.value);
  if (!reduceMotion) motionPhase = (motionPhase + delta * speed * .0000025) % 1;
  drawCourse(COLORS.paper, .55, 0, 1.2);
  drawCourse(COLORS.paper, .25, .013, 1);

  const trailCount = Math.ceil(speed / 4.5);
  const trailLength = speed / 45 * .075;
  for (let i = 0; i < 15; i++) {
    const base = (motionPhase + i / 15) % 1;
    for (let trail = trailCount; trail >= 0; trail--) {
      const offset = trailCount ? trail / trailCount * trailLength : 0;
      const point = coursePoint((base - offset + 1) % 1, .006 + (i % 3) * .0025);
      const alpha = trailCount ? Math.pow(1 - trail / (trailCount + 1), 1.7) : 1;
      const radius = trail === 0 ? 4.2 : 2.1;
      ctx.beginPath();
      ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
      ctx.fillStyle = trail === 0 ? COLORS.acid : `rgba(215,255,67,${alpha * .5})`;
      ctx.fill();
    }
  }

  const center = imagePoint(.519, .493);
  ctx.fillStyle = 'rgba(17,20,17,.76)';
  ctx.fillRect(center.x - 63, center.y - 27, 126, 54);
  drawLabel(speed < .05 ? 'STILL / 15' : `${speed.toFixed(1)} KM/H`, center.x, center.y - 7, COLORS.acid, 'center');
  ctx.font = '400 8px Moderat, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = COLORS.paper;
  ctx.fillText(speed < .05 ? 'FRAME HELD' : 'FRAME RELEASED', center.x, center.y + 10);
}

function render(now) {
  const delta = Math.min(now - previousFrame, 50);
  previousFrame = now;
  ctx.clearRect(0, 0, width, height);
  if (mode === 'strata') drawStrata();
  if (mode === 'span') drawSpan();
  if (mode === 'motion') drawMotion(delta);
  requestAnimationFrame(render);
}

function setLayerBlend(value) {
  const amount = Number(value);
  strataTime = amount;
  let label;
  if (amount <= 50) {
    const mix = amount / 50;
    layers[1860].style.opacity = '1';
    layers[1924].style.opacity = String(mix);
    layers[2025].style.opacity = '0';
    label = amount === 0 ? '1860' : amount === 50 ? '1924' : '1860 ↔ 1924';
  } else {
    const mix = (amount - 50) / 50;
    layers[1860].style.opacity = '0';
    layers[1924].style.opacity = '1';
    layers[2025].style.opacity = String(mix);
    label = amount === 100 ? '2025' : '1924 ↔ 2025';
  }
  timeOutput.textContent = label;
  mapYear.textContent = label;
  mapState.textContent = amount < 25 ? 'FIELD / PARCEL' : amount < 75 ? 'RENNPLATZ / COURSE' : 'FORMER COURSE / TRACE';
  scanLabel.textContent = amount === 0 ? 'ARCHIVE A' : amount === 50 ? 'ARCHIVE B' : amount === 100 ? 'AERIAL C' : 'LAYER DISSOLVE';
  readoutKicker.textContent = 'Visible source';
  readoutValue.textContent = amount === 0 ? '1860' : amount === 50 ? '1924' : amount === 100 ? '2025' : `${Math.round(amount)}%`;
  readoutText.textContent = amount < 25
    ? 'Agricultural parcels occupy the future course. No racecourse is drawn.'
    : amount < 75
      ? 'The mapped Rennplatz interrupts the parcel grid with an oval, paths and water.'
      : 'The course survives as a pale spatial residue inside the contemporary city.';
  setRangeFill(timeBlend);
}

function showFixedLayer(year) {
  layers[1860].style.opacity = year === 1860 ? '1' : '0';
  layers[1924].style.opacity = year === 1924 ? '1' : '0';
  layers[2025].style.opacity = year === 2025 ? '1' : '0';
}

function setMode(nextMode) {
  mode = nextMode;
  modeButtons.forEach(button => button.classList.toggle('active', button.dataset.mode === mode));
  Object.entries(controls).forEach(([name, element]) => { element.hidden = name !== mode; });

  if (mode === 'strata') {
    studyNumber.textContent = '01';
    studyTitle.textContent = 'Temporal strata';
    setLayerBlend(strataTime);
  } else if (mode === 'span') {
    studyNumber.textContent = '02';
    studyTitle.textContent = 'Operating span';
    showFixedLayer(1924);
    mapYear.textContent = '1907—2018';
    mapState.textContent = '111 YEARS / ONE PERIMETER';
    scanLabel.textContent = 'DURATION MAP';
    updateSpan();
  } else {
    studyNumber.textContent = '03';
    studyTitle.textContent = 'Movement score';
    showFixedLayer(2025);
    mapYear.textContent = 'NOW';
    mapState.textContent = 'SIMULATED BODIES / OLD COURSE';
    scanLabel.textContent = 'MOTION STUDY';
    updateSpeed();
  }
}

function updateSpan() {
  const year = Number(yearScrub.value);
  spanOutput.textContent = String(year);
  readoutKicker.textContent = `Year ${year - 1907} of 111`;
  readoutValue.textContent = String(year);
  readoutText.textContent = year === 1907
    ? 'Regular racing begins in the Vahr.'
    : year === 2018
      ? 'The final race closes the operating span.'
      : 'The selected year is positioned around the mapped course perimeter.';
  setRangeFill(yearScrub);
}

function updateSpeed() {
  const speed = Number(speedScrub.value);
  speedOutput.textContent = `${speed.toFixed(1)} km/h`;
  readoutKicker.textContent = speed < .05 ? 'Stationary instances' : 'Projected velocity';
  readoutValue.textContent = speed < .05 ? '15' : speed.toFixed(1);
  readoutText.textContent = speed < .05
    ? 'Fifteen points hold their frames on the former course.'
    : 'Velocity releases the points; exposure trails lengthen as simulated speed rises.';
  setRangeFill(speedScrub);
}

modeButtons.forEach(button => button.addEventListener('click', () => setMode(button.dataset.mode)));
document.querySelectorAll('[data-open-mode]').forEach(button => button.addEventListener('click', () => {
  setMode(button.dataset.openMode);
  document.querySelector('.study').scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth' });
}));
document.querySelectorAll('[data-time]').forEach(button => button.addEventListener('click', () => {
  timeBlend.value = button.dataset.time;
  setLayerBlend(timeBlend.value);
}));
timeBlend.addEventListener('input', () => setLayerBlend(timeBlend.value));
yearScrub.addEventListener('input', updateSpan);
speedScrub.addEventListener('input', updateSpeed);
stage.addEventListener('pointermove', event => {
  if (mode !== 'strata') return;
  const rect = stage.getBoundingClientRect();
  const source = sourcePoint(event.clientX - rect.left, event.clientY - rect.top);
  pointer.x = Math.max(0, Math.min(1, source.x));
  pointer.y = Math.max(0, Math.min(1, source.y));
  pointer.active = true;
});

new ResizeObserver(resizeCanvas).observe(stage);
resizeCanvas();
setLayerBlend(0);
setRangeFill(yearScrub);
setRangeFill(speedScrub);
requestAnimationFrame(render);
