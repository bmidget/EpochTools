/*
 * World Generator — the 2D town view. Towns are side-view 2D layouts (Stage Creator /towns): this draws one flat, as
 * the player sees it — sky, ground columns, platforms / stairs / ladders, building facades, in-town monuments, placed
 * items (placeables, drawn from their real art via /api/world/placeable-art), NPCs with names, eavesdrop perches and
 * exits. Every drawn thing returns a hit box so the page can select it.
 *
 * In "What can I do now" the page passes `statusOf(kind, id)` and the thing gets a status ring (available / one step
 * away / blocked / done); things that are hidden right now (their `when` flags do not hold) are drawn as ghosts.
 *
 * window.WGTown.draw(canvas, opts) → { boxes, cell }
 *   opts: { layout, defs, epoch, cell, labels, roll (a world town — "all options": absent parts dashed), focus (grey
 *           except what you can do now), oneAway (focus: one-step-away things too),
 *           npcs: [{ id, name, spotId, npcId, wanderer }], statusOf(kind, id), selected: { kind, id },
 *           propState(prop) → art state, onArt() (redraw when an image arrives), crisis (epoch crisis line) }
 */
(function () {
  'use strict';
  var E = window.StageEngine;

  var GROUND = {
    grass: ['#7FA656', '#5D8A3C'], sand: ['#E0B274', '#C99556'], snow: ['#E4EDF4', '#B9CFE0'], dirt: ['#B08968', '#8A6646'],
    path: ['#C2A27A', '#9A7B55'], cobble: ['#B9B2A3', '#8A847A'], stone: ['#A5A9B0', '#7E838C'], boards: ['#B08155', '#7A5232'],
    ash: ['#5B3B33', '#FF7A3A'], flagstone: ['#A9A39A', '#7C766C'],
  };
  var SKY = {
    desert: ['#f6d8a8', '#fbeedd'], forest: ['#a7d3c4', '#e4f1e6'], fire_mountain: ['#d98b6a', '#f3c7a6'], tundra: ['#b9d3ea', '#eef5fb'],
  };
  var EPOCH_TINT = { stone_age: '#c7a27a', fantasy: '#ffffff', sci_fi: '#8fb8e8' };
  var STATUS = {
    available: { color: '#34d399', label: 'can do now' },
    one_away: { color: '#fbbf24', label: 'one step away' },
    blocked: { color: '#94a3b8', label: 'blocked' },
    done: { color: '#60a5fa', label: 'done' },
    hidden: { color: '#a78bfa', label: 'hidden now' },
  };

  var art = {};
  function artImage(id, epoch, state, onArt) {
    var key = id + '|' + epoch + '|' + state;
    var hit = art[key];
    if (hit) return hit.ok ? hit.img : null;
    var img = new Image();
    art[key] = { img: img, ok: false };
    img.onload = function () { art[key].ok = true; if (onArt) onArt(); };
    img.onerror = function () { art[key].failed = true; };
    img.src = '/api/world/placeable-art?id=' + encodeURIComponent(id) + '&epoch=' + encodeURIComponent(epoch || '') + '&state=' + encodeURIComponent(state || '');
    return null;
  }

  function hashHue(s) {
    var h = 0;
    s = String(s || '');
    for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return h % 360;
  }
  function mix(a, b, t) { return E && E.mixColor ? E.mixColor(a, b, t) : a; }
  function rr(g, x, y, w, h, r) {
    var q = Math.max(0, Math.min(r, w / 2, h / 2));
    g.beginPath();
    g.moveTo(x + q, y); g.arcTo(x + w, y, x + w, y + h, q); g.arcTo(x + w, y + h, x, y + h, q); g.arcTo(x, y + h, x, y, q); g.arcTo(x, y, x + w, y, q);
    g.closePath();
  }

  /** A status ring + glow around a box (What can I do now). */
  function statusRing(g, x0, y0, x1, y1, st, selected, d) {
    var s = STATUS[st];
    if (!s && !selected) return;
    g.save();
    var col = s ? s.color : '#ffffff';
    if (st === 'available') { g.shadowColor = col; g.shadowBlur = 14 * d; }
    g.strokeStyle = selected ? '#ffffff' : col;
    g.lineWidth = (selected ? 3.2 : st === 'available' ? 2.6 : 1.8) * d;
    g.setLineDash(st === 'blocked' || st === 'hidden' ? [5 * d, 4 * d] : []);
    rr(g, x0 - 4 * d, y0 - 4 * d, x1 - x0 + 8 * d, y1 - y0 + 8 * d, 6 * d);
    g.stroke();
    g.restore();
    if (s && st !== 'blocked') {
      var ic = st === 'available' ? '!' : st === 'one_away' ? '…' : st === 'done' ? '✓' : '?';
      g.save();
      g.fillStyle = col;
      g.beginPath(); g.arc(x1 + 2 * d, y0 - 2 * d, 7 * d, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#0b1220';
      g.font = 'bold ' + Math.round(10 * d) + 'px ui-sans-serif, system-ui, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(ic, x1 + 2 * d, y0 - 1.5 * d);
      g.restore();
    }
  }

  function tag(g, x, y, text, bg, fg, fs, d) {
    g.save();
    g.font = '600 ' + fs + 'px ui-sans-serif, system-ui, sans-serif';
    var w = g.measureText(text).width + fs * 0.9;
    g.fillStyle = bg;
    rr(g, x - w / 2, y - fs - 3 * d, w, fs + 6 * d, 4 * d);
    g.fill();
    g.fillStyle = fg;
    g.textAlign = 'center';
    g.fillText(text, x, y);
    g.restore();
    return w;
  }

  function roofFor(type) {
    if (type === 'chapel') return 'spire';
    if (type === 'watchtower') return 'crenel';
    if (type === 'castle_gate') return 'crenel';
    if (type === 'market_stall') return 'awning';
    if (type === 'stable') return 'flat';
    return 'gable';
  }

  function drawBuilding(g, X, Y, cell, b, box, absent, epoch, d, ruined) {
    var def = box.def || { color: '#c9a66b', label: b.type };
    var x0 = X(b.x), x1 = X(b.x + box.w), yb = Y(b.y), yt = Y(b.y + box.h);
    var base = mix(def.color || '#c9a66b', EPOCH_TINT[epoch] || '#ffffff', 0.12);
    var roof = roofFor(b.type);
    g.save();
    g.globalAlpha = absent ? 0.33 : 1;
    var wallTop = roof === 'gable' || roof === 'spire' ? yt + cell * 1.1 : yt;
    // wall
    g.fillStyle = base;
    g.fillRect(x0, wallTop, x1 - x0, yb - wallTop);
    // timber / stone texture
    g.strokeStyle = mix(base, '#000000', 0.22);
    g.lineWidth = 1 * d;
    for (var k = 1; k < box.h; k++) { var yy = yb - k * cell; if (yy > wallTop + 2) { g.beginPath(); g.moveTo(x0, yy); g.lineTo(x1, yy); g.globalAlpha = (absent ? 0.33 : 1) * 0.25; g.stroke(); } }
    g.globalAlpha = absent ? 0.33 : 1;
    // roof
    g.fillStyle = mix(base, '#3b1f12', 0.55);
    if (roof === 'gable') {
      g.beginPath(); g.moveTo(x0 - cell * 0.35, wallTop); g.lineTo((x0 + x1) / 2, yt - cell * 0.2); g.lineTo(x1 + cell * 0.35, wallTop); g.closePath(); g.fill();
    } else if (roof === 'spire') {
      g.beginPath(); g.moveTo(x0 - cell * 0.2, wallTop); g.lineTo((x0 + x1) / 2, yt - cell * 1.4); g.lineTo(x1 + cell * 0.2, wallTop); g.closePath(); g.fill();
    } else if (roof === 'crenel') {
      for (var c = x0; c < x1 - 1; c += cell * 0.8) g.fillRect(c, yt - cell * 0.45, cell * 0.45, cell * 0.5);
      g.fillRect(x0, yt - 2 * d, x1 - x0, cell * 0.25);
    } else if (roof === 'awning') {
      var n = Math.max(3, Math.round((x1 - x0) / (cell * 0.6)));
      for (var i = 0; i < n; i++) {
        g.fillStyle = i % 2 ? '#f4ead5' : mix(def.color || '#d9a441', '#b91c1c', 0.45);
        g.fillRect(x0 - cell * 0.2 + i * ((x1 - x0 + cell * 0.4) / n), yt, (x1 - x0 + cell * 0.4) / n + 1, cell * 0.55);
      }
    } else {
      g.fillRect(x0 - cell * 0.15, yt - cell * 0.2, x1 - x0 + cell * 0.3, cell * 0.3);
    }
    // windows
    if (b.type !== 'market_stall') {
      g.fillStyle = mix('#fde68a', base, 0.25);
      for (var wy = 1; wy < box.h - 1; wy += 2) {
        for (var wx = 0; wx < box.w; wx++) {
          if (wx === box.door || wx === box.door - 1 && box.w > 5) continue;
          if ((wx + wy) % 2) continue;
          var px = X(b.x + wx) + cell * 0.25, py = Y(b.y + wy + 1.6);
          if (py < wallTop + 2) continue;
          g.fillRect(px, py, cell * 0.5, cell * 0.6);
          g.strokeStyle = mix(base, '#000000', 0.5);
          g.strokeRect(px, py, cell * 0.5, cell * 0.6);
        }
      }
    }
    // door
    g.fillStyle = b.interiorStageId ? '#2a170b' : '#4a2c17';
    var dx = X(b.x + box.door) + cell * 0.15, dw = cell * 0.7, dh = Math.min(cell * 1.7, yb - wallTop - 2);
    rr(g, dx, yb - dh, dw, dh, cell * 0.25);
    g.fill();
    if (b.interiorStageId) { g.fillStyle = '#fbbf24'; g.beginPath(); g.arc(dx + dw * 0.78, yb - dh * 0.45, 1.8 * d, 0, Math.PI * 2); g.fill(); }
    if (ruined) {
      // a ruined / inactive town: broken roof line, cracks, boarded windows
      g.fillStyle = 'rgba(40,32,28,0.55)';
      g.beginPath();
      g.moveTo(x0 + (x1 - x0) * 0.45, yt - cell * 0.4);
      g.lineTo(x0 + (x1 - x0) * 0.58, wallTop + cell * 0.9);
      g.lineTo(x0 + (x1 - x0) * 0.72, wallTop + cell * 0.3);
      g.lineTo(x0 + (x1 - x0) * 0.85, yt - cell * 0.2);
      g.closePath();
      g.fill();
      g.strokeStyle = 'rgba(30,20,14,0.7)';
      g.lineWidth = 1.3 * d;
      g.beginPath();
      g.moveTo(x0 + (x1 - x0) * 0.2, wallTop + cell * 0.5); g.lineTo(x0 + (x1 - x0) * 0.3, wallTop + cell * 1.4); g.lineTo(x0 + (x1 - x0) * 0.24, wallTop + cell * 2.2);
      g.moveTo(x1 - cell * 0.4, yb - cell * 0.3); g.lineTo(x1 - cell * 0.9, yb - cell * 1.2);
      g.stroke();
      g.fillStyle = 'rgba(90,80,70,0.9)';
      g.fillRect(x0 - cell * 0.3, yb - cell * 0.25, cell * 0.9, cell * 0.25);
      g.fillRect(x1 - cell * 0.5, yb - cell * 0.18, cell * 0.7, cell * 0.18);
    }
    // outline
    g.strokeStyle = absent ? '#f87171' : 'rgba(20,12,4,0.85)';
    g.setLineDash(absent ? [5 * d, 4 * d] : []);
    g.lineWidth = 1.4 * d;
    g.strokeRect(x0, wallTop, x1 - x0, yb - wallTop);
    g.restore();
    return { x0: x0 - cell * 0.35, x1: x1 + cell * 0.35, y0: yt - cell * (roof === 'spire' ? 1.4 : 0.3), y1: yb };
  }

  function drawLandmark(g, X, Y, cell, l, box, d) {
    var def = box.def || { color: '#b9b2a3', label: l.key };
    var x0 = X(l.x), x1 = X(l.x + box.w), yb = Y(l.y), yt = Y(l.y + box.h);
    var col = def.color || '#b9b2a3';
    g.save();
    g.fillStyle = mix(col, '#000000', 0.2);
    g.fillRect(x0, yb - cell * 0.5, x1 - x0, cell * 0.5);
    g.fillStyle = col;
    if (/fountain/.test(l.key)) {
      g.fillRect(x0 + cell * 0.2, yb - cell * 1.2, x1 - x0 - cell * 0.4, cell * 0.7);
      g.fillRect((x0 + x1) / 2 - cell * 0.25, yt + cell * 0.6, cell * 0.5, yb - yt - cell * 1.6);
      g.fillStyle = 'rgba(191,227,255,0.85)';
      g.beginPath(); g.ellipse((x0 + x1) / 2, yt + cell * 0.7, (x1 - x0) * 0.3, cell * 0.5, 0, Math.PI, 0); g.fill();
    } else if (/bell/.test(l.key)) {
      g.fillRect(x0 + cell * 0.2, yt, cell * 0.3, yb - yt); g.fillRect(x1 - cell * 0.5, yt, cell * 0.3, yb - yt); g.fillRect(x0, yt, x1 - x0, cell * 0.3);
      g.beginPath(); g.moveTo((x0 + x1) / 2 - cell * 0.6, yt + cell * 2); g.quadraticCurveTo((x0 + x1) / 2, yt - cell * 0.2, (x0 + x1) / 2 + cell * 0.6, yt + cell * 2); g.closePath(); g.fill();
    } else {
      g.beginPath(); g.moveTo(x0 + cell * 0.3, yb - cell * 0.5); g.lineTo(x0 + cell * 0.6, yt + cell * 0.4); g.lineTo((x0 + x1) / 2, yt); g.lineTo(x1 - cell * 0.6, yt + cell * 0.4); g.lineTo(x1 - cell * 0.3, yb - cell * 0.5); g.closePath(); g.fill();
    }
    g.strokeStyle = 'rgba(20,12,4,0.7)';
    g.lineWidth = 1.2 * d;
    g.strokeRect(x0, yb - cell * 0.5, x1 - x0, cell * 0.5);
    g.restore();
    return { x0: x0, x1: x1, y0: yt, y1: yb };
  }

  function drawFigure(g, cx, yb, cell, hue, faded, named, d) {
    var h = cell * 1.75;
    g.save();
    g.globalAlpha = faded ? 0.35 : 1;
    var body = 'hsl(' + hue + ',45%,' + (named ? 42 : 55) + '%)';
    g.fillStyle = 'rgba(0,0,0,0.25)';
    g.beginPath(); g.ellipse(cx, yb, cell * 0.45, cell * 0.12, 0, 0, Math.PI * 2); g.fill();
    g.fillStyle = body;
    g.beginPath(); g.moveTo(cx - cell * 0.38, yb); g.lineTo(cx - cell * 0.24, yb - h * 0.62); g.lineTo(cx + cell * 0.24, yb - h * 0.62); g.lineTo(cx + cell * 0.38, yb); g.closePath(); g.fill();
    g.fillStyle = '#f1d3b3';
    g.beginPath(); g.arc(cx, yb - h * 0.76, cell * 0.24, 0, Math.PI * 2); g.fill();
    g.fillStyle = 'hsl(' + hue + ',35%,25%)';
    g.beginPath(); g.arc(cx, yb - h * 0.8, cell * 0.25, Math.PI, 0); g.fill();
    g.strokeStyle = 'rgba(20,12,4,0.75)';
    g.lineWidth = 1 * d;
    g.beginPath(); g.arc(cx, yb - h * 0.76, cell * 0.24, 0, Math.PI * 2); g.stroke();
    g.restore();
    return { x0: cx - cell * 0.45, x1: cx + cell * 0.45, y0: yb - h, y1: yb };
  }

  function draw(cv, o) {
    var lay = o.layout;
    var g = cv.getContext('2d');
    var dpr = window.devicePixelRatio || 1;
    var d = dpr;
    var cell = (o.cell || 30) * dpr;
    var Wd = lay.size.width, Hd = lay.size.height;
    var padTop = 30 * d, padBottom = 10 * d, padX = 24 * d;
    cv.width = Math.round(Wd * cell + padX * 2);
    cv.height = Math.round((Hd + 1.5) * cell + padTop + padBottom);
    cv.style.width = cv.width / dpr + 'px';
    cv.style.height = cv.height / dpr + 'px';
    var ox = padX, oy = cv.height - padBottom;
    var X = function (x) { return ox + x * cell; };
    var Y = function (y) { return oy - y * cell; };
    var boxes = [];
    var statusOf = o.statusOf || function () { return null; };
    var sel = o.selected || {};
    var fs = Math.max(10 * d, Math.round(cell * 0.36));
    // focus (▶ What can I do now): the town is drawn grey and dim; what you can do stays in colour, rings on top
    var base = o.focus ? 'saturate(0.15) brightness(0.62)' : 'none';
    var shown = function (st) { return st === 'available' || (st === 'one_away' && !!o.oneAway); };
    var lit = function (st) { return !!o.focus && shown(st); };
    var rings = [];
    var ring = function (g0, x0, y0, x1, y1, st, selected, d0) {
      if (o.focus && !shown(st) && !selected) return;
      rings.push([g0, x0, y0, x1, y1, st, selected, d0]);
    };
    g.filter = base;
    // sky
    var sky = SKY[lay.biomeId] || ['#c7d6e6', '#eef2f6'];
    var grd = g.createLinearGradient(0, 0, 0, cv.height);
    grd.addColorStop(0, mix(sky[0], EPOCH_TINT[o.epoch] || '#ffffff', 0.25));
    grd.addColorStop(1, sky[1]);
    g.fillStyle = grd;
    g.fillRect(0, 0, cv.width, cv.height);
    // distant hills
    g.fillStyle = mix(sky[0], '#4b5563', 0.35);
    g.globalAlpha = 0.35;
    g.beginPath(); g.moveTo(0, cv.height);
    for (var hx = 0; hx <= cv.width; hx += 24 * d) g.lineTo(hx, oy - (Hd * 0.45 + Math.sin(hx / (140 * d)) * 1.6 + Math.sin(hx / (53 * d)) * 0.6) * cell);
    g.lineTo(cv.width, cv.height); g.closePath(); g.fill();
    g.globalAlpha = 1;
    // ground
    var gc = GROUND[lay.groundTerrain] || GROUND.grass;
    for (var x = 0; x < Wd; x++) {
      var top = lay.ground[x];
      g.fillStyle = mix(gc[0], '#3b2a1a', 0.25);
      g.fillRect(X(x), Y(top), Math.ceil(cell) + 1, top * cell + padBottom);
      g.fillStyle = gc[0];
      g.fillRect(X(x), Y(top), Math.ceil(cell) + 1, cell * 0.35);
      g.fillStyle = gc[1];
      g.fillRect(X(x), Y(top) + cell * 0.35, Math.ceil(cell) + 1, 2 * d);
    }
    g.fillStyle = 'rgba(0,0,0,0.22)';
    for (var x2 = 1; x2 < Wd; x2++) if (lay.ground[x2] !== lay.ground[x2 - 1]) g.fillRect(X(x2) - 1 * d, Y(Math.max(lay.ground[x2], lay.ground[x2 - 1])), 2 * d, Math.abs(lay.ground[x2] - lay.ground[x2 - 1]) * cell);
    // buildings (back layer)
    var rollB = {};
    if (o.roll && o.roll.roll) o.roll.roll.buildings.forEach(function (b) { rollB[b.id] = b; });
    var labels = [];
    (lay.buildings || []).forEach(function (b) {
      var box = E.buildingBox(o.defs, b);
      var r = rollB[b.id];
      var absent = !!(r && !r.present);
      var st = statusOf('building', b.id);
      g.filter = lit(st) ? 'none' : o.ruined ? (o.focus ? 'saturate(0.1) brightness(0.55)' : 'saturate(0.3) brightness(0.82)') : base;
      var bb = drawBuilding(g, X, Y, cell, b, box, absent, o.epoch, d, !!o.ruined);
      g.filter = base;
      ring(g, bb.x0, bb.y0, bb.x1, bb.y1, st, sel.kind === 'building' && sel.id === b.id, d);
      boxes.push({ kind: 'building', id: b.id, x0: bb.x0, y0: bb.y0, x1: bb.x1, y1: bb.y1, label: (b.label || (box.def && box.def.label) || b.type) + (b.interiorStageId ? ' — door to ' + b.interiorStageId : '') });
      if (o.labels !== false) labels.push({ x: (bb.x0 + bb.x1) / 2, y: bb.y0 - 4 * d, text: (b.label || (box.def && box.def.label) || b.type) + (r && !r.required ? ' · ' + r.chance + '% ' + (absent ? '✗' : '✓') : '') + (b.interiorStageId ? ' ⌂' : ''), bg: absent ? 'rgba(127,29,29,0.85)' : 'rgba(30,20,10,0.78)', fg: '#fef3c7' });
    });
    // platforms, stairs, ladders
    (lay.platforms || []).forEach(function (p) {
      g.fillStyle = '#8a5a34';
      for (var s = 0; s < p.w; s += 3) g.fillRect(X(p.x + s) + cell * 0.4, Y(p.y), cell * 0.2, p.y * cell - (lay.ground[Math.min(Wd - 1, p.x + s)] || 0) * cell);
      g.fillStyle = '#b07a47';
      g.fillRect(X(p.x), Y(p.y), p.w * cell, Math.max(3 * d, cell * 0.28));
      g.fillStyle = 'rgba(0,0,0,0.25)';
      g.fillRect(X(p.x), Y(p.y) + cell * 0.28, p.w * cell, 2 * d);
    });
    (lay.stairs || []).forEach(function (s) {
      var dir = s.dir === 'left' ? -1 : 1;
      for (var i = 0; i < s.run; i++) {
        var cx = s.x + dir * i;
        g.fillStyle = mix('#b98a5e', '#000000', i % 2 ? 0.08 : 0);
        g.fillRect(X(cx), Y(s.y + i + 1), cell, (s.y + i + 1 - (lay.ground[Math.max(0, Math.min(Wd - 1, cx))] || 0)) * cell);
      }
    });
    (lay.ladders || []).forEach(function (l) {
      var ya = Y(Math.max(l.y0, l.y1)), yb = Y(Math.min(l.y0, l.y1));
      g.strokeStyle = '#7a4a26'; g.lineWidth = 2.2 * d;
      g.beginPath(); g.moveTo(X(l.x) + cell * 0.25, ya); g.lineTo(X(l.x) + cell * 0.25, yb); g.moveTo(X(l.x) + cell * 0.75, ya); g.lineTo(X(l.x) + cell * 0.75, yb);
      for (var r2 = ya + cell * 0.3; r2 < yb; r2 += cell * 0.4) { g.moveTo(X(l.x) + cell * 0.25, r2); g.lineTo(X(l.x) + cell * 0.75, r2); }
      g.stroke();
    });
    // landmarks
    (lay.landmarks || []).forEach(function (l) {
      var box = E.landmarkBox(o.defs, l);
      var bb = drawLandmark(g, X, Y, cell, l, box, d);
      var st = statusOf('landmark', l.id);
      ring(g, bb.x0, bb.y0, bb.x1, bb.y1, st, sel.kind === 'landmark' && sel.id === l.id, d);
      boxes.push({ kind: 'landmark', id: l.id, x0: bb.x0, y0: bb.y0, x1: bb.x1, y1: bb.y1, label: '★ ' + ((box.def && box.def.label) || l.key) });
      if (o.labels !== false) labels.push({ x: (bb.x0 + bb.x1) / 2, y: bb.y0 - 4 * d, text: '★ ' + ((box.def && box.def.label) || l.key), bg: 'rgba(88,28,135,0.85)', fg: '#f5f3ff' });
    });
    // props, by depth lane
    var propPresent = {};
    if (o.roll && o.roll.props) o.roll.props.forEach(function (p) { propPresent[p.id] = p.present; });
    var props = (lay.props || []).slice();
    if (o.roll && o.roll.props && o.allProps) {
      o.allProps.forEach(function (p) { if (!props.some(function (q) { return q.id === p.id; })) props.push(p); });
    }
    var order = { back: 0, street: 1, front: 2 };
    props.sort(function (a, b) { return (order[a.depth] || 1) - (order[b.depth] || 1); });
    function drawProp(p) {
      var item = o.placeables ? o.placeables[p.placeableId] : null;
      var bu = o.brickUnits || 1.2;
      var wB = item && item.size ? (Number(item.size.width) || 1) / bu : 1;
      var hB = item && item.size && Array.isArray(item.size.height) ? ((item.size.height[0] + item.size.height[1]) / 2) / bu : 1;
      var scale = p.depth === 'front' ? 1.08 : p.depth === 'back' ? 0.94 : 1;
      var cx = X(p.x), yb = Y((p.y || 0) + (p.lift || 0)) + (p.depth === 'front' ? cell * 0.15 : 0);
      var state = o.propState ? o.propState(p, item) : '';
      var st = statusOf('prop', p.id);
      var absent = o.roll && propPresent[p.id] === false;
      var img = item && !absent ? artImage(p.placeableId, o.epoch, state, o.onArt) : null;
      var h = hB * cell * scale, w = img ? h * (img.naturalWidth / Math.max(1, img.naturalHeight)) : wB * cell * scale;
      g.save();
      if (lit(st)) g.filter = 'none';
      if (st === 'hidden' || absent) g.globalAlpha = 0.3;
      if (img) {
        g.translate(cx, 0);
        if (p.flip && o.mirrored) g.scale(-1, 1);
        g.drawImage(img, -w / 2, yb - h, w, h);
      } else {
        g.fillStyle = absent ? 'transparent' : '#fbbf24';
        g.strokeStyle = '#78350f';
        g.lineWidth = 1.2 * d;
        g.setLineDash(absent ? [4 * d, 3 * d] : []);
        g.strokeRect(cx - w / 2, yb - h, w, h);
      }
      g.restore();
      ring(g, cx - w / 2, yb - h, cx + w / 2, yb, st, sel.kind === 'prop' && sel.id === p.id, d);
      boxes.push({ kind: 'prop', id: p.id, x0: cx - w / 2, y0: yb - h, x1: cx + w / 2, y1: yb, label: (item ? item.name : p.placeableId) + (absent ? ' (not rolled in)' : '') });
    }
    props.filter(function (p) { return p.depth === 'back'; }).forEach(drawProp);
    // spots: NPC figures and perches
    var npcBySpot = {};
    (o.npcs || []).forEach(function (n) { if (n.spotId) npcBySpot[n.spotId] = n; });
    var chosen = {};
    if (o.roll && o.roll.roll) o.roll.roll.npcs.forEach(function (n) { if (n.present) chosen[n.spotId] = true; });
    (lay.spots || []).forEach(function (s) {
      var cx = X(s.x + 0.5), yb = Y(s.y);
      if (s.kind === 'perch') {
        var st = statusOf('perch', s.id);
        g.save();
        if (lit(st)) g.filter = 'none';
        g.fillStyle = '#7c3aed';
        g.beginPath(); g.arc(cx, yb - cell * 0.55, cell * 0.38, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#f5f3ff';
        g.font = Math.round(cell * 0.45) + 'px ui-sans-serif, system-ui, sans-serif';
        g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText('👂', cx, yb - cell * 0.52);
        g.restore();
        ring(g, cx - cell * 0.4, yb - cell * 0.95, cx + cell * 0.4, yb - cell * 0.15, st, sel.kind === 'perch' && sel.id === s.id, d);
        boxes.push({ kind: 'perch', id: s.id, x0: cx - cell * 0.5, y0: yb - cell, x1: cx + cell * 0.5, y1: yb, label: '👂 ' + (s.label || s.id) });
        return;
      }
      var n = npcBySpot[s.id];
      var faded = o.roll ? !chosen[s.id] : !n;
      var st2 = n ? statusOf('npc', n.id) : null;
      if (st2 === 'hidden') faded = true;
      if (lit(st2)) g.filter = 'none';
      var bb = drawFigure(g, cx, yb, cell, hashHue(n ? n.npcId || n.id : s.id), faded, !!(n && n.npcId), d);
      g.filter = base;
      ring(g, bb.x0, bb.y0, bb.x1, bb.y1, st2, n && sel.kind === 'npc' && sel.id === n.id, d);
      boxes.push({ kind: n ? 'npc' : 'spot', id: n ? n.id : s.id, x0: bb.x0, y0: bb.y0, x1: bb.x1, y1: bb.y1, label: n ? n.name + ' — ' + (s.label || s.id) : (s.label || s.id) + ' (empty)' });
      if (o.labels !== false && (n || o.roll)) labels.push({ x: cx, y: bb.y0 - 3 * d, text: n ? n.name + (n.wanderer ? ' ✦' : '') : (s.params && s.params.npcId ? s.params.npcId : (s.params && s.params.group) || 'NPC place'), bg: n && n.npcId ? 'rgba(12,74,110,0.9)' : 'rgba(51,65,85,0.85)', fg: '#e0f2fe', small: true });
    });
    props.filter(function (p) { return p.depth !== 'back'; }).forEach(drawProp);
    // exits
    (lay.exits || []).forEach(function (e) {
      var right = e.side === 'right';
      var ex = right ? X(Wd) - 2 * d : X(0) + 2 * d, ey = Y(e.y);
      g.save();
      g.fillStyle = '#6b4423';
      g.fillRect(ex - 2 * d, ey - cell * 1.6, 4 * d, cell * 1.6);
      g.fillStyle = e.required ? '#f59e0b' : '#38bdf8';
      g.beginPath();
      var dir = right ? 1 : -1;
      var sx = ex - dir * cell * 0.9;
      g.moveTo(sx, ey - cell * 1.55); g.lineTo(ex + dir * cell * 0.25, ey - cell * 1.55); g.lineTo(ex + dir * cell * 0.55, ey - cell * 1.3); g.lineTo(ex + dir * cell * 0.25, ey - cell * 1.05); g.lineTo(sx, ey - cell * 1.05); g.closePath();
      g.fill();
      g.restore();
      boxes.push({ kind: 'exit', id: e.id, x0: Math.min(sx, ex) - 4 * d, x1: Math.max(sx, ex) + cell * 0.6, y0: ey - cell * 1.6, y1: ey, label: 'Exit ' + e.id + ' (' + e.side + ')' });
    });
    // labels last, nudged so they don't collide
    var placed = [];
    labels.forEach(function (l) {
      var fsz = l.small ? Math.round(fs * 0.85) : fs;
      g.font = '600 ' + fsz + 'px ui-sans-serif, system-ui, sans-serif';
      var w = g.measureText(l.text).width + fsz;
      var y = l.y;
      for (var k = 0; k < 6; k++) {
        var hit = placed.some(function (p) { return Math.abs(p.x - l.x) < (p.w + w) / 2 && Math.abs(p.y - y) < fsz + 6 * d; });
        if (!hit) break;
        y -= fsz + 6 * d;
      }
      placed.push({ x: l.x, y: y, w: w });
      tag(g, l.x, y, l.text, l.bg, l.fg, fsz, d);
    });
    g.filter = 'none';
    rings.forEach(function (args) { statusRing.apply(null, args); });
    return { boxes: boxes, cell: cell, dpr: dpr };
  }

  window.WGTown = { draw: draw, STATUS: STATUS, artImage: artImage };
})();
