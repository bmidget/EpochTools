/*
 * Stage Studio — live 2.5D "papercraft" preview.
 *
 * Everything on stage is a die-cut cardboard card standing in a perspective box, in the spirit of
 * Paper Mario: The Thousand-Year Door:
 *   - each cutout is 1..n cards slotted together along their centre line (the `cards` range),
 *     fanned by `cardSpread`; single cards stand on a small slotted cardboard foot;
 *   - cards have visible corrugated thickness, a plain kraft back (seen when a card turns away)
 *     and a fold crease at the `trunk` height where the flexible part bends in the wind;
 *   - the camera pans with the mouse (parallax is real perspective, not faked offsets);
 *   - the cursor pushes nearby foliage away on a springy, wobbly paper hinge.
 *
 * Geometry and data come from window.StageEngine (the same code the Node tests run).
 * Exposes window.StagePreview.create(canvas, hooks).
 */
(function () {
  'use strict';
  var E = window.StageEngine;

  // Camera / world constants (world units; 1 unit ≈ 1 m) — shared with the engine's exclusion zones.
  var CAMERA = E.stageCamera();
  var CAM_Z = CAMERA.z;     // camera distance in front of the action lane (z = 0)
  var CAM_Y = CAMERA.y;     // camera height above the floor
  var VIEW_UNITS = CAMERA.viewUnits; // visible width at the action lane
  var HORIZON = 0.42;       // horizon height as a fraction of the canvas
  var PAN_UNITS = 1.8;      // max camera pan from the mouse
  var KRAFT = '#c89f70';
  var KRAFT_DARK = '#8d6a45';
  var KRAFT_EDGE = '#9c7650';

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }

  function biomeTheme(biomeId) {
    var id = String(biomeId || '');
    if (id.indexOf('desert') >= 0) return { sky: ['#f0a95e', '#fde6bd'], far: '#d99a5e', near: '#c27d46', floor: '#e0b274', floorFar: '#f0d3a2', style: 'mesa', sun: '#fff2c2', cliff: '#d49a5c' };
    if (id.indexOf('fire') >= 0 || id.indexOf('volcan') >= 0) return { sky: ['#2d1624', '#c2533a'], far: '#4d2c30', near: '#3a2226', floor: '#5b3b33', floorFar: '#7d4b3c', style: 'volcano', sun: '#ffb070', cliff: '#6a463c' };
    if (id.indexOf('tundra') >= 0 || id.indexOf('snow') >= 0 || id.indexOf('ice') >= 0) return { sky: ['#93bcd8', '#eef6fb'], far: '#cadced', near: '#a8c2d6', floor: '#dfe9f1', floorFar: '#f2f7fb', style: 'peaks', sun: '#ffffff', cliff: '#a9b9c9' };
    return { sky: ['#79c0e6', '#d9f0f7'], far: '#74a77f', near: '#53905c', floor: '#7fa656', floorFar: '#abc98b', style: 'rolling', sun: '#fff6c9', cliff: '#9c8b74' };
  }

  function makeCanvas(w, h) {
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.ceil(w));
    c.height = Math.max(1, Math.ceil(h));
    return c;
  }

  // Shared paper grain (alpha-coded speckle + fibres), used with source-atop.
  var grainCanvas = null;
  function grain() {
    if (grainCanvas) return grainCanvas;
    grainCanvas = makeCanvas(128, 128);
    var g = grainCanvas.getContext('2d');
    var rng = E.createRng('paper-grain');
    for (var i = 0; i < 900; i++) {
      var dark = rng.next() < 0.6;
      g.fillStyle = dark ? 'rgba(40,25,10,' + (0.05 + rng.next() * 0.1) + ')' : 'rgba(255,250,235,' + (0.05 + rng.next() * 0.12) + ')';
      g.fillRect(rng.next() * 128, rng.next() * 128, 1 + rng.next() * 1.5, 1 + rng.next() * 1.5);
    }
    g.lineWidth = 0.6;
    for (var j = 0; j < 40; j++) {
      g.strokeStyle = 'rgba(60,40,20,' + (0.05 + rng.next() * 0.06) + ')';
      var x = rng.next() * 128, y = rng.next() * 128, a = rng.next() * Math.PI;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * 8, y + Math.sin(a) * 8); g.stroke();
    }
    return grainCanvas;
  }

  // Generic slotted foot for single-card standees (kraft trapezoid with a slot notch).
  var footTex = null;
  function footTexture() {
    if (footTex) return footTex;
    var texH = 48, aspect = 2.6, pad = 2;
    var face = makeCanvas(aspect * texH + pad * 2, texH + pad * 2);
    var g = face.getContext('2d');
    function foot(ctx, fill) {
      ctx.beginPath();
      ctx.moveTo(pad, pad + texH);
      ctx.lineTo(pad + aspect * texH, pad + texH);
      ctx.lineTo(pad + aspect * texH * 0.86, pad + texH * 0.05);
      ctx.lineTo(pad + aspect * texH * 0.14, pad + texH * 0.05);
      ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
    }
    foot(g, KRAFT);
    g.fillStyle = 'rgba(60,40,20,0.55)';
    g.fillRect(pad + aspect * texH * 0.5 - 1.5, pad + texH * 0.05, 3, texH * 0.5);
    g.globalCompositeOperation = 'source-atop';
    g.fillStyle = g.createPattern(grain(), 'repeat'); g.fillRect(0, 0, face.width, face.height);
    var edge = makeCanvas(face.width, face.height);
    foot(edge.getContext('2d'), KRAFT_DARK);
    footTex = { face: face, back: face, edge: edge, pad: pad, texH: texH, aspect: aspect };
    return footTex;
  }

  function pathFromPolys(polys, toPx) {
    var p = new Path2D();
    for (var i = 0; i < polys.length; i++) {
      var poly = polys[i];
      if (!poly || poly.length < 2) continue;
      var a = toPx(poly[0]);
      p.moveTo(a[0], a[1]);
      for (var k = 1; k < poly.length; k++) { var b = toPx(poly[k]); p.lineTo(b[0], b[1]); }
      p.closePath();
    }
    return p;
  }

  /**
   * Bakes one card of a cutout into { face, back, edge } textures.
   * `tone` = { hue, sat, val } is the combined epoch + instance HSV; `look` is the resolved epoch look.
   */
  function bakeCutoutCard(cut, design, look, tone, cardIndex, cards, texH, seedKey) {
    var aspect = design.aspect;
    var pad = Math.ceil(texH * 0.09);
    var W = Math.ceil(aspect * texH) + pad * 2;
    var H = texH + pad * 2;
    var mirror = cardIndex % 2 === 1 ? -1 : 1;
    function toPx(pt) { return [pad + (pt[0] * mirror + aspect / 2) * texH, pad + (1 - pt[1]) * texH]; }
    var sil = look.silhouette || { mode: 'none', amount: 0 };
    var bodies = [];
    var paints = [];
    design.parts.forEach(function (part, i) {
      if (part.layer === 'body') bodies.push({ role: part.role, poly: E.applySilhouette(part.poly, sil.mode, sil.amount, seedKey + '|' + i) });
      else paints.push(part);
    });
    var silPath = pathFromPolys(bodies.map(function (b) { return b.poly; }), toPx);
    var ink = Math.max(1.2, texH * 0.011);
    var palette = E.cutoutPalette(cut);
    var isRock = String(cut.kind) === 'rock';
    var tint = isRock ? look.rockTint : look.plantTint;
    var colorCache = {};
    function col(role) {
      if (colorCache[role]) return colorCache[role];
      var base = role === 'ink' ? '#2a2018' : palette[role] || palette.main;
      var neutral = role === 'ink' || role === 'white' || role === 'blush';
      var c = E.shadeColor(base, neutral ? '#ffffff' : tint, neutral ? 0 : tone.hue, neutral ? 1 : tone.sat, neutral ? 1 : tone.val);
      colorCache[role] = c;
      return c;
    }
    function silhouette(ctx, fill) {
      ctx.save();
      ctx.lineJoin = 'round'; ctx.lineCap = 'round';
      ctx.lineWidth = ink * 2; ctx.strokeStyle = fill; ctx.fillStyle = fill;
      ctx.stroke(silPath); ctx.fill(silPath);
      ctx.restore();
    }

    // ---- face ----
    var face = makeCanvas(W, H);
    var g = face.getContext('2d');
    var rim = look.rim || { color: '#000000', width: 0, emission: 0 };
    if (rim.emission > 0) {
      g.save();
      g.shadowColor = rim.color; g.shadowBlur = pad * 0.9 * Math.min(1.5, rim.emission);
      silhouette(g, rim.color);
      g.restore();
    }
    // ink outline of every body part, then the flat paint fills (internal outlines stay hidden)
    g.lineJoin = 'round'; g.lineCap = 'round';
    g.strokeStyle = col('ink'); g.lineWidth = ink * 2;
    g.stroke(silPath);
    bodies.forEach(function (b) {
      var p = pathFromPolys([b.poly], toPx);
      g.fillStyle = col(b.role); g.fill(p);
    });
    g.save();
    g.clip(silPath);
    paints.forEach(function (part) {
      if (part.poly) { g.fillStyle = col(part.role); g.fill(pathFromPolys([part.poly], toPx)); }
      else if (part.line) {
        g.strokeStyle = col(part.role); g.lineWidth = Math.max(1, (part.width || 0.01) * texH);
        g.beginPath();
        part.line.forEach(function (pt, k) { var q = toPx(pt); if (k === 0) g.moveTo(q[0], q[1]); else g.lineTo(q[0], q[1]); });
        g.stroke();
      }
    });
    if (palette.accentGlow) {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.35;
      paints.forEach(function (part) { if (part.role === 'accent' && part.poly) { g.fillStyle = col('accent'); g.fill(pathFromPolys([part.poly], toPx)); } });
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
    }
    // soft print shading: light from the top-left
    var shade = g.createLinearGradient(0, pad, W * 0.3, H - pad);
    shade.addColorStop(0, 'rgba(255,255,240,0.16)');
    shade.addColorStop(0.55, 'rgba(255,255,255,0)');
    shade.addColorStop(1, 'rgba(20,10,0,0.2)');
    g.fillStyle = shade; g.fillRect(0, 0, W, H);
    // overlays settle on rocks and trees; flowers and grass only get a light dusting
    var affinity = { rock: 1, tree: 1, bush: 0.8, grass: 0.45, flower: 0.15 }[String(cut.kind)];
    drawOverlay(g, look, silPath, W, H, pad, texH, seedKey, affinity === undefined ? 1 : affinity);
    g.fillStyle = g.createPattern(grain(), 'repeat');
    g.fillRect(0, 0, W, H);
    // slot connector: cards are cut halfway along the centre line so they slide into each other
    var cx = pad + aspect * texH / 2;
    g.lineWidth = Math.max(1.5, texH * 0.012);
    g.strokeStyle = 'rgba(25,15,5,0.65)';
    g.beginPath();
    if (cards > 1) {
      if (cardIndex % 2 === 0) { g.moveTo(cx, pad); g.lineTo(cx, pad + texH * 0.5); }
      else { g.moveTo(cx, pad + texH); g.lineTo(cx, pad + texH * 0.5); }
    } else { g.moveTo(cx, pad + texH); g.lineTo(cx, pad + texH * 0.88); }
    g.stroke();
    g.restore();
    // inner rim light along the outer silhouette only: mask minus the eroded mask
    if (rim.width * texH * 0.3 >= 0.8) drawInnerRim(g, silhouette, W, H, rim.width * texH * 0.3, rim.color);

    // ---- back ----
    // Slotted (multi-card) cutouts are printed on both sides like real craft kits: the back is the
    // same print, a touch darker. Single standees show plain kraft with fibres when turned away.
    var back = makeCanvas(W, H);
    var b2 = back.getContext('2d');
    if (cards > 1) {
      b2.drawImage(face, 0, 0);
      b2.globalCompositeOperation = 'source-atop';
      b2.fillStyle = 'rgba(20,12,4,0.14)';
      b2.fillRect(0, 0, W, H);
    } else {
      silhouette(b2, KRAFT);
      b2.save(); b2.clip(silPath);
      b2.globalCompositeOperation = 'source-atop';
      b2.strokeStyle = 'rgba(120,85,45,0.25)'; b2.lineWidth = 1;
      for (var y = pad; y < H; y += Math.max(3, texH * 0.03)) { b2.beginPath(); b2.moveTo(0, y); b2.lineTo(W, y + texH * 0.02); b2.stroke(); }
      b2.fillStyle = b2.createPattern(grain(), 'repeat'); b2.fillRect(0, 0, W, H);
      b2.strokeStyle = 'rgba(60,40,20,0.6)'; b2.lineWidth = Math.max(1.5, texH * 0.012);
      b2.beginPath(); b2.moveTo(cx, pad + texH); b2.lineTo(cx, pad + texH * 0.88); b2.stroke();
      b2.restore();
    }

    // ---- edge: corrugated thickness seen around the face ----
    var edge = makeCanvas(W, H);
    var e2 = edge.getContext('2d');
    silhouette(e2, KRAFT_EDGE);
    e2.save(); e2.globalCompositeOperation = 'source-atop';
    e2.fillStyle = 'rgba(70,45,20,0.35)';
    for (var x = 0; x < W; x += 3) e2.fillRect(x, 0, 1, H);
    e2.restore();

    return { face: face, back: back, edge: edge, pad: pad, texH: texH, aspect: aspect };
  }

  /** Paints a band of `width` px just inside the silhouette's outer edge (ignores internal part seams). */
  function drawInnerRim(g, silhouette, W, H, width, color) {
    var mask = makeCanvas(W, H);
    silhouette(mask.getContext('2d'), '#000');
    var eroded = makeCanvas(W, H);
    var e = eroded.getContext('2d');
    e.drawImage(mask, 0, 0);
    e.globalCompositeOperation = 'destination-in';
    // four axis-aligned shifts are plenty for a thin rim (half the cost of eight)
    e.drawImage(mask, width, 0); e.drawImage(mask, -width, 0);
    e.drawImage(mask, 0, width); e.drawImage(mask, 0, -width);
    var band = mask.getContext('2d');
    band.globalCompositeOperation = 'destination-out';
    band.drawImage(eroded, 0, 0);
    band.globalCompositeOperation = 'source-in';
    band.fillStyle = color;
    band.fillRect(0, 0, W, H);
    g.save();
    g.globalAlpha = 0.85;
    g.drawImage(mask, 0, 0);
    g.restore();
  }

  /** Epoch overlay printed on the card face (moss patches, snow caps, glowing circuit traces). */
  function drawOverlay(g, look, silPath, W, H, pad, texH, seedKey, affinity) {
    var ov = look.overlay || { type: 'none', amount: 0 };
    var amount = clamp((Number(ov.amount) || 0) * (affinity === undefined ? 1 : affinity), 0, 1);
    if (!amount || ov.type === 'none') return;
    var emission = Math.max(0, Number(look.overlayEmission) || 0);
    var rng = E.createRng('overlay|' + seedKey + '|' + ov.type);
    if (ov.type === 'snow' || ov.type === 'moss') {
      var color = ov.type === 'snow' ? look.snowColor : look.mossColor;
      // cap = silhouette minus itself shifted down → a band along every upward-facing edge
      var cap = makeCanvas(W, H);
      var c = cap.getContext('2d');
      c.fillStyle = color; c.fill(silPath);
      c.globalCompositeOperation = 'destination-out';
      c.translate(0, texH * (0.015 + 0.075 * amount));
      c.fill(silPath);
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalCompositeOperation = 'source-over';
      c.fillStyle = color;
      var drips = Math.round(6 + amount * 18);
      for (var i = 0; i < drips; i++) {
        var x = pad + rng.next() * (W - pad * 2);
        var y = pad + rng.next() * texH * 0.9;
        var r = texH * (ov.type === 'snow' ? 0.012 : 0.02) * (0.6 + rng.next());
        if (ov.type === 'moss' || rng.next() < amount) { c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill(); }
      }
      c.globalCompositeOperation = 'destination-in';
      c.fill(silPath);
      g.save();
      if (emission > 0) { g.shadowColor = color; g.shadowBlur = texH * 0.02 * emission; }
      g.globalAlpha = ov.type === 'moss' ? 0.85 : 0.95;
      g.drawImage(cap, 0, 0);
      g.restore();
      if (ov.type === 'moss') {
        g.fillStyle = 'rgba(20,40,10,0.25)';
        for (var k = 0; k < drips * 2; k++) { g.beginPath(); g.arc(pad + rng.next() * (W - pad * 2), pad + rng.next() * texH, texH * 0.006, 0, Math.PI * 2); g.fill(); }
      }
      return;
    }
    if (ov.type === 'circuits') {
      var traces = Math.round(3 + amount * 14);
      var lw = Math.max(1, texH * 0.009);
      g.save();
      g.lineWidth = lw; g.lineJoin = 'miter'; g.strokeStyle = look.circuitColor; g.fillStyle = look.circuitColor;
      if (emission > 0) { g.shadowColor = look.circuitColor; g.shadowBlur = texH * 0.02 * emission; }
      for (var t = 0; t < traces; t++) {
        var px = pad + rng.next() * (W - pad * 2);
        var py = pad + rng.next() * texH;
        g.beginPath(); g.moveTo(px, py);
        var segs = 2 + Math.floor(rng.next() * 4);
        var dir = Math.floor(rng.next() * 8);
        for (var s = 0; s < segs; s++) {
          dir = (dir + (rng.next() < 0.5 ? 1 : 7)) % 8;
          if (dir % 2 === 1 && rng.next() < 0.5) dir = (dir + 1) % 8;
          var len = texH * (0.04 + rng.next() * 0.1);
          px += Math.cos(dir * Math.PI / 4) * len; py += Math.sin(dir * Math.PI / 4) * len;
          g.lineTo(px, py);
        }
        g.stroke();
        g.beginPath(); g.arc(px, py, lw * 1.8, 0, Math.PI * 2); g.fill();
      }
      g.restore();
    }
  }

  /** Card textures for a placed sprite (image or rendered rig): face = the art, edge/back from its alpha. */
  function bakeSpriteCard(img) {
    var W = img.width, H = img.height;
    var edge = makeCanvas(W, H);
    var e = edge.getContext('2d');
    e.drawImage(img, 0, 0); e.globalCompositeOperation = 'source-in'; e.fillStyle = KRAFT_EDGE; e.fillRect(0, 0, W, H);
    var back = makeCanvas(W, H);
    var b = back.getContext('2d');
    b.drawImage(img, 0, 0); b.globalCompositeOperation = 'source-in'; b.fillStyle = KRAFT; b.fillRect(0, 0, W, H);
    b.globalCompositeOperation = 'source-atop'; b.fillStyle = b.createPattern(grain(), 'repeat'); b.fillRect(0, 0, W, H);
    return { face: img, back: back, edge: edge, pad: 0, texH: H, aspect: W / H };
  }

  /** Crops transparent margins so sprites stand on the floor. */
  function trimImage(img) {
    var c = makeCanvas(img.naturalWidth || img.width, img.naturalHeight || img.height);
    var g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    var data;
    try { data = g.getImageData(0, 0, c.width, c.height).data; } catch (err) { return c; }
    var minX = c.width, minY = c.height, maxX = -1, maxY = -1;
    for (var y = 0; y < c.height; y++) {
      for (var x = 0; x < c.width; x++) {
        if (data[(y * c.width + x) * 4 + 3] > 8) {
          if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return c;
    var out = makeCanvas(maxX - minX + 1, maxY - minY + 1);
    out.getContext('2d').drawImage(c, minX, minY, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }

  /**
   * Seamless top-down floor tile (world-space). One tile covers 6 × scale units; detail adds the
   * painted bits (blades, pebbles, ripples, sparkles…). Colours follow the epoch look.
   */
  function buildFloorTile(floor, look, biomeId) {
    var T = 512;
    var units = 6 * (floor.scale || 1);
    var ppu = T / units;
    var c = makeCanvas(T, T);
    var g = c.getContext('2d');
    var tex = floor.texture;
    var tint = tex === 'grass' || tex === 'dirt' ? look.plantTint : tex === 'stone' || tex === 'cobble' || tex === 'boards' ? look.rockTint : '#FFFFFF';
    function shade(hex) { return E.shadeColor(hex, tint, Number(look.hueShift) || 0, isFinite(look.saturation) ? look.saturation : 1, isFinite(look.value) ? look.value : 1); }
    var base = shade(floor.color), accent = shade(floor.accent);
    var detail = clamp(Number(floor.detail), 0, 1);
    var rng = E.createRng('floor|' + biomeId + '|' + tex);
    g.fillStyle = base; g.fillRect(0, 0, T, T);
    // draws fn(x, y) at every wrapped copy that touches the tile
    function wrap(x, y, r, fn) {
      for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) {
        var px = x + dx * T, py = y + dy * T;
        if (px + r < 0 || px - r > T || py + r < 0 || py - r > T) continue;
        fn(px, py);
      }
    }
    function blotches(n, colA, colB, rMin, rMax, alpha) {
      for (var i = 0; i < n; i++) {
        var x = rng.next() * T, y = rng.next() * T, r = rMin + rng.next() * (rMax - rMin);
        g.fillStyle = rng.next() < 0.5 ? colA : colB; g.globalAlpha = alpha;
        wrap(x, y, r, function (px, py) { g.beginPath(); g.ellipse(px, py, r, r * 0.7, 0, 0, Math.PI * 2); g.fill(); });
      }
      g.globalAlpha = 1;
    }
    var light = E.mixColor(base, '#FFFFFF', 0.25), dark = E.mixColor(base, '#000000', 0.22);
    blotches(18, light, dark, 30, 70, 0.18);
    if (tex === 'grass') {
      var blades = Math.round(2600 * detail);
      g.lineCap = 'round';
      for (var i = 0; i < blades; i++) {
        var x = rng.next() * T, y = rng.next() * T, len = 5 + rng.next() * 7;
        var col = rng.next() < 0.45 ? accent : rng.next() < 0.5 ? light : dark;
        var lean = rng.signed() * 2.5;
        g.strokeStyle = col; g.lineWidth = 1.6;
        wrap(x, y, len, function (px, py) { g.beginPath(); g.moveTo(px, py); g.lineTo(px + lean, py - len); g.stroke(); });
      }
      var flowers = Math.round(14 * detail);
      var cols = ['#FFFFFF', '#FFE066', '#FF9EC4', '#C9A0FF'];
      for (var k = 0; k < flowers; k++) {
        var fx = rng.next() * T, fy = rng.next() * T, fc = shade(cols[Math.floor(rng.next() * cols.length)]);
        wrap(fx, fy, 6, function (px, py) {
          g.fillStyle = fc;
          for (var q = 0; q < 5; q++) { var a = q / 5 * Math.PI * 2; g.beginPath(); g.arc(px + Math.cos(a) * 2, py + Math.sin(a) * 2, 1.5, 0, Math.PI * 2); g.fill(); }
          g.fillStyle = '#FFD23F'; g.beginPath(); g.arc(px, py, 1.2, 0, Math.PI * 2); g.fill();
        });
      }
    } else if (tex === 'dirt' || tex === 'ash') {
      var specks = Math.round(1800 * detail);
      for (var i2 = 0; i2 < specks; i2++) {
        var sx = rng.next() * T, syy = rng.next() * T;
        g.fillStyle = rng.next() < 0.5 ? dark : light;
        g.fillRect(sx, syy, 2, 2);
      }
      var pebbles = Math.round(60 * detail);
      for (var p2 = 0; p2 < pebbles; p2++) {
        var px0 = rng.next() * T, py0 = rng.next() * T, pr = 3 + rng.next() * 6;
        wrap(px0, py0, pr, function (px, py) {
          g.fillStyle = tex === 'ash' ? dark : accent; g.beginPath(); g.ellipse(px, py, pr, pr * 0.7, 0, 0, Math.PI * 2); g.fill();
          g.strokeStyle = 'rgba(40,25,10,0.45)'; g.lineWidth = 1; g.stroke();
        });
      }
      if (tex === 'ash') {
        g.strokeStyle = accent; g.lineWidth = 2; g.shadowColor = accent; g.shadowBlur = 6;
        for (var cr = 0; cr < Math.round(14 * detail); cr++) {
          var cx = rng.next() * T, cy = rng.next() * T;
          g.beginPath(); g.moveTo(cx, cy);
          for (var st = 0; st < 5; st++) { cx += rng.signed() * 30; cy += rng.signed() * 30; g.lineTo(cx, cy); }
          g.stroke();
        }
        g.shadowBlur = 0;
      }
    } else if (tex === 'sand') {
      g.strokeStyle = accent; g.lineWidth = 2; g.globalAlpha = 0.55;
      var rows = Math.round(10 + 14 * detail);
      for (var r = 0; r < rows; r++) {
        var yy = (r + 0.5) * T / rows;
        g.beginPath();
        for (var xx = 0; xx <= T; xx += 8) g.lineTo(xx, yy + Math.sin((xx / T) * Math.PI * 4 + r) * 6);
        g.stroke();
      }
      g.globalAlpha = 1;
      for (var sp = 0; sp < 900 * detail; sp++) { g.fillStyle = rng.next() < 0.5 ? dark : light; g.fillRect(rng.next() * T, rng.next() * T, 2, 2); }
    } else if (tex === 'snow') {
      blotches(30, accent, '#FFFFFF', 20, 50, 0.25);
      for (var sn = 0; sn < 260 * detail; sn++) {
        var snx = rng.next() * T, sny = rng.next() * T;
        g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 1.2;
        g.beginPath(); g.moveTo(snx - 3, sny); g.lineTo(snx + 3, sny); g.moveTo(snx, sny - 3); g.lineTo(snx, sny + 3); g.stroke();
      }
    } else if (tex === 'stone' || tex === 'cobble') {
      var cell = tex === 'stone' ? ppu * 0.9 : ppu * 0.4;
      var n = Math.max(2, Math.round(T / cell));
      var cs = T / n;
      g.fillStyle = accent; g.fillRect(0, 0, T, T);
      for (var gy = 0; gy < n; gy++) {
        for (var gx = 0; gx < n; gx++) {
          var ox = (gy % 2) * cs * 0.5;
          var cxx = gx * cs + cs / 2 + ox + rng.signed() * cs * 0.06, cyy = gy * cs + cs / 2 + rng.signed() * cs * 0.06;
          var col2 = E.mixColor(base, rng.next() < 0.5 ? '#FFFFFF' : '#000000', rng.next() * 0.15);
          var rot = rng.next();
          wrap(cxx, cyy, cs, function (px, py) {
            g.fillStyle = col2;
            g.beginPath();
            if (tex === 'cobble') g.ellipse(px, py, cs * 0.44, cs * 0.4, rot, 0, Math.PI * 2);
            else if (g.roundRect) g.roundRect(px - cs * 0.45, py - cs * 0.44, cs * 0.9, cs * 0.88, cs * 0.12);
            else g.rect(px - cs * 0.45, py - cs * 0.44, cs * 0.9, cs * 0.88);
            g.fill();
            g.fillStyle = 'rgba(255,255,255,0.14)'; g.beginPath(); g.ellipse(px - cs * 0.12, py - cs * 0.12, cs * 0.2, cs * 0.12, 0, 0, Math.PI * 2); g.fill();
          });
        }
      }
    } else if (tex === 'boards') {
      var pw = Math.max(8, Math.round(ppu * 0.5));
      var planks = Math.max(2, Math.round(T / pw));
      var ph = T / planks;
      for (var b = 0; b < planks; b++) {
        g.fillStyle = E.mixColor(base, b % 2 ? '#000000' : '#FFFFFF', 0.06 + rng.next() * 0.06);
        g.fillRect(0, b * ph, T, ph);
        g.strokeStyle = 'rgba(60,35,15,0.55)'; g.lineWidth = 2;
        g.beginPath(); g.moveTo(0, b * ph); g.lineTo(T, b * ph); g.stroke();
        var seam = rng.next() * T;
        g.beginPath(); g.moveTo(seam, b * ph); g.lineTo(seam, (b + 1) * ph); g.stroke();
        g.strokeStyle = 'rgba(60,35,15,0.18)'; g.lineWidth = 1;
        for (var gr2 = 0; gr2 < 3 * detail + 1; gr2++) {
          var gy2 = b * ph + ph * (0.2 + 0.6 * rng.next());
          g.beginPath(); g.moveTo(0, gy2); g.bezierCurveTo(T * 0.3, gy2 + 3, T * 0.6, gy2 - 3, T, gy2); g.stroke();
        }
        g.fillStyle = 'rgba(40,25,10,0.6)';
        g.beginPath(); g.arc(seam + 6, b * ph + ph * 0.3, 1.6, 0, Math.PI * 2); g.arc(seam + 6, b * ph + ph * 0.7, 1.6, 0, Math.PI * 2); g.fill();
      }
    } else if (tex === 'checker') {
      var sq = Math.max(2, Math.round(units));
      var sz = T / sq;
      for (var cy2 = 0; cy2 < sq; cy2++) for (var cx2 = 0; cx2 < sq; cx2++) {
        if ((cx2 + cy2) % 2) { g.fillStyle = accent; g.fillRect(cx2 * sz, cy2 * sz, sz, sz); }
      }
    }
    // paper grain over everything
    g.globalAlpha = 0.55;
    g.fillStyle = g.createPattern(grain(), 'repeat');
    g.fillRect(0, 0, T, T);
    g.globalAlpha = 1;
    var avg = tex === 'checker' ? E.mixColor(base, accent, 0.5) : tex === 'stone' || tex === 'cobble' ? E.mixColor(base, accent, 0.3) : base;
    var rgb = E.hexToRgb(E.mixColor(avg, '#FFFFFF', 0.25));
    return { canvas: c, ppu: ppu, average: avg, haze: 'rgba(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ',0.9)' };
  }

  var imgCache = {};
  function loadImage(rel) {
    if (!imgCache[rel]) {
      imgCache[rel] = new Promise(function (resolve) {
        var img = new Image();
        img.onload = function () { resolve(img); };
        img.onerror = function () { resolve(null); };
        img.src = '/api/sprite?path=' + encodeURIComponent(rel);
      });
    }
    return imgCache[rel];
  }

  /** Rest pose of a puppet rig (same conventions as Combat Studio's arena) rendered to a canvas. */
  function renderRig(rig) {
    if (!rig || !rig.views || !rig.views.front) return Promise.resolve(null);
    var nodes = rig.views.front.nodes.filter(function (n) { return n.sprite; })
      .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    return Promise.all(nodes.map(function (n) { return loadImage(rig.spriteRoot + '/' + n.sprite + '.png'); })).then(function (imgs) {
      var minX = Infinity, maxX = -Infinity, minY = Infinity;
      nodes.forEach(function (n, i) {
        var img = imgs[i]; if (!img) return;
        var ax = (n.pivotX == null ? 0.5 : n.pivotX) * img.naturalWidth;
        var ay = (1 - (n.pivotY == null ? 0.5 : n.pivotY)) * img.naturalHeight;
        minX = Math.min(minX, n.x - ax); maxX = Math.max(maxX, n.x - ax + img.naturalWidth);
        minY = Math.min(minY, -n.y - ay);
      });
      if (!isFinite(minX)) return null;
      var c = makeCanvas(maxX - minX, -minY);
      var g = c.getContext('2d');
      g.translate(-minX, -minY);
      nodes.forEach(function (n, i) {
        var img = imgs[i]; if (!img) return;
        var ax = (n.pivotX == null ? 0.5 : n.pivotX) * img.naturalWidth;
        var ay = (1 - (n.pivotY == null ? 0.5 : n.pivotY)) * img.naturalHeight;
        g.drawImage(img, n.x - ax, -n.y - ay);
      });
      return { canvas: c, heightScale: c.height / (rig.height || 600) };
    });
  }

  // -------------------------------------------------------------------------------------------

  function create(canvas, hooks) {
    hooks = hooks || {};
    var ctx = canvas.getContext('2d');
    var S = {
      config: null, biome: '', epoch: '', seed: 'SEED_1',
      look: null, instances: [], byId: {}, cutouts: {}, designs: {},
      opts: { layers: { back: true, mid: true, ground: true, front: true }, showZones: true, keepClear: true, enemyCount: 1, showCast: true, windOn: true },
      props: [], cast: null, catalog: {}, propTex: {}, cutoutArt: {},
      mouse: { x: 0, y: 0, inside: false, vx: 0, lastX: 0 },
      cam: { x: 0 }, time: 0, last: 0, dyn: {}, tex: {}, highlight: null, placing: null, drag: null,
      drawables: [], layoutDirty: true, lookDirty: true, frames: 0, fps: 0, fpsT: 0, lookVersion: 0,
      W: 0, H: 0, dpr: 1, f: 1, cx: 0, horizon: 0, zones: [], selectedProp: null,
      geo: {}, setColors: {}, footprints: [], selectedPiece: null, pieceDrag: null,
    };

    function resize() {
      var dpr = window.devicePixelRatio || 1;
      var rect = canvas.getBoundingClientRect();
      var w = Math.max(320, Math.round(rect.width * dpr));
      var h = Math.max(200, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
      S.dpr = dpr; S.W = w; S.H = h;
      S.f = (w / VIEW_UNITS) * -CAM_Z;
      S.cx = w / 2; S.horizon = h * HORIZON;
    }

    function project(x, y, z) {
      var d = Math.max(0.3, z - CAM_Z);
      var k = S.f / d;
      return [S.cx + (x - S.cam.x) * k, S.horizon - (y - CAM_Y) * k, d];
    }

    /** Screen point → floor (y = 0) world point, or null above the horizon. */
    function unprojectFloor(sx, sy) {
      var dy = sy - S.horizon;
      if (dy <= 2) return null;
      var d = (CAM_Y * S.f) / dy;
      return { x: S.cam.x + ((sx - S.cx) * d) / S.f, z: d + CAM_Z };
    }

    // ------------------------------------------------------------------ data

    function regenerate() {
      S.layoutDirty = false;
      if (!S.config) { S.instances = []; return; }
      S.zones = E.arenaActionZones(S.opts.enemyCount);
      S.instances = E.generateLayerInstances(S.config, S.biome, S.seed, { exclusions: S.opts.keepClear ? S.zones : [] });
      S.footprints = [];
      biomePieces().forEach(function (piece) { S.footprints = S.footprints.concat(E.setPieceFootprints(piece)); });
      S.byId = {};
      S.instances.forEach(function (i) { S.byId[i.id] = i; });
    }

    function refreshLook() {
      S.lookDirty = false;
      S.look = S.config ? E.resolveEpochLook(S.config, S.biome, S.epoch) : null;
      refreshCutouts(true);
      S.tex = {};
      S.lookVersion++;
    }

    /** Re-indexes cutout definitions; drops designs / textures only when a definition changed. */
    function refreshCutouts(force) {
      var sig = JSON.stringify(S.config && S.config.cutouts || []);
      if (!force && sig === S.cutoutSig) return;
      S.cutoutSig = sig;
      S.cutouts = {};
      (S.config && S.config.cutouts || []).forEach(function (c) { S.cutouts[c.id] = c; });
      S.designs = {};
      S.tex = {};
    }

    /** Frees textures nobody drew for a while (seed / density changes leave old ones behind). */
    function pruneTextures() {
      // unused for 4 s *and* ~120 frames (a slow bake burst must not evict what it just baked)
      var now = S.last, frameNo = S.frameNo;
      function stale(t) { return t && t.usedAt !== undefined && now - t.usedAt > 4000 && frameNo - (t.usedFrame || 0) > 120; }
      Object.keys(S.tex).forEach(function (k) { if (stale(S.tex[k])) delete S.tex[k]; });
      Object.keys(S.geo).forEach(function (k) { if (stale(S.geo[k])) delete S.geo[k]; });
      if (Object.keys(S.setColors).length > 2000) S.setColors = {};
    }

    function designFor(cut) {
      var key = cut.id + '|' + cut.kind;
      if (!S.designs[key]) S.designs[key] = E.buildCardDesign(cut);
      return S.designs[key];
    }

    function toneFor(inst, k) {
      var look = S.look;
      // stacked layers: the ones further back are printed a little darker, which reads as depth
      var layerShade = inst && inst.form === 'stacked' ? 1 - 0.09 * (k || 0) : 1;
      return {
        hue: (Number(look.hueShift) || 0) + (inst ? inst.hueShift : 0),
        sat: (isFinite(look.saturation) ? look.saturation : 1) * (inst ? inst.saturation : 1),
        val: (isFinite(look.value) ? look.value : 1) * (inst ? inst.value : 1) * layerShade,
      };
    }

    function texSizeFor(height, z) {
      var px = (height * S.f) / Math.max(1, z - CAM_Z) * 1.15;
      return clamp(Math.ceil(px / 16) * 16, 48, 512);
    }

    function cardTexture(inst, k) {
      var cut = S.cutouts[inst.cutoutId];
      if (!cut || !S.look) return null;
      var texH = texSizeFor(inst.height, inst.z);
      var key = inst.id + '|' + k + '|' + inst.cutoutId + '|' + texH + '|' + inst.hueShift + '|' + inst.saturation + '|' + inst.value + '|' + inst.cards + '|' + inst.form;
      var t = S.tex[key];
      if (t) { t.usedAt = S.last; t.usedFrame = S.frameNo; return t; }
      var art = S.cutoutArt[cut.id];
      if (art) t = bakeSpriteCard(art);
      else {
        var b0 = performance.now();
        t = bakeCutoutCard(cut, designFor(cut), S.look, toneFor(inst, k), k, inst.form === 'stacked' ? 1 : inst.cards, texH, inst.id + '|' + k);
        S.bakes = (S.bakes || 0) + 1;
        S.bakeMs = (S.bakeMs || 0) + performance.now() - b0;
      }
      t.usedAt = S.last;
      t.usedFrame = S.frameNo;
      S.tex[key] = t;
      return t;
    }

    // ------------------------------------------------------------------ geometry

    /**
     * Builds the drawable pieces of one standee. Each card is split into halves when slotted (so
     * crossing cards sort correctly) or into vertical strips when it parts under the cursor
     * (stacked grass blocks), plus the slotted foot for single cards. Pieces sort by depth.
     *
     * o: { x, y, z, h, cards:[{yaw, tex, offset}], flipped, skew, trunk, hinge, twist, foot,
     *      rigid, small, bx, bz, strips?: [{ bx, bz }] }
     * bx / bz are tip displacements per unit height (x across the stage, z in depth).
     */
    function standeePieces(o) {
      var tiltRad = ((S.config && Number(S.config.cardTilt)) || 0) * Math.PI / 180;
      var cosT = Math.cos(tiltRad), sinT = Math.sin(tiltRad);
      var pieces = [];
      var trunk = clamp(o.trunk || 0, 0, 0.95);
      var hinge = o.hinge === undefined ? 1 : o.hinge;
      var vCuts;
      if (o.rigid) vCuts = [0, 1];
      else {
        vCuts = [0];
        if (trunk > 0.05) vCuts.push(trunk);
        var rest = 1 - (trunk > 0.05 ? trunk : 0);
        // a folded (hinged) panel is straight: one segment above the crease is enough
        if (!o.small && hinge < 0.95) vCuts.push(1 - rest * 0.5);
        vCuts.push(1);
      }
      function world(p, u, v) {
        var card = p.card;
        var uw = o.flipped ? -u : u;
        var prof = E.bendProfile(v, trunk, hinge);
        var bx = p.bx * o.h * prof, bz = p.bz * o.h * prof;
        var dx = bx + o.skew * o.h * v;
        var off = card.offset || 0;
        // cardboard rotates instead of stretching: as a hinged panel leans, its top comes down
        // (rubber, hinge 0, just shears)
        var rise = v * o.h;
        var lean2 = rise > 1e-6 ? (bx * bx + bz * bz) / (rise * rise) : 0;
        var ry = rise / Math.sqrt(1 + lean2 * hinge);
        return [o.x + card.ax * uw * o.h + dx - card.nx * off, (o.y || 0) + ry * cosT, o.z + card.az * uw * o.h + ry * sinT + bz - card.nz * off];
      }
      o.cards.forEach(function (card) {
        var yaw = (card.yaw + o.twist) * Math.PI / 180;
        card.ax = Math.cos(yaw); card.az = Math.sin(yaw);
        card.nx = Math.sin(yaw); card.nz = -Math.cos(yaw);
        var t = card.tex;
        if (!t) return;
        var half = t.aspect / 2;
        var ranges = [];
        if (o.strips && o.strips.length > 1) {
          var n = o.strips.length;
          for (var j = 0; j < n; j++) ranges.push([-half + (2 * half * j) / n, -half + (2 * half * (j + 1)) / n, o.strips[j]]);
        } else if (o.cards.length > 1 && !o.stacked) ranges = [[-half, 0, null], [0, half, null]];
        else ranges = [[-half, half, null]];
        ranges.forEach(function (ur) {
          var pc = { card: card, tex: t, u0: ur[0], u1: ur[1], bx: ur[2] ? ur[2].bx : o.bx, bz: ur[2] ? ur[2].bz : o.bz, world: world, vCuts: vCuts, backLayer: o.stacked && (card.offset || 0) > 0 };
          var mid = world(pc, (ur[0] + ur[1]) / 2, 0.5);
          var vx = S.cam.x - mid[0], vy = CAM_Y - mid[1], vz = CAM_Z - mid[2];
          pc.mid = mid; pc.nx = card.nx; pc.nz = card.nz;
          pc.facing = card.nx * vx + card.nz * vz > 0;
          pc.depth = Math.hypot(vx, vy, vz);
          pieces.push(pc);
        });
      });
      if (o.foot && o.cards.length === 1) {
        var ft = footTexture();
        var fw = Math.min(o.h * 0.5, 0.7), fh = Math.min(o.h * 0.14, 0.22);
        var fyaw = ((o.cards[0].yaw + o.twist + 90) * Math.PI) / 180;
        var footCard = { ax: Math.cos(fyaw), az: Math.sin(fyaw), nx: Math.sin(fyaw), nz: -Math.cos(fyaw) };
        // u is measured in foot-texture heights; scale so the foot's total width is fw
        var footWorld = function (p, u, v) {
          var uw = (u / ft.aspect) * fw;
          return [o.x + footCard.ax * uw, (o.y || 0) + v * fh, o.z + footCard.az * uw];
        };
        [[-ft.aspect / 2, 0], [0, ft.aspect / 2]].forEach(function (ur) {
          var pc = { card: footCard, tex: ft, u0: ur[0], u1: ur[1], bx: 0, bz: 0, world: footWorld, vCuts: [0, 1], foot: true, nx: footCard.nx, nz: footCard.nz };
          var mid = footWorld(pc, (ur[0] + ur[1]) / 2, 0.5);
          var vx = S.cam.x - mid[0], vy = CAM_Y - mid[1], vz = CAM_Z - mid[2];
          pc.mid = mid; pc.facing = footCard.nx * vx + footCard.nz * vz > 0; pc.depth = Math.hypot(vx, vy, vz);
          pieces.push(pc);
        });
      }
      pieces.sort(function (a, b) { return b.depth - a.depth; });
      return pieces;
    }

    /** Draws one card piece: thickness edge first, then the printed face (or kraft back). */
    function drawPiece(p, alpha, thickness) {
      var t = p.tex;
      var img = p.facing ? t.face : t.back;
      var sign = p.facing ? -1 : 1; // edge sits behind the visible side
      var m0 = project(p.mid[0], p.mid[1], p.mid[2]);
      var m1 = project(p.mid[0] + p.nx * thickness * sign, p.mid[1], p.mid[2] + p.nz * thickness * sign);
      var ex = m1[0] - m0[0], ey = m1[1] - m0[1];
      var aspect = t.aspect, pad = t.pad, texH = t.texH;
      ctx.globalAlpha = alpha;
      for (var s = 0; s < p.vCuts.length - 1; s++) {
        var v0 = p.vCuts[s], v1 = p.vCuts[s + 1];
        var A = p.world(p, p.u0, v0), B = p.world(p, p.u1, v0), C = p.world(p, p.u0, v1);
        var a = project(A[0], A[1], A[2]), b = project(B[0], B[1], B[2]), c = project(C[0], C[1], C[2]);
        var du = p.u1 - p.u0, dv = v1 - v0;
        var ta = (b[0] - a[0]) / du / texH, tb = (b[1] - a[1]) / du / texH;
        var tc = -(c[0] - a[0]) / dv / texH, td = -(c[1] - a[1]) / dv / texH;
        // texture pixel (0,0) ↔ card (u = -aspect/2 - pad/texH, v = 1 + pad/texH)
        var u00 = -aspect / 2 - pad / texH, v00 = 1 + pad / texH;
        var e0 = a[0] + ((u00 - p.u0) / du) * (b[0] - a[0]) + ((v00 - v0) / dv) * (c[0] - a[0]);
        var f0 = a[1] + ((u00 - p.u0) / du) * (b[1] - a[1]) + ((v00 - v0) / dv) * (c[1] - a[1]);
        // source rect (texture px), padded on the card's outer borders for glow / ink overhang
        var sx0 = pad + (p.u0 + aspect / 2) * texH - (p.u0 <= -aspect / 2 + 1e-6 ? pad : 0.5);
        var sx1 = pad + (p.u1 + aspect / 2) * texH + (p.u1 >= aspect / 2 - 1e-6 ? pad : 0.5);
        var sy0 = pad + (1 - v1) * texH - (v1 >= 1 ? pad : 0.75);
        var sy1 = pad + (1 - v0) * texH + (v0 <= 0 ? 0 : 0.75);
        sx0 = clamp(sx0, 0, img.width); sx1 = clamp(sx1, 0, img.width);
        sy0 = clamp(sy0, 0, img.height); sy1 = clamp(sy1, 0, img.height);
        if (sx1 - sx0 < 0.5 || sy1 - sy0 < 0.5) continue;
        if (thickness > 0 && Math.abs(ex) + Math.abs(ey) > 0.4) {
          ctx.setTransform(ta, tb, tc, td, e0 + ex, f0 + ey);
          ctx.drawImage(t.edge, sx0, sy0, sx1 - sx0, sy1 - sy0, sx0, sy0, sx1 - sx0, sy1 - sy0);
          if (!p.backLayer && Math.abs(ex) + Math.abs(ey) > 3) {
            ctx.setTransform(ta, tb, tc, td, e0 + ex * 0.5, f0 + ey * 0.5);
            ctx.drawImage(t.edge, sx0, sy0, sx1 - sx0, sy1 - sy0, sx0, sy0, sx1 - sx0, sy1 - sy0);
          }
        }
        ctx.setTransform(ta, tb, tc, td, e0, f0);
        ctx.drawImage(img, sx0, sy0, sx1 - sx0, sy1 - sy0, sx0, sy0, sx1 - sx0, sy1 - sy0);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
    }

    function drawShadow(x, z, w, y) {
      var p = project(x, y || 0, z);
      var rx = Math.max(0.25, w * 0.5) * S.f / p[2];
      var ry = Math.max(2, rx * (Math.max(0.3, CAM_Y - (y || 0)) / p[2]) * 1.3);
      var g = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], rx);
      g.addColorStop(0, 'rgba(25,15,5,0.32)');
      g.addColorStop(1, 'rgba(25,15,5,0)');
      ctx.save();
      ctx.translate(p[0], p[1]); ctx.scale(1, ry / rx); ctx.translate(-p[0], -p[1]);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(p[0], p[1], rx, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    // ------------------------------------------------------------------ backdrop

    function lookColor(hex) {
      if (!S.look) return hex;
      return E.shadeColor(hex, '#ffffff', Number(S.look.hueShift) || 0, isFinite(S.look.saturation) ? S.look.saturation : 1, isFinite(S.look.value) ? S.look.value : 1);
    }

    // Three cardboard hill flats, back to front: world depth, height multiplier, haze towards the sky.
    var HILL_LAYERS = [{ z: 58, scale: 1.7, haze: 0.42 }, { z: 38, scale: 1.3, haze: 0.18 }, { z: 23, scale: 1, haze: 0 }];

    /**
     * Backdrop: a painted sky card, three printed hill flats (pre-rendered, shifted for parallax)
     * and a cardboard sun and clouds hanging on strings in front of the sky, sorted by depth.
     */
    function drawBackdrop(theme) {
      var key = [S.W, S.H, S.biome, S.lookVersion].join('|');
      if (S.backKey !== key) {
        S.backKey = key;
        S.skyCanvas = paintSky(theme);
        S.hillCanvases = HILL_LAYERS.map(function (L, i) { return paintHills(theme, L, i); });
      }
      ctx.drawImage(S.skyCanvas, 0, 0);
      var items = [{ z: 95, draw: function () { drawHangingSun(theme); } }];
      hangingClouds().forEach(function (c) { items.push({ z: c.z, draw: function () { drawHangingCloud(c); } }); });
      S.hillCanvases.forEach(function (hc) {
        items.push({ z: hc.z, draw: function () {
          var shift = -S.cam.x * S.f / (hc.z - CAM_Z);
          ctx.drawImage(hc.canvas, Math.round(shift - hc.margin), Math.round(hc.top));
        } });
      });
      items.sort(function (p, q) { return q.z - p.z; });
      items.forEach(function (it) { it.draw(); });
      drawFloor();
    }

    /** The sky card: gradient, soft painted blotches, brushed fibres, paper grain, vignette. */
    function paintSky(theme) {
      var c = makeCanvas(S.W, S.horizon + 8);
      var g = c.getContext('2d');
      var W = c.width, H = c.height;
      var grad = g.createLinearGradient(0, 0, 0, H);
      grad.addColorStop(0, lookColor(theme.sky[0]));
      grad.addColorStop(1, lookColor(theme.sky[1]));
      g.fillStyle = grad; g.fillRect(0, 0, W, H);
      var rng = E.createRng('sky|' + S.biome);
      for (var i = 0; i < 16; i++) {
        var x = rng.next() * W, y = rng.next() * H, r = W * (0.08 + rng.next() * 0.22);
        var rg = g.createRadialGradient(x, y, 0, x, y, r);
        var light = rng.next() < 0.6;
        rg.addColorStop(0, light ? 'rgba(255,255,255,0.1)' : 'rgba(20,40,80,0.06)');
        rg.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2);
      }
      g.lineCap = 'round';
      for (var j = 0; j < 90; j++) {
        var fy = rng.next() * H, fx = rng.next() * W, len = W * (0.04 + rng.next() * 0.12);
        g.strokeStyle = rng.next() < 0.6 ? 'rgba(255,255,255,0.07)' : 'rgba(30,40,70,0.04)';
        g.lineWidth = (1 + rng.next() * 2.5) * S.dpr;
        g.beginPath(); g.moveTo(fx, fy); g.quadraticCurveTo(fx + len / 2, fy + rng.signed() * 4 * S.dpr, fx + len, fy); g.stroke();
      }
      g.globalAlpha = 0.4;
      g.fillStyle = g.createPattern(grain(), 'repeat'); g.fillRect(0, 0, W, H);
      g.globalAlpha = 1;
      var vg = g.createRadialGradient(W / 2, H * 1.1, H * 0.4, W / 2, H * 1.1, W * 0.8);
      vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(20,25,45,0.16)');
      g.fillStyle = vg; g.fillRect(0, 0, W, H);
      return c;
    }

    /** Ridge points [x, y] (world) of hill layer li — style from the biome, extra noise per layer. */
    function hillPoints(theme, li, L) {
      var rng = E.createRng('hills|' + S.biome + '|' + li);
      var pts = [];
      var span = 110, step = theme.style === 'mesa' ? 6 : 2.5;
      var phase = rng.next() * 100;
      for (var x = -span; x <= span; x += step) {
        var n = rng.next();
        var wob = (E.valueNoise1(x * 0.08 + phase) - 0.5) * 2.2;
        var y;
        if (theme.style === 'peaks') y = (Math.round(x / step) % 2 === 0 ? 4 + n * 6 : 1.5 + n * 2) + wob * 0.5;
        else if (theme.style === 'mesa') y = n < 0.4 ? 1 + n * 2 : 4 + n * 2;
        else if (theme.style === 'volcano') y = 2 + n * 1.5 + wob + (li === 0 ? Math.max(0, 13 - Math.abs(x - 6) * 0.9) : 0);
        else y = 2.6 + Math.sin(x * 0.13 + li * 1.7) * 1.4 + wob + n * 0.6;
        pts.push([x, Math.max(0.6, y) * L.scale]);
      }
      if (theme.style === 'mesa') {
        var flat = [];
        pts.forEach(function (p, i) { flat.push(p); if (i < pts.length - 1) flat.push([pts[i + 1][0] - 0.8, p[1]]); });
        pts = flat;
      }
      return pts;
    }

    /** Paints one hill flat (at camera x = 0) into its own canvas with printed details. */
    function paintHills(theme, L, li) {
      var k = S.f / (L.z - CAM_Z);
      var margin = Math.ceil(k * (PAN_UNITS + 0.5)) + 8;
      var pts = hillPoints(theme, li, L);
      var topY = Infinity;
      var screen = pts.map(function (p) {
        var sy = S.horizon - (p[1] - CAM_Y) * k;
        topY = Math.min(topY, sy);
        return [S.cx + p[0] * k + margin, sy];
      });
      topY = Math.floor(topY - 12 * S.dpr);
      var W = S.W + margin * 2;
      var H = Math.ceil(S.horizon + 30 * S.dpr - topY);
      var c = makeCanvas(W, H);
      var g = c.getContext('2d');
      g.translate(0, -topY);
      var base = li === 0 ? E.mixColor(theme.far, theme.sky[1], L.haze) : li === 1 ? E.mixColor(theme.far, theme.near, 0.35) : theme.near;
      var color = lookColor(base);
      var bottom = S.horizon + 30 * S.dpr;
      function trace(dx, dy) {
        g.beginPath();
        g.moveTo(screen[0][0] + dx, bottom);
        screen.forEach(function (q) { g.lineTo(q[0] + dx, q[1] + dy); });
        g.lineTo(screen[screen.length - 1][0] + dx, bottom);
        g.closePath();
      }
      // corrugated edge peeking out on the side, then the painted face
      g.fillStyle = E.mixColor(color, KRAFT_DARK, 0.55);
      trace(Math.max(3, 3.5 * S.dpr), -Math.max(1, S.dpr)); g.fill();
      var grad = g.createLinearGradient(0, topY, 0, bottom);
      grad.addColorStop(0, E.mixColor(color, '#FFFFFF', 0.14));
      grad.addColorStop(1, E.mixColor(color, '#000000', 0.14));
      g.fillStyle = grad;
      trace(0, 0); g.fill();
      g.save();
      trace(0, 0); g.clip();
      var rng = E.createRng('hilldetail|' + S.biome + '|' + li);
      var dark = E.mixColor(color, '#000000', 0.22), light = E.mixColor(color, '#FFFFFF', 0.22);
      function ridgeAt(x) {
        for (var i = 0; i < screen.length - 1; i++) {
          if (x >= screen[i][0] && x <= screen[i + 1][0]) {
            var t = (x - screen[i][0]) / ((screen[i + 1][0] - screen[i][0]) || 1);
            return screen[i][1] + (screen[i + 1][1] - screen[i][1]) * t;
          }
        }
        return bottom;
      }
      // painted patches (fields / shadows)
      for (var pi = 0; pi < 26; pi++) {
        var px = rng.next() * W, py = ridgeAt(px) + (bottom - ridgeAt(px)) * (0.2 + rng.next() * 0.8);
        g.fillStyle = rng.next() < 0.5 ? light : dark; g.globalAlpha = 0.14;
        g.beginPath(); g.ellipse(px, py, k * (1.5 + rng.next() * 3), k * (0.4 + rng.next() * 0.6), 0, 0, Math.PI * 2); g.fill();
      }
      g.globalAlpha = 1;
      if (theme.style === 'rolling') {
        // tiny printed lollipop trees along the ridges and down the slopes
        var trees = Math.round(W / (k * 1.6));
        for (var ti = 0; ti < trees; ti++) {
          var tx = rng.next() * W;
          var ty = ridgeAt(tx) + k * rng.next() * rng.next() * 3;
          var th = k * (0.7 + rng.next() * 0.7);
          g.strokeStyle = E.mixColor(dark, '#3a2a1a', 0.4); g.lineWidth = Math.max(1, k * 0.08);
          g.beginPath(); g.moveTo(tx, ty + th * 0.15); g.lineTo(tx, ty - th * 0.45); g.stroke();
          g.fillStyle = rng.next() < 0.3 ? light : dark;
          g.beginPath(); g.arc(tx, ty - th * 0.6, th * 0.32, 0, Math.PI * 2); g.fill();
        }
      } else if (theme.style === 'mesa') {
        for (var sy2 = topY; sy2 < bottom; sy2 += k * 0.7) {
          g.fillStyle = (Math.round(sy2 / (k * 0.7)) % 2) ? 'rgba(255,240,210,0.1)' : 'rgba(90,40,10,0.08)';
          g.fillRect(0, sy2, W, k * 0.35);
        }
        for (var ci = 0; ci < W / (k * 5); ci++) {
          var cx2 = rng.next() * W, cy2 = ridgeAt(cx2) + k * (0.6 + rng.next() * 2);
          g.strokeStyle = dark; g.lineWidth = Math.max(1, k * 0.12); g.lineCap = 'round';
          g.beginPath(); g.moveTo(cx2, cy2); g.lineTo(cx2, cy2 - k * 0.8); g.moveTo(cx2, cy2 - k * 0.4); g.lineTo(cx2 - k * 0.25, cy2 - k * 0.55); g.stroke();
        }
      } else if (theme.style === 'volcano') {
        for (var vi = 0; vi < 400; vi++) { g.fillStyle = rng.next() < 0.5 ? dark : 'rgba(0,0,0,0.25)'; g.fillRect(rng.next() * W, topY + rng.next() * (bottom - topY), 2 * S.dpr, 2 * S.dpr); }
        if (li === 0) {
          var peak = S.cx + 6 * k + margin, peakY = ridgeAt(peak);
          g.strokeStyle = '#ff8a3a'; g.lineWidth = Math.max(1.5, k * 0.25); g.shadowColor = '#ff7a2a'; g.shadowBlur = 8 * S.dpr; g.lineCap = 'round';
          for (var lv = 0; lv < 5; lv++) {
            var lx = peak + rng.signed() * k * 1.5, ly = peakY + 4 * S.dpr;
            g.beginPath(); g.moveTo(lx, ly);
            for (var st = 0; st < 6; st++) { lx += rng.signed() * k * 1.4 + (lx < peak ? -k * 0.6 : k * 0.6); ly += k * (0.6 + rng.next()); g.lineTo(lx, ly); }
            g.stroke();
          }
          g.shadowBlur = 0;
          var glow = g.createRadialGradient(peak, peakY, 0, peak, peakY, 70 * S.dpr);
          glow.addColorStop(0, 'rgba(255,140,60,0.75)'); glow.addColorStop(1, 'rgba(255,90,30,0)');
          g.fillStyle = glow; g.fillRect(peak - 70 * S.dpr, peakY - 70 * S.dpr, 140 * S.dpr, 140 * S.dpr);
        }
      } else if (theme.style === 'peaks') {
        g.strokeStyle = dark; g.globalAlpha = 0.25; g.lineWidth = Math.max(1, S.dpr);
        for (var hi = 0; hi < W / 6; hi++) {
          var hx = rng.next() * W, hy = ridgeAt(hx) + k * rng.next() * 3;
          g.beginPath(); g.moveTo(hx, hy); g.lineTo(hx + k * 0.5, hy + k * 0.9); g.stroke();
        }
        g.globalAlpha = 1;
        for (var pn = 0; pn < W / (k * 2.2); pn++) {
          var nx2 = rng.next() * W, ny2 = bottom - k * rng.next() * 2.5, nh = k * (0.6 + rng.next() * 0.6);
          g.fillStyle = E.mixColor(dark, '#1f4f40', 0.5);
          g.beginPath(); g.moveTo(nx2, ny2 - nh); g.lineTo(nx2 + nh * 0.32, ny2); g.lineTo(nx2 - nh * 0.32, ny2); g.closePath(); g.fill();
        }
      }
      // snow caps on peaks (and anywhere snowy)
      if (theme.style === 'peaks' || (S.look && S.look.overlay && S.look.overlay.type === 'snow' && S.look.overlay.amount > 0.3)) {
        g.fillStyle = 'rgba(255,255,255,0.9)';
        for (var i2 = 1; i2 < pts.length - 1; i2++) {
          var pk = pts[i2], pv = pts[i2 - 1], nx = pts[i2 + 1];
          if (!(pk[1] > pv[1] && pk[1] > nx[1]) || pk[1] < 3) continue;
          var q = screen[i2], l = [q[0] + (screen[i2 - 1][0] - q[0]) * 0.35, q[1] + (screen[i2 - 1][1] - q[1]) * 0.35];
          var r2 = [q[0] + (screen[i2 + 1][0] - q[0]) * 0.35, q[1] + (screen[i2 + 1][1] - q[1]) * 0.35];
          var mid = [q[0], q[1] + (Math.max(l[1], r2[1]) - q[1]) * 0.8];
          g.beginPath(); g.moveTo(q[0], q[1]); g.lineTo(r2[0], r2[1]);
          g.lineTo((r2[0] + mid[0]) / 2, (r2[1] + mid[1]) / 2 - 3 * S.dpr); g.lineTo(mid[0], mid[1]);
          g.lineTo((l[0] + mid[0]) / 2, (l[1] + mid[1]) / 2 - 3 * S.dpr); g.lineTo(l[0], l[1]);
          g.closePath(); g.fill();
        }
      }
      // paper grain over the print
      g.globalAlpha = 0.5;
      g.fillStyle = g.createPattern(grain(), 'repeat');
      g.fillRect(0, topY, W, bottom - topY);
      g.globalAlpha = 1;
      g.restore();
      // die-cut ink edge along the ridge
      g.strokeStyle = 'rgba(40,30,20,0.38)'; g.lineWidth = Math.max(1, 1.2 * S.dpr); g.lineJoin = 'round';
      g.beginPath(); screen.forEach(function (q, i) { if (i === 0) g.moveTo(q[0], q[1]); else g.lineTo(q[0], q[1]); }); g.stroke();
      return { canvas: c, top: topY, margin: margin, z: L.z };
    }

    // ---- hanging cardboard sun & clouds ----

    function windLean() {
      var w = S.config && S.config.wind;
      if (!w) return 0;
      var dx = Array.isArray(w.direction) ? Number(w.direction[0]) || 0 : 0;
      return (Number(w.strength) || 0) * (dx >= 0 ? 1 : -1);
    }

    /** A card: kraft edge (offset), painted face, paper grain, thin ink outline. */
    function cardShape(trace, fill, edgeDx, edgeDy, box, inkAlpha) {
      ctx.save();
      ctx.translate(edgeDx, edgeDy);
      trace(); ctx.fillStyle = KRAFT_DARK; ctx.fill();
      ctx.restore();
      // ink first, fill on top: only the outer half of the stroke survives, so overlapping
      // puffs / circles show a single die-cut outline instead of their construction lines
      trace();
      ctx.strokeStyle = 'rgba(40,30,20,' + (inkAlpha === undefined ? 0.45 : inkAlpha) + ')';
      ctx.lineWidth = Math.max(2, 2.4 * S.dpr);
      ctx.lineJoin = 'round';
      ctx.stroke();
      trace(); ctx.fillStyle = fill; ctx.fill();
      ctx.save();
      trace(); ctx.clip();
      ctx.globalAlpha = 0.55;
      ctx.fillStyle = S.grainPattern || (S.grainPattern = ctx.createPattern(grain(), 'repeat'));
      ctx.fillRect(box[0], box[1], box[2], box[3]);
      ctx.restore();
    }

    /** A strip of masking tape holding the string to the card's edge. */
    function hangTape(x, y, w, angle) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(angle);
      var h = w * 0.55;
      ctx.fillStyle = 'rgba(236,222,184,0.95)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(-w / 2, -h / 2, w, h, h * 0.2); else ctx.rect(-w / 2, -h / 2, w, h);
      ctx.fill();
      ctx.strokeStyle = 'rgba(120,95,60,0.45)'; ctx.lineWidth = Math.max(0.7, 0.7 * S.dpr); ctx.stroke();
      // torn ends
      ctx.strokeStyle = 'rgba(255,255,245,0.6)';
      ctx.beginPath(); ctx.moveTo(-w / 2, -h / 2); ctx.lineTo(-w / 2 + h * 0.15, 0); ctx.lineTo(-w / 2, h / 2);
      ctx.moveTo(w / 2, -h / 2); ctx.lineTo(w / 2 - h * 0.15, 0); ctx.lineTo(w / 2, h / 2); ctx.stroke();
      ctx.restore();
    }

    function drawString(x0, y0, x1, y1) {
      ctx.strokeStyle = 'rgba(60,45,30,0.8)';
      ctx.lineWidth = Math.max(1, 1.1 * S.dpr);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,250,235,0.35)';
      ctx.lineWidth = Math.max(0.5, 0.45 * S.dpr);
      ctx.beginPath(); ctx.moveTo(x0 + 0.6 * S.dpr, y0); ctx.lineTo(x1 + 0.6 * S.dpr, y1); ctx.stroke();
    }

    /** Cardboard sun on a single string: a plain round disc, swinging and turning slowly. */
    function drawHangingSun(theme) {
      var p = project(-17, 23, 95);
      var R = 4.4 * S.f / p[2];
      var t = S.time;
      var swing = 0.03 * Math.sin(t * 0.55) + windLean() * 0.06;
      var sx = 0.97 + 0.03 * Math.cos(t * 0.33); // barely turns: it stays a round disc
      var anchorY = -6 * S.dpr;
      var hookY = p[1] - R * 0.97;
      var L = hookY - anchorY;
      var disc = lookColor(E.mixColor(theme.sun, '#FFC83A', 0.55));
      ctx.save();
      ctx.translate(p[0], anchorY);
      ctx.rotate(swing);
      drawString(0, 0, 0, L);
      ctx.translate(0, L + R * 0.97); // disc centre (taped to the string at its top edge)
      var edge = (2.2 + (1 - sx) * R * 0.35) * S.dpr;
      ctx.scale(sx, 1);
      var discTrace = function () { ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); };
      cardShape(discTrace, disc, edge, edge, [-R, -R, R * 2, R * 2], 0.55);
      // printed soft highlight, nothing else: just a round cardboard sun
      ctx.fillStyle = 'rgba(255,255,235,0.3)';
      ctx.beginPath(); ctx.ellipse(-R * 0.3, -R * 0.32, R * 0.45, R * 0.28, -0.5, 0, Math.PI * 2); ctx.fill();
      hangTape(0, -R * 0.97, Math.max(6 * S.dpr, R * 0.32), swing * -2 + 0.08);
      ctx.restore();
    }

    /**
     * Cloud cards: every one is cut differently — its own number, size and spacing of puffs,
     * sometimes a second tier on top, mostly a flat bottom (sometimes rounded all the way).
     */
    function hangingClouds() {
      var rng = E.createRng('clouds|' + S.biome);
      var list = [];
      for (var i = 0; i < 6; i++) {
        var c = { i: i, x: -46 + i * 18 + rng.signed() * 5, y: 13 + rng.next() * 6, z: 30 + rng.next() * 22, size: 1.3 + rng.next() * 1.3 };
        var shape = E.createRng('cloudshape|' + S.biome + '|' + i);
        var n = 2 + Math.floor(shape.next() * 5);
        var width = 1.6 + shape.next() * 1.6;
        var puffs = [];
        var xCur = -width / 2;
        for (var k = 0; k < n; k++) {
          var r = 0.32 + shape.next() * 0.5;
          var mid = 1 - Math.abs((k + 0.5) / n - 0.5) * 2; // taller towards the middle
          puffs.push([xCur + r * 0.6, -r * (0.35 + 0.5 * mid * shape.next()) - 0.05, r]);
          xCur += (width / n) * (0.7 + shape.next() * 0.6);
        }
        if (n >= 3 && shape.next() < 0.5) {
          var q = puffs[1 + Math.floor(shape.next() * (n - 2))];
          puffs.push([q[0] + shape.signed() * 0.2, q[1] - q[2] * (0.7 + shape.next() * 0.3), q[2] * (0.55 + shape.next() * 0.25)]);
        }
        var minX = Infinity, maxX = -Infinity;
        puffs.forEach(function (p) { minX = Math.min(minX, p[0] - p[2]); maxX = Math.max(maxX, p[0] + p[2]); });
        var shift = -(minX + maxX) / 2;
        puffs.forEach(function (p) { p[0] += shift; });
        c.puffs = puffs;
        c.halfW = (maxX - minX) / 2;
        c.flat = shape.next() < 0.7;
        c.hooks = c.halfW > 1.1 ? [-c.halfW * 0.45, c.halfW * 0.45] : [0];
        list.push(c);
      }
      return list;
    }

    /** Top edge of a cloud card at local x (unit sizes), or null if x is outside every puff. */
    function cloudTopAt(c, x) {
      var top = null;
      c.puffs.forEach(function (p) {
        var dx = x - p[0];
        if (Math.abs(dx) >= p[2]) return;
        var y = p[1] - Math.sqrt(p[2] * p[2] - dx * dx);
        if (top === null || y < top) top = y;
      });
      return top;
    }

    /** Cardboard cloud hung level on its strings (sways sideways, stays level), taped at the top. */
    function drawHangingCloud(c) {
      var p = project(c.x, c.y, c.z);
      var s = c.size * S.f / p[2];
      var t = S.time;
      var swing = 0.025 * Math.sin(t * 0.5 + c.i * 1.3) + windLean() * 0.05;
      var sx = 0.93 + 0.07 * Math.cos(t * 0.4 + c.i);
      var anchorY = -6 * S.dpr;
      var tops = c.hooks.map(function (hx) { var ty = cloudTopAt(c, hx); return ty === null ? -0.3 : ty; });
      var highest = Math.min.apply(null, tops);
      var L = p[1] + highest * s - anchorY;
      var dx = Math.sin(swing) * L;
      c.hooks.forEach(function (hx, k) {
        var tx = hx * s * sx;
        drawString(p[0] + tx, anchorY, p[0] + dx + tx, p[1] + tops[k] * s + s * 0.04);
      });
      ctx.save();
      ctx.translate(p[0] + dx, p[1]);
      ctx.scale(sx, 1);
      var trace = function () {
        ctx.beginPath();
        c.puffs.forEach(function (q) { ctx.moveTo(q[0] * s + q[2] * s, q[1] * s); ctx.arc(q[0] * s, q[1] * s, q[2] * s, 0, Math.PI * 2); });
        if (c.flat) ctx.rect((-c.halfW + 0.25) * s, -0.3 * s, (c.halfW * 2 - 0.5) * s, 0.3 * s);
      };
      var white = lookColor('#FFFFFF');
      var box = [(-c.halfW - 0.5) * s, -2.4 * s, (c.halfW * 2 + 1) * s, 3.2 * s];
      cardShape(trace, white, (2 + (1 - sx) * s * 0.3) * S.dpr, 2 * S.dpr, box, 0.4);
      // printed soft shadow along the bottom and a highlight swoosh on the biggest puff
      ctx.save();
      trace(); ctx.clip();
      ctx.fillStyle = lookColor('#D9E4F2');
      ctx.beginPath(); ctx.ellipse(0, c.flat ? s * 0.02 : s * 0.1, c.halfW * s * 1.05, s * 0.3, 0, 0, Math.PI * 2); ctx.fill();
      var big = c.puffs.reduce(function (a, q) { return q[2] > a[2] ? q : a; }, c.puffs[0]);
      ctx.strokeStyle = 'rgba(255,255,255,0.9)'; ctx.lineWidth = Math.max(1, s * 0.06); ctx.lineCap = 'round';
      ctx.beginPath(); ctx.arc(big[0] * s, big[1] * s, big[2] * s * 0.7, 1.15 * Math.PI, 1.55 * Math.PI); ctx.stroke();
      ctx.restore();
      c.hooks.forEach(function (hx, k) { hangTape(hx * s, tops[k] * s + s * 0.02, Math.max(6 * S.dpr, s * 0.3), (k ? 0.12 : -0.1) - swing); });
      ctx.restore();
    }

    /**
     * Perspective-correct textured floor: the biome's seamless floor tile (world-space, top-down)
     * is painted in thin horizontal strips, each with a pattern transform for its depth.
     */
    function drawFloor() {
      var W = S.W, H = S.H, hz = S.horizon;
      var floor = E.resolveFloor(S.config, S.biome);
      var key = JSON.stringify(floor) + '|' + S.lookVersion;
      if (S.floorKey !== key) {
        S.floorKey = key;
        S.floorTile = buildFloorTile(floor, S.look, S.biome);
        S.floorPattern = ctx.createPattern(S.floorTile.canvas, 'repeat');
      }
      var tile = S.floorTile;
      var ppu = tile.ppu;
      ctx.fillStyle = tile.average;
      ctx.fillRect(0, hz, W, H - hz);
      var pat = S.floorPattern;
      var step = Math.max(2, Math.round(2 * S.dpr));
      ctx.fillStyle = pat;
      for (var y0 = Math.ceil(hz + 2); y0 < H; y0 += step) {
        var y1 = Math.min(H, y0 + step);
        var za = (CAM_Y * S.f) / (y0 - hz) + CAM_Z;
        var zb = (CAM_Y * S.f) / (y1 - hz) + CAM_Z;
        if (za > 70) continue; // far rows stay the average colour (no shimmering)
        var dmid = (CAM_Y * S.f) / ((y0 + y1) / 2 - hz);
        var k = S.f / dmid;
        var sy = (y1 - y0) / (zb - za);
        pat.setTransform(new DOMMatrix([k / ppu, 0, 0, sy / ppu, S.cx - S.cam.x * k, y0 - za * sy]));
        ctx.fillRect(0, y0, W, y1 - y0);
      }
      // haze towards the horizon hides the far minification
      var haze = ctx.createLinearGradient(0, hz, 0, hz + (H - hz) * 0.32);
      haze.addColorStop(0, tile.haze);
      haze.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = haze;
      ctx.fillRect(0, hz, W, (H - hz) * 0.32);
    }

    function drawZones() {
      if (!S.opts.showZones) return;
      var band = S.config && S.config.biomes && S.config.biomes[S.biome] && S.config.biomes[S.biome].ground;
      var depth = band && Array.isArray(band.depth) ? band.depth : E.defaultBandProfile('ground').depth;
      ctx.save();
      ctx.lineWidth = 2 * S.dpr;
      ctx.setLineDash([6 * S.dpr, 5 * S.dpr]);
      ctx.font = 'bold ' + Math.round(11 * S.dpr) + 'px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      S.zones.forEach(function (zn) {
        var a = project(zn.x - zn.halfWidth, 0, depth[0]), b = project(zn.x + zn.halfWidth, 0, depth[0]);
        var c = project(zn.x + zn.halfWidth, 0, depth[1]), d = project(zn.x - zn.halfWidth, 0, depth[1]);
        var isPlayer = zn.id === 'player';
        ctx.fillStyle = isPlayer ? 'rgba(52,211,153,0.13)' : 'rgba(248,113,113,0.13)';
        ctx.strokeStyle = isPlayer ? 'rgba(16,185,129,0.85)' : 'rgba(239,68,68,0.85)';
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]); ctx.lineTo(d[0], d[1]); ctx.closePath();
        ctx.fill(); ctx.stroke();
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillText((zn.label || zn.id) + (S.opts.keepClear ? ' · kept clear' : ''), (a[0] + b[0]) / 2, a[1] + 14 * S.dpr);
      });
      ctx.restore();
    }

    // ------------------------------------------------------------------ props

    function propDef(defId) {
      return S.catalog[defId] || null;
    }

    function propTexture(defId) {
      if (S.propTex[defId] !== undefined) return S.propTex[defId] || null;
      var def = propDef(defId);
      if (!def) return null;
      S.propTex[defId] = null; // loading
      var v = def.visual;
      var ready = v.kind === 'rig'
        ? renderRig(v.rig).then(function (r) { return r ? { canvas: r.canvas, height: v.heightUnits * r.heightScale } : null; })
        : loadImage(v.sprite).then(function (img) { return img ? { canvas: trimImage(img), height: v.heightUnits } : null; });
      ready.then(function (r) {
        S.propTex[defId] = r ? { tex: bakeSpriteCard(r.canvas), height: r.height } : false;
      });
      return null;
    }

    function castProps() {
      if (!S.opts.showCast || !S.cast) return [];
      var list = [];
      var zones = E.arenaActionZones(S.opts.enemyCount);
      if (S.cast.player) list.push({ uid: 'cast-player', defId: 'cast:' + S.cast.player.id, x: zones[0].x, z: 0, scale: 1, flipped: false, cast: true });
      var opps = S.cast.opponents || [];
      var chosen = S.opts.enemyCast || [];
      for (var i = 1; i < zones.length; i++) {
        // a chosen sprite / puppet for this enemy slot, else the arena's opponents in turn
        var pick = chosen[i - 1];
        var defId = pick && S.catalog[pick] ? pick : null;
        if (!defId) {
          var opp = opps[(i - 1) % Math.max(1, opps.length)];
          if (opp) defId = 'cast:' + opp.id;
        }
        if (defId) list.push({ uid: 'cast-enemy' + i, defId: defId, x: zones[i].x, z: 0, scale: 1, flipped: false, cast: true });
      }
      return list;
    }

    // ------------------------------------------------------------------ set pieces

    function biomePieces() {
      var b = S.config && S.config.biomes && S.config.biomes[S.biome];
      return b && Array.isArray(b.setPieces) ? b.setPieces : [];
    }

    function pieceGeometry(piece) {
      var key = JSON.stringify(piece);
      var g = S.geo[key];
      if (!g) g = S.geo[key] = { geo: E.buildSetPiece(piece) };
      g.usedAt = S.last;
      g.usedFrame = S.frameNo;
      return g.geo;
    }

    var LIGHT = (function () { var l = Math.hypot(-0.45, 0.8, -0.4); return [-0.45 / l, 0.8 / l, -0.4 / l]; })();

    /** Base colour of a set-piece material, before the epoch look and lighting. */
    function setBaseColor(mat, face, piece, decal) {
      var theme = biomeTheme(S.biome);
      var look = S.look;
      function cover() {
        if (piece.accent && (piece.type === 'cliff' || piece.type === 'tallCliff')) return piece.accent;
        var c = piece.covering || 'grass';
        if (c === 'moss') return look.mossColor;
        if (c === 'snow') return look.snowColor;
        if (c === 'sand') return '#E9CD90';
        if (c === 'dirt') return '#946F4A';
        if (c === 'stone') return '#A5A9B0';
        return '#78B34C';
      }
      var rock = (piece.type === 'cliff' || piece.type === 'tallCliff') && piece.color ? piece.color : theme.cliff;
      var brick = (decal && decal.color) || face.color || (piece.type === 'stairs' && piece.color) || '#C2814F';
      switch (mat) {
        case 'cliff': return rock;
        case 'cliffTop': return E.mixColor(rock, '#FFFFFF', 0.18);
        case 'cover': return cover();
        case 'brick': return brick;
        case 'brickTop': return E.mixColor(brick, '#FFFFFF', 0.22);
        case 'brickLight': return E.mixColor(brick, '#FFFFFF', 0.16);
        case 'brickDark': return E.mixColor(brick, '#000000', 0.16);
        case 'wall': return face.color || '#F3E3C3';
        case 'roof': return face.color || '#C8553D';
        case 'door': return '#8A5A3A';
        case 'window': return '#FFE28A';
        case 'gate': return '#3A2A22';
        case 'slot': return '#2E2218';
        case 'stone': return face.color || '#C9C1B0';
        case 'stoneTop': return E.mixColor(face.color || '#C9C1B0', '#FFFFFF', 0.15);
        case 'flag': return face.color || '#E24B4B';
        default: return face.color || '#999999';
      }
    }

    /** Material colour under the epoch look (tint + HSV + overlay), cached per look version. */
    function setLookColor(mat, base, isTop) {
      var key = mat + '|' + base + '|' + (isTop ? 1 : 0) + '|' + S.lookVersion;
      var c = S.setColors[key];
      if (c) return c;
      var look = S.look;
      var rocky = mat === 'cliff' || mat === 'cliffTop' || mat.indexOf('brick') === 0 || mat.indexOf('stone') === 0;
      var planty = mat === 'cover';
      var tint = rocky ? look.rockTint : planty ? look.plantTint : '#FFFFFF';
      c = E.shadeColor(base, tint, Number(look.hueShift) || 0, isFinite(look.saturation) ? look.saturation : 1, isFinite(look.value) ? look.value : 1);
      var ov = look.overlay || {};
      var amt = clamp(Number(ov.amount) || 0, 0, 1);
      if (ov.type === 'snow' && isTop) c = E.mixColor(c, look.snowColor, amt * 0.85);
      if (ov.type === 'moss' && (rocky || mat === 'roof')) c = E.mixColor(c, look.mossColor, amt * (isTop ? 0.45 : 0.12));
      S.setColors[key] = c;
      return c;
    }

    function litColor(hex, n) {
      var d = n[0] * LIGHT[0] + n[1] * LIGHT[1] + n[2] * LIGHT[2];
      var b = 0.6 + 0.4 * Math.max(0, d);
      return b >= 0.999 ? hex : E.mixColor(hex, '#000000', 1 - b);
    }

    function tracePoly(pts) {
      ctx.beginPath();
      for (var i = 0; i < pts.length; i++) {
        var q = project(pts[i][0], pts[i][1], pts[i][2]);
        if (i === 0) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]);
      }
      ctx.closePath();
    }

    function strokeLines(lines) {
      ctx.beginPath();
      for (var i = 0; i < lines.length; i++) {
        var ln = lines[i];
        for (var k = 0; k < ln.length; k++) {
          var q = project(ln[k][0], ln[k][1], ln[k][2]);
          if (k === 0) ctx.moveTo(q[0], q[1]); else ctx.lineTo(q[0], q[1]);
        }
      }
      ctx.stroke();
    }

    /** Paints one part of a set piece like folded, printed cardboard. Returns its screen bbox. */
    function drawSetPart(part, piece, dim) {
      var look = S.look;
      var ov = look.overlay || {};
      var circuits = ov.type === 'circuits' && (Number(ov.amount) || 0) > 0.05;
      var emission = Math.max(0, Number(look.overlayEmission) || 0);
      var rim = look.rim || {};
      var cx = (part.x0 + part.x1) / 2, cz = (part.z0 + part.z1) / 2;
      var k = S.f / Math.max(0.5, cz - CAM_Z);
      var lw = clamp(k * 0.014, 0.6 * S.dpr, 2.2 * S.dpr);
      var detailed = k > 22 * S.dpr;
      var vis = [];
      part.faces.forEach(function (f) {
        var c = [0, 0, 0];
        f.pts.forEach(function (p) { c[0] += p[0]; c[1] += p[1]; c[2] += p[2]; });
        c[0] /= f.pts.length; c[1] /= f.pts.length; c[2] /= f.pts.length;
        var vx = S.cam.x - c[0], vy = CAM_Y - c[1], vz = CAM_Z - c[2];
        var dot = f.n[0] * vx + f.n[1] * vy + f.n[2] * vz;
        if (dot <= 0 && !f.twoSided) return;
        var n = dot <= 0 ? [-f.n[0], -f.n[1], -f.n[2]] : f.n;
        vis.push({ f: f, n: n, d: Math.hypot(vx, vy, vz) });
      });
      vis.sort(function (a, b) { return b.d - a.d; });
      var bbox = [Infinity, Infinity, -Infinity, -Infinity];
      ctx.save();
      // soft contact shadow on the floor, pushed away from the light
      var sh = 0.22, ox = 0.35, oz = 0.3;
      tracePoly([[part.x0 - sh + ox, 0, part.z0 - sh + oz], [part.x1 + sh + ox, 0, part.z0 - sh + oz], [part.x1 + sh + ox, 0, part.z1 + sh + oz], [part.x0 - sh + ox, 0, part.z1 + sh + oz]]);
      ctx.fillStyle = 'rgba(25,15,5,' + (0.16 * dim) + ')';
      ctx.fill();
      ctx.globalAlpha = dim;
      ctx.lineJoin = 'round';
      vis.forEach(function (v) {
        var f = v.f;
        var isTop = v.n[1] > 0.5 || !!f.sheet;
        var col = litColor(setLookColor(f.mat, setBaseColor(f.mat, f, piece), isTop), v.n);
        if (f.tone) col = E.mixColor(col, f.tone > 0 ? '#FFFFFF' : '#000000', Math.min(0.5, Math.abs(f.tone)));
        tracePoly(f.pts);
        ctx.fillStyle = col;
        ctx.fill();
        f.pts.forEach(function (p) {
          var q = project(p[0], p[1], p[2]);
          if (q[0] < bbox[0]) bbox[0] = q[0]; if (q[1] < bbox[1]) bbox[1] = q[1];
          if (q[0] > bbox[2]) bbox[2] = q[0]; if (q[1] > bbox[3]) bbox[3] = q[1];
        });
        if (detailed && ((f.lines && f.lines.length) || (f.decals && f.decals.length))) {
          ctx.save();
          tracePoly(f.pts);
          ctx.clip();
          (f.decals || []).forEach(function (d) {
            tracePoly(d.pts);
            ctx.fillStyle = litColor(setLookColor(d.mat, setBaseColor(d.mat, f, piece, d), d.mat === 'cover' ? true : isTop), v.n);
            ctx.fill();
            ctx.strokeStyle = 'rgba(35,25,15,0.55)'; ctx.lineWidth = lw * 0.8; ctx.stroke();
            if (d.lines && d.lines.length) { ctx.strokeStyle = 'rgba(35,25,15,0.6)'; ctx.lineWidth = lw * 0.7; strokeLines(d.lines); }
          });
          if (f.lines && f.lines.length) {
            if (circuits) {
              ctx.strokeStyle = look.circuitColor; ctx.globalAlpha = dim * clamp(Number(ov.amount) * 1.2, 0, 1);
              if (emission > 0) { ctx.shadowColor = look.circuitColor; ctx.shadowBlur = 4 * emission * S.dpr; }
            } else {
              ctx.strokeStyle = E.mixColor(col, '#000000', 0.5); ctx.globalAlpha = dim * 0.85;
            }
            ctx.lineWidth = lw * 0.9;
            strokeLines(f.lines);
          }
          ctx.restore();
        }
        if (detailed) {
          ctx.globalAlpha = dim * 0.6;
          tracePoly(f.pts);
          ctx.fillStyle = S.grainPattern || (S.grainPattern = ctx.createPattern(grain(), 'repeat'));
          ctx.fill();
          ctx.globalAlpha = dim;
        }
        if (f.crease) {
          // the fold catches the light: a bright ridge right on the crease line
          ctx.strokeStyle = E.mixColor(col, '#FFFFFF', 0.55);
          ctx.lineWidth = lw * 1.6;
          strokeLines([f.crease]);
        }
        // ink outline (rim-coloured when the epoch rim glows); soft seams between covering panels
        tracePoly(f.pts);
        if (f.mat === 'cover' && v.n[1] > 0.9) { ctx.strokeStyle = E.mixColor(col, '#000000', 0.45); ctx.lineWidth = lw * 0.8; }
        else {
          ctx.strokeStyle = rim.emission > 0.5 ? E.mixColor('#231a10', rim.color, Math.min(1, rim.emission * 0.45)) : 'rgba(35,25,15,0.85)';
          ctx.lineWidth = lw;
        }
        ctx.stroke();
      });
      ctx.restore();
      return bbox;
    }

    // ------------------------------------------------------------------ frame

    function springFor(key) {
      var d = S.dyn[key];
      if (!d) d = S.dyn[key] = { bend: { pos: 0, vel: 0 }, twist: { pos: 0, vel: 0 } };
      return d;
    }

    /** Cursor push at a screen position (a card spanning sb..st vertically). */
    function cursorPush(sx, sb, st, flex) {
      var ia = S.config.interaction || { radius: 0, strength: 0 };
      if (!S.mouse.inside || S.drag || S.pieceDrag || !(ia.radius > 0) || !(ia.strength > 0)) return null;
      var rpx = ia.radius * S.f / sb[2];
      var dx = sx - S.mouse.x;
      var dy = S.mouse.y > sb[1] ? S.mouse.y - sb[1] : S.mouse.y < st[1] ? st[1] - S.mouse.y : 0;
      var dist = Math.hypot(dx, dy);
      if (dist >= rpx) return null;
      var falloff = Math.pow(1 - dist / rpx, 2);
      var flexEff = Math.max(flex, 0.12);
      var dir = dx >= 0 ? 1 : -1;
      return { push: dir * ia.strength * falloff * 0.55 * flexEff, twist: dir * ia.strength * falloff * 22 * flexEff, impulse: (S.mouse.vx / S.f) * falloff * 0.9 * flexEff };
    }

    /** Advances one card spring (wind + cursor through the cardboard bend settings). */
    function stepCard(key, windX, windZ, push, dt, bend) {
      var d = springFor(key);
      var target = windX * bend.windResponse + (push ? push.push * bend.cursorResponse : 0);
      if (push) d.bend.vel += push.impulse * bend.cursorResponse;
      E.stepSpring(d.bend, E.clampBend(target, bend.maxBend), dt, bend.stiffness, bend.damping);
      d.bend.pos = E.clampBend(d.bend.pos, bend.maxBend * 1.15);
      var twistTarget = windZ * 120 * bend.windResponse + (push ? push.twist * bend.cursorResponse : 0);
      E.stepSpring(d.twist, twistTarget, dt, bend.stiffness * 0.6, bend.damping);
      return d;
    }

    function buildDrawables(dt) {
      var list = [];
      var L = S.opts.layers;
      var wind = S.config.wind;
      var bend = E.resolveBend(S.config);
      var partKey = {};
      biomePieces().forEach(function (piece, index) {
        pieceGeometry(piece).parts.forEach(function (part) {
          var key = (part.z0 + part.z1) / 2;
          if (part.id === String(piece.id)) partKey[part.pieceId] = key;
          if (partKey[part.pieceId] === undefined) partKey[part.pieceId] = key;
          list.push({ kind: 'set', piece: piece, pieceIndex: index, part: part, z: key, x: (part.x0 + part.x1) / 2 });
        });
      });
      function onPieceKey(pieceId, z) {
        var k = partKey[pieceId];
        return k === undefined ? z : k - 0.01 + (z - k) * 0.001;
      }
      S.instances.forEach(function (inst) {
        if (!L[inst.layer]) return;
        var cut = S.cutouts[inst.cutoutId];
        if (!cut) return;
        var y = inst.y || 0;
        var sb = project(inst.x, y, inst.z), st = project(inst.x, y + inst.height, inst.z);
        if (sb[0] < -S.W * 0.5 || sb[0] > S.W * 1.5) return;
        var stacked = inst.form === 'stacked';
        var cards = inst.cardAngles.map(function (yaw, k) { return { yaw: yaw, tex: cardTexture(inst, k), offset: inst.cardOffsets ? inst.cardOffsets[k] || 0 : 0 }; });
        var aspect = cards[0] && cards[0].tex ? cards[0].tex.aspect : 1;
        var o = { x: inst.x, y: y, z: inst.z, h: inst.height, cards: cards, flipped: inst.flipped, skew: inst.skew, trunk: inst.trunk,
          hinge: bend.hinge, foot: !stacked, stacked: stacked, small: st[1] - sb[1] > -40 * S.dpr };
        if (stacked) {
          // stacked grass blocks part around the cursor: every vertical strip has its own spring
          var wUnits = inst.height * aspect;
          var n = clamp(Math.round(wUnits / 0.45), 3, 8);
          o.strips = [];
          var twist = 0;
          for (var j = 0; j < n; j++) {
            var u = (-0.5 + (j + 0.5) / n) * wUnits * (inst.flipped ? -1 : 1);
            var wx = inst.x + u;
            var ws = E.sampleWindOffset(wind, S.time, inst.flex, wx, inst.phase);
            var sp = project(wx, y, inst.z);
            var d = stepCard(inst.id + '|' + j, ws.offsetX, ws.offsetY, cursorPush(sp[0], sb, st, inst.flex), dt, bend);
            o.strips.push({ bx: d.bend.pos, bz: ws.offsetY * bend.windResponse });
            twist += d.twist.pos / n;
          }
          o.bx = 0; o.bz = 0; o.twist = twist * 0.3;
          // strips only need separate draws while they bend differently (the cursor is parting
          // them); otherwise draw each layer as one piece with the average bend
          var mean = 0, spread = 0;
          o.strips.forEach(function (st2) { mean += st2.bx / n; });
          o.strips.forEach(function (st2) { spread = Math.max(spread, Math.abs(st2.bx - mean)); });
          if (spread < 0.006) { o.bx = mean; o.bz = o.strips[0].bz; o.strips = null; }
        } else {
          var w = E.sampleWindOffset(wind, S.time, inst.flex, inst.x, inst.phase);
          var d2 = stepCard(inst.id, w.offsetX, w.offsetY, cursorPush(sb[0], sb, st, inst.flex), dt, bend);
          o.bx = d2.bend.pos; o.bz = w.offsetY * bend.windResponse; o.twist = d2.twist.pos;
          o.rigid = inst.flex <= 0.001 && Math.abs(d2.bend.pos) < 0.002;
        }
        if (st[1] - sb[1] > -14 * S.dpr) o.rigid = true; // a few pixels tall: bending is invisible
        list.push({ kind: 'inst', inst: inst, z: inst.onPiece ? onPieceKey(inst.onPiece, inst.z) : inst.z, x: inst.x, y: y, w: inst.height * aspect, h: inst.height, o: o });
      });
      castProps().concat(S.props).forEach(function (p) {
        var pt = propTexture(p.defId);
        if (!pt) return;
        var h = pt.height * (p.scale || 1);
        var surf = S.footprints.length ? E.surfaceAt(S.footprints, p.x, p.z) : null;
        var y = surf && surf.kind !== 'block' ? surf.y : 0;
        list.push({
          kind: 'prop', prop: p, z: surf && surf.kind !== 'block' ? onPieceKey(surf.pieceId, p.z) : p.z, x: p.x, y: y, w: h * pt.tex.aspect, h: h,
          o: { x: p.x, y: y, z: p.z, h: h, cards: [{ yaw: 0, tex: pt.tex }], flipped: !!p.flipped, skew: 0, bx: 0, bz: 0, trunk: 1, twist: 0, foot: true, rigid: true, hinge: 1 },
        });
      });
      list.sort(function (a, b) { return b.z - a.z || Math.abs(b.x - S.cam.x) - Math.abs(a.x - S.cam.x); });
      return list;
    }

    function frame(now) {
      requestAnimationFrame(frame);
      resize();
      var dt = S.last ? Math.min(0.05, (now - S.last) / 1000) : 0.016;
      S.last = now;
      S.frameNo = (S.frameNo || 0) + 1;
      if (S.opts.windOn) S.time += dt;
      S.frames++; S.fpsT += dt;
      if (S.fpsT >= 0.5) { S.fps = Math.round(S.frames / S.fpsT); S.frames = 0; S.fpsT = 0; }
      S.mouse.vx *= Math.pow(0.001, dt);
      var targetX = S.mouse.inside && !S.drag && !S.pieceDrag ? ((S.mouse.x / S.W) - 0.5) * 2 * PAN_UNITS : S.pieceDrag ? S.cam.x : 0;
      S.cam.x += (targetX - S.cam.x) * Math.min(1, dt * 3);

      if (!S.config) { ctx.fillStyle = '#0b0f16'; ctx.fillRect(0, 0, S.W, S.H); return; }
      if (S.lookDirty) refreshLook();
      if (S.layoutDirty) { refreshCutouts(false); regenerate(); }
      if (now - (S.prunedAt || 0) > 2000) { S.prunedAt = now; pruneTextures(); }
      if (!S.look) { ctx.fillStyle = '#0b0f16'; ctx.fillRect(0, 0, S.W, S.H); return; }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      drawBackdrop(biomeTheme(S.biome));
      drawZones();
      var drawables = buildDrawables(dt);
      S.drawables = drawables;
      drawables.forEach(function (dr) {
        if (dr.kind === 'set') {
          var dimSet = S.highlight ? 0.5 : 1;
          dr.bbox = drawSetPart(dr.part, dr.piece, dimSet);
          return;
        }
        drawShadow(dr.x, dr.z, dr.w, dr.y);
        var pieces = standeePieces(dr.o);
        var thickness = 0.035 + 0.01 * Math.min(dr.h, 4);
        var dim = S.highlight && dr.kind === 'inst' && dr.inst.cutoutId !== S.highlight ? 0.35 : 1;
        var bbox = [Infinity, Infinity, -Infinity, -Infinity];
        pieces.forEach(function (p) {
          drawPiece(p, dim, thickness);
          [[p.u0, 0], [p.u1, 0], [p.u0, 1], [p.u1, 1]].forEach(function (uv) {
            var wp = p.world(p, uv[0], uv[1]);
            var q = project(wp[0], wp[1], wp[2]);
            bbox[0] = Math.min(bbox[0], q[0]); bbox[1] = Math.min(bbox[1], q[1]);
            bbox[2] = Math.max(bbox[2], q[0]); bbox[3] = Math.max(bbox[3], q[1]);
          });
        });
        dr.bbox = bbox;
      });
      drawMarkers(drawables);
      drawCursor();
      var ms = performance.now() - now;
      S.frameMs = S.frameMs ? S.frameMs * 0.9 + ms * 0.1 : ms;
      if (hooks.onFrame) hooks.onFrame(stats());
    }

    function drawMarkers(drawables) {
      ctx.save();
      if (S.selectedPiece !== null) {
        var box = [Infinity, Infinity, -Infinity, -Infinity];
        drawables.forEach(function (dr) {
          if (dr.kind !== 'set' || dr.pieceIndex !== S.selectedPiece || !dr.bbox) return;
          box = [Math.min(box[0], dr.bbox[0]), Math.min(box[1], dr.bbox[1]), Math.max(box[2], dr.bbox[2]), Math.max(box[3], dr.bbox[3])];
        });
        if (isFinite(box[0])) {
          ctx.strokeStyle = '#f472b6'; ctx.lineWidth = 2 * S.dpr; ctx.setLineDash([6 * S.dpr, 4 * S.dpr]);
          ctx.strokeRect(box[0] - 3, box[1] - 3, box[2] - box[0] + 6, box[3] - box[1] + 6);
          ctx.setLineDash([]);
          var piece = biomePieces()[S.selectedPiece];
          if (piece) {
            ctx.font = 'bold ' + Math.round(11 * S.dpr) + 'px ui-sans-serif, system-ui, sans-serif';
            var label = piece.id + ' · drag to move';
            var tw = ctx.measureText(label).width + 10 * S.dpr;
            ctx.fillStyle = '#f472b6'; ctx.fillRect(box[0] - 3, box[1] - 20 * S.dpr, tw, 16 * S.dpr);
            ctx.fillStyle = '#1f0a16'; ctx.fillText(label, box[0] + 2 * S.dpr, box[1] - 8 * S.dpr);
          }
        }
      }
      drawables.forEach(function (dr) {
        var selectedProp = dr.kind === 'prop' && S.selectedProp && dr.prop.uid === S.selectedProp;
        var hl = dr.kind === 'inst' && S.highlight && dr.inst.cutoutId === S.highlight;
        if (!selectedProp && !hl) return;
        var b = dr.bbox;
        var bob = Math.sin(S.last / 180) * 4 * S.dpr;
        ctx.fillStyle = selectedProp ? '#60a5fa' : '#fbbf24';
        ctx.beginPath();
        var mx = (b[0] + b[2]) / 2, my = b[1] - 8 * S.dpr + bob;
        ctx.moveTo(mx - 7 * S.dpr, my - 10 * S.dpr); ctx.lineTo(mx + 7 * S.dpr, my - 10 * S.dpr); ctx.lineTo(mx, my); ctx.closePath();
        ctx.fill();
        if (selectedProp) { ctx.strokeStyle = '#60a5fa'; ctx.lineWidth = 2 * S.dpr; ctx.strokeRect(b[0], b[1], b[2] - b[0], b[3] - b[1]); }
      });
      ctx.restore();
    }

    function drawCursor() {
      if (!S.mouse.inside || !S.config) return;
      ctx.save();
      if (S.placing) {
        var fp = unprojectFloor(S.mouse.x, S.mouse.y);
        ctx.strokeStyle = '#60a5fa'; ctx.lineWidth = 2 * S.dpr; ctx.setLineDash([4 * S.dpr, 4 * S.dpr]);
        if (fp) {
          var p = project(fp.x, 0, fp.z);
          ctx.beginPath(); ctx.ellipse(p[0], p[1], 24 * S.dpr, 7 * S.dpr, 0, 0, Math.PI * 2); ctx.stroke();
        }
      } else {
        var ia = S.config.interaction || { radius: 0 };
        var fp2 = unprojectFloor(S.mouse.x, Math.max(S.mouse.y, S.horizon + 20));
        var dcam = fp2 ? fp2.z - CAM_Z : 10;
        var r = (ia.radius || 0) * S.f / dcam;
        if (r > 2) {
          ctx.strokeStyle = 'rgba(255,255,255,0.45)'; ctx.lineWidth = 1.5 * S.dpr; ctx.setLineDash([3 * S.dpr, 5 * S.dpr]);
          ctx.beginPath(); ctx.arc(S.mouse.x, S.mouse.y, r, 0, Math.PI * 2); ctx.stroke();
        }
      }
      ctx.restore();
    }

    function stats() {
      var perLayer = { back: 0, mid: 0, ground: 0, front: 0 };
      var perCutout = {};
      S.instances.forEach(function (i) { perLayer[i.layer]++; perCutout[i.layer + ':' + i.cutoutId] = (perCutout[i.layer + ':' + i.cutoutId] || 0) + 1; });
      return { total: S.instances.length, perLayer: perLayer, perCutout: perCutout, fps: S.fps, frameMs: Math.round((S.frameMs || 0) * 10) / 10, drawn: S.drawables.length, cameraX: S.cam.x,
        pieces: biomePieces().length, onPieces: S.instances.filter(function (i) { return i.onPiece; }).length };
    }

    // ------------------------------------------------------------------ input

    function evtPos(e) {
      var r = canvas.getBoundingClientRect();
      return { x: (e.clientX - r.left) * S.dpr, y: (e.clientY - r.top) * S.dpr };
    }
    function hitTest(x, y, kind) {
      for (var i = S.drawables.length - 1; i >= 0; i--) {
        var dr = S.drawables[i];
        if (kind && dr.kind !== kind) continue;
        var b = dr.bbox;
        if (b && x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) return dr;
      }
      return null;
    }
    canvas.addEventListener('mousemove', function (e) {
      var p = evtPos(e);
      S.mouse.vx = S.mouse.inside ? (p.x - S.mouse.x) / 0.016 : 0;
      S.mouse.x = p.x; S.mouse.y = p.y; S.mouse.inside = true;
      if (S.drag) {
        var fp = unprojectFloor(p.x, p.y);
        if (fp) { S.drag.prop.x = Math.round(fp.x * 100) / 100; S.drag.prop.z = Math.round(clamp(fp.z, -4.5, 30) * 100) / 100; }
      }
      if (S.pieceDrag) {
        var fp2 = unprojectFloor(p.x, p.y);
        if (fp2 && hooks.onPieceMoved) {
          var nx = Math.round((fp2.x - S.pieceDrag.dx) * 20) / 20;
          var nz = Math.round(clamp(fp2.z - S.pieceDrag.dz, -8, 60) * 20) / 20;
          hooks.onPieceMoved(S.pieceDrag.index, nx, nz);
        }
      }
      canvas.style.cursor = S.placing ? 'crosshair' : S.drag || S.pieceDrag ? 'grabbing' : hitTest(p.x, p.y, 'prop') || hitTest(p.x, p.y, 'set') ? 'grab' : 'default';
    });
    canvas.addEventListener('mouseleave', function () {
      S.mouse.inside = false;
      if (S.drag) { S.drag = null; if (hooks.onPropsChanged) hooks.onPropsChanged(S.props); }
      if (S.pieceDrag) { S.pieceDrag = null; if (hooks.onPieceDragEnd) hooks.onPieceDragEnd(); }
    });
    canvas.addEventListener('mousedown', function (e) {
      var p = evtPos(e);
      if (e.button !== 0) return;
      if (S.placing) {
        var fp = unprojectFloor(p.x, p.y);
        if (fp) {
          var prop = { uid: 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36), defId: S.placing, x: Math.round(fp.x * 100) / 100, z: Math.round(clamp(fp.z, -4.5, 30) * 100) / 100, scale: 1, flipped: false };
          S.props.push(prop);
          S.selectedProp = prop.uid;
          if (!e.shiftKey) S.placing = null;
          if (hooks.onPropsChanged) hooks.onPropsChanged(S.props);
          if (hooks.onPlacingChanged) hooks.onPlacingChanged(S.placing);
        }
        return;
      }
      var hit = hitTest(p.x, p.y, 'prop');
      if (hit && !hit.prop.cast) {
        S.drag = { prop: hit.prop };
        S.selectedProp = hit.prop.uid;
        if (hooks.onPropsChanged) hooks.onPropsChanged(S.props);
        e.preventDefault();
        return;
      }
      S.selectedProp = null;
      // topmost of (set piece, cutout) under the cursor: the later-drawn one wins
      var hitAny = null;
      for (var i = S.drawables.length - 1; i >= 0; i--) {
        var dr = S.drawables[i];
        if ((dr.kind !== 'set' && dr.kind !== 'inst') || !dr.bbox) continue;
        var bb = dr.bbox;
        if (p.x >= bb[0] && p.x <= bb[2] && p.y >= bb[1] && p.y <= bb[3]) { hitAny = dr; break; }
      }
      if (hitAny && hitAny.kind === 'set') {
        var piece = hitAny.piece;
        var fp3 = unprojectFloor(p.x, p.y) || { x: Number(piece.x) || 0, z: Number(piece.z) || 0 };
        S.selectedPiece = hitAny.pieceIndex;
        S.pieceDrag = { index: hitAny.pieceIndex, dx: fp3.x - (Number(piece.x) || 0), dz: fp3.z - (Number(piece.z) || 0) };
        if (hooks.onPieceSelected) hooks.onPieceSelected(hitAny.pieceIndex);
        e.preventDefault();
        return;
      }
      S.selectedPiece = null;
      if (hooks.onPieceSelected) hooks.onPieceSelected(null);
      if (hitAny && hooks.onPick) hooks.onPick(hitAny.inst);
    });
    window.addEventListener('mouseup', function () {
      if (S.drag) { S.drag = null; if (hooks.onPropsChanged) hooks.onPropsChanged(S.props); }
      if (S.pieceDrag) { S.pieceDrag = null; if (hooks.onPieceDragEnd) hooks.onPieceDragEnd(); }
    });
    window.addEventListener('keydown', function (e) {
      var tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape' && S.placing) { S.placing = null; if (hooks.onPlacingChanged) hooks.onPlacingChanged(null); }
      if ((e.key === 'Delete' || e.key === 'Backspace') && S.selectedProp) {
        api.removeProp(S.selectedProp);
        e.preventDefault();
      }
    });

    // ------------------------------------------------------------------ public API

    var api = {
      setConfig: function (config, what) {
        var replaced = config !== S.config;
        S.config = config;
        if (what === 'wind') return; // read live every frame
        if (what === 'look') { S.lookDirty = true; return; }
        if (what === 'layout' && !replaced) { S.layoutDirty = true; return; } // textures survive
        S.lookDirty = true; S.layoutDirty = true;
      },
      setView: function (v) {
        var changed = false;
        ['biome', 'epoch', 'seed'].forEach(function (k) { if (v[k] !== undefined && v[k] !== S[k]) { S[k] = v[k]; changed = true; } });
        if (changed) { S.lookDirty = true; S.layoutDirty = true; S.dyn = {}; if (v.biome !== undefined) S.selectedPiece = null; }
      },
      setOptions: function (o) {
        Object.keys(o).forEach(function (k) {
          if (k === 'layers') S.opts.layers = Object.assign({}, S.opts.layers, o.layers);
          else S.opts[k] = o[k];
        });
        if (o.keepClear !== undefined || o.enemyCount !== undefined) S.layoutDirty = true;
      },
      setCatalog: function (data) {
        S.cast = data && data.cast || null;
        S.catalog = {};
        (data && data.sprites || []).forEach(function (s) { S.catalog[s.id] = s; });
        if (S.cast) {
          [S.cast.player].concat(S.cast.opponents || []).forEach(function (f) {
            if (f) S.catalog['cast:' + f.id] = { id: 'cast:' + f.id, label: f.label, group: 'Cast', visual: f.visual };
          });
        }
        S.propTex = {};
      },
      setCutoutArt: function (list) {
        (list || []).forEach(function (c) {
          if (!c.found) return;
          loadImage(c.spritePath).then(function (img) { if (img) { S.cutoutArt[c.id] = trimImage(img); S.tex = {}; } });
        });
      },
      setProps: function (props) { S.props = (props || []).map(function (p) { return Object.assign({}, p); }); },
      getProps: function () { return S.props.map(function (p) { return Object.assign({}, p); }); },
      removeProp: function (uid) {
        S.props = S.props.filter(function (p) { return p.uid !== uid; });
        if (S.selectedProp === uid) S.selectedProp = null;
        if (hooks.onPropsChanged) hooks.onPropsChanged(S.props);
      },
      selectProp: function (uid) { S.selectedProp = uid; },
      selectPiece: function (index) { S.selectedPiece = index === undefined ? null : index; },
      surfaceAt: function (x, z) { return E.surfaceAt(S.footprints, x, z); },
      startPlacing: function (defId) { S.placing = defId || null; if (hooks.onPlacingChanged) hooks.onPlacingChanged(S.placing); },
      setHighlight: function (cutoutId) { S.highlight = cutoutId || null; },
      instances: function () { return S.instances.slice(); },
      stats: stats,
      /** Small thumbnail of a cutout's first card under the current epoch look. */
      thumbnail: function (cutoutId, size) {
        if (S.lookDirty) refreshLook();
        var cut = S.cutouts[cutoutId];
        var out = makeCanvas(size, size);
        if (!cut || !S.look) return out;
        var key = 'thumb|' + cutoutId + '|' + S.lookVersion;
        var t = S.tex[key] || (S.tex[key] = bakeCutoutCard(cut, designFor(cut), S.look, toneFor(null), 0, 1, 96, 'thumb|' + cutoutId));
        var g = out.getContext('2d');
        var s = Math.min(size / t.face.width, size / t.face.height);
        g.drawImage(t.face, (size - t.face.width * s) / 2, (size - t.face.height * s) / 2, t.face.width * s, t.face.height * s);
        return out;
      },
      debugState: function () { return S; },
    };
    resize();
    requestAnimationFrame(frame);
    return api;
  }

  window.StagePreview = { create: create, biomeTheme: biomeTheme };
})();
