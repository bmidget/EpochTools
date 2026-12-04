import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PuppetRig2D } from '../../packages/puppet-maker/src/rig.ts';
import { PuppetImageSlicer, type RgbaImage } from '../../packages/puppet-maker/src/slicer.ts';
import { DataRepository } from '../../shared/src/repository.ts';

function paintRect(
  img: RgbaImage,
  rx: number,
  ry: number,
  rw: number,
  rh: number,
  rgba: [number, number, number, number]
): void {
  for (let y = ry; y < ry + rh; y++) {
    for (let x = rx; x < rx + rw; x++) {
      const idx = (y * img.width + x) * 4;
      img.data[idx] = rgba[0];
      img.data[idx + 1] = rgba[1];
      img.data[idx + 2] = rgba[2];
      img.data[idx + 3] = rgba[3];
    }
  }
}

describe('PuppetImageSlicer — Segmentation, Rotation & PNG Export', () => {
  it('segments disconnected character parts and encodes valid PNG buffers', () => {
    const img: RgbaImage = {
      width: 64,
      height: 64,
      data: new Uint8Array(64 * 64 * 4),
    };
    // Paint head, torso, left_hand, right_hand, left_foot, right_foot
    paintRect(img, 24, 2, 16, 14, [255, 220, 180, 255]); // head
    paintRect(img, 22, 18, 20, 20, [100, 140, 200, 255]); // torso
    paintRect(img, 6, 20, 10, 10, [255, 220, 180, 255]); // left_hand
    paintRect(img, 48, 20, 10, 10, [255, 220, 180, 255]); // right_hand
    paintRect(img, 20, 44, 10, 14, [80, 60, 50, 255]); // left_foot
    paintRect(img, 34, 44, 10, 14, [80, 60, 50, 255]); // right_foot

    const parts = PuppetImageSlicer.sliceCharacterSheet(img);
    assert.equal(parts.length, 6);
    assert.equal(parts[0]!.partKey, 'head');
    assert.equal(parts[1]!.partKey, 'torso');

    for (const part of parts) {
      // Valid PNG signature: 89 50 4E 47 0D 0A 1A 0A
      assert.equal(part.pngBuffer[0], 137);
      assert.equal(part.pngBuffer[1], 80);
      assert.equal(part.pngBuffer[2], 78);
      assert.equal(part.pngBuffer[3], 71);
    }
  });

  it('supports bounding-box merge, horizontal split, and upright rotation', () => {
    const a = { x: 0, y: 0, width: 10, height: 10, pixelCount: 50, centroidX: 5, centroidY: 5 };
    const b = { x: 8, y: 4, width: 10, height: 10, pixelCount: 50, centroidX: 13, centroidY: 9 };
    const merged = PuppetImageSlicer.mergeBoxes(a, b);
    assert.equal(merged.x, 0);
    assert.equal(merged.width, 18);
    assert.equal(merged.height, 14);

    const [top, bot] = PuppetImageSlicer.splitBoxHorizontal(merged, 7);
    assert.equal(top.height, 7);
    assert.equal(bot.height, 7);

    const img: RgbaImage = { width: 12, height: 12, data: new Uint8Array(12 * 12 * 4) };
    paintRect(img, 4, 2, 4, 8, [255, 0, 0, 255]);
    const rotated = PuppetImageSlicer.rotateUpright(img, 90);
    assert.equal(rotated.width, 12);
    assert.equal(rotated.height, 12);
  });

  it('supports dual-hand weapon attachment on PuppetRig2D', () => {
    const repo = new DataRepository(process.cwd());
    const merged = repo.loadScope('merged');
    const knight = merged.puppets.puppets.find((p) => p.id === 'pg_clockwork_knight')!;
    const rig = new PuppetRig2D(knight);

    rig.attachWeapon('left_hand', -8, 4, 1.25);
    const leftPose = rig.update(0.016);
    assert.equal(leftPose.parts.heldWeapon.scaleX, 1.25);

    rig.attachWeapon('right_hand', 12, 6, 0.9);
    const rightPose = rig.update(0.016);
    assert.ok(rightPose.parts.heldWeapon.x > leftPose.parts.heldWeapon.x);
    assert.equal(rightPose.parts.heldWeapon.scaleX, 0.9);
  });
});
