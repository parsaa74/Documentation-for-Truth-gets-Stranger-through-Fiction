import * as THREE from 'three/webgpu';
import {
  Fn,
  pass,
  mrt,
  output,
  normalView,
  roughness,
  metalness,
  clearcoat,
  screenUV,
  screenCoordinate,
  vec2,
  vec3,
  vec4,
  float,
  dot,
  pow,
  mix,
  smoothstep,
  fract,
  length,
  time,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { ssgi } from 'three/addons/tsl/display/SSGINode.js';
import { denoise } from 'three/addons/tsl/display/DenoiseNode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import {
  RAY_TRACING_MODES,
  createRayTracingUniforms,
  createRayTracingPass,
  buildRayTracingComposite,
} from './rayTracing.js';

export { RAY_TRACING_MODES };

export const QUALITY_TIERS = {
  balanced: {
    label: 'Balanced',
    pixelRatioCap: 1.25,
    shadowMapSize: 1024,
    csmCascades: 2,
    csmMaxFar: 115,
    useGTAO: false,
    useBloom: false,
    defaultRayTracing: 'off',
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
    shadowMapSize: 2048,
    csmCascades: 2,
    csmMaxFar: 145,
    useGTAO: true,
    useBloom: true,
    defaultRayTracing: 'low',
    grassScale: 0.92,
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
    defaultRayTracing: 'high',
    grassScale: 1.25,
    npcCullDist: 230,
    vehicleCullDist: 300,
    shadowNpcDist: 95,
    shadowVehicleDist: 115,
    scrubCastShadow: true,
  },
};

export function detectInitialRayTracingMode(tierKey) {
  if (typeof window !== 'undefined') {
    try {
      const params = new URLSearchParams(window.location.search);
      const paramRt = (params.get('rt') || params.get('raytracing') || '').toLowerCase();
      if (paramRt && RAY_TRACING_MODES[paramRt]) return paramRt;
    } catch {
      // ignore URL parsing errors
    }
  }
  const cfg = QUALITY_TIERS[tierKey] || QUALITY_TIERS.high;
  return cfg.defaultRayTracing || 'off';
}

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

  const hemiLight = new THREE.HemisphereLight(0xaec8d6, 0x3b4938, 0.56);
  scene.add(hemiLight);

  // Build TSL post-processing RenderPipeline (GTAO / SSGI + WebGPU Ray Tracing + dusk Bloom + 35mm film grade)
  let renderPipeline = null;
  let currentTier = resolvedInitialTier;
  let currentRtMode = isWebGPU ? detectInitialRayTracingMode(resolvedInitialTier) : 'off';
  let bloomNode = null;
  let activeRtNode = null;
  let activeSsgiNode = null;
  let activeAoNode = null;
  let pipelineFailed = false;
  let lastShadowAltDeg = Number.NaN;
  let lastShadowTier = null;
  let lastShadowCascadeCount = -1;
  const rtUniforms = createRayTracingUniforms();

  function updateRayTracingContext(ctx) {
    if (!ctx) return;
    if (ctx.sunDirWorld) rtUniforms.sunDirWorld.value.copy(ctx.sunDirWorld).normalize();
    if (ctx.sunColor) rtUniforms.sunColor.value.copy(ctx.sunColor);
    if (ctx.skyZenith) rtUniforms.skyZenith.value.copy(ctx.skyZenith);
    if (ctx.skyHorizon) rtUniforms.skyHorizon.value.copy(ctx.skyHorizon);
    if (ctx.groundBounce) rtUniforms.groundBounce.value.copy(ctx.groundBounce);
    if (Number.isFinite(ctx.directLightFactor)) rtUniforms.directLightFactor.value = ctx.directLightFactor;
    if (Number.isFinite(ctx.daylight)) rtUniforms.daylight.value = ctx.daylight;
    if (Number.isFinite(ctx.overcast)) rtUniforms.overcast.value = ctx.overcast;
    if (Number.isFinite(ctx.wetness)) rtUniforms.wetness.value = ctx.wetness;
  }

  // Persistent bloom handle so atmosphere.js keeps driving dusk bloom across runtime setTier() switches
  const persistentBloomStrength = {
    _v: 0.0,
    get value() {
      return this._v;
    },
    set value(v) {
      this._v = v;
      if (bloomNode && bloomNode.strength) {
        bloomNode.strength.value = v;
      }
    },
  };
  const bloomHandle = {
    strength: persistentBloomStrength,
    get activeNode() {
      return bloomNode;
    },
    get radius() {
      return bloomNode ? bloomNode.radius : null;
    },
    get threshold() {
      return bloomNode ? bloomNode.threshold : null;
    },
  };

  // Sine-free 2D->1D hash (Dave Hoskins) for artifact-free native-pixel silver-halide film grain
  const grainHash = Fn(([p]) => {
    const p3 = fract(vec3(p.x, p.y, p.x).mul(0.1031));
    const d = dot(p3, vec3(p3.y, p3.z, p3.x).add(vec3(33.33)));
    const q = p3.add(vec3(d));
    return fract(q.x.add(q.y).mul(q.z));
  });

  // 35mm Documentary Filmic Color Grading Pass:
  //  - True photographic dynamic range: deep grounded blacks in crevices (no milky grey shadow veil!)
  //  - Gentle linear S-curve contrast pivot around 18% middle grey so ACES Filmic preserves crisp highlights
  //  - Natural earthy North-German vibrance + subtle cool shadow / warm sunlit split-tone
  //  - Subtle 35mm cinema lens vignette + triangular-PDF native-pixel silver-halide grain
  const applyFilmGrade = Fn(([inputNode]) => {
    const rgb = inputNode.rgb.max(vec3(0.0));
    const luma = dot(rgb, vec3(0.2126, 0.7152, 0.0722)).max(0.0001);

    // Balanced filmic S-curve pivoted at 0.18 middle grey: preserves sky highlight detail & shadow timber readability!
    const targetLuma = pow(luma.div(0.18), float(1.07)).mul(0.18);
    const lumaGain = targetLuma.div(luma).clamp(0.86, 1.14);
    let col = rgb.mul(lumaGain);

    // Natural earthy documentary vibrance (rich North-German skies, lush turf & timber without neon clip)
    const colLuma = dot(col, vec3(0.2126, 0.7152, 0.0722));
    col = mix(vec3(colLuma), col, float(1.18));

    // Subtle split-tone without adding grey offset to blacks (pure multiplicative shadow/highlight harmony)
    const shadW = float(1.0).sub(smoothstep(0.015, 0.28, colLuma));
    const warmW = smoothstep(0.18, 0.95, colLuma);
    const shadowTint = mix(vec3(1.0), vec3(0.94, 0.985, 1.045), shadW.mul(0.36));
    const warmTint = mix(vec3(1.0), vec3(1.038, 1.010, 0.958), warmW.mul(0.38));
    col = col.mul(shadowTint).mul(warmTint);

    // Soft optical 35mm cinema lens vignette framing the composition
    const centered = screenUV.sub(vec2(0.5, 0.5)).mul(vec2(1.26, 1.0));
    const vig = mix(float(1.0), float(0.84), smoothstep(0.44, 0.96, length(centered)));
    col = col.mul(vig);

    // Triangular-PDF luminance-weighted 35mm grain (zero diagonal banding, clean skies & title)
    const t1 = fract(time.mul(1.73)).mul(137.31);
    const t2 = fract(time.mul(2.31)).mul(91.17);
    const n1 = grainHash(screenCoordinate.add(vec2(t1, t2)));
    const n2 = grainHash(screenCoordinate.add(vec2(t2.mul(1.37).add(19.19), t1.mul(0.73).add(47.11))));
    const tpdfGrain = n1.sub(n2);
    const grainWeight = float(1.0).sub(smoothstep(0.24, 1.20, colLuma)).mul(0.62).add(0.20);
    return col.add(tpdfGrain.mul(0.0055).mul(grainWeight)).max(vec3(0.0));
  });

  function createClampedBloom(inputNode) {
    // Clamp ultra-high HDR sky spikes before bloom so sunlight never washes out the viewport
    const clamped = vec4(inputNode.rgb.min(vec3(3.0)), float(1.0));
    const node = bloom(clamped, persistentBloomStrength.value, 0.28, 2.4);
    node.smoothWidth.value = 0.16;
    // Restrained multi-radius 35mm emulsion halation (dusk/night only; daytime strength stays 0.0)
    node.bloomTintColors[0].set(1.0, 1.0, 0.99);
    node.bloomTintColors[1].set(1.02, 0.98, 0.94);
    node.bloomTintColors[2].set(1.05, 0.92, 0.83);
    node.bloomTintColors[3].set(1.09, 0.84, 0.70);
    node.bloomTintColors[4].set(1.12, 0.74, 0.58);
    return node;
  }

  function applyCascadeShadowParams(baseBias, baseNormalBias, shadowRadius, shadowFar) {
    sunLight.shadow.bias = baseBias;
    sunLight.shadow.normalBias = baseNormalBias;
    if (shadowRadius !== undefined) {
      sunLight.shadow.radius = shadowRadius;
    }
    if (shadowFar !== undefined && sunLight.shadow.camera.far !== shadowFar) {
      sunLight.shadow.camera.far = shadowFar;
      sunLight.shadow.camera.updateProjectionMatrix();
    }

    if (!csmNode || !csmNode.lights) return;
    for (let i = 0; i < csmNode.lights.length; i++) {
      const lShadow = csmNode.lights[i].shadow;
      if (!lShadow) continue;
      // Scale bias & normalBias smoothly with cascade index to match coarser world-space texel widths
      lShadow.bias = baseBias * (1 + i * 0.45);
      lShadow.normalBias = Math.min(0.085, baseNormalBias * (1 + i * 0.85));
      if (shadowRadius !== undefined) {
        lShadow.radius = shadowRadius;
      }
      if (shadowFar !== undefined && lShadow.camera && lShadow.camera.far !== shadowFar) {
        lShadow.camera.far = shadowFar;
        lShadow.camera.updateProjectionMatrix();
      }
    }
  }

  function updateShadowBias(solarAltitudeDeg) {
    if (!Number.isFinite(solarAltitudeDeg)) return;
    const cascadeCount = csmNode && csmNode.lights ? csmNode.lights.length : 0;
    const clampedAlt = THREE.MathUtils.clamp(solarAltitudeDeg, -10, 90);
    if (
      lastShadowTier === currentTier &&
      lastShadowCascadeCount === cascadeCount &&
      Math.abs(clampedAlt - lastShadowAltDeg) < 0.25
    ) {
      return;
    }
    lastShadowTier = currentTier;
    lastShadowAltDeg = clampedAlt;
    lastShadowCascadeCount = cascadeCount;

    const cfg = QUALITY_TIERS[currentTier] || QUALITY_TIERS.high;
    const texelRatio = 1536 / cfg.shadowMapSize;
    // Lower sun angles amplify self-shadow striping on flat facades; high noon needs tighter contact grounding
    const grazing = 1 - THREE.MathUtils.smoothstep(clampedAlt, 4.0, 22.0);
    const baseBias = THREE.MathUtils.clamp(-(0.00023 + grazing * 0.00017) * texelRatio, -0.00045, -0.00018);
    const baseNormalBias = THREE.MathUtils.clamp(
      (0.018 + grazing * 0.013) * Math.sqrt(texelRatio),
      0.016,
      0.032
    );
    applyCascadeShadowParams(baseBias, baseNormalBias);
  }

  function resizeShadowTarget(shadowObj, targetSize) {
    const curW = shadowObj.mapSize.x;
    const curH = shadowObj.mapSize.y;
    const mapMatches =
      !shadowObj.map ||
      shadowObj.map.width === undefined ||
      (shadowObj.map.width === targetSize && shadowObj.map.height === targetSize);
    if (curW === targetSize && curH === targetSize && mapMatches) return;

    shadowObj.mapSize.set(targetSize, targetSize);
    if (shadowObj.map) {
      try {
        if (typeof shadowObj.map.setSize === 'function') {
          shadowObj.map.setSize(targetSize, targetSize, shadowObj.map.depth || 1);
        } else {
          shadowObj.map.dispose?.();
          shadowObj.map = null;
        }
      } catch {
        // ignore dispose/resize errors across WebGPU/WebGL2 backends
      }
    }
    if (shadowObj.mapPass) {
      try {
        shadowObj.mapPass.dispose?.();
      } catch {
        // ignore dispose errors
      }
      shadowObj.mapPass = null;
    }
    shadowObj.needsUpdate = true;
  }

  function configureSunShadows(cfg) {
    const targetSize = cfg.shadowMapSize;
    const maxFar = cfg.csmMaxFar || 140;
    const lightMargin = Math.round(maxFar * 0.58);
    const shadowFar = Math.max(320, Math.ceil(maxFar + lightMargin + 80));
    const shadowRadius = targetSize >= 2048 ? 1.35 : targetSize >= 1536 ? 1.15 : 1.0;

    resizeShadowTarget(sunLight.shadow, targetSize);

    if (csmNode) {
      csmNode.maxFar = maxFar;
      csmNode.lightMargin = lightMargin;
      if (csmNode.camera && typeof csmNode.updateFrustums === 'function') {
        csmNode.updateFrustums();
      }
      if (csmNode.lights) {
        for (let i = 0; i < csmNode.lights.length; i++) {
          const lShadow = csmNode.lights[i].shadow;
          if (lShadow) resizeShadowTarget(lShadow, targetSize);
        }
      }
    }

    const seedAlt = Number.isFinite(lastShadowAltDeg) ? lastShadowAltDeg : 22;
    lastShadowTier = null;
    updateShadowBias(seedAlt);
    applyCascadeShadowParams(sunLight.shadow.bias, sunLight.shadow.normalBias, shadowRadius, shadowFar);
  }

  function disposePipelineNodes() {
    if (activeRtNode) {
      try {
        activeRtNode.dispose?.();
      } catch {
        // ignore dispose errors
      }
      activeRtNode = null;
    }
    if (activeSsgiNode) {
      try {
        activeSsgiNode.dispose?.();
      } catch {
        // ignore dispose errors
      }
      activeSsgiNode = null;
    }
    if (activeAoNode) {
      try {
        activeAoNode.dispose?.();
      } catch {
        // ignore dispose errors
      }
      activeAoNode = null;
    }
    if (renderPipeline) {
      try {
        renderPipeline.dispose?.();
      } catch {
        // ignore pipeline dispose if unsupported
      }
      renderPipeline = null;
      bloomNode = null;
    }
  }

  function rebuildRenderPipeline() {
    const cfg = QUALITY_TIERS[currentTier] || QUALITY_TIERS.high;
    const rtPreset = isWebGPU ? RAY_TRACING_MODES[currentRtMode] || RAY_TRACING_MODES.off : RAY_TRACING_MODES.off;

    disposePipelineNodes();

    if (pipelineFailed) {
      return;
    }

    try {
      const pipeline = new THREE.RenderPipeline(renderer);
      const scenePass = pass(scene, camera);

      if (rtPreset.enabled && isWebGPU) {
        // Single-pass 3-target MRT: beauty color + view normals + packed PBR (roughness, metalness, clearcoat)
        scenePass.setMRT(
          mrt({
            output,
            normal: normalView,
            pbr: vec4(roughness, metalness, clearcoat, float(1.0)),
          })
        );
        const sceneColorBase = scenePass.getTextureNode('output');
        const sceneNormal = scenePass.getTextureNode('normal');
        const scenePbr = scenePass.getTextureNode('pbr');
        const sceneDepth = scenePass.getTextureNode('depth');

        const rtNode = createRayTracingPass(
          sceneColorBase,
          sceneDepth,
          sceneNormal,
          scenePbr,
          camera,
          rtUniforms,
          rtPreset
        );
        activeRtNode = rtNode;

        let aoSource = null;
        let giSource = null;

        if (rtPreset.useSSGI) {
          // Real-time 1-bounce Screen-Space Global Illumination + Hemisphere AO (replaces standalone GTAO!)
          const ssgiPass = ssgi(sceneColorBase, sceneDepth, sceneNormal, camera);
          ssgiPass.useTemporalFiltering = false;
          ssgiPass.resolutionScale = 0.5;
          ssgiPass.sliceCount.value = 2;
          ssgiPass.stepCount.value = 7;
          ssgiPass.radius.value = 7.5;
          ssgiPass.aoIntensity.value = 1.18;
          ssgiPass.giIntensity.value = 3.2;
          ssgiPass.thickness.value = 1.1;
          ssgiPass.useScreenSpaceSampling.value = true;
          activeSsgiNode = ssgiPass;
          aoSource = ssgiPass.getAONode();
          giSource = ssgiPass.getGINode();
        } else if (cfg.useGTAO) {
          const aoPass = ao(sceneDepth, sceneNormal, camera);
          aoPass.resolutionScale = 0.5;
          aoPass.radius.value = 0.92;
          aoPass.distanceExponent.value = 1.45;
          aoPass.thickness.value = 1.0;
          aoPass.scale.value = 1.18;
          activeAoNode = aoPass;
          const denoisePass = denoise(aoPass.getTextureNode(), sceneDepth, sceneNormal, camera);
          denoisePass.radius.value = 5;
          denoisePass.lumaPhi.value = 5;
          denoisePass.depthPhi.value = 5;
          denoisePass.normalPhi.value = 5;
          aoSource = denoisePass;
        }

        const litWithRt = buildRayTracingComposite({
          sceneColor: sceneColorBase,
          sceneDepth,
          sceneNormal,
          scenePbr,
          rtNode,
          aoNode: aoSource,
          giNode: giSource,
          camera,
          preset: rtPreset,
        });

        if (cfg.useBloom) {
          bloomNode = createClampedBloom(litWithRt);
          pipeline.outputNode = applyFilmGrade(litWithRt.add(bloomNode));
        } else {
          bloomNode = null;
          pipeline.outputNode = applyFilmGrade(litWithRt);
        }
      } else if (cfg.useGTAO && isWebGPU) {
        // Single-pass MRT depth + view-normal extraction (avoids rendering the entire scene twice!)
        scenePass.setMRT(mrt({ output, normal: normalView }));
        const sceneColorBase = scenePass.getTextureNode('output');
        const sceneNormal = scenePass.getTextureNode('normal');
        const sceneDepth = scenePass.getTextureNode('depth');
        const aoPass = ao(sceneDepth, sceneNormal, camera);
        aoPass.resolutionScale = 0.5;
        aoPass.radius.value = 0.92;
        aoPass.distanceExponent.value = 1.45;
        aoPass.thickness.value = 1.0;
        aoPass.scale.value = 1.18;
        activeAoNode = aoPass;
        // Edge-preserving bilateral Poisson-Gaussian denoise eliminates stochastic AO speckling on skin & smooth walls
        const denoisePass = denoise(aoPass.getTextureNode(), sceneDepth, sceneNormal, camera);
        denoisePass.radius.value = 5;
        denoisePass.lumaPhi.value = 5;
        denoisePass.depthPhi.value = 5;
        denoisePass.normalPhi.value = 5;
        const aoFactor = denoisePass.r;
        const baseLuma = dot(sceneColorBase.rgb, vec3(0.2126, 0.7152, 0.0722));
        // Strong architectural contact/crevice occlusion grounding walls, arches, vehicles & curbs
        const aoStrength = mix(float(0.68), float(0.26), smoothstep(0.38, 1.80, baseLuma));
        const aoMix = float(1.0).sub(float(1.0).sub(aoFactor).mul(aoStrength));
        const litWithAo = vec4(sceneColorBase.rgb.mul(aoMix), sceneColorBase.a);
        if (cfg.useBloom) {
          bloomNode = createClampedBloom(litWithAo);
          pipeline.outputNode = applyFilmGrade(litWithAo.add(bloomNode));
        } else {
          bloomNode = null;
          pipeline.outputNode = applyFilmGrade(litWithAo);
        }
      } else {
        const sceneColor = scenePass.getTextureNode('output');
        if (cfg.useBloom) {
          bloomNode = createClampedBloom(sceneColor);
          pipeline.outputNode = applyFilmGrade(sceneColor.add(bloomNode));
        } else {
          bloomNode = null;
          pipeline.outputNode = applyFilmGrade(sceneColor);
        }
      }
      renderPipeline = pipeline;
    } catch (err) {
      console.warn('RenderPipeline unavailable; using direct WebGPURenderer.', err);
      disposePipelineNodes();
      pipelineFailed = true;
    }
  }

  function setRayTracingMode(modeKey) {
    const resolved = isWebGPU && RAY_TRACING_MODES[modeKey] ? modeKey : 'off';
    if (resolved === currentRtMode && renderPipeline) return currentRtMode;
    currentRtMode = resolved;
    rebuildRenderPipeline();
    return currentRtMode;
  }

  function setTier(tierKey, opts = {}) {
    const resolvedKey = QUALITY_TIERS[tierKey] ? tierKey : 'high';
    const cfg = QUALITY_TIERS[resolvedKey];
    currentTier = resolvedKey;
    if (!opts.preserveRayTracing && isWebGPU) {
      currentRtMode = cfg.defaultRayTracing || 'off';
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, cfg.pixelRatioCap));
    renderer.setSize(
      canvas.clientWidth || window.innerWidth,
      canvas.clientHeight || window.innerHeight,
      false
    );

    configureSunShadows(cfg);
    rebuildRenderPipeline();

    return cfg;
  }

  // Respect explicit ?rt= URL override during initial boot while still applying full tier setup
  setTier(resolvedInitialTier, { preserveRayTracing: true });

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
    if (sunLight.visible && sunLight.intensity > 0.01) {
      const dx = sunLight.position.x - sunLight.target.position.x;
      const dy = sunLight.position.y - sunLight.target.position.y;
      const dz = sunLight.position.z - sunLight.target.position.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 1e-3) {
        updateShadowBias(Math.asin(THREE.MathUtils.clamp(dy / dist, -1, 1)) * (180 / Math.PI));
      }
    }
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
      return bloomHandle;
    },
    get tier() {
      return currentTier;
    },
    get tierConfig() {
      return QUALITY_TIERS[currentTier] || QUALITY_TIERS.high;
    },
    get rayTracingMode() {
      return currentRtMode;
    },
    get rayTracingConfig() {
      return RAY_TRACING_MODES[currentRtMode] || RAY_TRACING_MODES.off;
    },
    setTier,
    applyQualityTier: setTier,
    setRayTracingMode,
    updateRayTracingContext,
    updateShadowBias,
    resize,
    render,
  };
}
