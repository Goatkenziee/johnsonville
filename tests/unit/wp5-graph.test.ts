import { describe, expect, it } from "vitest";
import { timelineSchema, type Timeline } from "@/lib/timeline/schema";
import * as G from "@/server/editor/graph";
import * as H from "@/server/editor/hls";
import { assText, assTime, buildAss, buildSrt, buildVtt, collectCues, srtTime, vttTime } from "@/server/editor/subtitles";

type TrackInput = Record<string, unknown> & { clips: Array<Record<string, unknown>> };

function tl(tracks: TrackInput[], extra: Record<string, unknown> = {}): Timeline {
  return timelineSchema.parse({
    width: 1920,
    height: 1080,
    fps: 24,
    tracks: tracks.map((t, i) => ({ id: `t${i}`, type: "video", name: `T${i}`, ...t })),
    ...extra,
  });
}

const video = (id: string, startMs: number, durMs: number, extra: Record<string, unknown> = {}) => ({
  id,
  type: "video",
  assetId: `ast_${id}`,
  startMs,
  inMs: 0,
  outMs: durMs,
  ...extra,
});

const R24 = G.frameRate(24);

describe("frame rate + quantization", () => {
  it("builds exact rationals", () => {
    expect(G.frameRate(24)).toMatchObject({ num: 24, den: 1, expr: "24" });
    expect(G.frameRate(23.976)).toMatchObject({ num: 24000, den: 1001, expr: "24000/1001" });
    expect(G.frameRate(29.97).expr).toBe("30000/1001");
    expect(G.frameRate(12.5).expr).toBe("25/2");
    expect(() => G.frameRate(0)).toThrow();
  });

  it("maps ms <-> frames <-> samples", () => {
    expect(G.msToFrame(1000, R24)).toBe(24);
    expect(G.msToFrame(1010, R24)).toBe(24);
    expect(G.msToFramesCeil(1001, R24)).toBe(25);
    expect(G.frameToSample(24, R24)).toBe(48_000);
    expect(G.frameToSample(1, G.frameRate(23.976))).toBe(2002);
    expect(G.msToSample(1500)).toBe(72_000);
    expect(G.sec(2)).toBe("2");
    expect(G.sec(1 / 24)).toBe("0.041667");
  });
});

describe("output geometry", () => {
  it("keeps the timeline aspect at the requested resolution", () => {
    expect(G.outputSize({ width: 1920, height: 1080 }, "720p")).toEqual({ width: 1280, height: 720 });
    expect(G.outputSize({ width: 1080, height: 1920 }, "1080p")).toEqual({ width: 1080, height: 1920 });
    expect(G.outputSize({ width: 1080, height: 1920 }, "2160p", true)).toEqual({ width: 480, height: 854 });
    expect(G.outputSize({ width: 1000, height: 1000 }, "480p")).toEqual({ width: 480, height: 480 });
    expect(G.outputSize({ width: 1920, height: 804 }, "1080p")).toEqual({ width: 2580, height: 1080 });
  });

  it("normalizes colors", () => {
    expect(G.ffColor("#000")).toBe("0x000000");
    expect(G.ffColor("#FFAA00")).toBe("0xffaa00");
    expect(G.ffColor("#11223344")).toBe("0x112233");
    expect(G.ffColor("white")).toBe("0xffffff");
    expect(G.ffColor("url(x)")).toBe("0x000000");
  });
});

describe("filtergraph escaping + transitions", () => {
  it("escapes both parser levels", () => {
    expect(G.fv("min(1,(on+0)/95)")).toBe("min(1\\,(on+0)/95)");
    expect(G.fv("C:/fonts/a.ttf")).toBe("C\\\\:/fonts/a.ttf");
    expect(G.fv("it's")).toBe("it\\\\\\'s");
    expect(G.fv("[x];y")).toBe("\\[x\\]\\;y");
  });

  it("maps editorial transitions to xfade", () => {
    expect(G.xfadeTransition("cut")).toBeNull();
    expect(G.xfadeTransition("fade")).toBe("fadeblack");
    expect(G.xfadeTransition("dissolve")).toBe("fade");
    expect(G.xfadeTransition("whip")).toBe("hblur");
    expect(G.xfadeTransition("circleopen")).toBe("circleopen");
  });
});

describe("planVisual", () => {
  it("adds a tail to the outgoing clip and quantizes the transition", () => {
    const t = tl([{ clips: [video("a", 0, 2000), video("b", 2000, 2000, { transitionIn: { type: "dissolve", durationMs: 500 } })] }]);
    const pieces = G.planVisual(t, R24, 96);
    expect(pieces).toHaveLength(2);
    const [a, b] = pieces as G.ClipPiece[];
    expect([a!.startFrame, a!.endFrame, a!.tailFrames]).toEqual([0, 48, 12 + G.TAIL_SLACK_FRAMES]);
    expect(b!.transitionIn).toEqual({ type: "dissolve", xfade: "fade", frames: 12 });
    expect(G.pieceRenderFrames(a!)).toBe(62);
  });

  it("fills gaps with background pieces and fades the first clip in from the background", () => {
    const t = tl([{ clips: [video("a", 1000, 1000, { transitionIn: { type: "fade", durationMs: 250 } })] }], {
      background: "#102030",
    });
    const pieces = G.planVisual(t, R24, 48);
    expect(pieces.map((p) => [p.kind, p.startFrame, p.endFrame])).toEqual([
      ["gap", 0, 24],
      ["clip", 24, 48],
    ]);
    // Not the first piece -> a real transition from the gap.
    expect(pieces[1]!.transitionIn?.xfade).toBe("fadeblack");
    expect(pieces[0]!.tailFrames).toBe(6 + G.TAIL_SLACK_FRAMES);

    const first = G.planVisual(tl([{ clips: [video("a", 0, 1000, { transitionIn: { type: "fadewhite", durationMs: 500 } })] }]), R24, 24);
    const p0 = first[0] as G.ClipPiece;
    expect(p0.transitionIn).toBeNull();
    expect(p0.fadeIn).toEqual({ frames: 12, color: "0xffffff" });
  });

  it("composites later video tracks above earlier ones and resumes the covered clip", () => {
    const t = tl([{ clips: [video("a", 0, 4000)] }, { clips: [video("b", 1000, 1000)] }]);
    const pieces = G.planVisual(t, R24, 96) as G.ClipPiece[];
    expect(pieces.map((p) => [p.clip.id, p.startFrame, p.endFrame, p.offsetFrames])).toEqual([
      ["a", 0, 24, 0],
      ["b", 24, 48, 0],
      ["a", 48, 96, 48],
    ]);
  });

  it("lets the later clip win on one track and clamps long transitions", () => {
    const t = tl([
      { clips: [video("a", 0, 3000), video("b", 2000, 500, { transitionIn: { type: "wipeleft", durationMs: 2000 } })] },
    ]);
    const pieces = G.planVisual(t, R24, 72) as G.ClipPiece[];
    expect(pieces.map((p) => [p.clip.id, p.startFrame, p.endFrame])).toEqual([
      ["a", 0, 48],
      ["b", 48, 60],
      ["a", 60, 72],
    ]);
    expect(pieces[1]!.transitionIn?.frames).toBe(11); // clamped to own frames - 1
  });

  it("keeps the picture of a muted video track but drops its sound", () => {
    const t = tl([{ clips: [video("a", 0, 1000)] }, { muted: true, clips: [video("m", 0, 500)] }]);
    const pieces = G.planVisual(t, R24, 24) as G.ClipPiece[];
    expect(pieces.map((p) => p.clip.id)).toEqual(["m", "a"]);
    const audio = G.planAudio(t, R24, 24, pieces, () => true);
    expect(audio.items.map((i) => i.id)).toEqual(["a"]);
  });

  it("enforces timeline size limits", () => {
    const ok = tl([{ clips: [video("a", 0, 1000)] }]);
    expect(G.timelineLimitError(ok, 1000)).toBeNull();
    expect(G.timelineLimitError(ok, G.TIMELINE_LIMITS.maxDurationMs + 1)).toMatch(/at most 4 hours/);
    const wide = tl(Array.from({ length: G.TIMELINE_LIMITS.maxTracks + 1 }, () => ({ clips: [] })));
    expect(G.timelineLimitError(wide, 0)).toMatch(/tracks/);
    expect(G.timelineAssetIds(tl([{ clips: [video("a", 0, 1), video("b", 1, 1, { assetId: "ast_a" })] }]))).toEqual(["ast_a"]);
  });

  it("accounts for speed in clip duration", () => {
    const t = tl([{ clips: [video("a", 0, 4000, { speed: 2 })] }]);
    expect(G.planVisual(t, R24, 48).map((p) => p.endFrame)).toEqual([48]);
  });
});

function chainPieces(n: number, transitions: boolean[]): G.VisualPiece[] {
  const clips = Array.from({ length: n }, (_, i) =>
    video(`c${i}`, i * 1000, 1000, transitions[i] ? { transitionIn: { type: "dissolve", durationMs: 250 } } : {}),
  );
  return G.planVisual(tl([{ clips }]), R24, n * 24);
}

describe("planChunks", () => {
  it("splits long timelines into <= maxParts chunks covering every frame", () => {
    const pieces = chainPieces(50, []);
    const chunks = G.planChunks(pieces, 24);
    expect(chunks.map((c) => c.parts.length)).toEqual([24, 24, 2]);
    expect(chunks.reduce((s, c) => s + G.chunkFrames(c), 0)).toBe(50 * 24);
    expect(chunks[1]!.startFrame).toBe(chunks[0]!.endFrame);
  });

  it("splits at transitions with a lead-in part", () => {
    const pieces = chainPieces(5, [false, true, true, false, true]);
    const chunks = G.planChunks(pieces, 2);
    for (const c of chunks) expect(c.parts.length).toBeLessThanOrEqual(2);
    expect(chunks.reduce((s, c) => s + G.chunkFrames(c), 0)).toBe(5 * 24);
    // Chunk 0 = c0 (with tail for c1's dissolve) + c1 (own frames only: its tail moves on).
    expect(chunks[0]!.parts.map((p) => [p.pieceIndex, p.from, p.to])).toEqual([
      [0, 0, 24 + 6 + G.TAIL_SLACK_FRAMES],
      [1, 0, 24],
    ]);
    // Chunk 1 starts with c1's tail as a lead-in, then c2 dissolving in at offset 0.
    expect(chunks[1]!.parts[0]).toMatchObject({ pieceIndex: 1, from: 24, to: 24 + 8, leadIn: true });
    expect(chunks[1]!.parts[1]).toMatchObject({ pieceIndex: 2, transitionIn: { frames: 6 } });
    expect(chunks[1]!.startFrame).toBe(48);
  });
});

describe("buildChunkGraph", () => {
  const ctx = { rate: R24, width: 640, height: 360, background: "0x000000", overlays: [] as string[] };

  it("chains xfade at absolute offsets and concats cuts", () => {
    const pieces = chainPieces(3, [false, true, false]);
    const [chunk] = G.planChunks(pieces, 24);
    const g = G.buildChunkGraph(chunk!, pieces, ctx);
    expect(g.inputs).toEqual([0, 1, 2]);
    expect(g.frames).toBe(72);
    expect(g.filter).toContain("[0:v]fps=24,trim=end_frame=32");
    expect(g.filter).toContain("xfade=transition=fade:duration=0.25:offset=1[x1]");
    expect(g.filter).toContain("concat=n=2:v=1:a=0,settb=1/24[g1]");
    expect(g.filter).toMatch(/\[x1\].*trim=end_frame=72.*\[vout\]$/);
  });

  it("uses offset 0 after a lead-in and generates gaps", () => {
    const pieces = chainPieces(3, [false, true, true]);
    const chunks = G.planChunks(pieces, 2);
    const g = G.buildChunkGraph(chunks[1]!, pieces, ctx);
    expect(g.filter).toContain("trim=start_frame=24:end_frame=32");
    expect(g.filter).toContain("offset=0[x1]");

    const gapPieces = G.planVisual(tl([{ clips: [video("a", 1000, 1000)] }]), R24, 48);
    const gg = G.buildChunkGraph(G.planChunks(gapPieces)[0]!, gapPieces, ctx);
    expect(gg.filter).toContain("color=c=0x000000:s=640x360:r=24");
    expect(gg.inputs).toEqual([1]);
  });

  it("shifts timestamps to timeline time around overlays", () => {
    const pieces = chainPieces(2, []);
    const chunks = G.planChunks(pieces, 1 + 1);
    const g = G.buildChunkGraph(chunks[0]!, pieces, { ...ctx, overlays: ["ass=filename=subs.ass"] });
    expect(g.filter).toContain("setpts=PTS+0/TB,ass=filename=subs.ass,setpts=PTS-STARTPTS");
  });
});

describe("mezzanine filters", () => {
  const ctx: G.NormalizeContext = { rate: R24, width: 1280, height: 720, background: "0x000000" };

  it("normalizes video pieces (speed, fit, grade, freeze padding)", () => {
    const t = tl([{ clips: [video("a", 0, 4000, { speed: 2, fit: "contain", color: { saturation: 1.2, temperature: 1 } })] }]);
    const piece = G.planVisual(t, R24, 48)[0] as G.VideoPiece;
    const f = G.videoPieceFilter(piece, 48, ctx);
    expect(f).toContain("setpts=(PTS-STARTPTS)/2");
    expect(f).toContain("pad=1280:720");
    expect(f).toContain("eq=saturation=1.2");
    expect(f).toContain("colortemperature=temperature=4000");
    expect(f).toContain("tpad=stop_mode=clone");
    expect(f).toMatch(/trim=end_frame=48,setpts=PTS-STARTPTS\[v\]$/);
    expect(G.videoPieceSource(piece, 48, R24)).toEqual({ startMs: 0, durationMs: 4000 });
  });

  it("builds Ken Burns zoompan for stills continuing across split pieces", () => {
    const t = tl([
      { clips: [{ id: "img", type: "image", assetId: "ast_i", startMs: 0, durationMs: 4000, motion: "pan_right" }] },
      { clips: [video("b", 1000, 1000)] },
    ]);
    const pieces = G.planVisual(t, R24, 96);
    const tailPiece = pieces[2] as G.ClipPiece;
    const f = G.imagePieceFilter(tailPiece, 48, ctx);
    expect(f).toContain("zoompan=z=1.12");
    expect(f).toContain("(on+48)/95"); // continues the clip's motion at clip frame 48
    expect(f).toContain("s=1280x720:fps=24");
    expect(G.kenBurnsExpr("none", 10, 0)).toEqual({ z: "1", x: "0", y: "0" });
  });

  it("resolves looks through the grade callback", () => {
    expect(G.gradeFilters({ lut: "noir" }, { look: (id) => (id === "noir" ? "hue=s=0" : null) })).toEqual(["hue=s=0"]);
    expect(G.gradeFilters({ lut: "unknown" }, { look: () => null })).toEqual([]);
    expect(G.gradeFilters(undefined)).toEqual([]);
  });
});

describe("text overlays", () => {
  it("wraps words, keeps explicit breaks and truncates", () => {
    expect(G.wrapText("the quick brown fox jumps", 10, 5)).toEqual(["the quick", "brown fox", "jumps"]);
    expect(G.wrapText("line one\nline two", 40, 5)).toEqual(["line one", "line two"]);
    expect(G.wrapText("a b c d e f g h", 4, 2)).toEqual(["a b", "c d…"]);
    expect(G.wrapText("supercalifragilistic", 8, 5)).toEqual(["supercal", "ifragili", "stic"]);
  });

  it("lays out titles and emits drawtext with files + fades", () => {
    const clip = timelineSchema.shape.tracks.element.shape.clips.element.parse({
      id: "title",
      type: "text",
      startMs: 0,
      endMs: 2000,
      text: "Episode One: The Signal",
      style: "lower-third",
    });
    if (clip.type !== "text") throw new Error("expected text clip");
    const layout = G.layoutTextClip(clip, 1920, 1080)!;
    expect(layout.align).toBe("left"); // lower-third defaults to the lower-left corner
    expect(layout.box).not.toBeNull();
    const filters = G.drawtextFilters(layout, { file: "/fonts/a b.ttf", family: "Sans" }, (i) => `line_${i}.txt`);
    expect(filters).toHaveLength(layout.lines.length);
    expect(filters[0]).toContain("textfile=line_0.txt:expansion=none");
    expect(filters[0]).toContain("enable=between(t\\,0\\,2)");
    expect(filters[0]).toContain("box=1");
    expect(G.fadeAlphaExpr(1, 3, 0.5)).toBe("max(0,min(1,min((t-1)/0.5,(3-t)/0.5)))");
    expect(G.layoutTextClip({ ...clip, text: "  " }, 1920, 1080)).toBeNull();
  });
});

describe("audio planning", () => {
  const sources = (ids: string[]) => (id: string) => ids.includes(id);

  it("assigns buses, aligns video audio to frames and ducks only under dialogue", () => {
    const t = tl([
      { clips: [video("v1", 10, 2000), video("v2", 2010, 2000, { transitionIn: { type: "dissolve", durationMs: 500 } })] },
      {
        type: "audio",
        duckUnderDialogue: true,
        volume: 0.8,
        clips: [{ id: "music", type: "audio", assetId: "ast_music", startMs: 0, inMs: 0, outMs: 4000, role: "music", volume: 0.5 }],
      },
      {
        type: "audio",
        clips: [
          { id: "line", type: "audio", assetId: "ast_line", startMs: 1500, inMs: 200, outMs: 1200, role: "dialogue", fadeInMs: 20 },
        ],
      },
    ]);
    const total = G.timelineTotalFrames(4010, R24);
    const pieces = G.planVisual(t, R24, total);
    const plan = G.planAudio(t, R24, total, pieces, sources(["ast_v1", "ast_v2", "ast_music", "ast_line"]));
    const byId = Object.fromEntries(plan.items.map((i) => [i.id, i]));
    expect(byId.music).toMatchObject({ bus: "ducked", gain: 0.4, startSample: 0 });
    expect(byId.line).toMatchObject({ bus: "dialogue", startSample: 72_000, lengthSamples: 48_000, srcStartMs: 200 });
    expect(byId.line!.fadeInSamples).toBe(960);
    // v1 starts at frame 0 (10 ms rounds down) and keeps sounding under v2's dissolve.
    expect(byId.v1).toMatchObject({ bus: "main", startSample: 0, lengthSamples: G.frameToSample(48 + 12, R24) });
    expect(byId.v1!.fadeOutSamples).toBe(G.frameToSample(12, R24));
    expect(byId.v2!.fadeInSamples).toBe(G.frameToSample(12, R24));
    expect(plan.dialogueIntervals).toEqual([[1.5, 2.5]]);
    expect(plan.totalSamples).toBe(G.frameToSample(total, R24));
  });

  it("keeps the ducked track on the main bus when there is no dialogue; skips silent sources", () => {
    const t = tl([
      { clips: [video("v", 0, 1000, { useSourceAudio: false })] },
      { type: "audio", duckUnderDialogue: true, clips: [{ id: "m", type: "audio", assetId: "ast_m", startMs: 0, outMs: 1000 }] },
      { type: "audio", clips: [{ id: "x", type: "audio", assetId: "ast_silent", startMs: 0, outMs: 1000 }] },
    ]);
    const plan = G.planAudio(t, R24, 24, G.planVisual(t, R24, 24), sources(["ast_v", "ast_m"]));
    expect(plan.items.map((i) => [i.id, i.bus])).toEqual([["m", "main"]]);
  });

  it("partitions overlapping items into lanes and chunks lanes contiguously", () => {
    const item = (id: string, start: number, len: number): G.AudioItem => ({
      id,
      assetId: id,
      bus: "main",
      startSample: start,
      lengthSamples: len,
      srcStartMs: 0,
      tempo: 1,
      gain: 1,
      fadeInSamples: 0,
      fadeOutSamples: 0,
    });
    const lanes = G.partitionLanes([item("a", 0, 100), item("b", 50, 100), item("c", 100, 50), item("d", 160, 10)]);
    expect(lanes.map((l) => l.map((i) => i.id))).toEqual([["a", "c", "d"], ["b"]]);

    const many = Array.from({ length: 50 }, (_, i) => item(`i${i}`, i * 100, 80));
    const chunks = G.planLaneChunks(many, 6000, 24);
    expect(chunks.map((c) => [c.startSample, c.endSample, c.items.length])).toEqual([
      [0, 2400, 24],
      [2400, 4800, 24],
      [4800, 6000, 2],
    ]);
    const graph = G.buildAudioChunkGraph(chunks[1]!);
    expect(graph).toContain("[0:a]aresample=48000");
    expect(graph).toContain("concat=n=47:v=0:a=1,apad=whole_len=2400,atrim=end_sample=2400[aout]");
    expect(graph).toContain("[b0][s0]amix=inputs=2:duration=first:normalize=0[i0]");
    expect(G.buildAudioChunkGraph({ startSample: 0, endSample: 10, items: [] })).toContain("anullsrc");
  });

  it("chains atempo within 0.5..2", () => {
    expect(G.atempoChain(4)).toEqual(["atempo=2", "atempo=2"]);
    expect(G.atempoChain(0.25)).toEqual(["atempo=0.5", "atempo=0.5"]);
    expect(G.atempoChain(1)).toEqual([]);
    expect(G.atempoChain(1.5)).toEqual(["atempo=1.5"]);
    expect(G.atempoChain(3)).toEqual(["atempo=2", "atempo=1.5"]);
  });
});

describe("mix, ducking and loudness", () => {
  it("builds sidechain / automation / plain premasters", () => {
    const side = G.buildPremasterGraph({ dialogue: 0, ducked: 1, main: 2 }, 96_000, "sidechain", [[1, 2]]);
    expect(side).toContain("asplit=2[dkey][dmix]");
    expect(side).toContain("[dbed][dkey]sidechaincompress=");
    expect(side).toContain("amix=inputs=3:duration=longest:normalize=0");
    const auto = G.buildPremasterGraph({ dialogue: 0, ducked: 1 }, 96_000, "automation", [[1, 2]]);
    expect(auto).toContain("volume=volume=");
    expect(auto).not.toContain("sidechaincompress");
    expect(G.buildPremasterGraph({}, 10, "sidechain", [])).toContain("anullsrc");
    expect(G.buildPremasterGraph({ main: 0 }, 10, "sidechain", [])).toBe(
      `[0:a]aresample=48000,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[mainbus];[mainbus]apad=whole_len=10,atrim=end_sample=10[mix]`,
    );
  });

  it("merges nearby dialogue intervals for volume automation", () => {
    const f = G.duckingFilters([
      [1, 2],
      [2.3, 3],
      [10, 11],
    ]);
    expect(f).toHaveLength(2);
    expect(f[0]).toContain("enable=between(t\\,0.75\\,3.25)");
    expect(G.mergeIntervals([[0, 1], [1.2, 2], [5, 6]], 0.5)).toEqual([
      [0, 2],
      [5, 6],
    ]);
  });

  it("parses loudnorm measurements and builds the second pass", () => {
    const stderr = `[Parsed_loudnorm_0 @ 0x1]
{
	"input_i" : "-28.16",
	"input_tp" : "-19.84",
	"input_lra" : "11.50",
	"input_thresh" : "-38.16",
	"output_i" : "-13.54",
	"output_tp" : "-4.38",
	"output_lra" : "4.00",
	"output_thresh" : "-23.65",
	"normalization_type" : "dynamic",
	"target_offset" : "-0.46"
}`;
    const stats = G.parseLoudnormJson(stderr);
    expect(stats).toEqual({ input_i: -28.16, input_tp: -19.84, input_lra: 11.5, input_thresh: -38.16, target_offset: -0.46 });
    expect(G.loudnormUsable(stats)).toBe(true);
    const f = G.loudnormFilter(-14, stats!);
    expect(f).toContain("I=-14:TP=-1.5:LRA=12");
    expect(f).toContain("measured_I=-28.16");
    expect(f).toContain("linear=true");
    expect(G.loudnormFilter(-16)).toBe("loudnorm=I=-16:TP=-1.5:LRA=11");

    const silent = G.parseLoudnormJson(stderr.replace('"-28.16"', '"-inf"').replace('"-19.84"', '"-inf"'));
    expect(G.loudnormUsable(silent)).toBe(false);
    expect(G.parseLoudnormJson("no json here")).toBeNull();
  });

  it("selects encoders per format", () => {
    expect(G.encoderProfile("mp4", false, R24)).toMatchObject({ ext: "mp4", mime: "video/mp4" });
    expect(G.encoderProfile("mp4", false, R24).video).toEqual(expect.arrayContaining(["libx264", "high"]));
    expect(G.encoderProfile("webm", false, R24).audio).toContain("libopus");
    expect(G.encoderProfile("mov", false, R24).video).toContain("prores_ks");
    expect(G.encoderProfile("mov", true, R24).ext).toBe("mp4"); // previews are always MP4
    expect(G.encoderProfile("mp4", true, R24).video).toContain("ultrafast");
  });
});

describe("subtitles", () => {
  const t = tl([
    {
      type: "subtitle",
      clips: [
        { id: "s2", type: "subtitle", startMs: 3000, endMs: 4500, text: "Second <line> & more" },
        { id: "s1", type: "subtitle", startMs: 500, endMs: 2000, text: "Hello {there}\nfriend", speaker: "Maya" },
        { id: "s3", type: "subtitle", startMs: 9000, endMs: 9500, text: "beyond the end" },
      ],
    },
  ]);

  it("collects sorted cues clamped to the programme", () => {
    const cues = collectCues(t, 5000);
    expect(cues.map((c) => c.text)).toEqual(["Hello {there}\nfriend", "Second <line> & more"]);
    expect(cues[0]!.speaker).toBe("Maya");
  });

  it("formats timestamps", () => {
    expect(vttTime(3_723_456)).toBe("01:02:03.456");
    expect(srtTime(3_723_456)).toBe("01:02:03,456");
    expect(assTime(3_723_456)).toBe("1:02:03.46");
  });

  it("writes WebVTT, SRT and ASS", () => {
    const cues = collectCues(t, 5000);
    const vtt = buildVtt(cues);
    expect(vtt.startsWith("WEBVTT\n\n1\n00:00:00.500 --> 00:00:02.000\n<v Maya>Hello {there}\nfriend</v>")).toBe(true);
    expect(vtt).toContain("Second &lt;line&gt; &amp; more");
    const srt = buildSrt(cues);
    expect(srt).toContain("1\n00:00:00,500 --> 00:00:02,000\nMaya: Hello {there}\nfriend\n");
    expect(srt).toContain("2\n00:00:03,000 --> 00:00:04,500\nSecond <line> & more\n");
    const ass = buildAss(cues, { width: 1920, height: 1080 });
    expect(ass).toContain("PlayResX: 1920\nPlayResY: 1080");
    expect(ass).toContain("Dialogue: 0,0:00:00.50,0:00:02.00,Default,Maya,0,0,0,,{\\c&H00D7FF&}Maya:{\\r} Hello (there)\\Nfriend");
    expect(assText("a\\Nb {x}")).toBe("a\u29F5Nb (x)");
    // Portrait frames keep captions higher.
    expect(buildAss(cues, { width: 1080, height: 1920 })).toContain(",2,68,68,307,1");
  });
});

describe("HLS EVENT playlist", () => {
  function manifest(episodes: number, ended = false): H.StreamManifest {
    const m = H.emptyManifest("prd_x", { width: 1280, height: 720, fps: 24 });
    for (let e = 0; e < episodes; e++) {
      const first = m.nextSegment;
      const segments = [6, 6, 2.5].map((d, i) => ({ uri: H.segmentName(first + i), duration: d }));
      m.episodes.push({
        episodeId: `ep${e}`,
        videoAssetId: `ast${e}`,
        title: `Episode ${e + 1}\nline`,
        firstSegment: first,
        segmentCount: segments.length,
        durationSec: 14.5,
        programDateTime: H.nextProgramDateTime(m, new Date("2026-11-28T10:00:00.000Z")),
        publishedAt: new Date().toISOString(),
        segments,
      });
      m.nextSegment += segments.length;
    }
    m.ended = ended;
    return m;
  }

  it("renders append-only EVENT playlists with discontinuities and monotonic PDT", () => {
    const one = H.renderEventPlaylist(manifest(1));
    const two = H.renderEventPlaylist(manifest(2));
    expect(two.startsWith(one)).toBe(true); // earlier lines never change
    expect(two).toContain("#EXT-X-PLAYLIST-TYPE:EVENT\n#EXT-X-TARGETDURATION:6\n#EXT-X-MEDIA-SEQUENCE:0");
    expect(two.match(/#EXT-X-DISCONTINUITY/g)).toHaveLength(1);
    expect(two).not.toContain("#EXT-X-ENDLIST");
    expect(two).toContain("#EXTINF:6.000000,Episode 1 line\nseg_000000.ts");
    expect(two).toContain("#EXT-X-PROGRAM-DATE-TIME:2026-11-28T10:00:14.500Z\n#EXTINF:6.000000,Episode 2 line\nseg_000003.ts");
    expect(H.renderEventPlaylist(manifest(2, true)).trimEnd().endsWith("#EXT-X-ENDLIST")).toBe(true);
  });

  it("parses playlists and rebuilds a lost manifest", () => {
    const text = H.renderEventPlaylist(manifest(2));
    const parsed = H.parseMediaPlaylist(text);
    expect(parsed).toMatchObject({ playlistType: "EVENT", targetDuration: 6, mediaSequence: 0, ended: false });
    expect(parsed.segments.map((s) => s.discontinuity)).toEqual([false, false, false, true, false, false]);
    const rebuilt = H.manifestFromPlaylist("prd_x", text, { width: 1280, height: 720, fps: 24 });
    expect(rebuilt.episodes.map((e) => [e.firstSegment, e.segmentCount])).toEqual([
      [0, 3],
      [3, 3],
    ]);
    expect(rebuilt.nextSegment).toBe(6);
    expect(H.renderEventPlaylist(rebuilt)).toBe(text.replace(/,Episode \d line/g, (m) => m));
  });

  it("validates served file names", () => {
    expect(H.isStreamFileName("index.m3u8")).toBe(true);
    expect(H.isStreamFileName("seg_000123.ts")).toBe(true);
    expect(H.isStreamFileName("stream.json")).toBe(false);
    expect(H.isStreamFileName("../index.m3u8")).toBe(false);
    expect(H.isStreamFileName("seg_1.ts")).toBe(false);
    expect(H.segmentNumber("seg_000042.ts")).toBe(42);
    expect(H.sanitizeTitle("a\r\nb\tc")).toBe("a b c");
  });
});
