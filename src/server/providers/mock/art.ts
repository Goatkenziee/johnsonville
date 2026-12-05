import "server-only";
/**
 * Procedural "cinematic still" renderer for the mock provider. A prompt is mapped to a
 * scene (setting, time of day, weather, subjects) and drawn as layered SVG — graded sky,
 * sun/moon glow, parallax silhouettes with atmospheric haze, rim-lit subjects, vignette —
 * then rasterized by sharp with film grain. Everything is seeded by the prompt hash so the
 * same prompt + seed always produces the same frame.
 */
import sharp, { type Sharp } from "sharp";
import { Rng, clamp, escapeXml, hashString, mentions, wrapText } from "./util";

export type SceneKind =
  | "city"
  | "forest"
  | "ocean"
  | "desert"
  | "mountains"
  | "space"
  | "snow"
  | "interior"
  | "plains";
export type TimeOfDay = "night" | "neon" | "sunset" | "golden" | "dawn" | "day" | "storm" | "noir";
export type Weather = "clear" | "rain" | "snow" | "fog";

export interface Palette {
  /** Sky gradient: zenith, middle, horizon. */
  sky: [string, string, string];
  sun: string;
  glow: string;
  /** Silhouette layers from far to near. */
  far: string;
  mid: string;
  near: string;
  ground: [string, string];
  haze: string;
  accent: string;
  rim: string;
}

export interface SceneSpec {
  kind: SceneKind;
  time: TimeOfDay;
  weather: Weather;
  palette: Palette;
  figures: number;
  vehicle: boolean;
  animal: "none" | "bird" | "quadruped";
  /** Horizon height as a fraction of the frame. */
  horizon: number;
  sunX: number;
  sunY: number;
  sunVisible: boolean;
}

const PALETTES: Record<TimeOfDay, Palette> = {
  night: {
    sky: ["#03050d", "#0d1633", "#283a6b"],
    sun: "#e8eeff",
    glow: "#8fa8ff",
    far: "#1a2446",
    mid: "#0f1630",
    near: "#05070f",
    ground: ["#0a0f22", "#020308"],
    haze: "#4a5f9e",
    accent: "#ffcf6e",
    rim: "#9fb6ff",
  },
  neon: {
    sky: ["#07031a", "#2a0b48", "#8a1f6f"],
    sun: "#ffd6f5",
    glow: "#ff4fd8",
    far: "#3a1658",
    mid: "#1d0b33",
    near: "#07030f",
    ground: ["#160a2a", "#040108"],
    haze: "#c03fb0",
    accent: "#2ef2ff",
    rim: "#ff6be3",
  },
  sunset: {
    sky: ["#1b1a4a", "#a93f63", "#f7a457"],
    sun: "#fff0c2",
    glow: "#ffb35c",
    far: "#7a3f66",
    mid: "#3f1f45",
    near: "#160a1c",
    ground: ["#2c1426", "#0c050c"],
    haze: "#f08a6c",
    accent: "#ffd27f",
    rim: "#ffc46b",
  },
  golden: {
    sky: ["#3b5a8c", "#d9a066", "#ffd89a"],
    sun: "#fff7dc",
    glow: "#ffcc70",
    far: "#a7826a",
    mid: "#5e4636",
    near: "#21160f",
    ground: ["#5a4128", "#1b120a"],
    haze: "#ffdca8",
    accent: "#ffe7a3",
    rim: "#ffd27a",
  },
  dawn: {
    sky: ["#25345f", "#8b7cc2", "#f7c6b8"],
    sun: "#fff3ea",
    glow: "#ffc2b0",
    far: "#8d86b8",
    mid: "#4f4b78",
    near: "#1c1a30",
    ground: ["#3a3656", "#121020"],
    haze: "#e9c7d6",
    accent: "#ffd6c4",
    rim: "#ffd0c0",
  },
  day: {
    sky: ["#1f5fd1", "#5f9ef0", "#d4e8ff"],
    sun: "#ffffff",
    glow: "#fff6d8",
    far: "#8fa9c9",
    mid: "#4d6a7e",
    near: "#1f2c33",
    ground: ["#4f6b3a", "#1d2a16"],
    haze: "#e3efff",
    accent: "#ffe9a8",
    rim: "#fffbe8",
  },
  storm: {
    sky: ["#14181d", "#353e48", "#6d7781"],
    sun: "#e6edf5",
    glow: "#9aa8b8",
    far: "#4b545e",
    mid: "#2b3138",
    near: "#0e1114",
    ground: ["#23282d", "#0a0c0e"],
    haze: "#8d98a5",
    accent: "#d8e4f0",
    rim: "#b9c6d4",
  },
  noir: {
    sky: ["#060606", "#262626", "#6a6a6a"],
    sun: "#f2f2f2",
    glow: "#bdbdbd",
    far: "#3c3c3c",
    mid: "#1f1f1f",
    near: "#080808",
    ground: ["#1a1a1a", "#030303"],
    haze: "#9a9a9a",
    accent: "#ffffff",
    rim: "#e0e0e0",
  },
};

/** Map a prompt to a deterministic scene description. */
export function describeScene(prompt: string, seed: number): SceneSpec {
  const rng = new Rng(seed ^ 0x51ed27);
  const p = prompt.toLowerCase();

  const kind: SceneKind = mentions(p, ["space", "galaxy", "planet", "nebula", "cosmos", "astronaut", "spaceship", "orbit", "stars"])
    ? "space"
    : mentions(p, ["room", "interior", "kitchen", "office", "bar ", "cafe", "café", "studio", "bedroom", "hallway", "corridor", "library", "apartment", "inside", "diner", "warehouse", "lab"])
      ? "interior"
      : mentions(p, ["city", "street", "neon", "cyberpunk", "downtown", "skyline", "alley", "building", "urban", "tokyo", "new york", "metropolis", "rooftop", "skyscraper", "town"])
        ? "city"
        : mentions(p, ["snow", "winter", "ice", "arctic", "frozen", "glacier", "blizzard"])
          ? "snow"
          : mentions(p, ["ocean", "sea", "beach", "wave", "coast", "lake", "river", "water", "island", "harbor", "harbour", "shore", "boat", "ship"])
            ? "ocean"
            : mentions(p, ["desert", "dune", "sand", "canyon", "mars", "wasteland"])
              ? "desert"
              : mentions(p, ["forest", "woods", "jungle", "tree", "garden", "park", "grove", "rainforest"])
                ? "forest"
                : mentions(p, ["mountain", "peak", "alps", "cliff", "valley", "volcano", "summit"])
                  ? "mountains"
                  : rng.pick<SceneKind>(["mountains", "plains", "ocean", "city", "forest", "desert"]);

  const time: TimeOfDay = mentions(p, ["noir", "black and white", "black-and-white", "monochrome", "b&w"])
    ? "noir"
    : mentions(p, ["neon", "cyberpunk", "synthwave", "vaporwave", "club", "rave"])
      ? "neon"
      : mentions(p, ["storm", "rain", "thunder", "overcast", "gloomy", "grey", "gray"])
        ? "storm"
        : mentions(p, ["night", "midnight", "moon", "dark", "nocturnal", "starlit"])
          ? "night"
          : mentions(p, ["sunset", "dusk", "evening", "twilight"])
            ? "sunset"
            : mentions(p, ["golden hour", "golden", "warm light", "autumn"])
              ? "golden"
              : mentions(p, ["dawn", "sunrise", "morning", "pastel"])
                ? "dawn"
                : mentions(p, ["noon", "daylight", "sunny", "bright", "summer", "day"])
                  ? "day"
                  : kind === "space"
                    ? "night"
                    : kind === "snow"
                      ? rng.pick<TimeOfDay>(["dawn", "day", "night"])
                      : rng.pick<TimeOfDay>(["sunset", "golden", "dawn", "night", "day", "neon", "sunset"]);

  const weather: Weather = mentions(p, ["rain", "rainy", "downpour", "drizzle", "storm"])
    ? "rain"
    : mentions(p, ["snow", "snowing", "blizzard", "snowfall"])
      ? "snow"
      : mentions(p, ["fog", "mist", "haze", "smoke", "foggy", "misty"])
        ? "fog"
        : "clear";

  let figures = 0;
  if (mentions(p, ["crowd", "people", "group", "team", "army", "family", "friends", "band"])) figures = rng.int(3, 5);
  else if (mentions(p, ["two ", "couple", "pair", "duo", "lovers", "both", "duel"])) figures = 2;
  else if (
    mentions(p, [
      "man", "woman", "person", "girl", "boy", "figure", "character", "hero", "warrior", "detective", "portrait",
      "she ", "he ", "child", "soldier", "knight", "astronaut", "dancer", "singer", "explorer", "traveler",
      "traveller", "samurai", "pilot", "wizard", "witch", "king", "queen", "princess", "cowboy", "runner",
      "agent", "spy", "monk", "stranger", "lady", "guy", "kid", "actor", "model", "influencer", "chef",
    ])
  )
    figures = 1;

  const vehicle = mentions(p, ["car", "vehicle", "truck", "motorcycle", "bike", "taxi", "racecar", "jeep", "van"]);
  const animal: SceneSpec["animal"] = mentions(p, ["bird", "dragon", "eagle", "crow", "raven", "hawk", "owl", "phoenix", "bat"])
    ? "bird"
    : mentions(p, ["dog", "cat", "horse", "wolf", "fox", "deer", "lion", "tiger", "bear", "animal", "creature"])
      ? "quadruped"
      : "none";

  const horizon = kind === "interior" ? 0.72 : kind === "space" ? 0.8 : rng.range(0.56, 0.68);
  const sunX = rng.range(0.22, 0.78);
  const sunY = time === "day" ? rng.range(0.12, 0.3) : time === "night" || time === "neon" ? rng.range(0.14, 0.34) : horizon - rng.range(0.05, 0.16);
  const sunVisible = kind !== "interior" && time !== "storm" && weather !== "rain";

  const base = PALETTES[time];
  let palette: Palette = base;
  if (kind === "forest" && time === "day") {
    palette = { ...base, ground: ["#2f5a2a", "#0f1f0c"], far: "#6f8f7a", mid: "#2f4d3a" };
  } else if (kind === "snow") {
    // Snow fields reflect the sky: light ground, cool shadows.
    palette = {
      ...base,
      ground: [mixHex(base.haze, "#ffffff", 0.55), mixHex(base.mid, "#dfe9ff", 0.35)],
      near: mixHex(base.near, "#1c2638", 0.4),
    };
  }

  return { kind, time, weather, palette, figures, vehicle, animal, horizon, sunX, sunY, sunVisible };
}

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------

function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const n = Number.parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: [number, number, number]): string {
  return `#${[r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("")}`;
}

export function mixHex(a: string, b: string, t: number): string {
  const ca = hexToRgb(a);
  const cb = hexToRgb(b);
  return rgbToHex([ca[0] + (cb[0] - ca[0]) * t, ca[1] + (cb[1] - ca[1]) * t, ca[2] + (cb[2] - ca[2]) * t]);
}

/** Dominant colours of the scene a prompt maps to (used for grading edits / audio-reactive tints). */
export function promptColors(prompt: string, seed = hashString(prompt)): { primary: string; secondary: string; accent: string } {
  const s = describeScene(prompt, seed);
  return { primary: s.palette.sky[2], secondary: s.palette.sky[1], accent: s.palette.accent };
}

// ---------------------------------------------------------------------------
// Shape builders (all coordinates in pixels)
// ---------------------------------------------------------------------------

const f = (n: number) => (Math.round(n * 10) / 10).toString();

/** Midpoint-displacement ridge line from x=0..w. */
function ridge(rng: Rng, w: number, baseY: number, amplitude: number, roughness: number, depth = 7): Array<[number, number]> {
  let pts: Array<[number, number]> = [
    [-w * 0.02, baseY - rng.range(0, amplitude)],
    [w * 1.02, baseY - rng.range(0, amplitude)],
  ];
  let amp = amplitude;
  for (let d = 0; d < depth; d++) {
    const next: Array<[number, number]> = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, y1] = pts[i]!;
      const [x2, y2] = pts[i + 1]!;
      next.push([x1, y1], [(x1 + x2) / 2, (y1 + y2) / 2 + rng.range(-amp, amp)]);
    }
    next.push(pts[pts.length - 1]!);
    pts = next;
    amp *= roughness;
  }
  return pts.map(([x, y]) => [x, Math.min(baseY + amplitude * 0.3, y)]);
}

function ridgePath(points: Array<[number, number]>, w: number, h: number): string {
  return `M${f(-w * 0.02)},${f(h)} ${points.map(([x, y]) => `L${f(x)},${f(y)}`).join(" ")} L${f(w * 1.02)},${f(h)} Z`;
}

/**
 * Standing human silhouette with feet at (x, footY), built from overlapping parts
 * (head, torso, arms, legs); `stance` shifts the weight / arm swing a little.
 */
function figurePath(x: number, footY: number, height: number, coat: boolean, stance: number): string[] {
  const s = height;
  const P = (px: number, py: number) => `${f(x + px * s)},${f(footY - s + py * s)}`;
  const swing = stance * 0.03;
  const hem = coat ? 0.125 : 0.085;
  const head = `M${P(-0.056, 0.072)} a${f(0.056 * s)},${f(0.064 * s)} 0 1,0 ${f(0.112 * s)},0 a${f(0.056 * s)},${f(0.064 * s)} 0 1,0 ${f(-0.112 * s)},0 Z`;
  const neck = `M${P(-0.022, 0.12)} L${P(0.022, 0.12)} L${P(0.026, 0.16)} L${P(-0.026, 0.16)} Z`;
  const torso = [
    `M${P(-0.03, 0.15)}`,
    `C${P(-0.1, 0.152)} ${P(-0.12, 0.17)} ${P(-0.118, 0.215)}`,
    `L${P(-0.092, 0.42)}`,
    `L${P(-hem, coat ? 0.66 : 0.56)}`,
    `L${P(hem, coat ? 0.66 : 0.56)}`,
    `L${P(0.092, 0.42)}`,
    `L${P(0.118, 0.215)}`,
    `C${P(0.12, 0.17)} ${P(0.1, 0.152)} ${P(0.03, 0.15)}`,
    "Z",
  ].join(" ");
  const arm = (side: -1 | 1) => {
    const sw = side * swing;
    return [
      `M${P(side * 0.098, 0.18)}`,
      `C${P(side * 0.13, 0.19)} ${P(side * 0.138, 0.23)} ${P(side * 0.136, 0.27)}`,
      `L${P(side * 0.128 + sw, 0.53)}`,
      `Q${P(side * 0.118 + sw, 0.56)} ${P(side * 0.104 + sw, 0.53)}`,
      `L${P(side * 0.1, 0.3)}`,
      "Z",
    ].join(" ");
  };
  const leg = (side: -1 | 1) => {
    const step = side * stance * 0.025;
    return [
      `M${P(side * 0.006, 0.52)}`,
      `L${P(side * 0.082, 0.52)}`,
      `L${P(side * 0.07 + step, 0.97)}`,
      `L${P(side * 0.085 + step + side * 0.02, 1.0)}`,
      `L${P(side * 0.032 + step, 1.0)}`,
      `L${P(side * 0.022 + step, 0.97)}`,
      `L${P(side * 0.004, 0.62)}`,
      "Z",
    ].join(" ");
  };
  return [head, neck, torso, arm(-1), arm(1), leg(-1), leg(1)];
}

function carPath(x: number, groundY: number, length: number, facingRight: boolean): string[] {
  const k = facingRight ? 1 : -1;
  const L = length;
  const P = (px: number, py: number) => `${f(x + k * px * L)},${f(groundY - py * L)}`;
  const body = [
    `M${P(-0.5, 0.08)}`,
    `L${P(-0.5, 0.2)}`,
    `Q${P(-0.48, 0.25)} ${P(-0.4, 0.26)}`,
    `L${P(-0.24, 0.27)}`,
    `L${P(-0.12, 0.4)}`,
    `L${P(0.16, 0.4)}`,
    `L${P(0.3, 0.27)}`,
    `L${P(0.46, 0.24)}`,
    `Q${P(0.52, 0.2)} ${P(0.5, 0.1)}`,
    `L${P(0.5, 0.08)}`,
    "Z",
  ].join(" ");
  const wheel = (cx: number) => {
    const r = 0.1 * L;
    return `M${f(x + k * cx * L - r)},${f(groundY - r)} a${f(r)},${f(r)} 0 1,0 ${f(2 * r)},0 a${f(r)},${f(r)} 0 1,0 ${f(-2 * r)},0 Z`;
  };
  return [body, wheel(-0.3), wheel(0.3)];
}

function quadrupedPath(x: number, groundY: number, size: number): string {
  const P = (px: number, py: number) => `${f(x + px * size)},${f(groundY - py * size)}`;
  return [
    `M${P(-0.5, 0.55)}`,
    `Q${P(-0.45, 0.75)} ${P(-0.15, 0.72)}`,
    `L${P(0.3, 0.72)}`,
    `L${P(0.42, 0.95)}`,
    `L${P(0.5, 1.0)}`,
    `L${P(0.62, 0.92)}`,
    `L${P(0.55, 0.85)}`,
    `L${P(0.45, 0.6)}`,
    `L${P(0.42, 0.0)}`,
    `L${P(0.34, 0.0)}`,
    `L${P(0.3, 0.42)}`,
    `L${P(-0.25, 0.42)}`,
    `L${P(-0.32, 0.0)}`,
    `L${P(-0.4, 0.0)}`,
    `L${P(-0.42, 0.5)}`,
    `L${P(-0.6, 0.4)}`,
    "Z",
  ].join(" ");
}

function birdPath(x: number, y: number, span: number): string {
  const P = (px: number, py: number) => `${f(x + px * span)},${f(y + py * span)}`;
  return `M${P(-0.5, -0.05)} Q${P(-0.25, -0.22)} ${P(0, 0.02)} Q${P(0.25, -0.22)} ${P(0.5, -0.05)} Q${P(0.25, -0.08)} ${P(0, 0.08)} Q${P(-0.25, -0.08)} ${P(-0.5, -0.05)} Z`;
}

// ---------------------------------------------------------------------------
// Scene SVG
// ---------------------------------------------------------------------------

export interface StillOptions {
  width: number;
  height: number;
  prompt: string;
  seed: number;
  /** Letterbox bars with the prompt as caption and a slate line on top (image outputs). */
  caption?: { slate: string; slateRight?: string } | null;
  /** Film grain strength 0..1 (default 0.5). */
  grain?: number;
  format?: "jpeg" | "png";
  /** Background only, no text or labels: a tint plate to blend into another image. */
  bare?: boolean;
}

/**
 * Share of each dimension, centred, that every mock camera move keeps in view: pans at 1.25x
 * and whip pans at 1.3x sweep across the frame, snap zooms reach 1.6x (see motion.ts). Card
 * text stays inside it, so animating a card never cuts the prompt off.
 */
export const MOTION_SAFE_AREA = 0.54;

function sceneSvg(opts: StillOptions, scene: SceneSpec): string {
  const W = opts.width;
  const H = opts.height;
  const rng = new Rng(opts.seed);
  const pal = scene.palette;
  const horizonY = H * scene.horizon;
  const sunX = W * scene.sunX;
  const sunY = H * scene.sunY;
  const unit = Math.min(W, H);
  const layers: string[] = [];
  const defs: string[] = [
    `<linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pal.sky[0]}"/><stop offset="${f(scene.horizon * 0.55)}" stop-color="${pal.sky[1]}"/><stop offset="${f(scene.horizon)}" stop-color="${pal.sky[2]}"/><stop offset="1" stop-color="${pal.sky[2]}"/></linearGradient>`,
    `<radialGradient id="glow" cx="${f(sunX)}" cy="${f(sunY)}" r="${f(unit * 0.75)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${pal.glow}" stop-opacity="0.75"/><stop offset="0.25" stop-color="${pal.glow}" stop-opacity="0.32"/><stop offset="1" stop-color="${pal.glow}" stop-opacity="0"/></radialGradient>`,
    `<radialGradient id="disk" cx="${f(sunX)}" cy="${f(sunY)}" r="${f(unit * 0.06)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${pal.sun}"/><stop offset="0.82" stop-color="${pal.sun}"/><stop offset="1" stop-color="${pal.glow}" stop-opacity="0"/></radialGradient>`,
    `<linearGradient id="ground" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pal.ground[0]}"/><stop offset="1" stop-color="${pal.ground[1]}"/></linearGradient>`,
    `<linearGradient id="haze" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pal.haze}" stop-opacity="0"/><stop offset="0.5" stop-color="${pal.haze}" stop-opacity="${scene.weather === "fog" ? 0.7 : 0.38}"/><stop offset="1" stop-color="${pal.haze}" stop-opacity="0"/></linearGradient>`,
    `<radialGradient id="vignette" cx="0.5" cy="0.5" r="0.75"><stop offset="0.5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.72"/></radialGradient>`,
    `<linearGradient id="ray" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pal.glow}" stop-opacity="0.22"/><stop offset="1" stop-color="${pal.glow}" stop-opacity="0"/></linearGradient>`,
  ];

  layers.push(`<rect width="${W}" height="${H}" fill="url(#sky)"/>`);

  // Stars for dark skies.
  if (scene.time === "night" || scene.time === "neon" || scene.kind === "space") {
    const n = scene.kind === "space" ? 420 : 160;
    const stars: string[] = [];
    for (let i = 0; i < n; i++) {
      const x = rng.range(0, W);
      const y = rng.range(0, horizonY * 0.95);
      const r = rng.range(0.25, 1.15) * (unit / 900);
      stars.push(`<circle cx="${f(x)}" cy="${f(y)}" r="${f(Math.max(0.4, r))}" fill="#fff" fill-opacity="${f(rng.range(0.25, 0.95))}"/>`);
    }
    layers.push(`<g>${stars.join("")}</g>`);
  }

  if (scene.kind === "space") {
    // Nebula clouds + planet with ring.
    for (let i = 0; i < 3; i++) {
      const id = `neb${i}`;
      const c = i === 1 ? pal.accent : pal.glow;
      const cx = rng.range(0.1, 0.9) * W;
      const cy = rng.range(0.1, 0.6) * H;
      defs.push(`<radialGradient id="${id}" cx="${f(cx)}" cy="${f(cy)}" r="${f(unit * rng.range(0.35, 0.7))}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${c}" stop-opacity="0.35"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`);
      layers.push(`<rect width="${W}" height="${H}" fill="url(#${id})"/>`);
    }
    const pr = unit * rng.range(0.16, 0.26);
    const px = W * rng.range(0.25, 0.75);
    const py = H * rng.range(0.3, 0.55);
    defs.push(`<radialGradient id="planet" cx="${f(px - pr * 0.35)}" cy="${f(py - pr * 0.35)}" r="${f(pr * 1.4)}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${pal.accent}"/><stop offset="0.55" stop-color="${pal.far}"/><stop offset="1" stop-color="#000"/></radialGradient>`);
    layers.push(`<ellipse cx="${f(px)}" cy="${f(py)}" rx="${f(pr * 1.9)}" ry="${f(pr * 0.38)}" fill="none" stroke="${pal.glow}" stroke-opacity="0.35" stroke-width="${f(pr * 0.06)}" transform="rotate(-14 ${f(px)} ${f(py)})"/>`);
    layers.push(`<circle cx="${f(px)}" cy="${f(py)}" r="${f(pr)}" fill="url(#planet)"/>`);
    layers.push(`<path d="${ridgePath(ridge(rng, W, horizonY, H * 0.06, 0.55), W, H)}" fill="${pal.near}"/>`);
  } else {
    // Sun / moon glow and disk.
    if (scene.sunVisible) {
      layers.push(`<rect width="${W}" height="${H}" fill="url(#glow)"/>`);
      layers.push(`<circle cx="${f(sunX)}" cy="${f(sunY)}" r="${f(unit * 0.06)}" fill="url(#disk)"/>`);
      if (scene.time === "sunset" || scene.time === "golden" || scene.time === "dawn") {
        const rays: string[] = [];
        for (let i = 0; i < 7; i++) {
          const a = rng.range(-1.2, 1.2) + Math.PI / 2;
          const spread = rng.range(0.03, 0.08);
          const len = H * 1.4;
          const x1 = sunX + Math.cos(a - spread) * len;
          const y1 = sunY + Math.sin(a - spread) * len;
          const x2 = sunX + Math.cos(a + spread) * len;
          const y2 = sunY + Math.sin(a + spread) * len;
          rays.push(`<path d="M${f(sunX)},${f(sunY)} L${f(x1)},${f(y1)} L${f(x2)},${f(y2)} Z" fill="url(#ray)"/>`);
        }
        layers.push(`<g opacity="0.8">${rays.join("")}</g>`);
      }
    } else {
      layers.push(`<rect width="${W}" height="${H}" fill="url(#glow)" opacity="0.4"/>`);
    }

    if (scene.kind === "interior") {
      // Back wall, a bright window and its light pool on the floor.
      const wx = W * rng.range(0.18, 0.52);
      const ww = W * rng.range(0.22, 0.32);
      const wy = H * 0.14;
      const wh = H * 0.48;
      defs.push(`<linearGradient id="wall" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${pal.near}"/><stop offset="0.5" stop-color="${pal.mid}"/><stop offset="1" stop-color="${pal.near}"/></linearGradient>`);
      defs.push(`<linearGradient id="beam" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pal.glow}" stop-opacity="0.32"/><stop offset="1" stop-color="${pal.glow}" stop-opacity="0.02"/></linearGradient>`);
      layers.push(`<rect width="${W}" height="${horizonY}" fill="url(#wall)"/>`);
      layers.push(`<rect x="${f(wx)}" y="${f(wy)}" width="${f(ww)}" height="${f(wh)}" fill="url(#sky)"/>`);
      layers.push(`<rect x="${f(wx)}" y="${f(wy)}" width="${f(ww)}" height="${f(wh)}" fill="url(#glow)"/>`);
      layers.push(`<path d="M${f(wx + ww / 2)},${f(wy)} V${f(wy + wh)} M${f(wx)},${f(wy + wh * 0.45)} H${f(wx + ww)}" stroke="${pal.near}" stroke-width="${f(unit * 0.012)}"/>`);
      layers.push(`<rect x="${f(wx)}" y="${f(wy)}" width="${f(ww)}" height="${f(wh)}" fill="none" stroke="${pal.near}" stroke-width="${f(unit * 0.02)}"/>`);
      layers.push(`<rect y="${f(horizonY)}" width="${W}" height="${f(H - horizonY)}" fill="url(#ground)"/>`);
      layers.push(`<path d="M${f(wx)},${f(wy + wh)} L${f(wx + ww)},${f(wy + wh)} L${f(wx + ww * 1.9)},${f(H)} L${f(wx - ww * 0.4)},${f(H)} Z" fill="url(#beam)"/>`);
      // Furniture silhouettes.
      layers.push(`<rect x="${f(W * 0.66)}" y="${f(horizonY - H * 0.16)}" width="${f(W * 0.2)}" height="${f(H * 0.2)}" rx="${f(unit * 0.01)}" fill="${pal.near}"/>`);
      layers.push(`<rect x="${f(W * 0.06)}" y="${f(horizonY - H * 0.34)}" width="${f(W * 0.09)}" height="${f(H * 0.36)}" fill="${pal.near}"/>`);
    } else {
      // Far + mid silhouettes with haze between them.
      const farAmp = scene.kind === "mountains" || scene.kind === "snow" ? H * 0.28 : H * 0.1;
      const farColor = scene.kind === "snow" ? mixHex(pal.far, "#ffffff", 0.45) : pal.far;
      layers.push(`<path d="${ridgePath(ridge(rng, W, horizonY - H * 0.02, farAmp, 0.55), W, H)}" fill="${farColor}" fill-opacity="0.9"/>`);
      layers.push(`<rect y="${f(horizonY - H * 0.22)}" width="${W}" height="${f(H * 0.32)}" fill="url(#haze)"/>`);

      if (scene.kind === "city") {
        const buildings: string[] = [];
        const windows: string[] = [];
        let x = -W * 0.02;
        while (x < W * 1.02) {
          const bw = W * rng.range(0.035, 0.09);
          const centerBias = 1 - Math.abs(x / W - 0.5);
          const bh = H * rng.range(0.08, 0.26) * (0.75 + centerBias * 0.7);
          const top = horizonY + H * 0.02 - bh;
          buildings.push(`<rect x="${f(x)}" y="${f(top)}" width="${f(bw + 1)}" height="${f(H - top)}" fill="${pal.mid}"/>`);
          if (rng.chance(0.25)) buildings.push(`<rect x="${f(x + bw * 0.45)}" y="${f(top - bh * 0.12)}" width="${f(Math.max(1, bw * 0.06))}" height="${f(bh * 0.12)}" fill="${pal.mid}"/>`);
          const cols = Math.max(2, Math.floor(bw / (unit * 0.012)));
          const rows = Math.max(3, Math.floor(bh / (unit * 0.018)));
          const lit = Math.min(26, Math.floor(cols * rows * rng.range(0.08, 0.3)));
          for (let i = 0; i < lit; i++) {
            const cx = x + (bw / cols) * (rng.int(0, cols - 1) + 0.3);
            const cy = top + (bh / rows) * (rng.int(1, rows - 1) + 0.25);
            windows.push(`<rect x="${f(cx)}" y="${f(cy)}" width="${f(bw / cols * 0.45)}" height="${f(bh / rows * 0.42)}" fill="${rng.chance(0.75) ? pal.accent : pal.glow}" fill-opacity="${f(rng.range(0.45, 0.95))}"/>`);
          }
          x += bw + W * rng.range(0, 0.01);
        }
        layers.push(`<g>${buildings.join("")}</g><g>${windows.join("")}</g>`);
        layers.push(`<rect y="${f(horizonY + H * 0.02)}" width="${W}" height="${f(H)}" fill="url(#ground)"/>`);
        // Wet-street reflections of the lit windows.
        layers.push(`<rect y="${f(horizonY + H * 0.02)}" width="${W}" height="${f(H * 0.12)}" fill="${pal.accent}" fill-opacity="0.08"/>`);
      } else if (scene.kind === "ocean") {
        layers.push(`<rect y="${f(horizonY)}" width="${W}" height="${f(H - horizonY)}" fill="url(#ground)"/>`);
        defs.push(`<linearGradient id="water" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${pal.sky[2]}" stop-opacity="0.55"/><stop offset="1" stop-color="${pal.sky[0]}" stop-opacity="0.2"/></linearGradient>`);
        layers.push(`<rect y="${f(horizonY)}" width="${W}" height="${f(H - horizonY)}" fill="url(#water)"/>`);
        const streaks: string[] = [];
        for (let i = 0; i < 46; i++) {
          const t = i / 46;
          const y = horizonY + (H - horizonY) * Math.pow(t, 1.6);
          const w = unit * (0.02 + t * 0.22) * rng.range(0.4, 1.2);
          streaks.push(`<rect x="${f(sunX - w / 2 + rng.range(-1, 1) * unit * 0.02 * t)}" y="${f(y)}" width="${f(w)}" height="${f(Math.max(1, unit * 0.004 * (1 + t * 2)))}" fill="${pal.sun}" fill-opacity="${f(scene.sunVisible ? (1 - t) * 0.7 : 0.15)}"/>`);
        }
        layers.push(`<g>${streaks.join("")}</g>`);
      } else if (scene.kind === "desert") {
        for (let i = 0; i < 3; i++) {
          const y = horizonY + H * (0.04 + i * 0.1);
          const c = i === 0 ? mixHex(pal.far, pal.glow, 0.3) : i === 1 ? pal.mid : pal.near;
          const a = rng.range(0.1, 0.4) * W;
          layers.push(`<path d="M${f(-W * 0.1)},${f(H)} L${f(-W * 0.1)},${f(y + H * 0.05)} Q${f(a)},${f(y - H * rng.range(0.04, 0.12))} ${f(W * 0.5)},${f(y + H * 0.02)} T${f(W * 1.1)},${f(y - H * 0.02)} L${f(W * 1.1)},${f(H)} Z" fill="${c}"/>`);
        }
      } else {
        // mountains / snow / forest / plains: mid ridge and ground.
        const midColor = scene.kind === "snow" ? mixHex(pal.mid, "#e9f1ff", 0.35) : pal.mid;
        layers.push(`<path d="${ridgePath(ridge(rng, W, horizonY + H * 0.05, scene.kind === "plains" ? H * 0.04 : H * 0.12, 0.5), W, H)}" fill="${midColor}"/>`);
        layers.push(`<rect y="${f(horizonY + H * 0.1)}" width="${W}" height="${f(H)}" fill="url(#ground)"/>`);
        if (scene.kind === "forest" || scene.kind === "plains" || scene.kind === "snow") {
          const trees: string[] = [];
          const count = scene.kind === "forest" ? 34 : 7;
          for (let i = 0; i < count; i++) {
            const tx = rng.range(-0.02, 1.02) * W;
            const depth = rng.next();
            const th = H * (0.12 + depth * (scene.kind === "forest" ? 0.42 : 0.2));
            const ty = horizonY + H * 0.08 + depth * H * 0.22;
            const tw = th * 0.34;
            const color = depth > 0.55 ? pal.near : pal.mid;
            trees.push(
              `<path d="M${f(tx)},${f(ty - th)} L${f(tx + tw / 2)},${f(ty - th * 0.35)} L${f(tx + tw * 0.2)},${f(ty - th * 0.38)} L${f(tx + tw * 0.62)},${f(ty)} L${f(tx - tw * 0.62)},${f(ty)} L${f(tx - tw * 0.2)},${f(ty - th * 0.38)} L${f(tx - tw / 2)},${f(ty - th * 0.35)} Z" fill="${color}"/>`,
            );
          }
          layers.push(`<g>${trees.join("")}</g>`);
        }
      }
    }
  }

  // Foreground rocks / ground lip for depth.
  if (scene.kind !== "interior" && scene.kind !== "ocean") {
    layers.push(`<path d="${ridgePath(ridge(rng, W, H * 0.97, H * 0.06, 0.6, 6), W, H)}" fill="${pal.near}"/>`);
  }

  // Subjects: rim-lit silhouettes.
  const subjects: string[] = [];
  const subjectGround = scene.kind === "interior" ? H * 0.95 : Math.min(H * 0.95, horizonY + H * 0.27);
  const figH = H * (scene.figures > 2 ? 0.3 : 0.38) * (H > W ? 0.75 : 1);
  const thirds = scene.sunX < 0.5 ? 0.64 : 0.36;
  for (let i = 0; i < scene.figures; i++) {
    const spread = scene.figures === 1 ? 0 : (i - (scene.figures - 1) / 2) * Math.max(W * 0.075, figH * 0.36);
    const scale = 1 - Math.abs(i - (scene.figures - 1) / 2) * 0.08;
    subjects.push(
      ...figurePath(W * thirds + spread, subjectGround - (1 - scale) * H * 0.04, figH * scale, rng.chance(0.5), rng.range(-1, 1)),
    );
  }
  if (scene.vehicle) {
    const carX = scene.figures ? W * (thirds < 0.5 ? 0.72 : 0.28) : W * thirds;
    subjects.push(...carPath(carX, subjectGround, W * 0.3 * (H > W ? 1.4 : 1), carX < W / 2));
  }
  if (scene.animal === "quadruped") subjects.push(quadrupedPath(W * (scene.figures ? thirds + (thirds < 0.5 ? 0.16 : -0.16) : thirds), subjectGround, H * 0.2));
  if (scene.animal === "bird") {
    for (let i = 0; i < 4; i++) subjects.push(birdPath(W * rng.range(0.15, 0.85), H * rng.range(0.12, 0.35), unit * rng.range(0.03, 0.08)));
  }
  if (subjects.length) {
    // Each part is its own element: overlapping parts never cancel out (winding), and
    // drawing every rim stroke before any fill hides strokes inside the silhouette.
    const sw = f(unit * 0.006);
    layers.push(
      `<g fill="none" stroke="${pal.rim}" stroke-opacity="0.55" stroke-width="${sw}" stroke-linejoin="round">${subjects.map((d) => `<path d="${d}"/>`).join("")}</g>`,
    );
    layers.push(`<g fill="${pal.near}">${subjects.map((d) => `<path d="${d}"/>`).join("")}</g>`);
  }

  // Weather particles.
  if (scene.weather === "rain") {
    const drops: string[] = [];
    for (let i = 0; i < 260; i++) {
      const x = rng.range(-0.05, 1.05) * W;
      const y = rng.range(0, 1) * H;
      const len = unit * rng.range(0.02, 0.06);
      drops.push(`M${f(x)},${f(y)} l${f(-len * 0.25)},${f(len)}`);
    }
    layers.push(`<path d="${drops.join(" ")}" stroke="${pal.haze}" stroke-opacity="0.35" stroke-width="${f(Math.max(1, unit * 0.0018))}"/>`);
  } else if (scene.weather === "snow" || scene.kind === "snow") {
    const flakes: string[] = [];
    for (let i = 0; i < 220; i++) {
      flakes.push(`<circle cx="${f(rng.range(0, W))}" cy="${f(rng.range(0, H))}" r="${f(unit * rng.range(0.0015, 0.005))}" fill="#fff" fill-opacity="${f(rng.range(0.4, 0.9))}"/>`);
    }
    layers.push(`<g>${flakes.join("")}</g>`);
  } else if (scene.weather === "fog") {
    layers.push(`<rect y="${f(H * 0.35)}" width="${W}" height="${f(H * 0.65)}" fill="url(#haze)" opacity="0.9"/>`);
  }

  layers.push(`<rect width="${W}" height="${H}" fill="url(#vignette)"/>`);

  if (opts.caption) {
    const bar = Math.max(18, Math.round(H * 0.075));
    const fontSize = Math.max(9, Math.round(bar * 0.34));
    const lines = wrapText(opts.prompt || "Untitled", Math.floor((W * 0.88) / (fontSize * 0.52)), 2);
    const lineH = fontSize * 1.2;
    const textTop = H - bar / 2 - ((lines.length - 1) * lineH) / 2 + fontSize * 0.35;
    const slateSize = Math.max(8, Math.round(bar * 0.26));
    // Drop the right-hand slate when both would collide (narrow / portrait frames).
    const slateChars = opts.caption.slate.length + (opts.caption.slateRight?.length ?? 0) + 4;
    const showRight = !!opts.caption.slateRight && slateChars * slateSize * 0.72 < W - bar;
    layers.push(`<rect width="${W}" height="${bar}" fill="#000"/><rect y="${H - bar}" width="${W}" height="${bar}" fill="#000"/>`);
    layers.push(
      `<g font-family="Inter, 'DejaVu Sans', Arial, sans-serif" fill="#fff">` +
        lines
          .map((line, i) => `<text x="${f(W / 2)}" y="${f(textTop + i * lineH)}" font-size="${fontSize}" text-anchor="middle" fill-opacity="0.92">${escapeXml(line)}</text>`)
          .join("") +
        `<text x="${f(bar * 0.4)}" y="${f(bar / 2 + slateSize * 0.36)}" font-size="${slateSize}" letter-spacing="${f(slateSize * 0.12)}" fill-opacity="0.6">${escapeXml(opts.caption.slate.toUpperCase())}</text>` +
        (showRight && opts.caption.slateRight
          ? `<text x="${f(W - bar * 0.4)}" y="${f(bar / 2 + slateSize * 0.36)}" font-size="${slateSize}" letter-spacing="${f(slateSize * 0.12)}" text-anchor="end" fill-opacity="0.6">${escapeXml(opts.caption.slateRight.toUpperCase())}</text>`
          : "") +
        `</g>`,
    );
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><defs>${defs.join("")}</defs>${layers.join("")}</svg>`;
}

/** Monochrome gaussian grain composited with soft-light (cheap, looks like film stock). */
async function withGrain(img: Sharp, width: number, height: number, strength: number, seed: number): Promise<Sharp> {
  if (strength <= 0) return img;
  // libvips' gaussian noise is not seedable; jitter the mean by the seed for variety.
  const sigma = 8 + 22 * clamp(strength, 0, 1);
  const noise = await sharp({
    create: { width, height, channels: 3, background: { r: 128, g: 128, b: 128 }, noise: { type: "gaussian", mean: 126 + (seed % 5), sigma } },
  })
    .greyscale()
    .png({ compressionLevel: 0 })
    .toBuffer();
  const base = await img.png({ compressionLevel: 0 }).toBuffer();
  return sharp(base).composite([{ input: noise, blend: "soft-light" }]);
}

function wrapWords(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    if ((line + " " + w).trim().length > maxChars && line) {
      lines.push(line);
      line = w;
      if (lines.length === maxLines) break;
    } else {
      line = (line + " " + w).trim();
    }
  }
  if (lines.length < maxLines && line) lines.push(line);
  const used = lines.join(" ").length;
  if (used < text.trim().length && lines.length) lines[lines.length - 1] = lines[lines.length - 1]!.replace(/[.,;:]?$/, "…");
  return lines;
}

/**
 * Offline preview card for `prompt`: a quiet, honest placeholder (dark tinted field, the
 * prompt set large, small labels) — clearly not a real render. Real models replace it as
 * soon as a provider key is configured.
 */
/** Shot sizes a Director framing line starts with (SIZE_WORDS in director/prompts.ts). */
const FRAMING_LINE = /^(extreme wide shot|wide shot|full shot|medium wide shot|medium shot|medium close-up|close-up|extreme close-up|insert detail shot|over-the-shoulder shot|point-of-view shot|aerial shot)(,|$)/i;
/** Labelled look-book lines and boilerplate that read the same on every shot. */
const SHARED_LINE = /^(style|lighting|film|palette|visual|camera|ambience)\s*:|^(single still frame|no text\b)/i;

export interface CardText {
  /** The shot's framing ("wide shot, low angle, 35mm") when the prompt is a Director shot. */
  heading: string | null;
  text: string;
}

/**
 * What an offline card prints. A Director shot prompt opens with the film's look-book line,
 * the same on every shot, so cards printing it from the top would all read alike: start at
 * the shot's framing line instead and drop labelled style lines and boilerplate. Any other
 * prompt is printed as written.
 */
export function cardText(prompt: string): CardText {
  const sentences = prompt.trim().split(/(?<=\.)\s+/).map((s) => s.trim()).filter(Boolean);
  const at = sentences.findIndex((s) => FRAMING_LINE.test(s.replace(/\.$/, "")));
  if (at < 0) return { heading: null, text: prompt.trim() || "Untitled" };
  const heading = sentences[at]!.replace(/\.$/, "");
  const rest = sentences
    .slice(at + 1)
    .filter((s) => !SHARED_LINE.test(s))
    .join(" ")
    .trim();
  return { heading, text: rest ? rest.charAt(0).toUpperCase() + rest.slice(1) : heading };
}

export async function renderStill(opts: StillOptions): Promise<Buffer> {
  const W = opts.width;
  const H = opts.height;
  const { primary, secondary } = promptColors(opts.prompt || "untitled", opts.seed);
  const a = mixHex("#0b0a09", primary, 0.22);
  const b = mixHex("#050505", secondary, 0.14);
  const unit = Math.min(W, H);
  const pad = Math.round(unit * 0.075);
  const background = `<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>`;
  let body = "";
  if (!opts.bare) {
    // Text is sized to fit the motion-safe area (bold DejaVu runs ~0.62em a character; 0.64
    // leaves room for wide words).
    const card = cardText(opts.prompt || "Untitled");
    const safeW = W * MOTION_SAFE_AREA;
    const safeH = H * MOTION_SAFE_AREA;
    const safeBottom = (H + safeH) / 2;
    const line = (l: string, y: number, size: number) =>
      `<text x="${Math.round(W / 2)}" y="${Math.round(y)}" font-size="${size}" font-weight="700" letter-spacing="-0.5" text-anchor="middle" fill="#F3EEE6">${escapeXml(l)}</text>`;
    let text: string;
    if (card.heading) {
      // A Director shot: framing above, action below, and the middle left clear for the title
      // the editor draws over a film's opening shot (0.085 of the short side a line, centred;
      // the band fits two lines).
      const band = unit * 0.11;
      const fontSize = Math.max(12, Math.round(Math.min(unit * 0.045, safeW / (30 * 0.62))));
      const maxChars = Math.max(10, Math.floor(safeW / (fontSize * 0.64)));
      const lineH = Math.round(fontSize * 1.12);
      const first = H / 2 + band + fontSize * 0.8;
      const lines = wrapWords(card.text, maxChars, clamp(Math.floor((safeBottom - H / 2 - band) / lineH), 1, 6));
      const headSize = Math.max(10, Math.round(fontSize * 0.62));
      const headChars = Math.max(8, Math.floor(safeW / (headSize * 0.74)));
      const head = card.heading.toUpperCase();
      const heading = head.length > headChars ? `${head.slice(0, headChars - 1).trimEnd()}…` : head;
      text =
        `<text x="${Math.round(W / 2)}" y="${Math.round(H / 2 - band - headSize * 0.4)}" font-size="${headSize}" font-weight="700" letter-spacing="${(headSize * 0.08).toFixed(1)}" text-anchor="middle" fill="#FFB054" fill-opacity="0.9">${escapeXml(heading)}</text>` +
        lines.map((l, i) => line(l, first + i * lineH, fontSize)).join("");
    } else {
      // Anything else: the prompt, centred.
      const fontSize = Math.max(12, Math.round(Math.min(unit * 0.055, safeW / (28 * 0.62))));
      const maxChars = Math.max(10, Math.floor(safeW / (fontSize * 0.64)));
      const lineH = Math.round(fontSize * 1.15);
      const lines = wrapWords(card.text, maxChars, clamp(Math.floor((safeH * 0.92) / lineH), 2, 7));
      const top = H / 2 - (lines.length * lineH) / 2 + fontSize * 0.8;
      text = lines.map((l, i) => line(l, top + i * lineH, fontSize)).join("");
    }
    const small = Math.max(10, Math.round(unit * 0.026));
    const slate = opts.caption ? escapeXml([opts.caption.slate, opts.caption.slateRight].filter(Boolean).join("   ")) : "";
    body = `
  <rect x="${pad}" y="${pad}" width="${Math.round(unit * 0.012)}" height="${Math.round(unit * 0.012)}" fill="#FFB054"/>
  <text x="${pad + Math.round(unit * 0.03)}" y="${pad + Math.round(small * 0.95)}" font-size="${small}" font-weight="600" fill="#A9A298" font-family="DejaVu Sans, Arial, sans-serif">Offline preview</text>
  <g font-family="DejaVu Sans, Arial, sans-serif">${text}</g>
  <text x="${pad}" y="${H - pad}" font-size="${small}" fill="#968F85" font-family="DejaVu Sans, Arial, sans-serif">${slate || "Add a provider key for real renders"}</text>
  <text x="${W - pad}" y="${H - pad}" font-size="${small}" fill="#968F85" text-anchor="end" font-family="DejaVu Sans, Arial, sans-serif">${W}×${H}</text>`;
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  ${background}${body}
</svg>`;
  const img = sharp(Buffer.from(svg), { density: 72 }).resize(W, H, { fit: "fill" });
  return opts.format === "png" ? img.png({ compressionLevel: 6 }).toBuffer() : img.jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}

/** Legacy procedural scene renderer (kept for reference; not used). */
export async function renderSceneStill(opts: StillOptions): Promise<Buffer> {
  const scene = describeScene(opts.prompt, opts.seed);
  const svg = sceneSvg(opts, scene);
  let img = sharp(Buffer.from(svg), { density: 72 }).resize(opts.width, opts.height, { fit: "fill" });
  img = await withGrain(img, opts.width, opts.height, opts.grain ?? 0.5, opts.seed);
  return opts.format === "png" ? img.png({ compressionLevel: 6 }).toBuffer() : img.jpeg({ quality: 92, mozjpeg: true }).toBuffer();
}

/** Same scene without caption bars, sized for animation plates (video start frames). */
export async function renderPlate(opts: Omit<StillOptions, "caption">): Promise<Buffer> {
  return renderStill({ ...opts, caption: null });
}
