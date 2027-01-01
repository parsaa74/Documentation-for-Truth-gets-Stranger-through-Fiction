import * as THREE from 'three/webgpu';
import {
  Node,
  NodeMaterial,
  NodeUpdateType,
  QuadMesh,
  RenderTarget,
  RendererUtils,
  HalfFloatType,
  UnsignedByteType,
  RGBAFormat,
  RedFormat,
  LinearFilter,
  Vector2,
  Vector3,
  Color,
} from 'three/webgpu';
import {
  Break,
  Fn,
  If,
  Loop,
  abs,
  bool,
  clamp,
  context,
  convertToTexture,
  dot,
  float,
  getScreenPosition,
  getViewPosition,
  int,
  interleavedGradientNoise,
  isBackgroundDepth,
  length,
  luminance,
  max,
  min,
  mix,
  nodeObject,
  normalize,
  outputStruct,
  passTexture,
  perspectiveDepthToViewZ,
  pow,
  property,
  reference,
  reflect,
  screenCoordinate,
  smoothstep,
  sub,
  textureSize,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';

const _quadMesh = /*@__PURE__*/ new QuadMesh();
const _size = /*@__PURE__*/ new Vector2();
let _rendererState;

export const RAY_TRACING_MODES = {
  off: {
    key: 'off',
    enabled: false,
    resolutionScale: 0.5,
    reflSteps: 0,
    binarySteps: 0,
    maxDistance: 0,
    contactSteps: 0,
    contactDistance: 0,
    useSSGI: false,
    reflIntensity: 0.0,
    contactIntensity: 0.0,
    giIntensity: 0.0,
  },
  low: {
    key: 'low',
    enabled: true,
    resolutionScale: 0.5,
    reflSteps: 18,
    binarySteps: 4,
    maxDistance: 75.0,
    contactSteps: 8,
    contactDistance: 0.95,
    useSSGI: false,
    reflIntensity: 0.95,
    contactIntensity: 0.48,
    giIntensity: 0.0,
  },
  high: {
    key: 'high',
    enabled: true,
    resolutionScale: 0.56,
    reflSteps: 26,
    binarySteps: 5,
    maxDistance: 125.0,
    contactSteps: 12,
    contactDistance: 1.25,
    useSSGI: true,
    reflIntensity: 1.0,
    contactIntensity: 0.52,
    giIntensity: 0.38,
  },
};

export function createRayTracingUniforms() {
  return {
    sunDirWorld: uniform(new Vector3(0.45, 0.55, -0.70).normalize()),
    sunColor: uniform(new Color(0xfff1d6)),
    skyZenith: uniform(new Color(0x3a6494)),
    skyHorizon: uniform(new Color(0xa6bec9)),
    groundBounce: uniform(new Color(0x3c4a35)),
    directLightFactor: uniform(0.85),
    daylight: uniform(0.85),
    overcast: uniform(0.18),
    wetness: uniform(0.15),
  };
}

/**
 * Real-Time WebGPU TSL Ray-Tracing Pass for Galopprennbahn Bremen.
 *
 * Single half-res GPU pass producing two render targets via MRT `outputStruct`:
 *   0. `rtReflection` (HalfFloat RGBA): Two-stage exponentially accelerated screen-space
 *      ray-traced reflections with 4-5 step binary bisection refinement, backface rejection,
 *      and seamless world-space analytical Bremen sky/sun/horizon fallback on off-screen misses.
 *   1. `rtContactShadow` (UnsignedByte R): Screen-space ray-traced sun/moon contact shadows
 *      eliminating Cascaded Shadow Map normal-bias detachment under hooves, boots, tires & rails.
 */
class BremenRayTracingNode extends Node {
  static get type() {
    return 'BremenRayTracingNode';
  }

  constructor(colorNode, depthNode, normalNode, pbrNode, camera, rtUniforms, preset) {
    super('vec4');

    this.colorNode = convertToTexture(colorNode);
    this.depthNode = depthNode;
    this.normalNode = normalNode;
    this.pbrNode = pbrNode;
    this.camera = camera;
    this.rtUniforms = rtUniforms;
    this.preset = preset || RAY_TRACING_MODES.low;

    this.resolutionScale = this.preset.resolutionScale;
    this.updateBeforeType = NodeUpdateType.FRAME;

    this._resolution = uniform(new Vector2(640, 360));
    this._cameraNear = reference('near', 'float', camera);
    this._cameraFar = reference('far', 'float', camera);
    this._cameraProjectionMatrix = uniform(camera.projectionMatrix);
    this._cameraProjectionMatrixInverse = uniform(camera.projectionMatrixInverse);
    this._cameraWorldMatrix = uniform(camera.matrixWorld);
    this._cameraViewMatrix = uniform(camera.matrixWorldInverse);
    this._framePhase = uniform(0.0);

    this._rtTarget = new RenderTarget(1, 1, { depthBuffer: false, count: 2 });

    const reflTex = this._rtTarget.textures[0];
    reflTex.name = 'BremenRT.Reflections';
    reflTex.type = HalfFloatType;
    reflTex.format = RGBAFormat;
    reflTex.minFilter = LinearFilter;
    reflTex.magFilter = LinearFilter;

    const shadowTex = this._rtTarget.textures[1];
    shadowTex.name = 'BremenRT.ContactShadow';
    shadowTex.type = UnsignedByteType;
    shadowTex.format = RedFormat;
    shadowTex.minFilter = LinearFilter;
    shadowTex.magFilter = LinearFilter;

    this._material = new NodeMaterial();
    this._material.name = 'BremenRayTracingPass';

    this._reflectionNode = passTexture(this, reflTex);
    this._contactShadowNode = passTexture(this, shadowTex);
  }

  getReflectionNode() {
    return this._reflectionNode;
  }

  getContactShadowNode() {
    return this._contactShadowNode;
  }

  setSize(width, height) {
    const w = Math.max(1, Math.round(width * this.resolutionScale));
    const h = Math.max(1, Math.round(height * this.resolutionScale));
    this._resolution.value.set(w, h);
    if (this._rtTarget.width !== w || this._rtTarget.height !== h) {
      this._rtTarget.setSize(w, h);
    }
  }

  updateBefore(frame) {
    const { renderer } = frame;
    _rendererState = RendererUtils.resetRendererState(renderer, _rendererState);

    const size = renderer.getDrawingBufferSize(_size);
    this.setSize(size.width, size.height);

    // Keep view/world matrices synced every frame for analytical sky & sun-ray transform
    this._cameraWorldMatrix.value.copy(this.camera.matrixWorld);
    this._cameraViewMatrix.value.copy(this.camera.matrixWorldInverse);
    this._framePhase.value = (frame.frameId % 16) * 0.0625;

    _quadMesh.material = this._material;
    _quadMesh.name = 'BremenRayTracing';

    renderer.setClearColor(0x000000, 0);
    renderer.setRenderTarget(this._rtTarget);
    _quadMesh.render(renderer);

    RendererUtils.restoreRendererState(renderer, _rendererState);
  }

  setup(builder) {
    const uvNode = uv();
    const reflSteps = this.preset.reflSteps;
    const binarySteps = this.preset.binarySteps;
    const maxDist = float(this.preset.maxDistance);
    const contactSteps = this.preset.contactSteps;
    const contactDist = float(this.preset.contactDistance);
    const rtU = this.rtUniforms;

    const sampleDepth = (coord) => this.depthNode.sample(coord).r;
    const sampleNormal = (coord) => this.normalNode.sample(coord).rgb;
    const samplePbr = (coord) => this.pbrNode.sample(coord);
    const sampleColor = (coord) => this.colorNode.sample(coord).rgb;
    const getViewZ = (d) => perspectiveDepthToViewZ(d, this._cameraNear, this._cameraFar);

    // Analytical world-space Bremen sky + sun disc + lowland horizon reflection for off-screen rays
    const evalWorldSkyFallback = (worldReflDir, roughVal) => {
      const dir = normalize(worldReflDir);
      const up = clamp(dir.y, float(0.0), float(1.0));
      const skyGrad = mix(rtU.skyHorizon, rtU.skyZenith, pow(up, float(0.62))).mul(0.56);
      const belowMask = smoothstep(float(0.02), float(-0.18), dir.y);
      const envBase = mix(skyGrad, rtU.groundBounce.mul(0.82), belowMask);

      // Sun specular highlight softened by surface roughness and overcast cloud cover
      const sunDot = max(dot(dir, normalize(rtU.sunDirWorld)), float(0.0));
      const lobeExp = mix(float(110.0), float(12.0), clamp(roughVal, float(0.0), float(1.0)));
      const sunSpec = pow(sunDot, lobeExp)
        .mul(rtU.directLightFactor)
        .mul(float(1.0).sub(rtU.overcast.mul(0.82)))
        .mul(mix(float(1.25), float(0.24), clamp(roughVal, float(0.0), float(1.0))));
      return envBase.add(rtU.sunColor.mul(sunSpec)).max(vec3(0.0));
    };

    const reflField = property('vec4');
    const shadowField = property('float');
    const outStruct = outputStruct(reflField, shadowField);

    const traceMain = Fn(() => {
      const depthSize = vec2(textureSize(this.depthNode)).toConst();
      const uvPos = uvNode.mul(depthSize).floor().add(0.5).div(depthSize).toVar();
      const depth = sampleDepth(uvPos).toVar();

      const outRefl = vec4(0.0, 0.0, 0.0, 0.0).toVar();
      const outShadow = float(1.0).toVar();

      If(isBackgroundDepth(depth).not(), () => {
        const rawNormal = sampleNormal(uvPos).toVar();
        const normalLenSq = dot(rawNormal, rawNormal);

        If(normalLenSq.greaterThan(0.01), () => {
          const viewPos = getViewPosition(uvPos, depth, this._cameraProjectionMatrixInverse).toVar();
          const viewNormal = normalize(rawNormal).toVar();
          const viewDist = length(viewPos).toVar();
          const pbr = samplePbr(uvPos).toVar();
          const roughVal = pbr.x.toVar();
          const metalVal = pbr.y.toVar();
          const clearcoatVal = pbr.z.toVar();

          // Interleaved gradient noise (static spatial dither to avoid temporal swimming without TAA)
          const ign = interleavedGradientNoise(screenCoordinate).toVar();

          // -----------------------------------------------------------------
          // 1. RAY-TRACED SCREEN-SPACE CONTACT SHADOWS (Sun / Moon vector)
          //    Grounds hooves, boots, bicycle tires, curbs, rails & foliage
          // -----------------------------------------------------------------
          const directGate = rtU.directLightFactor;
          const distFadeShadow = float(1.0).sub(smoothstep(float(26.0), float(62.0), viewDist));

          If(directGate.greaterThan(0.04).and(distFadeShadow.greaterThan(0.01)), () => {
            const sunDirView = normalize(
              this._cameraViewMatrix.mul(vec4(rtU.sunDirWorld, float(0.0))).xyz
            ).toVar();
            const nDotL = dot(viewNormal, sunDirView);

            If(nDotL.greaterThan(0.05), () => {
              // Scale march length gently with view distance so near-field detail stays millimeter-accurate
              const rayLen = contactDist.mul(clamp(viewDist.mul(0.085), float(0.32), float(1.35))).toVar();
              const rayOrigin = viewPos.add(viewNormal.mul(clamp(viewDist.mul(0.0022), float(0.006), float(0.045)))).toVar();
              const occlusion = float(0.0).toVar();

              Loop({ start: int(0), end: int(contactSteps), type: 'int', condition: '<' }, ({ i }) => {
                const frac = float(i).add(ign.mul(0.85).add(0.15)).div(float(contactSteps));
                // Quadratic concentration near contact point resolves crisp tire/shoe/hoof grounding
                const t = frac.mul(frac).mul(rayLen);
                const sampleP = rayOrigin.add(sunDirView.mul(t));

                If(sampleP.z.greaterThan(this._cameraNear.negate()), () => {
                  Break();
                });

                const sampleUv = getScreenPosition(sampleP, this._cameraProjectionMatrix);
                const inBounds = sampleUv.x
                  .greaterThan(0.002)
                  .and(sampleUv.x.lessThan(0.998))
                  .and(sampleUv.y.greaterThan(0.002))
                  .and(sampleUv.y.lessThan(0.998));

                If(inBounds.not(), () => {
                  Break();
                });

                const hitDepth = sampleDepth(sampleUv);
                If(isBackgroundDepth(hitDepth).not(), () => {
                  const hitViewZ = getViewZ(hitDepth);
                  // View space is -Z forward: occluder is in front of ray when hitViewZ > sampleP.z
                  const deltaZ = hitViewZ.sub(sampleP.z);
                  const maxThick = float(0.075).add(viewDist.mul(0.008)).add(t.mul(0.18));
                  const minBias = float(0.014).add(viewDist.mul(0.0012));

                  If(deltaZ.greaterThan(minBias).and(deltaZ.lessThan(maxThick)), () => {
                    // Fade occlusion softly near the ray end & thick boundary to avoid harsh bands
                    const fadeEnd = float(1.0).sub(smoothstep(float(0.65), float(1.0), frac));
                    const thickFade = float(1.0).sub(smoothstep(maxThick.mul(0.55), maxThick, deltaZ));
                    const hitW = fadeEnd.mul(thickFade);
                    occlusion.assign(max(occlusion, hitW));
                  });
                });
              });

              // Smooth grazing fade so back-facing slopes don't double-darken
              const grazingFade = smoothstep(float(0.05), float(0.24), nDotL);
              const shadowDrop = occlusion.mul(distFadeShadow).mul(directGate).mul(grazingFade);
              outShadow.assign(clamp(float(1.0).sub(shadowDrop), float(0.0), float(1.0)));
            });
          });

          // -----------------------------------------------------------------
          // 2. REAL-TIME ADAPTIVE RAY-TRACED REFLECTIONS (SSR + Binary Refine)
          //    Skips unlit sky (roughness < 0.005) & dry matte terrain/turf!
          // -----------------------------------------------------------------
          const isPbrSurface = roughVal.greaterThan(0.005);
          // Clearcoat surfaces (water ponds, streams, car lacquer) use clearcoat smoothness even when base roughness is higher
          const effRough = mix(roughVal, min(roughVal, float(0.09)), clearcoatVal.mul(0.88)).toVar();
          const smoothness = float(1.0).sub(clamp(effRough, float(0.0), float(1.0))).toVar();
          const reflEligible = isPbrSurface
            .and(effRough.lessThan(0.56).or(metalVal.greaterThan(0.32)).or(clearcoatVal.greaterThan(0.22)))
            .and(viewDist.lessThan(190.0));

          If(reflEligible, () => {
            const viewIncident = normalize(viewPos).toVar();
            const viewReflDir = reflect(viewIncident, viewNormal).normalize().toVar();

            // Skip rays pointing sharply back into the camera where screen-space data cannot exist
            const reflFacingCam = viewReflDir.z;
            const worldReflDir = normalize(
              this._cameraWorldMatrix.mul(vec4(viewReflDir, float(0.0))).xyz
            ).toVar();
            const skyFallback = evalWorldSkyFallback(worldReflDir, effRough).toVar();

            const hitColor = vec3(0.0).toVar();
            const hitConfidence = float(0.0).toVar();

            If(reflFacingCam.lessThan(0.72), () => {
              // Start slightly offset along normal to prevent self-intersection acne on flat puddles/ponds
              const startBias = clamp(viewDist.mul(0.0035), float(0.015), float(0.14));
              const rayOrigin = viewPos.add(viewNormal.mul(startBias)).toVar();

              // Clamp ray endpoint against near plane before projecting to screen space
              const rayEnd = rayOrigin.add(viewReflDir.mul(maxDist)).toVar();
              const nearZ = this._cameraNear.negate().sub(0.05);
              If(rayEnd.z.greaterThan(nearZ), () => {
                const safeDenom = abs(viewReflDir.z).max(0.0001).mul(viewReflDir.z.greaterThanEqual(0.0).select(float(1.0), float(-1.0)));
                const tNear = clamp(nearZ.sub(rayOrigin.z).div(safeDenom), float(0.05), maxDist);
                rayEnd.assign(rayOrigin.add(viewReflDir.mul(tNear)));
              });

              const uvStart = getScreenPosition(rayOrigin, this._cameraProjectionMatrix).toVar();
              const uvEnd = getScreenPosition(rayEnd, this._cameraProjectionMatrix).toVar();

              // Clip screen-space ray to [0, 1] viewport bounds so every step samples valid texels
              const uvDelta = uvEnd.sub(uvStart).toVar();
              const tx = uvDelta.x
                .greaterThanEqual(0.0)
                .select(float(1.0).sub(uvStart.x), uvStart.x)
                .div(abs(uvDelta.x).max(1e-5));
              const ty = uvDelta.y
                .greaterThanEqual(0.0)
                .select(float(1.0).sub(uvStart.y), uvStart.y)
                .div(abs(uvDelta.y).max(1e-5));
              const clipT = min(min(tx, ty), float(1.0)).toConst();

              If(clipT.greaterThan(0.005), () => {
                const clippedUvEnd = uvStart.add(uvDelta.mul(clipT)).toConst();
                const recipZ0 = float(1.0).div(rayOrigin.z).toConst();
                const recipZ1Full = float(1.0).div(rayEnd.z).toConst();
                // Perspective-correct clipped endpoint 1/z
                const clippedRecipZ1 = mix(recipZ0, recipZ1Full, clipT).toConst();

                const evalRayZ = (s) => float(1.0).div(mix(recipZ0, clippedRecipZ1, s));
                const evalRayUv = (s) => mix(uvStart, clippedUvEnd, s);

                // Stage 1: Exponentially accelerated coarse ray march
                const foundHit = bool(false).toVar();
                const hitLo = float(0.0).toVar();
                const hitHi = float(0.0).toVar();
                const prevS = float(0.0).toVar();

                Loop({ start: int(1), end: int(reflSteps + 1), type: 'int', condition: '<' }, ({ i }) => {
                  const uStep = float(i).sub(ign.mul(0.65)).div(float(reflSteps));
                  // Power curve (1.75) gives fine millimeter steps near puddles/shores & 100m reach far away
                  const s = clamp(pow(max(uStep, float(0.001)), float(1.75)), float(0.002), float(1.0)).toVar();
                  const curUv = evalRayUv(s);

                  If(
                    curUv.x
                      .lessThan(0.001)
                      .or(curUv.x.greaterThan(0.999))
                      .or(curUv.y.lessThan(0.001))
                      .or(curUv.y.greaterThan(0.999)),
                    () => {
                      Break();
                    }
                  );

                  const dSample = sampleDepth(curUv);
                  If(isBackgroundDepth(dSample).not(), () => {
                    const sceneZ = getViewZ(dSample);
                    const rayZ = evalRayZ(s);
                    // In view space (-Z forward), ray goes behind geometry when rayZ < sceneZ
                    const depthDiff = sceneZ.sub(rayZ);
                    const stepDistEst = abs(rayZ.sub(evalRayZ(prevS)));
                    const adaptiveThick = max(float(0.18).add(abs(rayZ).mul(0.032)), stepDistEst.mul(1.85));

                    If(depthDiff.greaterThan(0.0).and(depthDiff.lessThan(adaptiveThick)), () => {
                      foundHit.assign(true);
                      hitLo.assign(prevS);
                      hitHi.assign(s);
                      Break();
                    });
                  });

                  prevS.assign(s);
                });

                // Stage 2: Sibling binary-search bisection refinement (zero nested loops for GPU stability)
                If(foundHit, () => {
                  const lo = hitLo.toVar();
                  const hi = hitHi.toVar();
                  const bestUv = evalRayUv(hi).toVar();
                  const bestDepth = sampleDepth(bestUv).toVar();

                  Loop({ start: int(0), end: int(binarySteps), type: 'int', condition: '<' }, () => {
                    const mid = lo.add(hi).mul(0.5);
                    const midUv = evalRayUv(mid);
                    const midD = sampleDepth(midUv);
                    const midRayZ = evalRayZ(mid);
                    const midSceneZ = getViewZ(midD);

                    If(isBackgroundDepth(midD).not().and(midRayZ.lessThanEqual(midSceneZ)), () => {
                      hi.assign(mid);
                      bestUv.assign(midUv);
                      bestDepth.assign(midD);
                    }).Else(() => {
                      lo.assign(mid);
                    });
                  });

                  // Validate refined hit: reject background bleed, excessive thickness jumps & backfaces
                  If(isBackgroundDepth(bestDepth).not(), () => {
                    const finalRayZ = evalRayZ(hi);
                    const finalSceneZ = getViewZ(bestDepth);
                    const finalDiff = abs(finalSceneZ.sub(finalRayZ));
                    const maxValidThick = float(0.22).add(abs(finalRayZ).mul(0.045));

                    If(finalDiff.lessThan(maxValidThick), () => {
                      const hitNormalRaw = sampleNormal(bestUv);
                      const hitNormalLen = dot(hitNormalRaw, hitNormalRaw);
                      const backFaceReject = hitNormalLen
                        .greaterThan(0.01)
                        .select(dot(normalize(hitNormalRaw), viewReflDir).lessThan(0.32), bool(true));

                      If(backFaceReject, () => {
                        // Smooth screen-border feathering so reflections never hard-clip at viewport edges
                        const edgeX = smoothstep(float(0.0), float(0.11), bestUv.x).mul(
                          smoothstep(float(0.0), float(0.11), float(1.0).sub(bestUv.x))
                        );
                        const edgeY = smoothstep(float(0.0), float(0.11), bestUv.y).mul(
                          smoothstep(float(0.0), float(0.11), float(1.0).sub(bestUv.y))
                        );
                        const borderFade = edgeX.mul(edgeY);
                        const rayFade = float(1.0).sub(smoothstep(float(0.74), float(1.0), hi));
                        const camDirFade = float(1.0).sub(smoothstep(float(0.25), float(0.72), reflFacingCam));
                        const rawHitCol = sampleColor(bestUv);
                        // Prevent HDR sun fireflies from blowing out half-res reflections
                        const hitLum = luminance(rawHitCol).max(1e-4);
                        const clampedHit = rawHitCol.mul(min(float(1.8).div(hitLum), float(1.0)));

                        hitColor.assign(clampedHit);
                        hitConfidence.assign(clamp(borderFade.mul(rayFade).mul(camDirFade), float(0.0), float(1.0)));
                      });
                    });
                  });
                });
              });
            });

            // Blend screen-space ray hit seamlessly into analytical world-space sky/sun reflection on misses
            const finalReflRgb = mix(skyFallback, hitColor, hitConfidence);
            // Output reflection radiance + total reflection weight (strong on screen-space hits, subtle sky fallback on water/puddles)
            const distFadeRefl = float(1.0).sub(smoothstep(float(135.0), float(195.0), viewDist));
            const missWeight = max(clearcoatVal.mul(0.45), float(1.0).sub(smoothstep(float(0.03), float(0.16), effRough)).mul(0.28));
            const totalWeight = clamp(max(hitConfidence, missWeight), float(0.0), float(1.0)).mul(distFadeRefl);
            outRefl.assign(vec4(finalReflRgb, totalWeight));
          });
        });
      });

      reflField.assign(outRefl);
      shadowField.assign(outShadow);
      return vec4(0.0);
    });

    this._material.contextNode = context(builder.getSharedContext());
    this._material.colorNode = traceMain();
    this._material.outputNode = outStruct;
    this._material.needsUpdate = true;

    return this._reflectionNode;
  }

  dispose() {
    super.dispose();
    this._rtTarget.dispose();
    this._material.dispose();
  }
}

export function createRayTracingPass(colorNode, depthNode, normalNode, pbrNode, camera, rtUniforms, preset) {
  return new BremenRayTracingNode(
    nodeObject(colorNode),
    nodeObject(depthNode),
    nodeObject(normalNode),
    nodeObject(pbrNode),
    camera,
    rtUniforms,
    preset
  );
}

/**
 * Composes half-res Ray-Traced Reflections, Ray-Traced Contact Shadows, and optional
 * 1-bounce SSGI + AO into the scene beauty buffer with edge-preserving bilateral filtering
 * and energy-conserving Schlick Fresnel shading.
 */
export function buildRayTracingComposite({
  sceneColor,
  sceneDepth,
  sceneNormal,
  scenePbr,
  rtNode,
  aoNode,
  giNode,
  camera,
  preset,
}) {
  const reflTex = rtNode.getReflectionNode();
  const shadowTex = rtNode.getContactShadowNode();
  const projInv = uniform(camera.projectionMatrixInverse);
  const reflIntensity = float(preset.reflIntensity);
  const contactIntensity = float(preset.contactIntensity);
  const giIntensity = float(preset.giIntensity);

  // 5-tap cross offsets for roughness-adaptive bilateral reflection & contact-shadow upsample
  const crossOffsets = [
    vec2(1.0, 0.0),
    vec2(-1.0, 0.0),
    vec2(0.0, 1.0),
    vec2(0.0, -1.0),
  ];

  // 8-tap Poisson ring for shared edge-preserving bilateral AO + GI denoise (replaces 2x16-tap passes!)
  const bilateralOffsets = [
    vec2(1.2, 0.4),
    vec2(-1.2, -0.4),
    vec2(-0.4, 1.2),
    vec2(0.4, -1.2),
    vec2(2.1, -1.5),
    vec2(-2.1, 1.5),
    vec2(1.5, 2.1),
    vec2(-1.5, -2.1),
  ];

  return Fn(() => {
    const uvCoord = uv();
    const baseCol = sceneColor.sample(uvCoord).toVar();
    const depth = sceneDepth.sample(uvCoord).r.toVar();

    const finalRgb = baseCol.rgb.toVar();

    If(isBackgroundDepth(depth).not(), () => {
      const centerN = sceneNormal.sample(uvCoord).rgb.toVar();
      const nLenSq = dot(centerN, centerN);

      If(nLenSq.greaterThan(0.01), () => {
        const viewN = normalize(centerN).toConst();
        const viewPos = getViewPosition(uvCoord, depth, projInv).toConst();
        const viewDir = normalize(viewPos.negate()).toConst();
        const pbr = scenePbr.sample(uvCoord).toConst();
        const roughVal = pbr.x;
        const metalVal = pbr.y;
        const clearcoatVal = pbr.z;

        const invFullRes = vec2(1.0).div(vec2(textureSize(sceneDepth))).toConst();
        const litRgb = baseCol.rgb.toVar();

        // -------------------------------------------------------------------
        // 1. Edge-preserving AO + 1-Bounce SSGI (when High RT is enabled)
        //    Sky-edge rejection eliminates half-res white-clear halo on tree crowns!
        // -------------------------------------------------------------------
        if (aoNode && giNode) {
          const viewDist = length(viewPos).toConst();
          const centerGi = giNode.sample(uvCoord).rgb;
          const centerGiValid = luminance(centerGi).lessThan(2.6).select(float(1.0), float(0.0));
          const aoSum = aoNode.sample(uvCoord).r.toVar();
          const giSum = centerGi.mul(centerGiValid).toVar();
          const wSum = float(1.0).toVar();
          const giWSum = centerGiValid.max(0.001).toVar();
          const validNeighbors = float(1.0).toVar();
          const stepPx = invFullRes.mul(1.85).toConst();

          for (let i = 0; i < bilateralOffsets.length; i++) {
            const sUv = clamp(uvCoord.add(bilateralOffsets[i].mul(stepPx)), vec2(0.001), vec2(0.999));
            const sDepth = sceneDepth.sample(sUv).r;
            const notSky = isBackgroundDepth(sDepth).select(float(0.0), float(1.0));
            validNeighbors.addAssign(notSky);
            const sNorm = sceneNormal.sample(sUv).rgb;
            const sViewPos = getViewPosition(sUv, sDepth, projInv);
            const planeDiff = abs(dot(viewPos.sub(sViewPos), viewN));
            const dWeight = float(1.0).div(float(1.0).add(planeDiff.mul(7.5)));
            const nWeight = pow(max(dot(viewN, normalize(sNorm.add(vec3(1e-5)))), float(0.0)), float(7.0));
            const w = dWeight.mul(nWeight).mul(notSky);
            aoSum.addAssign(aoNode.sample(sUv).r.mul(w));
            wSum.addAssign(w);
            const sGi = giNode.sample(sUv).rgb;
            const sGiOk = luminance(sGi).lessThan(2.6).select(float(1.0), float(0.0));
            giSum.addAssign(sGi.mul(w).mul(sGiOk));
            giWSum.addAssign(w.mul(sGiOk));
          }

          const aoFiltered = clamp(aoSum.div(wSum), float(0.0), float(1.0));
          const giFiltered = giSum.div(giWSum).max(vec3(0.0));

          // Attenuate GI cleanly near sky silhouettes (alpha-tested tree foliage) & far horizon haze
          const skyEdgeGuard = pow(clamp(validNeighbors.div(float(bilateralOffsets.length + 1)), float(0.0), float(1.0)), float(3.0));
          const giDistFade = float(1.0).sub(smoothstep(float(28.0), float(88.0), viewDist));

          const baseLuma = luminance(litRgb);
          const aoStrength = mix(float(0.48), float(0.18), smoothstep(float(0.38), float(1.80), baseLuma));
          const aoFactor = float(1.0).sub(float(1.0).sub(aoFiltered).mul(aoStrength));
          litRgb.mulAssign(aoFactor);

          // Physically grounded 1-bounce diffuse color bleed modulated by surface reflectance & non-metal mask
          const approxAlbedo = mix(vec3(0.20), clamp(baseCol.rgb, vec3(0.05), vec3(0.84)), float(0.76));
          const giContrib = min(giFiltered.mul(approxAlbedo), vec3(0.65))
            .mul(float(1.0).sub(metalVal.mul(0.85)))
            .mul(skyEdgeGuard)
            .mul(giDistFade)
            .mul(giIntensity);
          litRgb.addAssign(giContrib);
        } else if (aoNode) {
          // Low RT preserves denoised GTAO grounding seamlessly
          const aoVal = aoNode.r;
          const baseLuma = luminance(litRgb);
          const aoStrength = mix(float(0.46), float(0.18), smoothstep(float(0.38), float(1.80), baseLuma));
          const aoFactor = float(1.0).sub(float(1.0).sub(aoVal).mul(aoStrength));
          litRgb.mulAssign(aoFactor);
        }

        // -------------------------------------------------------------------
        // 2. Ray-Traced Contact Shadows (5-tap edge-aware bilateral upsample)
        // -------------------------------------------------------------------
        const shCenter = shadowTex.sample(uvCoord).r;
        const shSum = shCenter.toVar();
        const shWSum = float(1.0).toVar();
        const shStep = invFullRes.mul(1.65).toConst();

        for (let i = 0; i < crossOffsets.length; i++) {
          const sUv = clamp(uvCoord.add(crossOffsets[i].mul(shStep)), vec2(0.001), vec2(0.999));
          const sDepth = sceneDepth.sample(sUv).r;
          const sPos = getViewPosition(sUv, sDepth, projInv);
          const dW = float(1.0).div(float(1.0).add(abs(dot(viewPos.sub(sPos), viewN)).mul(12.0)));
          const w = isBackgroundDepth(sDepth).select(float(0.0), dW);
          shSum.addAssign(shadowTex.sample(sUv).r.mul(w));
          shWSum.addAssign(w);
        }
        const contactVis = clamp(shSum.div(shWSum), float(0.0), float(1.0));
        // Protect deep shadows from clipping to pitch black (preserves ambient sky fill inside crevices)
        const shadowMult = mix(float(1.0), contactVis, contactIntensity);
        litRgb.mulAssign(shadowMult);

        // -------------------------------------------------------------------
        // 3. Roughness-Adaptive Bilateral Ray-Traced Reflections + Schlick Fresnel
        // -------------------------------------------------------------------
        const isPbrSurface = roughVal.greaterThan(0.005);
        const effRough = mix(roughVal, min(roughVal, float(0.09)), clearcoatVal.mul(0.88)).toConst();
        const hasRefl = isPbrSurface.and(
          effRough.lessThan(0.56).or(metalVal.greaterThan(0.32)).or(clearcoatVal.greaterThan(0.22))
        );

        If(hasRefl, () => {
          const reflCenter = reflTex.sample(uvCoord).toVar();
          const reflAccum = reflCenter.toVar();
          const reflW = float(1.0).toVar();

          // Razor-sharp mirror reflections on calm water/puddles (rough ~ 0.04); soft glossy blur on damp stone/paint
          const blurRadiusPx = mix(float(0.65), float(3.2), smoothstep(float(0.04), float(0.42), effRough));
          const reflStep = invFullRes.mul(blurRadiusPx).toConst();

          for (let i = 0; i < crossOffsets.length; i++) {
            const sUv = clamp(uvCoord.add(crossOffsets[i].mul(reflStep)), vec2(0.001), vec2(0.999));
            const sDepth = sceneDepth.sample(sUv).r;
            const sNorm = sceneNormal.sample(sUv).rgb;
            const sPos = getViewPosition(sUv, sDepth, projInv);
            const dW = float(1.0).div(float(1.0).add(abs(dot(viewPos.sub(sPos), viewN)).mul(8.0)));
            const nW = pow(max(dot(viewN, normalize(sNorm.add(vec3(1e-5)))), float(0.0)), float(8.0));
            const w = isBackgroundDepth(sDepth).select(float(0.0), dW.mul(nW));
            reflAccum.addAssign(reflTex.sample(sUv).mul(w));
            reflW.addAssign(w);
          }

          const reflSample = reflAccum.div(reflW);
          const reflColor = reflSample.rgb;
          const reflConf = clamp(reflSample.a, float(0.0), float(1.0));

          // Physical Schlick Fresnel + smooth mirror film lobe for wet puddles, Ostsee ponds & architectural glass
          const nDotV = clamp(dot(viewN, viewDir), float(0.001), float(1.0));
          const oneMinusNoV = float(1.0).sub(nDotV);
          const fresnel5 = pow(oneMinusNoV, float(5.0));
          const fresnel3 = pow(oneMinusNoV, float(3.0));
          const dielectricF0 = mix(float(0.045), float(0.085), clearcoatVal);
          const fresnelScalar = dielectricF0.add(float(1.0).sub(dielectricF0).mul(fresnel5));

          const smoothness = float(1.0).sub(clamp(effRough, float(0.0), float(1.0)));
          const roughAtten = smoothness.mul(smoothness);
          const mirrorFilm = pow(smoothness, float(3.6));
          const specTint = mix(vec3(1.0), clamp(baseCol.rgb.mul(1.35), vec3(0.35), vec3(1.0)), metalVal);

          // Physical dielectric Fresnel on water & glass: clear peat depth looking down, crisp reflections at grazing angles
          const metallicFloor = metalVal.mul(0.62);
          const waterGlassFloor = max(clearcoatVal.mul(0.42), mirrorFilm.mul(0.72)).mul(
            float(0.04).add(fresnel3.mul(0.78))
          );
          const reflBlend = clamp(
            max(max(fresnelScalar, metallicFloor), waterGlassFloor).mul(roughAtten).mul(reflConf).mul(reflIntensity),
            float(0.0),
            float(0.90)
          );

          // Energy-conserving reflection blend + subtle specular lift on dark porous wet tarmac
          const baseLum = luminance(litRgb);
          const darkWetContrast = float(1.0).sub(smoothstep(float(0.06), float(0.38), baseLum)).mul(mirrorFilm).mul(0.18);
          const finalBlend = clamp(reflBlend.add(darkWetContrast.mul(reflConf).mul(reflIntensity)), float(0.0), float(0.92));
          litRgb.assign(mix(litRgb, reflColor.mul(specTint), finalBlend));
        });

        finalRgb.assign(litRgb);
      });
    });

    return vec4(finalRgb.max(vec3(0.0)), baseCol.a);
  })();
}
