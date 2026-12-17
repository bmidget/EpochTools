import type { FaceSetDefinition } from '../../../../shared/src/schemas.ts';
import type { RgbaImage } from '../spriteImport/raster.ts';
import { Painter, Path, type Pt, type Rgba, downsample2, ellipsePath, hex, polyPath } from './vector.ts';

/**
 * Built-in face feature library (eyes / noses / mouths), generated from code so it is
 * reproducible and easy to extend: `node packages/puppet-maker/scripts/generate-puppet-art.ts`.
 *
 * Conventions (docs/puppets/face.md):
 *  - eyes are drawn as the *screen-left* eye (inner corner on the right); the other eye is the
 *    mirror image. Brows are part of the eye art for the expressions that need them.
 *  - every set provides idle, blink, happy, angry, sad, surprised, hurt, dizzy (+ talk for mouths).
 *  - sprites are transparent PNGs; `size` is the default drawn width as a fraction of head width.
 */

const INK = hex('#2b1d16');
const WHITE = hex('#fffaf3');
const MOUTH = hex('#5b2121');
const TONGUE = hex('#e0707a');
const TOOTH = hex('#fffdf8');
const SHADE = hex('#c97d60', 0.55);

export interface GeneratedFaceSet {
  def: FaceSetDefinition;
  images: Record<string, RgbaImage>;
}

type Draw = (p: Painter, W: number, H: number) => void;

function render(w: number, h: number, draw: Draw): RgbaImage {
  const p = new Painter(w * 2, h * 2);
  draw(p, w * 2, h * 2);
  return downsample2(p.img);
}

/** Off while rendering the brow-less copies of eye art (eyes worn together with a brows feature). */
let BROWS_ON = true;

function sameImage(a: RgbaImage, b: RgbaImage): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  for (let i = 0; i < a.data.length; i++) if (Math.abs(a.data[i]! - b.data[i]!) > 2) return false;
  return true;
}

function makeSet(
  id: string,
  feature: FaceSetDefinition['feature'],
  name: string,
  size: number,
  w: number,
  h: number,
  variants: Record<string, Draw>,
  tags: string[] = []
): GeneratedFaceSet {
  const images: Record<string, RgbaImage> = {};
  const names: Record<string, string> = {};
  const browless: Record<string, string> = {};
  for (const [k, draw] of Object.entries(variants)) {
    images[k] = render(w, h, draw);
    names[k] = k;
    if (feature === 'eyes') {
      BROWS_ON = false;
      const bare = render(w, h, draw);
      BROWS_ON = true;
      if (!sameImage(bare, images[k]!)) {
        images[`${k}_nobrow`] = bare;
        browless[k] = `${k}_nobrow`;
      }
    }
  }
  return {
    def: {
      id,
      feature,
      name,
      spriteRoot: `FaceParts/${id}`,
      variants: names,
      ...(Object.keys(browless).length ? { browless } : {}),
      ...(feature === 'eyes' || feature === 'brows' ? { mirror: true } : {}),
      size,
      aspect: Math.round((h / w) * 1000) / 1000,
      tags,
    },
    images,
  };
}

// ---------------------------------------------------------------------------
// Shared eye strokes (screen-left eye: inner corner toward +x)
// ---------------------------------------------------------------------------

function closedArc(p: Painter, W: number, H: number, cy: number, half: number, bulge: number, lw: number): void {
  const cx = W * 0.5;
  p.stroke(new Path().moveTo(cx - half, cy).quadTo(cx, cy + bulge, cx + half, cy), INK, lw);
}

function happyArc(p: Painter, W: number, cy: number, half: number, lift: number, lw: number): void {
  const cx = W * 0.5;
  p.stroke(new Path().moveTo(cx - half, cy + lift * 0.35).quadTo(cx, cy - lift, cx + half, cy + lift * 0.35), INK, lw);
}

function chevron(p: Painter, W: number, cy: number, half: number, lw: number): void {
  const cx = W * 0.5;
  // '>' pointing toward the nose (screen-left eye)
  p.stroke(polyPath([[cx - half, cy - half * 0.8], [cx + half * 0.8, cy], [cx - half, cy + half * 0.8]], false), INK, lw);
}

function spiral(p: Painter, W: number, cy: number, r: number, lw: number): void {
  const cx = W * 0.5;
  const path = new Path();
  const turns = 2.4;
  const n = 90;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const a = t * turns * Math.PI * 2;
    const rr = r * t;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  }
  p.stroke(path, INK, lw);
}

/** Brow: `slant` > 0 = inner end lower (angry), < 0 = inner end higher (sad). */
function brow(p: Painter, W: number, y: number, half: number, slant: number, lw: number, arch = 0): void {
  if (!BROWS_ON) return;
  const cx = W * 0.5;
  p.stroke(new Path().moveTo(cx - half, y - slant).quadTo(cx, y - arch - (slant * 0.1), cx + half, y + slant), INK, lw);
}

// ---------------------------------------------------------------------------
// Eye sets
// ---------------------------------------------------------------------------

function eyesBead(): GeneratedFaceSet {
  const W0 = 80;
  const H0 = 100;
  const eye = (rx: number, ry: number, hl = true): Draw => (p, W, H) => {
    const cx = W * 0.5;
    const cy = H * 0.6;
    p.fill(ellipsePath(cx, cy, W * rx, W * ry), INK);
    if (hl) p.fill(ellipsePath(cx - W * rx * 0.3, cy - W * ry * 0.4, W * rx * 0.32, W * rx * 0.32), WHITE);
  };
  const lw = 9;
  return makeSet('eyes_bead', 'eyes', 'Bead', 0.15, W0, H0, {
    idle: eye(0.17, 0.24),
    blink: (p, W, H) => closedArc(p, W, H, H * 0.62, W * 0.24, H * 0.07, lw),
    happy: (p, W, H) => happyArc(p, W, H * 0.62, W * 0.24, H * 0.12, lw),
    angry: (p, W, H) => {
      const cx = W * 0.5;
      const cy = H * 0.62;
      p.setClip(polyPath([[0, cy - H * 0.14], [W, cy - H * 0.02], [W, H], [0, H]]));
      p.fill(ellipsePath(cx, cy, W * 0.17, W * 0.22), INK);
      p.setClip(null);
      brow(p, W, H * 0.28, W * 0.3, H * 0.07, lw);
    },
    sad: (p, W, H) => {
      const cx = W * 0.5;
      const cy = H * 0.64;
      p.setClip(polyPath([[0, cy - H * 0.04], [W, cy - H * 0.15], [W, H], [0, H]]));
      p.fill(ellipsePath(cx, cy, W * 0.16, W * 0.21), INK);
      p.setClip(null);
      p.fill(ellipsePath(cx - W * 0.05, cy - W * 0.02, W * 0.05, W * 0.05), WHITE);
      brow(p, W, H * 0.3, W * 0.28, -H * 0.06, lw);
    },
    surprised: (p, W, H) => {
      eye(0.19, 0.27)(p, W, H);
      brow(p, W, H * 0.14, W * 0.26, 0, lw, H * 0.05);
    },
    hurt: (p, W, H) => chevron(p, W, H * 0.6, W * 0.26, lw),
    dizzy: (p, W, H) => spiral(p, W, H * 0.6, W * 0.3, 7),
  }, ['chibi', 'simple']);
}

function scleraEye(
  iris: Rgba,
  o: { rx: number; ry: number; ir: number; cy?: number; lash?: boolean; iy?: number; irY?: number } 
): (p: Painter, W: number, H: number, lid?: 'angry' | 'sad' | 'sleepy' | null, scale?: number) => void {
  return (p, W, H, lid = null, scale = 1) => {
    const cx = W * 0.5;
    const cy = H * (o.cy ?? 0.6);
    const rx = W * o.rx * scale;
    const ry = W * o.ry * scale;
    const shape = ellipsePath(cx, cy, rx, ry);
    let clip: Path | null = null;
    if (lid === 'angry') clip = polyPath([[0, cy - ry * 0.55], [W, cy - ry * 0.05], [W, H], [0, H]]);
    if (lid === 'sad') clip = polyPath([[0, cy - ry * 0.05], [W, cy - ry * 0.6], [W, H], [0, H]]);
    if (lid === 'sleepy') clip = polyPath([[0, cy - ry * 0.1], [W, cy - ry * 0.1], [W, H], [0, H]]);
    if (clip) p.setClip(clip);
    p.fill(shape, WHITE);
    const ir = W * o.ir * (lid === null && scale > 1 ? 0.75 : 1);
    const iy = cy + ry * (o.iy ?? 0.08);
    const irY = ir * (o.irY ?? 1.1);
    p.fill(ellipsePath(cx + rx * 0.08, iy, ir, irY), iris);
    p.fill(ellipsePath(cx + rx * 0.08, iy, ir * 0.5, irY * 0.5), INK);
    p.fill(ellipsePath(cx + rx * 0.08 - ir * 0.35, iy - irY * 0.4, ir * 0.3, ir * 0.3), WHITE);
    p.setClip(null);
    // outline: full ellipse, or the lid line + the lower arc
    if (!clip) p.stroke(new Path().arc(cx, cy, rx, ry, 0, Math.PI * 2), INK, W * 0.075);
    else {
      p.setClip(clip);
      p.stroke(new Path().arc(cx, cy, rx, ry, 0, Math.PI * 2), INK, W * 0.075);
      p.setClip(null);
      const edge = lid === 'angry' ? [cy - ry * 0.55, cy - ry * 0.05] : lid === 'sad' ? [cy - ry * 0.05, cy - ry * 0.6] : [cy - ry * 0.1, cy - ry * 0.1];
      p.stroke(polyPath([[cx - rx * 1.08, edge[0]! + (edge[1]! - edge[0]!) * (0.5 - (rx * 1.08) / W)], [cx + rx * 1.08, edge[0]! + (edge[1]! - edge[0]!) * (0.5 + (rx * 1.08) / W)]], false), INK, W * 0.1);
    }
    if (o.lash) {
      // upper lash with a wing at the outer corner (left)
      p.stroke(new Path().arc(cx, cy, rx * 1.02, ry * 1.02, Math.PI * 1.05, Math.PI * 1.95), INK, W * 0.11);
      p.stroke(new Path().moveTo(cx - rx * 0.95, cy - ry * 0.25).lineTo(cx - rx * 1.35, cy - ry * 0.55), INK, W * 0.07);
    }
  };
}

function eyesRound(): GeneratedFaceSet {
  const W0 = 84;
  const H0 = 104;
  const eye = scleraEye(hex('#7a4a2a'), { rx: 0.3, ry: 0.33, ir: 0.18, cy: 0.6 });
  const lw = 8;
  return makeSet('eyes_round', 'eyes', 'Round', 0.23, W0, H0, {
    idle: (p, W, H) => eye(p, W, H),
    blink: (p, W, H) => closedArc(p, W, H, H * 0.64, W * 0.3, H * 0.08, lw),
    happy: (p, W, H) => happyArc(p, W, H * 0.64, W * 0.3, H * 0.13, lw),
    angry: (p, W, H) => {
      eye(p, W, H, 'angry');
      brow(p, W, H * 0.2, W * 0.34, H * 0.08, lw + 1);
    },
    sad: (p, W, H) => {
      eye(p, W, H, 'sad');
      brow(p, W, H * 0.22, W * 0.32, -H * 0.07, lw);
    },
    surprised: (p, W, H) => {
      eye(p, W, H, null, 1.12);
      brow(p, W, H * 0.1, W * 0.3, 0, lw, H * 0.05);
    },
    hurt: (p, W, H) => chevron(p, W, H * 0.6, W * 0.3, lw + 1),
    dizzy: (p, W, H) => {
      p.fill(ellipsePath(W * 0.5, H * 0.6, W * 0.3, W * 0.33), WHITE);
      p.stroke(new Path().arc(W * 0.5, H * 0.6, W * 0.3, W * 0.33, 0, Math.PI * 2), INK, W * 0.075);
      spiral(p, W, H * 0.6, W * 0.22, 6);
    },
  }, ['classic']);
}

function eyesSparkle(): GeneratedFaceSet {
  const W0 = 84;
  const H0 = 112;
  const eye = scleraEye(hex('#3f78c9'), { rx: 0.28, ry: 0.38, ir: 0.22, cy: 0.6, lash: true, iy: 0.05, irY: 1.3 });
  const lw = 8;
  return makeSet('eyes_sparkle', 'eyes', 'Sparkle', 0.25, W0, H0, {
    idle: (p, W, H) => {
      eye(p, W, H);
      p.fill(ellipsePath(W * 0.6, H * 0.7, W * 0.05, W * 0.05), WHITE);
    },
    blink: (p, W, H) => {
      closedArc(p, W, H, H * 0.66, W * 0.3, H * 0.07, lw + 1);
      p.stroke(new Path().moveTo(W * 0.22, H * 0.66).lineTo(W * 0.12, H * 0.6), INK, 6);
    },
    happy: (p, W, H) => happyArc(p, W, H * 0.66, W * 0.3, H * 0.13, lw + 1),
    angry: (p, W, H) => {
      eye(p, W, H, 'angry');
      brow(p, W, H * 0.16, W * 0.34, H * 0.07, lw);
    },
    sad: (p, W, H) => {
      eye(p, W, H, 'sad');
      brow(p, W, H * 0.18, W * 0.32, -H * 0.07, lw);
      p.fill(ellipsePath(W * 0.64, H * 0.9, W * 0.05, W * 0.07), hex('#8fd3ff'));
    },
    surprised: (p, W, H) => {
      eye(p, W, H, null, 1.08);
      brow(p, W, H * 0.07, W * 0.3, 0, lw - 1, H * 0.04);
    },
    hurt: (p, W, H) => chevron(p, W, H * 0.62, W * 0.3, lw + 1),
    dizzy: (p, W, H) => spiral(p, W, H * 0.6, W * 0.3, 6),
  }, ['anime', 'big']);
}

function eyesSleepy(): GeneratedFaceSet {
  const W0 = 84;
  const H0 = 100;
  const eye = scleraEye(hex('#5d7d3a'), { rx: 0.3, ry: 0.3, ir: 0.17, cy: 0.6 });
  const lw = 8;
  return makeSet('eyes_sleepy', 'eyes', 'Sleepy', 0.23, W0, H0, {
    idle: (p, W, H) => eye(p, W, H, 'sleepy'),
    blink: (p, W, H) => closedArc(p, W, H, H * 0.64, W * 0.3, H * 0.06, lw),
    happy: (p, W, H) => happyArc(p, W, H * 0.64, W * 0.3, H * 0.1, lw),
    angry: (p, W, H) => {
      eye(p, W, H, 'angry');
      brow(p, W, H * 0.24, W * 0.32, H * 0.06, lw);
    },
    sad: (p, W, H) => {
      eye(p, W, H, 'sad');
      brow(p, W, H * 0.26, W * 0.3, -H * 0.06, lw);
    },
    surprised: (p, W, H) => {
      eye(p, W, H, null, 1.05);
      brow(p, W, H * 0.14, W * 0.28, 0, lw, H * 0.04);
    },
    hurt: (p, W, H) => chevron(p, W, H * 0.6, W * 0.28, lw),
    dizzy: (p, W, H) => spiral(p, W, H * 0.6, W * 0.26, 6),
  }, ['calm']);
}

function eyesFierce(): GeneratedFaceSet {
  const W0 = 90;
  const H0 = 96;
  const almond = (W: number, H: number, cy: number, tilt: number, open = 1) => {
    const cx = W * 0.5;
    const hw = W * 0.36;
    const ht = H * 0.17 * open;
    // outer corner (left) a bit higher: fierce upswept look
    return new Path()
      .moveTo(cx - hw, cy - tilt)
      .quadTo(cx - hw * 0.1, cy - ht * 2 - tilt * 0.3, cx + hw, cy + tilt * 0.4)
      .quadTo(cx, cy + ht * 1.6, cx - hw, cy - tilt)
      .close();
  };
  const draw = (lid: 'angry' | null, open = 1, browSlant = 0): Draw => (p, W, H) => {
    const cy = H * 0.62;
    const shape = almond(W, H, cy, H * 0.05, open);
    p.setClip(shape);
    p.fill(shape, WHITE);
    p.fill(ellipsePath(W * 0.56, cy - H * 0.02, W * 0.13, W * 0.15), hex('#b5651d'));
    p.fill(ellipsePath(W * 0.56, cy - H * 0.02, W * 0.05, W * 0.11), INK);
    if (lid === 'angry') p.fill(polyPath([[0, 0], [W, 0], [W, cy - H * 0.02], [0, cy - H * 0.17]]), INK);
    p.setClip(null);
    p.stroke(almond(W, H, cy, H * 0.05, open), INK, W * 0.07);
    if (browSlant) brow(p, W, H * 0.26, W * 0.36, browSlant * H, 9);
  };
  const lw = 9;
  return makeSet('eyes_fierce', 'eyes', 'Fierce', 0.24, W0, H0, {
    idle: draw(null),
    blink: (p, W, H) => p.stroke(new Path().moveTo(W * 0.14, H * 0.6).quadTo(W * 0.5, H * 0.7, W * 0.86, H * 0.64), INK, lw),
    happy: (p, W, H) => happyArc(p, W, H * 0.66, W * 0.34, H * 0.1, lw),
    angry: draw('angry', 1, 0.08),
    sad: draw(null, 0.8, -0.07),
    surprised: draw(null, 1.35, 0),
    hurt: (p, W, H) => chevron(p, W, H * 0.6, W * 0.3, lw),
    dizzy: (p, W, H) => spiral(p, W, H * 0.6, W * 0.28, 6),
  }, ['sharp', 'villain']);
}

function eyesButton(): GeneratedFaceSet {
  const W0 = 64;
  const H0 = 80;
  const dot = (r: number): Draw => (p, W, H) => {
    p.fill(ellipsePath(W * 0.5, H * 0.6, W * r, W * r), INK);
    p.fill(ellipsePath(W * 0.42, H * 0.54, W * r * 0.32, W * r * 0.32), WHITE);
    p.fill(ellipsePath(W * 0.58, H * 0.66, W * r * 0.14, W * r * 0.14), WHITE);
  };
  const lw = 8;
  return makeSet('eyes_button', 'eyes', 'Button', 0.12, W0, H0, {
    idle: dot(0.2),
    blink: (p, W, H) => closedArc(p, W, H, H * 0.62, W * 0.24, H * 0.06, lw),
    happy: (p, W, H) => happyArc(p, W, H * 0.64, W * 0.24, H * 0.1, lw),
    angry: (p, W, H) => {
      dot(0.19)(p, W, H);
      brow(p, W, H * 0.3, W * 0.3, H * 0.08, lw);
    },
    sad: (p, W, H) => {
      dot(0.18)(p, W, H);
      brow(p, W, H * 0.32, W * 0.28, -H * 0.07, lw);
    },
    surprised: (p, W, H) => {
      p.fill(ellipsePath(W * 0.5, H * 0.6, W * 0.24, W * 0.24), WHITE);
      p.stroke(new Path().arc(W * 0.5, H * 0.6, W * 0.24, W * 0.24, 0, Math.PI * 2), INK, 6);
      p.fill(ellipsePath(W * 0.5, H * 0.6, W * 0.1, W * 0.1), INK);
    },
    hurt: (p, W, H) => chevron(p, W, H * 0.6, W * 0.24, lw),
    dizzy: (p, W, H) => spiral(p, W, H * 0.6, W * 0.26, 6),
  }, ['tiny', 'cute']);
}


function eyesStorybook(): GeneratedFaceSet {
  // Storybook elf eye: winged dark-ink upper lash, glossy deep-brown oval iris with warm lower tint & crisp catchlight
  const W0 = 96;
  const H0 = 96;
  const IRIS_DARK = hex('#241510');
  const IRIS_WARM = hex('#5b3424');
  const eyeShape = (W: number, H: number, cy: number, open = 1) => {
    const cx = W * 0.52;
    const hw = W * 0.34;
    const up = H * 0.25 * open;
    const dn = H * 0.16 * open;
    return new Path()
      .moveTo(cx - hw, cy - H * 0.02)
      .quadTo(cx - hw * 0.15, cy - up * 1.9, cx + hw, cy + H * 0.04)
      .quadTo(cx + hw * 0.05, cy + dn * 1.85, cx - hw, cy - H * 0.02)
      .close();
  };
  const draw = (lid: 'angry' | 'sad' | null, open = 1, browY = 0, browSlant = 0, arch = 0): Draw => (p, W, H) => {
    const cy = H * 0.62;
    const cx = W * 0.52;
    const hw = W * 0.34;
    const s = eyeShape(W, H, cy, open);
    p.setClip(s);
    p.fill(s, WHITE);
    // Large glossy dark-brown iris slightly toward inner-center
    const ix = cx + W * 0.04;
    const iy = cy + H * 0.01;
    const irx = W * 0.22;
    const iry = H * 0.24 * Math.min(1.12, open);
    p.fill(ellipsePath(ix, iy, irx, iry), IRIS_DARK);
    p.fill(ellipsePath(ix, iy + iry * 0.32, irx * 0.72, iry * 0.45), IRIS_WARM);
    p.fill(ellipsePath(ix, iy - iry * 0.05, irx * 0.46, iry * 0.48), IRIS_DARK);
    // Crisp white catchlight at upper-left
    p.fill(ellipsePath(ix - irx * 0.38, iy - iry * 0.36, irx * 0.28, irx * 0.28), WHITE);
    if (lid === 'angry') p.fill(polyPath([[0, 0], [W, 0], [W, cy - H * 0.05], [0, cy - H * 0.2]]), INK);
    if (lid === 'sad') p.fill(polyPath([[0, 0], [W, 0], [W, cy - H * 0.2], [0, cy - H * 0.06]]), INK);
    p.setClip(null);
    // Subtle lower lid accent
    p.stroke(new Path().moveTo(cx - hw * 0.72, cy + H * 0.14 * open).quadTo(cx, cy + H * 0.26 * open, cx + hw * 0.78, cy + H * 0.13 * open), INK, W * 0.032);
    // Bold sweeping upper lash line with subtle outer wing flick (-x)
    const upper = new Path()
      .moveTo(cx - hw * 1.18, cy - H * 0.09)
      .quadTo(cx - hw * 0.25, cy - H * 0.46 * open, cx + hw * 1.02, cy + H * 0.03);
    p.stroke(upper, INK, W * 0.095);
    // Outer wing taper triangle
    p.fill(polyPath([
      [cx - hw * 1.24, cy - H * 0.12],
      [cx - hw * 0.84, cy - H * 0.17 * open],
      [cx - hw * 0.92, cy + H * 0.01],
    ]), INK);
    if (browY) brow(p, W, H * browY, W * 0.35, browSlant * H, 7, arch * H);
  };
  const lw = 8;
  return makeSet('eyes_storybook', 'eyes', 'Storybook Elf', 0.22, W0, H0, {
    idle: draw(null),
    blink: (p, W, H) => {
      p.stroke(new Path().moveTo(W * 0.14, H * 0.62).quadTo(W * 0.52, H * 0.74, W * 0.86, H * 0.65), INK, lw);
      p.stroke(new Path().moveTo(W * 0.1, H * 0.58).lineTo(W * 0.18, H * 0.63), INK, lw * 0.85);
    },
    happy: (p, W, H) => happyArc(p, W, H * 0.66, W * 0.33, H * 0.12, lw),
    angry: draw('angry', 0.96, 0.23, 0.07),
    sad: draw('sad', 0.92, 0.23, -0.07),
    surprised: draw(null, 1.22, 0.12, 0, 0.05),
    hurt: (p, W, H) => chevron(p, W, H * 0.6, W * 0.28, lw),
    dizzy: (p, W, H) => spiral(p, W, H * 0.6, W * 0.26, 6),
  }, ['storybook', 'elf', 'anime', 'feminine']);
}

function eyesAlmond(): GeneratedFaceSet {
  // natural adult eye: almond shape, grey-green iris, upper lid line
  const W0 = 96;
  const H0 = 92;
  const shape = (W: number, H: number, cy: number, open = 1) => {
    const cx = W * 0.5;
    const hw = W * 0.36;
    const up = H * 0.2 * open;
    const dn = H * 0.13 * open;
    return new Path().moveTo(cx - hw, cy).quadTo(cx, cy - up * 2, cx + hw, cy + H * 0.01).quadTo(cx, cy + dn * 2, cx - hw, cy).close();
  };
  const draw = (lid: 'angry' | 'sad' | null, open = 1, browY = 0, browSlant = 0, arch = 0): Draw => (p, W, H) => {
    const cy = H * 0.62;
    const s = shape(W, H, cy, open);
    p.setClip(s);
    p.fill(s, WHITE);
    p.fill(ellipsePath(W * 0.53, cy, W * 0.14, W * 0.15), hex('#6b8a6e'));
    p.fill(ellipsePath(W * 0.53, cy, W * 0.065, W * 0.065), INK);
    p.fill(ellipsePath(W * 0.49, cy - W * 0.05, W * 0.035, W * 0.035), WHITE);
    if (lid === 'angry') p.fill(polyPath([[0, 0], [W, 0], [W, cy - H * 0.04], [0, cy - H * 0.16]]), INK);
    if (lid === 'sad') p.fill(polyPath([[0, 0], [W, 0], [W, cy - H * 0.17], [0, cy - H * 0.05]]), INK);
    p.setClip(null);
    p.stroke(shape(W, H, cy, open), INK, W * 0.05);
    // heavier upper lid
    p.stroke(new Path().moveTo(W * 0.13, cy).quadTo(W * 0.5, cy - H * 0.4 * open, W * 0.87, cy + H * 0.01), INK, W * 0.09);
    if (browY) brow(p, W, H * browY, W * 0.36, browSlant * H, 8, arch * H);
  };
  const lw = 8;
  return makeSet('eyes_almond', 'eyes', 'Almond', 0.22, W0, H0, {
    idle: draw(null),
    blink: (p, W, H) => p.stroke(new Path().moveTo(W * 0.14, H * 0.62).quadTo(W * 0.5, H * 0.72, W * 0.86, H * 0.63), INK, lw),
    happy: (p, W, H) => happyArc(p, W, H * 0.66, W * 0.34, H * 0.1, lw),
    angry: draw('angry', 1, 0.24, 0.07),
    sad: draw('sad', 0.9, 0.24, -0.07),
    surprised: draw(null, 1.3, 0.12, 0, 0.05),
    hurt: (p, W, H) => chevron(p, W, H * 0.6, W * 0.28, lw),
    dizzy: (p, W, H) => spiral(p, W, H * 0.6, W * 0.26, 6),
  }, ['natural', 'adult']);
}

function eyesBigPupil(): GeneratedFaceSet {
  // kawaii: huge dark iris, two highlights, thin outline
  const W0 = 80;
  const H0 = 100;
  const eye = (scale = 1, squish = 1): Draw => (p, W, H) => {
    const cx = W * 0.5;
    const cy = H * 0.6;
    const rx = W * 0.34 * scale;
    const ry = W * 0.4 * scale * squish;
    p.fill(ellipsePath(cx, cy, rx, ry), hex('#2a1b3d'));
    p.fill(ellipsePath(cx, cy + ry * 0.35, rx * 0.75, ry * 0.45), hex('#6a4c93'));
    p.fill(ellipsePath(cx - rx * 0.32, cy - ry * 0.35, rx * 0.34, rx * 0.34), WHITE);
    p.fill(ellipsePath(cx + rx * 0.35, cy + ry * 0.3, rx * 0.14, rx * 0.14), WHITE);
    p.stroke(new Path().arc(cx, cy, rx, ry, 0, Math.PI * 2), INK, W * 0.06);
  };
  const lw = 8;
  return makeSet('eyes_bigpupil', 'eyes', 'Big pupils', 0.22, W0, H0, {
    idle: eye(),
    blink: (p, W, H) => closedArc(p, W, H, H * 0.64, W * 0.3, H * 0.07, lw),
    happy: (p, W, H) => happyArc(p, W, H * 0.66, W * 0.3, H * 0.14, lw),
    angry: (p, W, H) => {
      const cy = H * 0.6;
      p.setClip(polyPath([[0, cy - H * 0.22], [W, cy - H * 0.06], [W, H], [0, H]]));
      eye(1, 0.9)(p, W, H);
      p.setClip(null);
      brow(p, W, H * 0.2, W * 0.32, H * 0.07, lw);
    },
    sad: (p, W, H) => {
      eye(0.95, 1.05)(p, W, H);
      p.fill(ellipsePath(W * 0.66, H * 0.92, W * 0.06, W * 0.08), hex('#8fd3ff'));
      brow(p, W, H * 0.16, W * 0.3, -H * 0.07, lw);
    },
    surprised: (p, W, H) => {
      eye(1.12)(p, W, H);
      brow(p, W, H * 0.06, W * 0.28, 0, lw - 1, H * 0.04);
    },
    hurt: (p, W, H) => chevron(p, W, H * 0.6, W * 0.28, lw),
    dizzy: (p, W, H) => spiral(p, W, H * 0.6, W * 0.3, 6),
  }, ['kawaii', 'cute', 'big']);
}

function eyesNarrow(): GeneratedFaceSet {
  // stern / old / tired: narrow slit with a thick straight brow
  const W0 = 96;
  const H0 = 84;
  const slit = (open = 1): Draw => (p, W, H) => {
    const cx = W * 0.5;
    const cy = H * 0.64;
    const hw = W * 0.34;
    const ht = H * 0.09 * open;
    const s = new Path().moveTo(cx - hw, cy).quadTo(cx, cy - ht * 2, cx + hw, cy).quadTo(cx, cy + ht * 1.4, cx - hw, cy).close();
    p.setClip(s);
    p.fill(s, WHITE);
    p.fill(ellipsePath(cx + W * 0.03, cy, W * 0.1, W * 0.1), hex('#4a3728'));
    p.fill(ellipsePath(cx + W * 0.03, cy, W * 0.045, W * 0.045), INK);
    p.setClip(null);
    p.stroke(new Path().moveTo(cx - hw, cy).quadTo(cx, cy - ht * 2, cx + hw, cy), INK, W * 0.08);
    p.stroke(new Path().moveTo(cx - hw * 0.8, cy + ht * 0.9).quadTo(cx, cy + ht * 1.6, cx + hw * 0.8, cy + ht * 0.9), INK, W * 0.035);
  };
  const thickBrow = (y: number, slant: number): Draw => (p, W, H) => {
    if (!BROWS_ON) return;
    const cx = W * 0.5;
    p.fill(polyPath([[cx - W * 0.4, H * y - slant * H], [cx + W * 0.4, H * y + slant * H], [cx + W * 0.38, H * y + slant * H + H * 0.09], [cx - W * 0.38, H * y - slant * H + H * 0.07]]), INK);
  };
  const both = (...d: Draw[]): Draw => (p, W, H) => d.forEach((f) => f(p, W, H));
  const lw = 8;
  return makeSet('eyes_narrow', 'eyes', 'Narrow (stern)', 0.22, W0, H0, {
    idle: both(slit(), thickBrow(0.34, 0.01)),
    blink: both((p, W, H) => p.stroke(new Path().moveTo(W * 0.16, H * 0.64).lineTo(W * 0.84, H * 0.65), INK, lw), thickBrow(0.36, 0.01)),
    happy: both((p, W, H) => happyArc(p, W, H * 0.68, W * 0.32, H * 0.08, lw), thickBrow(0.3, -0.02)),
    angry: both(slit(0.8), thickBrow(0.36, 0.08)),
    sad: both(slit(0.9), thickBrow(0.32, -0.07)),
    surprised: both(slit(1.9), thickBrow(0.18, 0)),
    hurt: both((p, W, H) => chevron(p, W, H * 0.64, W * 0.26, lw), thickBrow(0.3, 0.05)),
    dizzy: (p, W, H) => spiral(p, W, H * 0.62, W * 0.26, 6),
  }, ['stern', 'old', 'tough']);
}

function eyesLashes(): GeneratedFaceSet {
  // doll: round eye, long upper lashes, a lower lash flick, warm brown iris
  const W0 = 88;
  const H0 = 108;
  const base = scleraEye(hex('#8a4b2a'), { rx: 0.29, ry: 0.34, ir: 0.2, cy: 0.62, lash: true, iy: 0.05, irY: 1.2 });
  const lashes = (p: Painter, W: number, H: number, cy: number) => {
    for (const [a, l] of [[1.1, 0.2], [1.25, 0.24], [1.4, 0.22]] as const) {
      const x0 = W * 0.5 + Math.cos(Math.PI * a) * W * 0.3;
      const y0 = cy + Math.sin(Math.PI * a) * W * 0.35;
      p.stroke(new Path().moveTo(x0, y0).lineTo(x0 - W * l * 0.5, y0 - W * l * 0.6), INK, W * 0.045);
    }
    p.stroke(new Path().moveTo(W * 0.24, cy + W * 0.28).lineTo(W * 0.16, cy + W * 0.34), INK, W * 0.04);
  };
  const lw = 8;
  return makeSet('eyes_lashes', 'eyes', 'Lashes', 0.24, W0, H0, {
    idle: (p, W, H) => {
      base(p, W, H);
      lashes(p, W, H, H * 0.62);
    },
    blink: (p, W, H) => {
      closedArc(p, W, H, H * 0.66, W * 0.3, H * 0.07, lw + 1);
      for (const x of [0.26, 0.36, 0.46]) p.stroke(new Path().moveTo(W * x, H * 0.69).lineTo(W * (x - 0.05), H * 0.78), INK, 4);
    },
    happy: (p, W, H) => {
      happyArc(p, W, H * 0.66, W * 0.3, H * 0.13, lw + 1);
      p.stroke(new Path().moveTo(W * 0.2, H * 0.66).lineTo(W * 0.1, H * 0.58), INK, 5);
    },
    angry: (p, W, H) => {
      base(p, W, H, 'angry');
      brow(p, W, H * 0.18, W * 0.34, H * 0.07, lw);
    },
    sad: (p, W, H) => {
      base(p, W, H, 'sad');
      brow(p, W, H * 0.2, W * 0.32, -H * 0.07, lw);
      p.fill(ellipsePath(W * 0.64, H * 0.92, W * 0.05, W * 0.07), hex('#8fd3ff'));
    },
    surprised: (p, W, H) => {
      base(p, W, H, null, 1.08);
      lashes(p, W, H, H * 0.62);
      brow(p, W, H * 0.06, W * 0.3, 0, lw - 1, H * 0.04);
    },
    hurt: (p, W, H) => chevron(p, W, H * 0.62, W * 0.3, lw + 1),
    dizzy: (p, W, H) => spiral(p, W, H * 0.62, W * 0.3, 6),
  }, ['doll', 'feminine']);
}

// ---------------------------------------------------------------------------
// Mouth sets
// ---------------------------------------------------------------------------

function wave(p: Painter, W: number, cy: number, half: number, amp: number, lw: number, waves = 2): void {
  const path = new Path();
  const n = 40;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = W * 0.5 - half + 2 * half * t;
    const y = cy + Math.sin(t * Math.PI * 2 * waves) * amp;
    if (i === 0) path.moveTo(x, y);
    else path.lineTo(x, y);
  }
  p.stroke(path, INK, lw);
}

function zigzag(p: Painter, W: number, cy: number, half: number, amp: number, lw: number, teeth = 4): void {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i <= teeth * 2; i++) pts.push([W * 0.5 - half + (2 * half * i) / (teeth * 2), cy + (i % 2 ? -amp : amp)]);
  p.stroke(polyPath(pts, false), INK, lw);
}

function mouthLine(): GeneratedFaceSet {
  const W0 = 120;
  const H0 = 72;
  const lw = 9;
  const curve = (half: number, depth: number): Draw => (p, W, H) =>
    p.stroke(new Path().moveTo(W * 0.5 - W * half, H * 0.5 - depth * H * 0.3).quadTo(W * 0.5, H * 0.5 + depth * H, W * 0.5 + W * half, H * 0.5 - depth * H * 0.3), INK, lw);
  return makeSet('mouth_line', 'mouth', 'Simple', 0.24, W0, H0, {
    idle: curve(0.16, 0.12),
    happy: curve(0.26, 0.3),
    angry: (p, W, H) => p.stroke(new Path().moveTo(W * 0.3, H * 0.6).quadTo(W * 0.5, H * 0.36, W * 0.7, H * 0.6), INK, lw + 1),
    sad: curve(0.2, -0.25),
    surprised: (p, W, H) => p.fillStroke(ellipsePath(W * 0.5, H * 0.52, W * 0.08, H * 0.2), MOUTH, INK, lw - 2),
    hurt: (p, W, H) => zigzag(p, W, H * 0.5, W * 0.22, H * 0.1, lw - 1),
    dizzy: (p, W, H) => wave(p, W, H * 0.5, W * 0.24, H * 0.1, lw - 1),
    talk: (p, W, H) => p.fillStroke(ellipsePath(W * 0.5, H * 0.52, W * 0.12, H * 0.16), MOUTH, INK, lw - 2),
  }, ['simple']);
}

function openShape(W: number, H: number, top: number, bottom: number, half: number, smile: boolean): Path {
  const cx = W * 0.5;
  if (smile) {
    // "D" on its back: flat-ish top, round bottom
    return new Path().moveTo(cx - half, top).quadTo(cx, top + (bottom - top) * 0.15, cx + half, top).quadTo(cx + half * 0.9, bottom, cx, bottom).quadTo(cx - half * 0.9, bottom, cx - half, top).close();
  }
  // frown: round top, flat-ish bottom
  return new Path().moveTo(cx - half, bottom).quadTo(cx - half * 0.9, top, cx, top).quadTo(cx + half * 0.9, top, cx + half, bottom).quadTo(cx, bottom - (bottom - top) * 0.15, cx - half, bottom).close();
}

function mouthCartoon(): GeneratedFaceSet {
  const W0 = 128;
  const H0 = 84;
  const lw = 8;
  const open = (top: number, bottom: number, half: number, smile: boolean, tongue = true): Draw => (p, W, H) => {
    const shape = openShape(W, H, H * top, H * bottom, W * half, smile);
    p.fill(shape, MOUTH);
    if (tongue) {
      p.setClip(shape);
      p.fill(ellipsePath(W * 0.5, H * bottom, W * half * 0.6, H * (bottom - top) * 0.45), TONGUE);
      p.setClip(null);
    }
    p.stroke(openShape(W, H, H * top, H * bottom, W * half, smile), INK, lw);
  };
  return makeSet('mouth_cartoon', 'mouth', 'Cartoon', 0.28, W0, H0, {
    idle: (p, W, H) => {
      p.stroke(new Path().moveTo(W * 0.3, H * 0.42).quadTo(W * 0.5, H * 0.62, W * 0.7, H * 0.42), INK, lw);
      p.stroke(new Path().moveTo(W * 0.27, H * 0.36).lineTo(W * 0.31, H * 0.46), INK, lw - 3);
      p.stroke(new Path().moveTo(W * 0.73, H * 0.36).lineTo(W * 0.69, H * 0.46), INK, lw - 3);
    },
    happy: open(0.28, 0.85, 0.3, true),
    angry: (p, W, H) => {
      const shape = openShape(W, H, H * 0.3, H * 0.78, W * 0.3, false);
      p.fill(shape, MOUTH);
      p.setClip(shape);
      p.fill(polyPath([[0, H * 0.3], [W, H * 0.3], [W, H * 0.46], [0, H * 0.46]]), TOOTH);
      p.setClip(null);
      p.stroke(openShape(W, H, H * 0.3, H * 0.78, W * 0.3, false), INK, lw);
    },
    sad: open(0.35, 0.75, 0.22, false, false),
    surprised: (p, W, H) => {
      const shape = ellipsePath(W * 0.5, H * 0.55, W * 0.13, H * 0.3);
      p.fill(shape, MOUTH);
      p.setClip(shape);
      p.fill(ellipsePath(W * 0.5, H * 0.85, W * 0.1, H * 0.14), TONGUE);
      p.setClip(null);
      p.stroke(new Path().arc(W * 0.5, H * 0.55, W * 0.13, H * 0.3, 0, Math.PI * 2), INK, lw);
    },
    hurt: (p, W, H) => {
      const r = new Path().moveTo(W * 0.24, H * 0.38).lineTo(W * 0.76, H * 0.38).quadTo(W * 0.8, H * 0.52, W * 0.76, H * 0.66).lineTo(W * 0.24, H * 0.66).quadTo(W * 0.2, H * 0.52, W * 0.24, H * 0.38).close();
      p.fill(r, TOOTH);
      zigzag(p, W, H * 0.52, W * 0.26, H * 0.06, lw - 3, 5);
      p.stroke(r, INK, lw);
    },
    dizzy: (p, W, H) => wave(p, W, H * 0.52, W * 0.26, H * 0.1, lw, 2),
    talk: open(0.32, 0.72, 0.2, true),
  }, ['expressive']);
}

function mouthCat(): GeneratedFaceSet {
  const W0 = 112;
  const H0 = 72;
  const lw = 8;
  const w = (p: Painter, W: number, H: number, flip = 1) => {
    const y = H * 0.42;
    const d = H * 0.2 * flip;
    p.stroke(new Path().moveTo(W * 0.24, y).quadTo(W * 0.37, y + d * 1.6, W * 0.5, y).quadTo(W * 0.63, y + d * 1.6, W * 0.76, y), INK, lw);
  };
  return makeSet('mouth_cat', 'mouth', 'Cat', 0.22, W0, H0, {
    idle: (p, W, H) => w(p, W, H),
    happy: (p, W, H) => {
      p.fillStroke(new Path().moveTo(W * 0.38, H * 0.5).lineTo(W * 0.62, H * 0.5).quadTo(W * 0.5, H * 0.98, W * 0.38, H * 0.5).close(), MOUTH, INK, lw - 2);
      w(p, W, H);
    },
    angry: (p, W, H) => w(p, W, H, -1),
    sad: (p, W, H) => p.stroke(new Path().moveTo(W * 0.3, H * 0.66).quadTo(W * 0.5, H * 0.34, W * 0.7, H * 0.66), INK, lw),
    surprised: (p, W, H) => p.fillStroke(ellipsePath(W * 0.5, H * 0.55, W * 0.08, H * 0.18), MOUTH, INK, lw - 2),
    hurt: (p, W, H) => zigzag(p, W, H * 0.5, W * 0.24, H * 0.1, lw - 1),
    dizzy: (p, W, H) => wave(p, W, H * 0.5, W * 0.26, H * 0.1, lw - 1, 3),
    talk: (p, W, H) => {
      p.fillStroke(ellipsePath(W * 0.5, H * 0.64, W * 0.08, H * 0.15), MOUTH, INK, lw - 2);
      w(p, W, H);
    },
  }, ['cute', 'animal']);
}

function mouthToothy(): GeneratedFaceSet {
  const W0 = 132;
  const H0 = 80;
  const lw = 8;
  const grin = (top: number, bottom: number, half: number, openBottom: boolean): Draw => (p, W, H) => {
    const shape = openShape(W, H, H * top, H * bottom, W * half, true);
    p.fill(shape, openBottom ? MOUTH : TOOTH);
    p.setClip(shape);
    if (openBottom) p.fill(polyPath([[0, 0], [W, 0], [W, H * (top + 0.16)], [0, H * (top + 0.16)]]), TOOTH);
    // tooth gaps
    for (let k = -2; k <= 2; k++) p.stroke(polyPath([[W * 0.5 + k * W * half * 0.36, H * top], [W * 0.5 + k * W * half * 0.36, H * (openBottom ? top + 0.16 : bottom)]], false), INK, 3);
    p.setClip(null);
    p.stroke(openShape(W, H, H * top, H * bottom, W * half, true), INK, lw);
  };
  return makeSet('mouth_toothy', 'mouth', 'Toothy grin', 0.32, W0, H0, {
    idle: grin(0.34, 0.66, 0.28, false),
    happy: grin(0.26, 0.86, 0.32, true),
    angry: (p, W, H) => {
      const r = new Path().moveTo(W * 0.2, H * 0.34).lineTo(W * 0.8, H * 0.34).lineTo(W * 0.76, H * 0.7).lineTo(W * 0.24, H * 0.7).close();
      p.fill(r, TOOTH);
      p.stroke(polyPath([[W * 0.22, H * 0.52], [W * 0.78, H * 0.52]], false), INK, 4);
      for (let k = -2; k <= 2; k++) p.stroke(polyPath([[W * 0.5 + k * W * 0.1, H * 0.34], [W * 0.5 + k * W * 0.1, H * 0.7]], false), INK, 3);
      p.stroke(r, INK, lw);
    },
    sad: (p, W, H) => {
      const shape = openShape(W, H, H * 0.34, H * 0.72, W * 0.24, false);
      p.fill(shape, TOOTH);
      p.stroke(shape, INK, lw);
    },
    surprised: (p, W, H) => {
      const shape = ellipsePath(W * 0.5, H * 0.55, W * 0.14, H * 0.3);
      p.fill(shape, MOUTH);
      p.setClip(shape);
      p.fill(polyPath([[0, 0], [W, 0], [W, H * 0.4], [0, H * 0.4]]), TOOTH);
      p.setClip(null);
      p.stroke(new Path().arc(W * 0.5, H * 0.55, W * 0.14, H * 0.3, 0, Math.PI * 2), INK, lw);
    },
    hurt: (p, W, H) => {
      const r = new Path().moveTo(W * 0.22, H * 0.36).lineTo(W * 0.78, H * 0.36).lineTo(W * 0.78, H * 0.68).lineTo(W * 0.22, H * 0.68).close();
      p.fill(r, TOOTH);
      zigzag(p, W, H * 0.52, W * 0.28, H * 0.07, 4, 6);
      p.stroke(r, INK, lw);
    },
    dizzy: (p, W, H) => wave(p, W, H * 0.52, W * 0.28, H * 0.1, lw, 2),
    talk: grin(0.3, 0.78, 0.24, true),
  }, ['bold', 'villain']);
}


function mouthSmall(): GeneratedFaceSet {
  // tiny cute mouth
  const W0 = 80;
  const H0 = 64;
  const lw = 7;
  return makeSet('mouth_small', 'mouth', 'Small', 0.14, W0, H0, {
    idle: (p, W, H) => p.stroke(new Path().moveTo(W * 0.38, H * 0.48).quadTo(W * 0.5, H * 0.6, W * 0.62, H * 0.48), INK, lw),
    happy: (p, W, H) => p.fillStroke(new Path().moveTo(W * 0.34, H * 0.42).lineTo(W * 0.66, H * 0.42).quadTo(W * 0.5, H * 0.82, W * 0.34, H * 0.42).close(), MOUTH, INK, lw - 2),
    angry: (p, W, H) => p.stroke(new Path().moveTo(W * 0.36, H * 0.58).quadTo(W * 0.5, H * 0.44, W * 0.64, H * 0.58), INK, lw),
    sad: (p, W, H) => p.stroke(new Path().moveTo(W * 0.38, H * 0.6).quadTo(W * 0.5, H * 0.46, W * 0.62, H * 0.6), INK, lw),
    surprised: (p, W, H) => p.fillStroke(ellipsePath(W * 0.5, H * 0.54, W * 0.07, H * 0.12), MOUTH, INK, lw - 2),
    hurt: (p, W, H) => zigzag(p, W, H * 0.52, W * 0.14, H * 0.07, lw - 2, 3),
    dizzy: (p, W, H) => wave(p, W, H * 0.52, W * 0.16, H * 0.07, lw - 2, 2),
    talk: (p, W, H) => p.fillStroke(ellipsePath(W * 0.5, H * 0.52, W * 0.08, H * 0.1), MOUTH, INK, lw - 2),
  }, ['cute', 'tiny']);
}

function mouthSmirk(): GeneratedFaceSet {
  // lopsided: one corner up (the character's confident side)
  const W0 = 120;
  const H0 = 72;
  const lw = 8;
  const smirk = (lift: number): Draw => (p, W, H) => {
    p.stroke(new Path().moveTo(W * 0.3, H * 0.52).quadTo(W * 0.52, H * 0.6, W * 0.7, H * (0.5 - lift)), INK, lw);
    p.stroke(new Path().moveTo(W * 0.7, H * (0.5 - lift)).lineTo(W * 0.74, H * (0.42 - lift)), INK, lw - 3);
  };
  return makeSet('mouth_smirk', 'mouth', 'Smirk', 0.24, W0, H0, {
    idle: smirk(0.08),
    happy: (p, W, H) => {
      const s = new Path().moveTo(W * 0.3, H * 0.44).quadTo(W * 0.52, H * 0.5, W * 0.74, H * 0.3).quadTo(W * 0.62, H * 0.82, W * 0.3, H * 0.44).close();
      p.fill(s, MOUTH);
      p.setClip(s);
      p.fill(polyPath([[0, 0], [W, 0], [W, H * 0.44], [0, H * 0.5]]), TOOTH);
      p.setClip(null);
      p.stroke(s, INK, lw);
    },
    angry: (p, W, H) => p.stroke(new Path().moveTo(W * 0.3, H * 0.56).quadTo(W * 0.5, H * 0.46, W * 0.72, H * 0.62), INK, lw + 1),
    sad: (p, W, H) => p.stroke(new Path().moveTo(W * 0.3, H * 0.6).quadTo(W * 0.5, H * 0.48, W * 0.7, H * 0.54), INK, lw),
    surprised: (p, W, H) => p.fillStroke(ellipsePath(W * 0.54, H * 0.54, W * 0.08, H * 0.18), MOUTH, INK, lw - 2),
    hurt: (p, W, H) => zigzag(p, W, H * 0.52, W * 0.2, H * 0.09, lw - 1),
    dizzy: (p, W, H) => wave(p, W, H * 0.52, W * 0.22, H * 0.09, lw - 1),
    talk: (p, W, H) => {
      p.fillStroke(new Path().moveTo(W * 0.36, H * 0.46).quadTo(W * 0.52, H * 0.42, W * 0.68, H * 0.38).quadTo(W * 0.56, H * 0.8, W * 0.36, H * 0.46).close(), MOUTH, INK, lw - 2);
    },
  }, ['rogue', 'confident']);
}

function mouthLips(): GeneratedFaceSet {
  // coloured lips: upper & lower lip shapes
  const W0 = 120;
  const H0 = 76;
  const LIP = hex('#c4555f');
  const lips = (smile: number, open: number): Draw => (p, W, H) => {
    const cx = W * 0.5;
    const cy = H * 0.5;
    const hw = W * 0.26;
    const corner = cy - smile * H * 0.12;
    const upper = new Path().moveTo(cx - hw, corner).quadTo(cx - hw * 0.5, cy - H * 0.2, cx, cy - H * 0.12).quadTo(cx + hw * 0.5, cy - H * 0.2, cx + hw, corner).quadTo(cx, cy + H * 0.04, cx - hw, corner).close();
    const lower = new Path().moveTo(cx - hw, corner).quadTo(cx, cy + H * (0.04 + open), cx + hw, corner).quadTo(cx, cy + H * (0.3 + open), cx - hw, corner).close();
    if (open > 0.02) p.fill(new Path().moveTo(cx - hw * 0.9, corner).quadTo(cx, cy + H * 0.02, cx + hw * 0.9, corner).quadTo(cx, cy + H * (0.06 + open), cx - hw * 0.9, corner).close(), MOUTH);
    p.fillStroke(lower, LIP, INK, 5);
    p.fillStroke(upper, LIP, INK, 5);
    p.fill(ellipsePath(cx + hw * 0.25, cy + H * (0.16 + open), hw * 0.2, H * 0.04), hex('#ffffff', 0.45));
  };
  return makeSet('mouth_lips', 'mouth', 'Lips', 0.22, W0, H0, {
    idle: lips(0.1, 0),
    happy: lips(0.6, 0.1),
    angry: lips(-0.4, 0.02),
    sad: lips(-0.5, 0),
    surprised: (p, W, H) => {
      p.fillStroke(ellipsePath(W * 0.5, H * 0.52, W * 0.1, H * 0.24), LIP, INK, 5);
      p.fill(ellipsePath(W * 0.5, H * 0.52, W * 0.055, H * 0.14), MOUTH);
    },
    hurt: (p, W, H) => {
      lips(-0.2, 0.06)(p, W, H);
      zigzag(p, W, H * 0.52, W * 0.16, H * 0.04, 3, 4);
    },
    dizzy: (p, W, H) => wave(p, W, H * 0.52, W * 0.22, H * 0.08, 7),
    talk: lips(0.2, 0.14),
  }, ['feminine', 'lips']);
}

function mouthSoftLips(): GeneratedFaceSet {
  // painted look (like the Girl start example): no outline, rose upper lip, light pink lower lip
  // with a highlight, one tapered dark lip line that runs past the left corner (broken near the
  // right one), a short shadow under the lower lip
  const W0 = 128;
  const H0 = 72;
  const UPPER = hex('#d9737c');
  const LOWER = hex('#ee9c9e');
  const LINE = hex('#3a1d1d');
  const lips = (smile: number, open: number, squeeze = 1, teeth = false): Draw => (p, W, H) => {
    const cx = W * 0.5;
    const cy = H * 0.44;
    const hw = W * 0.27 * squeeze;
    const lift = smile * H * 0.16;
    const cornerY = cy - lift;
    const midY = cy + H * 0.03 + Math.max(0, smile) * H * 0.05;
    const gap = open * H;
    // mouth opening + teeth / tongue
    if (open > 0.02) {
      const hole = new Path().moveTo(cx - hw * 0.9, cornerY + H * 0.01).quadTo(cx, midY - H * 0.03, cx + hw * 0.9, cornerY + H * 0.01).quadTo(cx, midY + gap * 2, cx - hw * 0.9, cornerY + H * 0.01).close();
      p.fill(hole, MOUTH);
      p.setClip(hole);
      if (teeth) p.fill(polyPath([[0, 0], [W, 0], [W, midY + gap * 0.5], [0, midY + gap * 0.5]]), TOOTH);
      else p.fill(ellipsePath(cx + hw * 0.1, midY + gap * 1.2, hw * 0.5, gap * 0.6), TONGUE);
      p.setClip(null);
    }
    // lower lip: a rounded trapezoid (shifted down when open)
    const ly = midY + gap;
    const lower = new Path()
      .moveTo(cx - hw * 0.92, cornerY + gap * 0.4 + H * 0.01)
      .quadTo(cx, ly, cx + hw * 0.92, cornerY + gap * 0.4 + H * 0.01)
      .quadTo(cx + hw * 0.6, ly + H * 0.26, cx + hw * 0.05, ly + H * 0.27)
      .quadTo(cx - hw * 0.6, ly + H * 0.25, cx - hw * 0.92, cornerY + gap * 0.4 + H * 0.01)
      .close();
    p.fill(lower, LOWER);
    p.fill(ellipsePath(cx + hw * 0.18, ly + H * 0.12, hw * 0.26, H * 0.04), hex('#fff4f0', 0.65));
    // upper lip: cupid's bow
    const upper = new Path()
      .moveTo(cx - hw, cornerY)
      .quadTo(cx - hw * 0.6, cy - H * 0.17, cx - hw * 0.12, cy - H * 0.15)
      .quadTo(cx, cy - H * 0.11, cx + hw * 0.15, cy - H * 0.16)
      .quadTo(cx + hw * 0.65, cy - H * 0.16, cx + hw, cornerY)
      .quadTo(cx, midY + H * 0.005, cx - hw, cornerY)
      .close();
    p.fill(upper, UPPER);
    // the lip line: pointed far left, thick, thinning toward the right; a short stroke at the right corner
    const sag = (midY - (cornerY + cornerY) / 2) / H;
    p.fill(browPath(W, H, { x0: (cx - hw * 1.4) / W, y0: (cornerY - lift * 0.3) / H - 0.03, x1: (cx + hw * 0.45) / W, y1: midY / H - 0.005, arch: -sag * 0.55, peak: 0.35, t0: 0.02, tMid: 0.1, t1: 0.06 }), LINE);
    p.fill(browPath(W, H, { x0: (cx + hw * 0.62) / W, y0: midY / H - 0.02, x1: (cx + hw * 1.12) / W, y1: (cornerY - lift * 0.3) / H - 0.03, arch: -sag * 0.15, peak: 0.5, t0: 0.06, tMid: 0.07, t1: 0.03 }), LINE);
    // shadow under the lower lip
    p.fill(browPath(W, H, { x0: (cx - hw * 0.32) / W, y0: (ly + H * 0.33) / H, x1: (cx + hw * 0.36) / W, y1: (ly + H * 0.32) / H, arch: -0.02, peak: 0.5, t0: 0.03, tMid: 0.065, t1: 0.03 }), LINE);
  };
  return makeSet('mouth_soft_lips', 'mouth', 'Soft pink lips', 0.24, W0, H0, {
    idle: lips(0.04, 0),
    happy: lips(0.5, 0.06, 1.06, true),
    angry: lips(-0.3, 0.06, 0.9, true),
    sad: lips(-0.4, 0),
    surprised: lips(0, 0.14, 0.7),
    hurt: lips(-0.2, 0.08, 1, true),
    dizzy: (p, W, H) => {
      lips(0, 0)(p, W, H);
    },
    talk: lips(0.1, 0.1),
  }, ['painted', 'feminine', 'lips', 'pink']);
}

function mouthFangs(): GeneratedFaceSet {
  // monster / vampire: two fangs over the lower lip
  const W0 = 124;
  const H0 = 80;
  const lw = 8;
  const fangs = (p: Painter, W: number, H: number, y: number, len: number) => {
    for (const x of [0.4, 0.6]) p.fillStroke(polyPath([[W * (x - 0.04), y], [W * (x + 0.04), y], [W * x, y + H * len]]), TOOTH, INK, 3);
  };
  return makeSet('mouth_fangs', 'mouth', 'Fangs', 0.26, W0, H0, {
    idle: (p, W, H) => {
      p.stroke(new Path().moveTo(W * 0.28, H * 0.4).quadTo(W * 0.5, H * 0.5, W * 0.72, H * 0.4), INK, lw);
      fangs(p, W, H, H * 0.44, 0.2);
    },
    happy: (p, W, H) => {
      const s = openShape(W, H, H * 0.3, H * 0.86, W * 0.3, true);
      p.fill(s, MOUTH);
      p.setClip(s);
      fangs(p, W, H, H * 0.3, 0.24);
      p.setClip(null);
      p.stroke(s, INK, lw);
    },
    angry: (p, W, H) => {
      const s = openShape(W, H, H * 0.32, H * 0.8, W * 0.3, false);
      p.fill(s, MOUTH);
      p.setClip(s);
      fangs(p, W, H, H * 0.3, 0.3);
      p.setClip(null);
      p.stroke(s, INK, lw);
    },
    sad: (p, W, H) => {
      p.stroke(new Path().moveTo(W * 0.3, H * 0.58).quadTo(W * 0.5, H * 0.4, W * 0.7, H * 0.58), INK, lw);
      fangs(p, W, H, H * 0.47, 0.18);
    },
    surprised: (p, W, H) => {
      p.fillStroke(ellipsePath(W * 0.5, H * 0.56, W * 0.14, H * 0.3), MOUTH, INK, lw);
      fangs(p, W, H, H * 0.3, 0.2);
    },
    hurt: (p, W, H) => {
      zigzag(p, W, H * 0.5, W * 0.24, H * 0.1, lw - 1);
      fangs(p, W, H, H * 0.58, 0.16);
    },
    dizzy: (p, W, H) => {
      wave(p, W, H * 0.46, W * 0.26, H * 0.09, lw - 1);
      fangs(p, W, H, H * 0.52, 0.18);
    },
    talk: (p, W, H) => {
      const s = openShape(W, H, H * 0.34, H * 0.74, W * 0.2, true);
      p.fill(s, MOUTH);
      p.setClip(s);
      fangs(p, W, H, H * 0.34, 0.18);
      p.setClip(null);
      p.stroke(s, INK, lw);
    },
  }, ['monster', 'villain']);
}

function mouthStorybook(): GeneratedFaceSet {
  // Storybook rosy coral-pink lips with crisp dark-ink smile line & plump lower-lip highlight
  const W0 = 110;
  const H0 = 76;
  const LIP = hex('#e2867e');
  const LIP_HI = hex('#f4b0a8');
  const LIP_EDGE = hex('#8a403a', 0.7);
  const lw = 6;
  const rosyBase = (p: Painter, W: number, H: number, cy: number, hw: number, curve: number) => {
    const cx = W * 0.5;
    // Soft upper lip bow
    const up = new Path()
      .moveTo(cx - hw * 0.92, cy)
      .quadTo(cx - hw * 0.35, cy - H * 0.12, cx, cy - H * 0.07)
      .quadTo(cx + hw * 0.35, cy - H * 0.12, cx + hw * 0.92, cy)
      .quadTo(cx, cy + curve, cx - hw * 0.92, cy)
      .close();
    // Plump lower lip
    const dn = new Path()
      .moveTo(cx - hw * 0.88, cy)
      .quadTo(cx, cy + curve, cx + hw * 0.88, cy)
      .quadTo(cx, cy + H * 0.26 + Math.max(0, curve * 0.5), cx - hw * 0.88, cy)
      .close();
    p.fill(up, LIP);
    p.fill(dn, LIP);
    p.fill(ellipsePath(cx, cy + H * 0.11 + Math.max(0, curve * 0.35), hw * 0.42, H * 0.055), LIP_HI);
    p.stroke(new Path().moveTo(cx - hw * 0.58, cy + H * 0.19 + Math.max(0, curve * 0.3)).quadTo(cx, cy + H * 0.24 + Math.max(0, curve * 0.3), cx + hw * 0.58, cy + H * 0.19 + Math.max(0, curve * 0.3)), LIP_EDGE, 3);
    // Clean dark-ink center smile line with upturned corners
    p.stroke(new Path().moveTo(cx - hw, cy - curve * 0.2).quadTo(cx, cy + curve, cx + hw, cy - curve * 0.2), INK, lw);
  };
  return makeSet('mouth_storybook', 'mouth', 'Storybook Rosy', 0.22, W0, H0, {
    idle: (p, W, H) => rosyBase(p, W, H, H * 0.46, W * 0.32, H * 0.11),
    happy: (p, W, H) => {
      const s = openShape(W, H, H * 0.32, H * 0.78, W * 0.3, true);
      p.fill(s, MOUTH);
      p.setClip(s);
      p.fill(ellipsePath(W * 0.5, H * 0.76, W * 0.2, H * 0.16), TONGUE);
      p.fill(new Path().moveTo(W * 0.2, H * 0.3).lineTo(W * 0.8, H * 0.3).lineTo(W * 0.75, H * 0.44).lineTo(W * 0.25, H * 0.44).close(), TOOTH);
      p.setClip(null);
      p.stroke(s, LIP, lw + 4);
      p.stroke(s, INK, lw);
    },
    angry: (p, W, H) => rosyBase(p, W, H, H * 0.54, W * 0.29, -H * 0.1),
    sad: (p, W, H) => rosyBase(p, W, H, H * 0.56, W * 0.28, -H * 0.13),
    surprised: (p, W, H) => {
      const s = ellipsePath(W * 0.5, H * 0.52, W * 0.13, H * 0.22);
      p.fill(s, MOUTH);
      p.stroke(s, LIP, lw + 5);
      p.stroke(s, INK, lw);
    },
    hurt: (p, W, H) => {
      const s = ellipsePath(W * 0.5, H * 0.52, W * 0.22, H * 0.16);
      p.fill(s, MOUTH);
      p.stroke(s, LIP, lw + 4);
      p.stroke(s, INK, lw);
    },
    dizzy: (p, W, H) => wave(p, W, H * 0.52, W * 0.28, H * 0.1, lw, 2),
    talk: (p, W, H) => {
      const s = openShape(W, H, H * 0.38, H * 0.72, W * 0.22, true);
      p.fill(s, MOUTH);
      p.setClip(s);
      p.fill(ellipsePath(W * 0.5, H * 0.7, W * 0.14, H * 0.11), TONGUE);
      p.setClip(null);
      p.stroke(s, LIP, lw + 4);
      p.stroke(s, INK, lw);
    },
  }, ['storybook', 'elf', 'rosy', 'lips']);
}

function mouthMustache(): GeneratedFaceSet {
  // a bushy mustache over the mouth (older men, dwarves)
  const W0 = 140;
  const H0 = 88;
  const HAIR = hex('#4b3526');
  const stache = (p: Painter, W: number, H: number, droop: number) => {
    const cx = W * 0.5;
    const y = H * 0.34;
    for (const sgn of [-1, 1]) {
      const s = new Path()
        .moveTo(cx, y)
        .quadTo(cx + sgn * W * 0.2, y - H * 0.12, cx + sgn * W * 0.42, y + H * (0.1 + droop))
        .quadTo(cx + sgn * W * 0.24, y + H * 0.24, cx, y + H * 0.16)
        .close();
      p.fillStroke(s, HAIR, INK, 5);
    }
  };
  const lw = 8;
  return makeSet('mouth_mustache', 'mouth', 'Mustache', 0.36, W0, H0, {
    idle: (p, W, H) => {
      p.stroke(new Path().moveTo(W * 0.4, H * 0.62).quadTo(W * 0.5, H * 0.68, W * 0.6, H * 0.62), INK, lw);
      stache(p, W, H, 0);
    },
    happy: (p, W, H) => {
      p.fillStroke(openShape(W, H, H * 0.5, H * 0.86, W * 0.14, true), MOUTH, INK, lw - 2);
      stache(p, W, H, -0.06);
    },
    angry: (p, W, H) => {
      p.fillStroke(new Path().moveTo(W * 0.38, H * 0.66).lineTo(W * 0.62, H * 0.66).lineTo(W * 0.58, H * 0.8).lineTo(W * 0.42, H * 0.8).close(), TOOTH, INK, lw - 2);
      stache(p, W, H, 0.04);
    },
    sad: (p, W, H) => {
      p.stroke(new Path().moveTo(W * 0.4, H * 0.72).quadTo(W * 0.5, H * 0.6, W * 0.6, H * 0.72), INK, lw);
      stache(p, W, H, 0.1);
    },
    surprised: (p, W, H) => {
      p.fillStroke(ellipsePath(W * 0.5, H * 0.7, W * 0.07, H * 0.16), MOUTH, INK, lw - 2);
      stache(p, W, H, -0.02);
    },
    hurt: (p, W, H) => {
      zigzag(p, W, H * 0.7, W * 0.12, H * 0.06, lw - 2, 3);
      stache(p, W, H, 0.06);
    },
    dizzy: (p, W, H) => {
      wave(p, W, H * 0.7, W * 0.12, H * 0.06, lw - 2, 2);
      stache(p, W, H, 0.04);
    },
    talk: (p, W, H) => {
      p.fillStroke(ellipsePath(W * 0.5, H * 0.68, W * 0.08, H * 0.12), MOUTH, INK, lw - 2);
      stache(p, W, H, 0);
    },
  }, ['old', 'dwarf', 'facial hair']);
}

// ---------------------------------------------------------------------------
// Brow sets (screen-left brow: outer end at the left, inner end — toward the nose — at the right).
// Brows only need `idle`: for other expressions they move (BROW_MOTION in engine/face.ts).
// ---------------------------------------------------------------------------

interface BrowShape {
  /** Outer / inner end (fractions of W, H). */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Arch height above the chord (fraction of H) and where its peak sits (0 = outer, 1 = inner). */
  arch: number;
  peak?: number;
  /** Thickness at the outer / inner end and at the peak (fractions of H). */
  t0: number;
  t1: number;
  tMid?: number;
}

/** Closed outline of a tapered brow following a curved centre line. */
function browPath(W: number, H: number, b: BrowShape, n = 40): Path {
  const peak = b.peak ?? 0.4;
  const ax = b.x0 * W;
  const ay = b.y0 * H;
  const bx = b.x1 * W;
  const by = b.y1 * H;
  // control point so the curve's highest point sits near `peak`
  const cx = ax + (bx - ax) * peak;
  const cy = ay + (by - ay) * peak - b.arch * H * 2;
  const at = (t: number): [number, number] => [
    (1 - t) * (1 - t) * ax + 2 * (1 - t) * t * cx + t * t * bx,
    (1 - t) * (1 - t) * ay + 2 * (1 - t) * t * cy + t * t * by,
  ];
  const thick = (t: number): number => {
    const mid = b.tMid ?? (b.t0 + b.t1) / 2;
    const v = t < peak ? b.t0 + (mid - b.t0) * Math.sin(((t / peak) * Math.PI) / 2) : mid + (b.t1 - mid) * ((t - peak) / (1 - peak));
    return v * H;
  };
  const top: Pt[] = [];
  const bot: Pt[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const [x, y] = at(t);
    const [x2, y2] = at(Math.min(1, t + 1e-3));
    const [x1, y1] = at(Math.max(0, t - 1e-3));
    let nx = -(y2 - y1);
    let ny = x2 - x1;
    const l = Math.hypot(nx, ny) || 1;
    nx /= l;
    ny /= l;
    if (ny > 0) {
      nx = -nx;
      ny = -ny;
    }
    const h = thick(t) / 2;
    top.push([x + nx * h, y + ny * h]);
    bot.push([x - nx * h, y - ny * h]);
  }
  // round the thick inner end with a few points
  const [ex, ey] = at(1);
  const cap: Pt[] = [];
  const r = thick(1) / 2;
  for (let k = 1; k < 6; k++) {
    const a = -Math.PI / 2 + (k / 6) * Math.PI;
    cap.push([ex + Math.cos(a) * r * 0.8, ey + Math.sin(a) * r]);
  }
  return polyPath([...top, ...cap, ...bot.reverse()]);
}

function browSet(id: string, name: string, size: number, w: number, h: number, draw: Draw, tags: string[]): GeneratedFaceSet {
  return makeSet(id, 'brows', name, size, w, h, { idle: draw }, tags);
}

function brows(): GeneratedFaceSet[] {
  const W0 = 110;
  const H0 = 44;
  return [
    browSet('brows_thin', 'Thin', 0.24, W0, H0, (p, W, H) => {
      p.fill(browPath(W, H, { x0: 0.08, y0: 0.66, x1: 0.92, y1: 0.6, arch: 0.2, t0: 0.06, t1: 0.16, tMid: 0.14 }), hex('#3a281d'));
    }, ['simple', 'natural']),
    browSet('brows_soft', 'Soft', 0.25, W0, H0, (p, W, H) => {
      p.fill(browPath(W, H, { x0: 0.06, y0: 0.7, x1: 0.93, y1: 0.58, arch: 0.2, t0: 0.08, t1: 0.34, tMid: 0.26, peak: 0.45 }), hex('#6b4a33'));
    }, ['soft', 'brown']),
    browSet('brows_bold', 'Bold', 0.27, W0, H0, (p, W, H) => {
      p.fill(browPath(W, H, { x0: 0.05, y0: 0.5, x1: 0.9, y1: 0.56, arch: 0.05, t0: 0.26, t1: 0.42, tMid: 0.4, peak: 0.5 }), hex('#231712'));
    }, ['heroic', 'stern', 'thick']),
    browSet('brows_arched', 'High arch', 0.25, W0, H0, (p, W, H) => {
      p.fill(browPath(W, H, { x0: 0.06, y0: 0.8, x1: 0.94, y1: 0.66, arch: 0.34, t0: 0.05, t1: 0.12, tMid: 0.16, peak: 0.35 }), hex('#2b1d16'));
    }, ['elegant', 'feminine']),
    browSet('brows_storybook', 'Storybook Arch', 0.24, W0, H0, (p, W, H) => {
      p.fill(browPath(W, H, { x0: 0.07, y0: 0.72, x1: 0.92, y1: 0.62, arch: 0.22, t0: 0.06, t1: 0.2, tMid: 0.18, peak: 0.42 }), hex('#3a2419'));
    }, ['storybook', 'elf', 'natural']),
    browSet('brows_bushy', 'Bushy', 0.3, W0, 52, (p, W, H) => {
      const FUR = hex('#8a7a6a');
      p.fillStroke(browPath(W, H, { x0: 0.05, y0: 0.62, x1: 0.88, y1: 0.58, arch: 0.16, t0: 0.3, t1: 0.46, tMid: 0.5, peak: 0.45 }), FUR, INK, 4);
      // tufts
      for (let k = 0; k < 7; k++) {
        const x = W * (0.14 + k * 0.11);
        const y = H * (0.4 + Math.sin(k * 1.7) * 0.05);
        p.stroke(new Path().moveTo(x, y + H * 0.1).quadTo(x - W * 0.03, y - H * 0.04, x - W * 0.06, y - H * 0.1), INK, 3);
      }
    }, ['old', 'dwarf', 'wizard']),
    browSet('brows_outlined', 'Outlined (golden)', 0.25, W0, H0, (p, W, H) => {
      p.fillStroke(browPath(W, H, { x0: 0.07, y0: 0.7, x1: 0.9, y1: 0.5, arch: 0.22, t0: 0.08, t1: 0.32, tMid: 0.3, peak: 0.5 }), hex('#c9a049'), INK, 4);
    }, ['blonde', 'outlined', 'painted']),
  ];
}

// ---------------------------------------------------------------------------
// Nose sets
// ---------------------------------------------------------------------------

function noseSet(id: string, name: string, size: number, draw: Draw, tags: string[]): GeneratedFaceSet {
  return makeSet(id, 'nose', name, size, 56, 56, { idle: draw }, tags);
}

function noses(): GeneratedFaceSet[] {
  return [
    noseSet('nose_dot', 'Dot', 0.06, (p, W, H) => p.fill(ellipsePath(W * 0.5, H * 0.55, W * 0.22, W * 0.16), INK), ['simple']),
    noseSet('nose_button', 'Button', 0.1, (p, W, H) => {
      p.fill(ellipsePath(W * 0.5, H * 0.52, W * 0.32, W * 0.26), SHADE);
      p.stroke(new Path().arc(W * 0.5, H * 0.52, W * 0.3, W * 0.24, Math.PI * 0.15, Math.PI * 0.85), INK, 6);
    }, ['cute']),
    noseSet('nose_hook', 'Hook', 0.09, (p, W, H) => {
      p.stroke(new Path().moveTo(W * 0.52, H * 0.12).quadTo(W * 0.44, H * 0.55, W * 0.3, H * 0.72).quadTo(W * 0.52, H * 0.86, W * 0.68, H * 0.72), INK, 7);
    }, ['profile']),
    noseSet('nose_triangle', 'Shadow', 0.09, (p, W, H) => {
      p.fill(polyPath([[W * 0.52, H * 0.15], [W * 0.7, H * 0.78], [W * 0.32, H * 0.78]]), SHADE);
      p.stroke(new Path().moveTo(W * 0.34, H * 0.78).quadTo(W * 0.52, H * 0.88, W * 0.7, H * 0.78), INK, 5);
    }, ['soft']),
    noseSet('nose_nostrils', 'Nostrils', 0.11, (p, W, H) => {
      p.stroke(new Path().moveTo(W * 0.22, H * 0.6).quadTo(W * 0.5, H * 0.3, W * 0.78, H * 0.6), INK, 5);
      p.fill(ellipsePath(W * 0.38, H * 0.66, W * 0.08, W * 0.06), INK);
      p.fill(ellipsePath(W * 0.62, H * 0.66, W * 0.08, W * 0.06), INK);
    }, ['animal', 'pig']),
    noseSet('nose_long', 'Long', 0.09, (p, W, H) => {
      // long straight bridge ending in a soft tip (3/4 view)
      p.stroke(new Path().moveTo(W * 0.54, H * 0.06).lineTo(W * 0.6, H * 0.7).quadTo(W * 0.52, H * 0.86, W * 0.38, H * 0.78), INK, 6);
      p.fill(ellipsePath(W * 0.46, H * 0.76, W * 0.1, W * 0.06), SHADE);
    }, ['adult', 'elegant']),
    noseSet('nose_wide', 'Wide', 0.13, (p, W, H) => {
      p.fill(ellipsePath(W * 0.5, H * 0.62, W * 0.36, W * 0.2), SHADE);
      p.stroke(new Path().moveTo(W * 0.16, H * 0.62).quadTo(W * 0.22, H * 0.78, W * 0.38, H * 0.74), INK, 5);
      p.stroke(new Path().moveTo(W * 0.84, H * 0.62).quadTo(W * 0.78, H * 0.78, W * 0.62, H * 0.74), INK, 5);
      p.stroke(new Path().moveTo(W * 0.4, H * 0.78).quadTo(W * 0.5, H * 0.84, W * 0.6, H * 0.78), INK, 4);
    }, ['broad', 'strong']),
    noseSet('nose_snub', 'Snub', 0.08, (p, W, H) => {
      // small upturned tip with visible nostrils
      p.stroke(new Path().moveTo(W * 0.3, H * 0.5).quadTo(W * 0.5, H * 0.76, W * 0.7, H * 0.5), INK, 5);
      p.fill(ellipsePath(W * 0.42, H * 0.55, W * 0.05, W * 0.04), INK);
      p.fill(ellipsePath(W * 0.58, H * 0.55, W * 0.05, W * 0.04), INK);
    }, ['cute', 'upturned']),
    noseSet('nose_pointy', 'Pointy', 0.11, (p, W, H) => {
      // long pointed nose toward the facing side (witches, goblins)
      p.fillStroke(new Path().moveTo(W * 0.4, H * 0.1).quadTo(W * 0.52, H * 0.5, W * 0.9, H * 0.76).quadTo(W * 0.6, H * 0.82, W * 0.38, H * 0.72).close(), hex('#e8a98a'), INK, 5);
    }, ['goblin', 'witch']),
    noseSet('nose_line', 'Line', 0.07, (p, W, H) => {
      // a single ink "L": the side of the nose and its base
      p.stroke(new Path().moveTo(W * 0.56, H * 0.2).lineTo(W * 0.6, H * 0.66).lineTo(W * 0.44, H * 0.7), INK, 6);
    }, ['minimal', 'manga']),
    noseSet('nose_storybook', 'Storybook Tick', 0.065, (p, W, H) => {
      // delicate 3/4-angled tiny storybook nose tick with soft warm shade beside it
      p.fill(ellipsePath(W * 0.46, H * 0.62, W * 0.14, H * 0.1), SHADE);
      p.stroke(new Path().moveTo(W * 0.48, H * 0.44).quadTo(W * 0.64, H * 0.58, W * 0.46, H * 0.68), INK, 6);
    }, ['storybook', 'elf', 'cute', 'minimal']),
  ];
}

/** Every built-in face set (eyes, mouths, noses). */
export function builtinFaceSets(): GeneratedFaceSet[] {
  return [
    eyesBead(), eyesRound(), eyesSparkle(), eyesSleepy(), eyesFierce(), eyesButton(),
    eyesAlmond(), eyesBigPupil(), eyesNarrow(), eyesLashes(), eyesStorybook(),
    mouthLine(), mouthCartoon(), mouthCat(), mouthToothy(),
    mouthSmall(), mouthSmirk(), mouthLips(), mouthFangs(), mouthMustache(), mouthSoftLips(), mouthStorybook(),
    ...brows(),
    ...noses(),
  ];
}
