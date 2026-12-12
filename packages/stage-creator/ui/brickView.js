/*
 * Stage Creator — brick topography view (window.BrickView).
 *
 * The same stage drawn as stacked cube bricks in isometric projection (1 cell = 1 cube brick,
 * 1 height level = 1 brick = 1 jump, a heavier course every `bricksPerStory` bricks marks a story).
 *
 * The camera can face the stage from any angle: everything is projected from stage (grid) coordinates
 * through a rotation about the stage centre, so turning the view animates smoothly between the four
 * quarter-turn views. Per column only the top and the side faces that face the viewer and are exposed
 * (neighbour lower) are drawn, back → front in depth order, so the cost stays O(cells).
 * Picking is analytic (front → back polygon tests).
 */
(function () {
  'use strict';
  var D = window.SCDraw;
  var SM = window.StageModel;
  var VZ = 1.15; // vertical px per brick, relative to the iso half-width
  var ROTATE_MS = 420;

  // Side faces of a unit cell in stage coordinates: outward normal + the edge it sits on.
  var FACES = [
    { n: [1, 0], a: [1, 0], b: [1, 1] }, // east
    { n: [0, 1], a: [0, 1], b: [1, 1] }, // south
    { n: [-1, 0], a: [0, 0], b: [0, 1] }, // west
    { n: [0, -1], a: [0, 0], b: [1, 0] }, // north
  ];

  function pointInPoly(pts, x, y) {
    var inside = false;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      var xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi || 1e-9) + xi) inside = !inside;
    }
    return inside;
  }

  function easeInOut(t) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }

  function create(canvas, hooks) {
    var V = {
      angle: 0, // in quarter turns (0..4), animated
      target: 0,
      anim: null,
      zoom: 1, panX: 0, panY: 0,
      geo: null, scene: document.createElement('canvas'), dirty: true, infoDirty: true, pan: null, info: null, lastA: null,
    };

    // ------------------------------------------------------------------ projection

    function basis() {
      var t = (V.angle * Math.PI) / 2;
      return { c: Math.cos(t), s: Math.sin(t) };
    }
    /** Rotated (u, v) of a stage-space vector. */
    function rot(g, dx, dy) {
      return [dx * g.c - dy * g.s, dx * g.s + dy * g.c];
    }
    /** Screen point of stage coordinates (x, y) at height z (bricks). */
    function P(g, x, y, z) {
      var uv = rot(g, x - g.cx, y - g.cy);
      return [g.ox + (uv[0] - uv[1]) * g.S, g.oy + ((uv[0] + uv[1]) * g.S) / 2 - z * g.vz];
    }
    /** How much a stage-space normal faces the viewer (> 0 = visible) and its screen-x lean. */
    function facing(g, n) {
      var uv = rot(g, n[0], n[1]);
      return { toward: uv[0] + uv[1], sx: uv[0] - uv[1] };
    }
    function faceShade(base, sx) {
      return D.shade(base, -0.28 - 0.1 * sx);
    }

    // ------------------------------------------------------------------ per-stage info

    /** Per-cell lookups (objects, hot-spot tint, connector roles, decks, ladders, entrances). */
    function buildInfo(A) {
      var s = A.stage;
      var defs = A.defs;
      var W = s.size.width;
      var Dp = s.size.depth;
      var n = W * Dp;
      var objAt = new Int32Array(n).fill(-1);
      var objTop = [];
      s.objects.forEach(function (o, i) {
        var cells = SM.objectCells(o);
        var base = 0;
        cells.forEach(function (c) { if (SM.inBounds(s, c[0], c[1])) base = Math.max(base, SM.cellHeight(s, c[0], c[1])); });
        objTop[i] = base + (Number(o.height) || 1);
        cells.forEach(function (c) { if (SM.inBounds(s, c[0], c[1])) objAt[c[1] * W + c[0]] = i; });
      });
      var tint = new Array(n).fill(null);
      if (A.show.hotspots || A.mode === 'hotspots') {
        s.hotspots.forEach(function (h) {
          var hd = SM.defById(defs.hotspotTypes, h.type);
          SM.rectListCells(h.rects).forEach(function (c) { if (SM.inBounds(s, c[0], c[1])) tint[c[1] * W + c[0]] = hd ? hd.color : '#ff00ff'; });
        });
      }
      var conn = new Array(n).fill(null);
      var slope = {};
      var deckAt = {};
      var ladderAt = {};
      s.connectors.forEach(function (c) {
        if (!c.from || !c.to) return;
        var cd = SM.defById(defs.connectorTypes, c.type);
        var style = cd ? cd.style : 'steps';
        var color = cd ? cd.color : '#ff00ff';
        SM.connectorLanes(c).forEach(function (lane) {
          if (!SM.inBounds(s, lane.from.x, lane.from.y) || !SM.inBounds(s, lane.to.x, lane.to.y)) return;
          var between = SM.cellsBetween(lane.from, lane.to);
          var alongY = lane.from.x === lane.to.x;
          if (style === 'ladder') {
            var l = { a: lane.from, b: lane.to, color: color };
            (ladderAt[lane.from.y * W + lane.from.x] = ladderAt[lane.from.y * W + lane.from.x] || []).push(l);
            (ladderAt[lane.to.y * W + lane.to.x] = ladderAt[lane.to.y * W + lane.to.x] || []).push(l);
            return;
          }
          if (style === 'slope') {
            // one continuous surface from the lower landing's top to the upper landing's top
            var hf = SM.cellHeight(s, lane.from.x, lane.from.y);
            var ht = SM.cellHeight(s, lane.to.x, lane.to.y);
            var segs = between.length;
            var dirPos = alongY ? lane.to.y > lane.from.y : lane.to.x > lane.from.x;
            between.forEach(function (p, k) {
              var zs = hf + ((ht - hf) * k) / segs;
              var ze = hf + ((ht - hf) * (k + 1)) / segs;
              slope[p[1] * W + p[0]] = { alongY: alongY, zMin: dirPos ? zs : ze, zMax: dirPos ? ze : zs, color: color };
            });
            [lane.from, lane.to].forEach(function (q) { conn[q.y * W + q.x] = { color: color, role: 'landing', style: style }; });
            return;
          }
          if (style === 'planks' || style === 'rope') {
            var deck = SM.cellHeight(s, lane.from.x, lane.from.y);
            between.forEach(function (b) {
              (deckAt[b[1] * W + b[0]] = deckAt[b[1] * W + b[0]] || []).push({ z: deck, alongY: alongY, color: color, rope: style === 'rope' });
            });
            [lane.from, lane.to].forEach(function (p) { conn[p.y * W + p.x] = { color: color, role: 'landing', style: style }; });
            return;
          }
          [[lane.from.x, lane.from.y]].concat(between, [[lane.to.x, lane.to.y]]).forEach(function (p) {
            conn[p[1] * W + p[0]] = { color: color, role: 'steps', style: style, alongY: alongY };
          });
        });
      });
      var entranceAt = {};
      s.entrances.forEach(function (e) {
        SM.entranceCells(s, e).forEach(function (c) {
          if (SM.inBounds(s, c[0], c[1])) entranceAt[c[1] * W + c[0]] = e.required ? '#f59e0b' : '#38bdf8';
        });
      });
      var maxTop = 1;
      for (var y = 0; y < Dp; y++) for (var x = 0; x < W; x++) maxTop = Math.max(maxTop, SM.cellHeight(s, x, y));
      objTop.forEach(function (t) { maxTop = Math.max(maxTop, t); });
      // Rotation-independent extents of the ground rectangle (so the scale never pulses while turning)
      var hu = 0;
      var hv = 0;
      for (var k = 0; k < 48; k++) {
        var t = (k * Math.PI) / 24;
        var cs = Math.cos(t);
        var sn = Math.sin(t);
        [[-W / 2, -Dp / 2], [W / 2, -Dp / 2], [W / 2, Dp / 2], [-W / 2, Dp / 2]].forEach(function (p) {
          var u = p[0] * cs - p[1] * sn;
          var v = p[0] * sn + p[1] * cs;
          hu = Math.max(hu, Math.abs(u - v));
          hv = Math.max(hv, Math.abs(u + v) / 2);
        });
      }
      return { W: W, Dp: Dp, objAt: objAt, objTop: objTop, tint: tint, conn: conn, slope: slope, deckAt: deckAt, ladderAt: ladderAt, entranceAt: entranceAt, maxTop: maxTop + 1, hu: hu, hv: hv };
    }

    function geometry(info) {
      var sz = D.fitCanvas(canvas);
      var margin = 24;
      var fit = Math.min((sz.w - margin * 2) / (2 * info.hu), (sz.h - margin * 2) / (2 * info.hv + (info.maxTop + 0.5) * VZ));
      var S = Math.max(1.5, fit * V.zoom);
      var b = basis();
      return {
        S: S, vz: VZ * S, c: b.c, s: b.s, cx: info.W / 2, cy: info.Dp / 2,
        ox: sz.w / 2 + V.panX, oy: sz.h / 2 + ((info.maxTop - 0.5) * VZ * S) / 2 + V.panY,
        w: sz.w, h: sz.h, dpr: sz.dpr, angle: V.angle,
      };
    }

    /** Cells back → front for the current angle. */
    function drawOrder(g, info) {
      var order = [];
      for (var y = 0; y < info.Dp; y++) {
        for (var x = 0; x < info.W; x++) {
          var uv = rot(g, x + 0.5 - g.cx, y + 0.5 - g.cy);
          order.push({ x: x, y: y, d: uv[0] + uv[1] });
        }
      }
      order.sort(function (a, b) { return a.d - b.d; });
      return order;
    }

    // ------------------------------------------------------------------ drawing primitives

    function face(ctx, pts, fill, stroke) {
      D.polyPath(ctx, pts);
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 0.8;
        ctx.stroke();
      }
    }

    /** Brick courses along an edge (ax,ay)-(bx,by) between z0 and z1: a line per level, heavier per story. */
    function courses(ctx, g, ax, ay, bx, by, z0, z1, color, perStory) {
      if (g.S < 3) return;
      for (var z = Math.ceil(z0 + 1e-6); z < z1 - 1e-6; z++) {
        var p = P(g, ax, ay, z);
        var q = P(g, bx, by, z);
        var story = perStory > 0 && z % perStory === 0;
        ctx.strokeStyle = story ? 'rgba(0,0,0,0.55)' : color;
        ctx.lineWidth = story ? 1.6 : 0.7;
        ctx.beginPath();
        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(q[0], q[1]);
        ctx.stroke();
      }
    }

    /** An axis-aligned box in stage coordinates: visible sides + top. */
    function box(ctx, g, x0, y0, x1, y1, z0, z1, color) {
      FACES.forEach(function (f) {
        var fc = facing(g, f.n);
        if (fc.toward <= 1e-6) return;
        var ax = f.a[0] ? x1 : x0;
        var ay = f.a[1] ? y1 : y0;
        var bx = f.b[0] ? x1 : x0;
        var by = f.b[1] ? y1 : y0;
        face(ctx, [P(g, ax, ay, z1), P(g, bx, by, z1), P(g, bx, by, z0), P(g, ax, ay, z0)], faceShade(color, fc.sx), D.shade(color, -0.55));
      });
      face(ctx, [P(g, x0, y0, z1), P(g, x1, y0, z1), P(g, x1, y1, z1), P(g, x0, y1, z1)], D.shade(color, 0.12), D.shade(color, -0.4));
    }

    function overlayProp(ctx, g, x, y, z, od) {
      var col = od.color;
      var h = Number(od.height) || 0.5;
      var b = function (f0, f1, z0, z1, c) { box(ctx, g, x + f0, y + f0, x + f1, y + f1, z0, z1, c); };
      switch (od.glyph) {
        case 'tree':
          b(0.42, 0.58, z, z + h * 0.4, '#7B5B3A');
          b(0.14, 0.86, z + h * 0.35, z + h, col);
          break;
        case 'pine':
          b(0.44, 0.56, z, z + h * 0.3, '#6B4F33');
          b(0.12, 0.88, z + h * 0.25, z + h * 0.55, col);
          b(0.22, 0.78, z + h * 0.55, z + h * 0.8, D.shade(col, 0.08));
          b(0.34, 0.66, z + h * 0.8, z + h, D.shade(col, 0.16));
          break;
        case 'grass':
        case 'flowers': {
          ctx.strokeStyle = od.glyph === 'grass' ? col : '#4E8F4A';
          ctx.lineWidth = Math.max(1, g.S * 0.06);
          ctx.beginPath();
          var tips = [];
          for (var i = -2; i <= 2; i++) {
            var p0 = P(g, x + 0.5 + i * 0.15, y + 0.5, z);
            var p1 = P(g, x + 0.5 + i * 0.2, y + 0.5, z + h + 0.1);
            ctx.moveTo(p0[0], p0[1]);
            ctx.lineTo(p1[0], p1[1]);
            tips.push(p1);
          }
          ctx.stroke();
          if (od.glyph === 'flowers') {
            tips.forEach(function (t, k) {
              ctx.fillStyle = k % 2 ? col : '#FDE68A';
              ctx.beginPath();
              ctx.arc(t[0], t[1], Math.max(1.5, g.S * 0.08), 0, Math.PI * 2);
              ctx.fill();
            });
          }
          break;
        }
        case 'fence':
          box(ctx, g, x + 0.05, y + 0.45, x + 0.95, y + 0.55, z + h * 0.55, z + h * 0.7, col);
          b(0.45, 0.55, z, z + h, D.shade(col, -0.1));
          break;
        case 'bush':
          b(0.2, 0.8, z, z + h, col);
          break;
        default:
          b(0.22, 0.78, z, z + h, col);
      }
    }

    // ------------------------------------------------------------------ scene

    function drawScene(A, info, g) {
      var sc = V.scene;
      sc.width = canvas.width;
      sc.height = canvas.height;
      var ctx = sc.getContext('2d');
      ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
      var bg = ctx.createLinearGradient(0, 0, 0, g.h);
      bg.addColorStop(0, '#1b2433');
      bg.addColorStop(1, '#0e131b');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, g.w, g.h);

      var s = A.stage;
      var defs = A.defs;
      var W = info.W;
      var perStory = A.grid.bricksPerStory;
      var R = A.reach;
      var showLocks = A.show.locks || A.mode === 'locks';
      var showReach = A.show.reach && R && R.reached > 0;
      var visible = FACES.map(function (f) { return facing(g, f.n); });

      var heightOf = function (x, y) {
        if (!SM.inBounds(s, x, y) || SM.isVoid(s, x, y)) return -0.5;
        var t = SM.defById(defs.terrain, SM.cellTerrain(s, x, y));
        return SM.cellHeight(s, x, y) - (t && t.liquid ? 0.25 : 0);
      };

      drawOrder(g, info).forEach(function (cell) {
        var x = cell.x;
        var y = cell.y;
        var tId = SM.cellTerrain(s, x, y);
        if (!tId) return;
        var idx = y * W + x;
        var td = SM.defById(defs.terrain, tId);
        var col = td ? td.color : '#ff00ff';
        var liquid = td && td.liquid;
        var top = heightOf(x, y);
        var sl = info.slope[idx];
        if (sl) top = Math.min(sl.zMin, sl.zMax);
        var side = liquid ? col : D.mix(col, '#8a6f55', 0.35);

        // exposed side faces that face the viewer
        FACES.forEach(function (f, fi) {
          var fc = visible[fi];
          if (fc.toward <= 1e-6) return;
          var nh = heightOf(x + f.n[0], y + f.n[1]);
          if (nh >= top) return;
          var z0 = Math.max(-0.5, nh);
          var ax = x + f.a[0], ay = y + f.a[1], bx = x + f.b[0], by = y + f.b[1];
          face(ctx, [P(g, ax, ay, top), P(g, bx, by, top), P(g, bx, by, z0), P(g, ax, ay, z0)],
            liquid ? D.rgba(faceShade(col, fc.sx), 0.85) : faceShade(side, fc.sx), 'rgba(0,0,0,0.32)');
          if (!liquid) courses(ctx, g, ax, ay, bx, by, z0, top, 'rgba(0,0,0,0.2)', perStory);
        });

        if (sl) {
          // the ramp surface: corner heights rise along the run
          var zc = sl.alongY ? [sl.zMin, sl.zMin, sl.zMax, sl.zMax] : [sl.zMin, sl.zMax, sl.zMax, sl.zMin];
          var cz = { '0,0': zc[0], '1,0': zc[1], '1,1': zc[2], '0,1': zc[3] };
          var rampCol = D.mix(D.shade(col, 0.06), sl.color, 0.55);
          FACES.forEach(function (f, fi) {
            var fc = visible[fi];
            if (fc.toward <= 1e-6) return;
            var za = cz[f.a[0] + ',' + f.a[1]];
            var zb = cz[f.b[0] + ',' + f.b[1]];
            if (Math.max(za, zb) <= top + 1e-6) return;
            face(ctx, [P(g, x + f.a[0], y + f.a[1], za), P(g, x + f.b[0], y + f.b[1], zb), P(g, x + f.b[0], y + f.b[1], top), P(g, x + f.a[0], y + f.a[1], top)],
              faceShade(D.mix(side, sl.color, 0.3), fc.sx), 'rgba(0,0,0,0.3)');
          });
          var sPts = [P(g, x, y, zc[0]), P(g, x + 1, y, zc[1]), P(g, x + 1, y + 1, zc[2]), P(g, x, y + 1, zc[3])];
          face(ctx, sPts, rampCol, 'rgba(0,0,0,0.25)');
          if (g.S >= 6) {
            ctx.strokeStyle = D.rgba(D.shade(sl.color, -0.5), 0.45);
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (var rl = 1; rl < 3; rl++) {
              var rf = rl / 3;
              var za2 = sl.zMin + (sl.zMax - sl.zMin) * rf;
              var r1 = sl.alongY ? P(g, x, y + rf, za2) : P(g, x + rf, y, za2);
              var r2 = sl.alongY ? P(g, x + 1, y + rf, za2) : P(g, x + rf, y + 1, za2);
              ctx.moveTo(r1[0], r1[1]);
              ctx.lineTo(r2[0], r2[1]);
            }
            ctx.stroke();
          }
        }
        var topPts = [P(g, x, y, top), P(g, x + 1, y, top), P(g, x + 1, y + 1, top), P(g, x, y + 1, top)];
        var topCol = D.shade(col, 0.06);
        var cn = info.conn[idx];
        if (cn && cn.role === 'steps') topCol = D.mix(topCol, cn.color, 0.7);
        if (cn && cn.role === 'landing') topCol = D.mix(topCol, cn.color, 0.35);
        if (!sl) face(ctx, topPts, liquid ? D.rgba(col, 0.9) : topCol, A.show.grid && g.S >= 5 ? 'rgba(0,0,0,0.22)' : null);
        if (cn && cn.role === 'steps' && g.S >= 5) {
          ctx.strokeStyle = D.shade(cn.color, -0.45);
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (var k = 1; k < 3; k++) {
            var f = k / 3;
            var p1 = cn.alongY ? P(g, x, y + f, top) : P(g, x + f, y, top);
            var p2 = cn.alongY ? P(g, x + 1, y + f, top) : P(g, x + f, y + 1, top);
            ctx.moveTo(p1[0], p1[1]);
            ctx.lineTo(p2[0], p2[1]);
          }
          ctx.stroke();
        }
        if (info.tint[idx]) face(ctx, topPts, D.rgba(info.tint[idx], 0.38));
        if (showLocks && SM.cellLocked(s, x, y)) D.hatchPoly(ctx, topPts, 'rgba(251,191,36,0.8)', Math.max(3, g.S / 2.5), 1);
        if (showReach && R.walk[idx] && !R.reachable[idx]) D.hatchPoly(ctx, topPts, 'rgba(239,68,68,0.85)', Math.max(3, g.S / 3), 1);
        if (A.overlay && A.overlay.changedSet && A.overlay.changedSet[idx]) face(ctx, topPts, 'rgba(192,132,252,0.45)', 'rgba(216,180,254,0.9)');

        // ladders: drawn on the higher neighbour's face when this (nearer) cell is the lower one
        (info.ladderAt[idx] || []).forEach(function (l) {
          var other = l.a.x === x && l.a.y === y ? l.b : l.a;
          var oTop = heightOf(other.x, other.y);
          if (oTop <= top) return;
          var n = [x - other.x, y - other.y]; // the higher column's face normal, pointing at this cell
          if (facing(g, n).toward <= 1e-6) return;
          var e0, e1;
          if (other.x === x) {
            var ey = Math.max(y, other.y);
            e0 = [x + 0.2, ey];
            e1 = [x + 0.8, ey];
          } else {
            var ex = Math.max(x, other.x);
            e0 = [ex, y + 0.2];
            e1 = [ex, y + 0.8];
          }
          ctx.strokeStyle = D.shade(l.color, -0.2);
          ctx.lineWidth = Math.max(1.5, g.S * 0.09);
          ctx.beginPath();
          [e0, e1].forEach(function (r) {
            var q0 = P(g, r[0], r[1], top);
            var q1 = P(g, r[0], r[1], oTop + 0.3);
            ctx.moveTo(q0[0], q0[1]);
            ctx.lineTo(q1[0], q1[1]);
          });
          ctx.stroke();
          ctx.lineWidth = Math.max(1, g.S * 0.06);
          ctx.beginPath();
          for (var rz = top + 0.25; rz < oTop + 0.2; rz += 0.33) {
            var q2 = P(g, e0[0], e0[1], rz);
            var q3 = P(g, e1[0], e1[1], rz);
            ctx.moveTo(q2[0], q2[1]);
            ctx.lineTo(q3[0], q3[1]);
          }
          ctx.stroke();
        });

        var ov = SM.cellOverlay(s, x, y);
        if (ov && info.objAt[idx] < 0) {
          var od = SM.defById(defs.overlay, ov);
          if (od) overlayProp(ctx, g, x, y, top, od);
        } else if (!ov && !A.foliagePrev && A.foliageMarks && A.foliageMarks[idx] && info.objAt[idx] < 0) {
          // planned foliage: a small translucent marker (smaller than hand-placed items)
          var mk = SM.defById(defs.overlay, A.foliageMarks[idx]);
          var mcol = mk ? mk.color : '#65a30d';
          var tall = mk && mk.height >= 2;
          ctx.save();
          ctx.globalAlpha = 0.4;
          box(ctx, g, x + 0.4, y + 0.4, x + 0.6, y + 0.6, top, top + (tall ? 0.9 : 0.4), tall ? D.mix(mcol, '#6b4f33', 0.2) : mcol);
          if (tall) box(ctx, g, x + 0.3, y + 0.3, x + 0.7, y + 0.7, top + 0.55, top + 1.1, mcol);
          ctx.restore();
        } else if (!ov && A.foliagePrev && A.foliagePrev.map[idx]) {
          var fpd = SM.defById(defs.overlay, A.foliagePrev.map[idx]);
          if (fpd) {
            ctx.save();
            ctx.globalAlpha = 0.45;
            overlayProp(ctx, g, x, y, top, fpd);
            ctx.restore();
          }
        }

        // bridge decks over this cell
        (info.deckAt[idx] || []).forEach(function (dk) {
          var x0 = dk.alongY ? x + 0.15 : x;
          var x1 = dk.alongY ? x + 0.85 : x + 1;
          var y0 = dk.alongY ? y : y + 0.15;
          var y1 = dk.alongY ? y + 1 : y + 0.85;
          box(ctx, g, x0, y0, x1, y1, dk.z - 0.2, dk.z, dk.color);
          ctx.strokeStyle = D.shade(dk.color, -0.45);
          ctx.lineWidth = 1;
          ctx.beginPath();
          for (var pl = 1; pl < 4; pl++) {
            var ff = pl / 4;
            var m1 = dk.alongY ? P(g, x0, y + ff, dk.z) : P(g, x + ff, y0, dk.z);
            var m2 = dk.alongY ? P(g, x1, y + ff, dk.z) : P(g, x + ff, y1, dk.z);
            ctx.moveTo(m1[0], m1[1]);
            ctx.lineTo(m2[0], m2[1]);
          }
          ctx.stroke();
          if (dk.rope) {
            ctx.strokeStyle = '#5b4631';
            ctx.lineWidth = Math.max(1, g.S * 0.05);
            ctx.beginPath();
            var rails = dk.alongY ? [[x + 0.12, y, x + 0.12, y + 1], [x + 0.88, y, x + 0.88, y + 1]] : [[x, y + 0.12, x + 1, y + 0.12], [x, y + 0.88, x + 1, y + 0.88]];
            rails.forEach(function (r) {
              var r0 = P(g, r[0], r[1], dk.z + 0.5);
              var r1 = P(g, r[2], r[3], dk.z + 0.5);
              ctx.moveTo(r0[0], r0[1]);
              ctx.lineTo(r1[0], r1[1]);
            });
            ctx.stroke();
          }
        });

        // object column standing on this cell
        var oi = info.objAt[idx];
        if (oi >= 0) {
          var ob = s.objects[oi];
          ctx.save();
          if (ob.when) ctx.globalAlpha = 0.55; // only there sometimes
          var obd = SM.objectDef(defs, ob);
          var ocol = obd ? obd.color : '#ff00ff';
          var otop = info.objTop[oi];
          var same = function (nx, ny) { return SM.inBounds(s, nx, ny) && info.objAt[ny * W + nx] === oi; };
          FACES.forEach(function (f, fi) {
            var fc = visible[fi];
            if (fc.toward <= 1e-6 || same(x + f.n[0], y + f.n[1])) return;
            var ax = x + f.a[0], ay = y + f.a[1], bx = x + f.b[0], by = y + f.b[1];
            face(ctx, [P(g, ax, ay, otop), P(g, bx, by, otop), P(g, bx, by, top), P(g, ax, ay, top)], faceShade(ocol, fc.sx), D.shade(ocol, -0.6));
            courses(ctx, g, ax, ay, bx, by, top, otop, D.rgba(D.shade(ocol, -0.7), 0.32), 0);
          });
          face(ctx, [P(g, x, y, otop), P(g, x + 1, y, otop), P(g, x + 1, y + 1, otop), P(g, x, y + 1, otop)], D.shade(ocol, 0.12));
          if (ob.type === 'special') {
            ctx.strokeStyle = 'rgba(250,204,21,0.9)';
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            FACES.forEach(function (f) {
              if (same(x + f.n[0], y + f.n[1])) return;
              var e0 = P(g, x + f.a[0], y + f.a[1], otop);
              var e1 = P(g, x + f.b[0], y + f.b[1], otop);
              ctx.moveTo(e0[0], e0[1]);
              ctx.lineTo(e1[0], e1[1]);
            });
            ctx.stroke();
          }
          ctx.restore();
        }

        // entrance flag
        var ec = info.entranceAt[idx];
        if (ec && g.S >= 4) {
          var base = P(g, x + 0.5, y + 0.5, top);
          var tip = P(g, x + 0.5, y + 0.5, top + 1.3);
          ctx.strokeStyle = '#e5e7eb';
          ctx.lineWidth = Math.max(1, g.S * 0.06);
          ctx.beginPath();
          ctx.moveTo(base[0], base[1]);
          ctx.lineTo(tip[0], tip[1]);
          ctx.stroke();
          ctx.fillStyle = ec;
          ctx.beginPath();
          ctx.moveTo(tip[0], tip[1]);
          ctx.lineTo(tip[0] + g.S * 0.55, tip[1] + g.vz * 0.2);
          ctx.lineTo(tip[0], tip[1] + g.vz * 0.4);
          ctx.closePath();
          ctx.fill();
        }
      });

      // Labels (drawn last, no occlusion)
      if (g.S >= 6) {
        s.objects.forEach(function (ob, oi) {
          var p = P(g, ob.x + ob.w / 2, ob.y + ob.d / 2, info.objTop[oi] + 0.3);
          var text = (ob.type === 'special' ? '★ ' : '') + SM.objectLabel(defs, ob) + (ob.when ? ' ⚑' : '') + (ob.trigger ? ' ⚡' : '') + (ob.locked ? ' 🔒' : '');
          D.label(ctx, text, p[0], p[1], { size: 11, color: ob.type === 'special' ? '#1c1917' : '#0b1220', bg: ob.type === 'special' ? 'rgba(250,204,21,0.92)' : 'rgba(255,255,255,0.8)' });
        });
      }
      // Compass: where north is
      var nv = rot(g, 0, -1);
      var cpt = [g.w - 34, g.h - 30];
      var vx = (nv[0] - nv[1]) * 12;
      var vy = ((nv[0] + nv[1]) * 12) / 2;
      ctx.strokeStyle = '#94a3b8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(cpt[0] - vx, cpt[1] - vy);
      ctx.lineTo(cpt[0] + vx, cpt[1] + vy);
      ctx.stroke();
      ctx.fillStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.arc(cpt[0] + vx, cpt[1] + vy, 2.5, 0, Math.PI * 2);
      ctx.fill();
      D.label(ctx, 'N', cpt[0] + vx * 1.6, cpt[1] + vy * 1.6, { size: 11, color: '#e2e8f0', weight: '700' });
    }

    // ------------------------------------------------------------------ overlay & picking

    function cellTopZ(A, info, x, y) {
      var oi = info.objAt[y * info.W + x];
      if (oi >= 0) return info.objTop[oi];
      return SM.cellHeight(A.stage, x, y);
    }

    function outlineTops(ctx, A, info, g, cells, color, width, fill) {
      if (!cells || !cells.length) return;
      cells.forEach(function (c) {
        if (!SM.inBounds(A.stage, c[0], c[1])) return;
        var z = cellTopZ(A, info, c[0], c[1]);
        var pts = [P(g, c[0], c[1], z), P(g, c[0] + 1, c[1], z), P(g, c[0] + 1, c[1] + 1, z), P(g, c[0], c[1] + 1, z)];
        D.polyPath(ctx, pts);
        if (fill) {
          ctx.fillStyle = fill;
          ctx.fill();
        }
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.stroke();
      });
    }

    function pick(ev) {
      var A = V.lastA;
      var info = V.info;
      var g = V.geo;
      if (!A || !info || !g) return null;
      var r = canvas.getBoundingClientRect();
      var mx = ev.clientX - r.left;
      var my = ev.clientY - r.top;
      var order = drawOrder(g, info);
      for (var i = order.length - 1; i >= 0; i--) {
        var x = order[i].x;
        var y = order[i].y;
        if (SM.isVoid(A.stage, x, y)) continue;
        var z = cellTopZ(A, info, x, y);
        if (pointInPoly([P(g, x, y, z), P(g, x + 1, y, z), P(g, x + 1, y + 1, z), P(g, x, y + 1, z)], mx, my)) return { x: x, y: y, inside: true, face: 'top' };
        for (var k = 0; k < FACES.length; k++) {
          var f = FACES[k];
          if (facing(g, f.n).toward <= 1e-6) continue;
          var ax = x + f.a[0], ay = y + f.a[1], bx = x + f.b[0], by = y + f.b[1];
          if (pointInPoly([P(g, ax, ay, z), P(g, bx, by, z), P(g, bx, by, -0.5), P(g, ax, ay, -0.5)], mx, my)) return { x: x, y: y, inside: true, face: 'side' };
        }
      }
      return null;
    }

    function render(A) {
      if (!A.stage) return;
      if (V.lastA && V.lastA.stage !== A.stage) V.infoDirty = true;
      V.lastA = A;
      if (V.infoDirty || !V.info) {
        V.info = buildInfo(A);
        V.infoDirty = false;
        V.dirty = true;
      }
      var info = V.info;
      var g = geometry(info);
      var prev = V.geo;
      var changed = !prev || prev.S !== g.S || prev.ox !== g.ox || prev.oy !== g.oy || prev.w !== g.w || prev.h !== g.h || prev.dpr !== g.dpr || prev.angle !== g.angle;
      V.geo = g;
      if (V.dirty || changed) {
        drawScene(A, info, g);
        V.dirty = false;
      }
      var ctx = canvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(V.scene, 0, 0);
      ctx.setTransform(g.dpr, 0, 0, g.dpr, 0, 0);
      if (V.anim) return; // no cursor overlays while turning
      var o = A.overlay || {};
      if (o.region) outlineTops(ctx, A, info, g, o.region, 'rgba(34,211,238,0.9)', 1.2, 'rgba(34,211,238,0.12)');
      if (o.flash) outlineTops(ctx, A, info, g, o.flash, '#fde047', 2, 'rgba(253,224,71,0.3)');
      if (o.selection) outlineTops(ctx, A, info, g, o.selection, '#ffffff', 2, 'rgba(255,255,255,0.18)');
      if (o.preview) outlineTops(ctx, A, info, g, o.preview.cells, o.preview.ok === false ? '#f87171' : '#34d399', 2, o.preview.ok === false ? 'rgba(248,113,113,0.3)' : 'rgba(52,211,153,0.3)');
      if (o.hover) outlineTops(ctx, A, info, g, o.hover, '#ffffff', 1.5, 'rgba(255,255,255,0.15)');
      if (A.show && A.show.cameraFrame && SM.stageCameraFraming) {
        var fr = SM.stageCameraFraming(A.stage);
        var W = A.stage.size.width;
        var Dp = A.stage.size.depth;
        var midY = Math.min(Dp, fr.maxSafeDepth) * 0.5;
        var pMin = P(g, fr.panMinX, midY, 0.2);
        var pMax = P(g, fr.panMaxX, midY, 0.2);
        var n0 = P(g, 0, 0, 0.2), n1 = P(g, W, 0, 0.2);
        var s0 = P(g, 0, fr.southForegroundZ, 0.2), s1 = P(g, W, fr.southForegroundZ, 0.2);
        ctx.save();
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = 'rgba(168, 85, 247, 0.8)';
        ctx.beginPath(); ctx.moveTo(n0[0], n0[1]); ctx.lineTo(n1[0], n1[1]); ctx.stroke();
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.8)';
        ctx.beginPath(); ctx.moveTo(s0[0], s0[1]); ctx.lineTo(s1[0], s1[1]); ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = fr.safeRatio ? 'rgba(56, 189, 248, 0.9)' : 'rgba(248, 113, 113, 0.9)';
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(pMin[0], pMin[1]); ctx.lineTo(pMax[0], pMax[1]); ctx.stroke();
        ctx.restore();
      }
    }

    // ------------------------------------------------------------------ rotation animation

    function rotate(dir) {
      var from = V.angle;
      V.target = Math.round(V.target) + (dir || 1);
      var to = V.target;
      var start = performance.now();
      var token = {};
      V.anim = token;
      var step = function (now) {
        if (V.anim !== token) return;
        var t = Math.min(1, (now - start) / ROTATE_MS);
        V.angle = from + (to - from) * easeInOut(t);
        V.dirty = true;
        hooks.redraw();
        if (t < 1) {
          requestAnimationFrame(step);
          return;
        }
        V.angle = ((to % 4) + 4) % 4;
        V.target = V.angle;
        V.anim = null;
        V.dirty = true;
        hooks.redraw();
        if (hooks.rotated) hooks.rotated(V.angle);
      };
      requestAnimationFrame(step);
    }

    // ------------------------------------------------------------------ input

    canvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });
    canvas.addEventListener('pointerdown', function (ev) {
      try { canvas.setPointerCapture(ev.pointerId); } catch (e) { /* synthetic pointer */ }
      if (ev.button === 1 || ev.button === 2) {
        V.pan = { x: ev.clientX, y: ev.clientY, px: V.panX, py: V.panY };
        return;
      }
      if (ev.button !== 0 || V.anim) return;
      hooks.down(pick(ev), ev, 'brick');
    });
    canvas.addEventListener('pointermove', function (ev) {
      if (V.pan) {
        V.panX = V.pan.px + ev.clientX - V.pan.x;
        V.panY = V.pan.py + ev.clientY - V.pan.y;
        hooks.redraw();
        return;
      }
      if (V.anim) return;
      hooks.move(pick(ev), ev, 'brick');
    });
    canvas.addEventListener('pointerup', function (ev) {
      if (V.pan) {
        V.pan = null;
        return;
      }
      hooks.up(V.anim ? null : pick(ev), ev, 'brick');
    });
    canvas.addEventListener('pointerleave', function () { hooks.leave('brick'); });
    canvas.addEventListener('wheel', function (ev) {
      ev.preventDefault();
      var g = V.geo;
      if (!g) return;
      var r = canvas.getBoundingClientRect();
      var mx = ev.clientX - r.left - g.w / 2;
      var my = ev.clientY - r.top - g.h / 2;
      var f = ev.deltaY < 0 ? 1.15 : 1 / 1.15;
      var nz = Math.max(0.3, Math.min(10, V.zoom * f));
      f = nz / V.zoom;
      V.panX = mx - (mx - V.panX) * f;
      V.panY = my - (my - V.panY) * f;
      V.zoom = nz;
      V.dirty = true;
      hooks.redraw();
    }, { passive: false });

    return {
      render: render,
      invalidate: function () { V.dirty = true; V.infoDirty = true; },
      rotate: rotate,
      /** Current view angle in quarter turns (fractional while animating). */
      angle: function () { return V.angle; },
      rotation: function () { return ((Math.round(V.angle) % 4) + 4) % 4; },
      animating: function () { return !!V.anim; },
      fit: function () { V.zoom = 1; V.panX = 0; V.panY = 0; V.dirty = true; },
      /** Viewport coordinates of the centre of a cell's top face (for tests and tooling). */
      cellPoint: function (x, y) {
        var g = V.geo;
        var A = V.lastA;
        if (!g || !A || !V.info) return null;
        var p = P(g, x + 0.5, y + 0.5, cellTopZ(A, V.info, x, y));
        var r = canvas.getBoundingClientRect();
        return { x: r.left + p[0], y: r.top + p[1] };
      },
    };
  }

  window.BrickView = { create: create };
})();
