import * as THREE from 'three/webgpu';
import { pass, mrt, output, normalView, builtinAOContext, screenUV } from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';

export const QUALITY_TIERS = {
  balanced: {
    label: 'Balanced',
    pixelRatioCap: 1.35,
    shadowMapSize: 1536,
    csmCascades: 2,
    useGTAO: false,
    useBloom: true,
    grassScale: 0.55,
    npcCullDist: 105,
    vehicleCullDist: 145,
    shadowNpcDist: 35,
    shadowVehicleDist: 55,
    scrubCastShadow: false,
  },
  high: {
    label: 'High',
    pixelRatioCap: 1.75,
    shadowMapSize: 2048,
    csmCascades: 3,
    useGTAO: true,
    useBloom: true,
    grassScale: 1.0,
    npcCullDist: 165,
    vehicleCullDist: 230,
    shadowNpcDist: 65,
    shadowVehicleDist: 95,
    scrubCastShadow: true,
  },
  ultra: {
    label: 'Ultra',
    pixelRatioCap: 2.0,
    shadowMapSize: 2048,
    csmCascades: 3,
    useGTAO: true,
    useBloom: true,
    grassScale: 1.4,
    npcCullDist: 240,
    vehicleCullDist: 320,
    shadowNpcDist: 105,
    shadowVehicleDist: 145,
    scrubCastShadow: true,
  },
};

export function detectDefaultQualityTier() {
  if (typeof window !== 'undefined') {
    try {
      const params = new URLSearchParams(window.location.search);
      const paramTier = (params.get('quality') || params.get('tier') || '').toLowerCase();
      if (paramTier && QUALITY_TIERS[paramTier]) return paramTier;
    } catch {
      // ignore URL parsing errors in restricted environments
    }
    try {
      if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) {
        return 'balanced';
      }
    } catch {
      // ignore matchMedia errors
    }
  }
  if (typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0) {
    return 'balanced';
  }
  return 'high';
}

export async function createWorldRenderer(canvas, scene, camera, initialTier) {
  const resolvedInitialTier =
    initialTier && QUALITY_TIERS[initialTier] ? initialTier : detectDefaultQualityTier();
  const tierConfig = QUALITY_TIERS[resolvedInitialTier] || QUALITY_TIERS.high;

  const renderer = new THREE.WebGPURenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
  });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.04;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, tierConfig.pixelRatioCap));
  renderer.setSize(canvas.clientWidth || window.innerWidth, canvas.clientHeight || window.innerHeight, false);

  await renderer.init();

  const isWebGPU = !(renderer.backend && renderer.backend.isWebGLBackend === true);
  const backendLabel = isWebGPU ? 'WebGPU' : 'WebGL2 (fallback)';

  // Primary directional sun light with Cascaded Shadow Maps (CSMShadowNode)
  const sunLight = new THREE.DirectionalLight(0xfff1d6, 2.8);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(tierConfig.shadowMapSize, tierConfig.shadowMapSize);
  sunLight.shadow.bias = -0.00032;
  sunLight.shadow.normalBias = 0.024;
  sunLight.shadow.camera.near = 1;
  sunLight.shadow.camera.far = 320;
  sunLight.shadow.camera.left = -95;
  sunLight.shadow.camera.right = 95;
  sunLight.shadow.camera.top = 95;
  sunLight.shadow.camera.bottom = -95;

  let csmNode = null;
  try {
    csmNode = new CSMShadowNode(sunLight, {
      cascades: tierConfig.csmCascades,
      maxFar: 185,
      mode: 'practical',
      lightMargin: 100,
    });
    csmNode.fade = true;
    sunLight.shadow.shadowNode = csmNode;
  } catch (err) {
    console.warn('CSMShadowNode unavailable; falling back to standard directional shadow.', err);
    csmNode = null;
  }

  scene.add(sunLight);
  scene.add(sunLight.target);

  // Subtle moonlight / cool dusk fill so architectural silhouettes read at twilight
  const moonFill = new THREE.DirectionalLight(0x6b88aa, 0.32);
  moonFill.position.set(-180, 140, 220);
  scene.add(moonFill);

  const hemiLight = new THREE.HemisphereLight(0xaec8d6, 0x3b4938, 0.9);
  scene.add(hemiLight);

  // Build TSL post-processing RenderPipeline (GTAO + restrained physical Bloom)
  let renderPipeline = null;
  let currentTier = resolvedInitialTier;
  let bloomNode = null;
  let pipelineFailed = false;

  function updateSunShadowMapSize(targetSize) {
    const curW = sunLight.shadow.mapSize.x;
    const curH = sunLight.shadow.mapSize.y;
    if (curW === targetSize && curH === targetSize) return;
    sunLight.shadow.mapSize.set(targetSize, targetSize);
    if (sunLight.shadow.map) {
      try {
        sunLight.shadow.map.dispose?.();
      } catch {
        // ignore dispose errors across WebGPU/WebGL2 backends
      }
      sunLight.shadow.map = null;
    }
    if (sunLight.shadow.mapPass) {
      try {
        sunLight.shadow.mapPass.dispose?.();
      } catch {
        // ignore dispose errors
      }
      sunLight.shadow.mapPass = null;
    }
    sunLight.shadow.needsUpdate = true;
  }

  function setTier(tierKey) {
    const resolvedKey = QUALITY_TIERS[tierKey] ? tierKey : 'high';
    const cfg = QUALITY_TIERS[resolvedKey];
    currentTier = resolvedKey;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.pixelRatioCap));
    renderer.setSize(
      canvas.clientWidth || window.innerWidth,
      canvas.clientHeight || window.innerHeight,
      false
    );

    updateSunShadowMapSize(cfg.shadowMapSize);

    if (renderPipeline) {
      try {
        renderPipeline.dispose?.();
      } catch {
        // ignore pipeline dispose if unsupported
      }
      renderPipeline = null;
      bloomNode = null;
    }

    if (pipelineFailed || (!cfg.useGTAO && !cfg.useBloom)) {
      renderPipeline = null;
      bloomNode = null;
      return cfg;
    }

    try {
      const pipeline = new THREE.RenderPipeline(renderer);
      const scenePass = pass(scene, camera);

      if (cfg.useGTAO && isWebGPU) {
        const prePass = pass(scene, camera);
        prePass.setMRT(mrt({ output: normalView }));
        const preNormal = prePass.getTextureNode();
        const preDepth = prePass.getTextureNode('depth');
        const aoPass = ao(preDepth, preNormal, camera);
        aoPass.resolutionScale = resolvedKey === 'ultra' ? 0.75 : 0.5;
        aoPass.radius.value = 0.65;
        aoPass.scale.value = 1.1;
        aoPass.distanceExponent.value = 1.4;
        const aoTex = aoPass.getTextureNode();
        scenePass.contextNode = builtinAOContext(aoTex.sample(screenUV).r);
      }

      const sceneColor = scenePass.getTextureNode('output');
      if (cfg.useBloom) {
        // High HDR threshold (2.2) so daytime sky never blooms white, while glowing dusk projections halo softly
        bloomNode = bloom(sceneColor, 0.14, 0.35, 2.2);
        pipeline.outputNode = sceneColor.add(bloomNode);
      } else {
        bloomNode = null;
        pipeline.outputNode = sceneColor;
      }
      renderPipeline = pipeline;
    } catch (err) {
      console.warn('RenderPipeline unavailable; using direct WebGPURenderer.', err);
      renderPipeline = null;
      bloomNode = null;
      pipelineFailed = true;
    }

    return cfg;
  }

  setTier(resolvedInitialTier);

  function resize() {
    const w = canvas.clientWidth || window.innerWidth;
    const h = canvas.clientHeight || window.innerHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    const cfg = QUALITY_TIERS[currentTier] || QUALITY_TIERS.high;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.pixelRatioCap));
    renderer.setSize(w, h, false);
  }

  function render() {
    if (renderPipeline && !pipelineFailed) {
      try {
        renderPipeline.render();
        return;
      } catch (err) {
        console.warn('RenderPipeline render error; falling back to direct render.', err);
        pipelineFailed = true;
        renderPipeline = null;
      }
    }
    renderer.render(scene, camera);
  }

  return {
    renderer,
    isWebGPU,
    backendLabel,
    sunLight,
    moonFill,
    hemiLight,
    csmNode,
    get bloomNode() {
      return bloomNode;
    },
    get tier() {
      return currentTier;
    },
    get tierConfig() {
      return QUALITY_TIERS[currentTier] || QUALITY_TIERS.high;
    },
    setTier,
    applyQualityTier: setTier,
    resize,
    render,
  };
}
