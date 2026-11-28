import "server-only";
/**
 * Camera-preset -> FFmpeg motion for mock video. Presets are matched by keywords in
 * their id / name / category (the catalog in src/lib/presets is open-ended), falling back
 * to camera language in the prompt, then to a gentle drift.
 *
 * Motion is rendered with `zoompan` on an oversampled still (sub-pixel steps stay small)
 * followed by an optional `rotate` + `crop` for orbit / roll / handheld moves.
 */
import { getPreset } from "@/lib/presets";
import { Rng, mentions } from "./util";

export type MotionKind =
  | "static"
  | "drift"
  | "push_in"
  | "pull_out"
  | "snap_zoom"
  | "zoom_bounce"
  | "pan_left"
  | "pan_right"
  | "whip_pan"
  | "tilt_up"
  | "tilt_down"
  | "crane_up"
  | "crane_down"
  | "orbit_left"
  | "orbit_right"
  | "roll"
  | "handheld";

const RULES: Array<[MotionKind, string[]]> = [
  ["static", ["static", "locked", "tripod", "still camera", "no camera movement"]],
  ["whip_pan", ["whip"]],
  ["snap_zoom", ["crash", "snap", "crush", "rush in", "super dolly in", "punch"]],
  ["zoom_bounce", ["yoyo", "yo-yo", "bounce", "pulse"]],
  ["roll", ["roll", "barrel", "dutch", "canted", "spin", "rotation", "rotate"]],
  ["handheld", ["handheld", "hand-held", "shake", "shaky", "wiggle", "wobble", "turbulence", "buckle", "fpv", "snorricam", "body-mount", "body mount", "run", "chase", "documentary"]],
  ["orbit_left", ["orbit left", "arc left", "orbit_left", "arc_left", "counterclockwise", "counter-clockwise"]],
  ["orbit_right", ["orbit", "arc", "360", "lazy susan", "turntable", "bullet", "matrix", "robo"]],
  ["crane_up", ["crane up", "crane_up", "jib up", "jib_up", "pedestal up", "pedestal_up", "levitat", "float up", "rise", "rising", "aerial reveal", "pullback", "pull back", "drone up", "overhead", "birds eye", "bird s eye"]],
  ["crane_down", ["crane down", "crane_down", "jib down", "jib_down", "pedestal down", "pedestal_down", "descend", "lower"]],
  ["tilt_up", ["tilt up", "tilt_up", "tilt-up", "look up"]],
  ["tilt_down", ["tilt down", "tilt_down", "tilt-down", "look down"]],
  ["pan_left", ["pan left", "pan_left", "truck left", "truck_left", "slide left", "slider left", "dolly left", "dolly_left", "track left", "tracking left"]],
  ["pan_right", ["pan right", "pan_right", "truck right", "truck_right", "slide right", "slider right", "dolly right", "dolly_right", "track right", "tracking", "side track", "follow", "pan"]],
  ["pull_out", ["pull out", "pull_out", "dolly out", "dolly_out", "zoom out", "zoom_out", "push out", "rush out", "reveal", "earth zoom", "retreat", "widen"]],
  ["push_in", ["push in", "push_in", "dolly in", "dolly_in", "zoom in", "zoom_in", "dolly zoom", "vertigo", "eye", "mouth", "through", "close in", "approach", "crane push", "dolly", "zoom", "push"]],
];

const normalize = (s: string) => ` ${s.toLowerCase().replace(/[_\-'’]+/g, " ").replace(/\s+/g, " ")} `;

/** Rules compiled to word-start regexes ("rise" must not match "sunrise"). */
const COMPILED: Array<[MotionKind, RegExp[]]> = RULES.map(([kind, words]) => [
  kind,
  words.map((w) => new RegExp(`[^a-z0-9]${normalize(w).trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`)),
]);

function classify(text: string): MotionKind | null {
  const t = normalize(text);
  for (const [kind, patterns] of COMPILED) {
    if (patterns.some((re) => re.test(t))) return kind;
  }
  return null;
}

/** Pick the camera move for a preset id (or the prompt's camera language). */
export function motionFor(cameraMotionId: string | undefined, prompt: string): MotionKind {
  if (cameraMotionId) {
    const preset = getPreset(cameraMotionId);
    const fromPreset =
      classify(cameraMotionId) ??
      (preset ? classify(`${preset.name} ${preset.category} ${(preset.tags ?? []).join(" ")} ${preset.promptFragment}`) : null);
    if (fromPreset) return fromPreset;
  }
  if (mentions(prompt, ["camera", "shot", "dolly", "pan", "tilt", "zoom", "orbit", "crane", "handheld", "tracking", "static"])) {
    return classify(prompt) ?? "drift";
  }
  return "drift";
}

export interface MotionPlan {
  /** zoompan filter (input: one oversampled still) producing `frames` frames at size zw x zh. */
  zoompan: string;
  /** Optional rotate + crop applied after zoompan (outputs exactly width x height). */
  post: string | null;
}

/**
 * Build the zoompan expressions for `kind`. `frames` = total output frames; output is
 * `width x height` at `fps`. Rotating moves render zoompan larger and crop back so the
 * rotated corners never show.
 */
export function motionPlan(kind: MotionKind, opts: { frames: number; width: number; height: number; fps: number; seed: number; intensity?: number }): MotionPlan {
  const { frames, width, height, fps } = opts;
  const k = opts.intensity ?? 1;
  const last = Math.max(1, frames - 1);
  const P = `(on/${last})`;
  const E = `(${P}*${P}*(3-2*${P}))`;
  const cx = "iw/2-(iw/zoom/2)";
  const cy = "ih/2-(ih/zoom/2)";
  const spanX = "(iw-iw/zoom)";
  const spanY = "(ih-ih/zoom)";
  const rng = new Rng(opts.seed);
  const n = (v: number) => v.toFixed(4);

  let z = "1";
  let x = cx;
  let y = cy;
  let angle: string | null = null;
  let maxAngle = 0;

  switch (kind) {
    case "static":
      // A locked-off shot still "breathes" a little (real footage is never frame-identical).
      z = `1+${n(0.015 * k)}*${E}`;
      break;
    case "drift": {
      z = `1+${n(0.07 * k)}*${E}`;
      const dir = rng.chance(0.5) ? 1 : -1;
      x = `${cx}+${dir}*${spanX}*0.35*(${E}-0.5)`;
      break;
    }
    case "push_in":
      z = `1+${n(0.3 * k)}*${E}`;
      break;
    case "pull_out":
      z = `${n(1 + 0.3 * k)}-${n(0.3 * k)}*${E}`;
      break;
    case "snap_zoom":
      z = `1+${n(0.6 * k)}*(1-pow(1-min(1,${P}*4),3))`;
      break;
    case "zoom_bounce":
      z = `1+${n(0.2 * k)}*abs(sin(PI*${P}*3))`;
      break;
    case "pan_left":
      z = n(1 + 0.25 * k);
      x = `${spanX}*(1-${E})`;
      break;
    case "pan_right":
      z = n(1 + 0.25 * k);
      x = `${spanX}*${E}`;
      break;
    case "whip_pan":
      z = n(1 + 0.3 * k);
      x = `${spanX}/(1+exp(-28*(${P}-0.5)))`;
      break;
    case "tilt_up":
      z = n(1 + 0.25 * k);
      y = `${spanY}*(1-${E})`;
      break;
    case "tilt_down":
      z = n(1 + 0.25 * k);
      y = `${spanY}*${E}`;
      break;
    case "crane_up":
      z = `${n(1 + 0.22 * k)}-${n(0.1 * k)}*${E}`;
      y = `${spanY}*(1-${E})`;
      break;
    case "crane_down":
      z = `${n(1 + 0.12 * k)}+${n(0.1 * k)}*${E}`;
      y = `${spanY}*${E}`;
      break;
    case "orbit_left":
    case "orbit_right": {
      const dir = kind === "orbit_right" ? 1 : -1;
      z = n(1 + 0.28 * k);
      x = dir > 0 ? `${spanX}*${E}` : `${spanX}*(1-${E})`;
      maxAngle = 0.06 * k;
      angle = `${dir}*${n(maxAngle)}*(1-2*T)`;
      break;
    }
    case "roll":
      z = `1.05+0.05*${E}`;
      maxAngle = 0.28 * k;
      angle = `${n(maxAngle)}*sin(PI*T)`;
      break;
    case "handheld": {
      const a = rng.range(0, 6.28).toFixed(3);
      const b = rng.range(0, 6.28).toFixed(3);
      z = n(1 + 0.1 * k);
      x = `${cx}+iw*${n(0.011 * k)}*(sin(on*0.29+${a})+0.55*sin(on*0.71+${b}))`;
      y = `${cy}+ih*${n(0.011 * k)}*(sin(on*0.23+${b})+0.5*sin(on*0.67+${a}))`;
      maxAngle = 0.012 * k;
      angle = `${n(maxAngle)}*sin(t*2.3+${a})`;
      break;
    }
  }

  // Margin so the rotated frame still covers width x height.
  let zw = width;
  let zh = height;
  let post: string | null = null;
  if (angle) {
    const cos = Math.cos(maxAngle);
    const sin = Math.sin(maxAngle);
    const cover = Math.max(cos + (height / width) * sin, (width / height) * sin + cos);
    zw = Math.ceil((width * cover) / 2) * 2 + 2;
    zh = Math.ceil((height * cover) / 2) * 2 + 2;
    // T = normalized time 0..1 for the rotate expression.
    const durationSec = frames / fps;
    const rot = angle.replace(/\bT\b/g, `(t/${durationSec.toFixed(4)})`);
    post = `rotate=a='${rot}':c=black,crop=${width}:${height}`;
  }

  const zoompan = `zoompan=z='${z}':x='${x}':y='${y}':d=${frames}:s=${zw}x${zh}:fps=${fps}`;
  return { zoompan, post };
}
