// Section modules rendered inside the Create / Edit workspace (see importer.js `host()`).
// Each module exports: enter(host) (async data loading), render(host), leave().
import * as outfit from './outfit.js';
import * as face from './face.js';
import * as animate from './animate.js';
import * as size from './size.js';

const MODS = { outfit, face, animate, size };
let current = null;

export const sections = {
  async enter(step, host) {
    await MODS[step]?.enter?.(host);
  },
  render(step, host) {
    const mod = MODS[step];
    if (current && current !== mod) current.leave?.();
    current = mod || null;
    for (const k of ['controls', 'toolbar', 'strip', 'inspector']) host.dom[k].innerHTML = '';
    mod?.render(host);
  },
  leave(step) {
    const mod = MODS[step];
    if (mod) mod.leave?.();
    if (current === mod) current = null;
  },
  hide() {
    if (current) current.leave?.();
    current = null;
  },
};

/** A canvas owned by a section, filling the viewport (created once, shown while active). */
export function sectionCanvas(host, id) {
  let c = document.getElementById(id);
  if (!c) {
    c = document.createElement('canvas');
    c.id = id;
    c.className = 'sec-canvas';
    host.dom.viewport.appendChild(c);
  }
  for (const other of host.dom.viewport.querySelectorAll('.sec-canvas')) other.hidden = other !== c;
  c.hidden = false;
  const r = host.dom.viewport.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(200, Math.round(r.width * dpr));
  const h = Math.max(200, Math.round(r.height * dpr));
  if (c.width !== w || c.height !== h) {
    c.width = w;
    c.height = h;
  }
  return c;
}

export function hideSectionCanvases(host) {
  for (const c of host.dom.viewport.querySelectorAll('.sec-canvas')) c.hidden = true;
}
