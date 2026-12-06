/* Stage Creator — shared canvas drawing helpers (colours, glyphs, hatching). Exposed as window.SCDraw. */
(function () {
  'use strict';

  function hexToRgb(hex) {
    var h = String(hex || '#000').replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    var n = parseInt(h.slice(0, 6), 16);
    if (isNaN(n)) n = 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function rgbToHex(rgb) {
    return '#' + rgb.map(function (v) {
      var c = Math.max(0, Math.min(255, Math.round(v)));
      return (c < 16 ? '0' : '') + c.toString(16);
    }).join('');
  }

  function mix(a, b, t) {
    var x = hexToRgb(a);
    var y = hexToRgb(b);
    return rgbToHex([x[0] + (y[0] - x[0]) * t, x[1] + (y[1] - x[1]) * t, x[2] + (y[2] - x[2]) * t]);
  }

  /** f < 0 darkens towards black, f > 0 lightens towards white. */
  function shade(hex, f) {
    return f < 0 ? mix(hex, '#000000', -f) : mix(hex, '#ffffff', f);
  }

  function rgba(hex, a) {
    var c = hexToRgb(hex);
    return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')';
  }

  /** Colour for a height level in the height ramp (deep blue-grey → warm sand). */
  function heightRamp(level, maxLevel) {
    var t = maxLevel > 0 ? Math.max(0, Math.min(1, level / maxLevel)) : 0;
    return t < 0.5 ? mix('#28425e', '#6fa37a', t * 2) : mix('#6fa37a', '#f3e3a1', (t - 0.5) * 2);
  }

  function polyPath(ctx, pts) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
  }

  /** Diagonal hatch lines clipped to a polygon. */
  function hatchPoly(ctx, pts, color, spacing, width) {
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    pts.forEach(function (p) {
      minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
      minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
    });
    ctx.save();
    polyPath(ctx, pts);
    ctx.clip();
    ctx.strokeStyle = color;
    ctx.lineWidth = width || 1;
    ctx.beginPath();
    var sp = spacing || 6;
    for (var d = minX - (maxY - minY); d < maxX; d += sp) {
      ctx.moveTo(d, maxY);
      ctx.lineTo(d + (maxY - minY), minY);
    }
    ctx.stroke();
    ctx.restore();
  }

  function hatchRect(ctx, x, y, w, h, color, spacing, width) {
    hatchPoly(ctx, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], color, spacing, width);
  }

  /**
   * A small top-down glyph for an overlay item, centred on (cx, cy), fitting in `size` px.
   */
  function overlayGlyph(ctx, glyph, color, cx, cy, size) {
    var r = size * 0.36;
    ctx.save();
    ctx.lineWidth = Math.max(1, size * 0.06);
    switch (glyph) {
      case 'tree':
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = shade(color, 0.25);
        ctx.beginPath(); ctx.arc(cx - r * 0.3, cy - r * 0.3, r * 0.45, 0, Math.PI * 2); ctx.fill();
        break;
      case 'pine':
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.moveTo(cx, cy - r * 1.1); ctx.lineTo(cx + r, cy + r * 0.8); ctx.lineTo(cx - r, cy + r * 0.8); ctx.closePath(); ctx.fill();
        break;
      case 'bush':
        ctx.fillStyle = color;
        [[-0.35, 0.1], [0.35, 0.1], [0, -0.25]].forEach(function (o) {
          ctx.beginPath(); ctx.arc(cx + o[0] * r, cy + o[1] * r, r * 0.5, 0, Math.PI * 2); ctx.fill();
        });
        break;
      case 'rock':
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(cx - r, cy + r * 0.5); ctx.lineTo(cx - r * 0.6, cy - r * 0.6); ctx.lineTo(cx + r * 0.4, cy - r * 0.8);
        ctx.lineTo(cx + r, cy + r * 0.2); ctx.lineTo(cx + r * 0.5, cy + r * 0.8); ctx.closePath(); ctx.fill();
        ctx.strokeStyle = shade(color, -0.35); ctx.stroke();
        break;
      case 'grass':
        ctx.strokeStyle = color;
        ctx.beginPath();
        for (var i = -2; i <= 2; i++) { ctx.moveTo(cx + i * r * 0.35, cy + r * 0.7); ctx.lineTo(cx + i * r * 0.5, cy - r * 0.7); }
        ctx.stroke();
        break;
      case 'flowers':
        [[-0.5, -0.3], [0.4, -0.5], [0, 0.4], [0.6, 0.4], [-0.5, 0.5]].forEach(function (o, i) {
          ctx.fillStyle = i % 2 ? color : '#FDE68A';
          ctx.beginPath(); ctx.arc(cx + o[0] * r, cy + o[1] * r, r * 0.22, 0, Math.PI * 2); ctx.fill();
        });
        break;
      case 'fence':
        ctx.strokeStyle = color; ctx.lineWidth = Math.max(1.5, size * 0.1);
        ctx.beginPath(); ctx.moveTo(cx - r * 1.2, cy - r * 0.2); ctx.lineTo(cx + r * 1.2, cy - r * 0.2);
        ctx.moveTo(cx - r * 1.2, cy + r * 0.3); ctx.lineTo(cx + r * 1.2, cy + r * 0.3); ctx.stroke();
        break;
      case 'crate':
        ctx.fillStyle = color; ctx.fillRect(cx - r * 0.8, cy - r * 0.8, r * 1.6, r * 1.6);
        ctx.strokeStyle = shade(color, -0.4); ctx.strokeRect(cx - r * 0.8, cy - r * 0.8, r * 1.6, r * 1.6);
        ctx.beginPath(); ctx.moveTo(cx - r * 0.8, cy - r * 0.8); ctx.lineTo(cx + r * 0.8, cy + r * 0.8); ctx.stroke();
        break;
      default:
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(cx, cy, r * 0.7, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  /** A five-point star (special objects). */
  function star(ctx, cx, cy, r, fill, stroke) {
    ctx.beginPath();
    for (var i = 0; i < 10; i++) {
      var a = -Math.PI / 2 + (i * Math.PI) / 5;
      var rr = i % 2 ? r * 0.45 : r;
      ctx[i ? 'lineTo' : 'moveTo'](cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
    }
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  }

  /** A small padlock icon centred at (cx, cy). */
  function lockIcon(ctx, cx, cy, s, color) {
    ctx.save();
    ctx.strokeStyle = color || '#fde68a';
    ctx.fillStyle = color || '#fde68a';
    ctx.lineWidth = Math.max(1, s * 0.14);
    ctx.beginPath();
    ctx.arc(cx, cy - s * 0.1, s * 0.28, Math.PI, 0);
    ctx.stroke();
    ctx.fillRect(cx - s * 0.4, cy - s * 0.1, s * 0.8, s * 0.55);
    ctx.restore();
  }

  function label(ctx, text, x, y, opts) {
    var o = opts || {};
    ctx.save();
    ctx.font = (o.weight || '600') + ' ' + (o.size || 11) + 'px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = o.align || 'center';
    ctx.textBaseline = o.baseline || 'middle';
    var w = ctx.measureText(text).width;
    if (o.bg) {
      var pad = 3;
      var bx = o.align === 'left' ? x - pad : o.align === 'right' ? x - w - pad : x - w / 2 - pad;
      ctx.fillStyle = o.bg;
      ctx.fillRect(bx, y - (o.size || 11) / 2 - 2, w + pad * 2, (o.size || 11) + 4);
    }
    ctx.fillStyle = o.color || '#fff';
    ctx.fillText(text, x, y);
    ctx.restore();
  }

  /** Sizes a canvas' backing store to its CSS box × devicePixelRatio; returns {w, h, dpr}. */
  function fitCanvas(canvas) {
    var dpr = window.devicePixelRatio || 1;
    var rect = canvas.getBoundingClientRect();
    var w = Math.max(50, Math.floor(rect.width));
    var h = Math.max(50, Math.floor(rect.height));
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    return { w: w, h: h, dpr: dpr };
  }

  window.SCDraw = {
    hexToRgb: hexToRgb, rgbToHex: rgbToHex, mix: mix, shade: shade, rgba: rgba, heightRamp: heightRamp,
    polyPath: polyPath, hatchPoly: hatchPoly, hatchRect: hatchRect, overlayGlyph: overlayGlyph, star: star,
    lockIcon: lockIcon, label: label, fitCanvas: fitCanvas,
  };
})();
