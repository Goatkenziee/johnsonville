# 07 - Open-source techniques for continuous / long-form video and automatic editing

Research date: 2026-11-28. Scope: (A) continuous / long-form generation and agentic filmmaking, (B) automatic editing, live HLS, browser timeline UI, Remotion licensing, ComfyUI HTTP API. Goal: tell the engineers building the Director and the renderer what to borrow, how, and what to avoid.

**Confidence tags** used on non-obvious facts:

- **[verified]**: read in the cloned source code or README at the commit we cloned, or reproduced locally with FFmpeg 6.1.1 (`ffmpeg version 6.1.1-3ubuntu5`, the same major version as our stack) in `/tmp/claude-0/-home-user-johnsonville/78d42db1-87c3-5918-8545-e6929f21071e/scratchpad/research/oss-long-video-editing/fftest/`.
- **[docs-summary]**: taken from web search result summaries of vendor pages (fal.ai, Replicate, papers) that we could not open directly. Check before you hard-code.
- **[inferred]**: our engineering judgement, not stated by a source.

**Network notes.** WebFetch was blocked for `ffmpeg.org`, `docs.comfy.org`, `fal.ai` and `www.rfc-editor.org` (ENOTFOUND, retried once at the end). Everything about FFmpeg flags was therefore verified against the local `ffmpeg -h` output and local experiments, ComfyUI against its source code (v0.46.0), and hls.js against its source (npm `1.7.4`, repo HEAD 2026-11-17). fal endpoint IDs come from search results and should be checked against `https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=<id>` once `fal.ai` is reachable.

Repos cloned (all `--depth 1`, read only, nothing executed) live under `/tmp/claude-0/-home-user-johnsonville/78d42db1-87c3-5918-8545-e6929f21071e/scratchpad/research/oss-long-video-editing/repos/<owner>_<repo>/src`.

---

## 0. TL;DR - what to build on

1. **Do not self-host a long-video model for v1.** Every strong open long-video model (SkyReels-V2 DF, MAGI-1 24B, Helios 14B, LongLive 2.0, HoloCine 14B) needs 24-80 GB GPUs, and several have non-commercial licenses (Rolling Forcing, HoloCine, StreamingT2V, ConsiStory). Use hosted endpoints and borrow the *techniques*: multi-frame context extension, last-frame chaining, overlap blending, first-last-frame interpolation, entity memory, best-of-N with a VLM judge.
2. **Prefer "extend video" endpoints over single-frame I2V chaining** wherever a provider has one (fal: `fal-ai/ltx-2-19b/extend-video`, `fal-ai/ltx-2.3/extend-video`, `fal-ai/magi/extend-video`, also `fal-ai/veo3.1/extend-video`, `minimax/h3-max/extend-video` per search). Multi-frame context keeps motion direction and speed across the seam; single-frame I2V does not (Stable Video Infinity uses the last **5** frames for exactly this reason [verified]).
3. **The Director should be a structured pipeline, not one prompt.** Borrow the shot schema from ViMax (`ff_desc`, `lf_desc`, `motion_desc`, `variation_type`, `cam_idx`), the entity-memory schema from NVIDIA's Agentic LongLive (identity vs changeable facts, location bank, scene routing keep / recall / new), the segmenting rules and first-frame QA checklist from VideoClaw (ex-FilmAgent), and the camera-position tree from ViMax for coverage.
4. **QA = cheap deterministic checks first, then Claude vision.** FFmpeg `blackdetect`, `freezedetect`, `scdet`, `signalstats` and duration/fps probes catch the bulk of broken clips for free; Claude then judges identity, continuity and prompt adherence with a hard-fail list and a numeric score; regenerate with a rewritten prompt (max N tries), then fall back to another model.
5. **Edit with FFmpeg filter graphs generated in TypeScript.** Everything we need is in FFmpeg 6.1 and was verified locally: `xfade` (58 named transitions), `acrossfade`, two-pass `loudnorm`, `sidechaincompress` ducking (about 10 dB under dialogue in our test), ASS burn-in via libass, J/L cuts via `adelay` on a timeline, Reinhard-style colour matching via `signalstats` + `lutyuv`. Do not adopt editly (heavy native deps, no real ducking) or Remotion (paid licence for companies of 4+ people).
6. **Live "never-ending" stream: write the HLS EVENT playlist ourselves.** Encode each episode to its own TS segments with a fixed keyframe cadence, then append entries to one EVENT playlist with `#EXT-X-DISCONTINUITY` between episodes. FFmpeg's own `append_list` works for TS but writes **non-monotonic `#EXT-X-PROGRAM-DATE-TIME`** and, for fMP4, **rewrites the single `#EXT-X-MAP` to the newest init segment** (both [verified] bugs, see section 9).
7. **ComfyUI adapter is easy**: `POST /prompt` (client may now supply its own UUID `prompt_id`), WebSocket `/ws?clientId=`, `GET /history/{id}`, `GET /view`, `POST /upload/image`, new `GET /api/jobs` [verified in v0.46.0 source]. Core ComfyUI already ships Wan FLF, VACE, S2V-extend, InfiniteTalk, LTXV keyframe and autoregressive (Self-Forcing) nodes.

---

## Part A - Continuous / long-form generation

## 1. Technique taxonomy

| # | Technique | How it works | Where it lives | Usable via hosted API? |
|---|---|---|---|---|
| T1 | **Last-frame chaining (single-frame I2V)** | Take the final frame of clip *n*, use it as the start image of clip *n+1* | Mora "video extension", VideoClaw first-frame mode, every I2V API | Yes, any I2V endpoint |
| T2 | **Multi-frame context extension** | Condition the next chunk on the last *k* frames (or latents) of the previous one | LTX-2 `--chunk-carry-frames 25` [verified]; SkyReels-V2 `overlap_history 17` [verified]; MAGI-1 `v2v` prefix video [verified]; SVI-Film 5 motion frames [verified]; Wan S2V motion frames [verified] | Yes, "extend-video" endpoints |
| T3 | **Overlap + seam blending** | Generate overlapping frames, cross-fade the overlap | FramePack `soft_append_bcthw` linear blend [verified]; LTX-2 `--chunk-blend-frames` [verified]; StreamingT2V randomized blending [verified] | We do it in FFmpeg (`xfade`/`blend`) |
| T4 | **Frame context packing** | Compress history frames at increasing compression ratios so context length is constant | FramePack / FramePack-F1 [verified] | fal `fal-ai/framepack`, `/f1`, `/flf2v` [docs-summary] |
| T5 | **Diffusion forcing** | Each token has its own noise level; generate the next chunk while the previous is partially denoised; condition on clean-ish past frames with a little noise | SkyReels-V2 DF [verified], MAGI-1 (per-chunk monotonically increasing noise, 4 chunks in flight) [verified] | MAGI on fal; SkyReels-V2 self-host only |
| T6 | **Causal AR + KV cache + attention sink (Self Forcing family)** | Train the model on its own rollouts; stream frames with a KV cache; keep the first frames as an attention sink so it never forgets the scene | Self-Forcing, CausVid, LongLive 1.0/2.0, Rolling Forcing, Helios (33-frame chunks) [verified] | None found on fal (self-host) |
| T7 | **First+last frame (FLF) / keyframe interpolation** | Give start and end images (or several keyframes at frame indices) and let the model fill the motion | Wan FLF2V (`fal-ai/wan-flf2v`), LTX-2 `ImageConditioningInput.guide(path, frame_idx, strength)` [verified], FramePack FLF2V, SkyReels-V2 `--end_image` [verified], Mora SEINE transitions [verified] | Yes |
| T8 | **Holistic multi-shot generation** | One diffusion pass renders several shots of a scene with per-shot captions and cut positions; inter-shot attention keeps identity | HoloCine (non-commercial) [verified]; LongLive 2.0 multi-shot sink [verified]; closed multi-shot APIs | Prompt *format* is reusable with hosted multi-shot models |
| T9 | **Entity memory agent** | LLM keeps text + reference images per character, object, location; composes memory images injected before each shot; routes scenes (keep / recall / new) | NVIDIA Agentic LongLive (Nov 2026) [verified] | Yes as a *pattern*: memory images become reference images for R2V / image-edit models |
| T10 | **Region retake** | Re-generate only `[start,end]` of an existing clip, keep the rest | LTX-2 `RetakePipeline` [verified] | Check fal for an LTX retake endpoint (not found in search) [docs-summary] |
| T11 | **Audio-driven long video** | Video length follows the audio; chunks chained by motion frames | Wan2.2-S2V (`--num_clip`, motion frames) [verified], InfiniteTalk (unlimited length dubbing) [verified], LongCat-Video-Avatar | fal `fal-ai/wan/v2.2-14b/speech-to-video`, `fal-ai/longcat-single-avatar/audio-to-video` [docs-summary] |

**Why chains drift.** Every chunk re-encodes the previous output, so small colour, sharpness and identity errors compound ("exposure bias"). The research answers are training-side (Self Forcing, error recycling in SVI, diffusion forcing with `addnoise_condition`) and are not available to us through hosted APIs. Our levers are: (a) give the model more context frames (T2), (b) re-anchor identity from clean reference images instead of from the last generated frame every N shots (T9), (c) colour-match at the seam (section 5.4), and (d) reject and regenerate bad chunks (section 7). [inferred]

---

## 2. Repo cards

Hardware numbers are from each README [verified] unless tagged.

### 2.1 FramePack / FramePack-F1 (lllyasviel)

- **What**: next-frame-section prediction on a 13B HunyuanVideo-based model; image-to-video that grows section by section. "FramePack compresses input contexts to a constant length so that the generation workload is invariant to video length." [verified README]
- **Technique**: frame context packing (history latents at 1x, 2x, 4x compression: `clean_latents`, `clean_latents_2x`, `clean_latents_4x` with 1/2/16 slots) and anti-drifting. The original variant generates sections **in reverse** (`latent_paddings = reversed(range(...))`) so every section is anchored to the input frame; F1 generates forward. Section length `latent_window_size = 9` latents = 33 pixel frames; total sections `= seconds*30 / (9*4)`. [verified `demo_gradio.py`, `demo_gradio_f1.py`]
- **Seam blending we can copy**: `soft_append_bcthw` cross-fades the overlapping pixel frames with linear weights `linspace(1, 0, overlap)` [verified `diffusers_helper/utils.py`]. This is exactly FFmpeg `xfade=transition=fade` over the overlap.
- **Hardware**: 6 GB VRAM minimum for 60 s @ 30 fps; RTX 4090 about 2.5 s per frame (1.5 s with TeaCache). TeaCache / sage-attention change results; the author recommends them only for drafts.
- **License**: code Apache-2.0 [verified]. Weights are fine-tuned from HunyuanVideo, so the Tencent Hunyuan community terms probably apply to them [inferred, legal check needed]. "FramePack-P1" (planned anti-drifting, history discretization) is announced but not released in the repo.
- **Access**: fal `fal-ai/framepack` (about $0.0333 per second), `fal-ai/framepack/f1`, `fal-ai/framepack/flf2v` [docs-summary]; Replicate `zsxkib/framepack` (A100, about $0.53/run, newer version caps at 10 s) [docs-summary]; ComfyUI via community wrappers [inferred].
- **Verdict**: useful as a cheap "keep this shot going" extender for single-subject shots (dance, walk, idle). Weak at multi-character, scene changes and fast camera moves (all prompts in the README are single-subject motion).

### 2.2 SkyReels-V2 (SkyworkAI) and SkyReels-V3

- **What**: "Infinite-length film generative model" with an autoregressive Diffusion-Forcing Transformer (DF) plus normal T2V/I2V models (1.3B, 5B planned, 14B; 540P and 720P). [verified]
- **Technique**: per-token noise levels; "can extend video generation indefinitely based on the last frames of the previous segment". Key parameters [verified README]:

| Param | Default / recommended | Meaning |
|---|---|---|
| `base_num_frames` | 97 (540P), 121 (720P) | frames per window |
| `overlap_history` | 17 | frames reused from the previous window |
| `addnoise_condition` | 20 (keep under 50) | noise added to the clean conditioning frames to smooth long generation |
| `ar_step` / `causal_block_size` | 0 (sync) or 5 / 5 (async) | async is slower but better instruction following |
| `num_frames` | 257 (10 s), 377 (15 s), 737 (30 s), 1457 (60 s) | total length |

  Video extension (`--video_path`) and start/end frame control (`--end_image`) landed May 2025.
- **Hardware**: 1.3B @ 540P about 14.7 GB peak; 14B @ 540P 43-51 GB peak.
- **License**: Skywork Community License, commercial use allowed under its terms [verified LICENSE.txt]. Plus a "do not deploy internet services without security review/filing" declaration aimed at China.
- **Access**: no V2 on fal or Replicate found (fal only has V1: `fal-ai/skyreels-i2v`, $0.30/video) [docs-summary]. SkyReels-V3 (Jan 29, 2026): unified in-context model for multi-subject reference-to-video, video extension and talking avatar; official API on apifree.ai [verified README].
- **Steal**: the parameter triplet (overlap 17 frames, small noise on the conditioning frames, window 97/121) is a good mental model for our own overlap budget.

### 2.3 MAGI-1 / MAGI-1.1 (Sand AI)

- **What**: autoregressive "world model" that denoises **24-frame chunks**; the next chunk starts when the previous reaches a certain denoising level; up to 4 chunks are processed concurrently; supports chunk-wise prompting for scene transitions and `v2v` continuation from a prefix video (`--mode v2v --prefix_video_path`). Transformer VAE (8x spatial, 4x temporal). [verified]
- **Hardware**: 24B needs 8x H100/H800 (distill+fp8: 4x H100 or 8x RTX 4090); 4.5B runs on one RTX 4090 (24 GB; 12 GB with `window_size=1` on distill+quant). MAGI-1.1 24B weights released 2026-06-17. [verified]
- **License**: Apache-2.0 [verified]. ComfyUI nodes ship in the repo (`comfyui/`).
- **Access**: fal `fal-ai/magi/extend-video` (prompt + `video_url`; about $0.80 per 4 s, about 9 min latency) and `fal-ai/magi-distilled/extend-video` (about $0.08 per extra second at 24 fps), `fal-ai/magi/image-to-video` [docs-summary].
- **Verdict**: the cheapest hosted multi-frame extender (distilled). Good candidate for the "keep going" loop when the shot should continue without a cut.

### 2.4 Self-Forcing (Adobe / UT Austin) and the causal-AR family

- **What**: trains an autoregressive video diffusion model by simulating inference (autoregressive rollout with KV cache) during training; "real-time, streaming video generation on a single RTX 4090". Built on CausVid and Wan2.1-T2V-1.3B; chunk-wise checkpoint trained with DMD. Works best with long detailed prompts (use an LLM to expand). [verified]
- **Hardware**: 24 GB GPU, 64 GB RAM. Training: 600 iterations, under 2 h on 64 H100.
- **License**: Apache-2.0 [verified].
- **ComfyUI**: core ComfyUI now has `EmptyARVideoLatent`, `SamplerARVideo` (`num_frame_per_block` 1 = framewise, 3 = chunkwise) and `ARVideoI2V` (seeds the KV cache with a start image) for "Causal Forcing, Self-Forcing" checkpoints [verified `comfy_extras/nodes_ar_video.py`].

### 2.5 LongLive family (NVIDIA / MIT)

| Project | Date | What it adds [verified README] |
|---|---|---|
| LongLive 1.0 | Sep 2025, ICLR 2026 | frame-level AR, **KV re-cache** at prompt switches (re-encode generated frames with the new prompt), frame sink + short-window attention, streaming long tuning; 1.3B; up to 240 s on one H100 (about 20.7 FPS, 24.8 FPS FP8 [docs-summary]); Jan 2026: KV-cache-relative RoPE for infinite length |
| LongLive 2.0 | May 2026 | NVFP4 training/inference infra, sequence parallel, **multi-shot attention sink**, multi-shot AR training, 45.7 FPS; LongLive-2.0-5B on Wan2.2-TI2V-5B; FP8 PTQ (Jul 2026) |
| LongLive-RAG | Jun 2026 | retrieval-augmented long video (separate repo `qixinhu11/LongLive-RAG`) |
| LongLive-Plug | Sep 2026 | distill CFG / few-step ability once as LoRAs, transfer to other models (Wan2.1-14B, Wan2.2-TI2V-5B, MiniMax-H3) |
| **Agentic LongLive** | Nov 24-25 2026 | asynchronous **LLM memory agent** beside a real-time generator; see 4.6 |

- **License**: Apache-2.0 code. **Access**: self-host only (no hosted endpoint found). Agentic LongLive full system needs 6x 80 GB GPUs (3 for generator, prefill, VAE; 3 for planner, checker/router, FLUX.2-klein) [verified].
- **Steal**: the KV re-cache idea maps to "when the prompt changes mid-shot, re-condition on the last frames with the new prompt" (an extend call with a new prompt). The memory-agent design is the most directly useful thing in this whole survey (section 4.6).

### 2.6 Rolling Forcing (Tencent ARC / NTU)

Real-time (16 FPS) multi-minute streaming on one GPU; rolling window of frames denoised jointly with mutual refinement plus an attention sink; Wan2.1-1.3B base. **License: academic use only, no commercial or production use** [verified LICENSE]. Read the paper for ideas; do not ship it.

### 2.7 StreamingT2V / StreamingSVD (Picsart)

Autoregressive long video with a conditional attention module (short-term memory), an appearance preservation module (long-term anchor) and randomized blending of overlapping chunks during enhancement (`--chunk_size 38 --overlap_size 12`); 60 GB VRAM default, 24 GB memory-optimized. Code MIT, but the README states that SVD / EMA-VFI / I2VGen-XL dependencies make it **non-commercial research only** [verified]. Historical; skip.

### 2.8 LTX-Video and LTX-2 (Lightricks)

- **What**: LTX-2.x is a joint audio+video DiT. Recommended model in the repo is **LTX-2.5** (22B transformer, Gemma-4-12B text encoder, about 66 GiB of downloads); LTX-2.3 is legacy. The old `LTX-Video` (0.9.x) repo is superseded. [verified]
- **Pipelines that matter to us** [verified `packages/ltx-pipelines/docs/pipelines.md`]:

| Pipeline | Use for |
|---|---|
| `DistilledPipeline` | fast T2V / I2V (8 + 4 steps) |
| `DFRPipeline` | production quality (keyframe slots + detailing IC-LoRA, optional 2x/4x fps) |
| `TI2VidTwoStagesPipeline` | **keyframe interpolation**: `ImageConditioningInput.guide(path, frame_idx, strength)` at any pixel frame; CLI `--image PATH FRAME_IDX STRENGTH guide` |
| `RetakePipeline` | **regenerate `[start_time, end_time]` of an existing video**, keep the rest; source frame count must be `8k+1` (97, 193, ...), resolution multiple of 32 |
| `A2VidPipelineTwoStage` | video driven by an input audio file |
| `DubItPipeline` | re-dub: new line, same speaker identity, matching lips |
| `ICLoraPipeline` | video-to-video |

- **Long-video windowing** (Distilled, TwoStages, ICLora, DubIt, A2Vid) [verified]: `--chunk-pixel-frames` (default **97**), `--chunk-carry-frames` (default **25**), `--chunk-blend-frames` (decoded seam cross-fade; default = full carry, `0` = hard cut). These are good default numbers for our own extend loop: about 4 s windows at 24 fps with about 1 s of carried context and a 1 s blend.
- **Conditioning rules** [verified `docs/conditioning.md`]: `ImageReplace` only at pixel frame 0 or `1 + 8k`; `ImageGuide` at any frame. Frame indices are pixel-space.
- **License**: code Apache-2.0. Models: **LTX-2.x Community License - free for entities under USD 10M annual revenue; at or above that a paid commercial licence is required** (`licensing@ltx.io`) [verified LICENSE-2_x section 2.1]. Applies when *we* self-host; hosted use is covered by the host's terms [inferred].
- **Access** [docs-summary]: `fal-ai/ltx-2/image-to-video` (Pro; 6/8/10 s, up to 2160p, audio on by default), `fal-ai/ltx-2/image-to-video/fast`, `fal-ai/ltx-2/extend-video`, `fal-ai/ltx-2-19b/extend-video` (inputs `prompt`, `video_url`, optional `extend_direction` forward/backward), `fal-ai/ltx-2-19b/distilled/extend-video` (example payload uses `num_context_frames: 25`, `end_image_strength`), `fal-ai/ltx-2.3/extend-video` (about $0.10/s), `fal-ai/ltx-2.3-quality/extend-video` (`num_frames`, forward or backward), `lightricks/ltx-2.5/image-to-video/fast`, `fal-ai/ltx-2.5/image-to-video/pro`. ComfyUI core has `LTXV*` nodes including generated keyframes (`nodes_lt_keyframes.py`) [verified].

### 2.9 Wan2.2 (Alibaba Wan team)

- **Models** [verified README]: T2V-A14B and I2V-A14B (MoE, high-noise and low-noise experts; single-GPU needs 80 GB), **TI2V-5B** (16x16x4 VAE, 720P @ 24 fps, runs on a 24 GB RTX 4090 with offload), **S2V-14B** (speech-to-video; "without `--num_clip` the video length follows the input audio"; optional `--pose_video`; CosyVoice TTS via `--enable_tts`), **Animate-14B** (character animation or replacement from a driving video + character image). First-last-frame is Wan2.1-FLF2V-14B-720P; in ComfyUI `WanFirstLastFrameToVideo` is used with Wan2.2 14B I2V (comfy.org workflow `video_wan2_2_14B_flf2v`) [docs-summary].
- **S2V chaining**: clips are chained internally with `motion_frames` taken from the previous clip [verified `wan/speech2video.py`]. Same T2 technique.
- **License**: Apache-2.0 [verified].
- **Access** [docs-summary]: fal `fal-ai/wan/v2.2-a14b/image-to-video` (+ `/turbo`, `/lora`), `fal-ai/wan/v2.2-a14b/video-to-video`, `fal-ai/wan/v2.2-5b/text-to-video` (+ `fast-wan`), `fal-ai/wan/v2.2-14b/speech-to-video`, `fal-ai/wan/v2.2-14b/animate/move`, `fal-ai/wan-flf2v` (Wan 2.1 FLF: `start_image_url`, `end_image_url`, `num_frames` 81). Replicate `wan-video/wan-2.2-s2v`, `wan-video/wan-2.2-animate-animation`, `lucataco/wan-2.2-first-last-frame`. Alibaba Model Studio `wan2.2-kf2v-flash` (first/last frame). LoRA training: `fal-ai/wan-22-trainer/t2v-a14b` and `/i2v-a14b` (zip of at least 10 images or clips with `.txt` captions, returns `.safetensors` for the `loras` array of `.../lora` endpoints).
- **ComfyUI core nodes** [verified `comfy_extras/nodes_wan.py`]: `WanImageToVideo`, `WanFirstLastFrameToVideo`, `WanVaceToVideo`, `WanSoundImageToVideo`, `WanSoundImageToVideoExtend`, `WanAnimateToVideo`, `WanAnimate2ToVideo`, `WanHuMoImageToVideo`, `WanInfiniteTalkToVideo`, `WanCameraImageToVideo`, `WanPhantomSubjectToVideo`, `WanTrackToVideo`.

### 2.10 HunyuanVideo-1.5 (Tencent)

- 8.3B DiT, 3D causal VAE (16x spatial, 4x temporal), SSTA sparse attention, 480p/720p plus a few-step super-resolution to 1080p; 480p I2V step-distilled model (8-12 steps, about 75 s end-to-end on an RTX 4090); minimum 14 GB VRAM with offloading; Diffusers and ComfyUI support [verified].
- **License**: Tencent Hunyuan Community License. **Territory excludes the EU, UK and South Korea**; licensees with more than 100M MAU must request a licence [verified LICENSE]. Matters if we self-host; check before serving EU users from self-hosted weights [inferred].
- **Access**: fal `fal-ai/hunyuan-video-v1.5/image-to-video` and `/text-to-video` (about $0.075/s) [docs-summary]. OmniWeaving (built on HY-1.5) adds keyframes-to-video and reference-to-video [verified README mention].

### 2.11 HoloCine (HKUST / Ant Group)

- **What**: one pass generates a whole **multi-shot scene** (default 241 frames = 15 s; "-l" variants for over 1 min announced) with consistent characters; Wan2.2-14B fine-tune with full or sparse inter-shot attention [verified].
- **Prompt format (steal this)** [verified README]:

```text
[global caption] The scene is set in ... [character1] is a ... [character2] is a ... This scene contains 5 shots.
[per shot caption] Medium shot of [character1] standing by a pillar ...
[shot cut] Close-up of [character2] watching her ...
[shot cut] ...
```

  plus `shot_cut_frames=[37, 73, 113, 169, 205]` (frame indices of the cuts) and a 512-token text-encoder limit.
- **License**: CC BY-NC-SA 4.0, academic research only [verified]. Do not ship; reuse the prompt structure for hosted multi-shot models and as our internal scene representation.

### 2.12 Helios (PKU-YuanGroup + ByteDance)

14B (Wan2.1-based per a Hugging Face card [docs-summary]) real-time long video: 19.5 FPS on one H100 for the distilled model, minute-scale output, AR **33 frames per chunk**, T2V/I2V/V2V/interactive; about 6 GB VRAM with group offloading; Diffusers, SGLang-Diffusion and vLLM-Omni support; TPAMI accepted 2026-11 [verified README]. **License: Apache-2.0** [verified LICENSE.txt]. The best current candidate if we ever self-host a "live" generator for the never-ending channel [inferred].

### 2.13 Stable Video Infinity (EPFL VITA)

LoRA fine-tunes of Wan 2.1 / 2.2 trained with **error recycling** so that the model learns to correct its own drift; 10-14 minute demos; per-clip prompts in the official ComfyUI workflow. Important detail: **SVI-Film conditions each new clip on the last 5 frames ("motion frames"), SVI-Tom on 1** [verified]. MIT license.

### 2.14 InfiniteTalk and LongCat (Meituan)

InfiniteTalk: unlimited-length audio-driven talking video and **sparse-frame video dubbing** (re-sync lips, head and body of an existing video to new audio), Wan2.1-I2V-14B-480P base, Apache-2.0 [verified]. Successor LongCat-Video-Avatar-1.5 (May 2026). Hosted: `fal-ai/longcat-single-avatar/audio-to-video`, `fal-ai/longcat-video/{text,image}-to-video/{480p,720p}` and `/distilled/...` (about $0.025 per generated second) [docs-summary].

### 2.15 Interactive world models (watch list)

Matrix-Game 4.0 (Skywork, Oct 2026, MIT): game engine handles physics and input, a causal few-step video model re-renders low-poly frames in real time (up to 67 FPS on an RTX 5080 at 864x480) [verified README]. Matrix-Game 3.0 (Mar 2026) is a streaming world model with long-horizon memory. Not needed for v1; relevant if we ever add "playable" scenes.

### 2.16 Character consistency in image space

| Repo | Technique | License | Use? |
|---|---|---|---|
| StoryDiffusion | Consistent self-attention across a batch of 3+ prompts (5-6 recommended), SD1.5/SDXL | Apache-2.0 [verified] | Idea only; modern edit models (FLUX Kontext, Nano Banana, Seedream edit) do this better via reference images [inferred] |
| ConsiStory (NVIDIA) | Training-free subject-driven shared attention | **NVIDIA License: non-commercial, research/evaluation only** [verified] | No |
| VideoGen-of-Thought | identity-preserving portrait tokens, 5-domain shot specs, boundary-aware latent reset | BSD-3 [verified] | Borrow the 5-domain spec and prompt coherence check (4.5) |

---

## 3. Hosted access matrix (for the provider adapters)

All IDs [docs-summary] unless noted; verify against fal's OpenAPI before use.

| Capability | fal endpoint ID | Other |
|---|---|---|
| Extend a clip with multi-frame context | `fal-ai/ltx-2-19b/extend-video`, `fal-ai/ltx-2-19b/distilled/extend-video`, `fal-ai/ltx-2/extend-video`, `fal-ai/ltx-2.3/extend-video`, `fal-ai/ltx-2.3-quality/extend-video`, `fal-ai/magi/extend-video`, `fal-ai/magi-distilled/extend-video`, `fal-ai/veo3.1/extend-video`, `fal-ai/veo3.1/fast/extend-video`, `minimax/h3-max/extend-video`, `xai/grok-imagine-video/extend-video` | SkyReels-V3 on apifree.ai |
| Long single-subject continuation | `fal-ai/framepack`, `fal-ai/framepack/f1` | Replicate `zsxkib/framepack` |
| First + last frame | `fal-ai/wan-flf2v`, `fal-ai/framepack/flf2v`, `fal-ai/pika/v2.2/pikaframes`, `blackforestlabs/flux-3/first-last-frame-to-video`, `blackforestlabs/flux-3/keyframes-to-video`, Veo 3.1 first-last-frame | Replicate `lucataco/wan-2.2-first-last-frame`; Alibaba `wan2.2-kf2v-flash` |
| Audio-driven (talking, singing) | `fal-ai/wan/v2.2-14b/speech-to-video`, `fal-ai/longcat-single-avatar/audio-to-video`, `fal-ai/ltx-2-19b/audio-to-video` | Replicate `wan-video/wan-2.2-s2v` |
| Motion transfer / character replacement | `fal-ai/wan/v2.2-14b/animate/move` | Replicate `wan-video/wan-2.2-animate-animation` |
| Video face / person swap | `fal-ai/pixverse/swap` (person, object, background) | Easel face-swap endpoints on fal are **deprecated since 2026-01-15** |
| Character / style LoRA training | `fal-ai/wan-22-trainer/t2v-a14b`, `fal-ai/wan-22-trainer/i2v-a14b`, `fal-ai/wan-22-image-trainer` | |
| Frame utilities | `fal-ai/ffmpeg-api/extract-frame` (first / middle / last via `frame_type`), `fal-ai/ffmpeg-api/merge-videos`, `fal-ai/ffmpeg-api/images-to-video`, `fal-ai/workflow-utilities/extract-nth-frame`, `fal-ai/amt-interpolation/frame-interpolation`, `fal-ai/film/video` | We do these locally with FFmpeg instead (free, faster, no upload) |
| Open-weights T2V/I2V | `fal-ai/hunyuan-video-v1.5/{text,image}-to-video`, `fal-ai/longcat-video/...`, `fal-ai/wan/v2.2-a14b/...`, `fal-ai/ltx-2*/...`, `fal-ai/magi/image-to-video` | |

Not hosted anywhere we found: SkyReels-V2 DF, Self-Forcing, LongLive, Rolling Forcing, Helios, HoloCine, SVI. These need our ComfyUI or custom GPU adapter.

---

## 4. Agentic filmmaking frameworks: how they split the work

### 4.1 Comparison

| Framework | Roles / stages | Models used | License | Borrow |
|---|---|---|---|---|
| **MovieAgent** (showlab, Mar 2025) | Screenwriter (synopsis to at most 20 sub-scripts, CoT) -> Script supervisor (yes/no + reason) -> Scene planner / director (scenes with characters, plot, emotional tone, visual style, key props, music and SFX, cinematography notes) -> Shot planner (shot list with per-character bounding boxes, <=15-word visual description, emotional enhancement, shot type, camera movement, per-character dialogue) [verified `movie_agent/system_prompts.py`] | GPT-4o, ROICtrl + ED-LoRA for characters, SVD / HunyuanVideo-I2V | no LICENSE file in repo [verified] - treat as all-rights-reserved | Hierarchical JSON (script -> scene -> shot) and the supervisor gate |
| **FilmAgent** (HITsz-TMG, 2025) | Director, screenwriter, actors, cinematographer in a Unity 3D sandbox; "Critique-Correct-Verify" and "Debate-Judge" collaboration [verified README] | GPT-4o, TTS, Unity | MIT | Critique-correct-verify loop between Director and Screenwriter |
| **VideoClaw** (same repo, Mar-Jun 2026) | Script planning -> character and scene design -> storyboard (segments, shots) -> reference/first-frame images -> video (first-frame, first+last frame, or reference mode) -> post-production; infinite episode continuation for short dramas; "Doctor" agent for failures [verified `video-claw/backend/prompts`] | default config: LLM/VLM `qwen3.5-plus`, images `doubao-seedream-5-0`, video `wan2.7-i2v` / `wan2.7-r2v`, Kling optional [verified `config.yaml.example`] | MIT | Segment rules, first-frame prompt rules, first-frame QA hard-fail list, staging-continuity checker, Doctor error taxonomy (4.4) |
| **ViMax** (HKUDS, paper Jun 2026, v1.2 Jul 2026) | Screenwriter, script planner/enhancer, character extractor + portrait generator, scene extractor, storyboard artist, **camera image generator (camera-position tree)**, reference image selector, **best image selector (VLM)**, global information planner, novel compressor; Idea2Video / Script2Video / Novel2Video; MCP server and Claude Code plugin [verified] | GPT Image 2, Seedance 2.0 Fast, Google Omni video, MiniMax chat (configurable) | MIT [verified] | `ShotDescription` schema with `variation_type` deciding I2V vs FLF; camera tree; best-of-N prompt |
| **Mora** (Lehigh, 2024) | Prompt selection / generation agent, T2I agent, I2I agent, I2V agent, video-connection agent (SEINE transition from last frame of A to first frame of B) [verified `mora/actions/generate_transition.py`] | SDXL, SVD, SEINE | repo has no top-level LICENSE in our clone [inferred: check] | Video-connection agent = our FLF transition |
| **VideoGen-of-Thought** (NeurIPS 2025 workshop) | One sentence -> N short shot descriptions -> 5-domain specs (Character, Background, Relation, Camera Pose, HDR lighting) -> identity portraits -> shots, with a completeness check and BERT similarity >= 0.85 between consecutive shot prompts [verified `scripts/dynamic_storyline_system.py`] | SDXL + IP-Adapter, FramePack as I2V option | BSD-3 | 5-domain shot spec + coherence check |
| **Agentic LongLive** (NVIDIA, Nov 2026) | Memory planner, painter (memory images), checker (VLM), scene router, generator [verified] | Qwen3-8B + GRPO LoRA planner, Qwen3.6-35B-A3B checker/router, FLUX.2-klein-4B painter, LongLive-2.0 / LongLive-H3 / FastH3-Omni generators | Apache-2.0 | Entity memory (4.6) |

### 4.2 Role map for our Director (one Claude call or tool per role)

| Our stage | Inspired by | Output (stored in Postgres) | Model |
|---|---|---|---|
| 1. Showrunner / Screenwriter | MovieAgent screenwriter, VideoClaw script, ViMax screenwriter | logline, episode beats, scenes with dialogue | Claude |
| 2. Script supervisor | MovieAgent `scriptsupervisor-sys`, FilmAgent critique-correct-verify | pass/fail + fixes | Claude (cheaper model OK) |
| 3. Casting + production design | Agentic LongLive `cast_split`, ViMax character portraits, VideoClaw character/setting | entity table: identity text, changeable facts, reference images (front, 3/4, plate) | Claude + image model |
| 4. Storyboard / shot list | ViMax storyboard artist, VideoClaw segment plan + design, MovieAgent shot plot | shots (schema 4.3) | Claude |
| 5. Continuity check (staging, 180-degree, screen direction) | VideoClaw `staging_continuity` | patches to shots | Claude |
| 6. Camera tree + keyframes | ViMax camera image generator, VideoClaw first frame | first/last keyframe images per shot, best-of-N | image model + Claude vision judge |
| 7. Generation | all | clip per shot (or per extend step) | video providers |
| 8. QA critic | VideoClaw eval prompts, ViMax best image selector, Agentic LongLive checker | verdict JSON | FFmpeg detectors + Claude vision |
| 9. Doctor | VideoClaw doctor | retry / rewrite / fallback decision | rules + Claude |
| 10. Sound | Wan S2V, LTX A2V, MovieAgent music/SFX notes | TTS lines, SFX, music cues | providers |
| 11. Editor | auto-editor, editly, section 8 | timeline JSON -> FFmpeg graph | TypeScript |
| 12. Memory update | Agentic LongLive planner | updated entity facts, location bank | Claude |

### 4.3 Shot schema to adopt (TypeScript)

Merged from ViMax `ShotDescription` [verified `interfaces/shot_description.py`], MovieAgent shot plot, VideoClaw segment design and HoloCine captions. Field names are ours.

```ts
export type ShotSize = "ECU" | "CU" | "MCU" | "MS" | "MLS" | "LS" | "ELS" | "OTS" | "INSERT" | "POV";
export type CameraMove = "static" | "pan_left" | "pan_right" | "tilt_up" | "tilt_down" | "dolly_in" | "dolly_out"
  | "truck_left" | "truck_right" | "crane_up" | "crane_down" | "handheld" | "orbit" | "zoom_in" | "zoom_out";

export interface ShotPlan {
  id: string;                       // stable id, e.g. "ep03_sc02_sh05"
  sceneId: string;
  locationId: string;               // entity id of the location (scene routing key)
  camSetupId: string;               // ViMax cam_idx: shots from the same setup reuse its keyframe
  parentCamSetupId?: string;        // ViMax camera tree: wider setup this one is derived from
  size: ShotSize;
  angle: "eye" | "high" | "low" | "overhead" | "dutch";
  move: CameraMove;
  lens?: "wide" | "normal" | "tele";
  durationSec: number;              // 2-10 typical; provider clamps apply
  characters: { entityId: string; screenSide: "left" | "center" | "right"; facing: "camera" | "left" | "right" | "away" }[];
  visual: string;                   // full description with <EntityId> tags (ViMax convention)
  firstFrame: string;               // static description of frame 0 (no motion verbs)
  lastFrame?: string;               // required when variation is "medium" | "large"
  variation: "small" | "medium" | "large"; // ViMax: medium/large -> generate last frame too and use FLF
  motion: string;                   // what moves, how, camera move
  dialogue?: { entityId: string; line: string; emotion: string; lipsVisible: boolean }[];
  sfx?: string[];
  musicCue?: string;
  transitionIn: "cut" | "continuous" | "match_cut" | "dissolve" | "fade_in" | "j_cut" | "l_cut";
  continuityFrom?: string;          // previous shot id when transitionIn === "continuous"
}
```

### 4.4 Prompt patterns worth copying (paraphrased, not verbatim)

**First-frame prompt rules** (VideoClaw `prompts/reference/first_frame_en.txt` [verified]):

- The keyframe must be a *static* state at the start of the segment, never the action or the instant an action starts. Ban "about to", "starting to", "preparing to", "in the middle of".
- State who is visible, where each person stands, pose (standing, sitting, leaning), body orientation, gaze direction, relationship (facing each other across a table, avoiding eye contact).
- State contact with objects explicitly ("sitting on the chair", "standing beside the table") to avoid bodies intersecting tables, walls or chairs.
- Keep wardrobe, hair, age from the character sheet; keep location layout and light; include shot size, angle, composition; no text, watermark, subtitles or UI.

**First-frame QA hard failures** (VideoClaw `eval_first_frame_zh.txt` [verified], translated): wrong number of main characters; main character unrecognizable or badly cropped; character inconsistent with the asset (sex, age range, core outfit, core hairstyle); wrong location; starting state or relationship completely wrong; unusable framing (subject off-frame, heavy tilt); **body intersecting or floating against furniture, doors, walls, vehicles or props**; any text, watermark, label or UI; severe blur, over/under-exposure or distortion. Rules: any hard failure means reject and score at most 6; otherwise accept if score >= 7 of 10. Soft dimensions (score only): starting pose and emotion, blocking and eyelines, outfit consistency, location consistency, shot language, i2v usability, lighting mood, image quality. On reject, return a corrected prompt that keeps the character's core look.

**Staging continuity checker** (VideoClaw `staging_continuity_zh.txt` [verified], translated): within one scene, a character's relative position, facing and relation to tables, chairs, doors and walls must not change unless an explicit move happens; after "walks to the door" the next shot has them near the door; in dialogue or confrontation, left/right relationships must not jump (this is the 180-degree rule in plain words); the first shot of each segment must be a medium or wide eye-level shot showing everyone; interior/exterior must match the scene; output only patches to shot text, never change plot or dialogue.

**Segment planning rules** (VideoClaw `segment_plan_zh.txt` [verified]): split at every scene change; an entrance starts a new segment; aim for 5-15 s per generated segment (shorter allowed at hard boundaries, padded to 5 s); every action/line unit covered exactly once, in order.

**Best-of-N keyframe selection** (ViMax `best_image_selector.py` [verified]): judge candidates against reference images and the target description on (1) character consistency (gender, ethnicity, age, face, body, outfit, hairstyle), (2) spatial consistency (who is left/right, layout, perspective), (3) description accuracy; prefer images without white borders, black bars or framing; return only `{best_image_index, reason}`.

**Doctor / failure triage** (VideoClaw `doctor/diagnose_zh.txt` [verified]): classify each provider error into `prompt_safety`, `prompt_too_long`, `prompt_format` (fix by rewriting the prompt and retrying) versus missing asset, unsupported capability, auth/config, network timeout, provider outage, unknown (do not rewrite; retry with backoff or fail over). We should map this onto our job queue's retry policy.

**Cast split** (Agentic LongLive `CAST_SPLIT_SYSTEM` [verified]): split every character card into an immutable `identity` (name, age, sex, face, skin, build, eye colour, hair colour/texture, species, fur pattern) and changeable `facts` (`facial_hair`, `glasses`, `clothing`, `headwear`, `hairstyle`, `jewellery`, `bag`, `carried_items`, make-up, stains). A regex guard rejects identities that mention clothing or accessories.

### 4.5 VGoT completeness and coherence check

Each shot prompt must contain five labelled parts: `Character:`, `Background:`, `Relation:`, `Camera Pose:`, `HDR Description:` (lighting/atmosphere). A prompt is re-generated if any part is missing, or if its embedding similarity to the previous shot falls below tau = 0.85 (BERT features) when the shots should be continuous [verified `scripts/dynamic_storyline_system.py`]. Cheap to replicate with Claude itself (ask for a structured object, not free text) [inferred].

### 4.6 Entity memory, adapted from Agentic LongLive

How it works upstream [verified `Agentic-LongLive/agentic_longlive/agent/prompts.py`, `router.py`, README]:

- **Entities**: every recurring character, object and location has an id, kind, immutable description, and **facts** `{attr, value, persistent, source: "explicit" | "inferred"}`. Persistent facts (clothing, stains, damage, wet/dirty, assembly stage, placement of an object) are drawn into memory images; momentary facts (pose, action, gaze, expression, what is held now, framing) are not. New values overwrite old ones under the same attribute; `revoke` only for facts that no longer apply.
- **Memory images**: `G` (long-term: protagonists and key objects in their current state, on a **neutral light-grey studio backdrop** so no location leaks into later shots) and `M` (short-term: the current location as an empty plate plus the entities likely to matter, neutral poses). Entity reference views: characters `front` full body and `side` three-quarter; objects front and three-quarter product views; locations `plate` (empty establishing view, no people).
- **State changes are drawn as edits**: when a fact changes (beard shaved, new outfit), they re-draw by *editing* the last reference image with explicit `change X from "old" to "new"` instructions, because the image model copies the old state from references if you only give a full description.
- **Checker**: a VLM verifies each memory image: identity vs references, required persistent state (`state_ok`), composition, defects (extra limbs, melted objects, text, collage borders); output `{"pass", "score" 0-10, "state_ok", "issues"}`; a state error caps the score at 4.
- **Scene router**: when the next shot prompt arrives, one constrained LLM call answers with the name of a known location or `NEW`: keep (same place as previous shot), recall (return to an earlier place: re-inject the newest `M` drawn there), drop (new place: inject only `G`). Judge by the physical setting the camera shows, not by which characters are mentioned. A failed call behaves as keep.
- **Asynchrony**: memory for shot *i* is built while shot *i-1* is rendering, so the generator never waits; only routing is on the critical path.

How we use it with hosted models [inferred]:

1. Keep the same entity table in Postgres (`entity`, `entity_fact`, `entity_image` with `view` and `version`).
2. "Memory image" = the **reference image set** we pass to reference-to-video models or to the image-edit model that makes each shot's first frame. Pass `G`-style character sheets (neutral backdrop) plus the location plate for the routed location.
3. Re-anchor: every new scene, and at least every N extend steps (start with N = 3), build the next keyframe from references (image-edit model + memory images) rather than from the last generated frame, to stop identity drift.
4. Run the memory planner and painter for shot *i+1* in parallel with rendering shot *i* (our job graph allows that).
5. Use Claude for planner, checker and router; prompt shapes above.

---

## 5. Pipeline techniques for the Director (hosted APIs)

### 5.0 The loop

```text
prompt
  -> Screenwriter (episode beats, scenes, dialogue)  -> Supervisor gate
  -> Casting/design (entities, identity/facts, reference sheets, location plates)  -> image QA
  -> Storyboard (ShotPlan[] per scene)  -> Continuity check patches
  -> for each shot (parallel where independent, sequential where continuityFrom is set):
       keyframes: first (and last if variation != small), best-of-N + VLM judge
       generate:  per transitionIn mode (table 5.1)
       QA: L0 probe -> L1 FFmpeg detectors -> L3 Claude critic  (retry / rewrite / fallback)
       memory update (async)
  -> Sound: TTS per line (word timestamps), SFX, music cue
  -> Editor: timeline JSON -> FFmpeg render (xfade, J/L cuts, ducking, loudnorm, subtitles)
  -> Publish: MP4 + append episode segments to the live EVENT playlist
  -> next episode: summarize story-so-far + memory -> Screenwriter (continuation)
```

### 5.1 Pick the continuity primitive per shot boundary

| Boundary type (`transitionIn`) | Generation primitive | Seam handling |
|---|---|---|
| `cut` to a new setup | new keyframe from references (image edit / T2I) -> I2V or R2V | hard cut; colour match to scene look |
| `cut` back to a setup already used (shot / reverse shot) | **reuse that setup's approved keyframe** (camera tree) as start image | hard cut |
| `continuous` (same take continues) | **extend-video** on the previous clip (multi-frame context); fallback: last-frame I2V | trim overlap or warm-up frames; short cross-fade if needed |
| `match_cut` / `dissolve` between two shots | FLF: last frame of A and first keyframe of B -> FLF endpoint; or plain `xfade` | use generated bridge clip, or `xfade=fade/dissolve` |
| `j_cut` / `l_cut` | normal generation | audio offset on the timeline (8.4) |
| `fade_in` / chapter title | none | `xfade=fadeblack` or `fade` filter |

### 5.2 Last-frame chaining (T1) - recipe and caveats

```ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);

/** Grab the final decoded frame. `-sseof` seeks relative to the end; `-update 1` keeps overwriting
 *  one image so the last frame wins. Verified pixel-identical (SSIM 1.0) to select=eq(n,N-1). */
export async function extractLastFrame(input: string, outPng: string, tailSec = 0.5) {
  await run("ffmpeg", ["-v", "error", "-y", "-sseof", `-${tailSec}`, "-i", input, "-update", "1", outPng]);
}
```

[verified on FFmpeg 6.1.1, 96-frame test clip]. Caveats and fixes:

- **Motion reset**: one frame carries no velocity. The next clip often starts static, then accelerates, so the seam "hiccups". Mitigation: (a) use an extend endpoint (multi-frame) when the shot is meant to be continuous; (b) restate the ongoing motion in the next prompt ("continues walking left at the same pace, camera keeps tracking"); (c) drop the first 4-8 frames of the new clip (`trim=start_frame=6,setpts=PTS-STARTPTS` [verified]) and cross-fade 4-8 frames [inferred].
- **Generation loss**: the last frame is often the blurriest (motion blur, VAE decode at the tail). Before re-using it: take the sharpest of the last 3-5 frames, optionally upscale/denoise it with an image model, and re-anchor identity from references every few hops (4.6). [inferred]
- **Colour creep** compounds across hops; apply the 5.4 colour match to each new clip against the scene's look reference, not against the previous clip only. [inferred]
- Use PNG for the hand-off frame; most providers accept a URL, so upload to our storage and pass a signed URL.

### 5.3 Overlap trimming and seam blending (T3)

Upstream evidence: FramePack linear cross-fades `latent_window_size*4-3 = 33` overlapping frames; LTX-2 carries 25 frames and blends the decoded seam; SkyReels-V2 overlaps 17 frames [all verified]. With hosted extend endpoints the returned video usually *includes* the input frames or starts exactly after them; check per endpoint and normalise to "new frames only" before editing [inferred; check each fal schema].

When two clips overlap in content (for example our own re-generation of the last second), blend in FFmpeg:

```text
[a][b]xfade=transition=fade:duration=<overlapSec>:offset=<durA - overlapSec>
```

For N clips with per-seam transition durations `T_i`, the offset of the i-th `xfade` (i >= 1) is

```text
offset_i = (d_0 + d_1 + ... + d_{i-1}) - (T_1 + ... + T_i)
```

Verified with three 4 s clips and T = 0.5 s: offsets 3.5 and 7.0, output 11.0 s (section 8.2 has the generator).

### 5.4 Colour / exposure matching between shots (verified on synthetic footage)

Reinhard-style statistics transfer per YUV plane: measure mean and spread of the source and reference with `signalstats`, then remap with `lutyuv`. Spread = `HIGH - LOW` (signalstats 90th minus 10th percentile), which is robust to highlights [verified fields `YAVG, YLOW, YHIGH, UAVG, ULOW, UHIGH, VAVG, VLOW, VHIGH`].

```bash
# 1) stats (sample every 6th frame); average the per-frame values in Node
ffprobe -v error -f lavfi -i "movie=shot.mp4,select='not(mod(n\,6))',signalstats" \
  -show_entries frame_tags=lavfi.signalstats.YAVG,lavfi.signalstats.YLOW,lavfi.signalstats.YHIGH,lavfi.signalstats.UAVG,lavfi.signalstats.ULOW,lavfi.signalstats.UHIGH,lavfi.signalstats.VAVG,lavfi.signalstats.VLOW,lavfi.signalstats.VHIGH -of json
# 2) apply  y' = (y - mS) * k + mR,  k = spreadR / spreadS (clamped 0.5..2), same for u and v
ffmpeg -i shot.mp4 -vf "lutyuv=y='clip((val-104.880)*1.3413+125.040\,16\,235)':u='clip((val-131.270)*1.1789+128.530\,16\,240)':v='clip((val-127.890)*1.1789+126.060\,16\,240)'" out.mp4
```

In our test (a clip graded darker and warmer with `eq` + `colorbalance`), SSIM to the original rose from 0.928 to 0.963 and the means landed within 1-2 code values [verified]. TypeScript builder with a strength knob:

```ts
type Stats = Record<"YAVG"|"YLOW"|"YHIGH"|"UAVG"|"ULOW"|"UHIGH"|"VAVG"|"VLOW"|"VHIGH", number>;

export function colorMatchFilter(src: Stats, ref: Stats, strength = 0.6): string {
  const term = (p: "Y" | "U" | "V", lo: number, hi: number) => {
    const mS = src[`${p}AVG`], mR = ref[`${p}AVG`];
    const sS = Math.max(src[`${p}HIGH`] - src[`${p}LOW`], 1), sR = Math.max(ref[`${p}HIGH`] - ref[`${p}LOW`], 1);
    const k = Math.min(Math.max(sR / sS, 0.5), 2);
    // blend the corrected value with the original by `strength`
    return `clip(val+${strength}*((val-${mS.toFixed(3)})*${k.toFixed(4)}+${mR.toFixed(3)}-val)\\,${lo}\\,${hi})`;
  };
  return `lutyuv=y='${term("Y", 16, 235)}':u='${term("U", 16, 240)}':v='${term("V", 16, 240)}'`;
}
```

Rules [inferred]: match only shots of the same scene/location and time of day (the scene router knows); compute reference stats from the scene's first approved shot, not from the previous clip (prevents creep); use the last 1 s of the outgoing and first 1 s of the incoming shot when matching a continuous seam; keep strength 0.5-0.7 so legitimate lighting changes survive. Alternatives in FFmpeg 6.1 [verified available]: `colorbalance`, `colortemperature`, `eq`, `curves`, `lut3d`/`haldclut` (if we later generate a .cube LUT in Node), `deflicker` (temporal luminance smoothing). ComfyUI core also has a `VideoDeflicker` node (Bonneel et al. 2015, optical-flow guided) [verified].

### 5.5 Character identity: the stack, cheapest first [inferred ordering]

1. **Character bible**: identity text frozen per character (cast split, 4.4) and repeated verbatim in every prompt; facts injected per scene.
2. **Reference sheet images**: generate once (front full body, 3/4, close-up face on neutral grey backdrop), QA them, and reuse as references for every keyframe edit and for reference-to-video endpoints.
3. **Keyframes by image editing**, not text-to-image: start each shot's first frame from the reference sheet + location plate via an edit/compose model; this is where identity is won or lost.
4. **Best-of-N keyframes** (N = 2-4) judged by Claude vision with the ViMax criteria plus a face-embedding score (7.3).
5. **Reference-to-video** endpoints for shots that need it (closed models; see the provider research doc).
6. **LoRA** for recurring stars of a long-running series: `fal-ai/wan-22-trainer/i2v-a14b` on 10+ curated shots, then use the `.../lora` endpoints [docs-summary]. Costly; only for "continuous channel" characters.
7. **Face/person swap pass** as a repair step on otherwise good clips: `fal-ai/pixverse/swap` [docs-summary]; quality and consent policy to be checked.
8. **Re-dub / lip re-sync** when dialogue changes: LTX-2 DubIt, InfiniteTalk, or a lipsync endpoint (see provider doc).

### 5.6 Coverage with a camera tree (ViMax)

ViMax groups shots by camera setup and asks the LLM for a "camera position tree" where a parent setup's frame contains the child's content (wide two-shot is the parent of each over-the-shoulder; medium is the parent of the close-up). Rules from its prompt [verified `agents/camera_image_generator.py`]: prefer a larger shot size as parent, adjacent sizes as close as possible (no wide-to-close-up jump unless there is no alternative), the parent's shot index close to the child's first shot, acyclic, exactly one root, the first camera is the root, a reverse shot may use its counterpart as parent, and list which elements the child loses relative to the parent.

Practical use [inferred]: render the scene's **master keyframe first**, then derive every child setup's first frame by editing the parent frame ("tighter framing on <Alice>, same room, same lighting, she is on frame left facing right"). Every shot from the same setup re-uses that setup's keyframe. This gives consistent geography, lighting and blocking across coverage, which is what makes AI cuts look edited instead of random.

---

## 6. Shot planning heuristics (put these in the Storyboard prompt)

From film grammar, encoded so a checker can verify them [inferred unless tagged]:

- **Sizes** (`ShotSize`): ELS/LS establish geography; MS/MLS for action and blocking; MCU/CU for dialogue and emotion; ECU and INSERT for details; OTS for dialogue coverage; POV for subjective moments.
- **Open a scene wide**: first shot of a scene (or a segment) is LS or MS at eye level showing everyone (VideoClaw rule [verified]). Re-establish after a location change or a long run of close-ups.
- **Coverage pattern for dialogue**: master (two-shot) -> OTS A / OTS B -> CU A / CU B -> reaction shots -> back to master for the exit. Cut on dialogue lines or reactions, not mid-word.
- **180-degree rule**: per scene, store the axis (the line between the two main characters) and each character's screen side. Every shot keeps A on the left and B on the right unless a shot shows the camera crossing (a dolly across or a neutral head-on shot). The continuity checker verifies `characters[].screenSide` against the scene's axis.
- **Screen direction**: a character exiting frame right enters the next shot from frame left; travelling characters keep their direction across shots.
- **Eyelines**: in singles, A looks screen-right toward B, B looks screen-left toward A.
- **30-degree / size-change rule**: consecutive shots of the same subject must change angle by at least 30 degrees or size by at least two steps (MS -> CU), otherwise it reads as a jump cut.
- **Shot length**: 2-4 s for action and trailers, 4-8 s for dialogue, longer holds for establishing and emotional beats. Generate a little longer (+0.5-1 s handles) than the edit needs so the editor can trim and cross-fade.
- **Motion in prompts**: one primary motion per shot, one camera move per shot; describe the end state for shots with medium/large variation (then generate the last frame and use FLF, as ViMax does).
- **Multi-shot prompt** for hosted multi-shot models: HoloCine-style global caption + per-shot captions + explicit cut times (2.11).

---

## 7. Automatic evaluation of shots

### 7.1 Layers

| Layer | Cost | Checks | Action on fail |
|---|---|---|---|
| L0 probe | ms | `ffprobe` duration, fps, resolution, has video/audio, codec | regenerate (provider error) |
| L1 FFmpeg detectors | about 1 s per clip | black frames, frozen frames, unwanted hard cuts inside a "single take", flicker, almost no motion | regenerate with same prompt, new seed |
| L2 embeddings (optional v1.5) | GPU or hosted | identity similarity of faces to the reference sheet; subject consistency across frames (VBench) | regenerate keyframe or clip |
| L3 Claude vision critic | 1 call per clip | prompt adherence, identity, continuity with the previous shot, artifacts (hands, faces, text), hard-fail list | rewrite prompt and regenerate; after K tries fall back to another model |
| L4 sequence QA | per scene | screen direction, 180-degree, colour continuity, pacing | patch the plan or re-edit |

### 7.2 L1 detectors (all verified on FFmpeg 6.1.1)

```bash
# black + frozen frames (prints black_start/black_end and lavfi.freezedetect.freeze_start/duration)
ffmpeg -i clip.mp4 -vf "blackdetect=d=0.3:pix_th=0.10,freezedetect=n=0.003:d=0.5" -an -f null - 2>&1
# hard cuts inside a clip that should be one take (scdet prints lavfi.scd.score/time; threshold 0-100, default 10)
ffmpeg -i clip.mp4 -vf "scdet=threshold=10" -an -f null - 2>&1 | grep lavfi.scd
# alternative: select scene score > 0.3 and print metadata
ffmpeg -i clip.mp4 -vf "select='gt(scene,0.3)',metadata=print:file=-" -an -f null -
# flicker / motion amount: per-frame YAVG and YDIF (mean abs difference to previous frame)
ffprobe -v error -f lavfi -i "movie=clip.mp4,signalstats" -show_entries frame_tags=lavfi.signalstats.YAVG,lavfi.signalstats.YDIF -of csv=p=0
```

On a concatenation of three 4 s clips, `scdet` reported cuts at 4.021 s and 8.021 s (scores about 28) and `select` gave scene scores about 0.71 at the same times [verified]. Starting thresholds [inferred, tune on real outputs]: reject if any black run > 0.3 s not requested by the plan; reject if a freeze > 0.5 s (unless the shot is meant to be static); reject a "single take" shot with any `scdet` score > 20; flag flicker if the stdev of frame-to-frame YAVG deltas is > 3 code values; flag "no motion" if mean YDIF < 0.5 when the plan asks for motion.

### 7.3 L2 similarity metrics

- **VBench subject consistency** [verified `vbench/subject_consistency.py`]: DINO ViT-B/16 features `f_i`, L2-normalised; for each frame i >= 1, `s_i = (max(0, cos(f_{i-1}, f_i)) + max(0, cos(f_0, f_i))) / 2`; score = mean of `s_i`. Background consistency uses CLIP features the same way. Temporal flickering = `(255 - mean MAE between adjacent frames) / 255` on static videos [verified `vbench/temporal_flickering.py`]. VBench-Long splits long videos with PySceneDetect first and adds a slow-fast branch for long-range consistency [verified].
- **Identity**: face embeddings (ArcFace-style) of the clip's best face crops vs the character sheet; cosine similarity thresholds must be tuned per embedding model [inferred]. Node options without Python: `@vladmandic/human` (MIT, v3.3.6, face detection + description embeddings) or `@huggingface/transformers` (Apache-2.0, v4.3.2) with an ONNX DINOv2/CLIP model for frame embeddings; model ids need checking [docs-summary: npm metadata only, not executed]. A hosted embedding endpoint is the simpler v1.5 path.
- Use embeddings as a **gate before** the expensive Claude call, and as a tie-breaker in best-of-N.

### 7.4 L3 Claude vision critic

Input: the shot plan, the previous shot's last frame, the character reference images, and 4-8 frames sampled from the candidate clip (first, last, and evenly spaced; extract with `fps=` or `select`). Ask for a strict JSON verdict.

```ts
import Anthropic from "@anthropic-ai/sdk";
import { readFile } from "node:fs/promises";

const client = new Anthropic();

const VERDICT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["accept", "score", "hard_failures", "issues", "identity_ok", "continuity_ok", "suggested_prompt"],
  properties: {
    accept: { type: "boolean" },
    score: { type: "number" },                       // 0-10
    hard_failures: { type: "array", items: { type: "string" } },
    issues: { type: "array", items: { type: "string" } },
    identity_ok: { type: "boolean" },
    continuity_ok: { type: "boolean" },
    suggested_prompt: { type: "string" },            // empty when accept = true
  },
} as const;

async function img(path: string) {
  return { type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data: (await readFile(path)).toString("base64") } };
}

export async function critiqueShot(shotPlanJson: string, refPaths: string[], prevLastFrame: string | null, framePaths: string[]) {
  const content = [
    { type: "text" as const, text: "Reference images of the characters and location follow." },
    ...(await Promise.all(refPaths.map(img))),
    ...(prevLastFrame ? [{ type: "text" as const, text: "Last frame of the previous shot:" }, await img(prevLastFrame)] : []),
    { type: "text" as const, text: `Frames sampled in order from the candidate clip (${framePaths.length}):` },
    ...(await Promise.all(framePaths.map(img))),
    { type: "text" as const, text: `Shot plan:\n${shotPlanJson}\nReturn the verdict.` },
  ];
  const res = await client.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 4000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: CRITIC_SYSTEM, // hard-fail list from section 4.4 + continuity rules from section 6
    output_config: { effort: "medium", format: { type: "json_schema", schema: VERDICT_SCHEMA } },
    messages: [{ role: "user", content }],
  });
  if (res.stop_reason === "refusal") return null;         // treat as "needs human" or regenerate
  const text = res.content.find((b) => b.type === "text");
  return text ? JSON.parse(text.text) : null;
}
```

Notes: shapes follow the Anthropic TypeScript SDK docs bundled with Claude Code (image blocks with base64 sources, `output_config.format` JSON schema, server-side `fallbacks: "default"` under beta `server-side-fallback-2026-07-01`) [docs-summary]; the combination of `fallbacks` and `output_config.format` on the beta endpoint was not tested here, so verify in the Director implementation. Keep the system prompt and reference images byte-stable at the front of the request so prompt caching works across the many critic calls of one episode [docs-summary]. Downscale frames to about 768 px on the long side before encoding to keep token cost down [inferred].

`CRITIC_SYSTEM` content (paraphrase VideoClaw + ViMax + continuity rules): hard failures (wrong character count, unrecognizable or inconsistent character vs references, wrong location, body intersecting objects, extra/missing limbs, melting faces/hands, text or watermark, hard cut inside a single-take shot, black or frozen frames, severe blur), soft scores (prompt adherence, motion quality, identity, continuity with previous shot including screen side and eyeline, lighting/colour continuity, composition), acceptance rule (no hard failures and score >= 7), and "if rejecting, rewrite the prompt keeping the character's identity text unchanged".

### 7.5 Decision policy [inferred]

```text
attempt 1: generate (model A)
  L0/L1 fail      -> retry same prompt, new seed (max 2)
  L3 reject       -> regenerate with critic.suggested_prompt (max 2)
  still failing   -> switch to fallback model B with the same keyframes
  still failing   -> mark shot "needs_review"; editor substitutes: hold previous frame (tpad), use the keyframe with a slow push-in (zoompan), or cut the shot if the beat allows
provider errors -> Doctor taxonomy (4.4): safety/too long/format => rewrite; timeout/outage => backoff + other provider
budget guard    -> stop retries when the episode's credit budget is reached
```

---

## Part B - Automatic editing

## 8. Editing toolchain

### 8.1 What to use

| Tool | What it is | License | Verdict for us |
|---|---|---|---|
| **FFmpeg 6.1** (system) | everything below | LGPL/GPL build | **Core renderer.** Spawn with argument arrays; build filter graphs in TS |
| auto-editor (WyattBlue) | CLI that cuts silence / no-motion (`--edit audio:threshold=0.04` default, `--edit motion:...`, `--margin 0.2s`), transitions under Premiere names (`--transition dissolve:1sec`, default min-cut 1 s), `--audio-normalize ebu:i=-16`, exports Premiere/Resolve/FCP/Shotcut/Kdenlive/EDL/OTIO and its own `v1`/`v2`/`v3` JSON timelines [verified docs]; **now written in Nim** (no longer Python) | Unlicense (public domain) [verified] | Optional sidecar binary for "trim silence from uploaded footage". Copy its **v1 timeline** idea (`{version:"1", source, timebase:"30/1", chunks:[[start,end,speed],...]}`, speed 0 or 99999 = cut) for simple per-source cut lists |
| editly (mifi) | declarative JSON5 NLE on Node + FFmpeg; gl-transitions; titles; audio tracks with `mixVolume`, `audioNorm` | MIT; repo 0.15.0-rc.1, npm 0.14.2 (Jan 2025) [verified] | **Do not depend on it**: needs native `gl` (headless-gl), `canvas`, `fabric`; renders frames in JS (slow for long videos); its "ducking" is just `amix` weights + `dynaudnorm` [verified `src/audio.ts`]. Borrow the spec shape and the gl-transitions catalogue idea |
| PySceneDetect | cut detection: content (threshold 27, min 15 frames), adaptive (3.0), threshold (fades), histogram, hash, **TransNetV2** (neural) | BSD-3; v0.7.3, 2026-11-08 [verified] | Python. In the Node worker use FFmpeg `scdet` / `select=gt(scene,x)` (7.2). Use PySceneDetect only if we add a Python sidecar for user uploads |
| fluent-ffmpeg | Node wrapper | MIT, **deprecated on npm** ("Package no longer supported") [verified] | Do not use; `child_process.spawn/execFile` with arrays |
| ffmpeg-static | bundled binaries | GPL-3.0-or-later [verified npm] | Not needed (Docker image ships FFmpeg 6.1) |
| @ffmpeg/ffmpeg (ffmpeg.wasm) | FFmpeg in the browser | MIT, 0.12.15 | Only for tiny client-side previews, never final renders [inferred] |
| Remotion | React-based video rendering | source-available, company licence needed (section 11) | Not for v1 |

### 8.2 Render pipeline [inferred design, recipes verified]

1. **Normalize every clip at ingest** to one mezzanine format: 1920x1080 (or the project aspect), 24 fps CFR, `yuv420p`, H.264 high, AAC 48 kHz stereo (insert silence when a clip has no audio). After this, hard-cut scenes can be joined with the concat demuxer and `-c copy` [verified: `-f concat -safe 0 -i list.txt -c copy`].
2. **Per scene**: one filter graph (xfade/acrossfade, colour match, overlays); audio comes from the timeline mixer, not from clip audio, unless the provider generated sync sound we want to keep.
3. **Audio master**: dialogue (with J/L placement), SFX, music (ducked), then two-pass loudnorm.
4. **Subtitles**: sidecar WebVTT for players; ASS burn-in only for social exports.
5. **Package**: MP4 (faststart) + HLS segments for the live channel.

TypeScript generator for an N-clip transition chain [verified: the same code, types stripped, produced an 11.000 s output from three 4 s clips, including a clip without audio]:

```ts
export type XfadeName =
  | "fade" | "fadeblack" | "fadewhite" | "fadegrays" | "fadefast" | "fadeslow" | "dissolve" | "distance"
  | "wipeleft" | "wiperight" | "wipeup" | "wipedown" | "wipetl" | "wipetr" | "wipebl" | "wipebr"
  | "slideleft" | "slideright" | "slideup" | "slidedown" | "smoothleft" | "smoothright" | "smoothup" | "smoothdown"
  | "coverleft" | "coverright" | "coverup" | "coverdown" | "revealleft" | "revealright" | "revealup" | "revealdown"
  | "circlecrop" | "rectcrop" | "circleopen" | "circleclose" | "vertopen" | "vertclose" | "horzopen" | "horzclose"
  | "radial" | "pixelize" | "diagtl" | "diagtr" | "diagbl" | "diagbr" | "hlslice" | "hrslice" | "vuslice" | "vdslice"
  | "hblur" | "squeezeh" | "squeezev" | "zoomin" | "hlwind" | "hrwind" | "vuwind" | "vdwind";

export interface RenderClip { duration: number; hasAudio: boolean } // input i = clips[i]
export interface Seam { name: XfadeName; duration: number }          // between clip i-1 and i

export function buildXfadeGraph(clips: RenderClip[], seams: Seam[], o = { fps: 24, w: 1920, h: 1080 }) {
  if (seams.length !== clips.length - 1) throw new Error("need clips.length - 1 seams");
  const f: string[] = [];
  clips.forEach((c, i) => {
    f.push(`[${i}:v]fps=${o.fps},scale=${o.w}:${o.h}:force_original_aspect_ratio=decrease,` +
      `pad=${o.w}:${o.h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p,settb=AVTB,setpts=PTS-STARTPTS[v${i}]`);
    f.push(c.hasAudio
      ? `[${i}:a]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[a${i}]`
      : `anullsrc=r=48000:cl=stereo,atrim=0:${c.duration},asetpts=PTS-STARTPTS[a${i}]`);
  });
  let v = "v0", a = "a0", elapsed = clips[0].duration, overlap = 0;
  for (let i = 1; i < clips.length; i++) {
    const d = Math.max(0.04, Math.min(seams[i - 1].duration, Math.min(clips[i - 1].duration, clips[i].duration) - 0.05));
    overlap += d;
    const offset = elapsed - overlap; // sum(d_0..d_{i-1}) - sum(T_1..T_i)
    const last = i === clips.length - 1, vo = last ? "vout" : `vx${i}`, ao = last ? "aout" : `ax${i}`;
    f.push(`[${v}][v${i}]xfade=transition=${seams[i - 1].name}:duration=${d.toFixed(3)}:offset=${offset.toFixed(3)}[${vo}]`);
    f.push(`[${a}][a${i}]acrossfade=d=${d.toFixed(3)}:c1=tri:c2=tri[${ao}]`);
    v = vo; a = ao; elapsed += clips[i].duration;
  }
  return { filter: f.join(";"), totalDuration: elapsed - overlap };
}
// ffmpeg -i c0.mp4 -i c1.mp4 ... -filter_complex <filter> -map [vout] -map [aout] -c:v libx264 -crf 18 -c:a aac out.mp4
```

Rules: `xfade` needs identical size, pixel format, frame rate and timebase on both inputs (hence `fps,scale,pad,format,settb`); a hard cut is just a very short `fade` or, better, a concat. For long timelines (50+ clips) render per scene and concat scenes, which keeps graphs small and lets us re-render one scene after a regeneration [inferred].

### 8.3 Transition vocabulary (FFmpeg 6.1 `xfade`, 58 built-ins + `custom` expression) [verified `ffmpeg -h filter=xfade`]

| Editorial intent | Use | Duration |
|---|---|---|
| Continuity within a scene | hard cut (concat) or `fade` | 0 or 2-6 frames |
| Time skip / scene change | `fadeblack` (dip to black) | 0.5-1.0 s |
| Dream, memory, flashback | `dissolve`, `fadewhite`, `fadeslow` | 0.8-1.5 s |
| Montage / music video energy | `slideleft`, `smoothleft`, `zoomin`, `coverleft`, `hblur` | 0.2-0.4 s, on a beat |
| Retro / stylised | `pixelize`, `circleopen`, `radial`, wipes | 0.3-0.6 s |
| Never in drama | wipes, `squeeze*`, `*wind`, `*slice` | |

### 8.4 J-cuts and L-cuts [verified]

Place each dialogue line on a timeline audio track independently of the picture cut. J-cut: the next line starts before the picture cut; L-cut: the line continues over the next shot. FFmpeg: `atrim` each line, `adelay=delays=<ms>:all=1`, then `amix=normalize=0`. In our test, line A at 0.5-2.5 s and line B at 3.4-5.4 s (picture cut at 4.0 s, so a 0.6 s J-cut) landed exactly there per `silencedetect`.

```text
[2:a]atrim=1:3,asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,adelay=delays=500:all=1[lineA];
[2:a]atrim=5:7,asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,adelay=delays=3400:all=1[lineB];
[lineA][lineB]amix=inputs=2:duration=longest:normalize=0,apad=whole_dur=8[dlg]
```

Heuristics [inferred]: J-cut 0.3-0.8 s into a reaction or a new speaker; L-cut to hold a line over the listener's reaction; never cut picture in the middle of a word (use TTS word timestamps); keep `amix normalize=0` so levels do not jump when inputs start or end.

### 8.5 Music ducking under dialogue [verified]

Sidechain compressor (works for any audio, including SFX we did not time):

```text
[dlg]asplit=2[dlg1][sc];
[mus][sc]sidechaincompress=threshold=0.02:ratio=10:attack=15:release=350[duck];
[duck][dlg1]amix=inputs=2:duration=first:normalize=0,alimiter=limit=0.95[mix]
```

Measured on pink-noise "music" with tone "dialogue": music level -28 dB outside dialogue, about -38.8 dB inside (about 10.5 dB of ducking).

Deterministic envelope (better when we know the dialogue intervals from TTS: no pumping, exact ramps) [verified, same -10.5 dB at `duck = 0.3`]:

```ts
/** Gain dips to `duck` inside each [start,end] with linear ramps of `ramp` seconds. */
export function duckVolumeExpr(intervals: [number, number][], duck = 0.3, ramp = 0.25): string {
  if (!intervals.length) return "volume=1";
  const parts = intervals.map(([s, e]) =>
    `1-${(1 - duck).toFixed(3)}*clip(min((t-${(s - ramp).toFixed(3)})/${ramp}\\,(${(e + ramp).toFixed(3)}-t)/${ramp})\\,0\\,1)`);
  return `volume='${parts.reduce((acc, x) => (acc ? `min(${acc}\\,${x})` : x), "")}':eval=frame`;
}
```

For very long episodes, the nested `min()` expression grows; split music into per-scene segments or fall back to sidechain [inferred].

### 8.6 Loudness: two-pass `loudnorm` [verified]

Pass 1 prints JSON (keys `input_i`, `input_tp`, `input_lra`, `input_thresh`, `target_offset`, ...); pass 2 feeds them back with `linear=true`, which gave "Normalization Type: Linear" and -15.6 LUFS for a -16 target in our test. `loudnorm` resamples internally, so always set `-ar 48000` on the output.

```ts
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);

export async function loudnorm2pass(input: string, output: string, t = { I: -16, TP: -1.5, LRA: 11 }) {
  const target = `I=${t.I}:TP=${t.TP}:LRA=${t.LRA}`;
  const { stderr } = await run("ffmpeg", ["-hide_banner", "-nostats", "-i", input,
    "-af", `loudnorm=${target}:print_format=json`, "-f", "null", "-"], { maxBuffer: 1 << 24 });
  const tail = stderr.slice(stderr.lastIndexOf("{"));
  const m = JSON.parse(tail.slice(0, tail.indexOf("}") + 1));
  const af = `loudnorm=${target}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}` +
             `:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
  await run("ffmpeg", ["-hide_banner", "-nostats", "-y", "-i", input, "-af", af, "-ar", "48000", output], { maxBuffer: 1 << 24 });
}
```

Targets [inferred]: -16 LUFS integrated, -1.5 dBTP, LRA 11 for web/mobile delivery (podcast-style); platforms that normalise to about -14 LUFS will turn it down slightly, which is safe. Broadcast EBU R128 is -23 LUFS. Normalise the final mix, not each stem; keep dialogue around 10-15 LU above the music bed.

### 8.7 Subtitles: ASS styling and burn-in [verified]

```ts
const pad = (n: number) => String(n).padStart(2, "0");
export function assTime(sec: number) {            // H:MM:SS.cc
  const cs = Math.max(0, Math.round(sec * 100));
  return `${Math.floor(cs / 360000)}:${pad(Math.floor(cs / 6000) % 60)}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`;
}
export const assText = (s: string) => s.replace(/[{}]/g, "").replace(/\r?\n/g, "\\N"); // braces start override blocks

export interface Cue { start: number; end: number; text: string; speaker?: string }
export function buildAss(cues: Cue[], w = 1920, h = 1080, font = "DejaVu Sans") {
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${w}
PlayResY: ${h}
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Dialogue,${font},${Math.round(h * 0.059)},&H00FFFFFF,&H000000FF,&H00000000,&H80000000,0,0,0,0,100,100,0,0,1,3,1,2,120,120,${Math.round(h * 0.074)},1
Style: Speaker,${font},${Math.round(h * 0.044)},&H0000D7FF,&H000000FF,&H00000000,&H80000000,1,0,0,0,100,100,0,0,1,3,1,2,120,120,${Math.round(h * 0.074)},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
` + cues.flatMap((c) => [
    `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Dialogue,${assText(c.speaker ?? "")},0,0,0,,${assText(c.text)}`,
    ...(c.speaker ? [`Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Speaker,,0,0,0,,${assText(c.speaker)}`] : []),
  ]).join("\n") + "\n";
}
// burn-in (run ffmpeg with cwd = job dir so the filter path needs no escaping):
// ffmpeg -i in.mp4 -vf "subtitles=subs.ass:fontsdir=fonts" -c:v libx264 -crf 18 -c:a copy out.mp4
```

Gotchas found while testing [verified]:

- Events on **the same layer** are stacked by libass collision handling; putting the speaker label on layer 1 made it overlap the two-line dialogue. Keep label and line on layer 0 (as above) or put the name inline (`{\c&H00D7FF&}MAYA:{\r} line`).
- **Input seeking (`-ss` before `-i`) resets timestamps, so burned subtitles shift** to the wrong time. For partial renders use output seeking (`-ss` after `-i`) or `-copyts`, or burn subtitles in the full-length pass.
- Colours are `&HAABBGGRR` (alpha first, then blue, green, red). `PlayResX/Y` must match the design resolution or sizes scale unexpectedly.
- Ship fonts in the container and pass `fontsdir`; `fc-list` showed DejaVu available here.
- Karaoke-style word highlight (`{\k40}word`) is supported by libass; drive it from TTS word timestamps for social cuts.

### 8.8 Retime, hold, trim warm-up frames [verified]

```bash
ffmpeg -i in.mp4 -vf "trim=start_frame=6,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=1.5" out.mp4  # drop 6 warm-up frames, hold last frame 1.5 s (96 -> 126 frames)
ffmpeg -i in.mp4 -vf "setpts=PTS*4.2/4.0" -r 24 out.mp4                                                        # stretch 4.0 s to 4.2 s
```

Use `tpad` to cover audio that runs longer than the picture, and `zoompan` (slow push-in on a still) as a last-resort substitute for a failed shot (7.5). Speed changes beyond about +-15% look wrong on people; regenerate instead [inferred].

### 8.9 Pacing and beat-synced cutting, in Node without Python [verified on synthetic click tracks]

Algorithm: decode mono PCM with FFmpeg (`-ac 1 -ar 22050 -f f32le pipe:1`), spectral-flux onset envelope (1024-sample Hann window, hop 512, log magnitude, half-wave rectified difference, local-mean removal), tempo from the onset autocorrelation with a log-Gaussian prior around 120 BPM and parabolic peak interpolation, then Ellis (2007) dynamic-programming beat tracking. Results: 128 BPM click track -> 128.9 BPM, 92 BPM (noisier) -> 92.3 BPM, beats within about 10-25 ms of the truth; 30 s of audio analysed in about 0.2 s. One spurious beat appears before the music starts; drop beats before the first strong onset.

```ts
import { spawn } from "node:child_process";

export function decodePcm(file: string, sr = 22050): Promise<Float32Array> {
  return new Promise((resolve, reject) => {
    const ff = spawn("ffmpeg", ["-v", "error", "-i", file, "-ac", "1", "-ar", String(sr), "-f", "f32le", "pipe:1"]);
    const chunks: Buffer[] = [];
    ff.stdout.on("data", (c: Buffer) => chunks.push(c));
    ff.on("error", reject);
    ff.on("close", (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg exit ${code}`));
      const b = Buffer.concat(chunks);
      resolve(new Float32Array(b.buffer, b.byteOffset, Math.floor(b.byteLength / 4)));
    });
  });
}

function fft(re: Float64Array, im: Float64Array) {                 // in-place radix-2
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2, tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
      }
    }
  }
}

export function onsetEnvelope(x: Float32Array, n = 1024, hop = 512): Float32Array {
  const frames = Math.max(0, Math.floor((x.length - n) / hop));
  const win = Float32Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));
  const env = new Float32Array(frames), re = new Float64Array(n), im = new Float64Array(n);
  let prev = new Float32Array(n / 2);
  for (let f = 0; f < frames; f++) {
    for (let i = 0; i < n; i++) { re[i] = x[f * hop + i] * win[i]; im[i] = 0; }
    fft(re, im);
    const mag = new Float32Array(n / 2); let flux = 0;
    for (let k = 0; k < n / 2; k++) { mag[k] = Math.log1p(100 * Math.hypot(re[k], im[k])); const d = mag[k] - prev[k]; if (d > 0) flux += d; }
    env[f] = flux; prev = mag;
  }
  const w = 43, out = new Float32Array(frames);                       // remove ~1 s moving average
  for (let i = 0; i < frames; i++) {
    let s = 0, c = 0; for (let j = Math.max(0, i - w); j < Math.min(frames, i + w); j++) { s += env[j]; c++; }
    out[i] = Math.max(0, env[i] - s / c);
  }
  const sd = Math.sqrt(out.reduce((a, v) => a + v * v, 0) / Math.max(1, frames)) || 1;
  return out.map((v) => v / sd);
}

export function estimateTempo(env: Float32Array, fps: number, minBpm = 60, maxBpm = 200, priorBpm = 120) {
  const ac = (L: number) => { let a = 0; for (let i = L; i < env.length; i++) a += env[i] * env[i - L]; return a / (env.length - L); };
  let bestLag = Math.round((60 * fps) / priorBpm), bestScore = -Infinity;
  for (let lag = Math.floor((60 * fps) / maxBpm); lag <= Math.ceil((60 * fps) / minBpm); lag++) {
    const bpm = (60 * fps) / lag, prior = Math.exp(-0.5 * Math.log2(bpm / priorBpm) ** 2);
    const score = ac(lag) * prior; if (score > bestScore) { bestScore = score; bestLag = lag; }
  }
  const y0 = ac(bestLag - 1), y1 = ac(bestLag), y2 = ac(bestLag + 1), den = y0 - 2 * y1 + y2;
  const lag = bestLag + (den !== 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (y0 - y2)) / den)) : 0);
  return { bpm: (60 * fps) / lag, period: lag };                         // period in envelope frames
}

export function trackBeats(env: Float32Array, period: number, tightness = 100): number[] {
  const n = env.length, score = new Float32Array(n), back = new Int32Array(n).fill(-1);
  for (let t = 0; t < n; t++) {
    let best = 0, idx = -1;
    for (let tau = t - Math.round(2 * period); tau <= t - Math.round(period / 2); tau++) {
      if (tau < 0) continue;
      const v = score[tau] - tightness * Math.log((t - tau) / period) ** 2;
      if (idx < 0 || v > best) { best = v; idx = tau; }
    }
    score[t] = env[t] + (idx >= 0 ? best : 0); back[t] = idx;
  }
  let t = n - 1, end = -Infinity;
  for (let i = Math.max(0, n - Math.round(period)); i < n; i++) if (score[i] > end) { end = score[i]; t = i; }
  const beats: number[] = []; while (t >= 0) { beats.push(t); t = back[t]; }
  return beats.reverse();
}

export async function detectBeats(file: string, sr = 22050, hop = 512) {
  const env = onsetEnvelope(await decodePcm(file, sr), 1024, hop);
  const { bpm, period } = estimateTempo(env, sr / hop);
  return { bpm, beats: trackBeats(env, period).map((f) => (f * hop + 512) / sr) }; // seconds
}
```

Cutting rules [inferred]:

- Snap a planned cut to the nearest beat if it moves by at most 25% of a beat period and does not break dialogue (never inside a word) or the minimum shot length (1.0 s, 0.5 s for montage).
- Downbeats: group beats in fours and pick the phase whose beats carry the most onset energy; cut on downbeats for slow material, on every beat (or every 2nd) for montage.
- Pace by BPM: below 90 BPM cut every 2-4 bars; 90-130 every bar; above 130 every 2-4 beats in action/montage sections.
- Provide the beat grid to the timeline UI for snapping (section 10).
- Libraries checked on npm (not executed): `web-audio-beat-detector` 8.2.39 MIT (browser AudioContext; returns tempo + offset only), `realtime-bpm-analyzer` 6.3.1 Apache-2.0 (browser), `music-tempo` 1.0.3 MIT (unmaintained since 2022), `essentia.js` 0.1.3 **AGPL-3.0** (avoid), `aubiojs` (GPL) [verified npm metadata]. If our music provider accepts a BPM parameter, use that BPM and only estimate the phase [inferred].

---

## 9. The never-ending channel: HLS EVENT playlists

### 9.1 Rules

- `#EXT-X-PLAYLIST-TYPE:EVENT`: the server may only **append**; it must not change or delete earlier lines; append `#EXT-X-ENDLIST` when the event ends (Apple HLS docs, quoted in search results) [docs-summary].
- `#EXT-X-TARGETDURATION` is the maximum segment duration (each `EXTINF` rounded to the nearest integer must be <= it). Fix it once (we use 4) and force keyframes so segments never exceed it [docs-summary RFC 8216 + inferred].
- `#EXT-X-DISCONTINUITY` before the first segment of each independently encoded file (timestamps reset, encoder parameters may differ).
- Keep codec, resolution, frame rate, audio sample rate and channel layout identical across episodes anyway; MSE players cope with discontinuities more reliably than with codec switches [inferred].

### 9.2 What FFmpeg's `hls` muxer does (FFmpeg 6.1.1) [verified]

Options available (`ffmpeg -h muxer=hls`): `-hls_time`, `-hls_list_size`, `-hls_playlist_type event|vod`, `-hls_segment_type mpegts|fmp4`, `-hls_fmp4_init_filename`, `-hls_segment_filename`, `-hls_start_number_source generic|epoch|epoch_us|datetime`, `-hls_flags` with `single_file, temp_file, delete_segments, round_durations, discont_start, omit_endlist, split_by_time, append_list, program_date_time, second_level_segment_*, periodic_rekey, independent_segments, iframes_only`.

Experiment: encode episode A, then episode B, each with `-hls_playlist_type event -hls_flags append_list+omit_endlist+program_date_time+independent_segments+temp_file` into the same playlist.

- Segment numbering continued (`seg_00002.ts` for B) and `#EXT-X-DISCONTINUITY` was inserted before B's first segment. Good.
- An extra `#EXT-X-DISCONTINUITY` appeared before the very first segment (harmless).
- **`#EXT-X-PROGRAM-DATE-TIME` went backwards** at the boundary (B's first PDT was earlier than A's last), because the muxer stamps wall-clock time at the start of each run and encoding is faster than real time. Players that align by PDT can misbehave. Do not use `program_date_time` this way.
- With `-hls_segment_type fmp4` and per-episode init files, the playlist kept **one** `#EXT-X-MAP` at the top and **rewrote it to the newest init** (`ep2_init.mp4`), so episode 1 segments now reference the wrong init and the "append-only" rule is broken. Do not use fMP4 + `append_list`.

### 9.3 Recommended design [verified building blocks, inferred architecture]

1. Each finished episode is encoded once into its own folder as a VOD HLS rendition with fixed GOP:

```bash
ffmpeg -i ep0007.mp4 -c:v libx264 -preset veryfast -profile:v high -pix_fmt yuv420p -r 24 \
  -g 48 -keyint_min 48 -sc_threshold 0 -force_key_frames "expr:gte(t,n_forced*2)" \
  -c:a aac -ar 48000 -ac 2 -b:a 160k \
  -f hls -hls_time 4 -hls_playlist_type vod -hls_segment_filename "ep0007/seg_%05d.ts" ep0007/index.m3u8
```

   (With `-hls_time 2` and 2 s keyframes our test produced exact 2.000 s segments; three such episodes merged into one playlist played as 12.0 s through FFmpeg's HLS demuxer.)
2. A single channel worker owns the channel playlist and appends each episode's segments (with the episode folder prefix) using the writer below. Atomic `write tmp + rename` so the CDN or player never reads a partial file.
3. Serve the playlist with `Cache-Control: no-cache` (or `max-age` of about 1 s) and segments with long immutable caching.
4. Keep producing at least one episode ahead of the live edge before announcing the channel; if the buffer runs dry, append a pre-rendered bumper ("next episode in production") so the live edge keeps moving, or accept a stall (hls.js keeps polling) [inferred].
5. Also keep an MP4 of each episode for download and VOD browsing.

```ts
import { readFile, writeFile, rename } from "node:fs/promises";
import { join } from "node:path";

export interface Segment { uri: string; duration: number }

export class LivePlaylist {
  private lines: string[] = [];
  private episodes = 0;
  private ended = false;
  constructor(private dir: string, private name = "live.m3u8", private target = 4) {}

  private header() {
    return ["#EXTM3U", "#EXT-X-VERSION:6", `#EXT-X-TARGETDURATION:${this.target}`, "#EXT-X-MEDIA-SEQUENCE:0",
            "#EXT-X-PLAYLIST-TYPE:EVENT", "#EXT-X-INDEPENDENT-SEGMENTS"];
  }
  async appendEpisode(segments: Segment[], programDateTime?: Date) {
    if (this.ended) throw new Error("playlist already ended");
    if (this.episodes > 0) this.lines.push("#EXT-X-DISCONTINUITY");
    segments.forEach((s, i) => {
      if (Math.round(s.duration) > this.target) throw new Error(`${s.uri}: ${s.duration}s exceeds target ${this.target}s`);
      if (i === 0 && programDateTime) this.lines.push(`#EXT-X-PROGRAM-DATE-TIME:${programDateTime.toISOString()}`);
      this.lines.push(`#EXTINF:${s.duration.toFixed(6)},`, s.uri);
    });
    this.episodes++;
    await this.flush();
  }
  async end() { this.ended = true; await this.flush(); }
  private async flush() {
    const path = join(this.dir, this.name), tmp = `${path}.tmp`;
    await writeFile(tmp, [...this.header(), ...this.lines, ...(this.ended ? ["#EXT-X-ENDLIST"] : [])].join("\n") + "\n");
    await rename(tmp, path);
  }
}

export async function readVodSegments(m3u8: string, uriPrefix = ""): Promise<Segment[]> {
  const out: Segment[] = []; let dur: number | null = null;
  for (const line of (await readFile(m3u8, "utf8")).split(/\r?\n/)) {
    if (line.startsWith("#EXTINF:")) dur = parseFloat(line.slice(8));
    else if (line && !line.startsWith("#") && dur !== null) { out.push({ uri: uriPrefix + line, duration: dur }); dur = null; }
  }
  return out;
}
```

[verified: the JS version of this class produced the playlist that FFmpeg read as 12.0 s.] In production, persist `lines` (or the episode list) in Postgres so a restarted worker can rebuild the identical playlist; never rewrite earlier lines. If we want PDT for "time of day" UIs, compute it ourselves (monotonic: previous PDT + previous durations) instead of FFmpeg's wall clock [inferred].

### 9.4 How hls.js plays a growing EVENT playlist [verified in source, hls.js 1.7.4]

- A playlist without `#EXT-X-ENDLIST` is live; hls.js reloads it every `targetduration` (or the last segment's duration when near the live edge and that is shorter) and after an unchanged reload waits **half** the target duration (`computeReloadInterval` in `src/utils/level-helper.ts`).
- Start position: default `startPosition: -1` = live edge minus `liveSyncDurationCount` (default 3) target durations. Set `startPosition: 0` to watch an EVENT stream from the beginning (the full DVR window stays available because EVENT never removes segments).
- `liveMaxLatencyDurationCount` defaults to `Infinity` (never auto-jumps forward); `liveSyncMode` defaults to `'edge'`; `liveDurationInfinity` defaults to `false` (when `true`, the media duration is Infinity and the seek bar behaves like a pure live stream); `lowLatencyMode` defaults to `true` (only matters for LL-HLS tags we do not emit) [verified `src/config.ts`].
- Discontinuities: hls.js tracks the discontinuity counter (`frag.cc`) per segment and re-initialises timestamp mapping on change; the `EVENT` type is also special-cased in `waitForLive` (`base-stream-controller.ts`) [verified].
- Once we append `#EXT-X-ENDLIST`, hls.js treats it as VOD on the next reload.
- Safari / iOS play HLS natively: use `video.canPlayType('application/vnd.apple.mpegurl')` and set `src` directly; otherwise `Hls.isSupported()` + `attachMedia` [inferred standard practice].

```ts
import Hls from "hls.js";
export function attachChannel(video: HTMLVideoElement, url: string, fromStart = false) {
  if (video.canPlayType("application/vnd.apple.mpegurl")) { video.src = url; return null; }
  const hls = new Hls({ startPosition: fromStart ? 0 : -1, liveSyncDurationCount: 3, liveMaxLatencyDurationCount: 12, backBufferLength: 120 });
  hls.loadSource(url);
  hls.attachMedia(video);
  return hls;
}
```

---

## 10. Browser timeline editor: UI and data-model ideas

- **OpenCut** is being rewritten from scratch (Rust core, plugin-first, editor API, **MCP server for AI agents**, headless mode; not accepting contributions yet). The usable version today is **opencut-classic** (Next.js 16.1.3, React 19, Zustand, `mediabunny` for WebCodecs export, `wavesurfer.js` for waveforms; MIT) [verified both repos].
- opencut-classic data model worth copying [verified `apps/web/src/timeline/types.ts`]: a scene has `tracks: { main: VideoTrack; overlay: (Video|Text|Graphic|Effect)Track[]; audio: AudioTrack[] }` and `bookmarks`; every element has `startTime`, `duration`, `trimStart`, `trimEnd`, `sourceDuration`, optional `retime: { rate, maintainPitch }`, `effects`, `masks`, keyframe `animations`. Time is an integer `MediaTime` at **120 000 ticks per second** (divisible by 24, 25, 30, 48, 50, 60 fps, and 24000/1001 = 5005 ticks per frame), which avoids float drift. Adopt the same tick base in our timeline JSON [inferred].
- **omniclip**: in-browser editor with Lit web components (`<omni-timeline>`, `<omni-media>`, `<omni-text>`), WebCodecs rendering up to 4K, transitions, filters, undo/redo, WebRTC collaboration; MIT LICENSE file (npm metadata says ISC, 1.0.7); "Omniclip 2.0" and "Omni Tools" in development [verified].
- Libraries: `mediabunny` 1.66.5 (MPL-2.0) for client-side demux/mux; `wavesurfer.js` 8.1.1 (BSD-3) for waveforms [verified npm].
- Our v1 editor [inferred]: server-authoritative timeline JSON (the Director writes it, users edit it); preview in the browser with a simple sequencer (one `<video>` per clip with seek, or HLS of the last render) plus waveforms; final render on the server with FFmpeg (section 8). Features to copy: magnetic main track, snapping to clip edges, playhead and **beat markers** (8.9), per-shot "takes" (regenerations) with one-click swap, a "regenerate this shot" action that opens the `ShotPlan`, linked audio for J/L cut handles, an editable subtitle track, bookmarks/markers for Director notes.

---

## 11. Remotion licensing (is it free for a company?)

Answer: **only if the company has at most 3 people** (or is a non-profit, or is only evaluating). Otherwise a Company License is required [verified `LICENSE.md` and `packages/docs/docs/license/faq.mdx`, Remotion 4.0.547]:

- Free License: individuals; for-profit organizations with up to 3 people (total headcount); non-profits; evaluation without commercial use. Commercial use and automation are allowed under it.
- Company License: "Remotion for Creators" USD 25 per month per person making videos; **"Remotion for Automators" USD 0.01 per render with a USD 100 per month minimum**; Enterprise from USD 500 per month. "Organizations building video editors, prompt-to-video tools, automated video pipelines or using the Remotion Player will fall under Remotion for Automators." Still renders stopped counting as renders in November 2026; Studio and Player previews do not count.
- Restrictions for everyone: no selling or relicensing a derivative of Remotion itself; a service may render code it generated (including LLM-generated Remotion code that users then edit) but **must not let users upload their own Remotion projects** for rendering.
- Renders report usage via a `licenseKey` option (`rm_sec_...` server-side, `rm_pub_...` for web rendering, or `"free-license"`), available since 4.0.409. Remotion 5.0 will "slightly change" the licence (PR #3750).
- Verdict: not needed for v1 (FFmpeg covers our compositing). Revisit for animated title/lower-third templates; budget about USD 100+ per month if adopted.

---

## 12. ComfyUI HTTP API for the self-hosted adapter (ComfyUI v0.46.0) [verified in `server.py`, `execution.py`, `main.py`]

| Route | Purpose |
|---|---|
| `POST /prompt` | body `{prompt: <API-format workflow>, client_id?, prompt_id?, extra_data?, front?, number?, partial_execution_targets?}`. **`prompt_id` may be supplied by the client** (canonical lowercase UUID, else 400 `invalid_prompt_id`) - use our job id for idempotency. Returns `{prompt_id, number, node_errors}`; invalid graphs return 400 `{error, node_errors}` |
| `GET /ws?clientId=<id>` | WebSocket events for that client (JSON text frames; binary frames are previews) |
| `GET /history/{prompt_id}` | `{ [prompt_id]: { prompt, outputs: { [nodeId]: {...} }, status: { status_str: "success" \| "error", completed, messages } } }`; history is capped at 10 000 entries, so fetch results promptly |
| `GET /view?filename=&subfolder=&type=output` | download an output file (path traversal blocked) |
| `POST /upload/image` | multipart `image`, `type` (`input` default), `subfolder`, `overwrite`; returns `{name, subfolder, type}` |
| `GET /api/jobs`, `GET /api/jobs/{id}`, `POST /api/jobs/{id}/cancel`, `POST /api/jobs/cancel` | job listing (`status=pending,in_progress,completed,failed`, `sort_by`, `limit`, `offset`) and cancel |
| `GET /queue`, `POST /queue` (`{clear}` / `{delete:[ids]}`), `POST /interrupt` | queue control |
| `GET /object_info`, `GET /object_info/{class}` | node catalogue: validate a workflow's nodes exist before queueing |
| `GET /system_stats`, `POST /free` (`{unload_models, free_memory}`) | health, VRAM housekeeping |

WebSocket message types: `status`, `execution_start`, `execution_cached`, `executing` (`{node, display_node, prompt_id}`; **`node: null` means the prompt finished**), `progress` (`{value, max, prompt_id, node}`), `progress_state` (`{prompt_id, nodes}`), `executed` (`{node, output, prompt_id}`), `execution_success`, `execution_error` (`exception_message`, `exception_type`, `traceback`, `node_id`, `node_type`), `execution_interrupted`. Progress and executing events go to the `client_id` that queued the prompt, so connect the socket first and queue with the same id.

Outputs: images under `outputs[node].images[]`; **videos from core `SaveVideo` also appear under `images` with `animated: [true]`** (`PreviewVideo.as_dict()`), audio under `audio` [verified `comfy_api/latest/_ui.py`]. Third-party nodes may use other keys (for example VideoHelperSuite uses `gifs` [inferred]); scan all arrays of `{filename, subfolder, type}`.

Workflow JSON: export with "Export (API)" in the ComfyUI UI; nodes are `{ "<id>": { class_type, inputs: { name: value | [nodeId, outputIndex] }, _meta: { title } } }`. Parameterise by `_meta.title` (for example a node titled `INPUT_IMAGE` or `PROMPT_POSITIVE`), not by numeric ids [inferred].

```ts
import { randomUUID } from "node:crypto";

type ApiNode = { class_type: string; inputs: Record<string, unknown>; _meta?: { title?: string } };
type FileRef = { filename: string; subfolder: string; type: string };

export class ComfyClient {
  constructor(private base = process.env.COMFY_URL ?? "http://127.0.0.1:8188", private clientId = randomUUID()) {}

  async uploadImage(bytes: Uint8Array, filename: string, subfolder = "jv"): Promise<FileRef & { name: string }> {
    const form = new FormData();
    form.append("image", new Blob([bytes]), filename);
    form.append("type", "input"); form.append("subfolder", subfolder); form.append("overwrite", "true");
    const r = await fetch(`${this.base}/upload/image`, { method: "POST", body: form });
    if (!r.ok) throw new Error(`comfy upload ${r.status}`);
    return r.json();
  }

  setInputs(wf: Record<string, ApiNode>, byTitle: Record<string, Record<string, unknown>>) {
    for (const node of Object.values(wf)) {
      const patch = node._meta?.title ? byTitle[node._meta.title] : undefined;
      if (patch) Object.assign(node.inputs, patch);
    }
    return wf;
  }

  /** Queue and wait. Pass our job id (UUID) as promptId so a retried submit is idempotent. */
  async run(wf: Record<string, ApiNode>, promptId = randomUUID(), onProgress?: (v: number, max: number) => void, timeoutMs = 45 * 60_000) {
    const ws = new WebSocket(`${this.base.replace(/^http/, "ws")}/ws?clientId=${this.clientId}`); // Node 22 global WebSocket
    await new Promise<void>((res, rej) => { ws.onopen = () => res(); ws.onerror = () => rej(new Error("comfy ws")); });
    const done = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("comfy timeout")), timeoutMs);
      ws.onmessage = (ev) => {
        if (typeof ev.data !== "string") return;                       // binary = preview image
        const m = JSON.parse(ev.data) as { type: string; data: any };
        if (m.data?.prompt_id !== promptId) return;
        if (m.type === "progress") onProgress?.(m.data.value, m.data.max);
        if (m.type === "execution_error") { clearTimeout(timer); reject(new Error(`${m.data.node_type}: ${m.data.exception_message}`)); }
        if (m.type === "execution_interrupted") { clearTimeout(timer); reject(new Error("interrupted")); }
        if (m.type === "execution_success" || (m.type === "executing" && m.data.node === null)) { clearTimeout(timer); resolve(); }
      };
      ws.onclose = () => { clearTimeout(timer); resolve(); };          // fall through to history polling
    });
    const r = await fetch(`${this.base}/prompt`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ prompt: wf, client_id: this.clientId, prompt_id: promptId }) });
    const body = await r.json();
    if (!r.ok) { ws.close(); throw new Error(`comfy rejected prompt: ${JSON.stringify(body.error)} ${JSON.stringify(body.node_errors)}`); }
    try { await done; } finally { ws.close(); }
    return this.outputs(promptId);
  }

  /** Poll-safe: also usable on its own after a worker restart. */
  async outputs(promptId: string): Promise<FileRef[]> {
    for (let i = 0; i < 120; i++) {
      const h = await (await fetch(`${this.base}/history/${promptId}`)).json();
      const entry = h[promptId];
      if (entry?.status?.completed || entry?.status?.status_str === "error") {
        if (entry.status.status_str === "error") throw new Error("comfy execution error");
        return Object.values(entry.outputs as Record<string, Record<string, unknown>>)
          .flatMap((o) => Object.values(o))
          .filter(Array.isArray)
          .flat()
          .filter((x): x is FileRef => typeof x === "object" && x !== null && "filename" in x);
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    throw new Error("comfy history timeout");
  }

  async download(f: FileRef): Promise<ArrayBuffer> {
    const q = new URLSearchParams({ filename: f.filename, subfolder: f.subfolder, type: f.type });
    const r = await fetch(`${this.base}/view?${q}`);
    if (!r.ok) throw new Error(`comfy view ${r.status}`);
    return r.arrayBuffer();
  }
}
```

[docs-summary: written against the v0.46.0 source; not run against a live ComfyUI here (no GPU in this sandbox).] Operational notes [inferred]: ComfyUI has **no authentication**; keep it on a private network or behind an authenticating proxy; custom nodes are arbitrary Python, so pin and review them; one ComfyUI process runs one prompt at a time, so treat each instance as a worker slot with its own queue in our Postgres job system; on worker restart, resume by polling `/history/{prompt_id}` for jobs marked "submitted"; call `/free` between heavy model switches.

Useful core nodes for our use cases [verified]: `WanFirstLastFrameToVideo`, `WanVaceToVideo` (extension with masks), `WanSoundImageToVideoExtend`, `WanInfiniteTalkToVideo`, `WanAnimate2ToVideo`, `LTXVAddGeneratedKeyframes` / `LTXVGeneratedKeyframesToGuides`, `EmptyARVideoLatent` + `SamplerARVideo` + `ARVideoI2V` (Self-Forcing / Causal Forcing), `VideoDeflicker`, `SaveVideo`. MAGI-1 ships its own nodes in its repo; Kijai's `ComfyUI-WanVideoWrapper` covers HoloCine (multishot fork), SVI and InfiniteTalk [verified READMEs].

---

## 13. Prioritised plan

### v1 (build now)

1. **Director schemas**: `ShotPlan` (4.3), entity table with identity vs facts (4.4, 4.6), scene and location ids, camera setup ids. Store everything; it powers the editor and continuation.
2. **Director stages as separate Claude calls** with strict JSON: screenwriter -> supervisor gate -> casting/design -> storyboard (VideoClaw segment rules, coverage, 180-degree screen sides) -> continuity patch pass.
3. **Keyframe pipeline**: reference sheets (neutral backdrop, front + 3/4 + face), location plates, first frames by image *editing* from references, best-of-2/3 with the Claude judge; derive coverage from the master keyframe (camera tree, 5.6).
4. **Generation modes** (5.1): I2V/R2V for new setups, **extend-video for continuous takes** (LTX-2 / MAGI on fal), last-frame chaining as fallback, FLF for medium/large-variation shots and bridges.
5. **QA**: L0 + L1 FFmpeg detectors + L3 Claude critic with hard-fail list; retry/rewrite/fallback policy and Doctor taxonomy in the job system (7.5).
6. **Renderer**: mezzanine normalisation, `buildXfadeGraph`, J/L cuts, deterministic ducking (sidechain fallback), two-pass loudnorm, ASS burn-in + WebVTT sidecar, colour match within scenes, warm-up trim and holds.
7. **Live channel**: per-episode HLS encode + `LivePlaylist` writer + hls.js player (`startPosition` choice), episode MP4s.
8. **Self-hosted adapter**: `ComfyClient` with title-based parameterisation; ship one workflow (Wan 2.2 FLF or LTXV keyframes) to prove the path.
9. **Beat tracker** for music-driven trailers/montages and beat markers in the timeline.

### v1.5

- Entity-memory planner/painter/router loop running ahead of rendering (Agentic LongLive pattern), with re-anchoring every N extend steps.
- Embedding gates (face identity, DINO subject consistency) before the Claude critic; best-of-N on clips (not only keyframes) for hero shots.
- LTX retake-style partial regeneration if a hosted endpoint appears; otherwise regenerate the shot and re-cut.
- Character LoRAs (`fal-ai/wan-22-trainer/i2v-a14b`) for recurring channel characters.
- Lip re-sync / re-dub pass when dialogue is regenerated after video (DubIt / InfiniteTalk / lipsync endpoint).
- Auto colour pipeline with LUTs (`lut3d`) per scene look.

### Later

- Self-hosted real-time generator for the live channel (Helios, Apache-2.0; or LongLive 2.0) on our own GPUs, fed by the memory agent.
- Multi-shot holistic generation (when a commercially licensed HoloCine-like model or hosted multi-shot API is available) using the HoloCine prompt format.
- Interactive / world-model scenes (Matrix-Game 3/4 class).
- Browser-side WebCodecs rendering (mediabunny) for instant previews; Remotion only if motion-graphics templates justify the licence.

---

## 14. Unknowns and things to verify

- Exact input/output schemas and prices of every fal endpoint listed (blocked: `fal.ai` not reachable). In particular: does each extend endpoint return only new frames or input + new frames; maximum input video length; `fal-ai/ffmpeg-api/extract-frame` `frame_type` enum values.
- Whether a hosted LTX-2 `retake` endpoint exists.
- Whether `fallbacks` and `output_config.format` can be combined on `client.beta.messages.create` (critic snippet); test once in the Director.
- Face-identity thresholds for the chosen embedding model; QA thresholds in 7.2 must be tuned on real provider output.
- Legal: FramePack weights (HunyuanVideo derivative), Hunyuan territory exclusions if we ever self-host for EU users, LTX-2.x revenue threshold if we self-host, MovieAgent has no licence file.
- hls.js behaviour across our discontinuities in Safari vs Chrome should be tested in a real browser (not possible in this sandbox).

---

## 15. Sources

Local clones (read only) under `/tmp/claude-0/-home-user-johnsonville/78d42db1-87c3-5918-8545-e6929f21071e/scratchpad/research/oss-long-video-editing/repos/`:

- `lllyasviel_FramePack/src/README.md`, `demo_gradio.py`, `demo_gradio_f1.py`, `diffusers_helper/utils.py` (`soft_append_bcthw`)
- `SkyworkAI_SkyReels-V2/src/README.md`, `LICENSE.txt`; `SkyworkAI_SkyReels-V3/src/README.md`
- `SandAI-org_MAGI-1/src/README.md`
- `guandeh17_Self-Forcing/src/README.md`
- `NVlabs_LongLive/src/README.md`, `Agentic-LongLive/README.md`, `Agentic-LongLive/agentic_longlive/agent/prompts.py`, `router.py`
- `TencentARC_RollingForcing/src/README.md`, `LICENSE`
- `Picsart-AI-Research_StreamingT2V/src/README.md`
- `Lightricks_LTX-2/src/README.md`, `LICENSE-2_x`, `packages/ltx-pipelines/docs/pipelines.md`, `conditioning.md`
- `Wan-Video_Wan2.2/src/README.md`, `generate.py`, `wan/speech2video.py`
- `Tencent-Hunyuan_HunyuanVideo-1.5/src/README.md`, `LICENSE`
- `yihao-meng_HoloCine/src/README.md`, `LICENSE`
- `PKU-YuanGroup_Helios/src/README.md`, `LICENSE.txt`; `vita-epfl_Stable-Video-Infinity/src/README.md`; `MeiGen-AI_InfiniteTalk/src/README.md`; `SkyworkAI_Matrix-Game/src/README.md`
- `showlab_MovieAgent/src/movie_agent/system_prompts.py`
- `HITsz-TMG_FilmAgent/src/README_EN.md`, `FilmAgent/README.md`, `video-claw/video-claw/backend/prompts/**`, `config.yaml.example`
- `HKUDS_ViMax/src/readme.md`, `interfaces/shot_description.py`, `agents/camera_image_generator.py`, `agents/best_image_selector.py`, `pipelines/script2video_pipeline.py`
- `lichao-sun_Mora/src/mora/actions/generate_transition.py`; `DuNGEOnmassster_VideoGen-of-Thought/src/scripts/dynamic_storyline_system.py`; `HVision-NKU_StoryDiffusion/src/README.md`; `NVlabs_consistory/src/LICENSE`
- `Vchitect_VBench/src/vbench/subject_consistency.py`, `temporal_flickering.py`, `vbench2_beta_long/README.md`
- `WyattBlue_auto-editor/src/README.md`, `docs/src/docs/v1.md`, `transition.md`, `anorm.md`; `mifi_editly/src/README.md`, `src/audio.ts`; `Breakthrough_PySceneDetect/src/scenedetect/detectors/*`
- `remotion-dev_remotion/src/LICENSE.md`, `packages/docs/docs/license/faq.mdx`, `options/license-key.mdx`
- `OpenCut-app_OpenCut/src/README.md`; `opencut-app_opencut-classic/src/apps/web/src/timeline/types.ts`, `apps/web/package.json`; `omni-media_omniclip/src/README.md`
- `comfyanonymous_ComfyUI/src/server.py`, `execution.py`, `main.py`, `script_examples/websockets_api_example.py`, `comfy_api/latest/_ui.py`, `comfy_extras/nodes_ar_video.py`, `nodes_wan.py`, `nodes_lt_keyframes.py`, `nodes_video_deflicker.py`
- `video-dev_hls.js/src/src/config.ts`, `src/utils/level-helper.ts`, `src/controller/base-stream-controller.ts`

Local experiments: `/tmp/claude-0/-home-user-johnsonville/78d42db1-87c3-5918-8545-e6929f21071e/scratchpad/research/oss-long-video-editing/fftest/` (clips, playlists, renders) and scripts in `.../oss-long-video-editing/scripts/` (`beats.mjs`, `xfade.mjs`, `liveplaylist.mjs`, `audio_subs.mjs`, `duck_env.mjs`).

Web (search results; pages themselves were not fetchable):

- fal model pages: https://fal.ai/models/fal-ai/framepack , https://fal.ai/models/fal-ai/framepack/flf2v , https://fal.ai/models/fal-ai/ltx-2-19b/extend-video , https://fal.ai/models/fal-ai/ltx-2-19b/distilled/extend-video , https://fal.ai/models/fal-ai/ltx-2.3-quality/extend-video , https://fal.ai/models/fal-ai/ltx-2/image-to-video , https://fal.ai/models/fal-ai/magi/extend-video , https://fal.ai/models/fal-ai/magi-distilled/extend-video , https://fal.ai/models/fal-ai/wan-flf2v , https://fal.ai/models/fal-ai/wan/v2.2-a14b/image-to-video , https://fal.ai/models/fal-ai/wan/v2.2-14b/speech-to-video , https://fal.ai/models/fal-ai/wan/v2.2-14b/animate/move , https://fal.ai/models/fal-ai/hunyuan-video-v1.5/image-to-video , https://fal.ai/models/fal-ai/longcat-video/image-to-video/720p , https://fal.ai/models/fal-ai/skyreels-i2v , https://fal.ai/models/fal-ai/ffmpeg-api/extract-frame , https://fal.ai/models/fal-ai/pixverse/swap , https://fal.ai/models/fal-ai/wan-22-trainer/i2v-a14b , https://fal.ai/learn/devs/how-to-fine-tune-wan-with-the-api
- Replicate: https://replicate.com/zsxkib/framepack , https://replicate.com/lucataco/wan-2.2-first-last-frame , https://replicate.com/wan-video/wan-2.2-s2v/readme , https://replicate.com/wan-video/wan-2.2-animate-animation
- Papers / project pages: https://arxiv.org/abs/2509.22622 (LongLive), https://arxiv.org/abs/2611.34907 (Agentic LongLive), https://arxiv.org/abs/2603.04379 (Helios), https://arxiv.org/abs/2606.07649 (ViMax), https://arxiv.org/abs/2510.20822 (HoloCine), https://arxiv.org/abs/2504.13074 (SkyReels-V2), https://arxiv.org/abs/2506.08009 (Self Forcing), https://arxiv.org/abs/2509.25161 (Rolling Forcing)
- HLS: https://developer.apple.com/documentation/http-live-streaming/event-playlist-construction , https://datatracker.ietf.org/doc/html/rfc8216
- Alibaba Model Studio FLF API: https://help.aliyun.com/en/model-studio/legacy-image-to-video-by-first-and-last-frame-api-reference
