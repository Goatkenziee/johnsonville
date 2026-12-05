import "server-only";
/**
 * Mock image tasks built from sharp primitives. Each transform visibly changes the input
 * in the direction the task implies (restyle, relight, cut-out, swap, upscale ...), so
 * downstream features (editing, the Director's keyframes, the library) get realistic media.
 */
import sharp, { type OverlayOptions, type Sharp } from "sharp";
import type { AspectRatio } from "@/lib/types/generation";
import type { ResolvedInput } from "@/server/providers/types";
import { mixHex, renderStill } from "./art";
import { aspectValue, clamp, escapeXml, mentions } from "./util";

export interface EncodedImage {
  data: Buffer;
  mime: "image/jpeg" | "image/png";
  width: number;
  height: number;
}

const MAX_EDIT_SIDE = 2048;

export async function imageSize(file: string): Promise<{ width: number; height: number }> {
  const meta = await sharp(file).metadata();
  // `autoOrient` dimensions account for EXIF rotation.
  return { width: meta.autoOrient?.width ?? meta.width, height: meta.autoOrient?.height ?? meta.height };
}

/** Output size for an edit: the source size (bounded), cropped to `aspect` when given. */
export async function editDims(source: string | null, aspect: AspectRatio | undefined, fallback: { width: number; height: number }): Promise<{ width: number; height: number }> {
  let { width, height } = source ? await imageSize(source) : fallback;
  const scale = Math.min(1, MAX_EDIT_SIDE / Math.max(width, height));
  width = Math.round(width * scale);
  height = Math.round(height * scale);
  if (aspect) {
    const r = aspectValue(aspect);
    if (width / height > r) width = Math.round(height * r);
    else height = Math.round(width / r);
  }
  return { width: Math.max(64, Math.round(width / 2) * 2), height: Math.max(64, Math.round(height / 2) * 2) };
}

async function coverRaw(file: string, width: number, height: number): Promise<Buffer> {
  return sharp(file).rotate().resize(width, height, { fit: "cover", position: "attention" }).removeAlpha().png({ compressionLevel: 1 }).toBuffer();
}

async function encode(img: Sharp, alpha: boolean): Promise<EncodedImage> {
  const { data, info } = alpha
    ? await img.png({ compressionLevel: 7 }).toBuffer({ resolveWithObject: true })
    : await img.flatten({ background: "#000" }).jpeg({ quality: 92, mozjpeg: true }).toBuffer({ resolveWithObject: true });
  return { data, mime: alpha ? "image/png" : "image/jpeg", width: info.width, height: info.height };
}

/** Small "MOCK · model" tag in the bottom-left corner. */
function tagSvg(width: number, height: number, label: string): Buffer {
  const size = Math.max(10, Math.round(Math.min(width, height) * 0.022));
  const pad = Math.round(size * 0.8);
  const text = escapeXml(label.toUpperCase());
  const boxW = Math.min(width - pad, Math.round(text.length * size * 0.66 + pad * 2));
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect x="${pad}" y="${height - pad - size * 2}" width="${boxW}" height="${size * 2}" rx="${size * 0.4}" fill="#000" fill-opacity="0.45"/><text x="${pad + size * 0.7}" y="${height - pad - size * 0.62}" font-family="Inter, 'DejaVu Sans', sans-serif" font-size="${size}" letter-spacing="${size * 0.1}" fill="#fff" fill-opacity="0.85">${text}</text></svg>`,
  );
}

/** Elliptical feather mask (white inside) used to blend inserted elements. */
function featherMask(width: number, height: number, softness = 0.35, shape: "ellipse" | "rect" = "ellipse"): Buffer {
  const inner = clamp(1 - softness, 0, 0.95);
  if (shape === "rect") {
    const fx = Math.round(width * softness * 0.5);
    const fy = Math.round(height * softness * 0.5);
    return Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><filter id="b" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${Math.max(1, Math.min(fx, fy) / 2)}"/></filter></defs><rect x="${fx}" y="${fy}" width="${width - 2 * fx}" height="${height - 2 * fy}" fill="#fff" filter="url(#b)"/></svg>`,
    );
  }
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><radialGradient id="m" cx="0.5" cy="0.5" r="0.5"><stop offset="${inner}" stop-color="#fff" stop-opacity="1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient></defs><rect width="${width}" height="${height}" fill="url(#m)"/></svg>`,
  );
}

/** Resize an element into (w,h) and apply a feather mask => RGBA PNG buffer. */
async function featheredElement(
  file: string,
  width: number,
  height: number,
  fit: "cover" | "contain" | "fill",
  softness: number,
  shape: "ellipse" | "rect" = "ellipse",
): Promise<{ data: Buffer; width: number; height: number }> {
  const resized = await sharp(file)
    .rotate()
    .resize(width, height, { fit, background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .ensureAlpha()
    .png()
    .toBuffer({ resolveWithObject: true });
  const w = resized.info.width;
  const h = resized.info.height;
  const data = await sharp(resized.data)
    .composite([{ input: featherMask(w, h, softness, shape), blend: "dest-in" }])
    .png()
    .toBuffer();
  return { data, width: w, height: h };
}

export interface EditContext {
  prompt: string;
  seed: number;
  label: string;
}

/**
 * Up to three reference images as small framed thumbnails in the top-right corner: above the
 * card's motion-safe text area, so they never cover the prompt (references are often offline
 * cards themselves, and their text over the prompt would be unreadable).
 */
async function referenceThumbs(files: string[], width: number, height: number): Promise<OverlayOptions[]> {
  const thumbH = Math.max(24, Math.round(Math.min(height * 0.12, width * 0.2)));
  const gap = Math.max(4, Math.round(thumbH * 0.12));
  const radius = Math.max(2, Math.round(thumbH * 0.08));
  const top = Math.round(height * 0.09);
  let right = width - Math.round(Math.min(width, height) * 0.075);
  const out: OverlayOptions[] = [];
  for (const file of files.slice(0, 3)) {
    const size = await imageSize(file);
    const thumbW = Math.round(thumbH * clamp(size.width / Math.max(1, size.height), 0.56, 1.78));
    if (right - thumbW < width / 2) break;
    const shape = (attrs: string) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${thumbW}" height="${thumbH}"><rect ${attrs} rx="${radius}"/></svg>`);
    const data = await sharp(file)
      .rotate()
      .resize(thumbW, thumbH, { fit: "cover" })
      .ensureAlpha()
      .composite([
        { input: shape(`width="${thumbW}" height="${thumbH}" fill="#fff"`), blend: "dest-in" },
        { input: shape(`x="0.5" y="0.5" width="${thumbW - 1}" height="${thumbH - 1}" fill="none" stroke="#fff" stroke-opacity="0.35"`) },
      ])
      .png()
      .toBuffer();
    right -= thumbW;
    out.push({ input: data, left: right, top });
    right -= gap;
  }
  return out;
}

/**
 * Restyle / edit. With a source: the source graded towards the prompt's colours (a bare tint
 * plate, so no text lands on the source's own). Without one: a fresh card for the prompt.
 * References show as thumbnails beside the card text rather than pasted over it.
 */
export async function editImage(args: EditContext & { source: string | null; references: string[]; width: number; height: number }): Promise<EncodedImage> {
  const { width, height } = args;
  const overlays: OverlayOptions[] = [];
  let base: Buffer;
  if (args.source) {
    const tint = await renderStill({ width, height, prompt: args.prompt, seed: args.seed, caption: null, bare: true, format: "png" });
    base = await sharp(await coverRaw(args.source, width, height))
      .composite([{ input: tint, blend: "soft-light" }])
      .modulate({ saturation: 1.12 })
      .png({ compressionLevel: 1 })
      .toBuffer();
  } else {
    // The card's footer carries the label, so the corner tag isn't drawn over it.
    base = await renderStill({ width, height, prompt: args.prompt, seed: args.seed, caption: { slate: args.label }, format: "png" });
  }
  overlays.push(...(await referenceThumbs(args.references, width, height)));
  if (args.source) overlays.push({ input: tagSvg(width, height, args.label), left: 0, top: 0 });
  return encode(sharp(base).composite(overlays), false);
}

/** Inpaint: fill the mask (white = replace) with prompt imagery; ellipse when no mask. */
export async function inpaintImage(args: EditContext & { source: string; mask: string | null; width: number; height: number }): Promise<EncodedImage> {
  const { width, height } = args;
  const base = await coverRaw(args.source, width, height);
  // A bare tint: card text clipped to the mask would read as stray fragments.
  const fill = await renderStill({ width, height, prompt: args.prompt, seed: args.seed, caption: null, bare: true, format: "png" });
  // White = replace. Without a mask, repaint a soft central ellipse.
  const maskSource = args.mask
    ? sharp(args.mask).rotate().resize(width, height, { fit: "fill" }).blur(Math.max(1, Math.min(width, height) / 200))
    : sharp(
        Buffer.from(
          `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><radialGradient id="g"><stop offset="0.6" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient></defs><rect width="${width}" height="${height}" fill="#000"/><ellipse cx="${width / 2}" cy="${height / 2}" rx="${width * 0.28}" ry="${height * 0.32}" fill="url(#g)"/></svg>`,
        ),
      );
  const maskRaw = await maskSource.flatten({ background: "#000" }).greyscale().resize(width, height, { fit: "fill" }).extractChannel(0).raw().toBuffer();
  // Separate pipelines: sharp applies removeAlpha after joinChannel within one pipeline.
  const fillRgb = await sharp(fill).resize(width, height, { fit: "fill" }).removeAlpha().raw().toBuffer();
  const fillRgba = await sharp(fillRgb, { raw: { width, height, channels: 3 } })
    .joinChannel(maskRaw, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer();
  return encode(sharp(base).composite([{ input: fillRgba }, { input: tagSvg(width, height, args.label) }]), false);
}

/** Outpaint: extend the canvas to `aspect` (or 1.5x on the long axis) with a graded blur fill. */
export async function outpaintImage(args: EditContext & { source: string; aspect?: AspectRatio }): Promise<EncodedImage> {
  const src = await imageSize(args.source);
  const scale = Math.min(1, 1600 / Math.max(src.width, src.height));
  const sw = Math.round(src.width * scale);
  const sh = Math.round(src.height * scale);
  let cw: number;
  let ch: number;
  if (args.aspect) {
    const r = aspectValue(args.aspect);
    cw = Math.max(sw, Math.round(sh * r));
    ch = Math.max(sh, Math.round(cw / r));
    cw = Math.round(ch * r);
    if (cw <= sw && ch <= sh) {
      cw = Math.round(sw * 1.25);
      ch = Math.round(sh * 1.25);
    }
  } else if (sw >= sh) {
    cw = Math.round(sw * 1.5);
    ch = sh;
  } else {
    cw = sw;
    ch = Math.round(sh * 1.5);
  }
  cw = Math.round(cw / 2) * 2;
  ch = Math.round(ch / 2) * 2;
  const plate = await renderStill({ width: cw, height: ch, prompt: args.prompt, seed: args.seed, caption: null, bare: true, format: "png" });
  const background = await sharp(await coverRaw(args.source, cw, ch))
    .blur(Math.max(8, Math.min(cw, ch) / 30))
    .composite([{ input: plate, blend: "soft-light" }])
    .png({ compressionLevel: 1 })
    .toBuffer();
  const center = await featheredElement(args.source, sw, sh, "fill", 0.06, "rect");
  return encode(
    sharp(background).composite([
      { input: center.data, left: Math.round((cw - center.width) / 2), top: Math.round((ch - center.height) / 2) },
      { input: tagSvg(cw, ch, args.label) },
    ]),
    false,
  );
}

export async function upscaleImage(source: string, factor: number): Promise<EncodedImage> {
  const src = await imageSize(source);
  const f = clamp(factor, 1, 8);
  const maxSide = 8192;
  const scale = Math.min(f, maxSide / Math.max(src.width, src.height));
  const width = Math.round(src.width * scale);
  const height = Math.round(src.height * scale);
  const meta = await sharp(source).metadata();
  const img = sharp(source).rotate().resize(width, height, { kernel: "lanczos3", fit: "fill" }).sharpen({ sigma: 0.9, m1: 0.6, m2: 2 });
  return encode(img, !!meta.hasAlpha);
}

/**
 * Background removal approximation: estimate the backdrop colour from the image border,
 * matte by colour distance (smoothstep), keep the largest centred mass by weighting with a
 * soft centre prior, then feather the alpha edge.
 */
export async function removeBackground(source: string): Promise<EncodedImage> {
  const src = await imageSize(source);
  const scale = Math.min(1, MAX_EDIT_SIDE / Math.max(src.width, src.height));
  const width = Math.max(2, Math.round(src.width * scale));
  const height = Math.max(2, Math.round(src.height * scale));
  const rgb = await sharp(source).rotate().resize(width, height, { fit: "fill" }).removeAlpha().raw().toBuffer();

  // Border statistics (outer 3% band).
  const band = Math.max(1, Math.round(Math.min(width, height) * 0.03));
  const samples: number[][] = [[], [], []];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= band && x < width - band && y >= band && y < height - band) continue;
      if ((x + y) % 3) continue; // subsample
      const i = (y * width + x) * 3;
      samples[0]!.push(rgb[i]!);
      samples[1]!.push(rgb[i + 1]!);
      samples[2]!.push(rgb[i + 2]!);
    }
  }
  const median = (arr: number[]) => {
    const s = [...arr].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)] ?? 0;
  };
  const bg = samples.map(median) as [number, number, number];
  let spread = 0;
  const n = samples[0]!.length || 1;
  for (let i = 0; i < n; i++) {
    spread += Math.hypot(samples[0]![i]! - bg[0], samples[1]![i]! - bg[1], samples[2]![i]! - bg[2]);
  }
  spread /= n;
  const t0 = clamp(spread * 1.2 + 12, 18, 120);
  const t1 = t0 + 48;

  const alpha = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) {
    const ny = (y / (height - 1)) * 2 - 1;
    for (let x = 0; x < width; x++) {
      const nx = (x / (width - 1)) * 2 - 1;
      const i = y * width + x;
      const d = Math.hypot(rgb[i * 3]! - bg[0], rgb[i * 3 + 1]! - bg[1], rgb[i * 3 + 2]! - bg[2]);
      const s = clamp((d - t0) / (t1 - t0), 0, 1);
      const colorMatte = s * s * (3 - 2 * s);
      // Centre prior: subjects are usually framed centrally; edges lean to background.
      const prior = clamp(1.25 - Math.hypot(nx * 0.9, ny * 0.8), 0, 1);
      alpha[i] = Math.round(clamp(colorMatte * (0.55 + 0.45 * prior) + prior * 0.12 * colorMatte, 0, 1) * 255);
    }
  }
  // blur() widens single-band input to sRGB; extract the band back.
  const softAlpha = await sharp(alpha, { raw: { width, height, channels: 1 } })
    .blur(Math.max(0.6, Math.min(width, height) / 600))
    .extractChannel(0)
    .raw()
    .toBuffer();
  const out = sharp(rgb, { raw: { width, height, channels: 3 } }).joinChannel(softAlpha, { raw: { width, height, channels: 1 } });
  return encode(out, true);
}

/** Relight with a coloured key light whose direction / colour come from the prompt. */
export async function relightImage(args: EditContext & { source: string; width: number; height: number }): Promise<EncodedImage> {
  const { width, height, prompt } = args;
  const p = prompt.toLowerCase();
  const color = mentions(p, ["cool", "blue", "moon", "night", "cold", "ice"])
    ? "#6fa8ff"
    : mentions(p, ["neon", "pink", "magenta", "purple", "club"])
      ? "#ff4fd8"
      : mentions(p, ["green", "toxic", "forest"])
        ? "#6dff9a"
        : mentions(p, ["red", "fire", "danger", "emergency"])
          ? "#ff5a3c"
          : mentions(p, ["daylight", "white", "studio", "soft"])
            ? "#fff4e0"
            : "#ffb36b";
  const pos = mentions(p, ["left"]) ? [0.05, 0.45] : mentions(p, ["right"]) ? [0.95, 0.45] : mentions(p, ["top", "above", "overhead"]) ? [0.5, 0.0] : mentions(p, ["back", "rim", "behind"]) ? [0.5, 0.2] : mentions(p, ["bottom", "below", "under"]) ? [0.5, 1.0] : [0.2, 0.15];
  const r = Math.max(width, height) * 0.9;
  const shadow = mixHex(color, "#000000", 0.85);
  const light = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><defs><radialGradient id="l" cx="${pos[0]! * width}" cy="${pos[1]! * height}" r="${r}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${color}" stop-opacity="0.95"/><stop offset="0.55" stop-color="${color}" stop-opacity="0.35"/><stop offset="1" stop-color="${shadow}" stop-opacity="0.9"/></radialGradient></defs><rect width="${width}" height="${height}" fill="url(#l)"/></svg>`,
  );
  const base = await coverRaw(args.source, width, height);
  const img = sharp(base)
    .modulate({ brightness: 0.92 })
    .composite([{ input: light, blend: "soft-light" }, { input: light, blend: "overlay" }, { input: tagSvg(width, height, args.label) }]);
  return encode(img, false);
}

/** Face swap: the face image (centre crop) blended in a feathered oval over the upper third. */
export async function faceSwapImage(args: EditContext & { source: string; face: string; width: number; height: number }): Promise<EncodedImage> {
  const { width, height } = args;
  const base = await coverRaw(args.source, width, height);
  const fh = Math.round(Math.min(width, height) * 0.34);
  const fw = Math.round(fh * 0.78);
  const face = await featheredElement(args.face, fw, fh, "cover", 0.35);
  // Match the face to the scene's average colour a little.
  const stats = await sharp(base).stats();
  const avg = stats.channels.slice(0, 3).map((c) => Math.round(c.mean)) as [number, number, number];
  const tinted = await sharp(face.data).tint({ r: 128 + (avg[0] - 128) / 3, g: 128 + (avg[1] - 128) / 3, b: 128 + (avg[2] - 128) / 3 }).png().toBuffer();
  return encode(
    sharp(base).composite([
      { input: tinted, left: Math.round((width - face.width) / 2), top: Math.round(height * 0.12) },
      { input: tagSvg(width, height, args.label) },
    ]),
    false,
  );
}

/** Virtual try-on: the garment fitted over the torso area with a soft edge. */
export async function tryOnImage(args: EditContext & { source: string; garment: string; width: number; height: number }): Promise<EncodedImage> {
  const { width, height } = args;
  const base = await coverRaw(args.source, width, height);
  const gw = Math.round(width * 0.46);
  const gh = Math.round(height * 0.46);
  const garment = await featheredElement(args.garment, gw, gh, "contain", 0.18, "rect");
  return encode(
    sharp(base).composite([
      { input: garment.data, left: Math.round((width - garment.width) / 2), top: Math.round(height * 0.36) },
      { input: tagSvg(width, height, args.label) },
    ]),
    false,
  );
}

/** Pick the first input of the wanted roles (in role priority order). */
export function pickInput(inputs: ResolvedInput[], roles: ResolvedInput["role"][], kind: ResolvedInput["kind"] = "image"): ResolvedInput | undefined {
  for (const role of roles) {
    const hit = inputs.find((i) => i.role === role && i.kind === kind);
    if (hit) return hit;
  }
  return undefined;
}
