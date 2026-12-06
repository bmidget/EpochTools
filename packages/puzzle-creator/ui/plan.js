/* Puzzle Builder — World Kit plan view: the baked 3D layout seen from above, camera at the bottom.
 *
 * window.PuzzlePlan.draw(canvas, kit, { kept?: string[] | null, selected?: id, hover?: [c, r] }) -> { cellAt(px, py) }
 */
(function () {
  'use strict';

  var ANIM_COLORS = { walk: '#34d399', jump: '#60a5fa', drop: '#93c5fd', climb: '#a78bfa', ride: '#f59e0b', push: '#fb7185' };
  var AREA_COLORS = ['#3f5b45', '#4f6d8a', '#6a5a8e', '#8a5a6e', '#8a7a4e', '#5e8a7a', '#7a5e8a'];

  function draw(canvas, kit, opts) {
    opts = opts || {};
    var dpr = window.devicePixelRatio || 1;
    var rect = canvas.getBoundingClientRect();
    var W = Math.max(200, Math.round(rect.width * dpr)), H = Math.max(160, Math.round(rect.height * dpr));
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    var g = canvas.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#0b1220';
    g.fillRect(0, 0, W, H);
    if (!kit) return { cellAt: function () { return null; } };
    var c0 = kit.grid.cols[0], c1 = kit.grid.cols[1], rows = kit.grid.rows[1];
    var margin = 34 * dpr;
    var px = Math.max(6 * dpr, Math.min((W - margin * 2) / Math.max(1, c1 - c0), (H - margin * 2 - 18 * dpr) / Math.max(1, rows)));
    var ox = (W - (c1 - c0) * px) / 2, oy = (H - 18 * dpr - rows * px) / 2;
    var X = function (c) { return ox + (c - c0) * px; };
    var Y = function (r) { return oy + (rows - r) * px; }; // top edge of row r is Y(r + 1)
    var cx = function (c) { return X(c) + px / 2; };
    var cy = function (r) { return Y(r + 1) + px / 2; };
    var kept = opts.kept || null;
    var dropped = function (routes) { return kept && routes && !routes.some(function (r) { return kept.indexOf(r) >= 0; }); };
    var areaIndex = {};
    (kit.areas || []).forEach(function (a, i) { areaIndex[a.id] = i; });
    var maxY = 0;
    (kit.areas || []).forEach(function (a) { maxY = Math.max(maxY, a.y); });

    // Cells
    (kit.cells || []).forEach(function (cell) {
      var c = cell.cell[0], r = cell.cell[1];
      if (cell.wall) { g.fillStyle = '#57534e'; }
      else {
        var a = (kit.areas || [])[areaIndex[cell.area]];
        var base = AREA_COLORS[areaIndex[cell.area] % AREA_COLORS.length];
        g.fillStyle = base;
        g.globalAlpha = a ? 0.55 + 0.45 * (maxY > 0 ? a.y / maxY : 0) : 0.6;
      }
      g.fillRect(X(c) + 0.5, Y(r + 1) + 0.5, px - 1, px - 1);
      g.globalAlpha = 1;
    });
    if (kit.room) {
      kit.room.map.forEach(function (row, y) {
        for (var x = 0; x < row.length; x++) {
          if (row.charAt(x) !== '~') continue;
          var kc = kit.room.origin[0] + x, kr = kit.room.origin[1] + (kit.room.rows - 1 - y);
          g.fillStyle = '#050608';
          g.fillRect(X(kc) + px * 0.12, Y(kr + 1) + px * 0.12, px * 0.76, px * 0.76);
        }
      });
    }
    // Grid lines
    g.strokeStyle = 'rgba(255,255,255,0.06)';
    g.lineWidth = 1;
    for (var c = c0; c <= c1; c++) { g.beginPath(); g.moveTo(X(c), Y(rows)); g.lineTo(X(c), Y(0)); g.stroke(); }
    for (var r = 0; r <= rows; r++) { g.beginPath(); g.moveTo(X(c0), Y(r)); g.lineTo(X(c1), Y(r)); g.stroke(); }

    // Edges (segments in units → cells)
    var cs = kit.grid.cellSize;
    (kit.edges || []).forEach(function (e) {
      var fx = ox + (e.from[0] / cs - c0) * px, fy = oy + (rows - e.from[1] / cs) * px;
      var tx = ox + (e.to[0] / cs - c0) * px, ty = oy + (rows - e.to[1] / cs) * px;
      g.save();
      if (e.type === 'open') { g.strokeStyle = '#22c55e'; g.lineWidth = 4 * dpr; }
      else if (e.type === 'wall') { g.strokeStyle = '#d6a96b'; g.lineWidth = 5 * dpr; }
      else { g.strokeStyle = '#fb923c'; g.lineWidth = 2.5 * dpr; g.setLineDash([6 * dpr, 4 * dpr]); }
      if (e.link) { g.strokeStyle = '#ffffff'; g.setLineDash([2 * dpr, 3 * dpr]); g.lineWidth = 2 * dpr; }
      g.beginPath(); g.moveTo(fx, fy); g.lineTo(tx, ty); g.stroke();
      g.restore();
    });

    // Area labels
    g.font = 'bold ' + (11 * dpr) + 'px ui-sans-serif, system-ui';
    (kit.areas || []).forEach(function (a) {
      if (!a.bounds) return;
      // Ground areas are labelled at their front (bottom), raised ones at their back (top): no collisions.
      var lx = X(a.bounds.c0) + 4 * dpr, ly = a.kind === 'ground' ? Y(a.bounds.r0) - 6 * dpr : Y(a.bounds.r1) + 14 * dpr;
      var t = a.name + ' · y ' + a.y + (a.start ? ' · start' : '') + (a.goal ? ' · goal' : '');
      g.fillStyle = 'rgba(2,6,23,0.7)';
      g.fillRect(lx - 3 * dpr, ly - 11 * dpr, g.measureText(t).width + 6 * dpr, 15 * dpr);
      g.fillStyle = '#f8fafc';
      g.fillText(t, lx, ly);
    });

    // Links
    (kit.links || []).forEach(function (l) {
      var pts = [l.start.cell];
      if (l.through) pts.push(l.through.cell);
      pts.push(l.end.cell);
      var col = ANIM_COLORS[l.animation] || '#e5e7eb';
      g.save();
      g.globalAlpha = dropped(l.routes) ? 0.2 : 0.95;
      g.strokeStyle = col; g.fillStyle = col; g.lineWidth = 2.5 * dpr;
      var off = l.twoWay ? 0 : px * 0.12;
      g.beginPath();
      pts.forEach(function (p, i) { var x = cx(p[0]) + off, y = cy(p[1]); if (i === 0) g.moveTo(x, y); else g.lineTo(x, y); });
      g.stroke();
      var a = pts[pts.length - 2], b = pts[pts.length - 1];
      var ang = Math.atan2(cy(b[1]) - cy(a[1]), cx(b[0]) - cx(a[0]));
      var hx = cx(b[0]) + off - Math.cos(ang) * px * 0.2, hy = cy(b[1]) - Math.sin(ang) * px * 0.2;
      g.beginPath();
      g.moveTo(hx + Math.cos(ang) * 7 * dpr, hy + Math.sin(ang) * 7 * dpr);
      g.lineTo(hx + Math.cos(ang + 2.5) * 7 * dpr, hy + Math.sin(ang + 2.5) * 7 * dpr);
      g.lineTo(hx + Math.cos(ang - 2.5) * 7 * dpr, hy + Math.sin(ang - 2.5) * 7 * dpr);
      g.fill();
      g.restore();
    });

    // Interaction stand spots
    (kit.interactions || []).forEach(function (it) {
      if (!it.stand) return;
      g.save();
      g.globalAlpha = dropped(it.routes) ? 0.2 : 1;
      g.strokeStyle = '#fde68a'; g.lineWidth = 2 * dpr;
      g.beginPath(); g.arc(cx(it.stand.cell[0]), cy(it.stand.cell[1]), px * 0.18, 0, Math.PI * 2); g.stroke();
      g.restore();
    });

    // Objects
    g.font = 'bold ' + Math.max(9 * dpr, Math.min(13 * dpr, px * 0.28)) + 'px ui-sans-serif, system-ui';
    (kit.objects || []).forEach(function (o) {
      if (!o.cell) return;
      var x = cx(o.cell[0]), y = cy(o.cell[1]);
      var sel = opts.selected === o.id;
      g.save();
      g.globalAlpha = dropped(o.routes) ? 0.25 : 1;
      g.fillStyle = o.mount === 'wall' ? '#fbbf24' : '#f8fafc';
      g.strokeStyle = sel ? '#34d399' : '#0f172a';
      g.lineWidth = (sel ? 3 : 1.5) * dpr;
      g.beginPath(); g.arc(x, y, px * 0.3, 0, Math.PI * 2); g.fill(); g.stroke();
      g.fillStyle = '#0f172a';
      var tag = o.prefab === 'mirror' ? (o.initial === '-' ? '—' : o.initial) : o.prefab.slice(0, 2).toUpperCase();
      var tw = g.measureText(tag).width;
      g.fillText(tag, x - tw / 2, y + 4 * dpr);
      if (o.statePlaces) {
        Object.keys(o.statePlaces).forEach(function (st) {
          var sc = o.statePlaces[st].cell;
          if (sc[0] === o.cell[0] && sc[1] === o.cell[1]) return;
          g.setLineDash([3 * dpr, 3 * dpr]);
          g.strokeStyle = '#f8fafc';
          g.beginPath(); g.arc(cx(sc[0]), cy(sc[1]), px * 0.3, 0, Math.PI * 2); g.stroke();
          g.setLineDash([]);
          g.beginPath(); g.moveTo(x, y); g.lineTo(cx(sc[0]), cy(sc[1])); g.stroke();
        });
      }
      g.restore();
    });
    if (kit.anchors && kit.anchors.rewards) {
      kit.anchors.rewards.forEach(function (rw) {
        if (!rw.cell) return;
        g.fillStyle = '#a86b34';
        g.fillRect(cx(rw.cell[0]) - px * 0.22, cy(rw.cell[1]) - px * 0.16, px * 0.44, px * 0.32);
        g.fillStyle = '#facc15';
        g.fillRect(cx(rw.cell[0]) - px * 0.04, cy(rw.cell[1]) - px * 0.06, px * 0.08, px * 0.12);
      });
    }
    // Entry
    if (kit.entry) {
      var ec = kit.entry.kind === 'room_door' ? kit.entry.through : kit.entry.cell;
      g.fillStyle = '#22c55e';
      g.beginPath();
      var ex = cx(ec[0]), ey = Y(ec[1]) + (kit.entry.kind === 'room_door' ? px * 0.1 : 0);
      g.moveTo(ex, ey - px * 0.45); g.lineTo(ex - px * 0.25, ey + px * 0.05); g.lineTo(ex + px * 0.25, ey + px * 0.05); g.closePath();
      g.fill();
    }
    if (opts.hover) {
      g.strokeStyle = '#ffffff'; g.lineWidth = 2 * dpr;
      g.strokeRect(X(opts.hover[0]) + 1, Y(opts.hover[1] + 1) + 1, px - 2, px - 2);
    }
    // Camera marker
    g.fillStyle = '#94a3b8';
    g.font = (11 * dpr) + 'px ui-sans-serif, system-ui';
    var label = '▲ camera (front) · 1 cell = ' + cs + ' u';
    g.fillText(label, W / 2 - g.measureText(label).width / 2, H - 6 * dpr);

    return {
      cellAt: function (pxx, pyy) {
        var c = Math.floor((pxx * dpr - ox) / px) + c0;
        var r = rows - 1 - Math.floor((pyy * dpr - oy) / px);
        if (c < c0 || c >= c1 || r < 0 || r >= rows) return null;
        return [c, r];
      },
    };
  }

  window.PuzzlePlan = { draw: draw };
})();
