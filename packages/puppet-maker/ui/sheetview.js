// Zoomable / pannable canvas in "sheet" coordinates (source image pixels).
// Tools receive pointer events already converted to sheet coordinates.

export class SheetView {
  constructor(canvas, container) {
    this.canvas = canvas;
    this.container = container;
    this.ctx = canvas.getContext('2d');
    this.scale = 1;
    this.ox = 0;
    this.oy = 0;
    this.content = { width: 1, height: 1 };
    this.painters = [];
    this.tool = null;
    this.pending = false;
    this.spaceDown = false;
    this.panning = null;
    this.hover = null;
    this.userZoomed = false;
    /** Hand tool: left-drag pans instead of using the current tool. */
    this.panMode = false;
    /** What the plain scroll wheel does: 'zoom' or 'pan' (pinch / Ctrl+wheel always zooms). */
    this.wheelMode = 'zoom';
    this.onViewChange = null;

    new ResizeObserver(() => this.resize()).observe(container);
    canvas.addEventListener('wheel', (e) => this.onWheel(e), { passive: false });
    canvas.addEventListener('pointerdown', (e) => this.onDown(e));
    canvas.addEventListener('pointermove', (e) => this.onMove(e));
    canvas.addEventListener('pointerup', (e) => this.onUp(e));
    canvas.addEventListener('pointerleave', () => {
      this.hover = null;
      this.tool?.leave?.();
      this.requestDraw();
    });
    canvas.addEventListener('dblclick', (e) => !this.panMode && this.tool?.dblclick?.(this.toSheet(e), e));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('keydown', (e) => {
      if (!this.isActive() || isTyping(e)) return;
      if (e.code === 'Space') {
        // don't let Space "click" the last pressed button or scroll the page
        e.preventDefault();
        if (document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur();
        if (!this.spaceDown) {
          this.spaceDown = true;
          canvas.style.cursor = 'grab';
        }
      }
      const step = 80;
      const arrows = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
      if (arrows[e.key] && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        this.panBy(arrows[e.key][0], arrows[e.key][1]);
      }
      if ((e.key === '+' || e.key === '=') && !e.ctrlKey && !e.metaKey) this.zoomBy(1.25);
      if (e.key === '-' && !e.ctrlKey && !e.metaKey) this.zoomBy(0.8);
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spaceDown = false;
        canvas.style.cursor = this.panMode ? 'grab' : this.tool?.cursor || '';
      }
    });
    this.resize();
  }

  resize() {
    const r = this.container.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    this.cssW = Math.max(1, r.width);
    this.cssH = Math.max(1, r.height);
    this.canvas.width = Math.round(this.cssW * dpr);
    this.canvas.height = Math.round(this.cssH * dpr);
    this.dpr = dpr;
    if (!this.userZoomed) this.fit();
    this.requestDraw();
  }

  setContent(width, height, keepView = false) {
    const changed = width !== this.content.width || height !== this.content.height;
    this.content = { width, height };
    if (changed || !keepView) {
      this.userZoomed = false;
      this.fit();
    }
    this.requestDraw();
  }

  /** Fit a rect (sheet coords) into the viewport with a margin. */
  fit(rect) {
    const r = rect || { x: 0, y: 0, width: this.content.width, height: this.content.height };
    const m = 24;
    const s = Math.min((this.cssW - m * 2) / Math.max(1, r.width), (this.cssH - m * 2) / Math.max(1, r.height));
    this.scale = Math.max(0.02, s);
    this.ox = (this.cssW - r.width * this.scale) / 2 - r.x * this.scale;
    this.oy = (this.cssH - r.height * this.scale) / 2 - r.y * this.scale;
    this.requestDraw();
  }

  focus(rect) {
    this.userZoomed = true;
    this.fit(rect);
  }

  toSheet(e) {
    const r = this.canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left - this.ox) / this.scale, y: (e.clientY - r.top - this.oy) / this.scale };
  }

  toScreen(p) {
    return { x: p.x * this.scale + this.ox, y: p.y * this.scale + this.oy };
  }

  /** Length in sheet units that appears as `n` CSS pixels on screen. */
  px(n) {
    return n / this.scale;
  }

  /** Visible and in the document (keyboard shortcuts only apply then). */
  isActive() {
    return !!this.canvas.offsetParent && !this.canvas.hidden;
  }

  onWheel(e) {
    e.preventDefault();
    const r = this.canvas.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    // pinch gestures arrive as ctrl+wheel; Shift+wheel always pans sideways
    const zoom = e.ctrlKey || e.metaKey || (this.wheelMode === 'zoom' && !e.shiftKey);
    if (!zoom) {
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX;
      const dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
      this.panBy(-dx, -dy);
      return;
    }
    const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    this.zoomAt(mx, my, k);
  }

  zoomAt(mx, my, k) {
    const ns = Math.min(40, Math.max(0.02, this.scale * k));
    this.ox = mx - ((mx - this.ox) * ns) / this.scale;
    this.oy = my - ((my - this.oy) * ns) / this.scale;
    this.scale = ns;
    this.userZoomed = true;
    this.requestDraw();
    this.onViewChange?.();
  }

  /** Zoom around the centre of the viewport. */
  zoomBy(k) {
    this.zoomAt(this.cssW / 2, this.cssH / 2, k);
  }

  panBy(dx, dy) {
    this.ox += dx;
    this.oy += dy;
    this.userZoomed = true;
    this.requestDraw();
  }

  onDown(e) {
    if (e.button === 1 || e.button === 2 || this.spaceDown || (this.panMode && e.button === 0)) {
      if (e.button === 2 && this.tool?.contextClick) {
        const handled = this.tool.contextClick(this.toSheet(e), e);
        if (handled) return;
      }
      this.panning = { x: e.clientX, y: e.clientY, ox: this.ox, oy: this.oy };
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.style.cursor = 'grabbing';
      return;
    }
    if (this.tool?.down) {
      this.canvas.setPointerCapture(e.pointerId);
      this.tool.down(this.toSheet(e), e);
    }
  }

  onMove(e) {
    if (this.panning) {
      this.ox = this.panning.ox + e.clientX - this.panning.x;
      this.oy = this.panning.oy + e.clientY - this.panning.y;
      this.userZoomed = true;
      this.requestDraw();
      return;
    }
    const p = this.toSheet(e);
    this.hover = p;
    if (!this.panMode) this.tool?.move?.(p, e);
    this.requestDraw();
  }

  onUp(e) {
    if (this.panning) {
      this.panning = null;
      this.canvas.style.cursor = this.spaceDown || this.panMode ? 'grab' : this.tool?.cursor || '';
      return;
    }
    this.tool?.up?.(this.toSheet(e), e);
  }

  setTool(tool) {
    this.tool = tool;
    this.canvas.style.cursor = this.panMode ? 'grab' : tool?.cursor || '';
    this.requestDraw();
  }

  setPanMode(on) {
    this.panMode = on;
    this.canvas.style.cursor = on ? 'grab' : this.tool?.cursor || '';
  }

  requestDraw() {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      this.draw();
    });
  }

  draw() {
    const { ctx, dpr } = this;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.setTransform(dpr * this.scale, 0, 0, dpr * this.scale, dpr * this.ox, dpr * this.oy);
    ctx.imageSmoothingEnabled = this.scale < 2;
    for (const paint of this.painters) {
      ctx.save();
      paint(ctx, this);
      ctx.restore();
    }
    if (this.tool?.paint) {
      ctx.save();
      this.tool.paint(ctx, this);
      ctx.restore();
    }
  }
}

function isTyping(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT');
}

/** Draws a checkerboard behind the sheet area (in sheet coordinates). */
export function paintChecker(ctx, view, w, h, a = '#1f2937', b = '#111827') {
  const cell = Math.max(8, view.px(12));
  ctx.fillStyle = b;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = a;
  for (let y = 0, r = 0; y < h; y += cell, r++) {
    for (let x = (r % 2) * cell; x < w; x += cell * 2) ctx.fillRect(x, y, Math.min(cell, w - x), Math.min(cell, h - y));
  }
}

/** Loads an image URL; resolves with the HTMLImageElement. */
export function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load ' + url));
    img.src = url;
  });
}

/** Reads an image into ImageData (same size). */
export function imageData(img) {
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  return g.getImageData(0, 0, c.width, c.height);
}

/** Converts an index map (ImageData) into a coloured overlay canvas. */
export function colorizeMap(data, colorOf) {
  const c = document.createElement('canvas');
  c.width = data.width;
  c.height = data.height;
  const g = c.getContext('2d');
  const out = g.createImageData(data.width, data.height);
  const src = data.data;
  const dst = out.data;
  const cache = new Map();
  for (let i = 0; i < src.length; i += 4) {
    if (src[i + 3] === 0) continue;
    const key = src[i] + src[i + 1] * 256;
    let col = cache.get(key);
    if (col === undefined) {
      col = colorOf(key);
      cache.set(key, col);
    }
    if (!col) continue;
    dst[i] = col[0];
    dst[i + 1] = col[1];
    dst[i + 2] = col[2];
    dst[i + 3] = col[3] ?? 255;
  }
  g.putImageData(out, 0, 0);
  return c;
}

/** Draws the outline of map regions (pixels whose neighbour differs) in a colour. */
export function outlineMap(data, colorOf) {
  const c = document.createElement('canvas');
  c.width = data.width;
  c.height = data.height;
  const g = c.getContext('2d');
  const out = g.createImageData(data.width, data.height);
  const w = data.width;
  const h = data.height;
  const src = data.data;
  const key = (i) => (src[i * 4 + 3] ? src[i * 4] + src[i * 4 + 1] * 256 : 0);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const k = key(i);
      if (!k) continue;
      const edge =
        x === 0 || y === 0 || x === w - 1 || y === h - 1 ||
        key(i - 1) !== k || key(i + 1) !== k || key(i - w) !== k || key(i + w) !== k;
      if (!edge) continue;
      const col = colorOf(k);
      if (!col) continue;
      out.data[i * 4] = col[0];
      out.data[i * 4 + 1] = col[1];
      out.data[i * 4 + 2] = col[2];
      out.data[i * 4 + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  return c;
}
