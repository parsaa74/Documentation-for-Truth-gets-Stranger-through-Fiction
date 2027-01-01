import * as THREE from 'three/webgpu';
import {
  Fn,
  uv,
  uniform,
  texture,
  normalMap,
  instanceIndex,
  positionWorld,
  normalLocal,
  normalWorld,
  normalWorldGeometry,
  cameraPosition,
  length,
  normalize,
  dot,
  pow,
  max,
  abs,
  clamp,
  float,
  floor,
  vec2,
  vec3,
  fract,
  sin,
  mix,
  step,
  smoothstep,
} from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { batchStaticMeshes, ensureMeshUvs } from '../engine/meshBatcher.js';
import { getPbrTextureSet, createWorldPbrMaterial, worldFacadeNormalToView } from '../engine/pbrTextures.js';
import {
  CONTEXT_UTM_ORIGIN,
  FLOOR_SPECS,
  OFFICIAL_CONTEXT_RADIUS,
  PHOTO_STAIR_CENTER_X,
  PHOTO_STAIR_LANDING_Y,
  PHOTO_STAIR_LOWER_Z,
  PHOTO_STAIR_RISE,
  PHOTO_STAIR_STEP_COUNT,
  PHOTO_STAIR_UPPER_Z,
  PHOTO_STAIR_WIDTH,
  REAR_STAIR_CENTER,
  REAR_STAIR_INNER_RADIUS,
  REAR_STAIR_LEVELS,
  REAR_STAIR_OUTER_RADIUS,
  REAR_STAIR_START_ANGLE,
  TOWER_DEPTH,
  TOWER_HEIGHT,
  TOWER_POSITION,
  TOWER_ROTATION,
  TOWER_STAIR_SPEC,
  TOWER_STORY_CEILINGS,
  TOWER_STORY_FLOORS,
  TOWER_UTM_ORIGIN,
  TOWER_WIDTH,
  WINDOW_ROWS,
  seededRandom,
  towerLocalToWorld,
} from '../config/site.js';

/** Generate matched 512x512 procedural albedo + bump + roughness maps for weathered Bremen concrete/masonry. */
function makeArchitecturalMaps(kind = 'render', maxAniso = 8) {
  const size = 512;
  const albedoCanvas = document.createElement('canvas');
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  albedoCanvas.width = albedoCanvas.height = size;
  bumpCanvas.width = bumpCanvas.height = size;
  roughCanvas.width = roughCanvas.height = size;

  const aCtx = albedoCanvas.getContext('2d');
  const bCtx = bumpCanvas.getContext('2d');
  const rCtx = roughCanvas.getContext('2d');

  const aImg = aCtx.createImageData(size, size);
  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  const isMasonry = kind === 'masonry';
  const isMetal = kind === 'corrugated';

  for (let y = 0; y < size; y++) {
    const ny = y / size;
    for (let x = 0; x < size; x++) {
      const nx = x / size;
      const idx = (y * size + x) * 4;
      const g1 = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
      const grain = (g1 - Math.floor(g1) - 0.5) * 2;
      const blotch =
        Math.sin(nx * Math.PI * 6 + Math.sin(ny * Math.PI * 4) * 1.4) *
        Math.cos(ny * Math.PI * 8 + nx * 3.1);

      if (isMetal) {
        // Anisotropic vertical corrugated galvanized steel ribs (matches top hood in photo)
        const rib = Math.sin(nx * Math.PI * 56);
        const ribShade = rib * 24;
        const patina = blotch * 8 + grain * 6 - Math.pow(ny, 2.2) * 14;
        const val = THREE.MathUtils.clamp(146 + ribShade + patina, 65, 225);
        aImg.data[idx] = val - 3;
        aImg.data[idx + 1] = val + 1;
        aImg.data[idx + 2] = val + 3;
        aImg.data[idx + 3] = 255;

        const bv = THREE.MathUtils.clamp(128 + rib * 92 + grain * 8, 0, 255);
        bImg.data[idx] = bImg.data[idx + 1] = bImg.data[idx + 2] = bv;
        bImg.data[idx + 3] = 255;

        const rv = THREE.MathUtils.clamp(112 - rib * 18 + grain * 14 + ny * 24, 55, 210);
        rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rv;
        rImg.data[idx + 3] = 255;
        continue;
      }

      // Vertical rainwater runoff streaks descending from ledges/parapets (signature Bremen tower patina)
      const streakWave =
        Math.pow(Math.max(0, Math.sin(x * 0.085 + Math.sin(x * 0.023) * 3.6)), 3.0) *
        (1.0 - ny * 0.55) *
        28;
      const bottomSplash = Math.max(0, (ny - 0.72) / 0.28) * (isMasonry ? 28 : 40);
      const topShadow = Math.max(0, (0.14 - ny) / 0.14) * 24;
      const base = isMasonry ? 202 : 190;
      const shade = base + grain * (isMasonry ? 7 : 11) + blotch * 8 - streakWave - bottomSplash - topShadow;

      aImg.data[idx] = THREE.MathUtils.clamp(shade - 2, 42, 238);
      aImg.data[idx + 1] = THREE.MathUtils.clamp(shade + 1, 44, 240);
      aImg.data[idx + 2] = THREE.MathUtils.clamp(shade - 4, 40, 234);
      aImg.data[idx + 3] = 255;

      const bv = THREE.MathUtils.clamp(128 + grain * 30 + blotch * 14, 0, 255);
      bImg.data[idx] = bImg.data[idx + 1] = bImg.data[idx + 2] = bv;
      bImg.data[idx + 3] = 255;

      const rv = THREE.MathUtils.clamp(228 - streakWave * 1.1 + grain * 14, 150, 255);
      rImg.data[idx] = rImg.data[idx + 1] = rImg.data[idx + 2] = rv;
      rImg.data[idx + 3] = 255;
    }
  }

  aCtx.putImageData(aImg, 0, 0);
  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  if (isMasonry) {
    const course = 42;
    const brickW = 108;
    const drawJoints = (ctx, stroke, lw) => {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = lw;
      for (let y = course; y < size; y += course) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(size, y);
        ctx.stroke();
        const off = (Math.round(y / course) % 2) * (brickW * 0.5);
        for (let x = off; x < size; x += brickW) {
          ctx.beginPath();
          ctx.moveTo(x, y - course);
          ctx.lineTo(x, y);
          ctx.stroke();
        }
      }
    };
    drawJoints(aCtx, 'rgba(66,72,68,0.44)', 2.4);
    drawJoints(bCtx, 'rgba(28,28,28,0.9)', 3.2);
    drawJoints(rCtx, 'rgba(252,252,252,0.85)', 3.0);
  }

  const wrap = (canvas, isColor) => {
    const tex = new THREE.CanvasTexture(canvas);
    if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = maxAniso;
    return tex;
  };
  return {
    map: wrap(albedoCanvas, true),
    bumpMap: wrap(bumpCanvas, false),
    roughnessMap: wrap(roughCanvas, false),
  };
}

function makeMat(color, opts = {}) {
  return new THREE.MeshStandardNodeMaterial({
    color,
    roughness: opts.roughness ?? 0.80,
    metalness: opts.metalness ?? 0.02,
    envMapIntensity: opts.envMapIntensity ?? 0.65,
    map: opts.map || null,
    bumpMap: opts.bumpMap || null,
    bumpScale: opts.bumpScale ?? 0.02,
    roughnessMap: opts.roughnessMap || null,
    transparent: opts.transparent || false,
    opacity: opts.opacity ?? 1,
    side: opts.side ?? THREE.FrontSide,
  });
}

function addBox(parent, size, pos, material, rot = null) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), material);
  mesh.position.set(...pos);
  if (rot) mesh.rotation.set(...rot);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

export function createArchitectureSystem(scene, renderer, terrainSystem) {
  const maxAniso = Math.min(8, renderer.getMaxAnisotropy ? renderer.getMaxAnisotropy() : 8);
  const renderMaps = makeArchitecturalMaps('render', maxAniso);
  const masonryMaps = makeArchitecturalMaps('masonry', maxAniso);
  const metalMaps = makeArchitecturalMaps('corrugated', maxAniso);
  const paintedWoodMaps = getPbrTextureSet('wood_painted', 3, 2, maxAniso);
  const slateMaps = getPbrTextureSet('slate_roof', 3, 2, maxAniso);
  const weatheredMetalMaps = getPbrTextureSet('metal_weathered', 2, 2, maxAniso);
  const foliageGroundMaps = getPbrTextureSet('soil_turf', 3, 2, maxAniso);

  const concrete = createWorldPbrMaterial('concrete_paver', 0xd2d4cc, { tileMeters: 2.6, normalStrength: 0.95, patinaStrength: 1.75, maxAniso });
  const concreteDark = createWorldPbrMaterial('concrete_paver', 0x7d847e, { tileMeters: 2.4, normalStrength: 1.0, patinaStrength: 1.9, maxAniso });
  const masonryConcrete = createWorldPbrMaterial('paver_blocks', 0xc9cbc2, { tileMeters: 1.8, normalStrength: 0.95, patinaStrength: 1.5, maxAniso });
  const roofFelt = createWorldPbrMaterial('slate_roof', 0x454c50, { tileMeters: 1.6, metalness: 0.04, normalStrength: 1.05, maxAniso });
  const steel = createWorldPbrMaterial('metal_weathered', 0x3b4341, { tileMeters: 1.2, metalness: 0.52, normalStrength: 0.90, maxAniso });
  const agedGalvanized = makeMat(0x98a2a0, { ...metalMaps, metalness: 0.56, roughness: 0.46, bumpScale: 0.04, envMapIntensity: 0.88 });
  const stairSteel = createWorldPbrMaterial('metal_weathered', 0x7b8581, { tileMeters: 1.1, metalness: 0.54, normalStrength: 0.90, maxAniso });
  const stairDarkSteel = createWorldPbrMaterial('metal_weathered', 0x3c4543, { tileMeters: 1.1, metalness: 0.52, normalStrength: 0.90, maxAniso });
  const shutterMat = createWorldPbrMaterial('metal_weathered', 0x2c3332, { tileMeters: 1.0, metalness: 0.36, normalStrength: 0.95, maxAniso });
  const drainMat = createWorldPbrMaterial('metal_weathered', 0x626c68, { tileMeters: 0.9, metalness: 0.50, normalStrength: 0.90, maxAniso });
  const weedMat = createWorldPbrMaterial('soil_turf', 0x456343, { tileMeters: 0.7, metalness: 0, normalStrength: 0.95, maxAniso });
  const warmWood = createWorldPbrMaterial('wood_painted', 0xdcd6c6, { tileMeters: 1.15, metalness: 0.02, normalStrength: 1.0, maxAniso });

  const archLinkGlass = new THREE.MeshPhysicalNodeMaterial({
    color: 0xbcd4cf,
    roughness: 0.08,
    metalness: 0.06,
    transparent: true,
    opacity: 0.34,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const rearDoorGlass = new THREE.MeshPhysicalNodeMaterial({
    color: 0xdff0ec,
    roughness: 0.07,
    metalness: 0.04,
    transparent: true,
    opacity: 0.24,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Main tower root group (georeferenced to official Bremen LoD2 position & heading)
  const tower = new THREE.Group();
  tower.name = 'Commentator tower (Galopprennbahn Bremen)';
  tower.position.copy(TOWER_POSITION);
  tower.rotation.y = TOWER_ROTATION;
  scene.add(tower);

  // Exterior shell group — can be faded/hidden when a photoreal 3DGS splat replaces the shell!
  const exteriorShellGroup = new THREE.Group();
  exteriorShellGroup.name = 'Photo-grounded PBR architectural shell';
  tower.add(exteriorShellGroup);

  const cutawayParts = [];
  const rearDoors = [];

  // -------------------------------------------------------------------------
  // 1. True Geometrically Open Concrete Shell (NO stencil hacks -> crisp CSM & GTAO!)
  // -------------------------------------------------------------------------
  const shellW = 6.62;
  const shellD = 4.66;
  const frontZ = -2.26;
  const backZ = 2.26;

  // Ground-floor open arched concrete portal (matches commentator-tower-ground-2026.jpg)
  const archWallShape = new THREE.Shape();
  archWallShape.moveTo(-shellW * 0.5, 0);
  archWallShape.lineTo(-shellW * 0.5, 4.25);
  archWallShape.lineTo(shellW * 0.5, 4.25);
  archWallShape.lineTo(shellW * 0.5, 0);
  archWallShape.lineTo(2.68, 0);
  archWallShape.lineTo(2.68, 2.74);
  archWallShape.bezierCurveTo(1.7, 3.74, -1.7, 3.74, -2.68, 2.74);
  archWallShape.lineTo(-2.68, 0);
  archWallShape.closePath();

  const archFrontGeo = new THREE.ExtrudeGeometry(archWallShape, { depth: 0.42, bevelEnabled: false, curveSegments: 28 });
  const archFront = new THREE.Mesh(archFrontGeo, concrete);
  archFront.position.set(0, 0, frontZ - 0.14);
  archFront.castShadow = true;
  archFront.receiveShadow = true;
  exteriorShellGroup.add(archFront);

  // Rear concrete piers supporting upper floors while keeping the ground-level link transparent
  addBox(exteriorShellGroup, [0.78, 4.25, 0.72], [-shellW * 0.5 + 0.39, 2.125, backZ - 0.2], concrete);
  addBox(exteriorShellGroup, [0.78, 4.25, 0.72], [shellW * 0.5 - 0.39, 2.125, backZ - 0.2], concrete);
  addBox(exteriorShellGroup, [shellW, 0.52, shellD], [0, 4.18, 0], concreteDark);

  // Recessed glazed ground-floor corridor with steel mullions & diagonal X-bracing (from photo)
  const linkGlassPane = new THREE.Mesh(new THREE.PlaneGeometry(5.32, 2.75), archLinkGlass);
  linkGlassPane.position.set(0, 1.85, -1.55);
  exteriorShellGroup.add(linkGlassPane);
  const linkGlassRear = new THREE.Mesh(new THREE.PlaneGeometry(5.32, 2.75), archLinkGlass);
  linkGlassRear.position.set(0, 1.85, 1.55);
  exteriorShellGroup.add(linkGlassRear);
  for (const x of [-2.4, -1.2, 0, 1.2, 2.4]) {
    addBox(exteriorShellGroup, [0.06, 2.85, 0.075], [x, 1.82, -1.55], steel);
  }
  for (const y of [0.76, 1.68, 2.65]) {
    addBox(exteriorShellGroup, [5.26, 0.06, 0.075], [0, y, -1.55], steel);
  }
  const addBrace = (from, to, z) => {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    addBox(
      exteriorShellGroup,
      [Math.hypot(dx, dy), 0.032, 0.036],
      [(from[0] + to[0]) * 0.5, (from[1] + to[1]) * 0.5, z],
      steel,
      [0, 0, Math.atan2(dy, dx)]
    );
  };
  addBrace([-2.32, 0.82], [-0.08, 2.62], -1.52);
  addBrace([2.32, 0.82], [0.08, 2.62], -1.52);
  // Elevated concrete bridge soffit visible through the arch
  addBox(exteriorShellGroup, [5.4, 0.22, 3.2], [0, 0.68, 0.0], concreteDark);

  // Front facade structural piers & horizontal parapet spandrels (leaving real open window bands!)
  addBox(exteriorShellGroup, [0.36, 8.5, 0.38], [-shellW * 0.5 + 0.18, 8.45, frontZ], concrete);
  addBox(exteriorShellGroup, [0.36, 8.5, 0.38], [shellW * 0.5 - 0.18, 8.45, frontZ], concrete);
  // Lower masonry parapet (Floor 1), Middle masonry parapet (Floor 2), Upper render parapet (Floor 3)
  addBox(exteriorShellGroup, [6.52, 0.92, 0.42], [0, 4.74, frontZ], masonryConcrete);
  addBox(exteriorShellGroup, [6.52, 1.66, 0.42], [0, 7.22, frontZ], masonryConcrete);
  addBox(exteriorShellGroup, [6.52, 1.68, 0.42], [0, 10.12, frontZ], concrete);
  // Top floor solid pier between roller shutter and window
  addBox(exteriorShellGroup, [0.22, 1.55, 0.36], [0.02, WINDOW_ROWS[2], frontZ], concrete);

  // Cantilevered concrete floor noses + dark drip edges (iconic horizontal profile in photo)
  for (const y of [4.25, 7.14, 10.08]) {
    addBox(exteriorShellGroup, [7.06, 0.18, 4.94], [0, y, 0], concreteDark);
    addBox(exteriorShellGroup, [7.0, 0.048, 0.09], [0, y - 0.105, -2.5], shutterMat);
  }

  // Deep corrugated galvanized steel roof hood + soffit
  addBox(exteriorShellGroup, [7.42, 0.72, 5.02], [0, 12.78, 0], agedGalvanized);
  addBox(exteriorShellGroup, [7.44, 0.095, 5.04], [0, 12.39, 0], shutterMat);
  addBox(exteriorShellGroup, [7.34, 0.12, 4.94], [0, 13.15, 0], roofFelt);

  // Side walls (left solid + small side windows, right removable for Inside/cutaway view!)
  const leftWallGroup = new THREE.Group();
  addBox(leftWallGroup, [0.34, 8.45, shellD], [-shellW * 0.5 + 0.17, 8.48, 0], concrete);
  exteriorShellGroup.add(leftWallGroup);

  const rightWallCutaway = addBox(
    exteriorShellGroup,
    [0.34, 8.45, shellD],
    [shellW * 0.5 - 0.17, 8.48, 0],
    concrete
  );
  cutawayParts.push(rightWallCutaway);

  // Rear exterior wall with real doorway cutouts at each of the 3 control-room floors
  const rearDoorLeft = REAR_STAIR_CENTER.x - 0.56;
  const rearDoorRight = REAR_STAIR_CENTER.x + 0.56;
  const rearLeftEdge = -shellW * 0.5;
  const rearRightEdge = shellW * 0.5;
  TOWER_STORY_FLOORS.forEach((floorY, idx) => {
    const ceilY = TOWER_STORY_CEILINGS[idx] + 0.16;
    const h = ceilY - floorY;
    const lw = rearDoorLeft - rearLeftEdge;
    const rw = rearRightEdge - rearDoorRight;
    addBox(exteriorShellGroup, [lw, h, 0.3], [(rearLeftEdge + rearDoorLeft) * 0.5, floorY + h * 0.5, backZ], concrete);
    addBox(exteriorShellGroup, [rw, h, 0.3], [(rearDoorRight + rearRightEdge) * 0.5, floorY + h * 0.5, backZ], concrete);
    const doorTop = floorY + 2.04;
    if (ceilY > doorTop) {
      addBox(
        exteriorShellGroup,
        [rearDoorRight - rearDoorLeft, ceilY - doorTop, 0.3],
        [REAR_STAIR_CENTER.x, (doorTop + ceilY) * 0.5, backZ],
        concrete
      );
    }
  });

  // Dark steel window frames, mullions & transoms (exact photo proportions)
  function addFacadeFrame(spec, divisions, transom = false) {
    const depth = 0.085;
    const left = spec.x - spec.width * 0.5;
    const right = spec.x + spec.width * 0.5;
    const bottom = spec.y - spec.height * 0.5;
    const top = spec.y + spec.height * 0.5;
    addBox(exteriorShellGroup, [spec.width + 0.1, 0.075, depth], [spec.x, bottom, -2.47], steel);
    addBox(exteriorShellGroup, [spec.width + 0.1, 0.075, depth], [spec.x, top, -2.47], steel);
    for (const x of [left, ...divisions, right]) {
      addBox(exteriorShellGroup, [0.068, spec.height, depth], [x, spec.y, -2.47], steel);
    }
    if (transom) {
      addBox(exteriorShellGroup, [spec.width, 0.055, depth], [spec.x, spec.y + spec.height * 0.32, -2.47], steel);
    }
  }
  addFacadeFrame(FLOOR_SPECS[0], [-1.9, -0.95, 0, 0.95, 1.9], true);
  addFacadeFrame(FLOOR_SPECS[1], [-1.9, -0.95, 0, 0.95, 1.9], true);
  addFacadeFrame(FLOOR_SPECS[2], [FLOOR_SPECS[2].x], false);

  // Top-floor recessed horizontal dark roller shutter (left half of top story)
  const shutterX = 1.42;
  const shutterW = 2.7;
  addBox(exteriorShellGroup, [shutterW, 1.38, 0.07], [shutterX, WINDOW_ROWS[2], -2.44], shutterMat);
  for (let i = 0; i < 24; i++) {
    const y = WINDOW_ROWS[2] - 0.65 + (i * 1.3) / 23;
    addBox(exteriorShellGroup, [shutterW - 0.08, 0.018, 0.036], [shutterX, y, -2.48], steel);
  }

  // Rainwater downspouts (lower + upper facade stack with collector hopper & brackets), slim roof aerial, and sprouting ledge saplings (from photo!)
  addBox(exteriorShellGroup, [0.09, 4.15, 0.09], [3.32, 2.08, -2.28], drainMat);
  addBox(exteriorShellGroup, [0.09, 8.0, 0.09], [3.32, 8.34, -2.59], drainMat);
  addBox(exteriorShellGroup, [0.09, 0.12, 0.36], [3.32, 4.18, -2.44], drainMat);
  addBox(exteriorShellGroup, [0.22, 0.19, 0.24], [3.32, 12.24, -2.50], drainMat);
  for (const bracketY of [5.65, 8.55, 11.35]) {
    addBox(exteriorShellGroup, [0.13, 0.045, 0.14], [3.32, bracketY, -2.55], shutterMat);
  }
  addBox(exteriorShellGroup, [0.035, 1.25, 0.035], [3.22, 12.05, -2.18], drainMat);
  const addLedgeWeed = (rootX, rootY, scale = 1) => {
    [
      [0, 0.58],
      [-0.21, 0.38],
      [0.24, 0.44],
      [-0.3, 0.63],
      [0.17, 0.74],
    ].forEach(([offset, height], i) => {
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.018, height * scale, 5), weedMat);
      stem.position.set(rootX + offset * scale, rootY + height * scale * 0.5, -2.5 - i * 0.002);
      stem.rotation.z = -offset * 0.55;
      exteriorShellGroup.add(stem);
    });
  };
  addLedgeWeed(-2.35, 7.24, 0.78);
  addLedgeWeed(-2.75, 10.18, 0.5);

  // -------------------------------------------------------------------------
  // 2. Integrated 3-Floor Control-Room Interiors (always visible through real window apertures!)
  // -------------------------------------------------------------------------
  const interior = new THREE.Group();
  interior.name = 'Integrated 3-floor commentator control rooms';
  const roomWall = makeMat(0x3a3f3a, { roughness: 0.92 });
  const roomFloor = makeMat(0x262d2a, { roughness: 0.82, metalness: 0.04 });
  const roomFurniture = makeMat(0x272c2b, { roughness: 0.56, metalness: 0.14 });
  const monitorGlass = new THREE.MeshStandardNodeMaterial({
    color: 0x0b1212,
    emissive: 0x1e3c36,
    emissiveIntensity: 0.24,
    roughness: 0.14,
    metalness: 0.12,
  });
  const ceilingStripMat = new THREE.MeshStandardNodeMaterial({
    color: 0xefe9d9,
    emissive: 0xffeec6,
    emissiveIntensity: 1.55,
    roughness: 0.5,
  });

  const intW = 5.94;
  const intD = 4.18;
  const slabLevels = [4.27, 7.14, 10.08, 12.78];
  slabLevels.forEach((y) => addBox(interior, [intW, 0.14, intD], [0, y, 0], roomFloor));

  const consoleChassisMat = makeMat(0x21282a, { roughness: 0.34, metalness: 0.72 });
  const consoleBevelMat = makeMat(0x161b1d, { roughness: 0.42, metalness: 0.65 });

  const roomLights = [];
  FLOOR_SPECS.forEach((spec, floor) => {
    const floorY = TOWER_STORY_FLOORS[floor];
    const ceilY = TOWER_STORY_CEILINGS[floor];
    const deskW = Math.min(spec.width * 0.7, floor === 2 ? 1.9 : 4.25);
    const deskX = spec.x;

    addBox(interior, [deskW, 0.08, 0.64], [deskX, floorY + 0.74, -0.28], roomFurniture);
    for (const legX of [deskX - deskW * 0.43, deskX + deskW * 0.43]) {
      addBox(interior, [0.07, 0.72, 0.48], [legX, floorY + 0.36, -0.28], roomFurniture);
    }
    const monitorCount = floor === 2 ? 2 : 4;
    for (let i = 0; i < monitorCount; i++) {
      const mx = deskX - deskW * 0.5 + deskW * ((i + 0.5) / monitorCount);
      // Thin matte anodized dark-aluminum studio monitor chassis + front-only recessed dark OLED display
      addBox(interior, [0.40, 0.25, 0.018], [mx, floorY + 1.11, -0.23], consoleChassisMat);
      addBox(interior, [0.37, 0.22, 0.004], [mx, floorY + 1.11, -0.241], monitorGlass);
      addBox(interior, [0.026, 0.19, 0.026], [mx, floorY + 0.90, -0.20], consoleBevelMat);
      addBox(interior, [0.16, 0.014, 0.12], [mx, floorY + 0.79, -0.20], consoleBevelMat);
    }
    addBox(interior, [Math.min(intW * 0.38, deskW), 0.07, 0.5], [deskX * 0.35, floorY + 0.71, 0.64], roomFurniture);
    addBox(interior, [Math.min(2.8, deskW * 0.75), 0.035, 0.13], [deskX, ceilY - 0.06, -0.35], ceilingStripMat);

    // Architectural cable management, vertical conduit risers & rear-pier DMX distribution boxes
    const conduitX = deskX + deskW * 0.38;
    const riserH = ceilY - (floorY + 0.78);
    addBox(interior, [0.036, riserH, 0.036], [conduitX, floorY + 0.78 + riserH * 0.5, -0.58], consoleChassisMat);
    addBox(interior, [deskW * 0.84, 0.22, 0.035], [deskX, floorY + 0.56, -0.54], consoleBevelMat);
    addBox(interior, [0.28, 0.36, 0.11], [-2.28, floorY + 1.48, 2.04], consoleChassisMat);
    addBox(interior, [0.24, 0.30, 0.025], [-2.28, floorY + 1.48, 1.975], consoleBevelMat);
    const dmxRiserH = ceilY - (floorY + 1.66);
    addBox(interior, [0.032, dmxRiserH, 0.032], [-2.28, floorY + 1.66 + dmxRiserH * 0.5, 2.06], consoleChassisMat);

    const pt = new THREE.PointLight(0xffebc2, floor === 2 ? 2.4 : 1.8, 6.2, 1.8);
    pt.position.set(deskX, ceilY - 0.22, -0.22);
    interior.add(pt);
    roomLights.push(pt);
  });

  // -------------------------------------------------------------------------
  // 2b. Physical Muybridge Projector Control Consoles (F1 / F2 / F3)
  // -------------------------------------------------------------------------
  const consoleBrassMat = makeMat(0xd4ae64, { roughness: 0.26, metalness: 0.88 });
  const consoleSpecs = [
    { id: 'tower-console-f1', floorIndex: 0, floorY: 4.34, floorLabel: 'F1', pos: [0.0, 5.15, -0.28] },
    { id: 'tower-console-f2', floorIndex: 1, floorY: 7.22, floorLabel: 'F2', pos: [0.0, 8.03, -0.28] },
    { id: 'tower-console-f3', floorIndex: 2, floorY: 10.16, floorLabel: 'F3', pos: [-1.4, 10.97, -0.28] },
  ];

  const interiorConsoles = [];
  const consoleRigRefs = [];

  for (const cs of consoleSpecs) {
    const cg = new THREE.Group();
    cg.name = `Muybridge Projector Console (${cs.floorLabel})`;
    cg.position.set(...cs.pos);
    interior.add(cg);

    // Anodized dark-slate angled desk console body (0.68 x 0.14 x 0.36 m)
    addBox(cg, [0.68, 0.08, 0.36], [0, -0.025, 0], consoleChassisMat);
    const fascia = new THREE.Group();
    fascia.position.set(0, 0.025, 0.0);
    fascia.rotation.x = 0.26; // angled up toward the operator standing at +Z
    cg.add(fascia);
    addBox(fascia, [0.66, 0.05, 0.33], [0, 0, 0], consoleBevelMat);

    // 3 floor status LEDs (F1 / F2 / F3) on left half of console fascia
    const ledMats = [];
    for (let li = 0; li < 3; li++) {
      const lx = -0.23 + li * 0.075;
      addBox(fascia, [0.042, 0.012, 0.042], [lx, 0.028, 0.04], consoleChassisMat);
      const ledMat = new THREE.MeshStandardNodeMaterial({
        color: li === cs.floorIndex ? 0xffe49c : 0x5d8d7b,
        emissive: li === cs.floorIndex ? 0xffc65c : 0x45c496,
        emissiveIntensity: li === cs.floorIndex ? 1.85 : 0.9,
        roughness: 0.2,
        metalness: 0.1,
      });
      const ledMesh = new THREE.Mesh(new THREE.CylinderGeometry(0.013, 0.013, 0.014, 10), ledMat);
      ledMesh.position.set(lx, 0.036, 0.04);
      fascia.add(ledMesh);
      ledMats.push(ledMat);
    }

    // Backlit mode status strip along upper fascia lip
    const modeStripMat = new THREE.MeshStandardNodeMaterial({
      color: 0xd9f2e7,
      emissive: 0x67d8b0,
      emissiveIntensity: 1.35,
      roughness: 0.24,
      metalness: 0.05,
    });
    const modeStrip = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.012, 0.032), modeStripMat);
    modeStrip.position.set(-0.08, 0.031, -0.095);
    fascia.add(modeStrip);

    // Knurled brushed-brass rotary speed dial on right side of fascia
    const dialGroup = new THREE.Group();
    dialGroup.position.set(0.21, 0.032, 0.015);
    const dialBase = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.056, 0.012, 18), consoleChassisMat);
    const dialKnob = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.042, 0.034, 20), consoleBrassMat);
    dialKnob.position.y = 0.02;
    const dialTick = new THREE.Mesh(new THREE.BoxGeometry(0.008, 0.008, 0.026), consoleBevelMat);
    dialTick.position.set(0, 0.038, -0.014);
    dialGroup.add(dialBase, dialKnob, dialTick);
    fascia.add(dialGroup);

    const localPos = new THREE.Vector3(...cs.pos);
    const worldPos = towerLocalToWorld(localPos.x, localPos.y, localPos.z);
    interiorConsoles.push({
      id: cs.id,
      floorIndex: cs.floorIndex,
      floorY: cs.floorY,
      floorLabel: cs.floorLabel,
      localPos,
      worldPos,
    });
    consoleRigRefs.push({
      floorIndex: cs.floorIndex,
      ledMats,
      modeStripMat,
      dialGroup,
    });
  }

  function updateConsoleLeds(projectorState = null) {
    if (!projectorState) return;
    const paused = Boolean(projectorState.paused);
    const mode = String(projectorState.mode || projectorState.syncMode || 'reactive').toLowerCase();
    const soloFloor = typeof projectorState.soloFloor === 'number' ? projectorState.soloFloor : -1;
    const floorEnabled = Array.isArray(projectorState.floorEnabled)
      ? projectorState.floorEnabled
      : Array.isArray(projectorState.floors)
        ? projectorState.floors.map((f) => (typeof f === 'boolean' ? f : f?.enabled !== false))
        : null;
    const speedVal = Number(projectorState.speed ?? projectorState.speedMultiplier ?? projectorState.playbackRate ?? 1);
    const dialAngle = THREE.MathUtils.clamp((speedVal - 1) * 0.9, -2.1, 2.1);

    const isManual = mode.includes('manual') || mode.includes('override') || mode.includes('lock');
    const isSync = mode.includes('sync') && !mode.includes('desync');
    const stripHex = paused ? 0xff7a5c : isManual ? 0xffc864 : isSync ? 0x7bc7ff : 0x67d8b0;

    for (const rig of consoleRigRefs) {
      rig.modeStripMat.emissive.setHex(stripHex);
      rig.modeStripMat.emissiveIntensity = paused ? 0.65 : 1.45;
      rig.dialGroup.rotation.y = -dialAngle;

      for (let i = 0; i < 3; i++) {
        const enabled = floorEnabled
          ? Boolean(floorEnabled[i])
          : soloFloor >= 0
            ? soloFloor === i
            : true;
        const isCurrentFloor = i === rig.floorIndex;
        const mat = rig.ledMats[i];
        if (!enabled || paused) {
          mat.emissive.setHex(paused && enabled ? 0xd98a3c : 0x351a18);
          mat.emissiveIntensity = paused && enabled ? 0.55 : 0.15;
        } else if (isCurrentFloor) {
          mat.emissive.setHex(0xffcb66);
          mat.emissiveIntensity = 2.1;
        } else {
          mat.emissive.setHex(0x47d19f);
          mat.emissiveIntensity = 1.25;
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 2c. Backlit Exhibition Wall Placards (Left Interior Wall, localX = -2.86, facing +X)
  // -------------------------------------------------------------------------
  function makePlacardTexture(meta) {
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');

    // Warm archival parchment-dark museum panel with subtle vignette
    const bg = ctx.createLinearGradient(0, 0, 0, 512);
    bg.addColorStop(0, '#181c1a');
    bg.addColorStop(1, '#101311');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 768, 512);

    // Fine brass hairline border & corner accents
    ctx.strokeStyle = 'rgba(218, 184, 112, 0.72)';
    ctx.lineWidth = 3;
    ctx.strokeRect(22, 22, 724, 468);
    ctx.strokeStyle = 'rgba(218, 184, 112, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(32, 32, 704, 448);

    // Header tag
    ctx.fillStyle = '#d9b56c';
    ctx.font = '600 18px "Inter", "Helvetica Neue", Arial, sans-serif';
    ctx.fillText(meta.kicker, 56, 78);

    // Main title
    ctx.fillStyle = '#f4efe2';
    ctx.font = '700 32px Georgia, "Times New Roman", serif';
    ctx.fillText(meta.heading, 56, 128);

    // Divider rule
    ctx.fillStyle = 'rgba(217, 181, 108, 0.6)';
    ctx.fillRect(56, 148, 656, 2);

    // Body lines
    ctx.fillStyle = '#d8d5ca';
    ctx.font = '400 22px "Inter", "Helvetica Neue", Arial, sans-serif';
    meta.lines.forEach((line, i) => {
      ctx.fillText(line, 56, 198 + i * 36);
    });

    // Footer technical colophon
    ctx.fillStyle = 'rgba(217, 181, 108, 0.35)';
    ctx.fillRect(56, 412, 656, 1.5);
    ctx.fillStyle = '#a7b5aa';
    ctx.font = '500 16px ui-monospace, "SFMono-Regular", Menlo, monospace';
    ctx.fillText(meta.footer, 56, 448);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = maxAniso;
    return tex;
  }

  const placardDefs = [
    {
      id: 'tower-placard-f1',
      floorIndex: 0,
      floorY: 4.34,
      pos: [-2.86, 5.82, 0.25],
      title: 'Floor 1 · Plate 626 — Gallop Mechanics',
      kicker: 'HFK BREMEN · EXHIBITION LEVEL I · 18–24 SEP 2026',
      heading: 'Plate 626: The Suspended Stride',
      lines: [
        'Eadweard Muybridge photographed "Annie G." in 1887 using',
        'twenty-four tripwire shutters along a measured track.',
        'Here, rear-projected across the lower window band, each',
        'stride advances in lockstep with visitors walking outside',
        'along the Zielgerade turf straightaway.',
      ],
      footer: 'OPTICS: ACER H6517ST · THROW 0.50:1 · WINDOW 5.97 × 1.14 M',
    },
    {
      id: 'tower-placard-f2',
      floorIndex: 1,
      floorY: 7.22,
      pos: [-2.86, 8.70, 0.25],
      title: 'Floor 2 · Perceptual Drift & Desynchronization',
      kicker: 'HFK BREMEN · EXHIBITION LEVEL II · 18–24 SEP 2026',
      heading: 'Truth Gets Stranger Through Fiction',
      lines: [
        'Standing still holds all three chronophotographic bands in',
        'an uneasy freeze. Accelerate across the grass and each',
        'story drifts subtly out of phase — turning nineteenth-',
        'century scientific measurement into an architectural',
        'zoetrope that refuses a single authoritative tempo.',
      ],
      footer: 'PROJECTION BAND II · ELEVATION +7.22 M · REAR FILM GAIN 0.90',
    },
    {
      id: 'tower-placard-f3',
      floorIndex: 2,
      floorY: 10.16,
      pos: [-2.86, 11.64, 0.25],
      title: 'Floor 3 · Galopprennbahn Bremen (1907–2026)',
      kicker: 'HFK BREMEN · OBSERVATION DECK III · 18–24 SEP 2026',
      heading: 'The Commentator Tower in Vahr',
      lines: [
        'Built beside the 1907 timber grandstand of Bremer',
        'Rennverein, this concrete tower hosted race callers and',
        'photo-finish judges until thoroughbred racing ended in',
        '2018. Today its three stacked booths face the open oval',
        'as an evening cinema instrument for the public park.',
      ],
      footer: 'GALOPPRENNBAHN BREMEN · 53.0725° N, 8.8907° E · LEVEL +10.16 M',
    },
  ];

  const interiorPlacards = [];
  const placardFrameMat = makeMat(0xc9a55d, { roughness: 0.28, metalness: 0.86 });

  for (const pd of placardDefs) {
    const pg = new THREE.Group();
    pg.name = `Exhibition Wall Placard (${pd.id})`;
    pg.position.set(...pd.pos);
    interior.add(pg);

    // Brushed brass outer frame (0.96 m wide along Z × 0.64 m tall along Y, mounted on left wall facing +X)
    const w = 0.96;
    const h = 0.64;
    const border = 0.028;
    const depth = 0.032;
    addBox(pg, [depth, border, w + border], [0, h * 0.5, 0], placardFrameMat);
    addBox(pg, [depth, border, w + border], [0, -h * 0.5, 0], placardFrameMat);
    addBox(pg, [depth, h, border], [0, 0, w * 0.5], placardFrameMat);
    addBox(pg, [depth, h, border], [0, 0, -w * 0.5], placardFrameMat);
    addBox(pg, [0.012, h - 0.01, w - 0.01], [-0.008, 0, 0], consoleBevelMat);

    // Crisp archival backlit canvas plane facing +X
    const tex = makePlacardTexture(pd);
    const faceMat = new THREE.MeshStandardNodeMaterial({
      map: tex,
      emissiveMap: tex,
      emissive: new THREE.Color(0xfff4df),
      emissiveIntensity: 0.72,
      roughness: 0.42,
      metalness: 0.05,
    });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.02, h - 0.02), faceMat);
    face.position.set(0.014, 0, 0);
    face.rotation.y = Math.PI / 2;
    pg.add(face);

    const localPos = new THREE.Vector3(...pd.pos);
    const worldPos = towerLocalToWorld(localPos.x, localPos.y, localPos.z);
    interiorPlacards.push({
      id: pd.id,
      floorIndex: pd.floorIndex,
      floorY: pd.floorY,
      title: pd.title,
      localPos,
      worldPos,
    });
  }

  tower.add(interior);

  // -------------------------------------------------------------------------
  // 3. Engineered Concrete Foundation Plinth + Photo-Aligned Galvanized Side Stair
  //    + Industrial Rear Switchback Stair Tower & Operable Access Doors
  // -------------------------------------------------------------------------
  const sideStair = new THREE.Group();
  sideStair.name = 'Photo-aligned lower side stair';

  const rearStair = new THREE.Group();
  rearStair.name = 'Rear industrial switchback staircase & operable doors';

  const addTube = (parent, from, to, r, m) => {
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(new THREE.LineCurve3(from, to), 12, r, 7, false), m);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
  };

  // Solid architectural concrete plinth beneath the tower & rear stair bay (eliminates floating columns & steep mud gaps)
  const pl = TOWER_STAIR_SPEC.plinth;
  const plinthW = pl.x1 - pl.x0;
  const plinthD = pl.z1 - pl.z0;
  const plinthCx = (pl.x0 + pl.x1) * 0.5;
  const plinthCz = (pl.z0 + pl.z1) * 0.5;
  // Top deck slab flush at pl.topY + deep retaining skirt extending cleanly into DGM1 terrain below
  addBox(exteriorShellGroup, [plinthW, 0.16, plinthD], [plinthCx, pl.topY - 0.08, plinthCz], concrete);
  addBox(exteriorShellGroup, [plinthW - 0.12, 1.95, plinthD - 0.12], [plinthCx, pl.topY - 1.10, plinthCz], concreteDark);

  // Rear concrete apron steps descending smoothly from rear plinth down into courtyard slope (deep cast-in-place base)
  const ra = TOWER_STAIR_SPEC.rearApronRamp;
  const raW = ra.x1 - ra.x0;
  const raCx = (ra.x0 + ra.x1) * 0.5;
  const raSteps = 4;
  for (let s = 0; s < raSteps; s++) {
    const t0 = s / raSteps;
    const t1 = (s + 1) / raSteps;
    const sy = THREE.MathUtils.lerp(ra.y0, ra.y1, t1);
    const sz = THREE.MathUtils.lerp(ra.z0, ra.z1, (t0 + t1) * 0.5);
    const sd = (ra.z1 - ra.z0) / raSteps + 0.05;
    const stepH = Math.max(0.4, sy - -1.45);
    addBox(rearStair, [raW, stepH, sd], [raCx, sy - stepH * 0.5, sz], concrete);
  }

  // Helper: build a clean galvanized-steel straight flight with twin C-channel stringers,
  // anti-slip grating treads, front nosing bars, and industrial vertical picket guardrails
  const buildSteelFlight = (parent, fl) => {
    const halfW = fl.width * 0.5;
    const isZ = fl.axis === 'z';
    const runSigned = isZ ? fl.z1 - fl.z0 : fl.x1 - fl.x0;
    const runAbs = Math.abs(runSigned);
    const rise = fl.y1 - fl.y0;
    const slopeLen = Math.hypot(runAbs, rise);
    const pitch = Math.atan2(rise, runAbs);
    const sign = Math.sign(runSigned) || 1;
    const treadDepth = Math.min(0.30, (runAbs / fl.steps) * 1.18);

    // Individual steel grating treads + crisp dark anti-slip front nosing bars
    for (let i = 0; i < fl.steps; i++) {
      const p = (i + 0.5) / fl.steps;
      const yTop = THREE.MathUtils.lerp(fl.y0, fl.y1, (i + 1) / fl.steps);
      if (isZ) {
        const z = fl.z0 + p * runSigned;
        addBox(parent, [fl.width - 0.04, 0.042, treadDepth], [fl.centerX, yTop - 0.021, z], stairSteel);
        addBox(parent, [fl.width - 0.05, 0.018, 0.026], [fl.centerX, yTop - 0.008, z - sign * (treadDepth * 0.5 - 0.013)], stairDarkSteel);
      } else {
        const x = fl.x0 + p * runSigned;
        addBox(parent, [treadDepth, 0.042, fl.width - 0.04], [x, yTop - 0.021, fl.centerZ], stairSteel);
        addBox(parent, [0.026, 0.018, fl.width - 0.05], [x - sign * (treadDepth * 0.5 - 0.013), yTop - 0.008, fl.centerZ], stairDarkSteel);
      }
    }

    // Twin inclined steel C-channel stringers + continuous top handrail, mid knee-rail & vertical pickets
    const midY = (fl.y0 + fl.y1) * 0.5 - 0.11;
    for (const sideOff of [-halfW - 0.025, halfW + 0.025]) {
      if (isZ) {
        const sx = fl.centerX + sideOff;
        const midZ = (fl.z0 + fl.z1) * 0.5;
        addBox(parent, [0.065, 0.22, slopeLen + 0.10], [sx, midY, midZ], stairDarkSteel, [-sign * pitch, 0, 0]);
        addTube(parent, new THREE.Vector3(sx, fl.y0 + 1.02, fl.z0), new THREE.Vector3(sx, fl.y1 + 1.02, fl.z1), 0.026, stairDarkSteel);
        addTube(parent, new THREE.Vector3(sx, fl.y0 + 0.54, fl.z0), new THREE.Vector3(sx, fl.y1 + 0.54, fl.z1), 0.016, steel);
        const postCount = Math.max(4, Math.round(runAbs / 0.34));
        for (let k = 0; k <= postCount; k++) {
          const t = k / postCount;
          const pz = THREE.MathUtils.lerp(fl.z0, fl.z1, t);
          const py = THREE.MathUtils.lerp(fl.y0, fl.y1, t);
          const isEnd = k === 0 || k === postCount;
          addBox(parent, [isEnd ? 0.036 : 0.02, 1.08, isEnd ? 0.036 : 0.02], [sx, py + 0.48, pz], stairDarkSteel);
        }
      } else {
        const sz = fl.centerZ + sideOff;
        const midX = (fl.x0 + fl.x1) * 0.5;
        addBox(parent, [slopeLen + 0.10, 0.22, 0.065], [midX, midY, sz], stairDarkSteel, [0, 0, sign * pitch]);
        addTube(parent, new THREE.Vector3(fl.x0, fl.y0 + 1.02, sz), new THREE.Vector3(fl.x1, fl.y1 + 1.02, sz), 0.026, stairDarkSteel);
        addTube(parent, new THREE.Vector3(fl.x0, fl.y0 + 0.54, sz), new THREE.Vector3(fl.x1, fl.y1 + 0.54, sz), 0.016, steel);
        const postCount = Math.max(4, Math.round(runAbs / 0.34));
        for (let k = 0; k <= postCount; k++) {
          const t = k / postCount;
          const px = THREE.MathUtils.lerp(fl.x0, fl.x1, t);
          const py = THREE.MathUtils.lerp(fl.y0, fl.y1, t);
          const isEnd = k === 0 || k === postCount;
          addBox(parent, [isEnd ? 0.036 : 0.02, 1.08, isEnd ? 0.036 : 0.02], [px, py + 0.48, sz], stairDarkSteel);
        }
      }
    }
  };

  // Build all 7 engineered straight steel flights (1 photo-aligned side flight + 6 rear switchback flights)
  for (const fl of TOWER_STAIR_SPEC.flights) {
    buildSteelFlight(fl.group === 'side' ? sideStair : rearStair, fl);
  }
  tower.add(sideStair);

  // Build flush structural steel deck landings & floor balconies with crisp dark steel edge fascia beams
  for (const ld of TOWER_STAIR_SPEC.landings) {
    const w = ld.x1 - ld.x0;
    const d = ld.z1 - ld.z0;
    const cx = (ld.x0 + ld.x1) * 0.5;
    const cz = (ld.z0 + ld.z1) * 0.5;
    // Recessed galvanized deck plate flush at top = ld.y
    addBox(rearStair, [w, 0.08, d], [cx, ld.y - 0.04, cz], stairSteel);
    // Dark structural perimeter fascia C-beam under deck edge
    addBox(rearStair, [w + 0.04, 0.14, 0.055], [cx, ld.y - 0.09, ld.z0 + 0.02], stairDarkSteel);
    addBox(rearStair, [w + 0.04, 0.14, 0.055], [cx, ld.y - 0.09, ld.z1 - 0.02], stairDarkSteel);
    addBox(rearStair, [0.055, 0.14, d + 0.04], [ld.x0 + 0.02, ld.y - 0.09, cz], stairDarkSteel);
    addBox(rearStair, [0.055, 0.14, d + 0.04], [ld.x1 - 0.02, ld.y - 0.09, cz], stairDarkSteel);
  }

  // Build continuous DIN-style industrial perimeter guardrails (top rail, mid rail, toe kickplate & pickets)
  for (const [x0, z0, x1, z1, y] of TOWER_STAIR_SPEC.guardrails) {
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 0.05) continue;
    addTube(rearStair, new THREE.Vector3(x0, y + 1.02, z0), new THREE.Vector3(x1, y + 1.02, z1), 0.026, stairDarkSteel);
    addTube(rearStair, new THREE.Vector3(x0, y + 0.54, z0), new THREE.Vector3(x1, y + 0.54, z1), 0.016, steel);
    // Galvanized steel toe kickplate (0.11 m tall) along deck edge
    const kickYaw = -Math.atan2(z1 - z0, x1 - x0);
    addBox(rearStair, [len, 0.11, 0.024], [(x0 + x1) * 0.5, y + 0.065, (z0 + z1) * 0.5], stairDarkSteel, [0, kickYaw, 0]);
    const pickets = Math.max(1, Math.round(len / 0.28));
    for (let k = 0; k <= pickets; k++) {
      const t = k / pickets;
      const isCorner = k === 0 || k === pickets;
      addBox(
        rearStair,
        [isCorner ? 0.04 : 0.02, 1.04, isCorner ? 0.04 : 0.02],
        [THREE.MathUtils.lerp(x0, x1, t), y + 0.52, THREE.MathUtils.lerp(z0, z1, t)],
        stairDarkSteel
      );
    }
  }

  // Full-height galvanized steel structural H-columns anchored cleanly into bolted base plates on the plinth
  for (const col of TOWER_STAIR_SPEC.columns) {
    addBox(rearStair, [0.14, col.topY + 0.06, 0.14], [col.x, (col.topY + 0.06) * 0.5, col.z], stairDarkSteel);
    addBox(rearStair, [0.28, 0.05, 0.28], [col.x, 0.025, col.z], steel);
  }

  // Operable glass-and-steel rear access doors at Floors 1, 2, and 3 — flush with each story balcony!
  TOWER_STORY_FLOORS.forEach((floorY, idx) => {
    const doorBottom = floorY;
    for (const fx of [REAR_STAIR_CENTER.x - 0.55, REAR_STAIR_CENTER.x + 0.55]) {
      addBox(rearStair, [0.065, 2.04, 0.10], [fx, doorBottom + 1.02, 2.38], stairDarkSteel);
    }
    addBox(rearStair, [1.16, 0.065, 0.10], [REAR_STAIR_CENTER.x, doorBottom + 2.04, 2.38], stairDarkSteel);

    const doorGroup = new THREE.Group();
    doorGroup.position.set(REAR_STAIR_CENTER.x - 0.51, doorBottom, 2.41);
    addBox(doorGroup, [0.065, 1.96, 0.065], [0.032, 0.98, 0], stairDarkSteel);
    addBox(doorGroup, [0.065, 1.96, 0.065], [0.988, 0.98, 0], stairDarkSteel);
    addBox(doorGroup, [1.02, 0.065, 0.065], [0.51, 1.927, 0], stairDarkSteel);
    addBox(doorGroup, [1.02, 0.065, 0.065], [0.51, 0.033, 0], stairDarkSteel);
    addBox(doorGroup, [0.89, 0.58, 0.045], [0.51, 0.34, 0], stairSteel);
    addBox(doorGroup, [0.86, 1.14, 0.035], [0.51, 1.28, 0], rearDoorGlass);
    const handle = new THREE.Mesh(new THREE.SphereGeometry(0.042, 8, 8), stairDarkSteel);
    handle.position.set(0.88, 0.94, 0.075);
    doorGroup.add(handle);
    rearStair.add(doorGroup);
    rearDoors.push({
      index: idx + 1,
      group: doorGroup,
      level: doorBottom,
      centerX: REAR_STAIR_CENTER.x,
      open: false,
      targetAngle: 0,
    });
  });
  tower.add(rearStair);

  // -------------------------------------------------------------------------
  // 4. Official March 2026 Bremen LoD2 Context (51 buildings) + Photo-Grounded
  //    Historic 1907 Wooden Grandstand, Rear Glass Canopy & ATLANTIC Hotel Terrace
  // -------------------------------------------------------------------------
  const gltfLoader = new GLTFLoader();
  let officialContext = null;
  const staticMeshCallbacks = [];
  const loadedStaticMeshes = [];
  const notifyStaticMesh = (obj, opts = {}) => {
    loadedStaticMeshes.push({ obj, opts });
    for (const cb of staticMeshCallbacks) cb(obj, opts);
  };
  const onStaticMeshReady = (cb) => {
    if (typeof cb !== 'function') return;
    staticMeshCallbacks.push(cb);
    for (const entry of loadedStaticMeshes) cb(entry.obj, entry.opts);
  };

  gltfLoader.load(
    './assets/models/commentator-tower-context-lod2.glb',
    (gltf) => {
      officialContext = gltf.scene;
      officialContext.name = 'Official Bremen LoD2 surroundings (250 m)';
      officialContext.position.set(
        TOWER_POSITION.x + CONTEXT_UTM_ORIGIN.x - TOWER_UTM_ORIGIN.x,
        TOWER_POSITION.y + CONTEXT_UTM_ORIGIN.y - TOWER_UTM_ORIGIN.y,
        TOWER_POSITION.z - CONTEXT_UTM_ORIGIN.z + TOWER_UTM_ORIGIN.z
      );
      const lod2WallMat = makeBremenDistrictFacadeMat('lod2_context');
      ensureMeshUvs(officialContext);
      officialContext.traverse((obj) => {
        if (!obj.isMesh) return;
        obj.castShadow = true;
        obj.receiveShadow = true;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        const nextMats = mats.map((m) => {
          if (m.name?.includes('Roof')) {
            return grandstandSlateMat;
          }
          if (m.name?.includes('Ground') || m.name?.includes('Base')) {
            return concreteDark;
          }
          // Per-fragment world-space TSL facade shader: real 512px Bremen stucco plaster
          // on the Hero Complex (ATLANTIC Hotel + 1907 Grandstand + Tote) + Klinker brick & windows!
          return lod2WallMat;
        });
        obj.material = Array.isArray(obj.material) ? nextMats : nextMats[0];
      });
      scene.add(officialContext);
      notifyStaticMesh(officialContext, { excludeTowerBox: true, excludeGroundMat: true });
    },
    undefined,
    (err) => console.warn('LoD2 context unavailable:', err)
  );

  // --- Shared architectural materials for the real neighboring venue landmarks ---
  const uDuskWindowGlow = uniform(0.35);
  const uDaylightArch = uniform(0.35);
  const uSnowCoverArch = uniform(0.0);
  const venueWindowMat = new THREE.MeshStandardNodeMaterial({
    roughness: 0.11,
    metalness: 0.24,
  });

  const windowSeed = Fn(() => fract(sin(float(instanceIndex).mul(12.9898).add(78.233)).mul(43758.5453)));
  const windowLitMask = Fn(() => {
    const s = windowSeed();
    return step(0.76, s).mul(mix(0.38, 0.98, fract(s.mul(17.3))));
  });
  const windowFrameMask = Fn(() => {
    const u = uv();
    const border = step(0.055, u.x).mul(step(u.x, 0.945)).mul(step(0.065, u.y)).mul(step(u.y, 0.935));
    const mullion = step(0.025, u.x.sub(0.5).abs());
    const transom = step(0.02, u.y.sub(0.74).abs());
    return border.mul(mullion).mul(transom);
  });

  // Interior Parallax Room + Schlick Fresnel Sky Reflection Shader (true 3D hotel room depth on every wing!)
  venueWindowMat.colorNode = Fn(() => {
    const u = uv();
    const s = windowSeed();
    const frameMask = windowFrameMask();

    const n = normalize(normalWorld);
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const nDotV = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
    const fresnel = float(0.04).add(pow(float(1.0).sub(nDotV), 4.0).mul(0.86));

    // Tangent-projected 3D recessed interior room parallax (perspective-accurate on track & south wings)
    const wallTangent = normalize(vec3(n.z, 0.0, n.x.negate()).add(vec3(0.0001, 0.0, 0.0)));
    const pShift = vec2(dot(viewDir, wallTangent).mul(-0.24), viewDir.y.mul(-0.20));
    const roomUv = clamp(u.add(pShift), 0.0, 1.0);
    const backWall = smoothstep(0.16, 0.22, roomUv.x)
      .mul(float(1.0).sub(smoothstep(0.78, 0.84, roomUv.x)))
      .mul(smoothstep(0.14, 0.20, roomUv.y))
      .mul(float(1.0).sub(smoothstep(0.80, 0.86, roomUv.y)));
    const ceilingMask = smoothstep(0.76, 0.88, roomUv.y);
    const floorMask = float(1.0).sub(smoothstep(0.12, 0.22, roomUv.y));

    // Per-room asymmetric drapery pleats & partially drawn venetian blinds
    const cL = mix(float(0.11), float(0.28), fract(s.mul(3.71)));
    const cR = float(1.0).sub(mix(float(0.11), float(0.28), fract(s.mul(7.13))));
    const curtainMask = float(1.0)
      .sub(smoothstep(cL.sub(0.09), cL, u.x))
      .add(smoothstep(cR, cR.add(0.09), u.x))
      .clamp(0.0, 1.0);
    const pleat = sin(u.x.mul(95.0).add(s.mul(18.0))).mul(0.08).add(0.92);

    const hasBlind = step(0.52, fract(s.mul(5.37)));
    const blindEdge = float(1.0).sub(hasBlind.mul(mix(float(0.18), float(0.58), fract(s.mul(11.93)))));
    const blindMask = hasBlind.mul(smoothstep(blindEdge.sub(0.025), blindEdge.add(0.015), u.y));
    const slatStripe = sin(u.y.mul(180.0)).mul(0.06).add(0.94);

    // Recessed interior suite depth + per-room curtains/blinds + grazing Bremen sky reflection
    const suiteWallTone = mix(vec3(0.066, 0.072, 0.076), vec3(0.086, 0.080, 0.072), fract(s.mul(9.3)));
    const interiorBase = mix(
      vec3(0.024, 0.032, 0.042),
      suiteWallTone,
      backWall.mul(0.58).add(ceilingMask.mul(0.42))
    ).mul(float(1.0).sub(floorMask.mul(0.28)));
    const curtainCol = mix(vec3(0.11, 0.115, 0.11), vec3(0.22, 0.215, 0.20), uDaylightArch).mul(pleat);
    const withCurtain = mix(interiorBase, curtainCol, curtainMask.mul(0.56));
    const blindCol = mix(vec3(0.12, 0.125, 0.125), vec3(0.32, 0.315, 0.295), uDaylightArch).mul(slatStripe);
    const withBlind = mix(withCurtain, blindCol, blindMask.mul(0.62));

    const skyGrad = mix(vec3(0.22, 0.30, 0.37), vec3(0.34, 0.42, 0.48), smoothstep(0.08, 0.92, u.y));
    const skyRefl = mix(vec3(0.07, 0.11, 0.16), skyGrad, uDaylightArch);
    const glassCol = mix(withBlind, skyRefl, clamp(fresnel.mul(0.76).add(0.11), 0.0, 0.90));
    const frameBevel = mix(float(0.84), float(1.12), smoothstep(0.05, 0.95, u.y));
    const frameCol = vec3(0.105, 0.118, 0.126).mul(frameBevel);
    return mix(frameCol, glassCol, frameMask);
  })();

  venueWindowMat.roughnessNode = Fn(() => mix(float(0.54), float(0.09), windowFrameMask()))();
  venueWindowMat.metalnessNode = Fn(() => mix(float(0.42), float(0.18), windowFrameMask()))();

  venueWindowMat.emissiveNode = Fn(() => {
    const u = uv();
    const s = windowSeed();
    const frameMask = windowFrameMask();
    const n = normalize(normalWorld);
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const wallTangent = normalize(vec3(n.z, 0.0, n.x.negate()).add(vec3(0.0001, 0.0, 0.0)));
    const roomUv = clamp(
      u.add(vec2(dot(viewDir, wallTangent).mul(-0.22), viewDir.y.mul(-0.18))),
      0.0,
      1.0
    );
    // Warm bedside/desk lamp pool & recessed ceiling cove bounce inside lit hotel rooms
    const lampX = mix(float(0.32), float(0.68), fract(s.mul(13.1)));
    const lampPool = float(1.0).sub(smoothstep(0.18, 0.88, roomUv.sub(vec2(lampX, 0.56)).length()));
    const ceilingGlow = smoothstep(0.72, 0.94, roomUv.y).mul(0.52);

    const cL = mix(float(0.11), float(0.28), fract(s.mul(3.71)));
    const cR = float(1.0).sub(mix(float(0.11), float(0.28), fract(s.mul(7.13))));
    const curtainMask = float(1.0)
      .sub(smoothstep(cL.sub(0.09), cL, u.x))
      .add(smoothstep(cR, cR.add(0.09), u.x))
      .clamp(0.0, 1.0);
    const hasBlind = step(0.52, fract(s.mul(5.37)));
    const blindEdge = float(1.0).sub(hasBlind.mul(mix(float(0.18), float(0.58), fract(s.mul(11.93)))));
    const blindMask = hasBlind.mul(smoothstep(blindEdge.sub(0.025), blindEdge.add(0.015), u.y));

    const curtainShade = mix(float(1.0), float(0.36), curtainMask);
    const blindShade = mix(float(1.0), float(0.28), blindMask);
    const warmTint = mix(vec3(1.0, 0.74, 0.42), vec3(0.92, 0.85, 0.70), fract(s.mul(9.7)));
    return warmTint
      .mul(windowLitMask())
      .mul(frameMask)
      .mul(curtainShade)
      .mul(blindShade)
      .mul(float(0.28).add(lampPool.mul(0.72)).add(ceilingGlow))
      .mul(uDuskWindowGlow)
      .mul(0.68);
  })();

  const grandstandWoodMat = createWorldPbrMaterial('wood_painted', 0xdfdcd0, { tileMeters: 1.35, normalStrength: 0.95, patinaStrength: 1.35, maxAniso });
  const grandstandInteriorMat = createWorldPbrMaterial('wood_weathered', 0x5c625b, { tileMeters: 1.3, normalStrength: 0.95, envMapIntensity: 0.48, maxAniso });
  const grandstandBenchMat = createWorldPbrMaterial('wood_weathered', 0x8f7456, { tileMeters: 1.1, normalStrength: 1.0, maxAniso });
  const grandstandSlateMat = createWorldPbrMaterial('slate_roof', 0x4e565c, { tileMeters: 1.8, metalness: 0.04, normalStrength: 1.05, maxAniso });
  const hedgeMat = createWorldPbrMaterial('soil_turf', 0x2a4523, { tileMeters: 0.85, metalness: 0.0, normalStrength: 0.95, maxAniso });
  const hotelWhiteMat = createWorldPbrMaterial('concrete_paver', 0xd8dad3, { tileMeters: 2.8, normalStrength: 0.85, patinaStrength: 1.2, maxAniso });
  const pergolaGlassMat = new THREE.MeshPhysicalNodeMaterial({
    color: 0x36545a,
    roughness: 0.07,
    metalness: 0.10,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
    envMapIntensity: 0.95,
    transparent: true,
    opacity: 0.42,
    side: THREE.DoubleSide,
  });
  // Photo-realistic panoramic hotel restaurant glazing: recessed dark warm-lit dining interior +
  // perspective parallax ceiling lights + physical Schlick Fresnel sky & tree reflections (replaces flat blue!)
  const restaurantGlassMat = new THREE.MeshPhysicalNodeMaterial({
    roughness: 0.06,
    metalness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.0,
  });
  restaurantGlassMat.colorNode = Fn(() => {
    const u = uv();
    const n = normalize(normalWorldGeometry);
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const nDotV = clamp(abs(dot(n, viewDir)), 0.0, 1.0);
    const fresnel = float(0.05).add(pow(float(1.0).sub(nDotV), 4.2).mul(0.88));

    // Parallax-recessed hotel restaurant interior (dark warm timber ceiling, dining tables, rear bar wall)
    const wallT = normalize(vec3(n.z, 0.0, n.x.negate()).add(vec3(0.0001, 0.0, 0.0)));
    const pShift = vec2(dot(viewDir, wallT).mul(-0.28), viewDir.y.mul(-0.22));
    const worldPan = fract(dot(positionWorld.xz, wallT.xz).mul(0.32).add(pShift.x));
    const roomY = clamp(u.y.add(pShift.y), 0.0, 1.0);

    // Subtle interior depth: dark floor, shadowed mid-tables, warm acoustic ceiling + column ribs
    const colShadow = smoothstep(0.02, 0.08, worldPan).mul(smoothstep(0.98, 0.92, worldPan));
    const ceilingBand = smoothstep(0.68, 0.88, roomY);
    const lowerShade = smoothstep(0.08, 0.36, roomY);
    const interiorBase = mix(
      vec3(0.016, 0.020, 0.024),
      vec3(0.058, 0.052, 0.044),
      ceilingBand.mul(0.55).add(lowerShade.mul(0.35))
    ).mul(colShadow.mul(0.45).add(0.55));

    // Subtle dark-green reflected tree canopy silhouette along lower reflection + bright overcast/blue sky above
    const reflDir = viewDir.negate().sub(n.mul(dot(viewDir.negate(), n).mul(2.0)));
    const reflH = smoothstep(-0.08, 0.38, reflDir.y);
    const treeSilhouette = smoothstep(0.02, 0.16, reflDir.y.add(sin(positionWorld.x.mul(0.45).add(positionWorld.z.mul(0.35))).mul(0.04)));
    const reflGround = mix(vec3(0.05, 0.075, 0.045), vec3(0.09, 0.13, 0.08), uDaylightArch);
    const reflSky = mix(vec3(0.06, 0.10, 0.15), vec3(0.34, 0.44, 0.54), uDaylightArch);
    const envRefl = mix(reflGround, reflSky, clamp(reflH.mul(0.65).add(treeSilhouette.mul(0.35)), 0.0, 1.0));

    return mix(interiorBase, envRefl, clamp(fresnel.mul(0.82).add(0.10), 0.0, 0.92));
  })();
  restaurantGlassMat.emissiveNode = Fn(() => {
    const u = uv();
    const n = normalize(normalWorldGeometry);
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const wallT = normalize(vec3(n.z, 0.0, n.x.negate()).add(vec3(0.0001, 0.0, 0.0)));
    const pShift = vec2(dot(viewDir, wallT).mul(-0.28), viewDir.y.mul(-0.22));
    const cellU = fract(dot(positionWorld.xz, wallT.xz).mul(0.32).add(pShift.x));
    const roomY = clamp(u.y.add(pShift.y), 0.0, 1.0);
    // Warm recessed restaurant ceiling pendant lamps visible dimly in daylight and glowing warmly at dusk
    const lampDist = length(vec2(cellU.sub(0.5).mul(1.8), roomY.sub(0.76).mul(2.4)));
    const pendantGlow = float(1.0).sub(smoothstep(0.06, 0.42, lampDist));
    const ambientRoom = smoothstep(0.18, 0.85, roomY).mul(0.22);
    const power = float(0.14).add(uDuskWindowGlow.mul(0.78));
    return vec3(1.0, 0.78, 0.46).mul(pendantGlow.mul(0.85).add(ambientRoom)).mul(power);
  })();
  const grandstandLampMat = new THREE.MeshStandardNodeMaterial({
    color: 0xfff0d0,
    emissive: 0xffd796,
    emissiveIntensity: 0.5,
    roughness: 0.4,
  });

  // --- A. Historic 1907 Open Wooden Grandstand Colonnade (LEFT of tower: towerLocal X = +4.7..+62.8) ---
  const grandstandGroup = new THREE.Group();
  grandstandGroup.name = 'Historic 1907 wooden grandstand (Alte Tribüne) & rear glass conservatory';
  tower.add(grandstandGroup);

  const gsStartX = 4.75;
  const gsEndX = 62.6;
  const gsLen = gsEndX - gsStartX;
  const gsMidX = (gsStartX + gsEndX) * 0.5;
  const gsFrontZ = -2.25; // sits proud of LoD2 wall at Z = -1.73 for true open colonnade depth!
  const gsBayCount = 12;
  const gsBayW = gsLen / gsBayCount;
  // Clean entry opening aligned with the 2026 concrete entry stair in realSiteElements.js (lx = 6.35, width = 2.15 m)
  const gsEntryMinX = 5.24;
  const gsEntryMaxX = 7.46;

  // Recessed rear gallery clerestory windows + roof-soffit ambient occlusion on grandstandInteriorMat (0 extra meshes!)
  const baseGrandstandInteriorColor = grandstandInteriorMat.colorNode;
  const baseGrandstandInteriorRough = grandstandInteriorMat.roughnessNode;
  const evalGrandstandGallery = () => {
    const u = uv();
    const frontFace = step(0.5, normalLocal.z.negate());
    // 12 historic bays along the 57.75 m recessed back wall, 4 recessed square gallery windows per bay
    const bayU = fract(u.x.mul(float(gsBayCount)));
    const inBaySpan = step(0.08, bayU).mul(step(bayU, 0.92));
    const winSpan = clamp(bayU.sub(0.08).div(0.84), 0.0, 1.0);
    const cellU = fract(winSpan.mul(4.0));
    // Vertical band: y = 3.54..4.10 m (above top timber bench at 3.39 m and below arch soffit >= 4.15 m)
    const inWinY = step(0.662, u.y).mul(step(u.y, 0.770));
    const cellV = clamp(u.y.sub(0.662).div(0.108), 0.0, 1.0);
    const outerOpening = step(0.16, cellU).mul(step(cellU, 0.84)).mul(inBaySpan).mul(inWinY).mul(frontFace);
    const innerGlass = step(0.22, cellU)
      .mul(step(cellU, 0.78))
      .mul(step(0.10, cellV))
      .mul(step(cellV, 0.90))
      .mul(inBaySpan)
      .mul(inWinY)
      .mul(frontFace);
    const mullionV = step(0.036, cellU.sub(0.5).abs());
    const glassPane = innerGlass.mul(mullionV);
    const winId = floor(u.x.mul(float(gsBayCount * 4)));
    const winRand = fract(sin(winId.mul(127.1).add(311.7)).mul(43758.5453));
    // Gentle roof overhang soffit darkening at upper gallery ceiling (preserves readable timber grain in shade)
    const soffitAo = float(1.0)
      .sub(smoothstep(0.72, 0.98, u.y).mul(0.24))
      .mul(float(0.84).add(smoothstep(0.02, 0.24, u.y).mul(0.16)));
    return { outerOpening, glassPane, winRand, soffitAo, cellV };
  };
  grandstandInteriorMat.colorNode = Fn(() => {
    const g = evalGrandstandGallery();
    const wallCol = baseGrandstandInteriorColor.mul(g.soffitAo);
    const frameCol = vec3(0.085, 0.095, 0.088);
    const glassCol = mix(vec3(0.026, 0.033, 0.031), vec3(0.082, 0.096, 0.090), uDaylightArch.mul(0.55));
    const withFrame = mix(wallCol, frameCol, g.outerOpening);
    return mix(withFrame, glassCol, g.glassPane);
  })();
  grandstandInteriorMat.roughnessNode = Fn(() => {
    const g = evalGrandstandGallery();
    return mix(baseGrandstandInteriorRough, float(0.22), g.glassPane);
  })();
  grandstandInteriorMat.emissiveNode = Fn(() => {
    const g = evalGrandstandGallery();
    // Subtle warm ceiling-lamp bounce inside the recessed rear gallery windows (commentator-tower-ground-2026.jpg)
    const ceilingBounce = smoothstep(0.08, 0.86, g.cellV).mul(0.55).add(0.45);
    const warmAmber = mix(vec3(0.95, 0.64, 0.28), vec3(1.0, 0.78, 0.44), fract(g.winRand.mul(7.1)));
    const litStrength = mix(float(0.28), float(1.0), smoothstep(0.16, 0.82, g.winRand));
    const intensity = float(0.14).add(uDuskWindowGlow.mul(0.56));
    return warmAmber.mul(g.glassPane).mul(ceilingBounce).mul(litStrength).mul(intensity);
  })();

  // Deep recessed shadow backing wall inside the grandstand colonnade
  addBox(grandstandGroup, [gsLen - 0.1, 5.2, 0.16], [gsMidX, 2.7, -1.78], grandstandInteriorMat);
  // Low solid loge deck plinth split cleanly around the concrete entry stair + tiered spectator benches
  const westLogeW = gsEntryMinX - gsStartX;
  const eastLogeW = gsEndX - 0.05 - gsEntryMaxX;
  addBox(grandstandGroup, [westLogeW, 0.44, 0.48], [gsStartX + westLogeW * 0.5, 0.22, gsFrontZ + 0.16], grandstandWoodMat);
  addBox(grandstandGroup, [eastLogeW, 0.44, 0.48], [gsEntryMaxX + eastLogeW * 0.5, 0.22, gsFrontZ + 0.16], grandstandWoodMat);
  for (let row = 0; row < 4; row++) {
    addBox(
      grandstandGroup,
      [gsLen - 0.6, 0.16, 0.42],
      [gsMidX, 1.45 + row * 0.62, -1.92 - (3 - row) * 0.03],
      grandstandBenchMat
    );
  }

  // Authentic 1907 scalloped/notched arched timber valance spandrels (grandstand.jpg & commentator-tower-ground-2026.jpg)
  // Built as a strictly x-monotone closed polygon (zero hole degeneracies) with 18 Victorian valance teeth per bay
  const archSpanShape = new THREE.Shape();
  const halfBayW = gsBayW * 0.5;
  const archHalf = gsBayW * 0.46;
  const archPeak = 1.08;
  const scallopCount = 18;
  archSpanShape.moveTo(-halfBayW, 0);
  archSpanShape.lineTo(-halfBayW, 1.35);
  archSpanShape.lineTo(halfBayW, 1.35);
  archSpanShape.lineTo(halfBayW, 0);
  archSpanShape.lineTo(archHalf, 0);
  for (let s = 0; s < scallopCount; s++) {
    const tMid = (s + 0.5) / scallopCount;
    const tNext = (s + 1) / scallopCount;
    const uMid = 1 - 2 * tMid;
    const uNext = 1 - 2 * tNext;
    const yMidCurve = archPeak * (1 - uMid * uMid);
    const yNextCurve = archPeak * (1 - uNext * uNext);
    const toothDrop = 0.075 * Math.min(1, yMidCurve / 0.15);
    archSpanShape.lineTo(uMid * archHalf, Math.max(0.015, yMidCurve - toothDrop));
    archSpanShape.lineTo(uNext * archHalf, yNextCurve);
  }
  archSpanShape.lineTo(-halfBayW, 0);
  archSpanShape.closePath();
  const archSpanGeo = new THREE.ExtrudeGeometry(archSpanShape, { depth: 0.22, bevelEnabled: false, curveSegments: 1 });

  // Reusable galvanized downspout cylinders (merged into the single agedGalvanized batch in Grandstand1907 -> 0 extra meshes!)
  const downspoutPipeGeo = new THREE.CylinderGeometry(0.042, 0.042, 4.24, 8);
  const downspoutElbowGeo = new THREE.CylinderGeometry(0.042, 0.042, 1.276, 8);
  const downspoutElbowAngle = -Math.atan2(0.84, 0.96);

  for (let i = 0; i <= gsBayCount; i++) {
    const colX = gsStartX + i * gsBayW;
    // Painted timber colonnade post + chamfered plinth collar + carved necking ring & capital (grandstand.jpg)
    addBox(grandstandGroup, [0.22, 5.3, 0.24], [colX, 2.68, gsFrontZ], grandstandWoodMat);
    addBox(grandstandGroup, [i === 0 ? 0.26 : 0.30, 0.34, 0.30], [colX, 0.17, gsFrontZ], grandstandWoodMat);
    addBox(grandstandGroup, [0.27, 0.08, 0.29], [colX, 3.96, gsFrontZ], grandstandWoodMat);
    addBox(grandstandGroup, [0.31, 0.13, 0.33], [colX, 4.10, gsFrontZ], grandstandWoodMat);

    // 45°/38° diagonal timber knee braces (Kopfbänder) tying each column into the scalloped arch spandrel
    if (i < gsBayCount) {
      addBox(grandstandGroup, [0.11, 1.08, 0.14], [colX + 0.385, 4.185, gsFrontZ], grandstandWoodMat, [0, 0, -0.656]);
    }
    if (i > 0) {
      addBox(grandstandGroup, [0.11, 1.08, 0.14], [colX - 0.385, 4.185, gsFrontZ], grandstandWoodMat, [0, 0, 0.656]);
    }

    // Galvanized wrought-iron tension tie rod tying each column capital back into the rear gallery beam
    addBox(grandstandGroup, [0.032, 0.032, 0.44], [colX, 4.12, gsFrontZ + 0.21], agedGalvanized);

    // Galvanized rainwater downspouts (Fallrohre) with swan-neck elbows from gutter at bays 0, 4, 8, 12
    if (i % 4 === 0) {
      const dpX = i === 0 ? colX + 0.17 : colX - 0.17;
      const pipe = new THREE.Mesh(downspoutPipeGeo, agedGalvanized);
      pipe.position.set(dpX, 2.24, gsFrontZ - 0.14);
      pipe.castShadow = true;
      pipe.receiveShadow = true;
      grandstandGroup.add(pipe);

      const elbow = new THREE.Mesh(downspoutElbowGeo, agedGalvanized);
      elbow.position.set(dpX, 4.83, gsFrontZ - 0.56);
      elbow.rotation.x = downspoutElbowAngle;
      elbow.castShadow = true;
      elbow.receiveShadow = true;
      grandstandGroup.add(elbow);

      addBox(grandstandGroup, [0.11, 0.05, 0.11], [dpX, 1.55, gsFrontZ - 0.14], agedGalvanized);
      addBox(grandstandGroup, [0.11, 0.05, 0.11], [dpX, 3.35, gsFrontZ - 0.14], agedGalvanized);
      addBox(grandstandGroup, [0.09, 0.22, 0.09], [dpX, 0.14, gsFrontZ - 0.20], agedGalvanized, [0.58, 0, 0]);
    }

    if (i < gsBayCount) {
      const bayCenterX = colX + gsBayW * 0.5;
      const archMesh = new THREE.Mesh(archSpanGeo, grandstandWoodMat);
      archMesh.position.set(bayCenterX, 4.15, gsFrontZ - 0.12);
      archMesh.castShadow = true;
      archMesh.receiveShadow = true;
      grandstandGroup.add(archMesh);
      // Warm dusk ceiling lamp tucked inside every second bay
      if (i % 2 === 0) {
        addBox(grandstandGroup, [0.42, 0.08, 0.16], [bayCenterX, 4.82, gsFrontZ + 0.22], grandstandLampMat);
      }
    }
  }
  // Overhanging dark slate grandstand eave, scalloped fascia & exposed wooden rafters + knee braces
  addBox(grandstandGroup, [gsLen + 0.8, 0.22, 1.55], [gsMidX, 5.62, gsFrontZ - 0.28], grandstandSlateMat, [0.22, 0, 0]);
  addBox(grandstandGroup, [gsLen + 0.6, 0.18, 0.08], [gsMidX, 5.42, gsFrontZ - 0.92], grandstandWoodMat);
  for (let i = 0; i <= gsBayCount * 2; i++) {
    const rx = gsStartX + (gsLen * i) / (gsBayCount * 2);
    addBox(grandstandGroup, [0.09, 0.16, 1.52], [rx, 5.46, gsFrontZ - 0.26], grandstandWoodMat, [0.22, 0, 0]);
  }
  // Open white vertical-baluster loge railing (split cleanly at concrete stair entry) + capped newel posts & box dividers
  addBox(grandstandGroup, [westLogeW, 0.06, 0.08], [gsStartX + westLogeW * 0.5, 0.46, gsFrontZ - 0.14], grandstandWoodMat);
  addBox(grandstandGroup, [westLogeW, 0.075, 0.10], [gsStartX + westLogeW * 0.5, 1.15, gsFrontZ - 0.14], grandstandWoodMat);
  addBox(grandstandGroup, [eastLogeW, 0.06, 0.08], [gsEntryMaxX + eastLogeW * 0.5, 0.46, gsFrontZ - 0.14], grandstandWoodMat);
  addBox(grandstandGroup, [eastLogeW, 0.075, 0.10], [gsEntryMaxX + eastLogeW * 0.5, 1.15, gsFrontZ - 0.14], grandstandWoodMat);
  addBox(grandstandGroup, [0.055, 0.64, 0.055], [5.00, 0.80, gsFrontZ - 0.14], grandstandWoodMat);
  for (const nx of [gsEntryMinX, gsEntryMaxX]) {
    addBox(grandstandGroup, [0.14, 1.24, 0.14], [nx, 0.62, gsFrontZ - 0.14], grandstandWoodMat);
    addBox(grandstandGroup, [0.19, 0.07, 0.19], [nx, 1.27, gsFrontZ - 0.14], grandstandWoodMat);
  }
  const spindlesPerBay = 10;
  for (let i = 0; i < gsBayCount; i++) {
    const bayStartX = gsStartX + i * gsBayW + 0.24;
    const baySpan = gsBayW - 0.48;
    for (let s = 0; s < spindlesPerBay; s++) {
      const sx = bayStartX + (baySpan * (s + 0.5)) / spindlesPerBay;
      if (sx >= gsEntryMinX - 0.10 && sx <= gsEntryMaxX + 0.10) continue;
      addBox(grandstandGroup, [0.055, 0.64, 0.055], [sx, 0.80, gsFrontZ - 0.14], grandstandWoodMat);
    }
  }
  for (let i = 1; i < gsBayCount; i++) {
    const divX = gsStartX + i * gsBayW;
    addBox(grandstandGroup, [0.12, 1.02, 0.58], [divX, 0.53, gsFrontZ + 0.13], grandstandWoodMat);
    addBox(grandstandGroup, [0.18, 0.06, 0.62], [divX, 1.06, gsFrontZ + 0.13], grandstandWoodMat);
  }
  addBox(grandstandGroup, [gsLen + 0.8, 0.09, 0.11], [gsMidX, 5.33, gsFrontZ - 0.98], agedGalvanized);

  // Lush dark-green manicured boxwood hedge starting cleanly east of the concrete entry stair (commentator-tower-ground-2026.jpg)
  addBox(grandstandGroup, [35.58, 1.32, 1.12], [25.41, 0.64, gsFrontZ - 0.78], hedgeMat);

  // Rear Turquoise Glass Conservatory Canopy (Glasdach over Führring paddock: towerLocal X=+5..+63, Z=+19.4..+31.2)
  const canopyLen = 58.0;
  const canopyMidX = 34.0;
  const canopyGeo = new THREE.BoxGeometry(canopyLen, 0.09, 11.8);
  const canopyMesh = new THREE.Mesh(canopyGeo, pergolaGlassMat);
  canopyMesh.position.set(canopyMidX, 6.22, 25.3);
  canopyMesh.rotation.x = 0.13;
  canopyMesh.castShadow = true;
  grandstandGroup.add(canopyMesh);
  // Horizontal steel roof purlins & slender cross-trusses tying cleanly to grandstand rear eave
  for (const pz of [20.4, 23.6, 26.8, 30.2]) {
    const py = 6.22 - (pz - 25.3) * Math.tan(0.13) - 0.14;
    addBox(grandstandGroup, [canopyLen, 0.09, 0.09], [canopyMidX, py, pz], hotelWhiteMat);
  }
  for (let i = 0; i <= 12; i++) {
    const rx = 5.2 + (canopyLen * i) / 12;
    addBox(grandstandGroup, [0.14, 0.22, 11.9], [rx, 6.10, 25.3], hotelWhiteMat, [0.13, 0, 0]);
    if (i % 2 === 0) {
      addBox(grandstandGroup, [0.16, 5.6, 0.16], [rx, 2.75, 30.8], hotelWhiteMat);
      addBox(grandstandGroup, [0.11, 1.4, 0.11], [rx, 4.95, 30.2], hotelWhiteMat, [-0.65, 0, 0]);
    }
  }

  // --- A2. Twin-Octagon Historic Tote / Führring Pavilion (east of grandstand, exact LoD2 X=83..103, Z=16..45) ---
  const toteGroup = new THREE.Group();
  toteGroup.name = 'Historic twin-octagon Tote & Führring pavilion trim';
  tower.add(toteGroup);
  const toteCenters = [
    { x: 92.9, z: 23.8, r: 9.95 },
    { x: 92.9, z: 36.6, r: 9.85 },
  ];
  for (const tc of toteCenters) {
    // Overhanging dark slate octagonal fascia eave + white cornice trim + dark panoramic window band
    const eaveRim = new THREE.Mesh(new THREE.CylinderGeometry(tc.r + 0.55, tc.r + 0.85, 0.34, 8), grandstandSlateMat);
    eaveRim.position.set(tc.x, 6.12, tc.z);
    eaveRim.rotation.y = Math.PI / 8;
    eaveRim.castShadow = true;
    toteGroup.add(eaveRim);

    const fasciaBand = new THREE.Mesh(new THREE.CylinderGeometry(tc.r + 0.22, tc.r + 0.22, 0.26, 8), grandstandWoodMat);
    fasciaBand.position.set(tc.x, 5.82, tc.z);
    fasciaBand.rotation.y = Math.PI / 8;
    toteGroup.add(fasciaBand);

    const glassBand = new THREE.Mesh(new THREE.CylinderGeometry(tc.r + 0.08, tc.r + 0.08, 1.75, 8), restaurantGlassMat);
    glassBand.position.set(tc.x, 4.42, tc.z);
    glassBand.rotation.y = Math.PI / 8;
    toteGroup.add(glassBand);

    // 8 crisp white vertical corner pilasters
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
      const px = tc.x + Math.cos(a) * (tc.r + 0.06);
      const pz = tc.z + Math.sin(a) * (tc.r + 0.06);
      addBox(toteGroup, [0.22, 5.9, 0.22], [px, 2.95, pz], grandstandWoodMat, [0, -a, 0]);
    }
  }

  // --- A3. Soft Ground-Contact Ambient Occlusion Skirts & Commentator Tower Sill Drip Ledges ---
  const aoCanvas = document.createElement('canvas');
  aoCanvas.width = aoCanvas.height = 128;
  const aoCtx = aoCanvas.getContext('2d');
  const aoGrad = aoCtx.createRadialGradient(64, 64, 16, 64, 64, 62);
  aoGrad.addColorStop(0, 'rgba(6, 10, 8, 0.62)');
  aoGrad.addColorStop(0.55, 'rgba(6, 10, 8, 0.30)');
  aoGrad.addColorStop(1, 'rgba(6, 10, 8, 0.0)');
  aoCtx.fillStyle = aoGrad;
  aoCtx.fillRect(0, 0, 128, 128);
  const aoDecalTex = new THREE.CanvasTexture(aoCanvas);
  const aoDecalMat = new THREE.MeshBasicMaterial({
    map: aoDecalTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const addContactAo = (w, d, lx, lz) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), aoDecalMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(lx, terrainSystem.terrainAtTowerLocal(lx, lz) + 0.03, lz);
    tower.add(m);
  };
  addContactAo(11.5, 9.5, 0, 0.3); // Commentator Tower ground contact AO
  addContactAo(64.0, 9.5, gsMidX, -1.6); // Historic Grandstand ground contact AO
  addContactAo(34.0, 9.0, -19.0, -4.8); // ATLANTIC Hotel Terrace contact AO

  // Weathered aluminum window sill drip ledges, roof coping & glass skybridge to ATLANTIC Hotel (commentator-tower-ground-2026.jpg!)
  for (const wy of WINDOW_ROWS) {
    addBox(exteriorShellGroup, [TOWER_WIDTH + 0.22, 0.075, 0.24], [0, wy - 0.66, -TOWER_DEPTH * 0.5 - 0.06], agedGalvanized);
  }
  addBox(exteriorShellGroup, [TOWER_WIDTH + 0.28, 0.1, TOWER_DEPTH + 0.28], [0, TOWER_HEIGHT + 0.04, 0], agedGalvanized);
  // Slatted dark steel rolling shutter on left half of top observation deck (seen in commentator-tower-ground-2026.jpg)
  addBox(exteriorShellGroup, [TOWER_WIDTH * 0.44, 1.12, 0.10], [-TOWER_WIDTH * 0.24, 11.68, -TOWER_DEPTH * 0.5 - 0.04], steel);
  // Photo-aligned glass skybridge spanning cleanly between the ATLANTIC Hotel (-5.45) and Tower west breezeway (-3.18)
  // (stays strictly west of the tower at z = -1.55..+1.55 so it never collides with the rear staircase!)
  const skybridgeGroup = new THREE.Group();
  skybridgeGroup.name = 'Tower-to-ATLANTIC Hotel glass skybridge';
  addBox(skybridgeGroup, [2.36, 0.22, 3.16], [-4.32, 0.68, 0.0], concreteDark);
  addBox(skybridgeGroup, [2.40, 0.14, 3.22], [-4.32, 3.30, 0.0], agedGalvanized);
  addBox(skybridgeGroup, [2.32, 2.48, 0.07], [-4.32, 2.00, -1.55], pergolaGlassMat);
  addBox(skybridgeGroup, [2.32, 2.48, 0.07], [-4.32, 2.00, 1.55], pergolaGlassMat);
  for (const sx of [-5.42, -4.32, -3.22]) {
    addBox(skybridgeGroup, [0.08, 2.58, 0.08], [sx, 2.00, -1.55], agedGalvanized);
    addBox(skybridgeGroup, [0.08, 2.58, 0.08], [sx, 2.00, 1.55], agedGalvanized);
  }
  tower.add(skybridgeGroup);

  // --- B. ATLANTIC Hotel Panoramic Terrace, Cantilevered Glass Pergola & White Upper Wing (RIGHT of tower) ---
  const hotelDetailGroup = new THREE.Group();
  hotelDetailGroup.name = 'ATLANTIC Hotel terrace pergola & modern facade';
  tower.add(hotelDetailGroup);

  // Lower 2-story Restaurant Terrace directly right of tower — aligned to exact Bremen LoD2 front wall
  // (CityGML DEHB01ALp0000SQn: FRONT WALL X=-20.57..-5.38 Z=-5.38 Y=-1.58..6.30, X=-58.37..-20.57 Z=-5.50 Y=2.30..6.55)
  const terStartX = -32.8;
  const terEndX = -5.38;
  const terLen = terEndX - terStartX;
  const terMidX = (terStartX + terEndX) * 0.5;
  const terFrontZ = -5.52;

  // Concrete terrace base plinth + recessed ground-level patio doors (X = -20.5..-5.4)
  addBox(hotelDetailGroup, [15.2, 2.9, 0.35], [-12.95, 1.42, terFrontZ + 0.08], concrete);
  for (let i = 0; i < 3; i++) {
    const dx = -18.2 + i * 4.8;
    addBox(hotelDetailGroup, [2.75, 2.15, 0.12], [dx, 1.12, terFrontZ - 0.12], restaurantGlassMat);
    addBox(hotelDetailGroup, [0.1, 2.18, 0.15], [dx, 1.12, terFrontZ - 0.15], hotelWhiteMat);
  }
  // Upper panoramic restaurant glass wall (blue-sky reflecting, crisp white mullions & balcony doors)
  addBox(hotelDetailGroup, [terLen, 0.22, 1.1], [terMidX, 2.94, terFrontZ - 0.4], concreteDark);
  addBox(hotelDetailGroup, [terLen - 0.3, 3.15, 0.14], [terMidX, 4.62, terFrontZ - 0.04], restaurantGlassMat);
  for (let i = 0; i <= 9; i++) {
    const mx = terStartX + 0.15 + ((terLen - 0.3) * i) / 9;
    addBox(hotelDetailGroup, [0.14, 3.25, 0.2], [mx, 4.62, terFrontZ - 0.09], hotelWhiteMat);
  }
  addBox(hotelDetailGroup, [terLen, 0.3, 0.28], [terMidX, 6.32, terFrontZ - 0.08], hotelWhiteMat);

  // Dark slender terrace handrail along the restaurant deck
  addBox(hotelDetailGroup, [terLen, 0.055, 0.055], [terMidX, 3.98, terFrontZ - 0.88], steel);
  for (let i = 0; i <= 18; i++) {
    const px = terStartX + 0.2 + ((terLen - 0.4) * i) / 18;
    addBox(hotelDetailGroup, [0.032, 0.98, 0.032], [px, 3.48, terFrontZ - 0.88], steel);
  }

  // Signature cantilevered glass-and-white-steel louvered pergola roof (directly from photo!)
  const pergolaGlass = new THREE.Mesh(new THREE.BoxGeometry(terLen + 0.5, 0.06, 2.65), pergolaGlassMat);
  pergolaGlass.position.set(terMidX, 6.62, terFrontZ - 1.24);
  pergolaGlass.rotation.x = 0.06;
  hotelDetailGroup.add(pergolaGlass);
  addBox(hotelDetailGroup, [terLen + 0.6, 0.16, 0.12], [terMidX, 6.53, terFrontZ - 2.52], hotelWhiteMat);
  for (let i = 0; i <= 20; i++) {
    const rx = terStartX - 0.15 + ((terLen + 0.3) * i) / 20;
    addBox(hotelDetailGroup, [0.1, 0.2, 2.68], [rx, 6.54, terFrontZ - 1.24], hotelWhiteMat, [0.06, 0, 0]);
  }

  // Rooftop mechanical/HVAC penthouses resting flush on exact LoD2 hotel roof slabs (Y=16.05 & Y=16.55)
  addBox(hotelDetailGroup, [16.0, 1.35, 5.2], [-66.0, 16.65, 10.5], hotelWhiteMat);
  addBox(hotelDetailGroup, [11.5, 1.15, 4.6], [-41.0, 16.6, 11.2], agedGalvanized);
  addBox(hotelDetailGroup, [8.5, 1.05, 4.2], [-84.0, 16.5, 10.8], hotelWhiteMat);

  // South (Ludwig-Roselius-Allee facing) ATLANTIC Hotel glazing + pale concrete horizontal sills (Z=+20.12)
  const southWinRows = [5.1, 8.1, 10.8, 13.5];
  const southWinCols = 26;
  const southWinSpan = 65.0; // X = -84.5 .. -19.5
  const southWinGeo = new THREE.BoxGeometry((southWinSpan / southWinCols) * 0.62, 1.18, 0.16);
  const southWinMesh = new THREE.InstancedMesh(southWinGeo, venueWindowMat, southWinRows.length * southWinCols);
  const swDummy = new THREE.Object3D();
  let swIdx = 0;
  for (const wy of southWinRows) {
    // Recessed concrete sill ledge beneath every floor's window row
    addBox(hotelDetailGroup, [southWinSpan + 1.2, 0.12, 0.24], [-52.0, wy - 0.65, 20.22], concrete);
    for (let c = 0; c < southWinCols; c++) {
      const t = (c + 0.5) / southWinCols;
      swDummy.position.set(THREE.MathUtils.lerp(-84.5, -19.5, t), wy, 20.20);
      swDummy.rotation.set(0, 0, 0);
      swDummy.updateMatrix();
      southWinMesh.setMatrixAt(swIdx++, swDummy.matrix);
    }
  }
  southWinMesh.instanceMatrix.needsUpdate = true;
  hotelDetailGroup.add(southWinMesh);

  // Restrained photo-aligned hotel upper facade window runs (sparse realistic dusk lighting)
  const venueGroup = new THREE.Group();
  venueGroup.name = 'ATLANTIC Hotel upper facade glazing';
  scene.add(venueGroup);

  function addWindowRun(start, end, rows, cols, winH) {
    const dx = end.x - start.x;
    const dz = end.y - start.y;
    const len = Math.hypot(dx, dz);
    const angle = -Math.atan2(dz, dx);
    const nx = dz / len;
    const nz = -dx / len;
    const geom = new THREE.BoxGeometry((len / cols) * 0.62, winH, 0.08);
    const mesh = new THREE.InstancedMesh(geom, venueWindowMat, rows.length * cols);
    const dummy = new THREE.Object3D();
    let idx = 0;
    for (const y of rows) {
      for (let c = 0; c < cols; c++) {
        const t = (c + 0.5) / cols;
        dummy.position.set(
          THREE.MathUtils.lerp(start.x, end.x, t) + nx * 0.11,
          y,
          THREE.MathUtils.lerp(start.y, end.y, t) + nz * 0.11
        );
        dummy.rotation.set(0, angle, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(idx++, dummy.matrix);
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.receiveShadow = true;
    venueGroup.add(mesh);
  }
  // Hotel upper track-facing wings (grandstand front now has its real 3D open arched timber colonnade!)
  addWindowRun(new THREE.Vector2(-273.528, 68.486), new THREE.Vector2(-238.501, 82.325), [1.5, 4.45], 14, 1.15);
  addWindowRun(new THREE.Vector2(-277.898, 79.521), new THREE.Vector2(-215.993, 104.353), [8.1, 10.8, 13.5], 25, 1.15);

  // Procedural TSL Bremen 2026 district facade shader (zero extra draw calls!)
  // Replaces flat grey/brown OSM extrusions with real Neue Vahr modernist ribbon windows,
  // Bremen Klinker brick masonry, pitched/bitumen roofs, rooftop PV accents, and warm evening glow.
  function makeBremenDistrictFacadeMat(style = 'modernist') {
    const isLod2 = style === 'lod2_context';
    const isBrick = style === 'klinker';
    const isModern = style === 'modernist' || isLod2;
    const wallBaseA = isBrick
      ? vec3(0.46, 0.24, 0.18)
      : isModern
        ? vec3(0.64, 0.65, 0.62)
        : vec3(0.52, 0.54, 0.52);
    const wallBaseB = isBrick
      ? vec3(0.36, 0.18, 0.14)
      : isModern
        ? vec3(0.54, 0.56, 0.54)
        : vec3(0.42, 0.44, 0.43);
    const roofBase = isBrick
      ? vec3(0.38, 0.19, 0.14)
      : isModern
        ? vec3(0.24, 0.26, 0.27)
        : vec3(0.26, 0.28, 0.29);

    const floorH = isBrick ? 2.9 : 3.05;
    const bayW = isBrick ? 2.45 : 2.75;
    const cosInv = float(Math.cos(-TOWER_ROTATION));
    const sinInv = float(Math.sin(-TOWER_ROTATION));
    const twX = float(TOWER_POSITION.x);
    const twZ = float(TOWER_POSITION.z);
    const stuccoSet = getPbrTextureSet('concrete_paver', 1, 1, maxAniso);
    const klinkerSet = getPbrTextureSet('klinker_brick', 1, 1, maxAniso);

    const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.78, metalness: 0.02, envMapIntensity: 0.72 });

    const facadeGrid = () => {
      const n = normalize(normalWorldGeometry);
      const isRoof = smoothstep(0.42, 0.65, n.y);
      // For merged LoD2 context mesh, keep crisp textured Bremen plaster on Hero Complex (Hotel/Grandstand/Tote)
      let applyFacade = float(1.0);
      if (isLod2) {
        const ddx = positionWorld.x.sub(twX);
        const ddz = positionWorld.z.sub(twZ);
        const tlx = ddx.mul(cosInv).add(ddz.mul(sinInv));
        const tlz = ddx.mul(sinInv).negate().add(ddz.mul(cosInv));
        const inHero = step(-96.0, tlx).mul(step(tlx, 110.0)).mul(step(-18.0, tlz)).mul(step(tlz, 46.0));
        applyFacade = float(1.0).sub(inHero);
      }
      const notRoofHero = float(1.0).sub(isRoof).mul(applyFacade);
      const isSouthKlinker = isLod2 ? step(196.0, positionWorld.z) : float(isBrick ? 1.0 : 0.0);
      const isModernWall = float(isModern ? 1.0 : 0.0).mul(float(1.0).sub(isSouthKlinker));

      // Sign-safe right-handed horizontal wall coordinate matching worldFacadeNormalToView
      const signX = step(0.0, n.x).mul(2.0).sub(1.0);
      const signZ = step(0.0, n.z).mul(2.0).sub(1.0);
      const useZ = step(abs(n.z), abs(n.x));
      const horiz = mix(positionWorld.x.mul(signZ), positionWorld.z.mul(signX.negate()), useZ);
      const bldHash = fract(sin(floor(positionWorld.x.div(18.0)).mul(12.9898).add(floor(positionWorld.z.div(18.0)).mul(78.233))).mul(43758.5453));

      const uBay = fract(horiz.div(bayW));
      const vFloor = fract(positionWorld.y.div(floorH));
      const bayId = floor(horiz.div(bayW));
      const floorId = floor(positionWorld.y.div(floorH));

      // Neue Vahr modernist recessed balcony loggias (every 3rd bay above ground floor, phased per building)
      const balCycle = fract(bayId.add(floor(bldHash.mul(3.0))).div(3.0));
      const isBalconyBay = isModernWall
        .mul(step(0.20, bldHash))
        .mul(step(0.60, balCycle))
        .mul(step(1.0, floorId))
        .mul(notRoofHero);
      const balX = step(0.06, uBay).mul(step(uBay, 0.94));
      const balconyVoid = isBalconyBay.mul(balX);
      const balconyLip = balconyVoid.mul(step(vFloor, 0.075));
      const balconyParapet = balconyVoid.mul(step(0.075, vFloor)).mul(step(vFloor, 0.34));
      const balconyRail = balconyVoid.mul(step(0.34, vFloor)).mul(step(vFloor, 0.375));
      const balconyLower = balconyVoid.mul(step(vFloor, 0.375));

      // Zone-authentic window proportions (wide ribbon on Neue Vahr slabs, classic casements on south Klinker)
      const abovePlinth = step(0.65, positionWorld.y);
      const winPadX = mix(float(isModern ? 0.11 : 0.20), float(0.20), isSouthKlinker);
      const winPadBot = mix(float(isModern ? 0.26 : 0.24), float(0.24), isSouthKlinker);
      const winPadTop = mix(float(isModern ? 0.80 : 0.78), float(0.78), isSouthKlinker);
      const winX = step(winPadX, uBay).mul(step(uBay, float(1.0).sub(winPadX)));
      const winY = step(winPadBot, vFloor).mul(step(vFloor, winPadTop));
      const winV = clamp(vFloor.sub(winPadBot).div(winPadTop.sub(winPadBot)), 0.0, 1.0);
      const mullion = step(0.035, abs(uBay.sub(0.5)));

      const activeWindowMask = winX.mul(winY).mul(abovePlinth).mul(notRoofHero).mul(float(1.0).sub(balconyLower));
      const activeGlassMask = activeWindowMask.mul(mullion);

      // Exterior pale concrete sill ledge under non-balcony windows
      const sillX = step(winPadX.sub(0.025), uBay).mul(step(uBay, float(1.025).sub(winPadX)));
      const sillMask = step(winPadBot.sub(0.055), vFloor)
        .mul(step(vFloor, winPadBot))
        .mul(sillX)
        .mul(abovePlinth)
        .mul(float(1.0).sub(isBalconyBay))
        .mul(notRoofHero);

      // Per-window seed, drawn venetian blind/shade occlusion, and dusk illumination mask
      const cellSeed = fract(sin(bayId.mul(19.17).add(floorId.mul(47.31)).add(bldHash.mul(113.0))).mul(43758.5453));
      const hasBlind = step(0.32, fract(cellSeed.mul(5.7)));
      const blindDrop = hasBlind.mul(fract(cellSeed.mul(13.7)).mul(0.66));
      const blindMask = step(float(1.0).sub(blindDrop), winV);
      const litMask = step(0.62, cellSeed).mul(activeGlassMask);

      // Framed 2026 Bremen rooftop solar PV modules (gated out of Hero Complex)
      const pvU = fract(positionWorld.x.mul(0.38));
      const pvV = fract(positionWorld.z.mul(0.24));
      const pvOuter = step(0.12, pvU).mul(step(pvU, 0.88)).mul(step(0.16, pvV)).mul(step(pvV, 0.84));
      const pvInner = step(0.16, pvU).mul(step(pvU, 0.84)).mul(step(0.21, pvV)).mul(step(pvV, 0.79));
      const pvFrame = pvOuter.sub(pvInner).clamp(0.0, 1.0);
      const pvBus = step(0.04, abs(pvU.sub(0.5))).mul(step(0.04, abs(pvV.sub(0.5))));
      const hasSolar = step(0.58, bldHash)
        .mul(mix(float(isModern ? 1.0 : 0.35), float(0.28), isSouthKlinker))
        .mul(applyFacade);
      const pvMask = pvOuter.mul(hasSolar);

      return {
        n,
        isRoof,
        applyFacade,
        notRoofHero,
        isSouthKlinker,
        isModernWall,
        horiz,
        bldHash,
        uBay,
        vFloor,
        isBalconyBay,
        balconyVoid,
        balconyLip,
        balconyParapet,
        balconyRail,
        winPadX,
        winPadTop,
        winX,
        winV,
        activeWindowMask,
        activeGlassMask,
        sillMask,
        cellSeed,
        blindMask,
        litMask,
        pvInner,
        pvFrame,
        pvBus,
        hasSolar,
        pvMask,
      };
    };

    mat.colorNode = Fn(() => {
      const g = facadeGrid();
      // Real 1024px photogrammetry Bremen concrete plaster & authentic red Klinker brick
      const wallUv = vec2(g.horiz, positionWorld.y).mul(0.36);
      const brickUv = vec2(g.horiz, positionWorld.y).mul(0.42);
      const stuccoSample = clamp(texture(stuccoSet.map, wallUv).rgb.mul(1.75), vec3(0.28), vec3(1.38));
      const brickSample = texture(klinkerSet.map, brickUv).rgb.mul(1.28);

      const modernWall = mix(wallBaseA, wallBaseB, g.bldHash).mul(stuccoSample);
      // Klinker brick already carries authentic kiln-fired terracotta + sandy mortar color!
      const klinkerWall = brickSample.mul(mix(vec3(0.92, 0.90, 0.88), vec3(1.08, 1.04, 0.98), g.bldHash));
      const districtWall = mix(modernWall, klinkerWall, g.isSouthKlinker);

      // Ground plinth moisture/AO, floor-seam drips, modernist panel joints, sill streaks & recessed lintel AO
      const plinthDirty = float(1.0).sub(smoothstep(0.0, 2.4, positionWorld.y)).mul(0.32);
      const floorSeamRaw = smoothstep(0.0, 0.055, g.vFloor).mul(0.11).add(0.89);
      const districtFloorSeam = mix(floorSeamRaw, float(1.0), g.isSouthKlinker.mul(0.55));
      const bayEdge = float(1.0).sub(smoothstep(0.46, 0.50, abs(g.uBay.sub(0.5))));
      const bayJoint = float(1.0).sub(float(1.0).sub(bayEdge).mul(0.08).mul(g.isModernWall));
      const sillStreak = float(1.0)
        .sub(smoothstep(0.02, 0.30, g.vFloor))
        .mul(g.winX)
        .mul(0.16)
        .mul(float(1.0).sub(g.isBalconyBay))
        .mul(g.notRoofHero);
      const lintelShadow = step(g.winPadTop, g.vFloor)
        .mul(step(g.vFloor, g.winPadTop.add(0.055)))
        .mul(g.winX)
        .mul(0.22)
        .mul(float(1.0).sub(g.isBalconyBay))
        .mul(g.notRoofHero);
      const macroWeather = mix(
        float(0.88),
        float(1.10),
        fract(sin(floor(g.horiz.mul(0.18)).mul(17.3).add(floor(positionWorld.y.mul(0.22)).mul(31.7))).mul(43758.5453))
      );
      const weatherShade = clamp(float(1.0).sub(plinthDirty).sub(sillStreak).sub(lintelShadow), 0.46, 1.0).mul(macroWeather);

      const heroPlaster = vec3(0.68, 0.68, 0.64).mul(stuccoSample).mul(floorSeamRaw).mul(float(1.0).sub(plinthDirty));
      const rawWall = mix(heroPlaster, districtWall.mul(districtFloorSeam).mul(bayJoint).mul(weatherShade), g.applyFacade);

      // Recessed balcony loggia depth & overhead soffit shadow behind open bay
      const soffitAO = float(1.0).sub(smoothstep(0.70, 0.94, g.vFloor).mul(0.48));
      const wallCol = mix(rawWall, rawWall.mul(0.52).mul(soffitAO), g.balconyVoid);

      // 3D Parallax recessed window reveal + top lintel shadow + vertical sky gradient & Fresnel reflection
      const frameCol = mix(vec3(0.14, 0.16, 0.18), vec3(0.66, 0.66, 0.62), g.isSouthKlinker);
      const viewDir = normalize(cameraPosition.sub(positionWorld));
      const nDotV = clamp(abs(dot(g.n, viewDir)), 0.0, 1.0);
      const fresnel = float(0.04).add(pow(float(1.0).sub(nDotV), 4.0).mul(0.84));
      const winU = clamp(g.uBay.sub(g.winPadX).div(float(1.0).sub(g.winPadX.mul(2.0))), 0.0, 1.0);
      // Deep architectural top-lintel & side-jamb recess shadow inside every window aperture (kills flat sticker look!)
      const topRecessShadow = smoothstep(float(0.76), float(0.99), g.winV);
      const sideRecessShadow = float(1.0)
        .sub(smoothstep(float(0.0), float(0.11), winU).mul(smoothstep(float(1.0), float(0.89), winU)));
      const recessAo = float(1.0).sub(topRecessShadow.mul(0.68)).mul(float(1.0).sub(sideRecessShadow.mul(0.46)));

      const skyGrad = mix(
        vec3(0.04, 0.06, 0.09),
        vec3(0.24, 0.32, 0.40),
        uDaylightArch.mul(mix(float(0.48), float(1.04), g.winV)).clamp(0.0, 1.0)
      );
      const roomDark = mix(vec3(0.022, 0.028, 0.036), vec3(0.068, 0.074, 0.078), g.winV.mul(0.50));
      const glassBase = mix(roomDark, skyGrad, clamp(fresnel.mul(0.76).add(0.18), 0.0, 0.90)).mul(recessAo);
      const curtainEdge = g.isSouthKlinker
        .mul(
          float(1.0)
            .sub(smoothstep(0.0, 0.14, abs(g.uBay.sub(g.winPadX))))
            .add(float(1.0).sub(smoothstep(0.0, 0.14, abs(g.uBay.sub(float(1.0).sub(g.winPadX))))))
            .clamp(0.0, 1.0)
        )
        .mul(step(0.4, fract(g.cellSeed.mul(8.3))));
      const glassWithCurtain = mix(glassBase, vec3(0.28, 0.27, 0.24).mul(recessAo), curtainEdge.mul(0.42).mul(uDaylightArch));
      const blindCol = mix(vec3(0.42, 0.41, 0.37), vec3(0.54, 0.53, 0.49), fract(g.cellSeed.mul(3.1))).mul(recessAo);
      const glassDay = mix(glassWithCurtain, blindCol, g.blindMask.mul(0.58).mul(uDaylightArch));

      const wallWithFrame = mix(wallCol, frameCol.mul(recessAo.mul(0.45).add(0.55)), g.activeWindowMask);
      const wallWithGlass = mix(wallWithFrame, glassDay, g.activeGlassMask);
      const sillCol = mix(vec3(0.58, 0.59, 0.57), vec3(0.68, 0.66, 0.61), g.isSouthKlinker).mul(stuccoSample);
      const wallWithSill = mix(wallWithGlass, sillCol, g.sillMask);

      // Neue Vahr painted balcony parapet panel, dark coping rail & concrete slab lip with drip shadow
      const parapetCol = mix(
        mix(vec3(0.58, 0.60, 0.59), vec3(0.45, 0.50, 0.53), fract(g.bldHash.mul(3.7))),
        vec3(0.65, 0.63, 0.58),
        step(0.68, fract(g.bldHash.mul(7.1)))
      ).mul(stuccoSample);
      const slabLipCol = vec3(0.68, 0.69, 0.67).mul(stuccoSample).mul(mix(float(0.78), float(1.0), step(0.022, g.vFloor)));
      let wallFinal = mix(wallWithSill, parapetCol, g.balconyParapet);
      wallFinal = mix(wallFinal, vec3(0.14, 0.16, 0.17), g.balconyRail);
      wallFinal = mix(wallFinal, slabLipCol, g.balconyLip);

      // Roof: zone-accurate terracotta tiles on south Vahr Klinker + framed monocrystalline PV + snow
      const zoneRoofBase = mix(roofBase, vec3(0.38, 0.19, 0.14), g.isSouthKlinker);
      const roofTextured = zoneRoofBase.mul(stuccoSample);
      const pvCellCol = mix(vec3(0.18, 0.24, 0.34), vec3(0.05, 0.09, 0.16), g.pvBus);
      const roofWithPv = mix(
        mix(roofTextured, pvCellCol, g.pvInner.mul(g.hasSolar).mul(0.88)),
        vec3(0.54, 0.57, 0.60),
        g.pvFrame.mul(g.hasSolar).mul(0.82)
      );
      const snowAmt = mix(uSnowCoverArch.mul(0.86), uSnowCoverArch.mul(0.72), g.pvMask);
      const roofCol = mix(roofWithPv, vec3(0.76, 0.81, 0.88), snowAmt);
      return mix(wallFinal, roofCol, g.isRoof);
    })();
    mat.normalNode = Fn(() => {
      const g = facadeGrid();
      const wallUv = vec2(g.horiz, positionWorld.y).mul(0.36);
      const brickUv = vec2(g.horiz, positionWorld.y).mul(0.42);
      const roofUv = vec2(positionWorld.x, positionWorld.z.negate()).mul(0.32);
      const wallNorm = mix(
        texture(stuccoSet.normalMap, wallUv).rgb,
        texture(klinkerSet.normalMap, brickUv).rgb,
        g.isSouthKlinker
      );
      const surfNorm = mix(wallNorm, texture(stuccoSet.normalMap, roofUv).rgb, g.isRoof);
      const camDist = length(positionWorld.sub(cameraPosition));
      const distFade = smoothstep(140.0, 12.0, camDist).mul(0.68).add(0.32);
      const baseStrength = mix(float(0.42), float(0.62), g.isSouthKlinker);
      const nStr = baseStrength
        .mul(distFade)
        .mul(float(1.0).sub(g.activeGlassMask))
        .mul(float(1.0).sub(g.balconyParapet.mul(0.55)))
        .mul(float(1.0).sub(g.isRoof.mul(0.45)))
        .mul(float(1.0).sub(g.pvMask.mul(g.isRoof).mul(0.88)))
        .mul(float(1.0).sub(g.isRoof.mul(uSnowCoverArch).mul(0.60)));
      // True world-space facade/roof normal mapping — works identically on zero-UV LoD2 meshes!
      return worldFacadeNormalToView(surfNorm, nStr, g.isRoof);
    })();
    mat.roughnessNode = Fn(() => {
      const g = facadeGrid();
      const wallUv = vec2(g.horiz, positionWorld.y).mul(0.36);
      const brickUv = vec2(g.horiz, positionWorld.y).mul(0.42);
      const stuccoR = texture(stuccoSet.roughnessMap, wallUv).r;
      const klinkerRaw = texture(klinkerSet.roughnessMap, brickUv).r;
      const klinkerNorm = clamp(klinkerRaw.sub(0.82).mul(6.25), 0.0, 1.0);
      const plasterRough = clamp(stuccoR, 0.62, 0.94);
      const klinkerRough = mix(float(0.48), float(0.92), klinkerNorm);
      const baseWallRough = mix(plasterRough, klinkerRough, g.isSouthKlinker);
      const wallRough = mix(baseWallRough, float(0.08), g.activeGlassMask);
      const withRailRough = mix(wallRough, float(0.36), g.balconyRail);
      const withSillRough = mix(withRailRough, float(0.76), g.sillMask);
      const pvRough = mix(float(0.18), float(0.84), uSnowCoverArch);
      const roofRough = mix(
        mix(float(0.78), pvRough, g.pvMask),
        float(0.82),
        uSnowCoverArch.mul(float(1.0).sub(g.pvMask))
      );
      return mix(withSillRough, roofRough, g.isRoof);
    })();
    mat.emissiveNode = Fn(() => {
      const g = facadeGrid();
      const warm = mix(vec3(1.0, 0.78, 0.45), vec3(0.92, 0.86, 0.72), fract(g.cellSeed.mul(7.3)));
      const litPower = mix(float(0.55), float(1.12), fract(g.cellSeed.mul(11.3)));
      const blindDim = mix(float(1.0), float(0.36), g.blindMask);
      return warm.mul(g.litMask).mul(blindDim).mul(litPower).mul(uDuskWindowGlow).mul(0.72);
    })();
    return mat;
  }

  // Distant OSM context (> 250 m from tower) split by real Bremen Vahr architectural zones!
  fetch('./assets/site-buildings.json')
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (!data?.features) return;
      const northGeos = []; // Neue Vahr pale modernist slab apartments
      const southGeos = []; // Vahr warm brick/terracotta residential neighborhood
      const otherGeos = [];
      const buildPitchedRoofGeo = (ring, wallTopY, ridgeRise) => {
        // Compute oriented bounding box along longest footprint edge for clean North-German red-tile gable roofs
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const [x, z] of ring) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
        const cxR = (minX + maxX) * 0.5;
        const czR = (minZ + maxZ) * 0.5;
        const w = Math.max(4.5, maxX - minX);
        const d = Math.max(4.5, maxZ - minZ);
        const ridgeAlongX = w >= d;
        const hx = w * 0.5 + 0.25;
        const hz = d * 0.5 + 0.25;
        const y0 = wallTopY;
        const y1 = wallTopY + ridgeRise;
        const p = [];
        const addTri = (a, b, c) => { p.push(...a, ...b, ...c); };
        const sw = [cxR - hx, y0, czR + hz];
        const se = [cxR + hx, y0, czR + hz];
        const ne = [cxR + hx, y0, czR - hz];
        const nw = [cxR - hx, y0, czR - hz];
        if (ridgeAlongX) {
          const rw = [cxR - hx, y1, czR];
          const re = [cxR + hx, y1, czR];
          // Outward & upward (+Y) North/South roof slopes + West/East triangular gables
          addTri(nw, re, ne); addTri(nw, rw, re);
          addTri(se, rw, sw); addTri(se, re, rw);
          addTri(sw, rw, nw);
          addTri(ne, re, se);
        } else {
          const rn = [cxR, y1, czR - hz];
          const rs = [cxR, y1, czR + hz];
          addTri(sw, rn, nw); addTri(sw, rs, rn);
          addTri(ne, rs, se); addTri(ne, rn, rs);
          addTri(nw, rn, ne);
          addTri(se, rs, sw);
        }
        const rg = new THREE.BufferGeometry();
        rg.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
        rg.computeVertexNormals();
        const uvs = new Float32Array((p.length / 3) * 2);
        rg.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        return rg;
      };

      for (const feat of data.features) {
        const cx = feat.ring.reduce((s, p) => s + p[0], 0) / feat.ring.length;
        const cz = feat.ring.reduce((s, p) => s + p[1], 0) / feat.ring.length;
        if (Math.hypot(cx - TOWER_POSITION.x, cz - TOWER_POSITION.z) <= OFFICIAL_CONTEXT_RADIUS) continue;
        const isSouthVahrHouse = cz > 195 && feat.height < 11;
        // Real Bremen Vahr houses along Ludwig-Roselius-Allee behind Ostsee (C0058!) are 2-story brick homes with steep red-tile pitched gables!
        const wallH = isSouthVahrHouse ? Math.max(feat.height, 6.2) : feat.height;
        const shape = new THREE.Shape();
        feat.ring.forEach(([x, z], i) => (i ? shape.lineTo(x, -z) : shape.moveTo(x, -z)));
        shape.closePath();
        const g = new THREE.ExtrudeGeometry(shape, { depth: wallH, bevelEnabled: false, curveSegments: 1 });
        g.rotateX(-Math.PI / 2);
        const baseElev = terrainSystem.sampleTerrainHeight(cx, cz);
        g.translate(0, baseElev - 0.15, 0);
        if (cz < -130) {
          northGeos.push(g);
        } else if (isSouthVahrHouse) {
          southGeos.push(g);
          // Add steep pitched terracotta roof prism on residential houses behind Ostsee & Ludwig-Roselius-Allee (12 tris/house!)
          if (cx > 260 && cx < 560 && cz < 290) {
            const ridgeH = 3.8 + (Math.abs(Math.sin(cx * 0.13 + cz * 0.07)) * 1.4);
            southGeos.push(buildPitchedRoofGeo(feat.ring, baseElev - 0.15 + wallH, ridgeH));
          }
        } else {
          otherGeos.push(g);
        }
      }
      // Fill 6 real commercial halls south of Ludwig-Roselius-Allee absent from both LoD2 (250 m radius) & OSM
      // so no massive flat aerial warehouse roofs sit exposed on the terrain!
      const missingSouthHalls = [
        { x0: -310, z0: 365, x1: -227, z1: 498, h: 9.4 }, // Hardware/commercial warehouse hall
        { x0: -328, z0: 268, x1: -293, z1: 370, h: 7.4 }, // West commercial retail wing
        { x0: -206, z0: 394, x1: -171, z1: 425, h: 6.8 }, // East commercial depot annex
        { x0: -266, z0: 248, x1: -250, z1: 267, h: 5.4 }, // North service shed W
        { x0: -236, z0: 251, x1: -222, z1: 268, h: 5.4 }, // North service shed E
        { x0: -26, z0: 254, x1: -5, z1: 312, h: 7.4 },    // Mid-east trade hall
      ];
      for (const mh of missingSouthHalls) {
        const sh = new THREE.Shape();
        sh.moveTo(mh.x0, -mh.z0);
        sh.lineTo(mh.x1, -mh.z0);
        sh.lineTo(mh.x1, -mh.z1);
        sh.lineTo(mh.x0, -mh.z1);
        sh.closePath();
        const g = new THREE.ExtrudeGeometry(sh, { depth: mh.h, bevelEnabled: false, curveSegments: 1 });
        g.rotateX(-Math.PI / 2);
        const baseElev = terrainSystem.sampleTerrainHeight((mh.x0 + mh.x1) * 0.5, (mh.z0 + mh.z1) * 0.5);
        g.translate(0, baseElev - 0.15, 0);
        otherGeos.push(g);
      }
      const addMerged = (geos, style, name) => {
        if (!geos.length) return;
        const merged = mergeGeometries(geos, false);
        geos.forEach((g) => g.dispose());
        const m = new THREE.Mesh(merged, makeBremenDistrictFacadeMat(style));
        m.name = name;
        m.receiveShadow = true;
        scene.add(m);
        notifyStaticMesh(m, { excludeTowerBox: false, excludeGroundMat: false });
      };
      addMerged(northGeos, 'modernist', 'Neue Vahr modernist apartment blocks (2026 facades)');
      addMerged(southGeos, 'klinker', 'Vahr Klinker brick residential neighborhood');
      addMerged(otherGeos, 'mixed', 'Surrounding Bremen Vahr buildings');
    })
    .catch((err) => console.warn('Distant OSM context unavailable:', err));

  // Weather-driven architectural patina, winter roof snow & evening hotel/interior warmth
  function updateFromWeather(state) {
    const wet = state.wetness;
    const snow = state.snowCover ?? 0;
    const frost = state.frostAmount ?? 0;
    const storm = state.stormStrength ?? 0;

    concrete.roughness = THREE.MathUtils.lerp(0.94, 0.56, wet * 0.72);
    masonryConcrete.roughness = THREE.MathUtils.lerp(0.96, 0.58, wet * 0.72);
    agedGalvanized.roughness = THREE.MathUtils.lerp(0.42, 0.22, wet * 0.75);
    // Porous rain darkening & winter ledge snow on concrete/masonryConcrete are driven zero-GC via setWorldPbrWeather() in main.js.

    // Warm evening window glow in Atlantic Hotel / Grandstand as darkness or dark storms arrive
    const duskGlow = THREE.MathUtils.clamp(
      (1 - THREE.MathUtils.smoothstep(state.solar.altitude, -3, 8)) + storm * 0.45,
      0,
      1.15
    );
    uDuskWindowGlow.value = duskGlow;
    uDaylightArch.value = state.daylight;
    uSnowCoverArch.value = snow;
    grandstandLampMat.emissiveIntensity = 0.08 + duskGlow * 1.35;
    roomLights.forEach((pt, idx) => {
      pt.intensity = (idx === 2 ? 2.6 : 1.9) * (0.45 + duskGlow * 0.65);
    });
  }

  function setViewMode(viewName) {
    const isCutaway = viewName === 'projector';
    cutawayParts.forEach((p) => {
      p.visible = !isCutaway;
    });
    rearStair.visible = viewName !== 'audience';
  }

  function setShellVisible(visible) {
    exteriorShellGroup.visible = visible;
  }

  function updateDoors(delta) {
    rearDoors.forEach((door) => {
      const blend = 1 - Math.exp(-delta * 6.5);
      door.group.rotation.y += (door.targetAngle - door.group.rotation.y) * blend;
      if (Math.abs(door.targetAngle - door.group.rotation.y) < 0.001) {
        door.group.rotation.y = door.targetAngle;
      }
    });
  }

  // Static venue colliders (Twin-Octagon Historic Tote / Führring Pavilions)
  const archColliders = [];
  for (const tc of toteCenters) {
    const wp = towerLocalToWorld(tc.x, 3.1, tc.z);
    archColliders.push({ type: 'cylinder', x: wp.x, y: wp.y, z: wp.z, r: tc.r + 0.15, h: 6.2 });
  }

  // Batch static architectural subtrees by material & shadow state (collapses ~1,100 draw calls -> ~35!)
  batchStaticMeshes(exteriorShellGroup, { exclude: cutawayParts, label: 'TowerShell' });
  batchStaticMeshes(interior, {
    exclude: consoleRigRefs.map((r) => r.dialGroup),
    label: 'TowerInterior',
  });
  batchStaticMeshes(sideStair, { label: 'TowerSideStair' });
  batchStaticMeshes(rearStair, {
    exclude: rearDoors.map((d) => d.group),
    label: 'TowerRearStair',
  });
  batchStaticMeshes(grandstandGroup, { label: 'Grandstand1907' });
  batchStaticMeshes(toteGroup, { label: 'TotePavilion' });
  batchStaticMeshes(skybridgeGroup, { label: 'TowerSkybridge' });
  batchStaticMeshes(hotelDetailGroup, { label: 'AtlanticHotelDetail' });

  return {
    tower,
    exteriorShellGroup,
    interior,
    rearStair,
    sideStair,
    rearDoors,
    interiorConsoles,
    interiorPlacards,
    getColliders: () => archColliders,
    onStaticMeshReady,
    updateConsoleLeds,
    updateFromWeather,
    setViewMode,
    setShellVisible,
    updateDoors,
  };
}
