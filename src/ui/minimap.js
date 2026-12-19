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
    { name: 'Totalisator & Eventzelt', pos: towerToWorld(108, 22), radius: 42 },
    { name: 'Stallungen & Führmaschinen', pos: towerToWorld(-124, 48), radius: 48 },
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
  let lastLabel = '';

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

    const W = canvas.width;
    const H = canvas.height;
    const cx = W * 0.5;
    const cy = H * 0.5;
    const spanMeters = zoomedOut ? 680 : 275;
    const srcSpanPx = (spanMeters / GROUND_WIDTH) * MAP_RES;
    const mx = worldToMapX(wx);
    const my = worldToMapY(wz);

    ctx.clearRect(0, 0, W, H);
    ctx.save();
    // Draw cropped north-up georeferenced region centered cleanly on player
    ctx.drawImage(
      baseCanvas,
      mx - srcSpanPx * 0.5,
      my - srcSpanPx * 0.5,
      srcSpanPx,
      srcSpanPx,
      0,
      0,
      W,
      H
    );

    // Subtle edge vignette inside the map frame
    const vig = ctx.createRadialGradient(cx, cy, W * 0.28, cx, cy, W * 0.54);
    vig.addColorStop(0, 'rgba(8, 12, 10, 0)');
    vig.addColorStop(1, 'rgba(8, 12, 10, 0.55)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, W, H);

    // Draw subtle live pins for Bremen NPCs (emerald), bikes (cyan-teal),
    // Field Archive landmarks (gold), and active quest beacon (pulsing warm-gold halo)
    if (markers && markers.length) {
      const pxPerM = W / spanMeters;
      const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const pulsePhase = (nowMs * 0.0016) % 1;
      const questMarkers = [];

      for (const mk of markers) {
        if (!mk) continue;
        if (mk.kind === 'quest') {
          questMarkers.push(mk);
          continue;
        }
        if (mk.kind === 'bike' && mk.active) continue;
        const dx = (mk.x - wx) * pxPerM;
        const dy = (mk.z - wz) * pxPerM;
        if (Math.abs(dx) > cx - 8 * dpr || Math.abs(dy) > cy - 8 * dpr) continue;
        const px = cx + dx;
        const py = cy + dy;
        ctx.beginPath();
        if (mk.kind === 'npc') {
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
    const fovGrad = ctx.createRadialGradient(0, 0, 2 * dpr, 0, 0, 38 * dpr);
    if (isBikeMode) {
      fovGrad.addColorStop(0, 'rgba(79, 209, 197, 0.44)');
      fovGrad.addColorStop(1, 'rgba(79, 209, 197, 0.0)');
    } else {
      fovGrad.addColorStop(0, 'rgba(228, 200, 126, 0.44)');
      fovGrad.addColorStop(1, 'rgba(228, 200, 126, 0.0)');
    }
    ctx.fillStyle = fovGrad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, 38 * dpr, -0.44, 0.44);
    ctx.closePath();
    ctx.fill();

    // Crisp directional player chevron (cyan-teal on bike, warm white on foot)
    ctx.fillStyle = isBikeMode ? '#4fd1c5' : '#f6f3ea';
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

    // Quiet North indicator at top-center
    ctx.fillStyle = 'rgba(242, 239, 231, 0.78)';
    ctx.font = `500 ${Math.round(10 * dpr)}px Moderat, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.fillText('N', cx, 14 * dpr);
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
    },
  };
}
