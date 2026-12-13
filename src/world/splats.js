import * as THREE from 'three/webgpu';
import { GaussianSplat } from 'three/addons/objects/GaussianSplat.js';
import { SPZLoader } from 'three/addons/loaders/SPZLoader.js';
import { GaussianSplatPLYLoader } from 'three/addons/loaders/GaussianSplatPLYLoader.js';
import { SPLATLoader } from 'three/addons/loaders/SPLATLoader.js';
import { KSPLATLoader } from 'three/addons/loaders/KSPLATLoader.js';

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
  const listeners = new Set();

  function emit() {
    const info = getStatus();
    listeners.forEach((fn) => fn(info));
  }

  function applyTransform() {
    if (!activeSplat) {
      architectureSystem.setShellVisible(true);
      return;
    }
    activeSplat.position.set(transform.offsetX, transform.offsetY, transform.offsetZ);
    activeSplat.rotation.set(transform.flipY ? Math.PI : 0, THREE.MathUtils.degToRad(transform.yawDeg), 0);
    activeSplat.scale.setScalar(transform.scale);
    architectureSystem.setShellVisible(!transform.hideProceduralShell);
  }

  function clearSplat() {
    if (activeSplat) {
      anchor.remove(activeSplat);
      activeSplat.dispose?.();
      activeSplat.splatGeometry?.dispose?.();
      activeSplat = null;
      activeMeta = null;
    }
    architectureSystem.setShellVisible(true);
    emit();
  }

  async function loadFromUrl(url, displayName = null, presetTransform = null) {
    const name = displayName || url.split('/').pop() || 'scene.spz';
    const loader = loaderForFilename(name);
    const geometry = await loader.loadAsync(url);

    clearSplat();
    const splat = new GaussianSplat(geometry, { autoSort: true });
    splat.name = `3DGS: ${name}`;
    splat.renderOrder = 0;

    if (presetTransform) {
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
      setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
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
    Object.assign(transform, patch);
    applyTransform();
    emit();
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
    exportManifestJson,
    getStatus,
    onChange,
  };
}
