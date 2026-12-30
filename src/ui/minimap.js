import {
  GROUND_DEPTH,
  GROUND_WIDTH,
  OVAL_SPEC,
  TOWER_POSITION,
  TOWER_ROTATION,
  TRACK_ROTATION,
  sampleOvalLoop,
} from '../config/site.js';

const MAP_RES = 1024;

/**
 * Live lower-right georeferenced radar/minimap for Galopprennbahn Bremen.
 * Composites the real 2025 DOP10 orthophoto with crisp OSM roads, Mittelkampsfleet ponds/streams,
 * the 1.8 km racecourse oval, and real-time player position, facing cone, and nearest landmark.
 */
export function createMinimap(canvas, locationLabelEl, natureData) {
  if (!canvas) {
    return {
      update: () => {},
      toggleZoom: () => {},
    };
  }

  const ctx = canvas.getContext('2d');
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cssSize = 188;
  canvas.width = Math.round(cssSize * dpr);
  canvas.height = Math.round(cssSize * dpr);

  const cosTw = Math.cos(TOWER_ROTATION);
  const sinTw = Math.sin(TOWER_ROTATION);
  const towerToWorld = (lx, lz) => [
    TOWER_POSITION.x + lx * cosTw + lz * sinTw,
    TOWER_POSITION.z - lx * sinTw + lz * cosTw,
  ];
  const cosTk = Math.cos(TRACK_ROTATION);
  const sinTk = Math.sin(TRACK_ROTATION);
  const trackToWorld = (tx, tz) => [
    TOWER_POSITION.x + tx * cosTk + tz * sinTk,
    TOWER_POSITION.z - tx * sinTk + tz * cosTk,
  ];

  // Key real-world landmarks for dynamic location readout & quiet map pins
  const LANDMARKS = [
    { name: 'Zielrichterturm', pos: [TOWER_POSITION.x, TOWER_POSITION.z], radius: 18 },
    { name: 'Zielpfosten & Zielgerade', pos: towerToWorld(0, -36), radius: 22 },
    { name: 'Alte Tribüne (1907)', pos: towerToWorld(34, 4), radius: 34 },
    { name: 'Biergarten & Kinderspielplatz', pos: [-226, 162], radius: 36 },
    { name: 'Kassenhäuschen · Haupteingang', pos: [-278, 170], radius: 26 },
    { name: 'Sattelplatz & Führring', pos: towerToWorld(46, 42), radius: 34 },
    { name: 'ATLANTIC Hotel', pos: towerToWorld(-48, 8), radius: 42 },
    { name: 'ATLANTIC Hotel Parkplatz', pos: towerToWorld(-104, 46), radius: 48 },
    { name: 'Totalisator & Eventzelt', pos: towerToWorld(108, 12), radius: 42 },
    { name: 'Reitstall & Führmaschine', pos: [-350, -145], radius: 46 },
    { name: 'Reitplätze & Dressurviereck', pos: [-376, -155], radius: 68 },
    { name: 'Bremer Golf-Point · Driving Range', pos: [-242, -76], radius: 55 },
    { name: 'GaloppGarten · Sportgarten e.V.', pos: [176, -98], radius: 42 },
    { name: 'Flatterweg · Galop de Porc', pos: [88, -16], radius: 55 },
    { name: 'Draußenschule · Schulgarten', pos: [315, 29], radius: 48 },
    { name: 'Draußenschule · Schule am See', pos: [388, 98], radius: 46 },
    { name: 'Holzsteg am Ostsee', pos: [472, 78], radius: 28 },
    { name: 'BogenErfahrung · Bogenplatz', pos: [408, -46], radius: 40 },
    { name: 'Ludwig-Roselius-Allee · Bus 25', pos: [-110, 212], radius: 68 },
    { name: 'Ludwig-Roselius-Allee', pos: [120, 215], radius: 85 },
    { name: 'Vahrer Straße', pos: [-485, 190], radius: 85 },
    { name: 'Mittelkampsfleet', pos: [140, -10], radius: 75 },
    { name: 'Ostsee & Heidefeld', pos: [425, 30], radius: 110 },
    { name: 'Zielgerade · Galopprennbahn', pos: trackToWorld(110, OVAL_SPEC.cz + OVAL_SPEC.rOuter - 12), radius: 95 },
  ];

  // Pre-render the static georeferenced cartographic base layer onto an offscreen canvas
  const baseCanvas = document.createElement('canvas');
  baseCanvas.width = MAP_RES;
  baseCanvas.height = MAP_RES;
  const bctx = baseCanvas.getContext('2d');

  const worldToMapX = (wx) => ((wx / GROUND_WIDTH) + 0.5) * MAP_RES;
  const worldToMapY = (wz) => ((wz / GROUND_DEPTH) + 0.5) * MAP_RES;

  function drawBaseVectors(img = null) {
    bctx.clearRect(0, 0, MAP_RES, MAP_RES);
    bctx.fillStyle = '#141c18';
    bctx.fillRect(0, 0, MAP_RES, MAP_RES);

    if (img) {
      bctx.save();
      bctx.globalAlpha = 0.54;
      bctx.drawImage(img, 0, 0, MAP_RES, MAP_RES);
      bctx.restore();
      // Subtle cool-olive cartographic wash so vector roads & player indicator read cleanly
      bctx.fillStyle = 'rgba(13, 21, 17, 0.44)';
      bctx.fillRect(0, 0, MAP_RES, MAP_RES);
    }

    // 0. Georeferenced 100 m Bremen DOP10 survey graticule & Zielrichterturm datum axes
    bctx.save();
    const maxGridX = Math.floor((GROUND_WIDTH * 0.5) / 100) * 100;
    const maxGridZ = Math.floor((GROUND_DEPTH * 0.5) / 100) * 100;
    bctx.lineWidth = 0.85;
    for (let gx = -maxGridX; gx <= maxGridX; gx += 100) {
      const mx = worldToMapX(gx);
      bctx.strokeStyle = gx === 0 ? 'rgba(217, 190, 120, 0.14)' : 'rgba(217, 190, 120, 0.07)';
      bctx.beginPath();
      bctx.moveTo(mx, 0);
      bctx.lineTo(mx, MAP_RES);
      bctx.stroke();
    }
    for (let gz = -maxGridZ; gz <= maxGridZ; gz += 100) {
      const my = worldToMapY(gz);
      bctx.strokeStyle = gz === 0 ? 'rgba(217, 190, 120, 0.14)' : 'rgba(217, 190, 120, 0.07)';
      bctx.beginPath();
      bctx.moveTo(0, my);
      bctx.lineTo(MAP_RES, my);
      bctx.stroke();
    }
    bctx.strokeStyle = 'rgba(217, 190, 120, 0.18)';
    for (let gx = -maxGridX; gx <= maxGridX; gx += 100) {
      const mx = worldToMapX(gx);
      for (let gz = -maxGridZ; gz <= maxGridZ; gz += 100) {
        const my = worldToMapY(gz);
        bctx.beginPath();
        bctx.moveTo(mx - 2.5, my);
        bctx.lineTo(mx + 2.5, my);
        bctx.moveTo(mx, my - 2.5);
        bctx.lineTo(mx, my + 2.5);
        bctx.stroke();
      }
    }
    bctx.restore();

    // 1. Surveyed 1.8 km racecourse oval
    bctx.save();
    for (const r of [OVAL_SPEC.rOuter, OVAL_SPEC.rInner]) {
      const loop = sampleOvalLoop(r, 8.0);
      bctx.beginPath();
      loop.forEach(([tx, tz], i) => {
        const [wx, wz] = trackToWorld(tx, tz);
        const mx = worldToMapX(wx);
        const my = worldToMapY(wz);
        if (i === 0) bctx.moveTo(mx, my);
        else bctx.lineTo(mx, my);
      });
      bctx.closePath();
      bctx.strokeStyle = 'rgba(218, 206, 166, 0.42)';
      bctx.lineWidth = r === OVAL_SPEC.rOuter ? 2.2 : 1.5;
      bctx.stroke();
    }
    bctx.restore();

    // 2. Ponds & Mittelkampsfleet waterways
    bctx.save();
    bctx.fillStyle = 'rgba(54, 108, 128, 0.72)';
    for (const pond of natureData?.water || []) {
      const pts = pond.points || [];
      if (pts.length < 3) continue;
      bctx.beginPath();
      pts.forEach(([wx, wz], i) => {
        const mx = worldToMapX(wx);
        const my = worldToMapY(wz);
        if (i === 0) bctx.moveTo(mx, my);
        else bctx.lineTo(mx, my);
      });
      bctx.closePath();
      bctx.fill();
    }
    bctx.strokeStyle = 'rgba(66, 128, 148, 0.65)';
    bctx.lineWidth = 2.0;
    for (const w of natureData?.waterways || []) {
      const pts = w.points || [];
      if (pts.length < 2) continue;
      bctx.beginPath();
      pts.forEach(([wx, wz], i) => {
        const mx = worldToMapX(wx);
        const my = worldToMapY(wz);
        if (i === 0) bctx.moveTo(mx, my);
        else bctx.lineTo(mx, my);
      });
      bctx.stroke();
    }
    bctx.restore();

    // 3. Footpaths & Bremen cycleways
    bctx.save();
    bctx.lineCap = 'round';
    bctx.lineJoin = 'round';
    for (const p of natureData?.paths || []) {
      const pts = p.points || [];
      if (pts.length < 2) continue;
      bctx.beginPath();
      pts.forEach(([wx, wz], i) => {
        const mx = worldToMapX(wx);
        const my = worldToMapY(wz);
        if (i === 0) bctx.moveTo(mx, my);
        else bctx.lineTo(mx, my);
      });
      bctx.strokeStyle = p.kind === 'cycleway' ? 'rgba(182, 114, 92, 0.55)' : 'rgba(205, 210, 198, 0.28)';
      bctx.lineWidth = p.kind === 'cycleway' ? 1.6 : 1.1;
      bctx.stroke();
    }
    bctx.restore();

    // 4. All 127 real OSM roads (secondary boulevards highlighted crispest)
    bctx.save();
    bctx.lineCap = 'round';
    bctx.lineJoin = 'round';
    for (const rd of natureData?.roads || []) {
      const pts = rd.points || [];
      if (pts.length < 2) continue;
      const isMajor = rd.kind === 'secondary' || (rd.name || '').includes('Ludwig-Roselius') || (rd.name || '').includes('Vahrer');
      bctx.beginPath();
      pts.forEach(([wx, wz], i) => {
        const mx = worldToMapX(wx);
        const my = worldToMapY(wz);
        if (i === 0) bctx.moveTo(mx, my);
        else bctx.lineTo(mx, my);
      });
      bctx.strokeStyle = isMajor ? 'rgba(235, 232, 222, 0.85)' : rd.kind === 'tertiary' ? 'rgba(216, 214, 204, 0.65)' : 'rgba(182, 186, 178, 0.45)';
      bctx.lineWidth = isMajor ? 5.2 : rd.kind === 'tertiary' ? 3.8 : 2.2;
      bctx.stroke();
    }
    bctx.restore();

    // 5. Key building pins (Tower, Alte Tribüne, ATLANTIC Hotel)
    const drawFootprint = (lx, lz, w, d, fill) => {
      const [wx, wz] = towerToWorld(lx, lz);
      bctx.save();
      bctx.translate(worldToMapX(wx), worldToMapY(wz));
      bctx.rotate(-TOWER_ROTATION);
      bctx.fillStyle = fill;
      const pw = (w / GROUND_WIDTH) * MAP_RES;
      const pd = (d / GROUND_DEPTH) * MAP_RES;
      bctx.fillRect(-pw * 0.5, -pd * 0.5, pw, pd);
      bctx.restore();
    };
    drawFootprint(34, 8, 58, 18, 'rgba(236, 232, 220, 0.72)');   // Alte Tribüne
    drawFootprint(-52, 8, 66, 22, 'rgba(240, 242, 236, 0.78)');  // ATLANTIC Hotel
    drawFootprint(0, 0, 7.5, 6.0, '#e2c577');                     // Commentator Tower (gold accent)

    // 6. Real-today (2025/2026) Galopprennbahn site overlays (subtle cartographic markers)
    const drawWorldRect = (wx, wz, w, d, rotRad, fill, stroke = null) => {
      bctx.save();
      bctx.translate(worldToMapX(wx), worldToMapY(wz));
      bctx.rotate(-rotRad);
      const pw = (w / GROUND_WIDTH) * MAP_RES;
      const pd = (d / GROUND_DEPTH) * MAP_RES;
      if (fill) {
        bctx.fillStyle = fill;
        bctx.fillRect(-pw * 0.5, -pd * 0.5, pw, pd);
      }
      if (stroke) {
        bctx.strokeStyle = stroke;
        bctx.lineWidth = 1.4;
        bctx.strokeRect(-pw * 0.5, -pd * 0.5, pw, pd);
      }
      bctx.restore();
    };
    drawWorldRect(-244.2, -76.0, 9, 76, -0.183, 'rgba(222, 234, 228, 0.65)');                       // Bremer Golf-Point Driving Range
    drawWorldRect(168.0, -96.0, 14, 9, -0.18, 'rgba(66, 166, 98, 0.65)', 'rgba(235, 222, 168, 0.7)'); // GaloppGarten Soccercourt
    drawWorldRect(183.5, -104.0, 8, 3, -0.18, 'rgba(224, 174, 72, 0.85)');                           // GaloppGarten Zirkuswagen
    drawWorldRect(315.0, 29.0, 38, 22, -0.26, 'rgba(116, 134, 78, 0.48)', 'rgba(182, 198, 136, 0.55)'); // Draußenschule Schulgarten
    drawWorldRect(378.0, 91.0, 9, 6, -0.52, 'rgba(218, 184, 128, 0.78)');                            // Draußenschule Cabin
    drawWorldRect(473.5, 78.5, 9, 2.8, 0, 'rgba(214, 182, 130, 0.82)');                              // Ostsee Wooden Jetty
    drawWorldRect(408.0, -46.0, 18, 12, 0.24, 'rgba(196, 152, 82, 0.40)', 'rgba(232, 192, 112, 0.65)'); // BogenErfahrung
    drawWorldRect(-255.0, 162.0, 11, 7.5, 0.18, 'rgba(214, 192, 142, 0.62)');                        // Kinderspielplatz
    drawWorldRect(-376.0, -180.0, 30, 62, 0, 'rgba(220, 206, 168, 0.45)', 'rgba(240, 236, 224, 0.65)'); // Dressage Arena
  }

  drawBaseVectors(null);
  const orthoImg = new Image();
  orthoImg.onload = () => drawBaseVectors(orthoImg);
  orthoImg.src = './assets/geodata/site-orthophoto-2025-hd.jpg';

  let zoomedOut = false;
  let currentSpanMeters = 275;
  let lastUpdateMs = 0;
  let lastLabel = '';

  // Pre-cached radial gradients for zero per-frame allocations
  const halfW = canvas.width * 0.5;
  const halfH = canvas.height * 0.5;
  const vigGrad = ctx.createRadialGradient(halfW, halfH, canvas.width * 0.28, halfW, halfH, canvas.width * 0.54);
  vigGrad.addColorStop(0, 'rgba(8, 12, 10, 0)');
  vigGrad.addColorStop(1, 'rgba(8, 12, 10, 0.55)');

  const makeFovGrad = (rgb) => {
    const g = ctx.createRadialGradient(0, 0, 2 * dpr, 0, 0, 38 * dpr);
    g.addColorStop(0, `rgba(${rgb}, ${rgb === '217, 33, 60' ? '0.52' : '0.44'})`);
    g.addColorStop(1, `rgba(${rgb}, 0.0)`);
    return g;
  };
  const fovGradBus = makeFovGrad('217, 33, 60');
  const fovGradBike = makeFovGrad('79, 209, 197');
  const fovGradFoot = makeFovGrad('228, 200, 126');

  function nearestLandmark(wx, wz) {
    let best = 'Galopprennbahn Bremen';
    let bestD = Infinity;
    for (const lm of LANDMARKS) {
      const d = Math.hypot(wx - lm.pos[0], wz - lm.pos[1]);
      if (d < lm.radius && d < bestD) {
        bestD = d;
        best = lm.name;
      }
    }
    return best;
  }

  function update(arg0, arg1, arg2, arg3 = null, arg4 = null) {
    let wx;
    let wz;
    let lookYawRad;
    let markers;
    let options;
    if (arg0 && typeof arg0 === 'object') {
      wx = arg0.x ?? 0;
      wz = arg0.z ?? 0;
      lookYawRad = arg1 ?? 0;
      markers = Array.isArray(arg2) ? arg2 : [];
      options = arg3 && typeof arg3 === 'object' ? arg3 : {};
    } else {
      wx = arg0 ?? 0;
      wz = arg1 ?? 0;
      lookYawRad = arg2 ?? 0;
      markers = Array.isArray(arg3) ? arg3 : [];
      options = arg4 && typeof arg4 === 'object' ? arg4 : {};
    }
    const isBikeMode = options.playerMode === 'bike';
    const isBusMode = options.playerMode === 'bus';

    const W = canvas.width;
    const H = canvas.height;
    const cx = W * 0.5;
    const cy = H * 0.5;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const dtSec = lastUpdateMs > 0 ? Math.min(0.1, Math.max(0, (nowMs - lastUpdateMs) * 0.001)) : 0.016;
    lastUpdateMs = nowMs;
    const targetSpan = zoomedOut ? 680 : 275;
    currentSpanMeters += (targetSpan - currentSpanMeters) * (1 - Math.exp(-12 * dtSec));
    if (Math.abs(targetSpan - currentSpanMeters) < 0.25) currentSpanMeters = targetSpan;
    const spanMeters = currentSpanMeters;
    const pxPerM = W / spanMeters;

    // Conformal 1:1 metric crop (compensates GROUND_WIDTH vs GROUND_DEPTH aspect on baseCanvas)
    const srcSpanPxX = (spanMeters / GROUND_WIDTH) * MAP_RES;
    const srcSpanPxY = (spanMeters / GROUND_DEPTH) * MAP_RES;
    const mx = worldToMapX(wx);
    const my = worldToMapY(wz);

    ctx.clearRect(0, 0, W, H);
    ctx.save();
    ctx.fillStyle = '#0d1311';
    ctx.fillRect(0, 0, W, H);
    // Draw cropped north-up georeferenced region centered cleanly on player (clamped safely to baseCanvas)
    const sx0 = mx - srcSpanPxX * 0.5;
    const sy0 = my - srcSpanPxY * 0.5;
    const csx = Math.max(0, sx0);
    const csy = Math.max(0, sy0);
    const cex = Math.min(MAP_RES, sx0 + srcSpanPxX);
    const cey = Math.min(MAP_RES, sy0 + srcSpanPxY);
    if (cex > csx && cey > csy) {
      const csw = cex - csx;
      const csh = cey - csy;
      ctx.drawImage(
        baseCanvas,
        csx,
        csy,
        csw,
        csh,
        ((csx - sx0) / srcSpanPxX) * W,
        ((csy - sy0) / srcSpanPxY) * H,
        (csw / srcSpanPxX) * W,
        (csh / srcSpanPxY) * H
      );
    }

    // Subtle edge vignette inside the map frame
    ctx.fillStyle = vigGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle calibrated metric range ring around player (50 m close-up / 150 m overview)
    const scaleMeters = spanMeters > 460 ? 150 : 50;
    const ringRadiusPx = scaleMeters * pxPerM;
    if (ringRadiusPx > 14 * dpr && ringRadiusPx < cx - 6 * dpr) {
      ctx.beginPath();
      ctx.arc(cx, cy, ringRadiusPx, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(217, 190, 120, 0.16)';
      ctx.lineWidth = 0.9 * dpr;
      ctx.stroke();
    }

    // Draw subtle live pins for Bremen NPCs (emerald), bikes (cyan-teal),
    // Field Archive landmarks (gold), and active quest beacon (pulsing warm-gold halo)
    if (markers && markers.length) {
      const pulsePhase = (nowMs * 0.0016) % 1;
      const questMarkers = [];

      for (const mk of markers) {
        if (!mk) continue;
        if (mk.kind === 'quest') {
          questMarkers.push(mk);
          continue;
        }
        if (mk.kind === 'bike' && mk.active) continue;
        if (mk.kind === 'bus' && mk.active) continue;
        const dx = (mk.x - wx) * pxPerM;
        const dy = (mk.z - wz) * pxPerM;
        if (Math.abs(dx) > cx - 8 * dpr || Math.abs(dy) > cy - 8 * dpr) continue;
        const px = cx + dx;
        const py = cy + dy;
        ctx.beginPath();
        if (mk.kind === 'bus') {
          // Live moving BSAG Bremen Line 25 crimson bus capsule!
          ctx.save();
          ctx.translate(px, py);
          const bAngle = Math.atan2(Math.cos(mk.yaw || 0), Math.sin(mk.yaw || 0));
          ctx.rotate(bAngle);
          ctx.fillStyle = '#d9213c';
          ctx.strokeStyle = '#f8f6f0';
          ctx.lineWidth = 1.2 * dpr;
          const bw = 9.5 * dpr;
          const bh = 4.2 * dpr;
          ctx.fillRect(-bw * 0.5, -bh * 0.5, bw, bh);
          ctx.strokeRect(-bw * 0.5, -bh * 0.5, bw, bh);
          ctx.restore();
          continue;
        } else if (mk.kind === 'bus_stop') {
          // Official German yellow/green circular "H" bus stop pin!
          ctx.fillStyle = '#f2c724';
          ctx.arc(px, py, 3.3 * dpr, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#1b7a3d';
          ctx.lineWidth = 1.4 * dpr;
          ctx.stroke();
          continue;
        } else if (mk.kind === 'npc') {
          ctx.fillStyle = mk.done ? 'rgba(92, 204, 142, 0.55)' : '#25c46e';
          ctx.arc(px, py, (mk.done ? 2.6 : 3.4) * dpr, 0, Math.PI * 2);
          ctx.fill();
        } else if (mk.kind === 'bike') {
          ctx.fillStyle = '#4fd1c5';
          ctx.arc(px, py, 3.2 * dpr, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillStyle = mk.done ? 'rgba(217, 190, 120, 0.42)' : '#e6c56c';
          const r = (mk.done ? 2.8 : 3.8) * dpr;
          ctx.moveTo(px, py - r);
          ctx.lineTo(px + r, py);
          ctx.lineTo(px, py + r);
          ctx.lineTo(px - r, py);
          ctx.closePath();
          ctx.fill();
        }
        ctx.strokeStyle = 'rgba(6, 10, 8, 0.85)';
        ctx.lineWidth = 1.1 * dpr;
        ctx.stroke();
      }

      // Render active quest marker(s) on top with pulsing warm-gold halo rings
      const maxEdge = cx - 10 * dpr;
      for (const mk of questMarkers) {
        let dx = (mk.x - wx) * pxPerM;
        let dy = (mk.z - wz) * pxPerM;
        const maxComp = Math.max(Math.abs(dx), Math.abs(dy));
        if (maxComp > maxEdge && maxComp > 0.001) {
          const scale = maxEdge / maxComp;
          dx *= scale;
          dy *= scale;
        }
        const px = cx + dx;
        const py = cy + dy;

        // Expanding outer warm-gold pulse halo
        const outerR = (5.0 + pulsePhase * 9.0) * dpr;
        const outerAlpha = (1 - pulsePhase) * 0.72;
        ctx.beginPath();
        ctx.arc(px, py, outerR, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(217, 190, 120, ${outerAlpha.toFixed(3)})`;
        ctx.lineWidth = 1.6 * dpr;
        ctx.stroke();

        // Steady inner warm-gold beacon ring
        const innerR = (4.8 + Math.sin(nowMs * 0.005) * 0.8) * dpr;
        ctx.beginPath();
        ctx.arc(px, py, innerR, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(217, 190, 120, 0.22)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(217, 190, 120, 0.92)';
        ctx.lineWidth = 1.4 * dpr;
        ctx.stroke();

        // Crisp warm-gold core dot
        ctx.beginPath();
        ctx.arc(px, py, 2.1 * dpr, 0, Math.PI * 2);
        ctx.fillStyle = '#f3d88b';
        ctx.fill();
      }
    }

    // Forward direction on north-up map:
    // In Three.js, yaw=0 looks along -Z (North = map -Y); yaw=+PI/2 looks along -X (West = map -X)
    const dirX = -Math.sin(lookYawRad);
    const dirY = -Math.cos(lookYawRad);
    const headingAngle = Math.atan2(dirY, dirX);

    // Translucent sunlit-gold (foot) or cyan-teal (bike) FOV viewing wedge
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(headingAngle);
    ctx.fillStyle = isBusMode ? fovGradBus : isBikeMode ? fovGradBike : fovGradFoot;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 38 * dpr, -0.44, 0.44);
    ctx.closePath();
    ctx.fill();

    // Crisp directional player chevron (BSAG crimson on bus, cyan-teal on bike, warm white on foot)
    ctx.fillStyle = isBusMode ? '#ff3b56' : isBikeMode ? '#4fd1c5' : '#f6f3ea';
    ctx.strokeStyle = 'rgba(10, 14, 12, 0.85)';
    ctx.lineWidth = 1.6 * dpr;
    ctx.beginPath();
    ctx.moveTo(7.5 * dpr, 0);
    ctx.lineTo(-5.2 * dpr, -4.6 * dpr);
    ctx.lineTo(-2.6 * dpr, 0);
    ctx.lineTo(-5.2 * dpr, 4.6 * dpr);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Cardinal compass perimeter ticks & quiet North indicator at top-center
    ctx.strokeStyle = 'rgba(217, 190, 120, 0.46)';
    ctx.lineWidth = 1.0 * dpr;
    ctx.beginPath();
    ctx.moveTo(cx, 1.5 * dpr);
    ctx.lineTo(cx, 4.5 * dpr);
    ctx.moveTo(cx, H - 1.5 * dpr);
    ctx.lineTo(cx, H - 4.5 * dpr);
    ctx.moveTo(1.5 * dpr, cy);
    ctx.lineTo(4.5 * dpr, cy);
    ctx.moveTo(W - 1.5 * dpr, cy);
    ctx.lineTo(W - 4.5 * dpr, cy);
    ctx.stroke();

    ctx.font = `500 ${Math.round(10 * dpr)}px Moderat, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.strokeStyle = 'rgba(6, 10, 8, 0.85)';
    ctx.lineWidth = 2.4 * dpr;
    ctx.strokeText('N', cx, 14.5 * dpr);
    ctx.fillStyle = 'rgba(242, 239, 231, 0.84)';
    ctx.fillText('N', cx, 14.5 * dpr);

    // Calibrated lower-left metric scale bar (50 m close-up / 150 m overview)
    const barX = 10 * dpr;
    const barY = H - 10 * dpr;
    const barW = ringRadiusPx;
    const tickH = 3.2 * dpr;
    ctx.lineCap = 'butt';
    ctx.strokeStyle = 'rgba(6, 10, 8, 0.86)';
    ctx.lineWidth = 2.8 * dpr;
    ctx.beginPath();
    ctx.moveTo(barX, barY - tickH);
    ctx.lineTo(barX, barY);
    ctx.lineTo(barX + barW, barY);
    ctx.lineTo(barX + barW, barY - tickH);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(242, 239, 231, 0.86)';
    ctx.lineWidth = 1.15 * dpr;
    ctx.beginPath();
    ctx.moveTo(barX, barY - tickH);
    ctx.lineTo(barX, barY);
    ctx.lineTo(barX + barW, barY);
    ctx.lineTo(barX + barW, barY - tickH);
    ctx.stroke();

    const scaleText = `${scaleMeters} m`;
    ctx.font = `500 ${Math.round(8.5 * dpr)}px Moderat, system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.strokeStyle = 'rgba(6, 10, 8, 0.88)';
    ctx.lineWidth = 2.4 * dpr;
    ctx.strokeText(scaleText, barX, barY - 5 * dpr);
    ctx.fillStyle = 'rgba(217, 190, 120, 0.92)';
    ctx.fillText(scaleText, barX, barY - 5 * dpr);
    ctx.restore();

    if (locationLabelEl) {
      const nextLabel = nearestLandmark(wx, wz);
      if (nextLabel !== lastLabel) {
        locationLabelEl.textContent = nextLabel;
        lastLabel = nextLabel;
      }
    }
  }

  return {
    update,
    toggleZoom: () => {
      zoomedOut = !zoomedOut;
      canvas.parentElement?.classList.toggle('is-zoomed-out', zoomedOut);
    },
  };
}
