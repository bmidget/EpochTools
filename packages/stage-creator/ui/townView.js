/*
 * Stage Creator — town side view (window.TownView).
 *
 * Draws a 2D town layout as seen from the street: sky, the ground line as brick columns, platforms, stairs,
 * ladders, building facades (doors, roofs; optional ones translucent), in-town monuments, NPC / perch spots,
 * exits, and unreachable surfaces. Pointer input is reported as brick cells (x = column, y = row counted up).
 */
(function () {
  'use strict';
  var D = window.SCDraw;
  var TM = window.TownModel;

  var MATERIAL = { wood: '#8B5E3C', stone: '#8A8478', rope: '#C4A574', roof: '#7A4E3A' };

  function create(canvas, hooks) {
    var V = { zoom: 1, panX: 0, panY: 0, geo: null, pan: null };

    function geometry(A) {
      var t = A.town;
      var sz = D.fitCanvas(canvas);
      var m = 30;
      var fit = Math.min((sz.w - m * 2) / t.size.width, (sz.h - m * 2) / t.size.height);
      var c = Math.max(3, fit * V.zoom);
      return { c: c, w: sz.w, h: sz.h, dpr: sz.dpr, W: t.size.width, H: t.size.height,
        ox: (sz.w - t.size.width * c) / 2 + V.panX, oy: (sz.h + t.size.height * c) / 2 + V.panY };
    }
    var sx = function (g, x) { return g.ox + x * g.c; };
    var sy = function (g, y) { return g.oy - y * g.c; };

    function cellAt(ev) {
      var g = V.geo;
      if (!g) return null;
      var r = canvas.getBoundingClientRect();
      var fx = (ev.clientX - r.left - g.ox) / g.c;
      var fy = (g.oy - (ev.clientY - r.top)) / g.c;
      var x = Math.floor(fx);
      var y = Math.floor(fy);
      return { x: x, y: y, fx: fx, fy: fy, inside: x >= 0 && y >= 0 && x < g.W && y < g.H };
    }

    function roofed(ctx, g, x, y, w, h, col, kind) {
      var x0 = sx(g, x), x1 = sx(g, x + w), yb = sy(g, y), yt = sy(g, y + h);
      var roofH = kind === 'castle_gate' || kind === 'watchtower' || kind === 'market_stall' ? 0 : Math.min(g.c * 1.4, (yb - yt) * 0.3);
      ctx.fillStyle = col;
      ctx.fillRect(x0, yt + roofH, x1 - x0, yb - yt - roofH);
      ctx.strokeStyle = D.shade(col, -0.5);
      ctx.lineWidth = 1.2;
      ctx.strokeRect(x0 + 0.5, yt + roofH + 0.5, x1 - x0 - 1, yb - yt - roofH - 1);
      if (kind === 'castle_gate' || kind === 'watchtower') {
        // crenellations
        ctx.fillStyle = D.shade(col, -0.1);
        var n = Math.max(2, Math.round(w * 1.5));
        for (var i = 0; i < n; i += 2) ctx.fillRect(x0 + ((x1 - x0) * i) / n, yt - g.c * 0.5, (x1 - x0) / n, g.c * 0.5 + 1);
      } else if (kind === 'market_stall') {
        // striped awning
        for (var k = 0; k < w * 2; k++) {
          ctx.fillStyle = k % 2 ? '#F8FAFC' : '#DC2626';
          ctx.fillRect(x0 + (k * (x1 - x0)) / (w * 2), yt, (x1 - x0) / (w * 2) + 0.5, g.c * 0.6);
        }
      } else if (roofH > 0) {
        ctx.fillStyle = kind === 'chapel' ? '#6B7280' : '#8B3A2E';
        ctx.beginPath();
        ctx.moveTo(x0 - g.c * 0.3, yt + roofH);
        ctx.lineTo((x0 + x1) / 2, yt - (kind === 'chapel' ? g.c * 1.2 : 0));
        ctx.lineTo(x1 + g.c * 0.3, yt + roofH);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.4)';
        ctx.stroke();
      }
      // windows
      if (h >= 3 && g.c >= 8) {
        ctx.fillStyle = 'rgba(254,240,138,0.85)';
        for (var wy = y + 2; wy < y + h - 1; wy += 2) {
          for (var wx = x; wx < x + w; wx += 2) {
            ctx.fillRect(sx(g, wx + 0.3), sy(g, wy + 0.8), g.c * 0.4, g.c * 0.5);
          }
        }
      }
    }

    function landmark(ctx, g, l, box, col) {
      var x0 = sx(g, l.x), x1 = sx(g, l.x + box.w), yb = sy(g, l.y), yt = sy(g, l.y + box.h), cx = (x0 + x1) / 2;
      ctx.save();
      if (l.key === 'trigs_fountain_of_yufe') {
        ctx.fillStyle = D.shade(col, -0.3);
        ctx.fillRect(x0, yb - g.c, x1 - x0, g.c);
        ctx.fillStyle = D.shade(col, -0.1);
        ctx.fillRect(cx - g.c * 0.3, yt + g.c * 0.6, g.c * 0.6, yb - yt - g.c * 1.6);
        ctx.strokeStyle = '#BAE6FD';
        ctx.lineWidth = Math.max(1.5, g.c * 0.15);
        for (var s = -1; s <= 1; s += 2) {
          ctx.beginPath();
          ctx.moveTo(cx, yt + g.c * 0.7);
          ctx.quadraticCurveTo(cx + s * (x1 - x0) * 0.4, yt - g.c * 0.2, cx + s * (x1 - x0) * 0.42, yb - g.c);
          ctx.stroke();
        }
      } else if (l.key === 'statue_of_val') {
        ctx.fillStyle = D.shade(col, -0.25);
        ctx.fillRect(x0 + g.c * 0.3, yb - g.c, x1 - x0 - g.c * 0.6, g.c);
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.ellipse(cx, yb - g.c - (yb - yt - g.c) * 0.45, g.c * 0.6, (yb - yt - g.c) * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx, yt + g.c * 0.55, g.c * 0.45, 0, Math.PI * 2);
        ctx.fill();
      } else if (l.key === 'frost_bell') {
        ctx.fillStyle = '#6B7280';
        ctx.fillRect(x0 + g.c * 0.2, yt, g.c * 0.3, yb - yt);
        ctx.fillRect(x1 - g.c * 0.5, yt, g.c * 0.3, yb - yt);
        ctx.fillRect(x0, yt, x1 - x0, g.c * 0.3);
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(cx - g.c * 0.8, yt + g.c * 2.6);
        ctx.quadraticCurveTo(cx, yt - g.c * 0.2, cx + g.c * 0.8, yt + g.c * 2.6);
        ctx.closePath();
        ctx.fill();
      } else if (l.key === 'ember_anvil') {
        ctx.fillStyle = '#3F3A36';
        ctx.fillRect(cx - g.c * 0.5, yb - g.c * 1.6, g.c, g.c * 1.6);
        ctx.fillStyle = col;
        ctx.fillRect(x0 + g.c * 0.3, yt + g.c * 0.8, x1 - x0 - g.c * 0.6, g.c * 0.7);
        ctx.fillStyle = '#F97316';
        ctx.beginPath();
        ctx.arc(cx, yt + g.c * 0.5, g.c * 0.3, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = col;
        ctx.fillRect(x0, yt, x1 - x0, yb - yt);
      }
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(x0 - 1, yt - 1, x1 - x0 + 2, yb - yt + 2);
      ctx.restore();
    }

    function person(ctx, g, x, y, col, perch) {
      var cx = sx(g, x + 0.5), yb = sy(g, y);
      ctx.fillStyle = col;
      if (perch) {
        ctx.beginPath();
        ctx.moveTo(cx, yb - g.c * 1.6);
        ctx.lineTo(cx + g.c * 0.45, yb - g.c * 0.9);
        ctx.lineTo(cx - g.c * 0.45, yb - g.c * 0.9);
        ctx.closePath();
        ctx.fill();
        D.label(ctx, '👂', cx, yb - g.c * 2, { size: Math.max(9, g.c * 0.6) });
        return;
      }
      ctx.fillRect(cx - g.c * 0.25, yb - g.c * 1.2, g.c * 0.5, g.c * 1.2);
      ctx.beginPath();
      ctx.arc(cx, yb - g.c * 1.5, g.c * 0.32, 0, Math.PI * 2);
      ctx.fill();
    }

    function render(A) {
      var t = A.town;
      if (!t) return;
      var g = geometry(A);
      V.geo = g;
      var ctx = canvas.getContext('2d');
      ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
      var sky = ctx.createLinearGradient(0, 0, 0, g.h);
      sky.addColorStop(0, '#1e3a5f');
      sky.addColorStop(1, '#3b5f7f');
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, g.w, g.h);
      // distant hills
      ctx.fillStyle = 'rgba(15,23,42,0.35)';
      ctx.beginPath();
      ctx.moveTo(sx(g, 0), sy(g, 0));
      for (var hx = 0; hx <= g.W; hx += 2) ctx.lineTo(sx(g, hx), sy(g, (t.ground[Math.min(g.W - 1, hx)] || 0) + 3 + 2 * Math.sin(hx / 5)));
      ctx.lineTo(sx(g, g.W), sy(g, 0));
      ctx.fill();
      // the stage box
      ctx.strokeStyle = 'rgba(148,163,184,0.5)';
      ctx.strokeRect(sx(g, 0), sy(g, g.H), g.W * g.c, g.H * g.c);
      // grid (stories every 3 bricks)
      if (A.show.grid && g.c >= 6) {
        ctx.lineWidth = 1;
        for (var gx = 0; gx <= g.W; gx++) {
          ctx.strokeStyle = gx % 5 === 0 ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.04)';
          ctx.beginPath();
          ctx.moveTo(sx(g, gx) + 0.5, sy(g, 0));
          ctx.lineTo(sx(g, gx) + 0.5, sy(g, g.H));
          ctx.stroke();
        }
        for (var gy = 0; gy <= g.H; gy++) {
          ctx.strokeStyle = gy % 3 === 0 ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.04)';
          ctx.beginPath();
          ctx.moveTo(sx(g, 0), sy(g, gy) + 0.5);
          ctx.lineTo(sx(g, g.W), sy(g, gy) + 0.5);
          ctx.stroke();
        }
      }
      var labels = []; // [text, x, y, direction to dodge (-1 up / 1 down), opts] — drawn last without overlapping
      var tdef = SMdef(A.defs.terrain, t.groundTerrain);
      var gcol = tdef ? tdef.color : '#8B8680';
      // buildings & landmarks are behind the street surfaces
      t.buildings.forEach(function (b) {
        var bx = TM.buildingBox(A.defs, b);
        var col = bx.def ? bx.def.color : '#ff00ff';
        ctx.save();
        if (!b.required) ctx.globalAlpha = 0.55;
        roofed(ctx, g, b.x, b.y, bx.w, bx.h, col, b.type);
        // door
        var dx0 = sx(g, b.x + bx.door + 0.15), dy1 = sy(g, b.y), dh = Math.min(2, bx.h - 1) * g.c;
        ctx.fillStyle = '#2B1D14';
        ctx.fillRect(dx0, dy1 - dh, g.c * 0.7, dh);
        if (b.interiorStageId) D.label(ctx, '⌂', dx0 + g.c * 0.35, dy1 - dh - g.c * 0.4, { size: Math.max(9, g.c * 0.7), color: '#FDE68A' });
        if (!b.required) {
          ctx.globalAlpha = 1;
          ctx.setLineDash([5, 3]);
          ctx.strokeStyle = '#E2E8F0';
          ctx.strokeRect(sx(g, b.x), sy(g, b.y + bx.h), bx.w * g.c, bx.h * g.c);
          ctx.setLineDash([]);
        }
        ctx.restore();
        if (g.c >= 7) {
          var lbl = (b.label || (bx.def ? bx.def.label : b.type)) + (b.required ? '' : ' · ' + (typeof b.chance === 'number' ? b.chance : 50) + '%');
          labels.push([lbl, sx(g, b.x + bx.w / 2), sy(g, b.y + bx.h) - g.c * 1.1, -1, { size: 10, color: '#0B1220', bg: b.required ? 'rgba(255,255,255,0.85)' : 'rgba(203,213,225,0.7)' }]);
        }
      });
      t.landmarks.forEach(function (l) {
        var lb = TM.landmarkBox(A.defs, l);
        landmark(ctx, g, l, lb, lb.def ? lb.def.color : '#FACC15');
        if (g.c >= 7) labels.push(['★ ' + (l.label || (lb.def ? lb.def.label : l.key)), sx(g, l.x + lb.w / 2), sy(g, l.y + lb.h) - g.c * 0.8, -1, { size: 10, color: '#1C1917', bg: 'rgba(250,204,21,0.92)' }]);
      });
      // ground columns (brick courses, story lines)
      for (var x = 0; x < g.W; x++) {
        var top = t.ground[x] || 0;
        ctx.fillStyle = D.shade(gcol, -0.25);
        ctx.fillRect(sx(g, x), sy(g, top), g.c + 0.5, top * g.c);
        ctx.fillStyle = gcol;
        ctx.fillRect(sx(g, x), sy(g, top), g.c + 0.5, Math.max(2, g.c * 0.25));
        if (g.c >= 6) {
          for (var by = 1; by < top; by++) {
            ctx.fillStyle = by % 3 === 0 ? 'rgba(0,0,0,0.45)' : 'rgba(0,0,0,0.18)';
            ctx.fillRect(sx(g, x), sy(g, by), g.c, by % 3 === 0 ? 1.5 : 1);
          }
          ctx.fillStyle = 'rgba(0,0,0,0.15)';
          for (var bj = 0; bj < top; bj++) ctx.fillRect(sx(g, x + (bj % 2 ? 0.5 : 0)), sy(g, bj + 1), 1, g.c);
        }
      }
      // stairs
      t.stairs.forEach(function (s) {
        var dir = s.dir === 'left' ? -1 : 1;
        for (var i = 0; i < s.run; i++) {
          var cx = s.x + dir * i;
          ctx.fillStyle = '#9A8F80';
          ctx.fillRect(sx(g, cx), sy(g, s.y + i + 1), g.c, (i + 1) * g.c);
          ctx.fillStyle = '#BDB4A6';
          ctx.fillRect(sx(g, cx), sy(g, s.y + i + 1), g.c, Math.max(2, g.c * 0.2));
          ctx.strokeStyle = 'rgba(0,0,0,0.35)';
          ctx.strokeRect(sx(g, cx) + 0.5, sy(g, s.y + i + 1) + 0.5, g.c - 1, (i + 1) * g.c - 1);
        }
      });
      // platforms
      t.platforms.forEach(function (p) {
        var col = MATERIAL[p.material] || MATERIAL.wood;
        ctx.fillStyle = col;
        ctx.fillRect(sx(g, p.x), sy(g, p.y), p.w * g.c, Math.max(3, g.c * 0.3));
        ctx.strokeStyle = D.shade(col, -0.5);
        ctx.strokeRect(sx(g, p.x) + 0.5, sy(g, p.y) + 0.5, p.w * g.c - 1, Math.max(3, g.c * 0.3) - 1);
        // posts down to the ground
        ctx.strokeStyle = D.shade(col, -0.3);
        ctx.lineWidth = Math.max(1.5, g.c * 0.15);
        [p.x + 0.2, p.x + p.w - 0.2].forEach(function (px) {
          var col0 = Math.max(0, Math.min(g.W - 1, Math.floor(px)));
          ctx.beginPath();
          ctx.moveTo(sx(g, px), sy(g, p.y) + g.c * 0.3);
          ctx.lineTo(sx(g, px), sy(g, t.ground[col0] || 0));
          ctx.stroke();
        });
        ctx.lineWidth = 1;
      });
      // ladders
      t.ladders.forEach(function (l) {
        var x0 = sx(g, l.x + 0.2), x1 = sx(g, l.x + 0.8), ya = sy(g, Math.max(l.y0, l.y1)), yb = sy(g, Math.min(l.y0, l.y1));
        ctx.strokeStyle = '#C08A4E';
        ctx.lineWidth = Math.max(1.5, g.c * 0.12);
        ctx.beginPath();
        ctx.moveTo(x0, ya - g.c * 0.6); ctx.lineTo(x0, yb);
        ctx.moveTo(x1, ya - g.c * 0.6); ctx.lineTo(x1, yb);
        for (var ry = yb - g.c * 0.4; ry > ya - g.c * 0.5; ry -= g.c * 0.45) { ctx.moveTo(x0, ry); ctx.lineTo(x1, ry); }
        ctx.stroke();
        ctx.lineWidth = 1;
      });
      // unreachable surfaces
      if (A.show.reach && A.reach) {
        A.reach.surfaces.forEach(function (col, cx) {
          col.forEach(function (h) {
            if (A.reach.reachable[cx + ',' + h]) return;
            ctx.fillStyle = 'rgba(239,68,68,0.9)';
            ctx.fillRect(sx(g, cx) + 1, sy(g, h) - 3, g.c - 2, 3);
          });
        });
      }
      // spots and exits
      t.spots.forEach(function (s) {
        var req = s.params && s.params.required;
        person(ctx, g, s.x, s.y, s.kind === 'perch' ? '#C084FC' : req ? '#38BDF8' : '#94A3B8', s.kind === 'perch');
        if (g.c >= 9 && A.show.labels) labels.push([s.label || s.id, sx(g, s.x + 0.5), sy(g, s.y) + g.c * 0.45, 1, { size: 9, color: '#E2E8F0', bg: 'rgba(15,23,42,0.75)' }]);
      });
      t.exits.forEach(function (e) {
        var x = e.side === 'right' ? g.W : 0;
        var col = e.required ? '#F59E0B' : '#38BDF8';
        var ax = sx(g, x) + (e.side === 'right' ? 8 : -8), ay = sy(g, e.y) - g.c * 0.8;
        var dir = e.side === 'right' ? -1 : 1;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(ax + dir * 9, ay);
        ctx.lineTo(ax - dir * 7, ay - 8);
        ctx.lineTo(ax - dir * 7, ay + 8);
        ctx.closePath();
        ctx.fill();
      });
      placeLabels(ctx, labels);
      // overlays: selection, preview, hover
      var o = A.overlay || {};
      if (o.selection) box(ctx, g, o.selection, '#FFFFFF', 'rgba(255,255,255,0.12)');
      if (o.preview) box(ctx, g, o.preview, o.preview.ok === false ? '#F87171' : '#34D399', o.preview.ok === false ? 'rgba(248,113,113,0.2)' : 'rgba(52,211,153,0.2)');
      if (o.hover) box(ctx, g, o.hover, 'rgba(255,255,255,0.7)', null);
    }

    /** Draws queued labels, nudging each one up (or down) until it no longer overlaps an earlier one. */
    function placeLabels(ctx, list) {
      var placed = [];
      list.forEach(function (l) {
        var o = l[4];
        ctx.save();
        ctx.font = '600 ' + (o.size || 11) + 'px ui-sans-serif, system-ui, sans-serif';
        var w = ctx.measureText(l[0]).width + 8;
        ctx.restore();
        var hgt = (o.size || 11) + 5;
        var x = l[1], y = l[2];
        for (var tries = 0; tries < 6; tries++) {
          var hit = placed.some(function (p) { return Math.abs(p.x - x) * 2 < p.w + w && Math.abs(p.y - y) < hgt; });
          if (!hit) break;
          y += l[3] * hgt;
        }
        placed.push({ x: x, y: y, w: w });
        D.label(ctx, l[0], x, y, o);
      });
    }

    function box(ctx, g, b, stroke, fill) {
      var x0 = sx(g, b.x), y0 = sy(g, b.y + b.h), w = b.w * g.c, h = b.h * g.c;
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fillRect(x0, y0, w, h);
      }
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 2;
      ctx.strokeRect(x0 + 1, y0 + 1, w - 2, h - 2);
      ctx.lineWidth = 1;
    }

    function SMdef(list, id) {
      return window.StageModel.defById(list, id);
    }

    canvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    canvas.addEventListener('pointerdown', function (ev) {
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* synthetic */ }
      if (ev.button === 1 || ev.button === 2) {
        V.pan = { x: ev.clientX, y: ev.clientY, px: V.panX, py: V.panY };
        return;
      }
      if (ev.button === 0) hooks.down(cellAt(ev), ev);
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (V.pan) {
        V.panX = V.pan.px + ev.clientX - V.pan.x;
        V.panY = V.pan.py + ev.clientY - V.pan.y;
        hooks.redraw();
        return;
      }
      hooks.move(cellAt(ev), ev);
    });
    canvas.addEventListener('pointerup', function (ev) {
      if (V.pan) {
        V.pan = null;
        return;
      }
      hooks.up(cellAt(ev), ev);
    });
    canvas.addEventListener('pointerleave', function () { hooks.leave(); });
    canvas.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      var g = V.geo;
      if (!g) return;
      var r = canvas.getBoundingClientRect();
      var mx = ev.clientX - r.left - g.w / 2;
      var my = ev.clientY - r.top - g.h / 2;
      var f = ev.deltaY < 0 ? 1.15 : 1 / 1.15;
      var nz = Math.max(0.5, Math.min(8, V.zoom * f));
      f = nz / V.zoom;
      V.panX = mx - (mx - V.panX) * f;
      V.panY = my - (my - V.panY) * f;
      V.zoom = nz;
      hooks.redraw();
    }, { passive: false });

    return {
      render: render,
      fit: function () { V.zoom = 1; V.panX = 0; V.panY = 0; },
      /** Viewport coordinates of the centre of a cell (x, row y) — for tests. */
      cellPoint: function (x, y) {
        var g = V.geo;
        var r = canvas.getBoundingClientRect();
        return g ? { x: r.left + sx(g, x + 0.5), y: r.top + sy(g, y + 0.5) } : null;
      },
    };
  }

  window.TownView = { create: create };
})();
