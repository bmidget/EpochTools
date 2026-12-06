/* Puzzle Builder — side-view playable stage.
 *
 * window.PuzzleStage.create(canvas, hooks) -> stage
 *   stage.setScene({ puzzle, layout, variant, biome, itemSprites })   layout = PuzzleEngine.layoutPuzzle(...)
 *   stage.setState(state)                                             snap to a state (player at the zone's rest spot)
 *   stage.play(move, fromState, toState, { itemTags }) -> Promise       animate one move, ending in toState
 *   stage.setHotspots([{ kind: 'element' | 'zone', id, label }])        what glows / is clickable
 *   stage.setPlayer({ image, heightUnits } | null)
 *   stage.flash(text, cls)                                             banner
 * hooks.onPick({ kind, id })  — a hotspot was clicked.
 *
 * World: x from the puzzle footprint centre, y up, 1 unit ≈ 1 m (same as Stage Studio / Unity).
 */
(function () {
  'use strict';

  var BIOME_LOOK = {
    forest: { sky: ['#bfe3f5', '#eaf6e6'], hill: '#8fbf7a', rock: '#9a7b5a', cover: '#6fae4a', floor: '#7ba05b' },
    desert: { sky: ['#f6d7a8', '#fbeed6'], hill: '#e2b77a', rock: '#c08a5a', cover: '#ecd08d', floor: '#e3c07e' },
    fire_mountain: { sky: ['#f4b49a', '#fbe0cf'], hill: '#b86a52', rock: '#7d4a3c', cover: '#a3a3a3', floor: '#8d5b4c' },
    tundra: { sky: ['#cfe7f7', '#f1f7fb'], hill: '#b9d4e6', rock: '#8aa1b4', cover: '#f6fbff', floor: '#dbe9f2' },
    default: { sky: ['#c9dcf0', '#eef3f8'], hill: '#a7b7a0', rock: '#a08466', cover: '#9ccc65', floor: '#b7a58a' },
  };
  var EPOCH_TINT = { stone_age: 'rgba(255,170,90,0.10)', fantasy: 'rgba(170,120,255,0.10)', sci_fi: 'rgba(80,220,255,0.10)' };

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function ease(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2; }
  /** Lightens (amt > 0) or darkens (amt < 0) a '#rgb' / '#rrggbb' / 'rgb(r,g,b)' colour. */
  function shade(color, amt) {
    var c = String(color || '#888888');
    var r, g, b;
    var m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c);
    if (m) { r = +m[1]; g = +m[2]; b = +m[3]; }
    else {
      var h = c.replace('#', '');
      if (h.length === 3) h = h.split('').map(function (x) { return x + x; }).join('');
      var n = parseInt(h, 16);
      r = (n >> 16) & 255; g = (n >> 8) & 255; b = n & 255;
    }
    function f(c) { return clamp(Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt), 0, 255); }
    return 'rgb(' + f(r) + ',' + f(g) + ',' + f(b) + ')';
  }
  function hash(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
    return h;
  }
  function roundRect(g, x, y, w, h, r) {
    g.beginPath();
    g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
    g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    g.lineTo(x + r, y + h); g.quadraticCurveTo(x, y + h, x, y + h - r);
    g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
  }

  function create(canvas, hooks) {
    hooks = hooks || {};
    var ctx = canvas.getContext('2d');
    var S = {
      dpr: 1, W: 0, H: 0, scale: 40, cx: 0, groundY: 0,
      puzzle: null, layout: null, variant: null, look: BIOME_LOOK.default, itemSprites: {},
      state: null, disp: {}, player: { x: 0, y: 0, facing: 1, pose: 'idle', tilt: 0, squash: 0, alpha: 1 },
      playerImg: null, playerH: 2.4, hotspots: [], hover: null, mouse: null,
      seq: null, particles: [], labels: [], gp: null, gblocks: {}, exits: [], fadeT: 0,
      arrange: { on: false, view: 'side', tool: '', selected: null, drag: null, painting: false, lastCell: null, hint: '' }, heldItem: null, flashT: 0, time: 0, raf: 0, dead: false,
    };

    // ------------------------------------------------------------------ geometry
    function resize() {
      var r = canvas.getBoundingClientRect();
      S.dpr = window.devicePixelRatio || 1;
      S.W = Math.max(200, Math.round(r.width * S.dpr));
      S.H = Math.max(140, Math.round(r.height * S.dpr));
      if (canvas.width !== S.W) canvas.width = S.W;
      if (canvas.height !== S.H) canvas.height = S.H;
      fit();
    }
    function fit() {
      if (!S.layout) return;
      var top = 0;
      Object.keys(S.layout.zones).forEach(function (k) { top = Math.max(top, S.layout.zones[k].y); });
      S.layout.features.forEach(function (f) { top = Math.max(top, f.height); });
      var worldW = S.layout.width + 2.5;
      var worldH = top + S.playerH + 1.6;
      var floorPx = 58 * S.dpr;
      S.scale = Math.min(S.W / worldW, (S.H - floorPx) / worldH);
      S.cx = S.W / 2;
      S.groundY = S.H - floorPx;
    }
    function sx(x) { return S.cx + x * S.scale; }
    function sy(y) { return S.groundY - y * S.scale; }
    function wx(px) { return (px - S.cx) / S.scale; }
    function wy(py) { return (S.groundY - py) / S.scale; }

    function zoneL(id) { return S.layout && S.layout.zones[id]; }
    function zonePresent(id) { return !S.variant || S.variant.zones[id] !== false; }
    function elementPresent(id) { return !S.variant || !!S.variant.elements[id]; }
    function featurePresent(id) { return !S.variant || !!S.variant.features[id]; }
    function elemDef(id) { return (S.puzzle.elements || []).find(function (e) { return e && e.id === id; }); }
    function elemPos(id, state) {
      var l = S.layout.elements[id];
      if (!l) return { x: 0, y: 0, width: 1, height: 1 };
      return l.byState[state] || l.base;
    }
    /** Where the player idles in a zone: near its left third, clear of anything standing there. */
    function restX(zoneId) {
      var z = zoneL(zoneId);
      if (!z) return 0;
      var w = z.x1 - z.x0;
      var want = w > 6 ? z.x0 + w * 0.3 : (z.x0 + z.x1) / 2;
      var blocks = (S.puzzle.elements || []).filter(function (e) {
        return e && e.zone === zoneId && elementPresent(e.id) && S.state && S.state.states[e.id] !== undefined;
      }).map(function (e) {
        var p = elemPos(e.id, S.state.states[e.id]);
        return [p.x - (p.width || 1.2) / 2 - 0.7, p.x + (p.width || 1.2) / 2 + 0.7];
      });
      var best = want, bestCost = Infinity;
      for (var i = 0; i <= 40; i++) {
        var x = z.x0 + 0.6 + ((w - 1.2) * i) / 40;
        var hit = blocks.some(function (b) { return x > b[0] && x < b[1]; });
        var cost = Math.abs(x - want) + (hit ? 1000 : 0);
        if (cost < bestCost) { bestCost = cost; best = x; }
      }
      return best;
    }
    function nearestIn(zoneId, x, inset) {
      var z = zoneL(zoneId);
      if (!z) return x;
      var i = Math.min(inset == null ? 0.6 : inset, (z.x1 - z.x0) / 2);
      return clamp(x, z.x0 + i, z.x1 - i);
    }

    // ------------------------------------------------------------------ scene / state
    function setScene(scene) {
      S.puzzle = scene.puzzle;
      S.layout = scene.layout;
      S.variant = scene.variant || null;
      S.look = BIOME_LOOK[scene.biome] || BIOME_LOOK.default;
      S.itemSprites = scene.itemSprites || {};
      S.seq = null;
      S.particles = [];
      S.heldItem = null;
      fit();
    }
    /** Public: cancel any animation and snap to `state`. */
    function setState(state) {
      S.seq = null;
      snapTo(state);
    }
    /** Snap elements and player to `state` (used mid-animation too, so it leaves S.seq alone). */
    function snapTo(state) {
      S.state = JSON.parse(JSON.stringify(state));
      S.heldItem = null;
      S.disp = {};
      Object.keys(S.state.states || {}).forEach(function (id) {
        var p = elemPos(id, S.state.states[id]);
        var def = elemDef(id);
        var d = { x: p.x, rot: 0, fade: null, lift: 0 };
        if (def && def.kind === 'lift' && zoneL(S.state.zone) && S.state.zone !== def.zone && zoneL(S.state.zone).y > 0) d.lift = 1;
        S.disp[id] = d;
      });
      var z = zoneL(state.zone);
      S.player.x = restX(state.zone);
      S.player.y = z ? z.y : 0;
      snapGrid();
      S.player.pose = 'idle';
      S.player.tilt = 0;
      S.player.squash = 0;
      S.player.alpha = 1;
    }

    // ------------------------------------------------------------------ animation sequencing
    /** A sequence is a list of steps { dur, start?(), update(t), end?() } run back to back. */
    function runSequence(steps) {
      return new Promise(function (resolve) {
        S.seq = { steps: steps, i: 0, t0: null, resolve: resolve };
      });
    }
    function tickSequence(now) {
      var q = S.seq;
      if (!q) return;
      while (q.i < q.steps.length) {
        var st = q.steps[q.i];
        if (q.t0 === null) { q.t0 = now; if (st.start) st.start(); }
        var t = st.dur <= 0 ? 1 : clamp((now - q.t0) / (st.dur * 1000), 0, 1);
        st.update(t);
        if (t < 1) return;
        if (st.end) st.end();
        q.i++;
        q.t0 = null;
      }
      S.seq = null;
      q.resolve();
    }

    function walkStep(toX, y) {
      var from = null;
      return {
        dur: 0, start: function () {
          from = S.player.x;
          this.dur = Math.max(0.12, Math.abs(toX - from) / 4.2);
          if (Math.abs(toX - from) > 0.01) S.player.facing = toX > from ? 1 : -1;
          S.player.pose = 'walk';
        },
        update: function (t) {
          S.player.x = lerp(from, toX, t);
          if (y != null) S.player.y = y;
          S.player.tilt = Math.sin(t * Math.PI * 6) * 0.05;
        },
        end: function () { S.player.pose = 'idle'; S.player.tilt = 0; },
      };
    }
    function lineStep(toX, toY, speed, pose) {
      var fx = 0, fy = 0;
      return {
        dur: 0, start: function () {
          fx = S.player.x; fy = S.player.y;
          this.dur = Math.max(0.2, Math.hypot(toX - fx, toY - fy) / (speed || 3));
          if (Math.abs(toX - fx) > 0.01) S.player.facing = toX > fx ? 1 : -1;
          S.player.pose = pose || 'walk';
        },
        update: function (t) {
          S.player.x = lerp(fx, toX, t);
          S.player.y = lerp(fy, toY, t);
          S.player.tilt = pose === 'climb' ? Math.sin(t * Math.PI * 8) * 0.08 : Math.sin(t * Math.PI * 6) * 0.05;
        },
        end: function () { S.player.pose = 'idle'; S.player.tilt = 0; },
      };
    }
    function arcStep(toX, toY, extra) {
      var fx = 0, fy = 0, peak = 0;
      return {
        dur: 0, start: function () {
          fx = S.player.x; fy = S.player.y;
          peak = Math.max(fy, toY) + (extra == null ? 0.7 : extra);
          this.dur = 0.45 + Math.abs(toY - fy) * 0.06 + Math.abs(toX - fx) * 0.03;
          if (Math.abs(toX - fx) > 0.01) S.player.facing = toX > fx ? 1 : -1;
          S.player.pose = 'jump';
        },
        update: function (t) {
          S.player.x = lerp(fx, toX, t);
          // Quadratic through (0, fy), (0.5, peak-ish), (1, toY).
          var a = fy, c = toY;
          var b = 2 * peak - (a + c) / 2;
          S.player.y = (1 - t) * (1 - t) * a + 2 * (1 - t) * t * b + t * t * c;
          S.player.squash = t < 0.15 ? -0.12 * (1 - t / 0.15) : t > 0.9 ? 0.1 * ((t - 0.9) / 0.1) : 0.06;
        },
        end: function () { S.player.pose = 'idle'; S.player.squash = 0; },
      };
    }
    function waitStep(dur, fn) {
      return { dur: dur, update: function (t) { if (fn) fn(t); } };
    }
    function callStep(fn) { return { dur: 0, update: function () {}, end: fn }; }
    function fadeState(id, toState, dur) {
      return {
        dur: dur || 0.6,
        start: function () { if (S.disp[id]) S.disp[id].fade = { from: S.state.states[id], to: toState, t: 0 }; },
        update: function (t) { if (S.disp[id] && S.disp[id].fade) S.disp[id].fade.t = t; },
        end: function () { S.state.states[id] = toState; if (S.disp[id]) S.disp[id].fade = null; },
      };
    }

    function emit(kind, x, y, n) {
      for (var i = 0; i < n; i++) {
        var a = Math.random() * Math.PI * 2;
        var sp = 0.5 + Math.random() * 2.2;
        S.particles.push({
          kind: kind, x: x + (Math.random() - 0.5) * 0.8, y: y + Math.random() * 0.8,
          vx: kind === 'sand' ? 1.5 + Math.random() * 3 : Math.cos(a) * sp,
          vy: kind === 'sand' ? Math.random() * 1.8 : Math.abs(Math.sin(a)) * sp + 0.6,
          life: 0.8 + Math.random() * 0.7, age: 0,
        });
      }
    }

    /** Builds and runs the animation for one move, ending with S.state = toState. */
    function play(move, fromState, toState, extra) {
      extra = extra || {};
      if (!S.layout) return Promise.resolve();
      S.state = JSON.parse(JSON.stringify(fromState));
      var steps = [];
      var target = move.target && elementPresent(move.target) ? elemDef(move.target) : null;
      var tp = target ? S.disp[target.id] || { x: elemPos(target.id, S.state.states[target.id]).x } : null;
      var tl = target ? elemPos(target.id, S.state.states[target.id]) : null;
      var tags = extra.itemTags || [];

      if (move.id !== '@epoch' && (viewFor(fromState) === 'grid' || viewFor(toState) === 'grid')) {
        return playGrid(move, fromState, toState, tags);
      }

      if (move.id === '@epoch') {
        steps.push(waitStep(0.5, function (t) { S.flashT = t; }));
        steps.push(callStep(function () {
          snapTo(toState);
          S.flashT = 1;
          if (hooks.onEpoch) hooks.onEpoch(toState.epoch);
        }));
        steps.push(waitStep(0.6, function (t) { S.flashT = 1 - t; }));
        return runSequence(steps).then(function () { S.flashT = 0; });
      }

      var fromZ = zoneL(fromState.zone);
      var y0 = fromZ ? fromZ.y : 0;

      if (!move.to) {
        // ---- interactions
        var changed = Object.keys(move.sets || {}).filter(function (k) { return fromState.states[k] !== move.sets[k]; });
        if (move.animation === 'push' && target) {
          var newX = elemPos(target.id, move.sets[target.id] || S.state.states[target.id]).x;
          var dir = newX < tp.x ? -1 : 1;
          var half = (tl.width || 1.2) / 2;
          var standX = tp.x - dir * (half + 0.45);
          steps.push(walkStep(standX, y0));
          steps.push(callStep(function () { S.player.facing = dir; S.player.pose = 'push'; }));
          var bx0 = tp.x;
          steps.push({
            dur: Math.max(0.5, Math.abs(newX - bx0) / 2.2),
            update: function (t) {
              var e = ease(t);
              var bx = lerp(bx0, newX, e);
              S.disp[target.id].x = bx;
              S.disp[target.id].rot = (bx - bx0) / Math.max(0.3, half);
              S.player.x = bx - dir * (half + 0.45);
              S.player.tilt = dir * 0.12;
            },
            end: function () { S.player.tilt = 0; S.player.pose = 'idle'; S.state.states[target.id] = move.sets[target.id]; },
          });
        } else {
          if (target) {
            var w = tl.width || 1.2;
            var side = S.player.x <= tp.x ? -1 : 1;
            steps.push(walkStep(tp.x + side * (w / 2 + 0.55), y0));
            steps.push(callStep(function () { S.player.facing = -side; }));
          }
          var sprite = null;
          for (var i = 0; i < tags.length; i++) if (S.itemSprites[tags[i]]) { sprite = S.itemSprites[tags[i]]; break; }
          steps.push(waitStep(0.35, function (t) { S.heldItem = sprite ? { img: sprite, t: t } : null; S.player.pose = 'use'; }));
          steps.push(waitStep(0.5, function (t) {
            if (!target) return;
            if (Math.random() < 0.5) {
              var kind = tags.indexOf('clear_sand') >= 0 || target.kind === 'stairs' || target.kind === 'sand' ? 'sand'
                : target.kind === 'lift' || tags.indexOf('wind_up_mechanism') >= 0 ? 'spark' : 'sparkle';
              emit(kind, tp.x - 0.3, y0 + (kind === 'sand' ? 0.3 : 1), kind === 'sand' ? 3 : 2);
            }
          }));
          changed.forEach(function (k) { steps.push(fadeState(k, move.sets[k], 0.55)); });
          steps.push(callStep(function () { S.heldItem = null; S.player.pose = 'idle'; }));
        }
        return runSequence(steps).then(function () { setStateKeepPlayer(toState); });
      }

      // ---- moves between zones
      var toZ = zoneL(move.to);
      var y1 = toZ ? toZ.y : 0;
      var anim = move.animation || 'walk';
      var kind = target ? target.kind : null;
      if (anim === 'jump' && target && (kind === 'boulder' || kind === 'crate')) {
        var bw = tl.width || 1.2, bh = tl.height || 1.2;
        var sideB = S.player.x <= tp.x ? -1 : 1;
        var destX = nearestIn(move.to, tp.x, 0.6);
        steps.push(walkStep(tp.x + sideB * (bw / 2 + 0.6), y0));
        steps.push(arcStep(tp.x, y0 + bh, 0.5));
        steps.push(waitStep(0.08));
        steps.push(arcStep(destX, y1, 0.6));
      } else if (anim === 'climb' && target) {
        var cx = clamp(S.player.x, tp.x - (tl.width || 1) / 2 + 0.2, tp.x + (tl.width || 1) / 2 - 0.2);
        steps.push(walkStep(cx, y0));
        steps.push(lineStep(cx, y1, 1.5, 'climb'));
        steps.push(walkStep(nearestIn(move.to, cx + 0.01, 0.6), y1));
      } else if (anim === 'climb') {
        steps.push(lineStep(S.player.x, y1, 1.5, 'climb'));
      } else if (anim === 'ride' && target) {
        var d = S.disp[target.id];
        var up = y1 > y0;
        var liftH = Math.max(0.5, Math.abs(y1 - y0));
        steps.push(walkStep(tp.x, y0));
        // The platform comes to the rider first if it is parked at the other end.
        var want = up ? 0 : 1;
        if (d && Math.abs(d.lift - want) > 0.01) {
          var l0 = d.lift;
          steps.push({ dur: 0.7, update: function (t) { d.lift = lerp(l0, want, ease(t)); } });
        }
        steps.push({
          dur: 0.5 + liftH * 0.35,
          update: function (t) {
            var e = ease(t);
            if (d) d.lift = up ? e : 1 - e;
            S.player.y = lerp(y0, y1, e);
          },
        });
        steps.push(walkStep(nearestIn(move.to, tp.x + (up ? 1.2 : 0), 0.6), y1));
      } else if (anim === 'walk' && target && kind === 'stairs') {
        var half2 = (tl.width || 1.6) / 2;
        var bottom = { x: tp.x - half2, y: Math.min(y0, y1) };
        var top = { x: tp.x + half2, y: Math.max(y0, y1) };
        var a = y1 >= y0 ? bottom : top, b = y1 >= y0 ? top : bottom;
        steps.push(walkStep(a.x, y0));
        steps.push(lineStep(b.x, b.y, 2.2, 'walk'));
        steps.push(walkStep(nearestIn(move.to, b.x, 0.6), y1));
      } else if (anim === 'drop' || (anim === 'jump' && y1 < y0)) {
        var fz = zoneL(fromState.zone);
        var edgeX = fz ? (Math.abs(S.player.x - fz.x0) < Math.abs(S.player.x - fz.x1) ? fz.x0 - 0.7 : fz.x1 + 0.7) : S.player.x + 1;
        steps.push(arcStep(nearestIn(move.to, edgeX, 0.6), y1, 0.35));
      } else if (anim === 'jump') {
        steps.push(arcStep(nearestIn(move.to, S.player.x, 0.7), y1, 0.8));
      } else {
        steps.push(lineStep(nearestIn(move.to, S.player.x, 0.7), y1, 3, 'walk'));
      }
      return runSequence(steps).then(function () { setStateKeepPlayer(toState); });
    }

    function setStateKeepPlayer(toState) {
      var keepX = S.player.x, keepY = S.player.y, facing = S.player.facing;
      var keepDisp = S.disp;
      S.state = JSON.parse(JSON.stringify(toState));
      Object.keys(S.state.states).forEach(function (id) {
        var p = elemPos(id, S.state.states[id]);
        var d = keepDisp[id] || { rot: 0, lift: 0 };
        d.x = p.x;
        d.fade = null;
        keepDisp[id] = d;
      });
      S.disp = keepDisp;
      var z = zoneL(toState.zone);
      S.player.x = z ? clamp(keepX, z.x0, z.x1) : keepX;
      S.player.y = z ? z.y : keepY;
      S.player.facing = facing;
    }

    // ------------------------------------------------------------------ drawing
    function drawBackdrop(g) {
      var sky = g.createLinearGradient(0, 0, 0, S.groundY);
      sky.addColorStop(0, S.look.sky[0]);
      sky.addColorStop(1, S.look.sky[1]);
      g.fillStyle = sky;
      g.fillRect(0, 0, S.W, S.H);
      // Cardboard sun on a string.
      var sunX = S.W * 0.84, sunY = S.H * 0.16 + Math.sin(S.time * 0.6) * 3 * S.dpr;
      g.strokeStyle = 'rgba(80,60,40,0.35)'; g.lineWidth = 1 * S.dpr;
      g.beginPath(); g.moveTo(sunX, 0); g.lineTo(sunX, sunY - 22 * S.dpr); g.stroke();
      g.fillStyle = '#ffd166';
      g.beginPath(); g.arc(sunX, sunY, 22 * S.dpr, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#e0a93a'; g.lineWidth = 2 * S.dpr; g.stroke();
      // Printed hills.
      for (var k = 0; k < 2; k++) {
        g.fillStyle = shade(S.look.hill, k === 0 ? 0.25 : 0);
        g.beginPath();
        g.moveTo(0, S.groundY);
        for (var x = 0; x <= S.W; x += 24 * S.dpr) {
          var h = (k === 0 ? 0.34 : 0.22) * S.H + Math.sin(x / (S.W * (k ? 0.11 : 0.17)) + k * 2) * 18 * S.dpr;
          g.lineTo(x, S.groundY - h * 0.6);
        }
        g.lineTo(S.W, S.groundY);
        g.closePath();
        g.fill();
      }
    }

    function drawBlock(g, x0, x1, h, base, cover, jag, id) {
      var X0 = sx(x0), X1 = sx(x1), Y0 = sy(0), Y1 = sy(h);
      var rnd = hash(String(id || 'b'));
      g.fillStyle = base;
      g.beginPath();
      g.moveTo(X0, Y0);
      g.lineTo(X0, Y1);
      g.lineTo(X1, Y1);
      g.lineTo(X1, Y0);
      g.closePath();
      g.fill();
      // Strata + cardboard edge shading.
      g.save();
      g.beginPath(); g.rect(X0, Y1, X1 - X0, Y0 - Y1); g.clip();
      g.strokeStyle = shade(base, -0.18); g.lineWidth = 1.5 * S.dpr;
      for (var i = 1; i < Math.max(2, h / 0.6); i++) {
        var yy = sy(i * 0.6);
        g.beginPath();
        for (var x = X0; x <= X1; x += 10 * S.dpr) g.lineTo(x, yy + Math.sin((x + rnd) * 0.02 + i) * 3 * S.dpr);
        g.stroke();
      }
      g.fillStyle = 'rgba(0,0,0,0.12)';
      g.fillRect(X1 - 8 * S.dpr, Y1, 8 * S.dpr, Y0 - Y1);
      g.restore();
      g.strokeStyle = shade(base, -0.35); g.lineWidth = 2 * S.dpr;
      g.strokeRect(X0, Y1, X1 - X0, Y0 - Y1);
      // Covering laid on top and creased over the front edge.
      if (cover) {
        g.fillStyle = cover;
        g.beginPath();
        g.moveTo(X0 - 2 * S.dpr, Y1 - 4 * S.dpr);
        g.lineTo(X1 + 2 * S.dpr, Y1 - 4 * S.dpr);
        var n = Math.max(3, Math.round((X1 - X0) / (26 * S.dpr)));
        for (var k = n; k >= 0; k--) {
          var px = X0 + ((X1 - X0) * k) / n;
          var drip = (((rnd >> (k % 16)) & 3) + 1) * 3 * S.dpr;
          g.lineTo(px, Y1 + drip + (jag ? 2 : 0) * S.dpr);
        }
        g.closePath();
        g.fill();
        g.strokeStyle = shade(cover, -0.2); g.lineWidth = 1 * S.dpr;
        g.stroke();
      }
    }

    /** Cardboard castle wall: brick courses and crenellations, no covering. */
    function drawCastleWall(g, f) {
      var X0 = sx(f.x0), X1 = sx(f.x1), Y0 = sy(0), Y1 = sy(f.height);
      var stone = '#a8a29e';
      g.fillStyle = stone;
      g.fillRect(X0, Y1, X1 - X0, Y0 - Y1);
      var brickH = 0.4 * S.scale, brickW = 0.8 * S.scale;
      g.strokeStyle = shade(stone, -0.25); g.lineWidth = 1 * S.dpr;
      for (var row = 0, y = Y0; y > Y1; row++, y -= brickH) {
        g.beginPath(); g.moveTo(X0, y); g.lineTo(X1, y); g.stroke();
        for (var x = X0 + (row % 2 ? brickW / 2 : 0); x < X1; x += brickW) {
          g.beginPath(); g.moveTo(x, y); g.lineTo(x, Math.max(Y1, y - brickH)); g.stroke();
        }
      }
      var merlon = 0.5 * S.scale;
      g.fillStyle = shade(stone, 0.08);
      for (var mx = X0; mx < X1 - 1; mx += merlon * 2) g.fillRect(mx, Y1 - merlon * 0.8, Math.min(merlon, X1 - mx), merlon * 0.8);
      g.strokeStyle = shade(stone, -0.4); g.lineWidth = 2 * S.dpr;
      g.strokeRect(X0, Y1, X1 - X0, Y0 - Y1);
    }

    function drawTerrain(g) {
      // Features back → front, then zones with no feature holding them up.
      var feats = S.layout.features.filter(function (f) { return featurePresent(f.id); })
        .sort(function (a, b) { return b.z - a.z; });
      var held = {};
      var backZ = feats.length ? feats[0].z : 0;
      feats.forEach(function (f) {
        if (f.zone) held[f.zone] = true;
        var front = f.z < backZ;
        if (front) {
          // Contact shadow on whatever stands behind, so nearer pieces read as in front.
          g.fillStyle = 'rgba(20,20,30,0.18)';
          g.fillRect(sx(f.x0) + 10 * S.dpr, sy(f.height) + 6 * S.dpr, (f.x1 - f.x0) * S.scale, f.height * S.scale - 6 * S.dpr);
        }
        if (f.type === 'castleWall' || f.type === 'castle') { drawCastleWall(g, f); return; }
        var base = f.type === 'tallCliff' && !front ? S.look.rock : shade(S.look.rock, front ? 0.3 : 0.12);
        drawBlock(g, f.x0, f.x1, f.height, base, S.look.cover, f.type === 'tallCliff', f.id);
      });
      (S.puzzle.zones || []).forEach(function (z) {
        if (!z || held[z.id] || !zonePresent(z.id)) return;
        var l = zoneL(z.id);
        if (l && l.y > 0) drawBlock(g, l.x0, l.x1, l.y, shade(S.look.rock, 0.2), S.look.cover, false, z.id);
      });
      // Floor.
      g.fillStyle = S.look.floor;
      g.fillRect(0, S.groundY, S.W, S.H - S.groundY);
      g.fillStyle = shade(S.look.floor, -0.15);
      g.fillRect(0, S.groundY, S.W, 4 * S.dpr);
      // Dropped features: faint outline so designers see what the variant removed.
      S.layout.features.forEach(function (f) {
        if (featurePresent(f.id)) return;
        g.save();
        g.setLineDash([6 * S.dpr, 5 * S.dpr]);
        g.strokeStyle = 'rgba(60,60,60,0.35)'; g.lineWidth = 1.5 * S.dpr;
        g.strokeRect(sx(f.x0), sy(f.height), (f.x1 - f.x0) * S.scale, f.height * S.scale);
        g.restore();
      });
    }

    function zoneTopRect(id) {
      var l = zoneL(id);
      if (!l) return null;
      return { x: sx(l.x0), y: sy(l.y) - 16 * S.dpr, w: (l.x1 - l.x0) * S.scale, h: 22 * S.dpr };
    }

    function drawZoneMarks(g) {
      var goal = (S.puzzle.goal && S.puzzle.goal.zone) || null;
      (S.puzzle.zones || []).forEach(function (z) {
        if (!z || !zonePresent(z.id)) return;
        var l = zoneL(z.id);
        if (!l) return;
        var hot = isHot('zone', z.id);
        var hover = S.hover && S.hover.kind === 'zone' && S.hover.id === z.id;
        if (z.id === goal) {
          g.save();
          g.strokeStyle = 'rgba(255,210,80,' + (0.55 + 0.3 * Math.sin(S.time * 3)) + ')';
          g.lineWidth = 4 * S.dpr;
          g.setLineDash([10 * S.dpr, 6 * S.dpr]);
          g.beginPath(); g.moveTo(sx(l.x0) + 4 * S.dpr, sy(l.y) - 3 * S.dpr); g.lineTo(sx(l.x1) - 4 * S.dpr, sy(l.y) - 3 * S.dpr); g.stroke();
          g.restore();
          // Pennant.
          var fx = sx(l.x1) - 26 * S.dpr, fy = sy(l.y);
          g.strokeStyle = '#5b4636'; g.lineWidth = 2.5 * S.dpr;
          g.beginPath(); g.moveTo(fx, fy); g.lineTo(fx, fy - 46 * S.dpr); g.stroke();
          g.fillStyle = '#ef4444';
          g.beginPath(); g.moveTo(fx, fy - 46 * S.dpr); g.lineTo(fx + 24 * S.dpr + Math.sin(S.time * 4) * 3 * S.dpr, fy - 38 * S.dpr); g.lineTo(fx, fy - 30 * S.dpr); g.fill();
        }
        if (hot) {
          var r = zoneTopRect(z.id);
          g.save();
          g.fillStyle = hover ? 'rgba(52,211,153,0.45)' : 'rgba(52,211,153,' + (0.14 + 0.1 * Math.sin(S.time * 4)) + ')';
          roundRect(g, r.x, r.y, r.w, r.h, 6 * S.dpr);
          g.fill();
          g.restore();
        }
        if (S.arrange.on) return;
        // Label.
        var label = (z.name || z.id) + (z.id === goal ? '  ★ goal' : '');
        if (l.y <= 0) {
          S.labels.push({ text: '▣ ' + label, cx: sx(l.x0) + 60 * S.dpr, baseY: 0, color: z.id === goal ? '#fde68a' : '#93c5fd', zone: true });
          return;
        }
        g.font = (11 * S.dpr) + 'px ui-sans-serif, system-ui, sans-serif';
        var tw = g.measureText(label).width;
        var lx = sx(l.x0) + 6 * S.dpr, ly = sy(l.y) + (l.y > 0 ? 8 : 10) * S.dpr;
        g.fillStyle = 'rgba(15,23,42,0.72)';
        roundRect(g, lx, ly, tw + 12 * S.dpr, 17 * S.dpr, 8 * S.dpr); g.fill();
        g.fillStyle = z.id === goal ? '#fde68a' : '#e2e8f0';
        g.fillText(label, lx + 6 * S.dpr, ly + 12.5 * S.dpr);
      });
    }

    function drawRewardSlots(g) {
      (S.puzzle.rewardSlots || []).forEach(function (r) {
        if (!r || !zonePresent(r.zone)) return;
        var l = zoneL(r.zone);
        if (!l) return;
        var x = sx(l.x1) - 70 * S.dpr, y = sy(l.y);
        var w = 0.9 * S.scale, h = 0.65 * S.scale;
        g.fillStyle = '#8b5a2b';
        roundRect(g, x - w / 2, y - h, w, h, 4 * S.dpr); g.fill();
        g.fillStyle = '#a86b34';
        roundRect(g, x - w / 2, y - h, w, h * 0.38, 4 * S.dpr); g.fill();
        g.fillStyle = '#facc15';
        g.fillRect(x - w * 0.08, y - h * 0.7, w * 0.16, h * 0.3);
        g.strokeStyle = '#5b3a1a'; g.lineWidth = 1.5 * S.dpr;
        g.strokeRect(x - w / 2, y - h, w, h);
        if (Math.sin(S.time * 2.3) > 0.6) { g.fillStyle = 'rgba(255,255,255,0.9)'; g.beginPath(); g.arc(x + w * 0.3, y - h * 0.9, 2.5 * S.dpr, 0, Math.PI * 2); g.fill(); }
      });
    }

    function elementBox(id) {
      var def = elemDef(id);
      if (!def || !S.disp[id]) return null;
      var st = S.state.states[id];
      var p = elemPos(id, st);
      var z = zoneL(def.zone);
      var baseY = z ? z.y : 0;
      var x = S.disp[id].x;
      var w = p.width || 1.2, h = p.height || 1.2;
      return { x: sx(x - w / 2), y: sy(baseY + h), w: w * S.scale, h: h * S.scale, cx: x, baseY: baseY, wu: w, hu: h };
    }

    function drawElement(g, def) {
      var id = def.id;
      var d = S.disp[id];
      if (!d) return;
      var box = elementBox(id);
      var fade = d.fade;
      var states = fade ? [[fade.from, 1 - fade.t], [fade.to, fade.t]] : [[S.state.states[id], 1]];
      states.forEach(function (pair) {
        if (pair[1] <= 0.001) return;
        g.save();
        g.globalAlpha = pair[1];
        drawKind(g, def, pair[0], box, d);
        g.restore();
      });
      var hot = isHot('element', id);
      var hover = S.hover && S.hover.kind === 'element' && S.hover.id === id;
      if (hot || hover) {
        g.save();
        g.strokeStyle = hover ? 'rgba(52,211,153,0.95)' : 'rgba(52,211,153,' + (0.35 + 0.25 * Math.sin(S.time * 4)) + ')';
        g.lineWidth = (hover ? 3 : 2) * S.dpr;
        g.setLineDash([7 * S.dpr, 5 * S.dpr]);
        roundRect(g, box.x - 5 * S.dpr, box.y - 5 * S.dpr, box.w + 10 * S.dpr, box.h + 10 * S.dpr, 8 * S.dpr);
        g.stroke();
        g.restore();
      }
      S.labels.push({ text: (def.name || id) + ' · ' + S.state.states[id], cx: box.x + box.w / 2, baseY: box.baseY, color: hot ? '#a7f3d0' : '#e2e8f0' });
    }

    /** Labels of things standing on the ground go into non-overlapping rows on the floor strip. */
    function drawLabels(g) {
      g.font = (10 * S.dpr) + 'px ui-sans-serif, system-ui, sans-serif';
      var rows = [[], [], []];
      var pad = 6 * S.dpr, rowH = 15 * S.dpr;
      S.labels.slice().sort(function (a, b) { return a.cx - b.cx; }).forEach(function (l) {
        var tw = g.measureText(l.text).width + 2 * pad;
        var x0 = clamp(l.cx - tw / 2, 2, S.W - tw - 2);
        var y;
        if (l.baseY > 0) {
          y = sy(l.baseY) + 6 * S.dpr;
        } else {
          var r = 0;
          for (; r < rows.length; r++) {
            var clash = rows[r].some(function (iv) { return x0 < iv[1] + 4 * S.dpr && x0 + tw > iv[0] - 4 * S.dpr; });
            if (!clash) break;
          }
          if (r === rows.length) r = rows.length - 1;
          rows[r].push([x0, x0 + tw]);
          y = S.groundY + 8 * S.dpr + r * (rowH + 2 * S.dpr);
        }
        g.fillStyle = l.zone ? 'rgba(15,23,42,0.85)' : 'rgba(15,23,42,0.72)';
        roundRect(g, x0, y, tw, rowH, 7 * S.dpr); g.fill();
        g.fillStyle = l.color;
        g.fillText(l.text, x0 + pad, y + 11 * S.dpr);
      });
    }

    function spriteFor(def, state) {
      var rel = def.sprites && def.sprites[state];
      if (!rel) return null;
      var cache = S.spriteCache || (S.spriteCache = {});
      if (!cache[rel]) {
        var img = new Image();
        img.src = '/api/sprite?path=' + encodeURIComponent(/\.(png|jpe?g)$/i.test(rel) ? rel : rel + '.png');
        cache[rel] = img;
      }
      return cache[rel].complete && cache[rel].naturalWidth ? cache[rel] : null;
    }

    function drawKind(g, def, state, b, d) {
      var idx = (def.states || []).indexOf(state);
      var img = spriteFor(def, state);
      if (img) { g.drawImage(img, b.x, b.y, b.w, b.h); return; }
      var k = def.kind;
      // Production prefab ids drawn with the closest preview shape.
      if (k === 'doorway') k = 'gate';
      else if (k === 'wall_switch') k = 'lever';
      else if (k === 'ramp') k = 'stairs';
      else if (k === 'blocked_path') k = 'sand';
      var dpr = S.dpr;
      if (k === 'boulder') {
        var r = Math.min(b.w, b.h) / 2;
        var cx = b.x + b.w / 2, cy = b.y + b.h - r;
        g.save();
        g.translate(cx, cy);
        g.rotate(d.rot || 0);
        g.fillStyle = '#8d8a83';
        g.beginPath();
        for (var i = 0; i < 9; i++) {
          var a = (i / 9) * Math.PI * 2;
          var rr = r * (0.9 + ((hash(def.id + i) % 100) / 100) * 0.14);
          g.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
        }
        g.closePath(); g.fill();
        g.strokeStyle = '#5f5c56'; g.lineWidth = 2 * dpr; g.stroke();
        g.strokeStyle = 'rgba(60,60,60,0.5)'; g.lineWidth = 1.5 * dpr;
        g.beginPath(); g.moveTo(-r * 0.3, -r * 0.2); g.lineTo(r * 0.1, r * 0.1); g.lineTo(r * 0.05, r * 0.45); g.stroke();
        g.fillStyle = 'rgba(255,255,255,0.25)';
        g.beginPath(); g.arc(-r * 0.35, -r * 0.4, r * 0.22, 0, Math.PI * 2); g.fill();
        g.restore();
      } else if (k === 'crate') {
        g.fillStyle = '#b07a43'; g.fillRect(b.x, b.y, b.w, b.h);
        g.strokeStyle = '#6b4423'; g.lineWidth = 3 * dpr; g.strokeRect(b.x, b.y, b.w, b.h);
        g.beginPath(); g.moveTo(b.x, b.y); g.lineTo(b.x + b.w, b.y + b.h); g.moveTo(b.x + b.w, b.y); g.lineTo(b.x, b.y + b.h); g.stroke();
      } else if (k === 'stairs') {
        var n = Math.max(3, Math.round(b.hu / 0.3));
        var buried = idx === 0 && (def.states || []).length > 1;
        g.fillStyle = shade(S.look.rock, -0.05);
        g.beginPath(); g.moveTo(b.x, b.y + b.h);
        for (var s = 0; s < n; s++) {
          var sxp = b.x + (b.w * s) / n, syp = b.y + b.h - (b.h * (s + 1)) / n;
          g.lineTo(sxp, syp); g.lineTo(sxp + b.w / n, syp);
        }
        g.lineTo(b.x + b.w, b.y + b.h); g.closePath(); g.fill();
        g.strokeStyle = shade(S.look.rock, -0.4); g.lineWidth = 1.5 * dpr; g.stroke();
        g.fillStyle = 'rgba(255,255,255,0.18)';
        for (var s2 = 0; s2 < n; s2++) g.fillRect(b.x + (b.w * s2) / n, b.y + b.h - (b.h * (s2 + 1)) / n, b.w / n, 3 * dpr);
        if (buried) {
          g.fillStyle = '#e6c98a';
          g.beginPath();
          g.moveTo(b.x - b.w * 0.5, b.y + b.h);
          g.quadraticCurveTo(b.x + b.w * 0.2, b.y - b.h * 0.15, b.x + b.w * 1.35, b.y + b.h);
          g.closePath(); g.fill();
          g.strokeStyle = '#c9a865'; g.lineWidth = 1.5 * dpr; g.stroke();
          g.strokeStyle = 'rgba(150,110,50,0.45)';
          for (var rr2 = 0; rr2 < 3; rr2++) {
            g.beginPath();
            g.moveTo(b.x - b.w * 0.1 + rr2 * b.w * 0.3, b.y + b.h * (0.55 + rr2 * 0.12));
            g.quadraticCurveTo(b.x + b.w * 0.3 + rr2 * b.w * 0.3, b.y + b.h * (0.45 + rr2 * 0.12), b.x + b.w * 0.6 + rr2 * b.w * 0.3, b.y + b.h * (0.6 + rr2 * 0.12));
            g.stroke();
          }
        }
      } else if (k === 'lift') {
        var running = idx > 0;
        var railL = b.x + b.w * 0.12, railR = b.x + b.w * 0.88;
        g.strokeStyle = running ? '#b45309' : '#7c5a3a'; g.lineWidth = 4 * dpr;
        g.beginPath(); g.moveTo(railL, b.y + b.h); g.lineTo(railL, b.y - 6 * dpr); g.moveTo(railR, b.y + b.h); g.lineTo(railR, b.y - 6 * dpr); g.stroke();
        g.lineWidth = 1.5 * dpr;
        for (var yy = b.y + b.h; yy > b.y; yy -= 16 * dpr) { g.beginPath(); g.moveTo(railL, yy); g.lineTo(railR, yy - 8 * dpr); g.stroke(); }
        // Gear housing at the top.
        var gx = b.x + b.w / 2, gy = b.y - 8 * dpr, gr = Math.max(8 * dpr, b.w * 0.28);
        g.save(); g.translate(gx, gy); g.rotate(running ? S.time * 2 : 0.2);
        g.fillStyle = running ? '#f59e0b' : '#8b7355';
        g.beginPath();
        for (var t2 = 0; t2 < 16; t2++) { var a2 = (t2 / 16) * Math.PI * 2; var rad = t2 % 2 ? gr : gr * 0.78; g.lineTo(Math.cos(a2) * rad, Math.sin(a2) * rad); }
        g.closePath(); g.fill();
        g.fillStyle = '#3f2d1d'; g.beginPath(); g.arc(0, 0, gr * 0.3, 0, Math.PI * 2); g.fill();
        g.restore();
        // Platform.
        var py = lerp(b.y + b.h, b.y, clamp(d.lift || 0, 0, 1));
        g.fillStyle = running ? '#a16207' : '#6b5a45';
        g.fillRect(b.x - 4 * dpr, py - 7 * dpr, b.w + 8 * dpr, 7 * dpr);
        g.strokeStyle = '#3f2d1d'; g.lineWidth = 1.5 * dpr; g.strokeRect(b.x - 4 * dpr, py - 7 * dpr, b.w + 8 * dpr, 7 * dpr);
        if (!running) {
          g.fillStyle = 'rgba(180,83,9,0.55)';
          for (var rs = 0; rs < 4; rs++) g.fillRect(railL - 3 * dpr, b.y + b.h * (0.2 + rs * 0.2), 6 * dpr, 5 * dpr);
        }
      } else if (k === 'vines') {
        var strands = Math.max(3, Math.round(b.wu / 0.3));
        for (var v = 0; v < strands; v++) {
          var vx = b.x + (b.w * (v + 0.5)) / strands;
          g.strokeStyle = v % 2 ? '#3f7d2c' : '#4f9a36'; g.lineWidth = 3 * dpr;
          g.beginPath(); g.moveTo(vx, b.y - 4 * dpr);
          for (var yv = b.y; yv <= b.y + b.h; yv += 8 * dpr) {
            g.lineTo(vx + Math.sin(yv * 0.05 + v + S.time * 1.2) * 4 * dpr, yv);
          }
          g.stroke();
          g.fillStyle = '#6cc24a';
          for (var lf = b.y + 10 * dpr; lf < b.y + b.h; lf += 22 * dpr) {
            g.beginPath(); g.ellipse(vx + 5 * dpr, lf + v * 3 * dpr, 5 * dpr, 3 * dpr, 0.6, 0, Math.PI * 2); g.fill();
          }
        }
      } else if (k === 'ladder') {
        var dropped = idx > 0;
        if (!dropped) {
          g.fillStyle = '#a16207';
          g.beginPath(); g.ellipse(b.x + b.w / 2, b.y - 6 * dpr, b.w * 0.4, 9 * dpr, 0, 0, Math.PI * 2); g.fill();
        } else {
          g.strokeStyle = '#a16207'; g.lineWidth = 3 * dpr;
          g.beginPath(); g.moveTo(b.x + b.w * 0.2, b.y); g.lineTo(b.x + b.w * 0.2, b.y + b.h); g.moveTo(b.x + b.w * 0.8, b.y); g.lineTo(b.x + b.w * 0.8, b.y + b.h); g.stroke();
          g.lineWidth = 2 * dpr;
          for (var ly2 = b.y + 8 * dpr; ly2 < b.y + b.h; ly2 += 12 * dpr) { g.beginPath(); g.moveTo(b.x + b.w * 0.2, ly2); g.lineTo(b.x + b.w * 0.8, ly2); g.stroke(); }
        }
      } else if (k === 'lever') {
        g.fillStyle = '#57534e'; g.fillRect(b.x + b.w * 0.3, b.y + b.h * 0.7, b.w * 0.4, b.h * 0.3);
        var ang = idx > 0 ? 0.6 : -0.6;
        g.save(); g.translate(b.x + b.w / 2, b.y + b.h * 0.75); g.rotate(ang);
        g.strokeStyle = '#a8a29e'; g.lineWidth = 4 * dpr; g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -b.h * 0.6); g.stroke();
        g.fillStyle = '#ef4444'; g.beginPath(); g.arc(0, -b.h * 0.6, 5 * dpr, 0, Math.PI * 2); g.fill();
        g.restore();
      } else if (k === 'chest') {
        var open = idx > 0;
        g.fillStyle = '#8b5a2b'; roundRect(g, b.x, b.y + b.h * 0.35, b.w, b.h * 0.65, 4 * dpr); g.fill();
        g.fillStyle = '#a86b34';
        if (open) { g.save(); g.translate(b.x, b.y + b.h * 0.35); g.rotate(-0.9); g.fillRect(0, -b.h * 0.3, b.w, b.h * 0.3); g.restore(); g.fillStyle = '#facc15'; g.fillRect(b.x + b.w * 0.15, b.y + b.h * 0.3, b.w * 0.7, 5 * dpr); }
        else { roundRect(g, b.x, b.y + b.h * 0.1, b.w, b.h * 0.3, 4 * dpr); g.fill(); }
      } else if (k === 'gate') {
        // Stone archway; the portcullis is down in the first state and raised in later ones (one state = always open).
        var openG = idx > 0 || (def.states || []).length === 1;
        g.fillStyle = '#1f1a17';
        g.beginPath();
        g.moveTo(b.x, b.y + b.h); g.lineTo(b.x, b.y + b.w / 2);
        g.arc(b.x + b.w / 2, b.y + b.w / 2, b.w / 2, Math.PI, 0);
        g.lineTo(b.x + b.w, b.y + b.h); g.closePath(); g.fill();
        g.strokeStyle = '#78716c'; g.lineWidth = 5 * dpr; g.stroke();
        var lift = openG ? 0.78 : 0;
        g.save();
        g.beginPath(); g.rect(b.x, b.y, b.w, b.h); g.clip();
        g.strokeStyle = '#52525b'; g.lineWidth = 3.5 * dpr;
        for (var gb = 0; gb < 5; gb++) {
          var gx2 = b.x + (b.w * (gb + 0.5)) / 5;
          g.beginPath(); g.moveTo(gx2, b.y); g.lineTo(gx2, b.y + b.h * (1 - lift)); g.stroke();
        }
        g.restore();
        if (openG) { g.fillStyle = 'rgba(250,204,21,0.18)'; g.fillRect(b.x + 4 * dpr, b.y + b.h * 0.3, b.w - 8 * dpr, b.h * 0.7); }
      } else if (k === 'sand') {
        if (idx === 0) {
          g.fillStyle = '#e6c98a';
          g.beginPath(); g.moveTo(b.x, b.y + b.h); g.quadraticCurveTo(b.x + b.w / 2, b.y - b.h * 0.2, b.x + b.w, b.y + b.h); g.fill();
        }
      } else if (k === 'plant') {
        var grow = (def.states || []).length > 1 ? idx / ((def.states || []).length - 1) : 1;
        g.fillStyle = '#6b4f2a'; g.beginPath(); g.ellipse(b.x + b.w / 2, b.y + b.h, b.w / 2, 6 * dpr, 0, Math.PI, 0); g.fill();
        if (grow > 0) {
          var top = b.y + b.h - b.h * grow;
          g.strokeStyle = '#3f7d2c'; g.lineWidth = (3 + 3 * grow) * dpr;
          g.beginPath(); g.moveTo(b.x + b.w / 2, b.y + b.h);
          for (var py2 = b.y + b.h; py2 >= top; py2 -= 8 * dpr) g.lineTo(b.x + b.w / 2 + Math.sin(py2 * 0.04) * 6 * dpr * grow, py2);
          g.stroke();
          g.fillStyle = '#6cc24a';
          for (var lf2 = b.y + b.h - 10 * dpr; lf2 > top; lf2 -= 18 * dpr) { g.beginPath(); g.ellipse(b.x + b.w / 2 + 8 * dpr, lf2, 7 * dpr, 3.5 * dpr, 0.5, 0, Math.PI * 2); g.fill(); }
        }
      } else {
        // Generic cardboard card showing its state.
        g.fillStyle = '#d9c3a0'; roundRect(g, b.x, b.y, b.w, b.h, 6 * dpr); g.fill();
        g.strokeStyle = '#8b6b45'; g.lineWidth = 2 * dpr; g.stroke();
        g.fillStyle = '#5b4636'; g.font = 'bold ' + (11 * dpr) + 'px ui-sans-serif, system-ui';
        var t = String(state);
        g.fillText(t, b.x + b.w / 2 - g.measureText(t).width / 2, b.y + b.h / 2 + 4 * dpr);
      }
    }

    function drawPlayer(g) {
      var p = S.player;
      var H = S.playerH * S.scale;
      var X = sx(p.x), Y = sy(p.y);
      // Shadow on whatever is underneath.
      g.fillStyle = 'rgba(0,0,0,0.18)';
      g.beginPath(); g.ellipse(X, Y, H * 0.18, H * 0.035, 0, 0, Math.PI * 2); g.fill();
      var bob = p.pose === 'idle' ? Math.sin(S.time * 2.2) * 0.012 : 0;
      var sq = p.squash || 0;
      g.save();
      g.translate(X, Y);
      g.rotate(p.tilt || 0);
      g.scale((p.facing < 0 ? -1 : 1) * (1 + sq * 0.6), 1 - sq + bob);
      if (S.playerImg) {
        var img = S.playerImg;
        var w = H * (img.width / img.height);
        g.drawImage(img, -w / 2, -H, w, H);
      } else {
        // Paper-doll fallback.
        g.fillStyle = '#3b82f6'; roundRect(g, -H * 0.16, -H * 0.62, H * 0.32, H * 0.38, 6 * S.dpr); g.fill();
        g.fillStyle = '#fcd9b6'; g.beginPath(); g.arc(0, -H * 0.78, H * 0.16, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#1e3a8a'; g.lineWidth = H * 0.07;
        g.beginPath(); g.moveTo(-H * 0.08, -H * 0.25); g.lineTo(-H * 0.1, 0); g.moveTo(H * 0.08, -H * 0.25); g.lineTo(H * 0.1, 0); g.stroke();
        g.fillStyle = '#111'; g.beginPath(); g.arc(H * 0.06, -H * 0.8, H * 0.025, 0, Math.PI * 2); g.fill();
      }
      g.restore();
      if (S.heldItem && S.heldItem.img && S.heldItem.img.complete && S.heldItem.img.naturalWidth) {
        var im = S.heldItem.img;
        var ih = 0.95 * S.scale;
        var iw = ih * (im.naturalWidth / im.naturalHeight);
        var pop = Math.min(1, S.heldItem.t * 1.6);
        g.save();
        g.globalAlpha = pop;
        g.translate(X + p.facing * H * 0.28, Y - H * 0.55 - pop * 0.2 * S.scale);
        g.rotate(Math.sin(S.time * 12) * 0.08);
        g.drawImage(im, -iw / 2, -ih / 2, iw, ih);
        g.restore();
      }
    }

    function drawParticles(g, dt) {
      S.particles = S.particles.filter(function (pt) {
        pt.age += dt;
        pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy -= (pt.kind === 'sand' ? 1.5 : 3) * dt;
        var a = 1 - pt.age / pt.life;
        if (a <= 0) return false;
        g.globalAlpha = a;
        g.fillStyle = pt.kind === 'sand' ? '#e7c98b' : pt.kind === 'spark' ? '#fbbf24' : '#ffffff';
        g.beginPath(); g.arc(sx(pt.x), sy(pt.y), (pt.kind === 'sand' ? 3 : 2.5) * S.dpr, 0, Math.PI * 2); g.fill();
        g.globalAlpha = 1;
        return true;
      });
    }

    function isHot(kind, id) {
      for (var i = 0; i < S.hotspots.length; i++) if (S.hotspots[i].kind === kind && S.hotspots[i].id === id) return S.hotspots[i];
      return null;
    }

    function drawTooltip(g) {
      if (!S.hover || !S.mouse) return;
      var h = isHot(S.hover.kind, S.hover.id);
      if (!h || !h.label) return;
      g.font = (12 * S.dpr) + 'px ui-sans-serif, system-ui, sans-serif';
      var tw = g.measureText(h.label).width;
      var x = clamp(S.mouse.x + 14 * S.dpr, 4, S.W - tw - 20 * S.dpr), y = S.mouse.y - 28 * S.dpr;
      g.fillStyle = 'rgba(6,78,59,0.95)';
      roundRect(g, x, y, tw + 16 * S.dpr, 22 * S.dpr, 6 * S.dpr); g.fill();
      g.fillStyle = '#ecfdf5';
      g.fillText(h.label, x + 8 * S.dpr, y + 15 * S.dpr);
    }


    // ------------------------------------------------------------------ top-down push-block grid
    function gridI() { return S.puzzle && window.PuzzleEngine ? window.PuzzleEngine.gridInfo(S.puzzle) : null; }
    function viewFor(state) { return state && state.cell && gridI() ? 'grid' : 'side'; }
    function parseC(k) { return window.PuzzleEngine.parseCell(k); }
    function gridDef() { return S.puzzle.grid || {}; }
    function blockPresent(id) { return !S.variant || !S.variant.blocks || !!S.variant.blocks[id]; }
    function platePresent(id) { return !S.variant || !S.variant.plates || !!S.variant.plates[id]; }

    /** Player + block positions in cell units for the grid view. */
    function snapGrid() {
      S.gp = null;
      S.gblocks = {};
      if (!gridI()) return;
      if (viewFor(S.state) === 'grid') {
        var c = parseC(S.state.cell);
        S.gp = { x: c[0], y: c[1] };
      }
      (gridDef().blocks || []).forEach(function (b) {
        var v = b && S.state.states[b.id];
        if (v === undefined) return;
        var bc = parseC(v);
        S.gblocks[b.id] = { x: bc[0], y: bc[1], sink: v.indexOf('sunk:') === 0 ? 1 : 0 };
      });
    }

    function gridGeom() {
      var info = gridI();
      var margin = 26 * S.dpr;
      var c = Math.min((S.W - margin * 2) / info.cols, (S.H - margin * 2) / (info.rows + 0.5));
      var raise = c * 0.42;
      return { info: info, c: c, raise: raise, ox: (S.W - info.cols * c) / 2, oy: (S.H - info.rows * c) / 2 + raise / 2 };
    }
    function cellXY(G, x, y) { return { x: G.ox + x * G.c, y: G.oy + y * G.c }; }

    function drawGridView(g) {
      var G = gridGeom();
      var info = G.info, c = G.c, R = G.raise;
      // Backdrop: a table-top of kraft card.
      g.fillStyle = shade(S.look.floor, -0.45);
      g.fillRect(0, 0, S.W, S.H);
      var floorA = S.look.floor, floorB = shade(S.look.floor, -0.07);
      var filled = {};
      Object.keys(S.gblocks).forEach(function (id) { var b = S.gblocks[id]; if (b.sink >= 1) filled[b.x + ',' + b.y] = true; });
      // Floors, pits, plates.
      for (var y = 0; y < info.rows; y++) {
        for (var x = 0; x < info.cols; x++) {
          var t = window.PuzzleEngine.gridTile(info, x, y);
          var p = cellXY(G, x, y);
          if (t === '#') continue;
          g.fillStyle = (x + y) % 2 ? floorA : floorB;
          g.fillRect(p.x, p.y, c + 0.5, c + 0.5);
          if (t === '~') {
            var grd = g.createRadialGradient(p.x + c / 2, p.y + c / 2, c * 0.05, p.x + c / 2, p.y + c / 2, c * 0.62);
            grd.addColorStop(0, '#050608'); grd.addColorStop(1, '#2a2320');
            g.fillStyle = grd;
            roundRect(g, p.x + c * 0.06, p.y + c * 0.06, c * 0.88, c * 0.88, c * 0.12); g.fill();
          }
        }
      }
      (gridDef().plates || []).forEach(function (pl) {
        if (!pl || !platePresent(pl.id)) return;
        var pc = pl.at; var p = cellXY(G, pc[0], pc[1]);
        var pressed = S.state.states[pl.id] === 'pressed';
        g.fillStyle = pressed ? '#4ade80' : '#9ca3af';
        roundRect(g, p.x + c * 0.14, p.y + c * 0.14, c * 0.72, c * 0.72, c * 0.1); g.fill();
        g.fillStyle = pressed ? '#15803d' : '#6b7280';
        roundRect(g, p.x + c * 0.2, p.y + c * (pressed ? 0.24 : 0.18), c * 0.6, c * 0.6, c * 0.08); g.fill();
        if (pl.heavy) {
          g.fillStyle = pressed ? '#dcfce7' : '#e5e7eb';
          g.font = 'bold ' + Math.round(c * 0.26) + 'px ui-sans-serif, system-ui';
          g.fillText('⚖', p.x + c * 0.36, p.y + c * 0.6);
        }
        if (pressed) {
          g.strokeStyle = 'rgba(74,222,128,' + (0.5 + 0.3 * Math.sin(S.time * 5)) + ')';
          g.lineWidth = 3 * S.dpr;
          roundRect(g, p.x + c * 0.1, p.y + c * 0.1, c * 0.8, c * 0.8, c * 0.12); g.stroke();
        }
      });
      // Sunk blocks are flush with the floor.
      Object.keys(S.gblocks).forEach(function (id) {
        var b = S.gblocks[id];
        if (b.sink <= 0) return;
        var p = cellXY(G, b.x, b.y);
        drawCrate(g, p.x, p.y, c, R * (1 - b.sink), b.sink);
      });
      // Exits (moves out of the grid zone from a cell).
      (S.exits || []).forEach(function (ex) {
        var ec = parseC(ex.cell); if (!ec) return;
        var p = cellXY(G, ec[0], ec[1]);
        var hot = isHot('cell', ex.cell);
        g.save();
        g.setLineDash([6 * S.dpr, 4 * S.dpr]);
        g.strokeStyle = hot ? 'rgba(250,204,21,0.95)' : 'rgba(250,204,21,0.45)';
        g.lineWidth = 2.5 * S.dpr;
        roundRect(g, p.x + c * 0.08, p.y + c * 0.08, c * 0.84, c * 0.84, c * 0.14); g.stroke();
        g.restore();
        g.font = (10 * S.dpr) + 'px ui-sans-serif, system-ui';
        g.fillStyle = 'rgba(15,23,42,0.8)';
        var label = '⇢ ' + ex.label;
        var tw = g.measureText(label).width;
        roundRect(g, p.x + c / 2 - tw / 2 - 5 * S.dpr, p.y + 3 * S.dpr, tw + 10 * S.dpr, 14 * S.dpr, 6 * S.dpr); g.fill();
        g.fillStyle = '#fde68a';
        g.fillText(label, p.x + c / 2 - tw / 2, p.y + 13.5 * S.dpr);
      });
      // Hover / hot cells.
      S.hotspots.forEach(function (h) {
        if (h.kind !== 'cell' || S.arrange.on) return;
        var hc = parseC(h.id); if (!hc) return;
        var p = cellXY(G, hc[0], hc[1]);
        var hover = S.hover && S.hover.kind === 'cell' && S.hover.id === h.id;
        g.fillStyle = hover ? 'rgba(52,211,153,0.35)' : 'rgba(52,211,153,' + (0.1 + 0.07 * Math.sin(S.time * 4)) + ')';
        roundRect(g, p.x + 3 * S.dpr, p.y + 3 * S.dpr, c - 6 * S.dpr, c - 6 * S.dpr, 6 * S.dpr); g.fill();
      });
      if (S.hover && S.hover.kind === 'cell' && !isHot('cell', S.hover.id)) {
        var hc2 = parseC(S.hover.id);
        var hp = cellXY(G, hc2[0], hc2[1]);
        g.strokeStyle = 'rgba(255,255,255,0.6)'; g.lineWidth = 2 * S.dpr;
        roundRect(g, hp.x + 3 * S.dpr, hp.y + 3 * S.dpr, c - 6 * S.dpr, c - 6 * S.dpr, 6 * S.dpr); g.stroke();
      }
      // Raised things row by row (back → front) so nearer rows overlap farther ones.
      var cellEls = {};
      (S.puzzle.elements || []).forEach(function (e) {
        if (!e || !elementPresent(e.id) || e.zone !== info.zone || !e.layout || !e.layout.cell) return;
        cellEls[e.layout.cell[1]] = (cellEls[e.layout.cell[1]] || []).concat([e]);
      });
      for (var row = 0; row < info.rows; row++) {
        for (var col = 0; col < info.cols; col++) {
          if (window.PuzzleEngine.gridTile(info, col, row) !== '#') continue;
          var wp = cellXY(G, col, row);
          g.fillStyle = shade(S.look.rock, -0.12);
          g.fillRect(wp.x, wp.y + c - R, c + 0.5, R);
          g.fillStyle = shade(S.look.rock, 0.22);
          g.fillRect(wp.x, wp.y - R, c + 0.5, c);
          g.strokeStyle = shade(S.look.rock, -0.3); g.lineWidth = 1 * S.dpr;
          g.strokeRect(wp.x, wp.y - R, c, c);
        }
        (cellEls[row] || []).forEach(function (e) { drawCellElement(g, G, e); });
        Object.keys(S.gblocks).forEach(function (id) {
          var b = S.gblocks[id];
          if (b.sink > 0 || Math.round(b.y) !== row) return;
          var p = cellXY(G, b.x, b.y);
          drawCrate(g, p.x, p.y, c, R, 0);
        });
        drawFittings(g, G, row);
        if (S.gp && !S.arrange.on && Math.round(S.gp.y) === row) drawGridPlayer(g, G);
      }
      drawBeams(g, G);
      if (S.arrange.on) drawArrangeRoom(g, G);
      drawGridParticles(g, G);
    }

    function fittingPresent(kind, id) {
      return !S.variant || !S.variant[kind] || !!S.variant[kind][id];
    }
    /** Emitters, mirrors and light switches standing in `row`. */
    function drawFittings(g, G, row) {
      var gd = gridDef(), c = G.c, R = G.raise, dpr = S.dpr;
      (gd.sensors || []).forEach(function (sn) {
        if (!sn || sn.at[1] !== row || !fittingPresent('sensors', sn.id)) return;
        var p = cellXY(G, sn.at[0], sn.at[1]);
        var lit = S.state.states[sn.id] === 'lit';
        var cx = p.x + c / 2, cy = p.y + c / 2 - R * (window.PuzzleEngine.gridTile(G.info, sn.at[0], sn.at[1]) === '#' ? 1 : 0.4);
        if (lit) {
          var glow = g.createRadialGradient(cx, cy, 2, cx, cy, c * 0.8);
          glow.addColorStop(0, 'rgba(255,244,180,' + (0.75 + 0.2 * Math.sin(S.time * 6)) + ')');
          glow.addColorStop(1, 'rgba(255,244,180,0)');
          g.fillStyle = glow; g.beginPath(); g.arc(cx, cy, c * 0.8, 0, Math.PI * 2); g.fill();
        }
        g.fillStyle = lit ? '#fef08a' : '#7dd3fc';
        g.strokeStyle = lit ? '#ca8a04' : '#0369a1'; g.lineWidth = 2 * dpr;
        g.beginPath();
        g.moveTo(cx, cy - c * 0.34); g.lineTo(cx + c * 0.2, cy); g.lineTo(cx, cy + c * 0.3); g.lineTo(cx - c * 0.2, cy); g.closePath();
        g.fill(); g.stroke();
        g.fillStyle = 'rgba(255,255,255,0.7)';
        g.beginPath(); g.moveTo(cx - c * 0.06, cy - c * 0.2); g.lineTo(cx + c * 0.04, cy - c * 0.06); g.lineTo(cx - c * 0.08, cy - c * 0.02); g.closePath(); g.fill();
      });
      (gd.lasers || []).forEach(function (L) {
        if (!L || L.at[1] !== row || !fittingPresent('lasers', L.id)) return;
        var p = cellXY(G, L.at[0], L.at[1]);
        var broken = S.state.states[L.id] === 'broken';
        var inWall = window.PuzzleEngine.gridTile(G.info, L.at[0], L.at[1]) === '#';
        var cx = p.x + c / 2, cy = p.y + c / 2 - R * (inWall ? 1 : 0.4);
        var dirs = { N: [0, -1], E: [1, 0], S: [0, 1], W: [-1, 0] };
        var v = dirs[L.dir] || [1, 0];
        g.fillStyle = broken ? '#3f3f46' : '#52525b';
        roundRect(g, cx - c * 0.32, cy - c * 0.32, c * 0.64, c * 0.64, c * 0.12); g.fill();
        g.strokeStyle = '#18181b'; g.lineWidth = 2 * dpr; g.stroke();
        var lx = cx + v[0] * c * 0.26, ly = cy + v[1] * c * 0.26;
        g.fillStyle = broken ? '#27272a' : '#ef4444';
        g.beginPath(); g.arc(lx, ly, c * 0.13, 0, Math.PI * 2); g.fill();
        if (!broken) { g.fillStyle = '#fecaca'; g.beginPath(); g.arc(lx - c * 0.03, ly - c * 0.03, c * 0.04, 0, Math.PI * 2); g.fill(); }
        else {
          g.strokeStyle = '#a1a1aa'; g.lineWidth = 2 * dpr;
          g.beginPath(); g.moveTo(cx - c * 0.2, cy - c * 0.25); g.lineTo(cx + c * 0.02, cy); g.lineTo(cx - c * 0.05, cy + c * 0.22); g.moveTo(cx + c * 0.02, cy); g.lineTo(cx + c * 0.24, cy - c * 0.1); g.stroke();
        }
      });
      (gd.mirrors || []).forEach(function (m) {
        if (!m || m.at[1] !== row || !fittingPresent('mirrors', m.id)) return;
        var p = cellXY(G, m.at[0], m.at[1]);
        var angle = S.state.states[m.id] || m.angle;
        var cx = p.x + c / 2, cy = p.y + c / 2 - R * 0.55;
        g.fillStyle = '#57534e';
        g.beginPath(); g.ellipse(cx, p.y + c * 0.62, c * 0.3, c * 0.12, 0, 0, Math.PI * 2); g.fill();
        g.fillRect(cx - c * 0.04, cy, c * 0.08, p.y + c * 0.62 - cy);
        var rot = angle === '/' ? -Math.PI / 4 : angle === '\\' ? Math.PI / 4 : angle === '|' ? Math.PI / 2 : 0;
        g.save();
        g.translate(cx, cy);
        g.rotate(rot);
        var grd = g.createLinearGradient(-c * 0.4, 0, c * 0.4, 0);
        grd.addColorStop(0, '#e0f2fe'); grd.addColorStop(0.5, '#ffffff'); grd.addColorStop(1, '#bae6fd');
        g.fillStyle = grd;
        g.strokeStyle = '#0c4a6e'; g.lineWidth = 2 * dpr;
        roundRect(g, -c * 0.42, -c * 0.07, c * 0.84, c * 0.14, c * 0.05); g.fill(); g.stroke();
        g.restore();
        if (Array.isArray(m.angles) && m.angles.length > 1) {
          g.strokeStyle = 'rgba(250,204,21,0.7)'; g.lineWidth = 1.5 * dpr;
          g.beginPath(); g.arc(cx, cy, c * 0.46, -2.4, -0.7); g.stroke();
          g.beginPath(); g.moveTo(cx + c * 0.46 * Math.cos(-0.7), cy + c * 0.46 * Math.sin(-0.7)); g.lineTo(cx + c * 0.36, cy - c * 0.24); g.stroke();
        }
      });
    }

    /** The traced beams, glowing, on top of everything (they shine at chest height). */
    function drawBeams(g, G) {
      if (!window.PuzzleEngine.traceGridBeams || !S.puzzle.grid || !(S.puzzle.grid.lasers || []).length) return;
      var state = S.state;
      if (S.arrange.on) state = { zone: S.state.zone, epoch: S.state.epoch, cell: null, states: S.state.states };
      var tr = window.PuzzleEngine.traceGridBeams(S.puzzle, state);
      var c = G.c, R = G.raise;
      tr.beams.forEach(function (b) {
        var pts = b.path.map(function (q, i) {
          var x = G.ox + (q[0] + 0.5) * G.c, y = G.oy + (q[1] + 0.5) * G.c - R * 0.55;
          return [x, y];
        });
        // Stop half-way into the cell that ended the beam (wall, block, …) and at the emitter's lens.
        if (pts.length >= 2) {
          var a = pts[pts.length - 2], z = pts[pts.length - 1];
          var k = b.end.kind === 'sensor' || b.end.kind === 'laser' || b.end.kind === 'player' || b.end.kind === 'mirror' ? 0.85 : 0.5;
          pts[pts.length - 1] = [a[0] + (z[0] - a[0]) * k, a[1] + (z[1] - a[1]) * k];
        }
        var flick = 0.75 + 0.25 * Math.sin(S.time * 17 + pts.length);
        g.save();
        g.lineJoin = 'round'; g.lineCap = 'round';
        [[c * 0.28, 'rgba(248,113,113,' + 0.18 * flick + ')'], [c * 0.12, 'rgba(248,113,113,' + 0.55 * flick + ')'], [c * 0.04, 'rgba(255,241,242,0.95)']].forEach(function (st) {
          g.strokeStyle = st[1]; g.lineWidth = st[0];
          g.beginPath();
          pts.forEach(function (q, i) { if (i === 0) g.moveTo(q[0], q[1]); else g.lineTo(q[0], q[1]); });
          g.stroke();
        });
        g.restore();
        if (Math.random() < 0.3) {
          var last = b.path[b.path.length - 1];
          gridBurst(last[0] + 0.5, last[1] + 0.5 - R / c * 0.55, '#fecaca', 1);
        }
      });
    }

    function drawCrate(g, x, y, c, R, sink) {
      var pad = c * 0.08;
      var dark = sink ? 0.35 * sink : 0;
      g.fillStyle = shade('#9a6a3a', -0.25 - dark);
      g.fillRect(x + pad, y + c - pad - R, c - 2 * pad, R);
      g.fillStyle = shade('#b98248', -dark);
      g.fillRect(x + pad, y + pad - R, c - 2 * pad, c - 2 * pad);
      g.strokeStyle = shade('#6b4423', -dark); g.lineWidth = Math.max(1.5, c * 0.04);
      g.strokeRect(x + pad, y + pad - R, c - 2 * pad, c - 2 * pad);
      g.beginPath();
      g.moveTo(x + pad, y + pad - R); g.lineTo(x + c - pad, y + c - pad - R);
      g.moveTo(x + c - pad, y + pad - R); g.lineTo(x + pad, y + c - pad - R);
      g.stroke();
    }

    function drawCellElement(g, G, e) {
      var c = G.c, R = G.raise;
      var p = cellXY(G, e.layout.cell[0], e.layout.cell[1]);
      var st = S.state.states[e.id];
      var d = S.disp[e.id];
      var fade = d && d.fade;
      var idx = (e.states || []).indexOf(fade && fade.t > 0.5 ? fade.to : st);
      var hot = isHot('element', e.id);
      if (e.kind === 'gate' || e.kind === 'doorway') {
        var open = idx > 0 || (e.states || []).length === 1;
        g.fillStyle = '#1f1a17';
        roundRect(g, p.x + c * 0.16, p.y - R + c * 0.12, c * 0.68, c - c * 0.12 + R * 0.98, c * 0.3); g.fill();
        if (!open) {
          g.strokeStyle = '#52525b'; g.lineWidth = Math.max(2, c * 0.07);
          for (var i = 0; i < 4; i++) {
            var bx = p.x + c * (0.26 + i * 0.16);
            g.beginPath(); g.moveTo(bx, p.y - R + c * 0.2); g.lineTo(bx, p.y + c); g.stroke();
          }
        } else {
          g.fillStyle = 'rgba(250,204,21,0.25)';
          roundRect(g, p.x + c * 0.22, p.y - R + c * 0.2, c * 0.56, c - c * 0.2 + R * 0.9, c * 0.26); g.fill();
        }
      } else if (e.kind === 'lever' || e.kind === 'wall_switch') {
        var down = idx > 0;
        g.fillStyle = '#44403c';
        g.fillRect(p.x + c * 0.35, p.y - R + c * 0.45, c * 0.3, c * 0.22);
        g.save();
        g.translate(p.x + c * 0.5, p.y - R + c * 0.5);
        g.rotate(down ? 0.9 : -0.9);
        g.strokeStyle = '#d6d3d1'; g.lineWidth = Math.max(2, c * 0.06);
        g.beginPath(); g.moveTo(0, 0); g.lineTo(0, -c * 0.32); g.stroke();
        g.fillStyle = down ? '#22c55e' : '#ef4444';
        g.beginPath(); g.arc(0, -c * 0.32, c * 0.08, 0, Math.PI * 2); g.fill();
        g.restore();
        g.strokeStyle = 'rgba(250,204,21,0.6)'; g.lineWidth = 1.5 * S.dpr;
        g.beginPath(); g.arc(p.x + c * 0.5, p.y - R + c * 0.5, c * 0.36, 0, Math.PI * 2); g.stroke();
      } else {
        g.fillStyle = '#d9c3a0';
        roundRect(g, p.x + c * 0.15, p.y + c * 0.15 - R * 0.5, c * 0.7, c * 0.7, c * 0.12); g.fill();
        g.fillStyle = '#5b4636'; g.font = 'bold ' + Math.round(c * 0.16) + 'px ui-sans-serif';
        g.fillText(String(st).slice(0, 8), p.x + c * 0.2, p.y + c * 0.55 - R * 0.5);
      }
      if (hot || (S.hover && S.hover.kind === 'element' && S.hover.id === e.id)) {
        g.save();
        g.setLineDash([6 * S.dpr, 4 * S.dpr]);
        g.strokeStyle = 'rgba(52,211,153,' + (0.5 + 0.3 * Math.sin(S.time * 4)) + ')'; g.lineWidth = 2.5 * S.dpr;
        roundRect(g, p.x + 2 * S.dpr, p.y - R + 2 * S.dpr, c - 4 * S.dpr, c - 4 * S.dpr, 8 * S.dpr); g.stroke();
        g.restore();
      }
    }

    function drawGridPlayer(g, G) {
      var c = G.c;
      var H = c * 1.55;
      var X = G.ox + (S.gp.x + 0.5) * c, Y = G.oy + (S.gp.y + 0.78) * c;
      g.fillStyle = 'rgba(0,0,0,0.22)';
      g.beginPath(); g.ellipse(X, Y, c * 0.3, c * 0.1, 0, 0, Math.PI * 2); g.fill();
      var bob = S.player.pose === 'idle' ? Math.sin(S.time * 2.2) * 0.012 : Math.abs(Math.sin(S.time * 14)) * 0.04;
      g.save();
      g.translate(X, Y);
      g.rotate(S.player.tilt || 0);
      g.scale(S.player.facing < 0 ? -1 : 1, 1 + bob);
      if (S.playerImg) {
        var w = H * (S.playerImg.width / S.playerImg.height);
        g.drawImage(S.playerImg, -w / 2, -H, w, H);
      } else {
        g.fillStyle = '#3b82f6'; roundRect(g, -H * 0.16, -H * 0.62, H * 0.32, H * 0.38, 6 * S.dpr); g.fill();
        g.fillStyle = '#fcd9b6'; g.beginPath(); g.arc(0, -H * 0.78, H * 0.16, 0, Math.PI * 2); g.fill();
      }
      g.restore();
      var stance = S.state.states['@shield'];
      if (stance && stance !== 'down' && !S.heldItem) {
        // The raised reflector, angled like a mirror, at beam height.
        var rot = stance === '/' ? -Math.PI / 4 : stance === '\\' ? Math.PI / 4 : stance === '|' ? Math.PI / 2 : 0;
        var sx0 = X, sy0 = G.oy + (S.gp.y + 0.5) * c - G.raise * 0.55;
        var sh = S.puzzle.grid && S.puzzle.grid.shield && S.itemSprites[S.puzzle.grid.shield.keyTag];
        g.save();
        g.translate(sx0, sy0);
        g.rotate(rot);
        if (sh && sh.complete && sh.naturalWidth) {
          var w2 = c * 0.62;
          g.drawImage(sh, -w2 / 2, -w2 / 2, w2, w2);
        } else {
          g.fillStyle = '#94a3b8'; g.beginPath(); g.arc(0, 0, c * 0.28, 0, Math.PI * 2); g.fill();
        }
        g.strokeStyle = 'rgba(255,255,255,0.95)'; g.lineWidth = 3 * S.dpr;
        g.beginPath(); g.moveTo(-c * 0.36, 0); g.lineTo(c * 0.36, 0); g.stroke();
        g.restore();
      }
      if (S.heldItem && S.heldItem.img && S.heldItem.img.complete && S.heldItem.img.naturalWidth) {
        var im = S.heldItem.img, ih = c * 0.7, iw = ih * (im.naturalWidth / im.naturalHeight);
        g.save();
        g.globalAlpha = Math.min(1, S.heldItem.t * 1.6);
        g.translate(X + S.player.facing * c * 0.35, Y - H * 0.75);
        g.rotate(S.time * 9);
        g.drawImage(im, -iw / 2, -ih / 2, iw, ih);
        g.restore();
      }
    }

    function drawGridParticles(g, G) {
      var dt = 1 / 60;
      S.gparticles = (S.gparticles || []).filter(function (pt) {
        pt.age += dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 1.5 * dt;
        var a = 1 - pt.age / pt.life;
        if (a <= 0) return false;
        g.globalAlpha = a;
        g.fillStyle = pt.color;
        g.beginPath(); g.arc(G.ox + pt.x * G.c, G.oy + pt.y * G.c, 2.5 * S.dpr, 0, Math.PI * 2); g.fill();
        g.globalAlpha = 1;
        return true;
      });
    }
    function gridBurst(cx, cy, color, n) {
      S.gparticles = S.gparticles || [];
      for (var i = 0; i < n; i++) {
        var a = Math.random() * Math.PI * 2, sp = 0.6 + Math.random() * 1.6;
        S.gparticles.push({ x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 0.8, life: 0.5 + Math.random() * 0.5, age: 0, color: color });
      }
    }

    function gridStep(toCell, dur) {
      var from = null, to = parseC(toCell);
      return {
        dur: dur || 0.15,
        start: function () {
          from = { x: S.gp.x, y: S.gp.y };
          if (to[0] !== from.x) S.player.facing = to[0] > from.x ? 1 : -1;
          S.player.pose = 'walk';
        },
        update: function (t) { S.gp.x = lerp(from.x, to[0], t); S.gp.y = lerp(from.y, to[1], t); },
        end: function () { S.player.pose = 'idle'; },
      };
    }

    /** Animations while the grid view is involved (walk, push, sink, reset, interactions, entering / leaving). */
    function playGrid(move, fromState, toState, tags) {
      var steps = [];
      var fromView = viewFor(fromState), toView = viewFor(toState);
      if (fromView === 'side' && toView === 'grid') {
        steps.push(waitStep(0.25, function (t) { S.fadeT = t; }));
        steps.push(callStep(function () { snapTo(toState); }));
        steps.push(waitStep(0.25, function (t) { S.fadeT = 1 - t; }));
        return runSequence(steps).then(function () { S.fadeT = 0; });
      }
      var gm = move.grid;
      if (gm && gm.kind === 'walk') {
        steps.push(gridStep(gm.to, 0.14));
      } else if (gm && gm.kind === 'push') {
        var b = S.gblocks[gm.block];
        var bt = parseC(gm.blockTo);
        var pt = parseC(gm.to);
        var b0 = { x: b.x, y: b.y }, p0 = null;
        steps.push({
          dur: 0.22,
          start: function () { p0 = { x: S.gp.x, y: S.gp.y }; if (pt[0] !== p0.x) S.player.facing = pt[0] > p0.x ? 1 : -1; S.player.pose = 'push'; },
          update: function (t) {
            var e = ease(t);
            b.x = lerp(b0.x, bt[0], e); b.y = lerp(b0.y, bt[1], e);
            S.gp.x = lerp(p0.x, pt[0], e); S.gp.y = lerp(p0.y, pt[1], e);
            S.player.tilt = (S.player.facing || 1) * 0.1;
          },
          end: function () { S.player.tilt = 0; S.player.pose = 'idle'; },
        });
        if (gm.sinks) {
          steps.push({ dur: 0.3, update: function (t) { b.sink = t; }, end: function () { gridBurst(bt[0] + 0.5, bt[1] + 0.5, '#a8a29e', 10); } });
        }
      } else if (gm && gm.kind === 'reset') {
        steps.push(waitStep(0.3, function (t) { S.fadeT = t; }));
        steps.push(callStep(function () { snapTo(toState); }));
        steps.push(waitStep(0.3, function (t) { S.fadeT = 1 - t; }));
      } else if (!move.to) {
        // An interaction (pulling a lever, throwing the Ricochet Shield at a switch, …).
        var target = move.target ? elemDef(move.target) : null;
        var sprite = null;
        for (var i = 0; i < tags.length; i++) if (S.itemSprites[tags[i]]) { sprite = S.itemSprites[tags[i]]; break; }
        steps.push(waitStep(0.55, function (t) { S.heldItem = sprite ? { img: sprite, t: t } : null; S.player.pose = 'use'; }));
        var fit = !target && move.target ? ((gridDef().mirrors || []).find(function (m) { return m && m.id === move.target; })) : null;
        var tcell = target && target.layout && target.layout.cell ? target.layout.cell : fit ? fit.at : null;
        if (tcell) {
          var tc = tcell;
          steps.push(callStep(function () { gridBurst(tc[0] + 0.5, tc[1] + 0.2, '#facc15', 14); }));
        }
        Object.keys(move.sets || {}).forEach(function (k) {
          if (fromState.states[k] !== move.sets[k]) steps.push(fadeState(k, move.sets[k], 0.35));
        });
        steps.push(callStep(function () { S.heldItem = null; S.player.pose = 'idle'; }));
      } else {
        // Leaving the grid (or moving between cells of it through an exit).
        var ac = parseC(fromState.cell);
        var exitCell = null;
        var tgt = move.target ? elemDef(move.target) : null;
        if (tgt && tgt.layout && tgt.layout.cell) exitCell = tgt.layout.cell;
        if (exitCell && ac) {
          steps.push({
            dur: 0.35,
            start: function () { if (exitCell[0] !== ac[0]) S.player.facing = exitCell[0] > ac[0] ? 1 : -1; S.player.pose = 'walk'; },
            update: function (t) { S.gp.x = lerp(ac[0], exitCell[0], t * 0.8); S.gp.y = lerp(ac[1], exitCell[1], t * 0.8); S.fadeT = t * 0.6; },
          });
        }
        steps.push(waitStep(0.2, function (t) { S.fadeT = 0.6 + 0.4 * t; }));
        steps.push(callStep(function () { snapTo(toState); }));
        steps.push(waitStep(0.3, function (t) { S.fadeT = 1 - t; }));
      }
      return runSequence(steps).then(function () {
        S.fadeT = 0;
        snapKeepGrid(toState);
      });
    }

    /** After a grid move: adopt the new state (block / player positions already match the animation). */
    function snapKeepGrid(toState) {
      var facing = S.player.facing;
      var disp = S.disp;
      S.state = JSON.parse(JSON.stringify(toState));
      Object.keys(S.state.states).forEach(function (id) {
        var p = elemPos(id, S.state.states[id]);
        var d = disp[id] || { rot: 0, lift: 0 };
        d.x = p.x; d.fade = null;
        disp[id] = d;
      });
      S.disp = disp;
      snapGrid();
      var z = zoneL(toState.zone);
      if (viewFor(toState) === 'side') { S.player.x = restX(toState.zone); S.player.y = z ? z.y : 0; }
      S.player.facing = facing;
    }

    function pickGrid(px, py) {
      var G = gridGeom();
      var x = Math.floor((px - G.ox) / G.c), y = Math.floor((py - G.oy) / G.c);
      // Raised wall tops sit one "raise" higher: try the cell below the cursor's raised position too.
      var hits = [[x, y], [x, Math.floor((py - G.oy + G.raise) / G.c)]];
      for (var i = 0; i < hits.length; i++) {
        var cx = hits[i][0], cy = hits[i][1];
        var t = window.PuzzleEngine.gridTile(G.info, cx, cy);
        if (t === null) continue;
        var key = cx + ',' + cy;
        var el = (S.puzzle.elements || []).find(function (e) {
          return e && e.layout && e.layout.cell && e.layout.cell[0] === cx && e.layout.cell[1] === cy && isHot('element', e.id);
        });
        if (el) return { kind: 'element', id: el.id };
        if (t !== '#') return { kind: 'cell', id: key };
      }
      return null;
    }

    // ------------------------------------------------------------------ arrange mode (layout editing)
    /** Which view is on screen: arrange mode picks it, otherwise it follows the player. */
    function currentView() {
      if (S.arrange.on) return S.arrange.view === 'room' && gridI() ? 'grid' : 'side';
      return viewFor(S.state);
    }
    function pieceIcon(type) {
      var cat = window.PuzzleEngine.pieceCatalog ? window.PuzzleEngine.pieceCatalog() : [];
      var c = cat.find(function (x) { return x.type === type; });
      return c ? c.icon : '•';
    }
    /** Draggable handles of the side view: zone bars, resize corners, height knobs and piece knobs. */
    function arrangeHandles() {
      var out = [];
      var dpr = S.dpr;
      (S.puzzle.zones || []).forEach(function (z) {
        if (!z) return;
        var l = zoneL(z.id);
        if (!l) return;
        var X0 = sx(l.x0), X1 = sx(l.x1), Y = sy(l.y);
        out.push({ kind: 'zoneMove', id: z.id, x: X0 + 10 * dpr, y: Y - 9 * dpr, w: Math.max(4, X1 - X0 - 20 * dpr), h: 18 * dpr, hint: 'Drag to move ' + (z.name || z.id) });
        out.push({ kind: 'zoneLeft', id: z.id, x: X0 - 7 * dpr, y: Y - 7 * dpr, w: 14 * dpr, h: 14 * dpr, hint: 'Drag to resize' });
        out.push({ kind: 'zoneRight', id: z.id, x: X1 - 7 * dpr, y: Y - 7 * dpr, w: 14 * dpr, h: 14 * dpr, hint: 'Drag to resize' });
        out.push({ kind: 'zoneElev', id: z.id, cx: (X0 + X1) / 2, cy: Y - 26 * dpr, r: 10 * dpr, hint: 'Drag up / down to change the height (level ' + z.elevation + ')' });
      });
      ((S.puzzle.pieces || [])).forEach(function (pc) {
        if (!pc) return;
        var zl = zoneL(pc.from || pc.zone);
        if (!zl) return;
        ['x', 'stepX'].forEach(function (key) {
          if (typeof pc[key] !== 'number') return;
          out.push({ kind: 'piece', id: pc.id, key: key, cx: sx(pc[key]), cy: sy(zl.y) - 34 * dpr, r: 11 * dpr,
            icon: key === 'stepX' ? '⇥' : pieceIcon(pc.type), ghost: key === 'stepX',
            hint: 'Drag to move ' + (pc.name || pc.id) + (key === 'stepX' ? ' (where it gets pushed to)' : '') });
        });
      });
      return out;
    }
    function hitHandle(px, py) {
      var hs = arrangeHandles();
      for (var pass = 0; pass < 2; pass++) {
        for (var i = hs.length - 1; i >= 0; i--) {
          var h = hs[i];
          var knob = h.r !== undefined;
          if ((pass === 0) !== knob) continue;
          if (knob ? Math.hypot(px - h.cx, py - h.cy) <= h.r + 3 * S.dpr : px >= h.x && px <= h.x + h.w && py >= h.y && py <= h.y + h.h) return h;
        }
      }
      return null;
    }
    function drawArrangeSide(g) {
      var dpr = S.dpr;
      var sel = S.arrange.selected;
      var hover = S.arrange.hoverHandle;
      (S.puzzle.zones || []).forEach(function (z) {
        if (!z) return;
        var l = zoneL(z.id);
        if (!l) return;
        var X0 = sx(l.x0), X1 = sx(l.x1), Y = sy(l.y);
        var isSel = sel && sel.kind === 'zone' && sel.id === z.id;
        g.fillStyle = isSel ? 'rgba(52,211,153,0.55)' : 'rgba(96,165,250,0.35)';
        roundRect(g, X0, Y - 9 * dpr, X1 - X0, 18 * dpr, 9 * dpr); g.fill();
        g.strokeStyle = isSel ? '#34d399' : 'rgba(147,197,253,0.9)'; g.lineWidth = 2 * dpr; g.stroke();
        g.fillStyle = '#0f172a'; g.font = 'bold ' + (11 * dpr) + 'px ui-sans-serif, system-ui';
        var label = (z.name || z.id) + ' · level ' + z.elevation + (gridI() && gridI().zone === z.id ? ' · room' : '') + (S.puzzle.start === z.id ? ' · start' : '') + (S.puzzle.goal && S.puzzle.goal.zone === z.id ? ' · goal' : '');
        g.fillStyle = '#f8fafc';
        g.fillText(label, X0 + 14 * dpr, Y + 4 * dpr);
        [X0, X1].forEach(function (hx) {
          g.fillStyle = '#f8fafc'; g.strokeStyle = '#1e3a8a'; g.lineWidth = 2 * dpr;
          g.fillRect(hx - 6 * dpr, Y - 6 * dpr, 12 * dpr, 12 * dpr); g.strokeRect(hx - 6 * dpr, Y - 6 * dpr, 12 * dpr, 12 * dpr);
        });
        var kx = (X0 + X1) / 2, ky = Y - 26 * dpr;
        g.fillStyle = '#1e3a8a'; g.beginPath(); g.arc(kx, ky, 10 * dpr, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#bfdbfe'; g.stroke();
        g.fillStyle = '#ffffff'; g.font = (12 * dpr) + 'px ui-sans-serif, system-ui';
        g.fillText('↕', kx - 4 * dpr, ky + 4 * dpr);
      });
      arrangeHandles().forEach(function (h) {
        if (h.kind !== 'piece') return;
        var isSel = sel && sel.kind === 'piece' && sel.id === h.id;
        g.save();
        if (h.ghost) g.setLineDash([4 * dpr, 3 * dpr]);
        g.fillStyle = h.ghost ? 'rgba(250,204,21,0.25)' : isSel ? '#065f46' : '#78350f';
        g.strokeStyle = isSel ? '#34d399' : '#fbbf24'; g.lineWidth = 2 * dpr;
        g.beginPath(); g.arc(h.cx, h.cy, h.r, 0, Math.PI * 2); g.fill(); g.stroke();
        g.restore();
        g.fillStyle = '#fff7ed'; g.font = (12 * dpr) + 'px ui-sans-serif, system-ui';
        var tw = g.measureText(h.icon).width;
        g.fillText(h.icon, h.cx - tw / 2, h.cy + 4 * dpr);
      });
      if (hover) {
        S.arrange.hint = hover.hint;
      }
    }
    function drawArrangeRoom(g, G) {
      var dpr = S.dpr;
      // Piece cells (doors, gates, switches in walls) get a marker.
      (S.puzzle.pieces || []).forEach(function (pc) {
        if (!pc || !Array.isArray(pc.cell)) return;
        var p = cellXY(G, pc.cell[0], pc.cell[1]);
        var isSel = S.arrange.selected && S.arrange.selected.kind === 'piece' && S.arrange.selected.id === pc.id;
        g.strokeStyle = isSel ? '#34d399' : 'rgba(251,191,36,0.9)'; g.lineWidth = 2.5 * dpr;
        roundRect(g, p.x + 2 * dpr, p.y - G.raise + 2 * dpr, G.c - 4 * dpr, G.c - 4 * dpr, 6 * dpr); g.stroke();
        g.fillStyle = '#fbbf24'; g.font = (12 * dpr) + 'px ui-sans-serif';
        g.fillText(pieceIcon(pc.type), p.x + 5 * dpr, p.y - G.raise + 16 * dpr);
      });
      // Entry marker.
      var gd = gridDef();
      if (Array.isArray(gd.entry)) {
        var ep = cellXY(G, gd.entry[0], gd.entry[1]);
        g.strokeStyle = '#60a5fa'; g.lineWidth = 3 * dpr;
        roundRect(g, ep.x + 4 * dpr, ep.y + 4 * dpr, G.c - 8 * dpr, G.c - 8 * dpr, 6 * dpr); g.stroke();
        g.fillStyle = '#bfdbfe'; g.font = 'bold ' + (11 * dpr) + 'px ui-sans-serif';
        g.fillText('entry', ep.x + 8 * dpr, ep.y + G.c - 10 * dpr);
      }
      if (S.mouse) {
        var cell = pickAnyCell(S.mouse.x, S.mouse.y);
        if (cell) {
          var hp = cellXY(G, cell[0], cell[1]);
          g.strokeStyle = '#ffffff'; g.lineWidth = 2 * dpr;
          g.setLineDash([5 * dpr, 4 * dpr]);
          g.strokeRect(hp.x + 1, hp.y + 1, G.c - 2, G.c - 2);
          g.setLineDash([]);
          S.arrange.hint = (S.arrange.tool ? 'Paint: ' + S.arrange.tool : 'Pick a room tool in Build') + ' · cell ' + cell[0] + ',' + cell[1];
        }
      }
    }
    function pickAnyCell(px, py) {
      if (!gridI()) return null;
      var G = gridGeom();
      var x = Math.floor((px - G.ox) / G.c), y = Math.floor((py - G.oy) / G.c);
      if (x < 0 || y < 0 || x >= G.info.cols || y >= G.info.rows) return null;
      return [x, y];
    }
    function drawArrangeHint(g) {
      if (!S.arrange.on || !S.mouse || !S.arrange.hint) return;
      g.font = (12 * S.dpr) + 'px ui-sans-serif, system-ui, sans-serif';
      var tw = g.measureText(S.arrange.hint).width;
      var x = clamp(S.mouse.x + 14 * S.dpr, 4, S.W - tw - 20 * S.dpr), y = S.mouse.y - 28 * S.dpr;
      g.fillStyle = 'rgba(30,58,138,0.95)';
      roundRect(g, x, y, tw + 16 * S.dpr, 22 * S.dpr, 6 * S.dpr); g.fill();
      g.fillStyle = '#eff6ff';
      g.fillText(S.arrange.hint, x + 8 * S.dpr, y + 15 * S.dpr);
    }
    function arrangeDown(ev) {
      if (!S.arrange.on || !S.layout) return;
      var r = canvas.getBoundingClientRect();
      var px = (ev.clientX - r.left) * S.dpr, py = (ev.clientY - r.top) * S.dpr;
      if (currentView() === 'grid') {
        var cell = pickAnyCell(px, py);
        if (!cell) return;
        S.arrange.painting = true;
        S.arrange.lastCell = cell.join(',');
        if (hooks.onPaint) hooks.onPaint(cell, 'start');
        ev.preventDefault();
        return;
      }
      var h = hitHandle(px, py);
      if (!h) { S.arrange.selected = null; if (hooks.onSelect) hooks.onSelect(null); return; }
      var zl = h.kind !== 'piece' ? zoneL(h.id) : null;
      var pc = h.kind === 'piece' ? (S.puzzle.pieces || []).find(function (q) { return q && q.id === h.id; }) : null;
      S.arrange.drag = { h: h, px: px, py: py, x0: zl ? zl.x0 : 0, x1: zl ? zl.x1 : 0, y: zl ? zl.y : 0, v: pc ? pc[h.key] : 0 };
      S.arrange.selected = { kind: h.kind === 'piece' ? 'piece' : 'zone', id: h.id };
      if (hooks.onSelect) hooks.onSelect(S.arrange.selected);
      ev.preventDefault();
    }
    function arrangeMove(px, py) {
      var d = S.arrange.drag;
      if (S.arrange.painting) {
        var cell = pickAnyCell(px, py);
        if (cell && cell.join(',') !== S.arrange.lastCell) {
          S.arrange.lastCell = cell.join(',');
          if (hooks.onPaint) hooks.onPaint(cell, 'drag');
        }
        return;
      }
      if (!d) {
        if (currentView() === 'side') {
          S.arrange.hoverHandle = hitHandle(px, py);
          var k = S.arrange.hoverHandle && S.arrange.hoverHandle.kind;
          canvas.style.cursor = !k ? 'default' : k === 'zoneElev' ? 'ns-resize' : k === 'zoneLeft' || k === 'zoneRight' ? 'ew-resize' : 'grab';
          S.arrange.hint = S.arrange.hoverHandle ? S.arrange.hoverHandle.hint : 'Drag areas and piece knobs · click to select';
        } else {
          canvas.style.cursor = 'crosshair';
        }
        return;
      }
      var dx = (px - d.px) / S.scale, dy = -(py - d.py) / S.scale;
      var snap = function (v) { return Math.round(v * 10) / 10; };
      var lh = S.layout.levelHeight || 1.2;
      if (d.h.kind === 'piece') {
        emitArrange({ kind: 'piece', id: d.h.id, key: d.h.key, value: snap(d.v + dx) });
      } else if (d.h.kind === 'zoneMove') {
        emitArrange({ kind: 'zone', id: d.h.id, x: snap((d.x0 + d.x1) / 2 + dx), width: snap(d.x1 - d.x0) });
      } else if (d.h.kind === 'zoneLeft') {
        var nx0 = Math.min(d.x1 - 1, d.x0 + dx);
        emitArrange({ kind: 'zone', id: d.h.id, x: snap((nx0 + d.x1) / 2), width: snap(d.x1 - nx0) });
      } else if (d.h.kind === 'zoneRight') {
        var nx1 = Math.max(d.x0 + 1, d.x1 + dx);
        emitArrange({ kind: 'zone', id: d.h.id, x: snap((d.x0 + nx1) / 2), width: snap(nx1 - d.x0) });
      } else if (d.h.kind === 'zoneElev') {
        emitArrange({ kind: 'zone', id: d.h.id, elevation: Math.max(0, Math.round((d.y + dy) / lh)) });
      }
    }
    function emitArrange(ev) {
      var key = JSON.stringify(ev);
      if (key === S.arrange.lastEmit) return;
      S.arrange.lastEmit = key;
      if (hooks.onArrange) hooks.onArrange(ev);
    }
    function arrangeUp() {
      if (S.arrange.painting) {
        S.arrange.painting = false;
        if (hooks.onPaint) hooks.onPaint(null, 'end');
      }
      if (S.arrange.drag) {
        S.arrange.drag = null;
        S.arrange.lastEmit = null;
        if (hooks.onArrange) hooks.onArrange({ done: true });
      }
    }

    var last = 0;
    function frame(now) {
      if (S.dead) return;
      S.raf = requestAnimationFrame(frame);
      var dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
      last = now;
      S.time += dt;
      var r = canvas.getBoundingClientRect();
      if (Math.round(r.width * (window.devicePixelRatio || 1)) !== S.W || Math.round(r.height * (window.devicePixelRatio || 1)) !== S.H) resize();
      tickSequence(now);
      var g = ctx;
      g.setTransform(1, 0, 0, 1, 0, 0);
      if (!S.layout || !S.state) {
        g.fillStyle = '#0f172a'; g.fillRect(0, 0, S.W, S.H);
        return;
      }
      S.labels = [];
      if (S.arrange.on) S.arrange.hint = '';
      if (currentView() === 'grid') {
        drawGridView(g);
        drawArrangeHint(g);
        if (S.state.epoch && EPOCH_TINT[S.state.epoch]) { g.fillStyle = EPOCH_TINT[S.state.epoch]; g.fillRect(0, 0, S.W, S.H); }
        if (S.flashT > 0) { g.fillStyle = 'rgba(245,243,255,' + S.flashT + ')'; g.fillRect(0, 0, S.W, S.H); }
        if (S.fadeT > 0) { g.fillStyle = 'rgba(8,10,16,' + S.fadeT + ')'; g.fillRect(0, 0, S.W, S.H); }
        drawTooltip(g);
        return;
      }
      drawBackdrop(g);
      drawTerrain(g);
      drawZoneMarks(g);
      drawRewardSlots(g);
      var els = (S.puzzle.elements || []).filter(function (e) { return e && elementPresent(e.id); })
        .sort(function (a, b) { return ((b.layout && b.layout.z) || 0) - ((a.layout && a.layout.z) || 0); });
      els.forEach(function (e) { drawElement(g, e); });
      if (!S.arrange.on) drawPlayer(g);
      drawParticles(g, dt);
      if (!S.arrange.on) drawLabels(g);
      if (S.arrange.on) drawArrangeSide(g);
      if (S.state.epoch && EPOCH_TINT[S.state.epoch]) { g.fillStyle = EPOCH_TINT[S.state.epoch]; g.fillRect(0, 0, S.W, S.H); }
      if (S.flashT > 0) { g.fillStyle = 'rgba(245,243,255,' + S.flashT + ')'; g.fillRect(0, 0, S.W, S.H); }
      if (S.fadeT > 0) { g.fillStyle = 'rgba(8,10,16,' + S.fadeT + ')'; g.fillRect(0, 0, S.W, S.H); }
      drawTooltip(g);
      drawArrangeHint(g);
    }

    // ------------------------------------------------------------------ picking
    function pick(px, py) {
      if (!S.layout || !S.state || S.arrange.on) return null;
      if (viewFor(S.state) === 'grid') return pickGrid(px, py);
      var els = (S.puzzle.elements || []).filter(function (e) { return e && elementPresent(e.id) && S.disp[e.id]; });
      for (var i = els.length - 1; i >= 0; i--) {
        var b = elementBox(els[i].id);
        if (b && px >= b.x - 6 * S.dpr && px <= b.x + b.w + 6 * S.dpr && py >= b.y - 6 * S.dpr && py <= b.y + b.h + 6 * S.dpr) {
          if (isHot('element', els[i].id)) return { kind: 'element', id: els[i].id };
        }
      }
      var zs = (S.puzzle.zones || []).filter(function (z) { return z && zonePresent(z.id); })
        .sort(function (a, b) { return b.elevation - a.elevation; });
      for (var j = 0; j < zs.length; j++) {
        var r = zoneTopRect(zs[j].id);
        if (r && px >= r.x && px <= r.x + r.w && py >= r.y - 8 * S.dpr && py <= r.y + r.h + 8 * S.dpr && isHot('zone', zs[j].id)) {
          return { kind: 'zone', id: zs[j].id };
        }
      }
      return null;
    }
    function onMove(ev) {
      var r = canvas.getBoundingClientRect();
      S.mouse = { x: (ev.clientX - r.left) * S.dpr, y: (ev.clientY - r.top) * S.dpr };
      if (S.arrange.on) { arrangeMove(S.mouse.x, S.mouse.y); return; }
      S.hover = S.seq ? null : pick(S.mouse.x, S.mouse.y);
      canvas.style.cursor = S.hover ? 'pointer' : 'default';
    }
    function onLeave() { S.hover = null; S.mouse = null; arrangeUp(); }
    function onClick() {
      canvas.focus();
      if (S.seq || !S.hover) return;
      if (hooks.onPick) hooks.onPick({ kind: S.hover.kind, id: S.hover.id });
    }
    canvas.addEventListener('mousemove', onMove);
    canvas.addEventListener('mouseleave', onLeave);
    canvas.addEventListener('click', onClick);
    canvas.addEventListener('mousedown', arrangeDown);
    window.addEventListener('mouseup', arrangeUp);

    resize();
    S.raf = requestAnimationFrame(frame);

    return {
      setScene: setScene,
      setState: setState,
      play: play,
      setHotspots: function (list) { S.hotspots = list || []; if (S.hover && !isHot(S.hover.kind, S.hover.id)) S.hover = null; },
      setPlayer: function (v) {
        S.playerImg = v && v.image ? v.image : null;
        if (v && v.heightUnits) S.playerH = v.heightUnits;
        fit();
      },
      isBusy: function () { return !!S.seq; },
      /** Exit markers for the grid view: [{ cell: 'x,y', label }]. */
      setExits: function (list) { S.exits = list || []; },
      view: function () { return currentView(); },
      /** Arrange mode: { on, view: 'side' | 'room', tool, selected }. */
      setArrange: function (a) {
        Object.keys(a || {}).forEach(function (k) { S.arrange[k] = a[k]; });
        if (!S.arrange.on) { S.arrange.drag = null; S.arrange.painting = false; }
        S.hover = null;
      },
      arrangeHandles: function () { return arrangeHandles().map(function (h) { return Object.assign({}, h, { cx: h.cx / S.dpr, cy: h.cy / S.dpr, x: h.x / S.dpr, y: h.y / S.dpr, w: h.w / S.dpr, h: h.h / S.dpr }); }); },
      cellToScreen: function (x, y) {
        if (currentView() !== 'grid') return null;
        var G = gridGeom();
        return { x: (G.ox + (x + 0.5) * G.c) / S.dpr, y: (G.oy + (y + 0.5) * G.c) / S.dpr };
      },
      debug: function () { return { player: Object.assign({}, S.player), state: S.state, scale: S.scale, disp: S.disp }; },
      worldToScreen: function (x, y) { return { x: sx(x) / S.dpr, y: sy(y) / S.dpr }; },
      screenToWorld: function (x, y) { return { x: wx(x * S.dpr), y: wy(y * S.dpr) }; },
      destroy: function () {
        S.dead = true;
        cancelAnimationFrame(S.raf);
        canvas.removeEventListener('mousemove', onMove);
        canvas.removeEventListener('mouseleave', onLeave);
        canvas.removeEventListener('click', onClick);
        canvas.removeEventListener('mousedown', arrangeDown);
        window.removeEventListener('mouseup', arrangeUp);
      },
    };
  }

  /** Rest pose of a puppet rig (same conventions as Combat Studio's arena / Stage Studio) drawn to a canvas. */
  function renderRig(rig) {
    if (!rig || !rig.views || !rig.views.front) return Promise.resolve(null);
    var nodes = rig.views.front.nodes.filter(function (n) { return n.sprite; })
      .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
    function load(rel) {
      return new Promise(function (resolve) {
        var img = new Image();
        img.onload = function () { resolve(img); };
        img.onerror = function () { resolve(null); };
        img.src = '/api/sprite?path=' + encodeURIComponent(rel);
      });
    }
    return Promise.all(nodes.map(function (n) { return load(rig.spriteRoot + '/' + n.sprite + '.png'); })).then(function (imgs) {
      var minX = Infinity, maxX = -Infinity, minY = Infinity;
      nodes.forEach(function (n, i) {
        var img = imgs[i]; if (!img) return;
        var ax = (n.pivotX == null ? 0.5 : n.pivotX) * img.naturalWidth;
        var ay = (1 - (n.pivotY == null ? 0.5 : n.pivotY)) * img.naturalHeight;
        minX = Math.min(minX, n.x - ax); maxX = Math.max(maxX, n.x - ax + img.naturalWidth);
        minY = Math.min(minY, -n.y - ay);
      });
      if (!isFinite(minX)) return null;
      // Rig y = 0 is the floor: the canvas bottom edge is where the feet stand.
      var c = document.createElement('canvas');
      c.width = Math.ceil(maxX - minX);
      c.height = Math.ceil(-minY);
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

  window.PuzzleStage = { create: create, renderRig: renderRig };
})();
