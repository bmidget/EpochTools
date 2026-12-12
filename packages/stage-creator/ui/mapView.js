/*
 * Stage Creator — top-down map view (window.MapView).
 *
 * Draws the stage grid from above: terrain (shaded by height, with dark cliff edges), overlay glyphs,
 * hot spots, objects, connectors, entrances, locks and unreachable cells. The static scene is cached
 * in an offscreen canvas; hover / selection / previews are drawn over it every frame.
 * Pointer input is reported to the app as grid cells through `hooks` (down / move / up / hover / leave).
 */
(function () {
  'use strict';
  var D = window.SCDraw;
  var SM = window.StageModel;

  function create(canvas, hooks) {
    var V = { zoom: 1, panX: 0, panY: 0, geo: null, scene: document.createElement('canvas'), dirty: true, pan: null, space: false };

    function geometry(A) {
      var s = A.stage;
      var sz = D.fitCanvas(canvas);
      var margin = 34;
      var fit = Math.max(2, Math.min((sz.w - margin * 2) / s.size.width, (sz.h - margin * 2) / s.size.depth));
      var cell = fit * V.zoom;
      var gw = cell * s.size.width;
      var gh = cell * s.size.depth;
      return {
        cell: cell, w: sz.w, h: sz.h, dpr: sz.dpr, W: s.size.width, Dp: s.size.depth,
        ox: Math.round((sz.w - gw) / 2 + V.panX), oy: Math.round((sz.h - gh) / 2 + V.panY),
      };
    }

    function cellAt(ev) {
      var g = V.geo;
      if (!g) return null;
      var r = canvas.getBoundingClientRect();
      var mx = ev.clientX - r.left;
      var my = ev.clientY - r.top;
      var fx = (mx - g.ox) / g.cell;
      var fy = (my - g.oy) / g.cell;
      var x = Math.floor(fx);
      var y = Math.floor(fy);
      return { x: x, y: y, fx: fx, fy: fy, inside: x >= 0 && y >= 0 && x < g.W && y < g.Dp };
    }

    // ------------------------------------------------------------------ scene

    function drawScene(A, g) {
      var sc = V.scene;
      sc.width = canvas.width;
      sc.height = canvas.height;
      var ctx = sc.getContext('2d');
      ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
      ctx.fillStyle = '#0e131b';
      ctx.fillRect(0, 0, g.w, g.h);
      var s = A.stage;
      var defs = A.defs;
      var c = g.cell;
      var maxH = A.grid.maxHeight;
      var heightMode = A.mode === 'height' || A.show.heightColors;
      var W = g.W;
      var Dp = g.Dp;
      var px = function (x) { return g.ox + x * c; };
      var py = function (y) { return g.oy + y * c; };

      // Terrain
      for (var y = 0; y < Dp; y++) {
        for (var x = 0; x < W; x++) {
          var t = SM.cellTerrain(s, x, y);
          if (!t) {
            ctx.fillStyle = '#090c12';
            ctx.fillRect(px(x), py(y), c + 0.5, c + 0.5);
            if (c >= 10) {
              ctx.strokeStyle = '#1a2130';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(px(x) + 2, py(y) + 2); ctx.lineTo(px(x) + c - 2, py(y) + c - 2);
              ctx.moveTo(px(x) + c - 2, py(y) + 2); ctx.lineTo(px(x) + 2, py(y) + c - 2);
              ctx.stroke();
            }
            continue;
          }
          var td = SM.defById(defs.terrain, t);
          var base = td ? td.color : '#ff00ff';
          var h = SM.cellHeight(s, x, y);
          ctx.fillStyle = heightMode ? D.mix(base, D.heightRamp(h, maxH), 0.7) : D.shade(base, (h / maxH) * 0.5);
          ctx.fillRect(px(x), py(y), c + 0.5, c + 0.5);
          if (td && td.liquid && c >= 8) {
            ctx.strokeStyle = D.rgba('#ffffff', 0.25);
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(px(x) + c * 0.2, py(y) + c * 0.45);
            ctx.quadraticCurveTo(px(x) + c * 0.35, py(y) + c * 0.3, px(x) + c * 0.5, py(y) + c * 0.45);
            ctx.quadraticCurveTo(px(x) + c * 0.65, py(y) + c * 0.6, px(x) + c * 0.8, py(y) + c * 0.45);
            ctx.stroke();
          }
        }
      }

      // Cliff edges: a dark line on every side that drops to a lower neighbour (thicker = bigger drop)
      for (y = 0; y < Dp; y++) {
        for (x = 0; x < W; x++) {
          if (SM.isVoid(s, x, y)) continue;
          h = SM.cellHeight(s, x, y);
          if (h === 0) continue;
          var nbs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
          for (var k = 0; k < 4; k++) {
            var nx = x + nbs[k][0];
            var ny = y + nbs[k][1];
            var nh = SM.inBounds(s, nx, ny) && !SM.isVoid(s, nx, ny) ? SM.cellHeight(s, nx, ny) : 0;
            var dh = h - nh;
            if (dh <= 0) continue;
            var lw = Math.min(c * 0.35, 1 + dh * Math.max(1, c * 0.05));
            ctx.fillStyle = 'rgba(0,0,0,' + Math.min(0.75, 0.3 + dh * 0.08) + ')';
            if (nbs[k][0] === 1) ctx.fillRect(px(x + 1) - lw, py(y), lw, c);
            else if (nbs[k][0] === -1) ctx.fillRect(px(x), py(y), lw, c);
            else if (nbs[k][1] === 1) ctx.fillRect(px(x), py(y + 1) - lw, c, lw);
            else ctx.fillRect(px(x), py(y), c, lw);
          }
        }
      }

      // Overlay items
      if (c >= 5) {
        for (y = 0; y < Dp; y++) {
          for (x = 0; x < W; x++) {
            var o = SM.cellOverlay(s, x, y);
            if (!o) continue;
            var od = SM.defById(defs.overlay, o);
            D.overlayGlyph(ctx, od ? od.glyph : '', od ? od.color : '#ff00ff', px(x) + c / 2, py(y) + c / 2, c);
          }
        }
      }

      // Planned foliage in foliage zones: small translucent symbols, more where the zone is denser
      if (!A.foliagePrev && A.foliageMarks) {
        ctx.save();
        ctx.globalAlpha = 0.5;
        Object.keys(A.foliageMarks).forEach(function (k) {
          var i = Number(k);
          var fx = i % W;
          var fy = (i - fx) / W;
          var fd = SM.defById(defs.overlay, A.foliageMarks[k]);
          var fcol = fd ? D.shade(fd.color, -0.15) : '#4d7c0f';
          if (c < 12) {
            // zoomed out: a small dark dot per planned plant
            ctx.fillStyle = fd ? D.shade(fd.color, -0.5) : '#365314';
            ctx.beginPath();
            ctx.arc(px(fx) + c / 2, py(fy) + c / 2, Math.max(1.5, c * 0.28), 0, Math.PI * 2);
            ctx.fill();
            return;
          }
          var ox = (SM.cellHash(fx, fy, 3) - 0.5) * c * 0.25;
          var oy = (SM.cellHash(fx, fy, 5) - 0.5) * c * 0.25;
          D.overlayGlyph(ctx, fd ? fd.glyph : '', fcol, px(fx) + c / 2 + ox, py(fy) + c / 2 + oy, c * 0.55);
        });
        ctx.restore();
      }

      // Foliage preview (random foliage the world builder may scatter — faint, never saved)
      if (A.foliagePrev && c >= 5) {
        ctx.save();
        ctx.globalAlpha = 0.5;
        Object.keys(A.foliagePrev.map).forEach(function (k) {
          var i = Number(k);
          var fx = i % W;
          var fy = (i - fx) / W;
          var fd = SM.defById(defs.overlay, A.foliagePrev.map[k]);
          D.overlayGlyph(ctx, fd ? fd.glyph : '', fd ? fd.color : '#888', px(fx) + c / 2, py(fy) + c / 2, c * 0.85);
        });
        ctx.restore();
      }

      // Grid
      if (A.show.grid && c >= 7) {
        ctx.strokeStyle = 'rgba(0,0,0,0.16)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (x = 0; x <= W; x++) { ctx.moveTo(px(x) + 0.5, py(0)); ctx.lineTo(px(x) + 0.5, py(Dp)); }
        for (y = 0; y <= Dp; y++) { ctx.moveTo(px(0), py(y) + 0.5); ctx.lineTo(px(W), py(y) + 0.5); }
        ctx.stroke();
        // story ticks every 5 cells for counting
        ctx.strokeStyle = 'rgba(0,0,0,0.3)';
        ctx.beginPath();
        for (x = 5; x < W; x += 5) { ctx.moveTo(px(x) + 0.5, py(0)); ctx.lineTo(px(x) + 0.5, py(Dp)); }
        for (y = 5; y < Dp; y += 5) { ctx.moveTo(px(0), py(y) + 0.5); ctx.lineTo(px(W), py(y) + 0.5); }
        ctx.stroke();
      }

      // Locks
      if (A.show.locks || A.mode === 'locks') {
        for (y = 0; y < Dp; y++) {
          for (x = 0; x < W; x++) {
            if (SM.cellLocked(s, x, y)) D.hatchRect(ctx, px(x), py(y), c, c, 'rgba(251,191,36,0.7)', Math.max(4, c / 3), 1.2);
          }
        }
      }

      // Unreachable walkable cells
      var R = A.reach;
      if (A.show.reach && R && R.reached > 0) {
        for (var i = 0; i < R.walk.length; i++) {
          if (!R.walk[i] || R.reachable[i]) continue;
          x = i % W;
          y = Math.floor(i / W);
          D.hatchRect(ctx, px(x), py(y), c, c, 'rgba(239,68,68,0.75)', Math.max(3, c / 4), 1);
        }
      }

      // Hot spots
      if (A.show.hotspots || A.mode === 'hotspots') {
        s.hotspots.forEach(function (hs) {
          var hd = SM.defById(defs.hotspotTypes, hs.type);
          var col = hd ? hd.color : '#ff00ff';
          var fol = hs.type === 'foliage' ? (hs.params && hs.params.density) || 'medium' : null;
          (hs.rects || []).forEach(function (r, ri) {
            ctx.fillStyle = D.rgba(col, fol ? { none: 0.04, small: 0.12, medium: 0.2, large: 0.3 }[fol] || 0.2 : 0.2);
            ctx.fillRect(px(r.x), py(r.y), r.w * c, r.h * c);
            if (fol === 'none') D.hatchRect(ctx, px(r.x), py(r.y), r.w * c, r.h * c, D.rgba(col, 0.35), Math.max(6, c * 0.7), 1);
            ctx.strokeStyle = col;
            ctx.lineWidth = 2;
            ctx.setLineDash(hs.locked ? [] : [5, 3]);
            ctx.strokeRect(px(r.x) + 1, py(r.y) + 1, r.w * c - 2, r.h * c - 2);
            ctx.setLineDash([]);
            if (ri === 0 && c >= 8) {
              D.label(ctx, (hs.locked ? '🔒 ' : '') + (hs.label || (hd ? hd.label : hs.type)) + (fol ? ' · ' + fol + (hs.params && hs.params.mix && hs.params.mix !== 'any' ? ' ' + hs.params.mix : '') : '') + (hs.when ? ' ⚑' : '') + (hs.trigger ? ' ⚡' : ''), px(r.x) + 4, py(r.y) + 9, {
                align: 'left', size: 10, bg: D.rgba(col, 0.85), color: '#0b1220',
              });
            }
          });
        });
      }

      // Objects
      s.objects.forEach(function (ob) {
        var od2 = SM.objectDef(defs, ob);
        var col = od2 ? od2.color : '#ff00ff';
        var x0 = px(ob.x);
        var y0 = py(ob.y);
        var w = ob.w * c;
        var hh = ob.d * c;
        ctx.fillStyle = D.rgba(col, 0.92);
        ctx.fillRect(x0 + 1, y0 + 1, w - 2, hh - 2);
        ctx.fillStyle = D.rgba('#ffffff', 0.12);
        ctx.fillRect(x0 + 1, y0 + 1, w - 2, Math.max(2, hh * 0.18));
        var special = ob.type === 'special';
        ctx.strokeStyle = special ? '#facc15' : D.shade(col, -0.5);
        ctx.lineWidth = special ? 2.5 : 1.5;
        if (ob.when) {
          // only there sometimes: hatched and dashed
          D.hatchRect(ctx, x0 + 1, y0 + 1, w - 2, hh - 2, 'rgba(15,23,42,0.35)', Math.max(4, c / 2.5), 1);
          ctx.setLineDash([5, 3]);
        }
        ctx.strokeRect(x0 + 1, y0 + 1, w - 2, hh - 2);
        ctx.setLineDash([]);
        // facing notch
        var f = ob.facing || 'south';
        ctx.fillStyle = D.shade(col, -0.55);
        var n = Math.max(3, c * 0.22);
        ctx.beginPath();
        if (f === 'south') { ctx.moveTo(x0 + w / 2 - n, y0 + hh - 2); ctx.lineTo(x0 + w / 2 + n, y0 + hh - 2); ctx.lineTo(x0 + w / 2, y0 + hh - 2 - n); }
        else if (f === 'north') { ctx.moveTo(x0 + w / 2 - n, y0 + 2); ctx.lineTo(x0 + w / 2 + n, y0 + 2); ctx.lineTo(x0 + w / 2, y0 + 2 + n); }
        else if (f === 'east') { ctx.moveTo(x0 + w - 2, y0 + hh / 2 - n); ctx.lineTo(x0 + w - 2, y0 + hh / 2 + n); ctx.lineTo(x0 + w - 2 - n, y0 + hh / 2); }
        else { ctx.moveTo(x0 + 2, y0 + hh / 2 - n); ctx.lineTo(x0 + 2, y0 + hh / 2 + n); ctx.lineTo(x0 + 2 + n, y0 + hh / 2); }
        ctx.fill();
        if (special) D.star(ctx, x0 + Math.min(10, c * 0.4), y0 + Math.min(10, c * 0.4), Math.min(8, c * 0.3), '#facc15', '#713f12');
        if (ob.locked) D.lockIcon(ctx, x0 + w - Math.min(10, c * 0.4), y0 + Math.min(10, c * 0.4), Math.min(12, c * 0.45));
        if (c * Math.min(ob.w, 4) >= 30) {
          D.label(ctx, SM.objectLabel(defs, ob) + (ob.when ? ' ⚑' : '') + (ob.trigger ? ' ⚡' : ''), x0 + w / 2, y0 + hh / 2, { size: Math.max(9, Math.min(12, c * 0.4)), color: '#0b1220', bg: 'rgba(255,255,255,0.7)' });
        }
      });

      // Connectors
      s.connectors.forEach(function (cn) {
        var cd = SM.defById(defs.connectorTypes, cn.type);
        var col = cd ? cd.color : '#ff00ff';
        var style = cd ? cd.style : '';
        SM.connectorLanes(cn).forEach(function (lane) {
          var ax = px(lane.from.x) + c / 2;
          var ay = py(lane.from.y) + c / 2;
          var bx = px(lane.to.x) + c / 2;
          var by = py(lane.to.y) + c / 2;
          var len = Math.hypot(bx - ax, by - ay) || 1;
          var ux = (bx - ax) / len;
          var uy = (by - ay) / len;
          var nx2 = -uy;
          var ny2 = ux;
          var half = c * 0.3;
          ctx.fillStyle = D.rgba(col, 0.95);
          ctx.beginPath();
          ctx.moveTo(ax + nx2 * half, ay + ny2 * half);
          ctx.lineTo(bx + nx2 * half, by + ny2 * half);
          ctx.lineTo(bx - nx2 * half, by - ny2 * half);
          ctx.lineTo(ax - nx2 * half, ay - ny2 * half);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = D.shade(col, -0.5);
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.beginPath();
          var step = Math.max(4, c * (style === 'ladder' ? 0.2 : 0.33));
          for (var d = step / 2; d < len; d += step) {
            var qx = ax + ux * d;
            var qy = ay + uy * d;
            if (style === 'steps' || style === 'ladder' || style === 'planks' || style === 'rope') {
              ctx.moveTo(qx + nx2 * half, qy + ny2 * half);
              ctx.lineTo(qx - nx2 * half, qy - ny2 * half);
            }
          }
          if (style === 'slope') {
            ctx.moveTo(ax, ay);
            ctx.lineTo(bx, by);
          }
          ctx.stroke();
          if (style === 'rope') {
            ctx.strokeStyle = '#5b4631';
            ctx.setLineDash([3, 2]);
            ctx.beginPath();
            ctx.moveTo(ax + nx2 * half * 1.2, ay + ny2 * half * 1.2); ctx.lineTo(bx + nx2 * half * 1.2, by + ny2 * half * 1.2);
            ctx.moveTo(ax - nx2 * half * 1.2, ay - ny2 * half * 1.2); ctx.lineTo(bx - nx2 * half * 1.2, by - ny2 * half * 1.2);
            ctx.stroke();
            ctx.setLineDash([]);
          }
          // uphill arrow
          var hf = SM.cellHeight(s, lane.from.x, lane.from.y);
          var ht = SM.cellHeight(s, lane.to.x, lane.to.y);
          if (hf !== ht && c >= 10) {
            var up = ht > hf ? [bx, by, ux, uy] : [ax, ay, -ux, -uy];
            ctx.fillStyle = '#111827';
            ctx.beginPath();
            ctx.moveTo(up[0] - up[2] * c * 0.1, up[1] - up[3] * c * 0.1);
            ctx.lineTo(up[0] - up[2] * c * 0.35 + nx2 * c * 0.15, up[1] - up[3] * c * 0.35 + ny2 * c * 0.15);
            ctx.lineTo(up[0] - up[2] * c * 0.35 - nx2 * c * 0.15, up[1] - up[3] * c * 0.35 - ny2 * c * 0.15);
            ctx.fill();
          }
        });
        if (cn.locked && c >= 10) D.lockIcon(ctx, px(cn.from.x) + c * 0.8, py(cn.from.y) + c * 0.2, Math.min(11, c * 0.4));
      });

      // Entrances
      s.entrances.forEach(function (e) {
        var col = e.required ? '#f59e0b' : '#38bdf8';
        if (e.side === 'interior') {
          if (!e.at) return;
          var x0 = px(e.at.x);
          var y0 = py(e.at.y);
          ctx.fillStyle = D.rgba(col, 0.35);
          ctx.fillRect(x0, y0, c, c);
          ctx.strokeStyle = col;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(x0 + c * 0.25, y0 + c * 0.9);
          ctx.lineTo(x0 + c * 0.25, y0 + c * 0.35);
          ctx.arc(x0 + c * 0.5, y0 + c * 0.35, c * 0.25, Math.PI, 0);
          ctx.lineTo(x0 + c * 0.75, y0 + c * 0.9);
          ctx.stroke();
          return;
        }
        var cells = SM.entranceCells(s, e);
        var m = Math.min(26, Math.max(10, c * 0.9));
        cells.forEach(function (cell) {
          var cx = px(cell[0]) + c / 2;
          var cy = py(cell[1]) + c / 2;
          var dir = e.side === 'north' ? [0, 1] : e.side === 'south' ? [0, -1] : e.side === 'west' ? [1, 0] : [-1, 0];
          if (e.role === 'exit') dir = [-dir[0], -dir[1]]; // exits point out of the stage
          var ex = e.side === 'west' ? px(0) - m / 2 - 3 : e.side === 'east' ? px(W) + m / 2 + 3 : cx;
          var ey = e.side === 'north' ? py(0) - m / 2 - 3 : e.side === 'south' ? py(Dp) + m / 2 + 3 : cy;
          var a = Math.min(m, c) * 0.45;
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.moveTo(ex + dir[0] * a, ey + dir[1] * a);
          ctx.lineTo(ex - dir[0] * a + dir[1] * a, ey - dir[1] * a + dir[0] * a);
          ctx.lineTo(ex - dir[0] * a - dir[1] * a, ey - dir[1] * a - dir[0] * a);
          ctx.closePath();
          ctx.fill();
          if (!e.required) {
            ctx.fillStyle = '#0e131b';
            ctx.beginPath();
            ctx.arc(ex, ey, a * 0.3, 0, Math.PI * 2);
            ctx.fill();
          }
        });
        // edge bar
        ctx.fillStyle = col;
        var first = cells[0];
        var last = cells[cells.length - 1];
        if (!first || !last) return;
        if ((e.role === 'entry' || e.role === 'exit') && c >= 8) {
          var lx = (px(first[0]) + px(last[0] + 1)) / 2;
          var ly = (py(first[1]) + py(last[1] + 1)) / 2;
          var off = m + 10;
          if (e.side === 'north') ly = py(0) - off;
          else if (e.side === 'south') ly = py(Dp) + off;
          else if (e.side === 'west') lx = px(0) - off - 6;
          else lx = px(W) + off + 6;
          D.label(ctx, e.role === 'entry' ? 'IN' : 'OUT', lx, ly, { size: 9, color: '#0b1220', bg: col, weight: '800' });
        }
        var bar = 3;
        if (e.side === 'north') ctx.fillRect(px(first[0]), py(0) - bar, (last[0] - first[0] + 1) * c, bar);
        else if (e.side === 'south') ctx.fillRect(px(first[0]), py(Dp), (last[0] - first[0] + 1) * c, bar);
        else if (e.side === 'west') ctx.fillRect(px(0) - bar, py(first[1]), bar, (last[1] - first[1] + 1) * c);
        else ctx.fillRect(px(W), py(first[1]), bar, (last[1] - first[1] + 1) * c);
      });

      // Height numbers (on top of everything so stairs / objects still show their level)
      if ((A.mode === 'height' || A.show.numbers) && c >= 13) {
        for (y = 0; y < Dp; y++) {
          for (x = 0; x < W; x++) {
            if (SM.isVoid(s, x, y)) continue;
            h = SM.cellHeight(s, x, y);
            D.label(ctx, String(h), px(x) + c / 2, py(y) + c / 2, {
              size: Math.min(14, Math.floor(c * 0.45)), color: h / maxH > 0.55 ? '#1f2937' : '#f8fafc', weight: '700',
            });
          }
        }
      }

      // Stage-Camera Framing Overlay (pan rail, north backdrop plane, south stage lip, north backdrop gaps)
      if (A.show.cameraFrame && SM.stageCameraFraming) {
        var fr = SM.stageCameraFraming(s);
        ctx.save();
        // Excess depth warning band if depth > maxSafeDepth
        if (Dp > fr.maxSafeDepth) {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.14)';
          ctx.fillRect(px(0), py(fr.maxSafeDepth), W * c, (Dp - fr.maxSafeDepth) * c);
        }
        // Northern backdrop plane (ZMax / y=0)
        ctx.strokeStyle = 'rgba(168, 85, 247, 0.85)';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 4]);
        ctx.beginPath();
        ctx.moveTo(px(0), py(0) + 1);
        ctx.lineTo(px(W), py(0) + 1);
        ctx.stroke();
        // North Backdrop Gap sightline clearance zones
        (fr.northBackdropGaps || []).forEach(function (gap) {
          ctx.fillStyle = 'rgba(168, 85, 247, 0.16)';
          ctx.fillRect(px(gap.start), py(0), gap.width * c, gap.clearDepth * c);
          ctx.strokeStyle = 'rgba(192, 132, 252, 0.75)';
          ctx.lineWidth = 1.25;
          ctx.strokeRect(px(gap.start) + 0.5, py(0) + 0.5, gap.width * c - 1, gap.clearDepth * c - 1);
        });
        // Safe southern foreground / stage lip edge
        var southY = py(fr.southForegroundZ);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.8)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(px(0), southY);
        ctx.lineTo(px(W), southY);
        ctx.stroke();
        // Fixed-Z horizontal camera pan rail (MinX..MaxX)
        var midY = py(Math.min(Dp, fr.maxSafeDepth) * 0.5);
        ctx.setLineDash([]);
        ctx.strokeStyle = fr.safeRatio ? 'rgba(56, 189, 248, 0.9)' : 'rgba(248, 113, 113, 0.9)';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(px(fr.panMinX), midY);
        ctx.lineTo(px(fr.panMaxX), midY);
        ctx.moveTo(px(fr.panMinX), midY - 7);
        ctx.lineTo(px(fr.panMinX), midY + 7);
        ctx.moveTo(px(fr.panMaxX), midY - 7);
        ctx.lineTo(px(fr.panMaxX), midY + 7);
        ctx.stroke();
        if (c >= 8) {
          D.label(ctx, 'STAGE CAM PAN (' + fr.width + '×' + fr.depth + ')', (px(fr.panMinX) + px(fr.panMaxX)) / 2, midY - 10, {
            size: 10, color: fr.safeRatio ? '#7dd3fc' : '#fca5a5', weight: '700',
          });
        }
        ctx.restore();
      }

      // Multi-stage ghost entrance alignment indicators
      if (A.activeSubStageId && s.subStages && s.subStages.length && SM.linkedEntranceGhosts) {
        var ghosts = SM.linkedEntranceGhosts(s, A.activeSubStageId);
        if (ghosts.length) {
          ctx.save();
          ghosts.forEach(function (gh) {
            var gx0, gy0, gw, ghpx;
            if (gh.side === 'north' || gh.side === 'south') {
              gx0 = px(gh.start);
              gy0 = gh.side === 'north' ? py(0) : py(Dp - 1);
              gw = gh.width * c;
              ghpx = c;
            } else {
              gx0 = gh.side === 'west' ? px(0) : px(W - 1);
              gy0 = py(gh.start);
              gw = c;
              ghpx = gh.width * c;
            }
            ctx.fillStyle = gh.aligned ? 'rgba(52, 211, 153, 0.22)' : 'rgba(251, 146, 60, 0.28)';
            ctx.strokeStyle = gh.aligned ? '#34d399' : '#fb923c';
            ctx.lineWidth = 2;
            ctx.setLineDash([4, 3]);
            ctx.fillRect(gx0, gy0, gw, ghpx);
            ctx.strokeRect(gx0 + 1, gy0 + 1, gw - 2, ghpx - 2);
            ctx.setLineDash([]);
            if (c >= 8) {
              D.label(ctx, '↔ ' + gh.sourceLabel + ' L' + gh.level, gx0 + gw / 2, gy0 + ghpx / 2, {
                size: 9, color: gh.aligned ? '#a7f3d0' : '#fed7aa', weight: '700',
              });
            }
          });
          ctx.restore();
        }
      }

      // Camera Track overlay (path, view-cone gizmos, handoff ring, trigger rect)
      if ((A.show.cameraTrack || A.mode === 'camera') && s.cameraTrack && Array.isArray(s.cameraTrack.waypoints) && s.cameraTrack.waypoints.length) {
        if (s.cameraTrack.triggerRect) {
          var tr = s.cameraTrack.triggerRect;
          ctx.save();
          ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([5, 3]);
          ctx.fillRect(px(tr.x), py(tr.y), tr.w * c, tr.h * c);
          ctx.strokeRect(px(tr.x) + 0.5, py(tr.y) + 0.5, tr.w * c - 1, tr.h * c - 1);
          ctx.restore();
        }
        var wps = s.cameraTrack.waypoints;
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        wps.forEach(function (wp, idx) {
          var gx = px(wp.x), gy = py(wp.z);
          if (idx === 0) ctx.moveTo(gx, gy); else ctx.lineTo(gx, gy);
        });
        ctx.stroke();
        ctx.setLineDash([]);
        wps.forEach(function (wp, idx) {
          var gx = px(wp.x), gy = py(wp.z);
          var prev = wps[Math.max(0, idx - 1)];
          var next = wps[Math.min(wps.length - 1, idx + 1)];
          var dx = next.x - prev.x, dz = next.z - prev.z;
          // View-cone gizmo pointing along descent/up-canyon direction (or north by default)
          var ang = (Math.hypot(dx, dz) > 0.05) ? Math.atan2(-dz, -dx) : -Math.PI / 2;
          var coneLen = Math.max(18, Math.min(48, (wp.zoom || 18) * 1.4));
          ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
          ctx.beginPath();
          ctx.moveTo(gx, gy);
          ctx.arc(gx, gy, coneLen, ang - 0.35, ang + 0.35);
          ctx.closePath();
          ctx.fill();
          if (idx === wps.length - 1 && wp.handoffRadius > 0) {
            ctx.strokeStyle = 'rgba(52, 211, 153, 0.7)';
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.arc(gx, gy, wp.handoffRadius * c, 0, Math.PI * 2);
            ctx.stroke();
            ctx.setLineDash([]);
          }
          var isSel = A.sel && A.sel.kind === 'camWp' && A.sel.idx === idx;
          ctx.fillStyle = isSel ? '#fbbf24' : '#38bdf8';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(gx, gy, Math.max(6, Math.min(11, c * 0.35)), 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          D.label(ctx, String(idx + 1), gx, gy, { size: 10, color: '#0f172a', weight: '800' });
        });
        ctx.restore();
      }

      // Border
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1;
      ctx.strokeRect(px(0) - 0.5, py(0) - 0.5, W * c + 1, Dp * c + 1);
    }

    // ------------------------------------------------------------------ overlay

    function outlineCells(ctx, g, cells, color, width, fill) {
      if (!cells || !cells.length) return;
      var set = {};
      cells.forEach(function (p) { set[p[0] + ',' + p[1]] = true; });
      var c = g.cell;
      if (fill) {
        ctx.fillStyle = fill;
        cells.forEach(function (p) { ctx.fillRect(g.ox + p[0] * c, g.oy + p[1] * c, c, c); });
      }
      ctx.strokeStyle = color;
      ctx.lineWidth = width || 2;
      ctx.beginPath();
      cells.forEach(function (p) {
        var x0 = g.ox + p[0] * c;
        var y0 = g.oy + p[1] * c;
        if (!set[p[0] + ',' + (p[1] - 1)]) { ctx.moveTo(x0, y0); ctx.lineTo(x0 + c, y0); }
        if (!set[p[0] + ',' + (p[1] + 1)]) { ctx.moveTo(x0, y0 + c); ctx.lineTo(x0 + c, y0 + c); }
        if (!set[(p[0] - 1) + ',' + p[1]]) { ctx.moveTo(x0, y0); ctx.lineTo(x0, y0 + c); }
        if (!set[(p[0] + 1) + ',' + p[1]]) { ctx.moveTo(x0 + c, y0); ctx.lineTo(x0 + c, y0 + c); }
      });
      ctx.stroke();
    }

    function render(A) {
      if (!A.stage) return;
      var g = geometry(A);
      var changed = !V.geo || V.geo.cell !== g.cell || V.geo.ox !== g.ox || V.geo.oy !== g.oy || V.geo.w !== g.w || V.geo.h !== g.h || V.geo.dpr !== g.dpr;
      V.geo = g;
      if (V.dirty || changed) {
        drawScene(A, g);
        V.dirty = false;
      }
      var ctx = canvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(V.scene, 0, 0);
      ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
      var o = A.overlay || {};
      if (o.region) {
        ctx.setLineDash([6, 4]);
        outlineCells(ctx, g, o.region, '#22d3ee', 2, 'rgba(34,211,238,0.1)');
        ctx.setLineDash([]);
      }
      if (o.changed) outlineCells(ctx, g, o.changed, '#c084fc', 2, 'rgba(192,132,252,0.3)');
      if (o.flash) outlineCells(ctx, g, o.flash, '#fde047', 2.5, 'rgba(253,224,71,0.22)');
      if (o.selection) outlineCells(ctx, g, o.selection, '#ffffff', 2.5, 'rgba(255,255,255,0.12)');
      if (o.preview) outlineCells(ctx, g, o.preview.cells, o.preview.ok === false ? '#f87171' : '#34d399', 2, o.preview.ok === false ? 'rgba(248,113,113,0.25)' : 'rgba(52,211,153,0.25)');
      if (o.hover) outlineCells(ctx, g, o.hover, 'rgba(255,255,255,0.9)', 1.5);
      if (typeof o.camera === 'number') drawCamera(ctx, g, o.camera);
      V.handles = o.handles ? handlePoints(g, o.handles) : null;
      if (V.handles) {
        V.handles.forEach(function (hp) {
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 1.5;
          ctx.fillRect(hp.x - 5, hp.y - 5, 10, 10);
          ctx.strokeRect(hp.x - 5, hp.y - 5, 10, 10);
        });
      }
    }

    /** Screen positions of a box's resize handles. */
    function handlePoints(g, hb) {
      var x0 = g.ox + hb.x0 * g.cell;
      var x1 = g.ox + hb.x1 * g.cell;
      var y0 = g.oy + hb.y0 * g.cell;
      var y1 = g.oy + hb.y1 * g.cell;
      var xm = (x0 + x1) / 2;
      var ym = (y0 + y1) / 2;
      var at = { nw: [x0, y0], n: [xm, y0], ne: [x1, y0], e: [x1, ym], se: [x1, y1], s: [xm, y1], sw: [x0, y1], w: [x0, ym] };
      return hb.handles.map(function (name) { return { name: name, x: at[name][0], y: at[name][1] }; });
    }

    /** The resize handle under the pointer (drawn in the last frame), or null. */
    function handleAt(ev) {
      if (!V.handles) return null;
      var r = canvas.getBoundingClientRect();
      var mx = ev.clientX - r.left;
      var my = ev.clientY - r.top;
      for (var i = 0; i < V.handles.length; i++) {
        var hp = V.handles[i];
        if (Math.abs(mx - hp.x) <= 7 && Math.abs(my - hp.y) <= 7) return hp.name;
      }
      return null;
    }

    /**
     * Where the brick view is looking from: a camera marker with a view cone outside the map, at the
     * corner the brick camera faces the stage from (follows the rotation animation).
     */
    function drawCamera(ctx, g, angle) {
      var t = (angle * Math.PI) / 2;
      var c = Math.cos(t);
      var s = Math.sin(t);
      // viewer direction in stage space: inverse-rotate the screen "towards the viewer" axis (1, 1)
      var dx = (c + s) / Math.SQRT2;
      var dy = (c - s) / Math.SQRT2;
      var cx = g.ox + (g.W * g.cell) / 2;
      var cy = g.oy + (g.Dp * g.cell) / 2;
      var hw = (g.W * g.cell) / 2;
      var hh = (g.Dp * g.cell) / 2;
      // distance from the centre to the grid border along (dx, dy), plus a margin
      var k = Math.min(Math.abs(dx) > 1e-6 ? hw / Math.abs(dx) : Infinity, Math.abs(dy) > 1e-6 ? hh / Math.abs(dy) : Infinity);
      var qx = Math.max(14, Math.min(g.w - 14, cx + dx * (k + 22)));
      var qy = Math.max(14, Math.min(g.h - 14, cy + dy * (k + 22)));
      var ang = Math.atan2(cy - qy, cx - qx);
      ctx.save();
      ctx.translate(qx, qy);
      ctx.rotate(ang);
      ctx.fillStyle = 'rgba(125,211,252,0.16)';
      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(52, -24);
      ctx.lineTo(52, 24);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#7dd3fc';
      ctx.strokeStyle = '#0c4a6e';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.rect(-11, -7, 14, 14);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(3, -4);
      ctx.lineTo(10, -8);
      ctx.lineTo(10, 8);
      ctx.lineTo(3, 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // ------------------------------------------------------------------ input

    canvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    canvas.addEventListener('pointerdown', function (ev) {
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* synthetic pointer */ }
      if (ev.button === 1 || ev.button === 2 || V.space) {
        V.pan = { x: ev.clientX, y: ev.clientY, px: V.panX, py: V.panY };
        return;
      }
      if (ev.button !== 0) return;
      hooks.down(cellAt(ev), ev, 'map');
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (V.pan) {
        V.panX = V.pan.px + ev.clientX - V.pan.x;
        V.panY = V.pan.py + ev.clientY - V.pan.y;
        hooks.redraw();
        return;
      }
      hooks.move(cellAt(ev), ev, 'map');
    });
    canvas.addEventListener('pointerup', function (ev) {
      if (V.pan) {
        V.pan = null;
        return;
      }
      hooks.up(cellAt(ev), ev, 'map');
    });
    canvas.addEventListener('pointerleave', function () { hooks.leave('map'); });
    canvas.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      var g = V.geo;
      if (!g) return;
      var r = canvas.getBoundingClientRect();
      var mx = ev.clientX - r.left - g.w / 2;
      var my = ev.clientY - r.top - g.h / 2;
      var f = ev.deltaY < 0 ? 1.15 : 1 / 1.15;
      var nz = Math.max(0.3, Math.min(12, V.zoom * f));
      f = nz / V.zoom;
      V.panX = mx - (mx - V.panX) * f;
      V.panY = my - (my - V.panY) * f;
      V.zoom = nz;
      hooks.redraw();
    }, { passive: false });
    window.addEventListener('keydown', function (ev) { if (ev.code === 'Space' && ev.target === document.body) V.space = true; });
    window.addEventListener('keyup', function (ev) { if (ev.code === 'Space') V.space = false; });

    return {
      render: render,
      invalidate: function () { V.dirty = true; },
      fit: function () { V.zoom = 1; V.panX = 0; V.panY = 0; V.dirty = true; },
      geometry: function () { return V.geo; },
      handleAt: handleAt,
      /** Viewport coordinates of a resize handle (for tests and tooling). */
      handlePoint: function (name) {
        var r = canvas.getBoundingClientRect();
        var hp = (V.handles || []).filter(function (x) { return x.name === name; })[0];
        return hp ? { x: r.left + hp.x, y: r.top + hp.y } : null;
      },
      /** Viewport coordinates of a cell centre (for tests and tooling). */
      cellPoint: function (x, y) {
        var g = V.geo;
        var r = canvas.getBoundingClientRect();
        return g ? { x: r.left + g.ox + (x + 0.5) * g.cell, y: r.top + g.oy + (y + 0.5) * g.cell } : null;
      },
    };
  }

  window.MapView = { create: create };
})();
