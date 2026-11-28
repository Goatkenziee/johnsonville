/**
 * WP2: model catalog integrity, presets / apps, and table-driven request mappers: every
 * fal / Higgsfield / Replicate route's mapper builds a body for a representative request,
 * and for fal endpoints present in @fal-ai/client's type map the body carries every
 * required input field with values inside each literal enum the type declares.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { ModelDef, ModelRoute } from "@/lib/models/types";
import { TASK_KINDS, type GenerationParams, type InputRole, type TaskKind } from "@/lib/types/generation";
import type { ProviderRequest, ResolvedInput } from "@/server/providers/types";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "wp2-catalog-"));
process.env.WORKER_MODE = "off";

type Models = typeof import("@/lib/models");
type Presets = typeof import("@/lib/presets");
type Request = typeof import("@/server/providers/fal/request");
let models: Models;
let presets: Presets;
let request: Request;
let FAL_MAPPERS: Record<string, unknown>;
let HIGGSFIELD_MAPPERS: Record<string, unknown>;
let REPLICATE_MAPPERS: Record<string, unknown>;
let ELEVENLABS_TASKS: string[];

beforeAll(async () => {
  models = await import("@/lib/models");
  presets = await import("@/lib/presets");
  request = await import("@/server/providers/fal/request");
  FAL_MAPPERS = (await import("@/server/providers/fal/mappers")).FAL_MAPPERS;
  HIGGSFIELD_MAPPERS = (await import("@/server/providers/higgsfield/mappers")).HIGGSFIELD_MAPPERS;
  REPLICATE_MAPPERS = (await import("@/server/providers/replicate/mappers")).REPLICATE_MAPPERS;
  ELEVENLABS_TASKS = (await import("@/server/providers/elevenlabs")).ELEVENLABS_TASKS;
});

// ---------------------------------------------------------------------------------------
// fal client endpoint type map (node_modules/@fal-ai/client/src/types/endpoints.d.ts)
// ---------------------------------------------------------------------------------------
interface FieldSpec {
  required: boolean;
  /** Allowed literal values when the field type is a pure literal union. */
  literals?: Array<string | number>;
}
const typesFile = path.resolve("node_modules/@fal-ai/client/src/types/endpoints.d.ts");
const lines = fs.readFileSync(typesFile, "utf8").split("\n");
const typeStart = new Map<string, number>();
lines.forEach((l, i) => {
  const m = /^export (?:type|interface) (\w+)\b/.exec(l);
  if (m) typeStart.set(m[1]!, i);
});
const endpointLine = new Map<string, number>();
lines.forEach((l, i) => {
  const m = /^ {4}"([^"]+)": \{$/.exec(l);
  if (m) endpointLine.set(m[1]!, i);
});

function parseLiterals(t: string): Array<string | number> | undefined {
  const parts = t.split("|").map((p) => p.trim()).filter(Boolean);
  const out: Array<string | number> = [];
  for (const p of parts) {
    if (/^".*"$/.test(p)) out.push(p.slice(1, -1));
    else if (/^-?\d+(\.\d+)?$/.test(p)) out.push(Number(p));
    else return undefined;
  }
  return out.length ? out : undefined;
}

function fieldsOf(typeName: string, depth = 0): Map<string, FieldSpec> | null {
  const i = typeStart.get(typeName);
  if (i === undefined) return null;
  const alias = /= (\w+);\s*$/.exec(lines[i]!);
  if (alias && depth < 5) return fieldsOf(alias[1]!, depth + 1);
  const out = new Map<string, FieldSpec>();
  let cur: { name: string; required: boolean; type: string } | null = null;
  const flush = () => {
    if (cur) out.set(cur.name, { required: cur.required, literals: parseLiterals(cur.type.replace(/;$/, "")) });
  };
  for (let j = i + 1; j < lines.length; j++) {
    const l = lines[j]!;
    if (/^\}/.test(l)) break;
    const m = /^ {4}(\w+)(\??):\s*(.*)$/.exec(l);
    if (m) {
      flush();
      cur = { name: m[1]!, required: m[2] !== "?", type: m[3]! };
    } else if (cur && /^\s{6,}\|/.test(l)) cur.type += ` ${l.trim()}`;
  }
  flush();
  return out;
}

function inputSpec(endpoint: string): Map<string, FieldSpec> | null {
  const i = endpointLine.get(endpoint);
  if (i === undefined) return null;
  const m = /input: (\w+);/.exec(lines[i + 1] ?? "");
  return m ? fieldsOf(m[1]!) : null;
}

// ---------------------------------------------------------------------------------------
// Representative requests
// ---------------------------------------------------------------------------------------
function input(role: InputRole, kind: ResolvedInput["kind"], n: number): ResolvedInput {
  const ext = kind === "image" ? "png" : kind === "video" ? "mp4" : "mp3";
  return {
    role,
    assetId: `ast_${role}_${n}`,
    kind,
    mime: kind === "image" ? "image/png" : kind === "video" ? "video/mp4" : "audio/mpeg",
    width: kind === "image" ? 1024 : kind === "video" ? 1280 : null,
    height: kind === "image" ? 768 : kind === "video" ? 720 : null,
    durationMs: kind === "image" ? null : 6000,
    localPath: `/tmp/${role}_${n}.${ext}`,
    appUrl: `https://app.example.com/files/${role}_${n}.${ext}`,
  };
}

const INPUTS: Record<TaskKind, Array<[InputRole, ResolvedInput["kind"]]>> = {
  "text-to-image": [],
  "image-to-image": [["source_image", "image"], ["reference", "image"]],
  "image-edit": [["source_image", "image"], ["reference", "image"]],
  inpaint: [["source_image", "image"], ["mask", "image"]],
  outpaint: [["source_image", "image"]],
  "upscale-image": [["source_image", "image"]],
  "remove-background": [["source_image", "image"]],
  relight: [["source_image", "image"]],
  "face-swap-image": [["source_image", "image"], ["face", "image"]],
  "virtual-try-on": [["source_image", "image"], ["garment", "image"]],
  "text-to-video": [],
  "image-to-video": [["start_frame", "image"]],
  "frames-to-video": [["start_frame", "image"], ["end_frame", "image"]],
  "reference-to-video": [["reference", "image"], ["reference", "image"]],
  "video-to-video": [["source_video", "video"], ["reference", "image"]],
  "extend-video": [["source_video", "video"]],
  "upscale-video": [["source_video", "video"]],
  lipsync: [["source_video", "video"], ["source_audio", "audio"]],
  "talking-avatar": [["reference", "image"], ["source_audio", "audio"]],
  "motion-transfer": [["reference", "image"], ["driving_video", "video"]],
  "face-swap-video": [["source_video", "video"], ["face", "image"]],
  "text-to-speech": [],
  "sound-effect": [],
  music: [],
  "video-to-audio": [["source_video", "video"]],
  "speech-to-text": [["source_audio", "audio"]],
};

function makeRequest(model: ModelDef, route: ModelRoute, kind: TaskKind, extra: Partial<GenerationParams> = {}): ProviderRequest {
  const params: GenerationParams = {
    prompt: "a lighthouse keeper walks along the cliff at dusk",
    durationSec: model.defaults?.durationSec ?? 5,
    aspectRatio: model.defaults?.aspectRatio ?? (model.modality === "image" ? "1:1" : "16:9"),
    resolution: model.defaults?.resolution,
    text: "Hello there, welcome aboard.",
    audio: true,
    seed: 42,
    ...extra,
  };
  return {
    kind,
    model,
    route,
    params,
    prompt: params.prompt!,
    aspectRatio: params.aspectRatio,
    resolution: params.resolution,
    durationSec: params.durationSec,
    inputs: INPUTS[kind].map(([role, k], i) => input(role, k, i)),
  };
}

const urlOf = async (i: ResolvedInput) => i.appUrl;

/** Manual expectations for fal endpoints that are newer than the client type map. */
const UNTYPED_REQUIRED: Array<[RegExp, string[]]> = [
  [/^fal-ai\/veo3\.1(\/fast|\/lite)?$/, ["prompt", "duration", "aspect_ratio"]],
  [/^fal-ai\/veo3\.1.*\/image-to-video$/, ["prompt", "image_url"]],
  [/^fal-ai\/veo3\.1.*\/first-last-frame-to-video$/, ["prompt", "first_frame_url", "last_frame_url"]],
  [/^fal-ai\/veo3\.1.*\/reference-to-video$/, ["prompt", "image_urls"]],
  [/^fal-ai\/veo3\.1.*\/extend-video$/, ["prompt", "video_url"]],
  [/^google\/gemini-omni-flash\/v1\.2\/(text|image|reference)-to-video$/, ["prompt", "duration"]],
  [/^google\/gemini-omni-flash\/v1\.2\/(edit|extend|upscale)$/, ["video_url"]],
  [/^kling\/v4\/flash\//, ["prompt", "duration"]],
  [/^bytedance\/seedance-2\.5\/flash\//, ["prompt", "duration"]],
  [/^bytedance\/seedream\/v5\.5\//, ["prompt"]],
  [/^ideogram\/v4\.6/, ["prompt"]],
  [/^kling\/v4\/(text-to-image|image-to-image)$/, ["prompt", "resolution"]],
  [/^google\/gemini/, ["video_url"]],
];

const MAPPERS_BY_PROVIDER = () => ({
  fal: FAL_MAPPERS,
  higgsfield: HIGGSFIELD_MAPPERS,
  replicate: REPLICATE_MAPPERS,
});

// ---------------------------------------------------------------------------------------
describe("catalog", () => {
  it("defines every canonical id from ARCHITECTURE §4", () => {
    const ids = [
      "kling-4", "kling-4-flash", "seedance-2.5", "veo-3.1", "veo-3.1-fast", "gemini-omni-flash", "wan-3.0", "wan-2.7",
      "minimax-h3-max", "minimax-h3-turbo", "ltx-2.3", "pixverse-v6", "luma-ray-3.2", "vidu-q4", "flux-3-video", "grok-imagine-video",
      "framepack", "higgsfield-cinema-studio-4", "nano-banana-pro", "nano-banana-2", "seedream-5.5", "gpt-image-2", "flux-3",
      "ideogram-4.6", "recraft-4.1", "qwen-image-3", "kling-image-4", "higgsfield-soul", "topaz-video-upscale", "seedvr2-video-upscale",
      "topaz-image-upscale", "remove-background", "relight", "face-swap", "virtual-try-on", "inpaint", "sync-lipsync-3", "omnihuman-2",
      "kling-avatar-2", "veed-fabric", "elevenlabs-tts", "elevenlabs-music", "elevenlabs-sfx", "elevenlabs-scribe", "mmaudio-v2",
      "mirelo-sfx-2", "minimax-music-2.6",
    ];
    const missing = ids.filter((id) => !models.getModel(id));
    expect(missing).toEqual([]);
  });

  it("has unique ids and well-formed definitions", () => {
    const all = models.listModels({ includeHidden: true });
    const ids = all.map((m) => m.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const m of all) {
      expect(m.kinds.length, m.id).toBeGreaterThan(0);
      for (const k of m.kinds) expect(TASK_KINDS, `${m.id} kind ${k}`).toContain(k);
      expect(m.quality).toBeGreaterThanOrEqual(1);
      expect(m.quality).toBeLessThanOrEqual(5);
      expect(m.pricing.credits, m.id).toBeGreaterThan(0);
      expect(m.description.length, m.id).toBeGreaterThan(10);
      if (m.defaults?.aspectRatio && m.capabilities.aspectRatios) expect(m.capabilities.aspectRatios, m.id).toContain(m.defaults.aspectRatio);
      if (m.defaults?.resolution && m.capabilities.resolutions) expect(m.capabilities.resolutions, m.id).toContain(m.defaults.resolution);
      // Every kind is served by at least one route.
      for (const k of m.kinds) expect(m.routes.some((r) => !r.kinds || r.kinds.includes(k)), `${m.id} has no route for ${k}`).toBe(true);
    }
  });

  it("Veo is flagged at-risk", () => {
    for (const id of ["veo-3.1", "veo-3.1-fast", "veo-3.1-lite"]) {
      expect(models.getModel(id)!.tags).toContain("at-risk");
      expect(models.getModel(id)!.description.toLowerCase()).toContain("risk");
    }
  });

  it("every WP2 route names a mapper its provider implements", () => {
    const tables = MAPPERS_BY_PROVIDER();
    for (const m of models.listModels({ includeHidden: true })) {
      for (const r of m.routes) {
        if (r.provider === "elevenlabs") expect(ELEVENLABS_TASKS, `${m.id} ${r.endpoint}`).toContain(r.mapper);
        const table = tables[r.provider as keyof typeof tables];
        if (!table) continue;
        expect(r.mapper && table[r.mapper], `${m.id} → ${r.provider} ${r.endpoint} mapper ${r.mapper}`).toBeTruthy();
      }
    }
  });

  it("estimates credits from pricing", () => {
    const kling = models.getModel("kling-4")!;
    expect(models.estimateCredits(kling, "text-to-video", { durationSec: 10, resolution: "1080p" })).toBe(Math.round(kling.pricing.credits * 10));
    const tts = models.getModel("elevenlabs-tts")!;
    expect(models.estimateCredits(tts, "text-to-speech", { text: "x".repeat(2500) })).toBeGreaterThanOrEqual(Math.round(tts.pricing.credits * 3));
  });
});

describe("request mappers (table-driven over every route)", () => {
  it("builds a valid body for every fal / Higgsfield / Replicate route", async () => {
    const tables = MAPPERS_BY_PROVIDER();
    const problems: string[] = [];
    let checked = 0;
    let typed = 0;
    for (const m of models.listModels({ includeHidden: true })) {
      for (const r of m.routes) {
        if (!(r.provider in tables)) continue;
        for (const kind of r.kinds ?? m.kinds) {
          const label = `${m.id} [${kind}] ${r.provider}:${r.endpoint}`;
          let built: { endpoint: string; body: Record<string, unknown> };
          try {
            built = await request.buildMappedRequest(makeRequest(m, r, kind), tables[r.provider as keyof typeof tables] as never, urlOf, r.provider);
          } catch (err) {
            problems.push(`${label}: threw ${(err as Error).message}`);
            continue;
          }
          checked++;
          const body = built.body;
          for (const [k, v] of Object.entries(body)) {
            if (v === undefined || v === null) problems.push(`${label}: ${k} is ${v}`);
          }
          if (r.provider !== "fal") {
            if (!Object.keys(body).length) problems.push(`${label}: empty body`);
            continue;
          }
          const spec = inputSpec(built.endpoint);
          if (spec) {
            typed++;
            for (const [field, s] of spec) {
              if (s.required && !(field in body)) problems.push(`${label}: missing required ${field}`);
              if (field in body && s.literals && !s.literals.includes(body[field] as string | number)) {
                problems.push(`${label}: ${field}=${JSON.stringify(body[field])} not in ${JSON.stringify(s.literals)}`);
              }
            }
            for (const k of Object.keys(body)) if (!spec.has(k)) problems.push(`${label}: unknown field ${k}`);
          } else {
            const rule = UNTYPED_REQUIRED.find(([re]) => re.test(built.endpoint));
            if (!rule) problems.push(`${label}: endpoint ${built.endpoint} not in the client types and no manual rule`);
            else for (const f of rule[1]) if (!(f in body)) problems.push(`${label}: missing ${f}`);
          }
        }
      }
    }
    expect(problems).toEqual([]);
    console.log("WP2 mapper check", { checked, typed });
    expect(checked).toBeGreaterThan(150);
    expect(typed).toBeGreaterThan(60);
  });

  it("uses exact JSON types per family", async () => {
    const build = (id: string, kind: TaskKind, extra: Partial<GenerationParams> = {}) => {
      const m = models.getModel(id)!;
      const r = m.routes.find((x) => x.provider === "fal" && x.kinds?.includes(kind))!;
      return request.buildMappedRequest(makeRequest(m, r, kind, extra), FAL_MAPPERS as never, urlOf, "fal");
    };
    expect((await build("kling-3", "text-to-video", { durationSec: 7 })).body.duration).toBe("7");
    expect((await build("seedance-2.5", "text-to-video", { durationSec: 12 })).body.duration).toBe("12");
    expect((await build("veo-3.1", "text-to-video", { durationSec: 5 })).body.duration).toBe("4s");
    expect((await build("kling-4", "text-to-video", { durationSec: 22 })).body.duration).toBe(22);
    expect((await build("minimax-h3-max", "text-to-video", { resolution: "720p" })).body.resolution).toBe("768P");
    expect((await build("luma-ray-3.2", "text-to-video", { durationSec: 9 })).body.duration).toBe("10s");
    expect((await build("kling-4", "text-to-video", { resolution: "2160p" })).body.resolution).toBe("4k");
    expect((await build("nano-banana-pro", "text-to-image", { resolution: "4k" })).body.resolution).toBe("4K");
  });

  it("applies endpoint overrides and native camera params", async () => {
    const veo = models.getModel("veo-3.1")!;
    const i2v = veo.routes.find((r) => r.endpoint === "fal-ai/veo3.1/image-to-video")!;
    const withEnd = makeRequest(veo, i2v, "image-to-video");
    withEnd.inputs.push(input("end_frame", "image", 9));
    const flf = await request.buildMappedRequest(withEnd, FAL_MAPPERS as never, urlOf, "fal");
    expect(flf.endpoint).toBe("fal-ai/veo3.1/first-last-frame-to-video");
    expect(flf.body.last_frame_url).toBe(withEnd.inputs[1]!.appUrl);

    const mm = models.getModel("minimax-h3-max")!;
    const mmI2v = mm.routes.find((r) => r.kinds?.includes("image-to-video"))!;
    const cam = await request.buildMappedRequest(makeRequest(mm, mmI2v, "image-to-video", { cameraMotionId: "dolly_in" }), FAL_MAPPERS as never, urlOf, "fal");
    expect(cam.endpoint).toBe("minimax/h3-max/camera-controls");
    expect(cam.body.free_camera_preset).toBe("dolly_in");

    const ltx = models.getModel("ltx-2.5")!;
    const ltxBody = await request.buildMappedRequest(makeRequest(ltx, ltx.routes[0]!, "text-to-video", { cameraMotionId: "crane_up" }), FAL_MAPPERS as never, urlOf, "fal");
    expect(ltxBody.body.camera_motion).toBe("jib_up");

    const cs = models.getModel("higgsfield-cinema-studio-4")!;
    const csBody = await request.buildMappedRequest(makeRequest(cs, cs.routes[0]!, "text-to-video", { cameraMotionId: "whip_pan" }), HIGGSFIELD_MAPPERS as never, urlOf, "higgsfield");
    expect(csBody.body.camera_movement).toBe("whip-pan");
  });

  it("rejects requests missing a required input with a non-retryable error", async () => {
    const m = models.getModel("kling-4")!;
    const r = m.routes.find((x) => x.endpoint === "kling/v4/image-to-video")!;
    const req = makeRequest(m, r, "image-to-video");
    req.inputs = [];
    await expect(request.buildMappedRequest(req, FAL_MAPPERS as never, urlOf, "fal")).rejects.toMatchObject({ name: "ProviderError", retryable: false });
  });

  it("passes params.extra through and drops empty values", async () => {
    const m = models.getModel("pixverse-v6")!;
    const r = m.routes[0]!;
    const built = await request.buildMappedRequest(makeRequest(m, r, "text-to-video", { extra: { style: "anime", _internal: 1 }, negativePrompt: "" }), FAL_MAPPERS as never, urlOf, "fal");
    expect(built.body.style).toBe("anime");
    expect(built.body).not.toHaveProperty("_internal");
    expect(built.body).not.toHaveProperty("negative_prompt");
  });
});

describe("presets", () => {
  it("meets the catalog sizes with unique ids", () => {
    expect(presets.CAMERA_MOTIONS.length).toBeGreaterThanOrEqual(60);
    expect(presets.EFFECTS.length).toBeGreaterThanOrEqual(40);
    expect(presets.IMAGE_STYLES.length).toBeGreaterThanOrEqual(30);
    expect(presets.TRANSITION_PRESETS.length).toBeGreaterThanOrEqual(12);
    const ids = presets.ALL_PRESETS.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of presets.ALL_PRESETS) {
      expect(p.name.length, p.id).toBeGreaterThan(1);
      expect(p.description.length, p.id).toBeGreaterThan(5);
      expect(p.promptFragment.length, p.id).toBeGreaterThan(3);
    }
    expect(new Set(presets.CAMERA_MOTIONS.map((p) => p.category)).size).toBeGreaterThanOrEqual(8);
  });

  it("keeps the original ids and generic names", () => {
    expect(presets.getPreset("static")?.kind).toBe("camera");
    expect(presets.getPreset("dolly_in")?.native?.ltx).toEqual({ camera_motion: "dolly_in" });
    const banned = /\b(soul|dop|popcorn|higgsfield|starship troopers)\b/i;
    for (const p of presets.ALL_PRESETS) expect(banned.test(p.name), p.name).toBe(false);
    for (const a of presets.APPS) expect(banned.test(a.name), a.name).toBe(false);
  });

  it("uses only valid native enums", () => {
    const ltx = new Set(["dolly_in", "dolly_out", "dolly_left", "dolly_right", "jib_up", "jib_down", "static", "focus_shift"]);
    const minimax = new Set(["truck_right", "truck_left", "pedestal_up", "pedestal_down", "dolly_in", "dolly_out", "pan_right", "pan_left", "tilt_up", "tilt_down", "roll_right", "roll_left", "s_curve_forward"]);
    const cs4 = new Set(
      "snorricam robot-arm tilt-up rack-focus tilt-down pov pan-left crane-up pan-right crane-down side-tracking pedestal-up pedestal-down handheld tracking drone-orbit dolly-zoom aerial-pullback static-shot bullet-time whip-pan slow-zoom-in arc-left slow-zoom-out arc-right truck-right dolly-in truck-left dolly-out slider-right crush-zoom slider-left helicopter-shot".split(" "),
    );
    for (const p of presets.CAMERA_MOTIONS) {
      if (p.native?.ltx) expect(ltx.has(p.native.ltx.camera_motion as string), p.id).toBe(true);
      if (p.native?.minimax) expect(minimax.has(p.native.minimax.free_camera_preset as string), p.id).toBe(true);
      if (p.native?.higgsfield) expect(cs4.has(p.native.higgsfield.camera_movement as string), p.id).toBe(true);
    }
  });

  it("expandPrompt appends style, effect and camera fragments once", () => {
    const out = presets.expandPrompt("A fox in the snow.", { styleId: "style_cinematic", effectId: "fx_snowfall", cameraMotionId: "dolly_in" });
    expect(out.startsWith("A fox in the snow. ")).toBe(true);
    expect(out).toContain(presets.getPreset("style_cinematic")!.promptFragment);
    expect(out).toContain(presets.getPreset("dolly_in")!.promptFragment);
    expect(out.indexOf(presets.getPreset("style_cinematic")!.promptFragment)).toBeLessThan(out.indexOf(presets.getPreset("dolly_in")!.promptFragment));
    expect(presets.expandPrompt(out, { styleId: "style_cinematic", effectId: "fx_snowfall", cameraMotionId: "dolly_in" })).toBe(out);
    expect(presets.expandPrompt("plain", { cameraMotionId: "nope" })).toBe("plain");
    expect(presets.expandPrompt("", { cameraMotionId: "static" })).toBe(presets.getPreset("static")!.promptFragment);
  });

  it("apps reference real models / kinds and render their prompts", () => {
    expect(presets.APPS.length).toBeGreaterThanOrEqual(24);
    const slugs = presets.APPS.map((a) => a.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const app of presets.APPS) {
      const model = models.getModel(app.modelId);
      expect(model, `${app.slug} → ${app.modelId}`).toBeTruthy();
      expect(model!.kinds, `${app.slug} kind ${app.kind}`).toContain(app.kind);
      for (const key of app.promptTemplate.match(/\{\{(\w+)\}\}/g) ?? []) {
        const k = key.slice(2, -2);
        expect(app.fields?.some((f) => f.key === k), `${app.slug} placeholder ${k}`).toBe(true);
      }
      for (const id of [app.params.cameraMotionId, app.params.styleId, app.params.effectId]) if (id) expect(presets.getPreset(id), `${app.slug} preset ${id}`).toBeTruthy();
    }
    const ad = presets.getApp("product-ad")!;
    const rendered = presets.renderAppPrompt(ad, { product: "Aurora headphones", style: "Tech", tagline: "Hear everything" });
    expect(rendered).toContain("Aurora headphones");
    expect(rendered).not.toContain("{{");
  });
});
