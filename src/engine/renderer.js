import * as THREE from 'three/webgpu';
import {
  Fn,
  pass,
  mrt,
  output,
  normalView,
  screenUV,
  vec2,
  vec3,
  float,
  dot,
  mix,
  smoothstep,
  sin,
  fract,
  length,
  time,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';

export const QUALITY_TIERS = {
  balanced: {
    label: 'Balanced',
    pixelRatioCap: 1.25,
    shadowMapSize: 1024,
    csmCascades: 2,
    csmMaxFar: 115,
    useGTAO: false,
    useBloom: false,
    grassScale: 0.52,
    npcCullDist: 105,
    vehicleCullDist: 145,
    shadowNpcDist: 32,
    shadowVehicleDist: 0,
    scrubCastShadow: false,
  },
  high: {
    label: 'High',
    pixelRatioCap: 1.5,
    shadowMapSize: 1536,
    csmCascades: 2,
    csmMaxFar: 140,
    useGTAO: false,
    useBloom: true,
    grassScale: 0.88,
    npcCullDist: 155,
    vehicleCullDist: 210,
    shadowNpcDist: 55,
    shadowVehicleDist: 55,
    scrubCastShadow: false,
  },
  ultra: {
    label: 'Ultra',
    pixelRatioCap: 2.0,
    shadowMapSize: 2048,
    csmCascades: 3,
    csmMaxFar: 175,
    useGTAO: true,
    useBloom: true,
    grassScale: 1.25,
    npcCullDist: 230,
    vehicleCullDist: 300,
    shadowNpcDist: 95,
    shadowVehicleDist: 115,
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
      maxFar: tierConfig.csmMaxFar || 145,
      mode: 'practical',
      lightMargin: 85,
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

    if (pipelineFailed) {
      renderPipeline = null;
      bloomNode = null;
      return cfg;
    }

    // 35mm Kodak Portra / North-German Exhibition Film Color Grading Pass:
    //  - Lifts crushed shadows with North-Sea slate-teal depth (Grandstand colonnade & tree cores)
    //  - Warms sunlit midtones into cohesive honey-ochre documentary harmony
    //  - Applies gentle 35mm cinema lens vignette + ultra-fine analog silver-halide film grain
    const applyFilmGrade = Fn(([inputNode]) => {
      const rgb = inputNode.rgb.max(vec3(0.0));
      const luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722));

      // Natural earthy film vibrance (richer moss greens, terracotta Klinker & golden timber without neon clip)
      let col = mix(vec3(luma), rgb, float(1.13));

      // Split-tone: cool slate-teal shadow lift + warm golden sunlit midtone-highlights
      const shadW = smoothstep(0.30, 0.01, luma);
      const warmW = smoothstep(0.14, 0.90, luma);
      const shadowTint = mix(vec3(1.0), vec3(0.95, 0.99, 1.05), shadW.mul(0.42));
      const warmTint = mix(vec3(1.0), vec3(1.045, 1.012, 0.952), warmW.mul(0.46));
      col = col.mul(shadowTint).mul(warmTint).add(vec3(0.007, 0.011, 0.015).mul(shadW));

      // Soft optical 35mm cinema lens vignette framing the composition
      const centered = screenUV.sub(vec2(0.5, 0.5)).mul(vec2(1.26, 1.0));
      const vig = mix(float(1.0), float(0.84), smoothstep(0.40, 0.94, length(centered)));
      col = col.mul(vig);

      // Subtle living analog 35mm grain (luminance-weighted so bright skies stay clean)
      const grainSeed = screenUV.mul(vec2(1280.0, 720.0)).add(vec2(fract(time.mul(1.73)).mul(137.0), fract(time.mul(2.31)).mul(91.0)));
      const grain = fract(sin(dot(grainSeed, vec2(12.9898, 78.233))).mul(43758.5453)).sub(0.5);
      const grainWeight = float(1.0).sub(smoothstep(0.28, 1.25, luma)).mul(0.72).add(0.28);
      col = col.add(grain.mul(0.010).mul(grainWeight)).max(vec3(0.0));
      return col;
    });

    try {
      const pipeline = new THREE.RenderPipeline(renderer);
      const scenePass = pass(scene, camera);

      if (cfg.useGTAO && isWebGPU) {
        // Single-pass MRT depth + view-normal extraction (avoids rendering the entire scene twice!)
        scenePass.setMRT(mrt({ output, normal: normalView }));
        const sceneColorBase = scenePass.getTextureNode('output');
        const sceneNormal = scenePass.getTextureNode('normal');
        const sceneDepth = scenePass.getTextureNode('depth');
        const aoPass = ao(sceneDepth, sceneNormal, camera);
        aoPass.resolutionScale = 0.5;
        aoPass.radius.value = 0.65;
        aoPass.scale.value = 1.05;
        aoPass.distanceExponent.value = 1.4;
        const aoTex = aoPass.getTextureNode();
        const litWithAo = sceneColorBase.mul(aoTex.sample(screenUV).r.mix(1.0, 0.55));
        if (cfg.useBloom) {
          // Clamp ultra-high HDR sky spikes before bloom so sunlight never washes out the viewport
          bloomNode = bloom(litWithAo.min(vec3(3.0)), 0.0, 0.28, 2.4);
          pipeline.outputNode = applyFilmGrade(litWithAo.add(bloomNode));
        } else {
          bloomNode = null;
          pipeline.outputNode = applyFilmGrade(litWithAo);
        }
      } else {
        const sceneColor = scenePass.getTextureNode('output');
        if (cfg.useBloom) {
          // Clamped HDR dusk-only bloom: zero daytime whiteout, soft halo on night projections & lamps
          bloomNode = bloom(sceneColor.min(vec3(3.0)), 0.0, 0.28, 2.4);
          pipeline.outputNode = applyFilmGrade(sceneColor.add(bloomNode));
        } else {
          bloomNode = null;
          pipeline.outputNode = applyFilmGrade(sceneColor);
        }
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
