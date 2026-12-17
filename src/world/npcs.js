import * as THREE from 'three/webgpu';
import {
  TOWER_POSITION,
  TOWER_ROTATION,
} from '../config/site.js';

/**
 * Animated 2026 Bremen NPCs:
 *  - 5 Named interactive locals (Maren, Hannes, Lina, Dr. Tarek, Svenja) with
 *    context-aware Bremen dialogue, head-tracking, breathing & idle/stroll animation.
 *  - Ambient Bremen joggers, park walkers, a dog-walker with trotting dog, and
 *    3 cyclists pedaling along the real surveyed Ludwig-Roselius-Allee red-brick cycleways.
 */

const cosTw = Math.cos(TOWER_ROTATION);
const sinTw = Math.sin(TOWER_ROTATION);
function towerToWorld(lx, lz) {
  return [
    TOWER_POSITION.x + lx * cosTw + lz * sinTw,
    TOWER_POSITION.z - lx * sinTw + lz * cosTw,
  ];
}

function buildPolylineSampler(points) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
  }
  const totalLen = cum[cum.length - 1] || 1;
  return {
    totalLen,
    sample(dist) {
      const d = ((dist % totalLen) + totalLen) % totalLen;
      let lo = 0;
      let hi = cum.length - 1;
      while (lo + 1 < hi) {
        const mid = (lo + hi) >> 1;
        if (cum[mid] <= d) lo = mid;
        else hi = mid;
      }
      const segLen = Math.max(0.001, cum[lo + 1] - cum[lo]);
      const t = (d - cum[lo]) / segLen;
      const p0 = points[lo];
      const p1 = points[lo + 1];
      return {
        x: p0[0] + (p1[0] - p0[0]) * t,
        z: p0[1] + (p1[1] - p0[1]) * t,
        yaw: Math.atan2(p1[0] - p0[0], p1[1] - p0[1]),
      };
    },
  };
}

/**
 * Sculpt a clean, well-proportioned articulated humanoid rig (approx 1.72 m tall, +Z forward)
 * with smooth rounded limbs, collar/coat silhouette, optional hat/helmet/scarf/backpack.
 */
function createArticulatedHuman(style) {
  const root = new THREE.Group();
  const hScale = style.heightScale ?? 1.0;

  const skinMat = new THREE.MeshStandardNodeMaterial({ color: style.skin ?? 0xdcb49a, roughness: 0.56, metalness: 0.0 });
  const coatMat = new THREE.MeshStandardNodeMaterial({ color: style.coat ?? 0x2d3a34, roughness: 0.84, metalness: 0.02 });
  const pantsMat = new THREE.MeshStandardNodeMaterial({ color: style.pants ?? 0x222c38, roughness: 0.86, metalness: 0.02 });
  const shoeMat = new THREE.MeshStandardNodeMaterial({ color: style.shoes ?? 0x1c1e20, roughness: 0.45, metalness: 0.06 });
  const hairMat = new THREE.MeshStandardNodeMaterial({ color: style.hair ?? 0x3b2c22, roughness: 0.72, metalness: 0.0 });

  // Soft ground contact shadow
  const shadow = new THREE.Mesh(
    new THREE.CircleGeometry(0.42, 16),
    new THREE.MeshBasicMaterial({
      color: 0x050806,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.025;
  root.add(shadow);

  // Pelvis / root body mover (for natural walk bob & breathing)
  const pelvis = new THREE.Group();
  pelvis.position.y = 0.92 * hScale;
  root.add(pelvis);

  const hipMesh = new THREE.Mesh(new THREE.CapsuleGeometry(0.145, 0.08, 6, 12), pantsMat);
  hipMesh.scale.set(1.15, 0.85, 0.82);
  hipMesh.castShadow = true;
  pelvis.add(hipMesh);

  // Articulated legs
  function makeLeg(sideX) {
    const hip = new THREE.Group();
    hip.position.set(sideX * 0.105, -0.04, 0);
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(0.072, 0.30, 5, 10), pantsMat);
    thigh.position.y = -0.20;
    thigh.castShadow = true;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.41 * hScale;
    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(0.058, 0.30, 5, 10), pantsMat);
    shin.position.y = -0.19;
    shin.castShadow = true;
    knee.add(shin);

    const shoe = new THREE.Mesh(new THREE.BoxGeometry(0.105, 0.085, 0.24), shoeMat);
    shoe.position.set(0, -0.42 * hScale, 0.045);
    shoe.castShadow = true;
    knee.add(shoe);

    hip.add(knee);
    pelvis.add(hip);
    return { hip, knee };
  }
  const legL = makeLeg(1);
  const legR = makeLeg(-1);

  // Upper Torso / Jacket / Coat
  const spine = new THREE.Group();
  spine.position.y = 0.08;
  pelvis.add(spine);

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.165, 0.26 * hScale, 6, 12), coatMat);
  torso.scale.set(1.14, 1.0, 0.78);
  torso.position.y = 0.24 * hScale;
  torso.castShadow = true;
  torso.receiveShadow = true;
  spine.add(torso);

  // Long coat skirt for curator / rain-coat silhouette
  if (style.longCoat) {
    const skirt = new THREE.Mesh(new THREE.CylinderGeometry(0.175, 0.225, 0.36 * hScale, 12), coatMat);
    skirt.scale.set(1.08, 1.0, 0.80);
    skirt.position.y = -0.08 * hScale;
    skirt.castShadow = true;
    spine.add(skirt);
  }

  // Optional Werder Bremen green-white scarf or stylish knit scarf
  if (style.werderScarf || style.scarfColor) {
    const scarfCol = style.werderScarf ? 0x1d9053 : style.scarfColor;
    const scarfMat = new THREE.MeshStandardNodeMaterial({ color: scarfCol, roughness: 0.90 });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.102, 0.036, 8, 16), scarfMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 0.47 * hScale;
    spine.add(ring);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.28, 0.025), scarfMat);
    tail.position.set(-0.05, 0.30 * hScale, 0.142);
    spine.add(tail);
    if (style.werderScarf) {
      const whiteMat = new THREE.MeshStandardNodeMaterial({ color: 0xf0efe8, roughness: 0.90 });
      const stripe1 = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.055, 0.028), whiteMat);
      stripe1.position.set(-0.05, 0.34 * hScale, 0.143);
      const stripe2 = new THREE.Mesh(new THREE.BoxGeometry(0.088, 0.055, 0.028), whiteMat);
      stripe2.position.set(-0.05, 0.21 * hScale, 0.143);
      spine.add(stripe1, stripe2);
    }
  }

  // Optional commuter backpack / field satchel
  if (style.backpack) {
    const bagMat = new THREE.MeshStandardNodeMaterial({ color: style.backpack, roughness: 0.80 });
    const pack = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.36, 0.14), bagMat);
    pack.position.set(0, 0.25 * hScale, -0.175);
    pack.castShadow = true;
    spine.add(pack);
  }

  // Articulated arms (seamless tailored shoulder & elbow joints)
  function makeArm(sideX) {
    const shoulder = new THREE.Group();
    shoulder.position.set(sideX * 0.192, 0.415 * hScale, 0);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.056, 8, 8), coatMat);
    shoulder.add(cap);
    const upper = new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.22, 5, 10), coatMat);
    upper.position.y = -0.14;
    upper.castShadow = true;
    shoulder.add(upper);

    const elbow = new THREE.Group();
    elbow.position.y = -0.29 * hScale;
    const fore = new THREE.Mesh(new THREE.CapsuleGeometry(0.043, 0.20, 5, 10), coatMat);
    fore.position.y = -0.12;
    fore.castShadow = true;
    elbow.add(fore);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.044, 8, 8), skinMat);
    hand.position.y = -0.25 * hScale;
    elbow.add(hand);

    shoulder.add(elbow);
    spine.add(shoulder);
    return { shoulder, elbow };
  }
  const armL = makeArm(1);
  const armR = makeArm(-1);

  // Neck + Head
  const headPivot = new THREE.Group();
  headPivot.position.y = 0.50 * hScale;
  spine.add(headPivot);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.060, 0.10, 10), skinMat);
  neck.position.y = 0.04;
  headPivot.add(neck);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.108, 14, 12), skinMat);
  head.scale.set(0.92, 1.08, 0.98);
  head.position.y = 0.175;
  head.castShadow = true;
  headPivot.add(head);

  // Subtle dark eyes for natural warmth up close
  const eyeMat = new THREE.MeshStandardNodeMaterial({ color: 0x1a1614, roughness: 0.25 });
  for (const ex of [-0.036, 0.036]) {
    const eye = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 6), eyeMat);
    eye.position.set(ex, 0.185, 0.095);
    headPivot.add(eye);
  }

  // Hair / Beanie / Cycling Helmet / Cap
  if (style.hat === 'helmet') {
    const helmetMat = new THREE.MeshStandardNodeMaterial({ color: style.hatColor ?? 0x1f252a, roughness: 0.32, metalness: 0.25 });
    const shell = new THREE.Mesh(new THREE.SphereGeometry(0.118, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56), helmetMat);
    shell.scale.set(0.96, 1.02, 1.12);
    shell.position.set(0, 0.19, -0.005);
    headPivot.add(shell);
  } else if (style.hat === 'beanie') {
    const beanieMat = new THREE.MeshStandardNodeMaterial({ color: style.hatColor ?? 0x1f2b25, roughness: 0.90 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.113, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.62), beanieMat);
    dome.position.set(0, 0.195, -0.006);
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.106, 0.018, 8, 16), beanieMat);
    cuff.rotation.x = Math.PI / 2 - 0.18;
    cuff.position.set(0, 0.205, -0.005);
    headPivot.add(dome, cuff);
  } else if (style.hat === 'cap') {
    const capMat = new THREE.MeshStandardNodeMaterial({ color: style.hatColor ?? 0x1e4736, roughness: 0.82 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.112, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), capMat);
    dome.position.set(0, 0.195, 0);
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.014, 0.11), capMat);
    visor.position.set(0, 0.215, 0.11);
    visor.rotation.x = 0.12;
    headPivot.add(dome, visor);
  } else {
    // Sculpted hair cap
    const hair = new THREE.Mesh(new THREE.SphereGeometry(0.113, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.60), hairMat);
    hair.scale.set(0.96, 1.05, 1.04);
    hair.position.set(0, 0.192, -0.012);
    headPivot.add(hair);
  }

  return {
    root,
    pelvis,
    spine,
    headPivot,
    legL,
    legR,
    armL,
    armR,
    basePelvisY: 0.92 * hScale,
  };
}

/** Lightweight articulated friendly dog (Bremen park golden retriever) for the dog-walker NPC! */
function createFriendlyDog() {
  const root = new THREE.Group();
  const coatMat = new THREE.MeshStandardNodeMaterial({ color: 0xc29354, roughness: 0.88 });
  const earMat = new THREE.MeshStandardNodeMaterial({ color: 0x9b6d38, roughness: 0.90 });
  const noseMat = new THREE.MeshStandardNodeMaterial({ color: 0x181615, roughness: 0.32 });

  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.13, 0.34, 5, 10), coatMat);
  body.rotation.x = Math.PI / 2;
  body.position.y = 0.42;
  body.castShadow = true;
  root.add(body);

  const headG = new THREE.Group();
  headG.position.set(0, 0.52, 0.26);
  const skull = new THREE.Mesh(new THREE.SphereGeometry(0.105, 10, 8), coatMat);
  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.075, 0.13), coatMat);
  snout.position.set(0, -0.02, 0.09);
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.022, 6, 6), noseMat);
  nose.position.set(0, 0.0, 0.155);
  for (const ex of [-0.085, 0.085]) {
    const ear = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.11, 0.065), earMat);
    ear.position.set(ex, -0.02, -0.02);
    headG.add(ear);
  }
  headG.add(skull, snout, nose);
  root.add(headG);

  const tail = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.036, 0.26, 6), coatMat);
  tail.position.set(0, 0.49, -0.28);
  tail.rotation.x = -0.85;
  root.add(tail);

  const legs = [];
  for (const [lx, lz] of [[-0.08, 0.16], [0.08, 0.16], [-0.08, -0.16], [0.08, -0.16]]) {
    const lg = new THREE.Group();
    lg.position.set(lx, 0.36, lz);
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.028, 0.36, 6), coatMat);
    m.position.y = -0.18;
    lg.add(m);
    root.add(lg);
    legs.push(lg);
  }
  return { root, headG, tail, legs };
}

/** Build a riding Bremen commuter bicycle + seated pedaling cyclist! */
function createRidingCyclist(frameHex, riderStyle) {
  const root = new THREE.Group();
  const frameMat = new THREE.MeshStandardNodeMaterial({ color: frameHex, roughness: 0.34, metalness: 0.55 });
  const tireMat = new THREE.MeshStandardNodeMaterial({ color: 0x16181a, roughness: 0.90 });
  const alloyMat = new THREE.MeshStandardNodeMaterial({ color: 0xc8cfd4, roughness: 0.24, metalness: 0.84 });
  const bikeFrontLed = new THREE.MeshStandardNodeMaterial({
    color: 0xffffff,
    emissive: 0xfff5dc,
    emissiveIntensity: 0.6,
  });
  const bikeRearLed = new THREE.MeshStandardNodeMaterial({
    color: 0xcc1818,
    emissive: 0xff2218,
    emissiveIntensity: 0.7,
  });

  const wGeo = new THREE.TorusGeometry(0.34, 0.028, 6, 16);
  wGeo.rotateY(Math.PI / 2);
  const wRear = new THREE.Mesh(wGeo, tireMat);
  wRear.position.set(0, 0.34, -0.56);
  const wFront = new THREE.Mesh(wGeo, tireMat);
  wFront.position.set(0, 0.34, 0.56);
  root.add(wRear, wFront);

  const tube = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.06, 1.06), frameMat);
  tube.position.set(0, 0.58, 0);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.56, 6), alloyMat);
  stem.position.set(0, 0.80, 0.34);
  stem.rotation.x = -0.20;
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.58, 6), tireMat);
  bar.rotation.z = Math.PI / 2;
  bar.position.set(0, 1.06, 0.28);
  const fLed = new THREE.Mesh(new THREE.SphereGeometry(0.032, 6, 6), bikeFrontLed);
  fLed.position.set(0, 0.86, 0.44);
  const rLed = new THREE.Mesh(new THREE.SphereGeometry(0.028, 6, 6), bikeRearLed);
  rLed.position.set(0, 0.72, -0.56);
  root.add(tube, stem, bar, fLed, rLed);

  const rider = createArticulatedHuman({ ...riderStyle, hat: 'helmet' });
  rider.root.position.set(0, 0.20, -0.18);
  rider.spine.rotation.x = 0.28;
  rider.armL.shoulder.rotation.x = -0.92;
  rider.armR.shoulder.rotation.x = -0.92;
  rider.armL.elbow.rotation.x = -0.35;
  rider.armR.elbow.rotation.x = -0.35;
  root.add(rider.root);

  return { root, rider, wheels: [wRear, wFront], bikeFrontLed, bikeRearLed };
}

export function createNpcSystem(scene, terrainSystem, natureData = null) {
  const root = new THREE.Group();
  root.name = 'Living 2026 Bremen NPCs, joggers, dog walker & cyclists';
  scene.add(root);

  const sampleH = (x, z) => terrainSystem.sampleTerrainHeight(x, z);

  // Subtle brass interaction halo ring (only fades in softly when player is within 10 m)
  const haloGeo = new THREE.RingGeometry(0.46, 0.54, 24);
  haloGeo.rotateX(-Math.PI / 2);

  // =========================================================================
  // 1. FIVE NAMED INTERACTIVE 2026 BREMEN LOCALS
  // =========================================================================
  const namedDefs = [
    {
      id: 'maren',
      name: 'Maren',
      role: 'HfK Bremen Exhibition Curator',
      anchor: towerToWorld(6.5, -13.5),
      facingYaw: TOWER_ROTATION + Math.PI,
      style: { coat: 0x353c42, pants: 0x1e2226, longCoat: true, scarfColor: 0xc29d5b, hair: 0x4a3122, heightScale: 0.98 },
      getDialogue: (ctx) => [
        ctx.isNight
          ? 'Moin! Evening is the real hour for the tower — once the sky drops past dusk, all three Muybridge floors read right across the Zielgerade.'
          : 'Moin! Welcome to "Truth Gets Stranger Through Fiction" at the former Galopprennbahn.',
        'Those three rear-projection windows run Eadweard Muybridge’s 1887 gallop plates. Stand still and the horses freeze; walk or sprint along the straightaway and the floors fall out of sync.',
        'Climb the rear steel spiral stair and press E at the upper doors if you want to step inside the projector rooms — or press C anytime to capture field photographs for your notebook (J).',
      ],
    },
    {
      id: 'hannes',
      name: 'Hannes',
      role: 'Former Track Groundskeeper · SV Werder Member',
      anchor: towerToWorld(34.0, -11.5),
      patrolEnd: towerToWorld(48.0, -11.5),
      speed: 1.05,
      style: { coat: 0x2c4234, pants: 0x2a313b, werderScarf: true, hat: 'beanie', hatColor: 0x1f2822, heightScale: 1.03 },
      getDialogue: (ctx) => [
        'Moin! Good to see someone out here wearing proper green-and-white Werder colors — Lebenslang Grün-Weiß, even on the old turf!',
        'I mowed this home straight for twenty-two seasons before racing ended in 2018. That arched timber grandstand dates back to 1907 — still smells like cedar and Weser rain.',
        ctx.isWet
          ? 'Classic Bremen Schietwetter today, eh? Take a walk behind the stand to the oval Führring parade ring — the clipped hedges are still right where we left them.'
          : 'Walk behind the grandstand to inspect the oval Führring parade ring, or cut south to the hotel lot — half the EVs parked there rolled off the Mercedes-Benz Bremen line two kilometers down the road.',
      ],
    },
    {
      id: 'lina',
      name: 'Lina',
      role: 'Vahr Neighbor & Bremen Cyclist',
      anchor: [-110.5, 194.8],
      facingYaw: 0.142,
      style: { coat: 0xd9a826, pants: 0x222c3a, longCoat: true, hat: 'helmet', hatColor: 0x21262c, backpack: 0x2a363c, heightScale: 0.97 },
      getDialogue: (ctx) => [
        'Moin! Taking a quick breather off the Ludwig-Roselius-Allee red-brick bike lane. Half of Bremen Vahr commutes past here on e-bikes and Lastenräder.',
        'In 2026 you barely hear the boulevard anymore — silent BSAG eCitaro Line 25 electric buses, EQE sedans from Sebaldsbrück, and swb hyperchargers behind the ATLANTIC Hotel.',
        ctx.isNight
          ? 'Good thing you’ve got a flashlight (F) for the meadow paths — the streetlamps stop right at the entrance plaza.'
          : 'Everyone in Neue Vahr still argues about whether the Rennbahn should stay wild park or get housing. Walk the infield and decide for yourself!',
      ],
    },
    {
      id: 'tarek',
      name: 'Dr. Tarek',
      role: 'Bioacoustics & Urban Meadow Researcher',
      anchor: towerToWorld(23.5, -62.5),
      facingYaw: TOWER_ROTATION + 2.4,
      style: { coat: 0x22364d, pants: 0x2d3236, scarfColor: 0x5c6b66, backpack: 0x3b352c, hair: 0x1d1a18, heightScale: 1.01 },
      getDialogue: (ctx) => [
        'Quietly now — look across the grass just past the inner rail. That black thoroughbred has been resting in lateral recumbency all afternoon.',
        'It reminds me of Steve McQueen’s 2007 film "Running Thunder" — a single calm breath held inside a huge, quiet field while the city hums beyond the trees.',
        'Since the races stopped, twelve rain-fed ponds, silver birches, and meadow birds reclaimed these thirty hectares. Try approaching the meadow edge quietly and logging a field note (E or C).',
      ],
    },
    {
      id: 'svenja',
      name: 'Svenja',
      role: 'Bremen Infield Golf Coach',
      anchor: towerToWorld(75.5, -16.5),
      facingYaw: TOWER_ROTATION + 2.9,
      style: { coat: 0x204d42, pants: 0xd0cbc0, hat: 'cap', hatColor: 0x1a3d30, heightScale: 0.99 },
      getDialogue: (ctx) => [
        'Moin! Looking to test your swing in real Bremen wind? The 9-hole Par 34 course winds right through the racecourse infield.',
        ctx.isWet
          ? 'The greens are damp today — ball roll is slower on the Stimpmeter, so add a touch more club on approach shots.'
          : 'Firm fairways today! Press G anytime to switch straight into 9-hole golf or the covered driving range, and Tab for the overhead scout view.',
        'Watch the crosswind off the Weser flats — Q and E switch clubs, Z and X shape draws and fades.',
      ],
    },
  ];

  const namedNpcs = namedDefs.map((def, idx) => {
    const rig = createArticulatedHuman(def.style);
    const [wx, wz] = def.anchor;
    const wy = sampleH(wx, wz);
    rig.root.position.set(wx, wy, wz);
    rig.root.rotation.y = def.facingYaw ?? 0;

    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xd9be78,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    halo.position.y = 0.05;
    rig.root.add(halo);
    root.add(rig.root);

    return {
      ...def,
      rig,
      halo,
      haloMat,
      worldPos: rig.root.position,
      phase: idx * 1.37,
      patrolT: 0,
      patrolDir: 1,
      pauseTimer: 0,
      talking: false,
      met: false,
    };
  });

  // =========================================================================
  // 2. AMBIENT LIVING BREMEN CROWD (Joggers, Dog Walker + Dog, Park Strollers)
  // =========================================================================
  const ambientWalkers = [];

  function addAmbientPatrol(waypoints, speed, style, opts = {}) {
    const rig = createArticulatedHuman(style);
    const sampler = buildPolylineSampler(waypoints);
    root.add(rig.root);
    let dog = null;
    if (opts.withDog) {
      dog = createFriendlyDog();
      root.add(dog.root);
    }
    ambientWalkers.push({
      rig,
      dog,
      sampler,
      dist: opts.startDist ?? 0,
      speed,
      isJogger: Boolean(opts.isJogger),
      phase: opts.phase ?? 0,
    });
  }

  // Jogger 1 & Jogger 2 looping smoothly along the Sattelplatz / Grandstand / Infield perimeter paths
  const jogLoop = [
    towerToWorld(-12, -26),
    towerToWorld(82, -26),
    towerToWorld(108, -56),
    towerToWorld(92, -108),
    towerToWorld(-6, -98),
    towerToWorld(-24, -56),
    towerToWorld(-12, -26),
  ];
  addAmbientPatrol(jogLoop, 3.15, { coat: 0x26658c, pants: 0x1a1e24, hat: 'cap', hatColor: 0x1a1e24, heightScale: 1.01 }, { isJogger: true, startDist: 40, phase: 0.5 });
  addAmbientPatrol(jogLoop, 2.85, { coat: 0xb83a34, pants: 0x1e2026, hair: 0x2e2119, heightScale: 0.96 }, { isJogger: true, startDist: 230, phase: 2.1 });

  // Peaceful Bremen Dog-Walker + Trotting Golden Retriever strolling around the Sattelplatz & Führring!
  const dogLoop = [
    towerToWorld(14, 24),
    towerToWorld(54, 26),
    towerToWorld(74, 48),
    towerToWorld(46, 62),
    towerToWorld(18, 48),
    towerToWorld(14, 24),
  ];
  addAmbientPatrol(dogLoop, 1.25, { coat: 0x3b4d3e, pants: 0x2a2d32, hat: 'beanie', hatColor: 0x4a3b2c, heightScale: 1.0 }, { withDog: true, startDist: 25, phase: 1.2 });

  // Park Visitor strolling calmly from ATLANTIC Hotel terrace across the promenade toward the East Lawn
  const strollLoop = [
    towerToWorld(-22, 16),
    towerToWorld(28, 12),
    towerToWorld(96, 8),
    towerToWorld(82, -10),
    towerToWorld(-14, -8),
    towerToWorld(-22, 16),
  ];
  addAmbientPatrol(strollLoop, 1.18, { coat: 0x5c463c, pants: 0x202832, longCoat: true, scarfColor: 0xdad6cb, heightScale: 0.98 }, { startDist: 90, phase: 3.4 });

  // =========================================================================
  // 3. BREMEN CYCLISTS ON THE REAL SURVEYED RED-BRICK CYCLEWAYS!
  // =========================================================================
  const longPaths = (natureData?.paths || []).filter((p) => {
    const pts = p.points;
    if (!pts || pts.length < 10) return false;
    const nearAllee = pts.some((pt) => pt[1] >= 195 && pt[1] <= 235);
    const span = Math.max(...pts.map((pt) => pt[0])) - Math.min(...pts.map((pt) => pt[0]));
    return nearAllee && span > 180;
  });
  const northCyclePts =
    longPaths.find((p) => p.points.some((pt) => pt[1] < 214))?.points || [
      [420, 203], [120, 205], [-104, 206], [-300, 209],
    ];
  const southCyclePts =
    longPaths.find((p) => p.points.some((pt) => pt[1] > 222))?.points || [
      [-420, 230], [-120, 230], [180, 230], [450, 229],
    ];

  const northCycleSampler = buildPolylineSampler(northCyclePts);
  const southCycleSampler = buildPolylineSampler(southCyclePts);

  const cyclists = [
    { sampler: northCycleSampler, dist: 140, speed: 5.8, bike: createRidingCyclist(0x1d9053, { coat: 0x26384a, backpack: 0x212426 }) },
    { sampler: northCycleSampler, dist: 480, speed: 6.4, bike: createRidingCyclist(0x8c2824, { coat: 0xd4a428, longCoat: false }) },
    { sampler: southCycleSampler, dist: 220, speed: 5.4, bike: createRidingCyclist(0x284e72, { coat: 0x32463a, backpack: 0x4d3c2e }) },
  ];
  cyclists.forEach((c) => root.add(c.bike.root));

  // =========================================================================
  // 4. UPDATE LOOP (smooth gait, head-tracking, dog trot, pedaling cyclists!)
  // =========================================================================
  function animateBiped(rig, stridePhase, speed, dt) {
    const moveMix = THREE.MathUtils.clamp(speed / 1.4, 0, 1.5);
    const s = Math.sin(stridePhase);
    const c = Math.cos(stridePhase);
    const legAmp = 0.52 * Math.min(1.25, moveMix);
    const armAmp = 0.44 * Math.min(1.35, moveMix);

    rig.legL.hip.rotation.x = s * legAmp;
    rig.legR.hip.rotation.x = -s * legAmp;
    rig.legL.knee.rotation.x = Math.max(0, -c) * legAmp * 1.15;
    rig.legR.knee.rotation.x = Math.max(0, c) * legAmp * 1.15;

    rig.armL.shoulder.rotation.x = -s * armAmp;
    rig.armR.shoulder.rotation.x = s * armAmp;
    rig.armL.elbow.rotation.x = -0.18 - Math.max(0, s) * armAmp * 0.65;
    rig.armR.elbow.rotation.x = -0.18 - Math.max(0, -s) * armAmp * 0.65;

    const bob = Math.abs(c) * 0.045 * Math.min(1.2, moveMix);
    const breath = Math.sin(stridePhase * 0.35) * 0.008;
    rig.pelvis.position.y = rig.basePelvisY + bob + breath;
    rig.spine.rotation.y = -s * 0.07 * Math.min(1, moveMix);
    void dt;
  }

  function update(delta, nowSec, playerPos = null, weatherState = null) {
    const dt = Math.min(0.08, Math.max(0.001, delta));
    const dusk = 1 - THREE.MathUtils.smoothstep(weatherState?.daylight ?? 0.8, 0.08, 0.55);

    // 1. Named interactive NPCs (gentle patrol or calm post + smooth player look-at!)
    for (const npc of namedNpcs) {
      const distPlayer = playerPos
        ? Math.hypot(playerPos.x - npc.worldPos.x, playerPos.z - npc.worldPos.z)
        : 999;

      let curSpeed = 0;
      if (npc.patrolEnd && !npc.talking && distPlayer > 4.2) {
        if (npc.pauseTimer > 0) {
          npc.pauseTimer -= dt;
        } else {
          const ax = npc.anchor[0];
          const az = npc.anchor[1];
          const bx = npc.patrolEnd[0];
          const bz = npc.patrolEnd[1];
          const segLen = Math.max(1, Math.hypot(bx - ax, bz - az));
          npc.patrolT += (npc.patrolDir * npc.speed * dt) / segLen;
          if (npc.patrolT >= 1) {
            npc.patrolT = 1;
            npc.patrolDir = -1;
            npc.pauseTimer = 3.2;
          } else if (npc.patrolT <= 0) {
            npc.patrolT = 0;
            npc.patrolDir = 1;
            npc.pauseTimer = 3.2;
          }
          const nx = ax + (bx - ax) * npc.patrolT;
          const nz = az + (bz - az) * npc.patrolT;
          const ny = sampleH(nx, nz);
          npc.rig.root.position.set(nx, ny, nz);
          const targetYaw = Math.atan2((bx - ax) * npc.patrolDir, (bz - az) * npc.patrolDir);
          const diff = Math.atan2(Math.sin(targetYaw - npc.rig.root.rotation.y), Math.cos(targetYaw - npc.rig.root.rotation.y));
          npc.rig.root.rotation.y += diff * (1 - Math.exp(-dt * 5.5));
          curSpeed = npc.speed;
        }
      }

      // Smoothly face player when conversing or approached closely
      if (playerPos && (npc.talking || distPlayer < 6.5)) {
        const toPlayerYaw = Math.atan2(playerPos.x - npc.worldPos.x, playerPos.z - npc.worldPos.z);
        const bodyDiff = Math.atan2(Math.sin(toPlayerYaw - npc.rig.root.rotation.y), Math.cos(toPlayerYaw - npc.rig.root.rotation.y));
        if (npc.talking || distPlayer < 3.8) {
          npc.rig.root.rotation.y += bodyDiff * (1 - Math.exp(-dt * 5.0));
          npc.rig.headPivot.rotation.y += (0 - npc.rig.headPivot.rotation.y) * (1 - Math.exp(-dt * 6.0));
        } else {
          const clampHead = THREE.MathUtils.clamp(bodyDiff, -0.75, 0.75);
          npc.rig.headPivot.rotation.y += (clampHead - npc.rig.headPivot.rotation.y) * (1 - Math.exp(-dt * 5.0));
        }
      } else {
        const idleLook = Math.sin(nowSec * 0.42 + npc.phase) * 0.22;
        npc.rig.headPivot.rotation.y += (idleLook - npc.rig.headPivot.rotation.y) * (1 - Math.exp(-dt * 2.5));
      }

      if (curSpeed > 0.05) {
        npc.phase += dt * curSpeed * 3.8;
        animateBiped(npc.rig, npc.phase, curSpeed, dt);
      } else {
        // Calm idle breathing & natural relaxed arms
        const b = Math.sin(nowSec * 1.65 + npc.phase);
        npc.rig.pelvis.position.y = npc.rig.basePelvisY + b * 0.008;
        npc.rig.legL.hip.rotation.x *= 0.88;
        npc.rig.legR.hip.rotation.x *= 0.88;
        npc.rig.legL.knee.rotation.x *= 0.88;
        npc.rig.legR.knee.rotation.x *= 0.88;
        npc.rig.armL.shoulder.rotation.x = Math.sin(nowSec * 0.9 + npc.phase) * 0.04;
        npc.rig.armR.shoulder.rotation.x = npc.talking ? -0.32 + Math.sin(nowSec * 3.2) * 0.08 : -Math.sin(nowSec * 0.9 + npc.phase) * 0.04;
        npc.rig.armL.elbow.rotation.x = -0.16;
        npc.rig.armR.elbow.rotation.x = npc.talking ? -0.58 : -0.16;
      }

      // Soft brass proximity ring fades gently in under 10 m
      const targetHalo = distPlayer < 10.5 ? (1 - distPlayer / 10.5) * (npc.met ? 0.28 : 0.62) : 0;
      npc.haloMat.opacity += (targetHalo - npc.haloMat.opacity) * (1 - Math.exp(-dt * 7));
      npc.halo.scale.setScalar(1.0 + Math.sin(nowSec * 2.4 + npc.phase) * 0.04);
    }

    // 2. Ambient joggers, dog-walker & strollers
    for (const w of ambientWalkers) {
      w.dist = (w.dist + w.speed * dt) % w.sampler.totalLen;
      const p = w.sampler.sample(w.dist);
      const wy = sampleH(p.x, p.z);
      w.rig.root.position.set(p.x, wy, p.z);
      w.rig.root.rotation.y = p.yaw;
      w.phase += dt * w.speed * (w.isJogger ? 3.2 : 3.9);
      animateBiped(w.rig, w.phase, w.speed, dt);
      if (w.isJogger) {
        w.rig.spine.rotation.x = 0.14;
        w.rig.armL.elbow.rotation.x = -1.15;
        w.rig.armR.elbow.rotation.x = -1.15;
      }
      if (w.dog) {
        // Trotting golden retriever 1.35 m ahead & slightly right of the walker!
        const dp = w.sampler.sample(w.dist + 1.45);
        const rx = -Math.cos(dp.yaw) * 0.68;
        const rz = Math.sin(dp.yaw) * 0.68;
        const dx = dp.x + rx;
        const dz = dp.z + rz;
        w.dog.root.position.set(dx, sampleH(dx, dz), dz);
        w.dog.root.rotation.y = dp.yaw;
        const tPhase = w.phase * 1.45;
        w.dog.legs[0].rotation.x = Math.sin(tPhase) * 0.55;
        w.dog.legs[3].rotation.x = Math.sin(tPhase) * 0.55;
        w.dog.legs[1].rotation.x = -Math.sin(tPhase) * 0.55;
        w.dog.legs[2].rotation.x = -Math.sin(tPhase) * 0.55;
        w.dog.tail.rotation.z = Math.sin(nowSec * 8.5) * 0.38;
      }
    }

    // 3. Animated Bremen cyclists on red-brick cycleways
    for (const c of cyclists) {
      c.dist = (c.dist + c.speed * dt) % c.sampler.totalLen;
      const p = c.sampler.sample(c.dist);
      c.bike.root.position.set(p.x, sampleH(p.x, p.z) + 0.06, p.z);
      c.bike.root.rotation.y = p.yaw;
      const pedalPhase = (c.dist / 0.34) * 0.85;
      c.bike.rider.legL.hip.rotation.x = -0.65 + Math.sin(pedalPhase) * 0.42;
      c.bike.rider.legL.knee.rotation.x = 0.72 + Math.cos(pedalPhase) * 0.35;
      c.bike.rider.legR.hip.rotation.x = -0.65 - Math.sin(pedalPhase) * 0.42;
      c.bike.rider.legR.knee.rotation.x = 0.72 - Math.cos(pedalPhase) * 0.35;
      c.bike.bikeFrontLed.emissiveIntensity = 0.4 + dusk * 2.4;
      c.bike.bikeRearLed.emissiveIntensity = 0.5 + dusk * 2.0;
    }
  }

  function findNearestNpc(playerPos, maxDist = 4.2) {
    if (!playerPos) return null;
    let best = null;
    let bestD = maxDist;
    for (const npc of namedNpcs) {
      const d = Math.hypot(playerPos.x - npc.worldPos.x, playerPos.z - npc.worldPos.z);
      if (d < bestD) {
        bestD = d;
        best = npc;
      }
    }
    return best;
  }

  return {
    root,
    namedNpcs,
    npcCount: namedNpcs.length + ambientWalkers.length + cyclists.length,
    findNearestNpc,
    update,
  };
}
