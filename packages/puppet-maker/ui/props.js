// Props used by interaction clips (treasure chest, door). A prop's open amount comes from the
// clip's `prop` channel (0 closed … 1 open), so the lid / door moves in sync with the hands.
// Drawing rules are documented in docs/puppets/animation-set.md (game engines mirror them).
import { loadImg } from './renderer.js';

export function preloadProp(prop) {
  return prop ? Object.values(prop.sprites).map((s) => loadImg(s + '.png')) : [];
}

/**
 * Draws a prop standing on the ground line.
 * place: { x (canvas px of the prop's bottom-centre), groundY, pxPerUnit (canvas px per world unit) }
 */
export function drawProp(ctx, prop, open, place) {
  if (!prop) return;
  const p = Math.max(0, Math.min(1, open || 0));
  const W = prop.size[0] * place.pxPerUnit;
  const img = (k) => {
    const i = loadImg(prop.sprites[k] + '.png');
    return i && i.complete && i.naturalWidth ? i : null;
  };
  ctx.save();
  if (prop.kind === 'chest') {
    const base = img('base');
    const lid = img('lid');
    const inside = img('inside');
    if (!base || !lid) return ctx.restore();
    const bh = (base.naturalHeight / base.naturalWidth) * W;
    const top = place.groundY - bh;
    const lw = W * (lid.naturalWidth / base.naturalWidth);
    const lh = (lid.naturalHeight / lid.naturalWidth) * lw;
    if (inside && p > 0.02) {
      const ih = (inside.naturalHeight / inside.naturalWidth) * W;
      ctx.drawImage(inside, place.x - W / 2, top - ih * 0.55 * p, W, ih);
    }
    ctx.drawImage(base, place.x - W / 2, top, W, bh);
    // the lid swings back on its hinge: it rises, foreshortens and shows the loot below it
    const sy = 1 - 0.6 * p;
    ctx.translate(place.x, top - lh * 0.62 * p);
    ctx.scale(1, sy);
    ctx.drawImage(lid, -lw / 2, -lh + lh * 0.12, lw, lh);
  } else if (prop.kind === 'door') {
    const frame = img('frame');
    const light = img('light');
    const panel = img('panel');
    if (!frame || !panel) return ctx.restore();
    const fh = (frame.naturalHeight / frame.naturalWidth) * W;
    // doorway inside the frame (frame art: 320 wide, opening from 50 to 270, full height below the arch)
    const dx = W * (50 / 320);
    const dw = W * (220 / 320);
    const dh = (panel.naturalHeight / panel.naturalWidth) * dw;
    const left = place.x - W / 2;
    if (light && p > 0.01) ctx.drawImage(light, left + dx, place.groundY - dh, dw, dh);
    // the panel swings away on its left hinge (seen edge-on as it opens)
    const sx = 1 - 0.82 * p;
    ctx.save();
    ctx.translate(left + dx, place.groundY - dh);
    ctx.scale(sx, 1);
    ctx.filter = p > 0 ? `brightness(${1 - 0.35 * p})` : 'none';
    ctx.drawImage(panel, 0, 0, dw, dh);
    ctx.restore();
    ctx.drawImage(frame, left, place.groundY - fh, W, fh);
  }
  ctx.restore();
}

/** Where a clip's prop stands (canvas px) for a puppet drawn at cx/groundY. */
export function propPlacement(clip, puppet, cx, groundY, scaleFactor, facing = 1) {
  const rig = puppet?.rig || puppet?.rigSpec;
  const rigH = rig?.height || 550;
  const units = puppet?.size?.height || 2.2;
  const at = clip?.propAt || [0.45, 0];
  return {
    x: cx + at[0] * rigH * scaleFactor * facing,
    groundY: groundY - at[1] * rigH * scaleFactor,
    pxPerUnit: (rigH / units) * scaleFactor,
  };
}
