/**
 * Offline preview cards: the prompt stays inside the motion-safe area (camera moves on a card
 * never cut it off), tint plates carry no text, and an edit with reference cards keeps their
 * text off the prompt.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { MOTION_SAFE_AREA, renderStill } from "@/server/providers/mock/art";
import { editImage } from "@/server/providers/mock/image-ops";

const LONG =
  "Establishing plate of the main location, empty of people: the night bus depot at 3am, rain on the windows, a single flickering sodium lamp over bay seven, wet asphalt reflecting the empty route signs";

/** Where the prompt text is: pixels brighter than any label or background (as fractions). */
async function textBox(img: Buffer, fromRow = 0) {
  const { data, info } = await sharp(img).removeAlpha().toColourspace("b-w").raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  let x0 = width, x1 = -1, y0 = height, y1 = -1;
  for (let y = fromRow; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * channels]! <= 215) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  }
  return { found: x1 >= 0, x0: x0 / width, x1: x1 / width, y0: y0 / height, y1: y1 / height };
}

const lo = (1 - MOTION_SAFE_AREA) / 2 - 0.005;
const hi = 1 - lo;

describe("offline preview cards", () => {
  it.each([
    [1920, 1080],
    [1080, 1920],
    [1024, 1024],
    [1280, 544],
  ])("keep a long prompt inside the motion-safe area at %ix%i", async (width, height) => {
    const box = await textBox(await renderStill({ width, height, prompt: LONG, seed: 7, caption: null, format: "png" }));
    expect(box.found).toBe(true);
    expect(box.x0).toBeGreaterThanOrEqual(lo);
    expect(box.x1).toBeLessThanOrEqual(hi);
    expect(box.y0).toBeGreaterThanOrEqual(lo);
    expect(box.y1).toBeLessThanOrEqual(hi);
  });

  it("render bare tint plates without any text", async () => {
    const plate = await renderStill({ width: 640, height: 360, prompt: LONG, seed: 7, caption: null, bare: true, format: "png" });
    expect((await textBox(plate)).found).toBe(false);
  });

  it("keep reference cards off an edit's prompt", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mock-cards-"));
    try {
      const refs = await Promise.all(
        [0, 1].map(async (i) => {
          const file = path.join(dir, `ref-${i}.png`);
          fs.writeFileSync(file, await renderStill({ width: 1024, height: 1024, prompt: `Character sheet ${i}: ${LONG}`, seed: i, caption: null, format: "png" }));
          return file;
        }),
      );
      const img = await editImage({ prompt: LONG, seed: 3, label: "Mock · Test", source: null, references: refs, width: 1920, height: 1080 });
      // Below the reference thumbnails (top-right corner) the only bright text is the prompt.
      const box = await textBox(img.data, Math.round(1080 * 0.22));
      expect(box.found).toBe(true);
      expect(box.x0).toBeGreaterThanOrEqual(lo);
      expect(box.x1).toBeLessThanOrEqual(hi);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
