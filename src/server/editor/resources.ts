import "server-only";
/**
 * Local renderer resources: fonts for drawtext / libass and color "looks" for the `lut`
 * field of clip grades. Looks are either real .cube LUT files (public/luts/<id>.cube or
 * DATA_DIR/luts/<id>.cube) or one of the built-in filter-based looks below.
 */
import fs from "node:fs";
import path from "node:path";
import { env } from "@/server/env";
import { fv, type FontChoice } from "./graph";

const FONT_DIRS = [
  "/usr/share/fonts/truetype/dejavu",
  "/usr/share/fonts/dejavu",
  "/usr/share/fonts/TTF",
  "/usr/share/fonts/truetype/liberation",
  "/usr/local/share/fonts",
  "/Library/Fonts",
  "/System/Library/Fonts/Supplemental",
  "C:\\Windows\\Fonts",
];
const REGULAR = ["DejaVuSans.ttf", "LiberationSans-Regular.ttf", "Arial.ttf", "arial.ttf"];
const BOLD = ["DejaVuSans-Bold.ttf", "LiberationSans-Bold.ttf", "Arial Bold.ttf", "arialbd.ttf"];

export interface RenderFonts {
  regular: FontChoice;
  bold: FontChoice;
  /** Family name for ASS styles (libass resolves it through fontconfig). */
  assFamily: string;
}

let cachedFonts: RenderFonts | null = null;

function findFont(names: string[]): string | null {
  for (const dir of FONT_DIRS) {
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        if (fs.statSync(file).isFile()) return file;
      } catch {
        /* keep looking */
      }
    }
  }
  return null;
}

/** Fonts for burned-in text. Falls back to fontconfig family names when no file is found. */
export function renderFonts(): RenderFonts {
  if (cachedFonts) return cachedFonts;
  const regular = findFont(REGULAR);
  const bold = findFont(BOLD) ?? regular;
  const family = regular && /liberation/i.test(regular) ? "Liberation Sans" : "DejaVu Sans";
  cachedFonts = {
    regular: { file: regular, family: "Sans" },
    bold: { file: bold, family: "Sans:style=Bold" },
    assFamily: family,
  };
  return cachedFonts;
}

/** Built-in looks (filter chains), addressable by `color.lut`. */
export const BUILTIN_LOOKS: Record<string, { name: string; filter: string }> = {
  teal_orange: {
    name: "Teal & orange",
    filter: "colorbalance=rs=-0.06:bs=0.08:rm=0.02:bm=-0.02:rh=0.08:gh=0.02:bh=-0.08,eq=saturation=1.1:contrast=1.05",
  },
  bleach_bypass: { name: "Bleach bypass", filter: "eq=saturation=0.55:contrast=1.25:gamma=0.95" },
  noir: { name: "Noir", filter: "hue=s=0,eq=contrast=1.35:brightness=-0.03" },
  black_white: { name: "Black & white", filter: "hue=s=0" },
  warm_film: {
    name: "Warm film",
    filter: "colortemperature=temperature=5200,curves=preset=medium_contrast,eq=saturation=1.05",
  },
  cool_night: { name: "Cool night", filter: "colortemperature=temperature=9000,eq=brightness=-0.06:saturation=0.85" },
  vintage: { name: "Vintage", filter: "curves=preset=vintage,eq=saturation=0.9" },
  cross_process: { name: "Cross process", filter: "curves=preset=cross_process" },
  faded: { name: "Faded", filter: `curves=all=${fv("0/0.07 1/0.93")},eq=saturation=0.82` },
  high_contrast: { name: "High contrast", filter: "curves=preset=strong_contrast" },
  matrix_green: { name: "Green tint", filter: "colorbalance=gs=0.06:gm=0.08:rs=-0.04:bh=-0.04,eq=saturation=0.9" },
  sepia: { name: "Sepia", filter: "colorchannelmixer=.393:.769:.189:0:.349:.686:.168:0:.272:.534:.131" },
};

const LOOK_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/i;

/**
 * Resolve a look id to a filter. Real LUT files win over built-ins so a deployment can
 * ship its own grades; unknown ids resolve to null (the grade is skipped).
 */
export function resolveLook(id: string): string | null {
  if (!LOOK_ID.test(id)) return null;
  for (const dir of [path.resolve(process.cwd(), "public", "luts"), path.resolve(env.DATA_DIR, "luts")]) {
    const file = path.join(dir, `${id}.cube`);
    try {
      if (fs.statSync(file).isFile()) return `lut3d=file=${fv(file)}`;
    } catch {
      /* not found */
    }
  }
  return BUILTIN_LOOKS[id.toLowerCase()]?.filter ?? null;
}
