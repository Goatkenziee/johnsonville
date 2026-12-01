/**
 * WP3 pure logic: Kling JWT claims, ComfyUI workflow parameterization, MCP task → tool
 * mapping / argument building / result parsing, and the direct + self-hosted catalogs.
 */
import { decodeJwt, decodeProtectedHeader, jwtVerify } from "jose";
import { describe, expect, it } from "vitest";
import type { TaskKind } from "@/lib/types/generation";

describe("Kling JWT", () => {
  it("mints an HS256 token with iss = access key, exp = now + 30 min, nbf = now - 5 s", async () => {
    const { klingJwt, klingAuthHeader } = await import("@/server/providers/kling");
    const now = 1_800_000_000;
    const token = await klingJwt("AK_test", "SK_secret", now);
    expect(decodeProtectedHeader(token)).toEqual({ alg: "HS256", typ: "JWT" });
    const claims = decodeJwt(token);
    expect(claims).toMatchObject({ iss: "AK_test", exp: now + 1800, nbf: now - 5 });
    // Signature verifies with the secret key (clock pinned to `now`).
    const { payload } = await jwtVerify(token, new TextEncoder().encode("SK_secret"), { currentDate: new Date(now * 1000) });
    expect(payload.iss).toBe("AK_test");
    await expect(jwtVerify(token, new TextEncoder().encode("wrong"), { currentDate: new Date(now * 1000) })).rejects.toThrow();
    // Auth header: API key wins; else a fresh JWT; missing pair is a 401 ProviderError.
    expect(await klingAuthHeader({ apiKey: "kk" })).toBe("Bearer kk");
    expect(await klingAuthHeader({ accessKey: "AK", secretKey: "SK" })).toMatch(/^Bearer ey/);
    await expect(klingAuthHeader({ accessKey: "AK" })).rejects.toMatchObject({ status: 401, retryable: false });
  });
});

describe("ComfyUI workflows", () => {
  it("injects prompt, size, frames, seed and images by node title", async () => {
    const { WORKFLOWS, buildWorkflow, frameCount, videoDims } = await import("@/server/providers/comfyui");
    const t = WORKFLOWS["wan22-flf2v"]!;
    const wf = buildWorkflow(t, {
      prompt: "a lighthouse at dusk",
      negativePrompt: "blurry",
      seed: 1234,
      aspectRatio: "9:16",
      resolution: "720p",
      durationSec: 5,
      startImage: "start_abc.png",
      endImage: "end_abc.png",
      filenamePrefix: "gen_1",
    });
    const byTitle = (title: string) => Object.values(wf).filter((n) => n._meta?.title === title);
    expect(byTitle("PROMPT_POSITIVE")[0]!.inputs.text).toBe("a lighthouse at dusk");
    expect(byTitle("PROMPT_NEGATIVE")[0]!.inputs.text).toBe("blurry");
    expect(byTitle("INPUT_START_IMAGE")[0]!.inputs.image).toBe("start_abc.png");
    expect(byTitle("INPUT_END_IMAGE")[0]!.inputs.image).toBe("end_abc.png");
    const latent = byTitle("LATENT_VIDEO")[0]!.inputs;
    const dims = videoDims(t, "9:16", "720p");
    expect(latent).toMatchObject({ width: dims.width, height: dims.height, length: frameCount(t, 5) });
    expect(dims.height).toBeGreaterThan(dims.width);
    expect(dims.width % t.multiple).toBe(0);
    expect((frameCount(t, 5) - 1) % t.frameStep).toBe(0);
    const seeds = Object.values(wf).flatMap((n) => [n.inputs.seed, n.inputs.noise_seed]).filter((v) => v !== undefined);
    expect(seeds.length).toBeGreaterThan(0);
    expect(seeds.every((s) => s === 1234)).toBe(true);
    // The template itself is untouched (deep clone).
    expect(Object.values(t.workflow).find((n) => n._meta?.title === "PROMPT_POSITIVE")!.inputs.text).not.toBe("a lighthouse at dusk");
  });

  it("drops optional image nodes and their links, and enforces required start frames", async () => {
    const { WORKFLOWS, buildWorkflow } = await import("@/server/providers/comfyui");
    const wf = buildWorkflow(WORKFLOWS["wan22-flf2v"]!, { prompt: "x", seed: 1, filenamePrefix: "p" });
    const ids = Object.entries(wf).filter(([, n]) => n._meta?.title === "INPUT_START_IMAGE" || n._meta?.title === "INPUT_END_IMAGE").map(([id]) => id);
    expect(ids).toEqual([]);
    const dangling = Object.values(wf).flatMap((n) => Object.values(n.inputs)).filter((v) => Array.isArray(v) && typeof v[0] === "string" && !(v[0] in wf));
    expect(dangling).toEqual([]);
    expect(() => buildWorkflow(WORKFLOWS["ltxv-i2v"]!, { prompt: "x", seed: 1, filenamePrefix: "p" })).toThrow(/start frame/);
  });
});

describe("MCP task → tool mapping", () => {
  const higgsTools = ["models_explore", "generate_image", "generate_video", "generate_audio", "job_status", "jobs_wait", "upscale_video", "delete_project", "confirm_billing_purchase"].map((name) => ({ name }));

  it("maps Higgsfield kinds to its generate tools explicitly", async () => {
    const { mapTaskToTool, detectFlavor, findStatusTool } = await import("@/server/providers/mcp/mapping");
    expect(detectFlavor("https://mcp.higgsfield.ai/mcp", [])).toBe("higgsfield");
    expect(detectFlavor("https://other.example/mcp", higgsTools)).toBe("higgsfield");
    const expectations: Array<[TaskKind, string | null]> = [
      ["text-to-video", "generate_video"],
      ["frames-to-video", "generate_video"],
      ["extend-video", "generate_video"],
      ["text-to-image", "generate_image"],
      ["image-edit", "generate_image"],
      ["music", "generate_audio"],
      ["upscale-video", "upscale_video"],
      ["speech-to-text", null],
    ];
    for (const [kind, tool] of expectations) expect(mapTaskToTool(kind, higgsTools, "higgsfield")?.name ?? null, kind).toBe(tool);
    expect(findStatusTool(higgsTools, "higgsfield")?.name).toBe("job_status");
  });

  it("scores generic tools by name and never picks destructive or read-only ones", async () => {
    const { mapTaskToTool, findStatusTool } = await import("@/server/providers/mcp/mapping");
    const tools = [
      { name: "list_models" },
      { name: "estimate_video_cost" },
      { name: "text_to_image" },
      { name: "create_video" },
      { name: "image_to_video" },
      { name: "generate_video_batch" },
      { name: "delete_video" },
      { name: "get_task_status", inputSchema: { type: "object", properties: { task_id: { type: "string" } }, required: ["task_id"] } },
    ];
    expect(mapTaskToTool("text-to-image", tools, "generic")?.name).toBe("text_to_image");
    expect(mapTaskToTool("image-to-video", tools, "generic")?.name).toBe("image_to_video");
    expect(mapTaskToTool("text-to-video", tools, "generic")?.name).toBe("create_video");
    expect(mapTaskToTool("music", tools, "generic")).toBeNull();
    expect(mapTaskToTool("text-to-video", [{ name: "delete_video" }, { name: "publish_video" }], "generic")).toBeNull();
    expect(findStatusTool(tools, "generic")?.name).toBe("get_task_status");
  });

  it("builds arguments from a tool schema and reports missing required fields", async () => {
    const { buildGenericArgs, buildHiggsfieldArgs, statusIdArg } = await import("@/server/providers/mcp/mapping");
    const schema = {
      type: "object",
      properties: {
        prompt: { type: "string" },
        aspect_ratio: { type: "string", enum: ["16:9", "9:16"] },
        duration: { type: "string" },
        image_url: { type: "string" },
        reference_images: { type: "array" },
        style: { type: "string" },
      },
      required: ["prompt", "style"],
    };
    const { args, missing } = buildGenericArgs(schema, { prompt: "p", aspectRatio: "4:3", durationSec: 5.2, startImage: "https://a/x.png", images: ["https://a/r.png"] });
    expect(args).toEqual({ prompt: "p", duration: "5", image_url: "https://a/x.png", reference_images: ["https://a/r.png"] });
    expect(missing).toEqual(["style"]);
    expect(statusIdArg({ properties: { jobId: { type: "string" } } })).toBe("jobId");
    expect(statusIdArg({ properties: { verbose: {}, task_id: {} }, required: ["task_id"] })).toBe("task_id");

    const hf = buildHiggsfieldArgs({
      model: "seedance_2_5",
      modality: "video",
      prompt: "a fox",
      aspectRatio: "16:9",
      durationSec: 8,
      audio: true,
      medias: [{ role: "start_image", value: "media-1" }],
      extra: { mode: "omni_reference" },
    });
    expect(hf.params).toEqual({
      model: "seedance_2_5",
      prompt: "a fox",
      aspect_ratio: "16:9",
      duration: 8,
      generate_audio: true,
      medias: [{ role: "start_image", value: "media-1" }],
      count: 1,
      use_unlim: false,
      mode: "omni_reference",
    });
    expect(typeof hf.context).toBe("string");
  });

  it("reads job ids, statuses and media URLs while ignoring upsell and input fields", async () => {
    const { extractJobIds, extractStatus, extractMediaUrls, isCleanRefusal } = await import("@/server/providers/mcp/mapping");
    expect(extractJobIds({ results: [{ id: "job-1", status: "pending" }], request_id: "r" })).toEqual(["job-1"]);
    expect(extractJobIds({ data: { task_id: "t-9" } })).toEqual(["t-9"]);
    const status = {
      generation: {
        id: "job-1",
        status: "completed",
        results: { rawUrl: "https://cdn.example/out/hf_1.mp4" },
        params: { medias: [{ value: "https://cdn.example/in/start.png" }] },
      },
      purchase_links: ["https://shop.example/buy.png"],
      checkout_url: "https://shop.example/checkout",
      promotional_text: "Upgrade!",
      thumbnail_url: "https://cdn.example/thumb.jpg",
    };
    expect(extractStatus(status)).toEqual({ status: "completed", raw: "completed" });
    expect(extractMediaUrls(status)).toEqual(["https://cdn.example/out/hf_1.mp4"]);
    expect(extractStatus({ generation: { status: "ip_detected" } })?.status).toBe("failed");
    expect(extractStatus({ jobs: [{ status: "in_progress" }] })?.status).toBe("pending");
    expect(isCleanRefusal({ isErrorText: "Invalid request: duration out of range" })).toBe(true);
    expect(isCleanRefusal({ isErrorText: "upstream timeout" })).toBe(false);
    expect(isCleanRefusal({ code: -32602 })).toBe(true);
    expect(isCleanRefusal({ code: -32001 })).toBe(false);
  });
});

describe("WP3 catalogs", () => {
  it("adds direct, self-hosted and Higgsfield-MCP routes", async () => {
    const { getModel } = await import("@/lib/models");
    const providers = (id: string) => getModel(id)?.routes.map((r) => `${r.provider}:${r.endpoint}`) ?? [];
    expect(providers("veo-3.1")).toContain("google:veo-3.1-generate-preview");
    expect(providers("nano-banana-pro")).toContain("google:gemini-3-pro-image");
    expect(providers("gpt-image-2")).toContain("openai:gpt-image-2");
    expect(providers("kling-4")).toContain("kling:kling-v4");
    expect(providers("luma-ray-3.2")).toContain("luma:ray-3.2");
    expect(providers("minimax-h3-max")).toContain("minimax:MiniMax-H3-Max");
    expect(providers("runway-gen-4.5")).toEqual(["runway:gen4.5"]);
    expect(providers("runway-aleph")).toEqual(["runway:aleph2"]);
    expect(providers("wan-2.2-local")).toEqual(["comfyui:wan22-flf2v"]);
    expect(providers("ltx-video-local")).toEqual(["comfyui:ltxv-i2v"]);
    expect(providers("seedance-2.5")).toContain("mcp:higgsfield:seedance_2_5");
    // Every comfyui endpoint names a bundled workflow.
    const { WORKFLOWS } = await import("@/server/providers/comfyui");
    const { listModels } = await import("@/lib/models");
    for (const m of listModels({ includeHidden: true })) for (const r of m.routes) if (r.provider === "comfyui") expect(WORKFLOWS[r.endpoint], m.id).toBeDefined();
  });
});
