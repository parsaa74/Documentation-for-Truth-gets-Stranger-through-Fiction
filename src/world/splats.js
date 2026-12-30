import * as THREE from 'three/webgpu';
import { GaussianSplat } from 'three/addons/objects/GaussianSplat.js';
import { SPZLoader } from 'three/addons/loaders/SPZLoader.js';
import { GaussianSplatPLYLoader } from 'three/addons/loaders/GaussianSplatPLYLoader.js';
import { SPLATLoader } from 'three/addons/loaders/SPLATLoader.js';
import { KSPLATLoader } from 'three/addons/loaders/KSPLATLoader.js';

const tmpSplatTint = new THREE.Color(0xffffff);
const SPLAT_DUSK_TINT = new THREE.Color(0x526274);
const SPLAT_DAY_TINT = new THREE.Color(0xffffff);

function loaderForFilename(filename) {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.spz')) return new SPZLoader();
  if (lower.endsWith('.ply')) return new GaussianSplatPLYLoader();
  if (lower.endsWith('.ksplat')) return new KSPLATLoader();
  if (lower.endsWith('.splat')) return new SPLATLoader();
  throw new Error(`Unsupported 3DGS format "${filename}". Use .spz, .ply, .ksplat, or .splat.`);
}

export function createSplatSystem(towerGroup, architectureSystem) {
  // Anchored to tower local frame so any splat of the commentator tower automatically
  // inherits Bremen ETRS89/UTM georeferencing & -21.95° heading.
  const anchor = new THREE.Group();
  anchor.name = '3D Gaussian Splatting (3DGS) hybrid layer';
  towerGroup.add(anchor);

  const transform = {
    offsetX: 0,
    offsetY: 0,
    offsetZ: 0,
    yawDeg: 0,
    scale: 1,
    flipY: true, // COLMAP/OpenCV captures are typically Y-down vs Three.js Y-up
    hideProceduralShell: true,
  };

  let activeSplat = null;
  let activeMeta = null;
  let loadToken = 0;
  const listeners = new Set();

  function emit() {
    const info = getStatus();
    listeners.forEach((fn) => fn(info));
  }

  function applyTransform() {
    transform.scale = Math.max(0.01, Number(transform.scale) || 1);
    if (!activeSplat) {
      architectureSystem.setShellVisible(true);
      return;
    }
    activeSplat.position.set(transform.offsetX, transform.offsetY, transform.offsetZ);
    activeSplat.rotation.set(transform.flipY ? Math.PI : 0, THREE.MathUtils.degToRad(transform.yawDeg), 0);
    activeSplat.scale.setScalar(transform.scale);
    architectureSystem.setShellVisible(!transform.hideProceduralShell);
  }

  function disposeActiveSplat() {
    if (activeSplat) {
      anchor.remove(activeSplat);
      activeSplat.dispose?.();
      activeSplat.splatGeometry?.dispose?.();
      activeSplat = null;
      activeMeta = null;
    }
  }

  function clearSplat() {
    ++loadToken;
    disposeActiveSplat();
    architectureSystem.setShellVisible(true);
    emit();
  }

  async function loadFromUrl(url, displayName = null, presetTransform = null) {
    const token = ++loadToken;
    const name = displayName || url.split('/').pop() || 'scene.spz';
    const loader = loaderForFilename(name);
    const geometry = await loader.loadAsync(url);

    // Dispose immediately if superseded by a newer load or clearSplat()
    if (token !== loadToken) {
      geometry?.dispose?.();
      return null;
    }

    disposeActiveSplat();
    const splat = new GaussianSplat(geometry, { autoSort: true });
    splat.name = `3DGS: ${name}`;
    splat.renderOrder = 0;
    splat.frustumCulled = true;

    if (presetTransform && typeof presetTransform === 'object') {
      Object.assign(transform, presetTransform);
    }
    activeSplat = splat;
    activeMeta = {
      name,
      count: geometry.getAttribute('position')?.count || 0,
      source: url.startsWith('blob:') ? 'Local file' : url,
    };
    anchor.add(splat);
    applyTransform();
    emit();
    return activeMeta;
  }

  async function loadFromFile(file) {
    const blobUrl = URL.createObjectURL(file);
    try {
      return await loadFromUrl(blobUrl, file.name);
    } finally {
      URL.revokeObjectURL(blobUrl);
    }
  }

  async function loadManifest() {
    try {
      const res = await fetch('./assets/splats/manifest.json');
      if (!res.ok) return null;
      const manifest = await res.json();
      if (!manifest?.enabled || !manifest?.url) return null;
      return await loadFromUrl(manifest.url, manifest.name || manifest.url, manifest.transform);
    } catch (err) {
      console.warn('3DGS manifest check skipped:', err);
      return null;
    }
  }

  function updateTransform(patch) {
    if (patch && typeof patch === 'object') {
      Object.assign(transform, patch);
    }
    applyTransform();
    emit();
  }

  function autoGroundSplat() {
    if (!activeSplat) return getStatus();
    const posAttr = activeSplat.splatGeometry?.getAttribute?.('position');
    if (!posAttr || posAttr.count === 0) return getStatus();

    let minY = Infinity;
    const flipSign = transform.flipY ? -1 : 1;
    const stride = Math.max(1, Math.floor(posAttr.count / 12000));
    for (let i = 0; i < posAttr.count; i += stride) {
      const ly = posAttr.getY(i) * flipSign * transform.scale;
      if (ly < minY) minY = ly;
    }
    if (Number.isFinite(minY)) {
      transform.offsetY = -minY;
      applyTransform();
      emit();
    }
    return getStatus();
  }

  function updateFromWeather(state) {
    if (!activeSplat || !state) return;
    const mat = activeSplat.material;
    if (!mat || !mat.color) return;
    const dayFactor = THREE.MathUtils.clamp(state.daylight ?? 0.5, 0.0, 1.0);
    tmpSplatTint.copy(SPLAT_DUSK_TINT).lerp(SPLAT_DAY_TINT, THREE.MathUtils.smoothstep(dayFactor, 0.05, 0.72));
    mat.color.copy(tmpSplatTint);
  }

  function exportManifestJson() {
    return JSON.stringify(
      {
        enabled: Boolean(activeMeta),
        name: activeMeta?.name || 'galopprennbahn-tower.spz',
        url: `./assets/splats/${activeMeta?.name || 'galopprennbahn-tower.spz'}`,
        transform: { ...transform },
      },
      null,
      2
    );
  }

  function getStatus() {
    return {
      loaded: Boolean(activeSplat),
      meta: activeMeta,
      transform: { ...transform },
    };
  }

  function onChange(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  return {
    anchor,
    loadManifest,
    loadFromUrl,
    loadFromFile,
    clearSplat,
    updateTransform,
    autoGroundSplat,
    updateFromWeather,
    exportManifestJson,
    getStatus,
    onChange,
  };
}
