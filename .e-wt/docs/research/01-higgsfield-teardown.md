# 01 — Product teardown of Higgsfield AI (snapshot 2026-11-28)

> **Purpose.** This is a feature-parity checklist and competitive teardown for our original AI image + video studio and its flagship autonomous **Director**. Engineers and designers should be able to build from it.
> **Rule for our product:** we copy *capabilities and UX patterns*, never Higgsfield's name, logo, copy, preset names, palette names or trade dress. Every Higgsfield item below has a **neutral generic name** we can use instead.

---

## 0. How to read this document

### 0.1 Confidence tags

| Tag | Meaning |
|---|---|
| **[verified]** | Seen directly in a primary artifact: Higgsfield's own GitHub repos or npm/PyPI packages, a Higgsfield UI screenshot on Mobbin, or a machine-readable model catalog snapshot. |
| **[docs-summary]** | Taken from Higgsfield blog or help-center pages as quoted by web search, or from third-party docs, reviews and trackers. These pages were not opened directly (see 0.3). |
| **[inferred]** | My reasoning from the evidence. Treat it as a hypothesis. |

### 0.2 Primary sources used (all downloads live under the scratch dir, which is ephemeral)

| Source | What it gave us | Date / version |
|---|---|---|
| [github.com/higgsfield-ai/cli](https://github.com/higgsfield-ai/cli) (`README.md`, `MODELS.md`) | Official model list, job IDs, every model parameter and enum, workflows, CLI commands | commit `fd21e7c`, 2026-10-17; npm `@higgsfield/cli@1.2.2` |
| [github.com/higgsfield-ai/skills](https://github.com/higgsfield-ai/skills) | Official agent skills: model catalog and picking rules, Marketing Studio modes, faceless-video pipeline, Soul ID | v0.14.0, commit `2700040`, 2026-11-05 |
| npm [`@higgsfield/client`](https://www.npmjs.com/package/@higgsfield/client) 0.2.6 + PyPI `higgsfield-client` 0.2.0 | Official SDKs: base URL `https://api.higgsfield.ai`, Agents API (`/v1/agent`) | 2026-09-17 |
| npm [`@nodetool-ai/higgsfield-nodes`](https://www.npmjs.com/package/@nodetool-ai/higgsfield-nodes) 0.8.17 | 80 **public developer-API** model schemas, each verified against `open.higgsfield.ai/models/.../api-reference`, including the full **Cinema Studio 4.0** enums | published 2026-11-26 |
| [github.com/OSideMedia/higgsfield-ai-prompt-skill](https://github.com/OSideMedia/higgsfield-ai-prompt-skill) (archived) | `models_explore` catalog snapshots pulled from Higgsfield's MCP (video, image, audio and 3D, 2026-09-26), plus detailed field notes on Cinema Studio 2.5–4.0, Canvas, camera, VFX, apps and credits | v3.42.0; specs snapshot 2026-09-26 |
| [github.com/neuregex/freefield](https://github.com/neuregex/freefield) | Open-source rebuild of **120 Higgsfield apps** on ComfyUI. Each `app.json` names the matching Higgsfield feature, plus inputs, outputs and open-weights models | commit `13a4012`, 2026-11-27 |
| [github.com/jfikrat/higgsfield-mcp](https://github.com/jfikrat/higgsfield-mcp) | Unofficial MCP: internal web endpoints and a static credit table (early 2026) | 2026-04-15 |
| [github.com/Anil-matcha/Open-Higgsfield-AI](https://github.com/Anil-matcha/Open-Higgsfield-AI) | OSS lookalike: "14 studios" IA and a 47-item camera-move enum (Wan effects) | 2026-11-25 |
| **Mobbin**: 58 Higgsfield **web** screens and 9 flows (UI dated around June 2026 from on-screen dates such as "June 20, 2026") | IA, layouts, controls, prices on Generate buttons, pricing page, account and cancel flows | see §2.9 index |
| Web search (about 45 queries) | Pricing history, unlimited mechanics, reviews, controversies, Oct–Nov 2026 launches | n/a |

### 0.3 Blocked sources

* `higgsfield.ai`, `docs.higgsfield.ai`: **WebFetch failed (ENOTFOUND)**, early in the session and again on retry at the end. Official pages (pricing, `/camera-controls`, `/llms.txt`, `/llms-full.txt`, help center, changelog) were seen only through search snippets. To verify the live pricing and preset catalogs, allow these hosts.
* No Higgsfield **iOS** screens are on Mobbin: the iOS search returned unrelated apps. The official mobile app is named **"Diffuse"** (by Higgsfield, Inc.) [docs-summary].

### 0.4 Volatility warning

Higgsfield ships roughly weekly. A pricing tracker logged 8 pricing changes between 2026-01-28 and Q3 2026 ([pricingsaas](https://pricingsaas.com/companies/higgsfield)). Plan names differ **by region and over time**: "Basic/Pro/Max" and "Starter/Plus/Ultra" are both live in 2026 (§12). Model names also churn: Soul → Soul 2.0, Kling 2.6 → 3.0 → 4.0, Seedance 1.5 → 2.0 → 2.5, and Sora 2 has been retired. **Design our catalogs as data (DB rows and config), never as hard-coded UI.**

---

## 1. Executive summary

* **What Higgsfield is.** It is a multi-model **aggregator studio** for image, video, audio and 3D (40+ models in the CLI; "35+ models and tools" in its own marketing), wrapped with:
  1. house models and wrappers: the Soul image family, Cinema Studio video wrappers and Popcorn;
  2. **hundreds of one-click presets and apps**: "250+ presets for camera control, framing, and high-quality VFX" on the video page ([Mobbin](https://mobbin.com/screens/b0327e4b-8f72-4eb3-a341-8391f20e884b?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)), and 500+ community apps;
  3. pro surfaces: Cinema Studio, Canvas, Marketing Studio, the Supercomputer agent and Vibe Motion;
  4. a community feed plus a streaming hub, **Originals**;
  5. a full developer surface: REST API, MCP, CLI, SDKs, agent skills, and plugins for Photoshop, Premiere/After Effects and DaVinci Resolve.

  [verified]
* **Scale.** About 15M users, about 5M videos per day, and annual revenue near $200M in early 2026 [docs-summary: [dealroom](https://dealroom.co/news/125907-higgsfields-rapid-growth-draws-scrutiny-over-racist-ai-videos-and-billin/), [startupresearcher](https://www.startupresearcher.com/news/higgsfield-debuts-ai-streaming-platform-for-original-series)].
* **Long-form reality (our wedge).**
  * The longest *single* generation is **30 s**: Seedance 2.5, Kling 4.0, MAGI-2, Wan 3.0 and Cinema Studio 4.0.
  * In-generation multi-shot is capped at **≤15 s / ≤6 shots** on Kling 3.0 and Cinema Studio 3.x.
  * The only automated long formats are the **faceless explainer** (20–600 s, `video_explainer`) and **Shorts Studio** (restyles a 4–120 s source).
  * There is **no timeline editor** [docs-summary]. Clips go out to NLE plugins.
  * Its feature films (*Hell Grind*, about 95 min, Cannes 2026) and Originals episodes were **made by human teams**: one blog cites 28 people, 4 weeks and $2M for a 110-minute feature [docs-summary].
  * **No product one-shots or auto-edits a continuous movie.**
* **Monetization.**
  * Credits, with plans from **$9 to $129+ per month** (two plan ladders coexist), credit packs that expire after 90 days, and auto-refill.
  * Up-sells to "Boost speed" and "Increase Concurrent".
  * Time-boxed **"Unlimited"** windows (7-day or 365-day, per model, web only, slow shared queue).
  * Heavy urgency marketing: countdown timers and "54% OFF" badges ([Mobbin](https://mobbin.com/screens/fe7c5bed-bdf9-4e60-a62d-be8205db191c?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)). [verified]
* **What users hate**, ranked in §13:
  1. credit burn and opaque cost;
  2. "Unlimited" that is not unlimited (throttling, bans);
  3. refund and cancellation friction;
  4. paying for bad or moderated outputs;
  5. character and product drift across clips;
  6. short clips with no timeline or editor;
  7. slow queues;
  8. trust controversies (Feb 2026 X-account suspension, the "replace artists" posts, offensive promo kits).

---

## 2. Information architecture and navigation (from Mobbin, web, around June 2026)

### 2.1 Global top navigation (logged in)

Left to right, as seen on [video page](https://mobbin.com/screens/9ebbb7c2-9a92-42ac-ba45-dbbeb4c4587a?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [explore](https://mobbin.com/screens/a243ff1a-c629-49c0-9b12-d4d3e9fd1906?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) and [toast state](https://mobbin.com/screens/25b113d8-f0c4-4f80-8ac8-d42e1711f5c6?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp). [verified]

| # | Higgsfield item | What it opens | Our generic name |
|---|---|---|---|
| 1 | Logo | Explore | Home |
| 2 | **Explore** | Marketing home: hero carousels, tool tiles, community grids per model | **Discover** |
| 3 | **Image** (mega-menu, §2.2) | Image generator plus image tools | **Image Studio** |
| 4 | **Video** (mega-menu, §2.3) | Video generator plus video tools | **Video Studio** |
| 5 | **Audio** | Voiceover / Change Voice / Translate [docs-summary] | **Sound Studio** |
| 6 | **Supercomputer** (badge "New", highlighted) | Chat agent workspace (§10.3) | **Agent** (our **Director**) |
| 7 | **MCP & CLI** ("New") | Developer integrations landing | **Developers** |
| 8 | **Collab** | Community feed, shared projects, karma (§11.4) | **Spaces** |
| 9 | **Plugins** ("New") | Photoshop, Premiere/After Effects, DaVinci plugins | **Integrations** |
| 10 | **Marketing Studio** | Ad studio shell (§6.2) | **Ad Studio** |
| 11 | **Cinema Studio** | Film studio shell (§10.1) | **Film Studio** |
| 12 | **Originals** (logged-out and some states) | Streaming hub of AI series and films | **Premieres** |
| 13 | **AI Influencer** | Character builder (§7.3) | **Character Creator** |
| 14 | **Canvas** | Node / whiteboard workspace (§10.2) | **Flow Canvas** |
| 15 | **Apps** | One-click app gallery (§6) | **Templates** |
| right | Search (⌘K) · **Upgrade** with pink "30%/54% OFF" badge · **Assets** · avatar (logged out: **Pricing**, **Login**, **Sign up**) | | Search · Plans · **Library** · Account |

The account dropdown ([Mobbin](https://mobbin.com/screens/a243ff1a-c629-49c0-9b12-d4d3e9fd1906?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)) shows: plan name, a **credits progress bar** ("229 left"), **Top-up credits — Get**, **Boost speed — Get**, View profile, Manage Account, **Increase Concurrent** (New), Join Community, Sign Out. [verified]

### 2.2 Image mega-menu ([Mobbin](https://mobbin.com/screens/11ff41bd-ad25-4092-8fee-f7b52955a67d?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), two columns) [verified]

| Features column (badge) | Subtitle | Generic name |
|---|---|---|
| Create Image | Generate AI images | Create image |
| Cinematic Cameras (TOP) | Image generation with camera controls | Cinematic stills (camera rig) |
| Canvas (NEW) | Visual ideation meets repeatable AI workflows | Flow Canvas |
| Moodboard | Turn your references into a focused moodboard | Style board |
| Soul ID Character | Create unique character | Character lock |
| AI Influencer | Create and manage your AI influencer | Character creator |
| Photodump (NEW) | Generate Your Aesthetic | Photo-dump pack |
| Relight | Adjust lighting position, color, and brightness | Relight |
| Inpaint | Select an area, describe the change | Inpaint |
| Image Upscale | Enhance image quality | Upscale |
| Face Swap | Create Realistic Face Swaps | Face swap (consent-gated) |
| Character Swap | Create Realistic Character Swaps | Person swap |
| Draw to Edit | From sketch to picture | Sketch edit |
| Fashion Factory | Create fashion sets | Fashion set |

| Models column (badge) | Subtitle | Generic name |
|---|---|---|
| Higgsfield Soul 2.0 (TOP) | Next generation ultra-realistic fashion visuals | House photoreal model |
| Higgsfield Soul Cinema | Cinematic Film-Grade Aesthetic | House cinematic-still model |
| Higgsfield Popcorn | Storyboard, edit, create | Storyboard generator |
| GPT Image 2 (NEW) | 4K images with near-perfect text rendering | (third-party model) |
| Recraft V4.1 (NEW) | Photorealistic and expressive image generation | (third-party) |
| Nano Banana 2 | Pro quality at Flash speed | (third-party) |
| Nano Banana Pro (TOP) | Best 4K image model ever | (third-party) |
| Seedream 5.0 lite | Intelligent visual reasoning | (third-party) |
| GPT Image 1.5 | True-color precision rendering | (third-party) |
| Grok Imagine | Versatile image styles by xAI | (third-party) |
| FLUX.2 | Speed-optimized detail | (third-party) |
| Reve | Advanced image editing model | (third-party) |
| Z-Image | Instant lifelike portraits | (third-party) |
| Topaz | High-resolution upscaler | (third-party) |

### 2.3 Video mega-menu ([Mobbin](https://mobbin.com/screens/96055850-dfbc-4d05-a443-4d7ad853c898?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)) [verified]

| Features column (badge) | Subtitle | Generic name |
|---|---|---|
| Create Video | Generate AI videos | Create video |
| Cinema Studio (TOP) | Cinematic video with AI director | Film Studio |
| Canvas (NEW) | Visual ideation meets repeatable AI workflows | Flow Canvas |
| Mixed Media | Create mixed media projects | Video restyle |
| Edit Video | Edit scenes, shots, elements | Video edit (instructional) |
| Click to Ad | Turn product URLs into video ads | Link-to-ad |
| Sora 2 Trends | Turn ideas into viral videos | Trend templates (its base model is retired, §4.3) |
| Lipsync Studio | Create Talking Clips | Talking Studio |
| Draw to Video | Sketch turns into a cinema | Sketch-to-motion |
| Sketch to Video | From sketch to video with Sora 2 | (retired with Sora) |
| UGC Factory | Build UGC video with avatar | UGC maker |
| Video Upscale | Enhance video quality | Video upscale |
| Higgsfield Animate | (cut off in screenshot) | Animate / replace character (Wan-Animate class) |

| Models column (badge) | Subtitle |
|---|---|
| Seedance 2.0 (TOP) | Most advanced video model |
| Kling 3.0 (TOP) | Cinematic videos with audio |
| Kling 3.0 Turbo (NEW) | Faster 3.0 generation with native audio |
| Kling 3.0 Motion Control | Transfer motion from video to image |
| Kling O1 Edit | Advanced video editing |
| Sora 2 | OpenAI's most advanced video model |
| Google Veo 3.1 Lite | Fast video generation by Google |
| Google Veo 3.1 | Advanced AI video with sound |
| HappyHorse | Alibaba's #1 ranked video and audio model |
| Grok Imagine 1.5 (NEW) | Cinematic videos with synchronized audio |
| Wan 2.7 | AI video generation with first and end frame control |
| Minimax Hailuo 2.3 | Fastest high-dynamic video |
| Seedance 1.5 Pro | (cut off) |

### 2.4 Page archetypes and layout patterns (borrow the pattern, not the look)

| Archetype | Where | Layout | Evidence |
|---|---|---|---|
| **A. Left control rail plus history feed** | Video page | Narrow left control rail (about a fifth of the width). Top tabs: **Create Video / Edit Video / Motion Control**. Then a **preset card** (thumbnail, preset name, model, "Change"), upload tile ("Image, Video or Audio" or "PNG, JPG or Paste from clipboard"), optional **Start frame / End frame** tiles, a **Multi-shot** toggle, prompt box ("Describe your video… Add elements using @"), chips (**Enhance on**, **Audio On**, **Elements**), a **Model** row, a settings row (duration, aspect ratio, resolution/4K), a **Bitrate** row, and a full-width **Generate ✦N** button that shows the credit cost. Main area tabs: **History / How it works**. History has a zoom slider and **List/Grid** toggle. | [M-video-kling](https://mobbin.com/screens/dc7524c2-a1eb-4cf4-b524-eb3a2fb4c8cb?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M-seedance](https://mobbin.com/screens/b46ac10a-f27a-45ba-b8fa-3e054ce594e7?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) |
| **B. Bottom dock composer over a masonry history** | Image page | Floating composer at the bottom: "+" add reference, prompt, chips (**Model ›**, aspect ratio, resolution ("1.5k/2k" or "1K/2K/4K"), **Enhance On/Off**, **batch – 1/4 +**, **Color Transfer** (NEW), **Draw**, style chip such as "Nostalgic blue"), a **CHARACTER** slot (Soul ID), a **style preset thumbnail** with "Change", and **Generate** (shows "2998 free gens left" or "✦2"). Results flow above as a dated masonry grid. Model hero splash on empty state ("START CREATING WITH NANO BANANA PRO"). | [M-soul](https://mobbin.com/screens/0199bf2a-f25b-4783-9c45-d4f218620a86?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M-nbp](https://mobbin.com/screens/7f689b3d-d086-47a0-96f0-cdb86d9f3345?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M-grid](https://mobbin.com/screens/0435c620-0a6f-40ea-8450-80c79dde72bf?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) |
| **C. Studio shell with left sidebar** | Cinema Studio, Marketing Studio, Supercomputer, AI Influencer | Left sidebar: workspace switcher, **Home / My generations / My elements / My favorites / Community feed** (Cinema Studio), **Tools** (Marketing: Url to Ad, Ad Reference), **Projects** list (New project plus named projects), bottom **Pricing (30% OFF)** and the user. Center: hero headline plus a composer with **pills** (Cinema Studio 3.5: **Genre: Noir · Style: Auto · Camera: Auto**), then "My projects" cards ("Last edited 3d ago · Private"). | [M-cinema-home](https://mobbin.com/screens/4f9bf6e8-b81e-4d3b-8547-763160488647?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M-cinema-style](https://mobbin.com/screens/34a46a36-d6e9-4c89-823a-97e081292aec?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M-mkt](https://mobbin.com/screens/8173d516-e1cd-4af3-897b-3edb5f5e2787?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) |
| **D. Infinite canvas** | Canvas | FigJam-like board: shapes, stickies, text, arrows, reactions, comments, folder/asset nodes, **Image Generation node** (prompt, refs, model chip, batch, cost ✦7), and a right **inspector** (Model, Aspect Ratio, Resolution, Quality, Batch Size, **REGENERATE ✦7**). Top right: **Team Chat** and **Share**. Bottom tool palette; left zoom, minimap, undo. | [M-canvas](https://mobbin.com/screens/7e2a2284-f8e4-45bd-aaf0-f07a180ed3be?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) |
| **E. Feed** | Explore, Community | Explore: hero cards (episodes, launches, plugins), tool tiles, then community grids **per model** ("SEEDANCE 2.0 — Browse premium AI video generations from the Higgsfield community"). Community feed: composer ("What's new today?" with **Project** and **Attach Media**), tabs **All / Following / My Posts**, posts with model tag ("Seedance 2.0", "Cinema Studio Video 3.5"), like/dislike/comment/share/views, threaded comments, and a right rail with **ACTIVE NOW** and **EARN KARMA**. | [M-explore](https://mobbin.com/screens/0a05b63a-f7da-4700-9527-96b607c87e6d?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M-feed](https://mobbin.com/screens/a9fc5aaa-ed94-4307-9b3d-2e4afe6775e2?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M-post](https://mobbin.com/screens/44bc6c89-85fd-45d2-bb60-918c2f6313a1?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M-compose](https://mobbin.com/screens/e562720c-ea71-4f71-838b-ada3494538f9?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) |
| **F. Tool-panel editor** | Image viewer | Full-bleed image with a bottom pill toolbar: **Overview · Color Grading (New) · Upscale · Enhancer · Relight · Inpaint · Angles**. Right panel per tool with its own **Generate ✦cost**. | [M-angles](https://mobbin.com/screens/03d56c23-a225-4d13-bf27-d7e42e7e498f?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M-grade](https://mobbin.com/screens/974ef91a-b28e-47fa-b8a3-e9a4f1f0f2f5?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) |
| **G. Preset gallery modal** | Video presets, app presets | Tabs per model family ("Kling 3.0 NEW · Kling 3.0 Turbo NEW · Seedance 2.0 Fast NEW · Seedance 2.0 …" plus search) over a grid of named effect cards. A larger "All presets" modal has a left filter: **Use cases** (Product ads, Viral ads, UGC, Cinematic, Animated, Faceless, Educational, Explainer) and **Socials** (TikTok, YouTube Shorts, Instagram Reels, YouTube). | [M-presets](https://mobbin.com/screens/dc7524c2-a1eb-4cf4-b524-eb3a2fb4c8cb?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M-allpresets](https://mobbin.com/screens/796fecf5-cbb6-4cd9-add8-e3a07d054041?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) |
| **H. Builder form** | AI Influencer Studio | Left: character list (Create new, saved characters). Center: tall preview with action dock (regenerate, edit, to-video, save) and "Type to customize character — EDIT ✦2". Right: **Builder** accordion of trait groups plus a **shuffle** button and **Generate Influencer ✦2**. | [flow](https://mobbin.com/flows/fe0b61fd-e9cf-45a2-a3da-7b36ea70804a?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) |
| **I. Agent chat** | Supercomputer | "WHAT ARE WE CREATING TODAY?" composer with **@mentions** (people, employees, elements) and **/skills**. Mode menu: **Smart mode** (deeper thinking, top quality) or **Efficient mode** (quick results, lower credits). **LLM picker**: GLM 5.2, Claude Opus 4.8, Claude Opus 4.6, Gemini 3.5 Flash, Gemini 3.1 Pro, … Live "Working for 15s · Loaded tools · Thinking it through · Running tasks" trace. Top bar: Usage · Scheduled · Gallery · Share. | [M-supercomputer](https://mobbin.com/screens/b3d37b95-b6a7-4d0b-a069-4239a27452f1?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [flow](https://mobbin.com/flows/20aaeafb-7714-413b-8f46-478cbe65df90?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) |

### 2.5 Key flows (generate → result → reuse / upscale / animate) [verified unless marked]

1. **Video, preset-first, one click.** On the "How it works" empty state ("MAKE VIDEOS IN ONE CLICK"), the three cards read **ADD IMAGE → CHOOSE PRESET → GET VIDEO**. The upload popover has **Uploads | Image Generations** tabs, and each thumbnail carries a **"Check eligibility"** chip, which is a pre-flight moderation or likeness check ([M](https://mobbin.com/screens/9ebbb7c2-9a92-42ac-ba45-dbbeb4c4587a?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [flow](https://mobbin.com/flows/d52f6d7a-66ba-4ed9-a637-0a3e9d9979c7?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
2. **Result card.** A large player sits on the left. A metadata sidecar holds the model badge, reference thumbnails, chips (720p · 7.0s · 16:9 · Audio) and the date. Hover icons are like, copy-prompt, download and "more" ([M](https://mobbin.com/screens/b46ac10a-f27a-45ba-b8fa-3e054ce594e7?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
3. **"More" menu on a video:** **Virality Predictor (New) · Translate · Change Voice · Open · Regenerate · Reuse · Like · Share › · Add to folder › · Publish · Download · Delete** ([M](https://mobbin.com/screens/2a61808f-a3bc-4d73-a543-67b32a3cf71d?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)). A **"Change Voice"** pill also floats on the player.
4. **Detail modal.** The right panel has author, an INFORMATION block (Model, Feature, input Videos, "See all") and actions **Recreate (primary) · Publish · Video edit · Reference · Download · like · share · …** ([flow "Video"](https://mobbin.com/flows/bc7783b0-2942-4194-9f08-b60ac54de15e?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
5. **Image → edit tools → video.** The image viewer toolbar offers Color Grading, Upscale, Enhancer, Relight, Inpaint and Angles, each with its own cost. From AI Influencer, the to-video button sends the still to video ([flow](https://mobbin.com/flows/69d29d0c-7a33-40df-8178-d30d2e53915d?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)). "Reuse" refills the composer with the job's settings. "Reference" adds the output as a reference [inferred from labels].
6. **Library filters.** Cinema Studio → My Generations: masonry with "New" badges. Filter by **Type** (All/Image/Video) and **Activity** (Liked/Downloaded/Not viewed) ([M](https://mobbin.com/screens/3f74186c-04ce-4a31-8c65-fe6a292cfc4d?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
7. **Projects.** Creating a project gives a "Project created." toast on the video page ([M](https://mobbin.com/screens/25b113d8-f0c4-4f80-8ac8-d42e1711f5c6?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)). Marketing Studio projects sit in the left sidebar ([M](https://mobbin.com/screens/b00f4c60-b095-472a-8bf2-36ed997028ba?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).

### 2.6 Cost display pattern

Every Generate button shows the **credit price for the current settings**, sometimes with a **struck-through "original" price** (for example ✦14 with 24 struck through, or ✦40 with 48 struck through). Vibe Motion shows "Estimated cost: 8–60 credits" ([flow](https://mobbin.com/flows/6e075a62-3974-40f1-90e4-9e1c1e7085c6?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)). **Borrow:** live cost on the CTA. **Avoid:** fake struck-through anchors.

### 2.7 Design language (so we can differentiate)

Near-black UI. A **neon lime/yellow-green primary CTA**. **Hot pink** for Marketing Studio and discount badges. **Uppercase condensed display headlines** ("TURN ANY PRODUCT INTO A VIDEO AD"). Pill chips everywhere. Badges TOP/NEW/UNLIMITED/TRENDING on menu items. [verified visually] → **Our trade dress must differ:** pick a different accent hue and do not use the lime-on-black CTA with the condensed uppercase display style.

### 2.8 Patterns worth copying vs avoiding

| Copy (pattern) | Avoid |
|---|---|
| Model picker split into **Featured / All** with one-line value props and badges ([M](https://mobbin.com/screens/0d598ef9-27e2-4e01-8f1c-e9cd14504492?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)) | Countdown "one-time offer" timers ([M](https://mobbin.com/screens/fe7c5bed-bdf9-4e60-a62d-be8205db191c?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)) |
| Credit cost on the CTA; per-tool cost in edit panels | Struck-through "discount" anchors on every CTA |
| Preset-first creation (card → upload → generate) | A cancel flow that guilt-trips ("You've already paid for this", "$8.48 in money") ([M](https://mobbin.com/screens/18525010-a092-44c4-93ec-670605c4017c?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)) |
| History with List/Grid toggle, zoom slider, metadata sidecar | Hiding unlimited caveats in hover text (§12.3) |
| `@` mentions for elements in prompts; `/` for skills | 15 top-level nav items. Group them instead (§14) |
| "Recreate" on any feed item | Default **auto-publish** of generations into Explore (toggle on profile, [M](https://mobbin.com/screens/3834ae29-f715-4343-ab3d-633e8cc88ad4?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)). Make ours **private by default** |

### 2.9 Mobbin index of the screens and flows relied on

Screens (web): [video preset flow 1](https://mobbin.com/screens/9ebbb7c2-9a92-42ac-ba45-dbbeb4c4587a?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [uploads popover](https://mobbin.com/screens/a51203f2-29bf-4fde-9b1e-02a4ae4c065d?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [image-generations popover](https://mobbin.com/screens/64702c33-f0f4-4a11-b91b-141f1c63ab15?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Kling preset picker](https://mobbin.com/screens/dc7524c2-a1eb-4cf4-b524-eb3a2fb4c8cb?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Seedance rail + history](https://mobbin.com/screens/b46ac10a-f27a-45ba-b8fa-3e054ce594e7?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Kling 5s 720p ✦10](https://mobbin.com/screens/4f4c12e7-583f-43c0-a034-cebfde8b7d49?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [upload popover](https://mobbin.com/screens/0b7b3ed8-e159-4046-a922-9da15117ebc6?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [how-it-works 1:1](https://mobbin.com/screens/d1b84ec4-3096-439d-87a0-83eea86e96fd?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [how-it-works](https://mobbin.com/screens/b0327e4b-8f72-4eb3-a341-8391f20e884b?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [project toast](https://mobbin.com/screens/25b113d8-f0c4-4f80-8ac8-d42e1711f5c6?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Seedance presets](https://mobbin.com/screens/2e45fd59-a247-4fe1-bcb2-a402a2721dfd?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [how-it-works 16:9](https://mobbin.com/screens/1b7929b8-88ac-43f7-88af-7ea9d84739dc?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Marketing Studio home](https://mobbin.com/screens/8173d516-e1cd-4af3-897b-3edb5f5e2787?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [result more-menu](https://mobbin.com/screens/2a61808f-a3bc-4d73-a543-67b32a3cf71d?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Marketing project](https://mobbin.com/screens/b00f4c60-b095-472a-8bf2-36ed997028ba?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Mixed Media "Sketch"](https://mobbin.com/screens/2a38665b-3b11-4db2-a116-a0c846dc830b?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Canvas](https://mobbin.com/screens/7e2a2284-f8e4-45bd-aaf0-f07a180ed3be?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [image model picker](https://mobbin.com/screens/0d598ef9-27e2-4e01-8f1c-e9cd14504492?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Soul 2.0 composer](https://mobbin.com/screens/0199bf2a-f25b-4783-9c45-d4f218620a86?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [image grid L](https://mobbin.com/screens/0ee48fec-bc56-409e-ba7c-fb23d26dc854?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [image grid S](https://mobbin.com/screens/196a10c2-79e7-4c73-8dd8-7a5a0159c4af?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Mixed Media gallery](https://mobbin.com/screens/8e439fbe-51fd-44fd-94b6-c6e519d780c7?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Color Transfer](https://mobbin.com/screens/0435c620-0a6f-40ea-8450-80c79dde72bf?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Nano Banana Pro empty](https://mobbin.com/screens/7f689b3d-d086-47a0-96f0-cdb86d9f3345?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Angles ✦0.2](https://mobbin.com/screens/03d56c23-a225-4d13-bf27-d7e42e7e498f?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Soul result](https://mobbin.com/screens/b6a4fd3f-ae6e-4c90-beb9-e38692c0906e?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Soul quality](https://mobbin.com/screens/1b55d859-32a4-41c7-8455-e7aec6966e02?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Angles ×12](https://mobbin.com/screens/14d9918e-48a4-4880-8679-6aeb597121c2?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Angles zoom](https://mobbin.com/screens/133984af-237d-41b4-aefc-2731e057829c?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Cinema style settings](https://mobbin.com/screens/34a46a36-d6e9-4c89-823a-97e081292aec?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Color grading B&W](https://mobbin.com/screens/974ef91a-b28e-47fa-b8a3-e9a4f1f0f2f5?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Color grading none](https://mobbin.com/screens/30f0ebff-91a8-4c11-bc28-543927bcf945?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Explore community](https://mobbin.com/screens/0a05b63a-f7da-4700-9527-96b607c87e6d?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Viral presets](https://mobbin.com/screens/bbefe7c9-5580-444a-9380-976d40926f82?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Community feed](https://mobbin.com/screens/a9fc5aaa-ed94-4307-9b3d-2e4afe6775e2?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Explore Canvas hero](https://mobbin.com/screens/9d4bc244-1dbf-44dd-b57c-09db9e53d19c?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Layer Mixed Media](https://mobbin.com/screens/94ae0b71-937e-4f76-8f20-6285100ea0e2?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [feed + pricing](https://mobbin.com/screens/a441fc2d-2ab9-40eb-beff-55aba4a39199?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [post comments](https://mobbin.com/screens/44bc6c89-85fd-45d2-bb60-918c2f6313a1?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [post composer](https://mobbin.com/screens/e562720c-ea71-4f71-838b-ada3494538f9?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [logged-out Explore](https://mobbin.com/screens/c9cfacab-a126-4f36-897a-d9c91a3c6c9f?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Originals rows](https://mobbin.com/screens/084ea6ae-141e-4913-856a-0f812a28f00e?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Pricing](https://mobbin.com/screens/61fe9754-1f11-47bb-ac4a-04279babf3c7?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [account menu](https://mobbin.com/screens/a243ff1a-c629-49c0-9b12-d4d3e9fd1906?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [pricing promo](https://mobbin.com/screens/fe7c5bed-bdf9-4e60-a62d-be8205db191c?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Subscription](https://mobbin.com/screens/ba7bc49d-8289-49e0-b082-40a819784d53?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [plan comparison modal](https://mobbin.com/screens/6a7ec354-b52f-4fe6-a6ff-20eda257b4b4?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [profile](https://mobbin.com/screens/3834ae29-f715-4343-ab3d-633e8cc88ad4?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [cancel flow](https://mobbin.com/screens/18525010-a092-44c4-93ec-670605c4017c?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Soul landing](https://mobbin.com/screens/c0263c9f-048c-4ea0-bf6a-09af9bce20c7?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Video mega-menu](https://mobbin.com/screens/96055850-dfbc-4d05-a443-4d7ad853c898?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Image mega-menu](https://mobbin.com/screens/11ff41bd-ad25-4092-8fee-f7b52955a67d?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Supercomputer home](https://mobbin.com/screens/b3d37b95-b6a7-4d0b-a069-4239a27452f1?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Cinema Studio home](https://mobbin.com/screens/4f9bf6e8-b81e-4d3b-8547-763160488647?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Soul AR menu](https://mobbin.com/screens/9425a248-fe7c-497c-ad1e-c05ef7d6c3a6?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Url-to-Ad styles](https://mobbin.com/screens/41659a5b-32d0-4c73-9c58-7d477ea3bc03?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [All-presets modal](https://mobbin.com/screens/796fecf5-cbb6-4cd9-add8-e3a07d054041?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [My Generations filter](https://mobbin.com/screens/3f74186c-04ce-4a31-8c65-fe6a292cfc4d?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).

Flows (web): [Video](https://mobbin.com/flows/bc7783b0-2942-4194-9f08-b60ac54de15e?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Creating a video](https://mobbin.com/flows/d52f6d7a-66ba-4ed9-a637-0a3e9d9979c7?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Generating a product ad](https://mobbin.com/flows/cb92c0b7-2ff8-41e0-a809-dbb1d70e0668?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Vibe Motion](https://mobbin.com/flows/6e075a62-3974-40f1-90e4-9e1c1e7085c6?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Mixed media](https://mobbin.com/flows/08b5e423-7c2f-4ba1-a639-705d70585e18?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Creating an AI influencer](https://mobbin.com/flows/fe0b61fd-e9cf-45a2-a3da-7b36ea70804a?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [AI influencer](https://mobbin.com/flows/a1726fe0-86dd-4ecf-a4c3-31d31e2b2495?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Character details](https://mobbin.com/flows/69d29d0c-7a33-40df-8178-d30d2e53915d?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp) · [Creating an employee (Supercomputer)](https://mobbin.com/flows/20aaeafb-7714-413b-8f46-478cbe65df90?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).

> ---
>
> **Your Mobbin AI usage is high this month**
>
> Usage is unlimited during beta. If your usage stays at this level, you may need to purchase more credits once limits take effect. [View usage and plan options](https://mobbin.com/settings/billing-and-usage?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)

---

## 3. Image generation

### 3.1 Image model catalog (CLI `job_set_type` ↔ display name) [verified: higgsfield-ai/cli MODELS.md 2026-10-17; models_explore image snapshot 2026-09-26; skills model-catalog.md 2026-11-05]

"Unlim" means the catalog flags `supports_unlim: true`, so the model can be inside an Unlimited window.

| Display name | ID | Provider | Aspect ratios | Resolution / quality | Max refs | Notable params | Unlim | Generic name |
|---|---|---|---|---|---|---|---|---|
| Higgsfield Soul 2.0 | `text2image_soul_v2` / `soul_v2` | Higgsfield | 1:1 16:9 9:16 4:3 3:4 3:2 2:3 | `1.5k` / `2k` (maps to 720p / 1080p) | 1 | `soul_id` (custom_reference_id), `style_id` (not with an image ref), batch 1/4, enhance, seed | ✓ | House photoreal / fashion model |
| Soul Cinema | `soul_cinematic` | Higgsfield | +21:9 | 1.5k/2k | 1 | `soul_id` | — | House cinematic-still model |
| Soul Cinema Studio | `soul_cinema_studio` | Higgsfield | as above | 1.5k/2k | — | `style_id`, `enhance_prompt` | — | Cinematic still with styles |
| Soul Cast | `soul_cast` | Higgsfield | **16:9 only** | — | 0 | `budget` (default 50) | — | Actor generator (§7.2) |
| Soul Location | `soul_location` | Higgsfield | 9 ARs incl. 9:21 | fixed | 0 | prompt only | — | Location generator |
| Higgsfield Soul (v1, legacy) | `higgsfield-ai/soul/standard` (API) | Higgsfield | 7 ARs | 720p/1080p | — | `style_id`, `style_strength` 0–1, batch 1/4 | — | — |
| Cinema Studio Image 2.5 | `cinematic_studio_2_5` | Higgsfield | 10 ARs incl. 21:9 | 1k/2k/4k | 14 | `batch_size`, `mode` | — | Cinematic camera-rig stills |
| Marketing Studio Image / DTC Ads | `marketing_studio_image` / `ms_image` | Higgsfield | up to 15 ARs | 1k–4k, quality low–high | 14 | `brand_kit_id`, `style_id`, `product_ids`, batch 1–20 | — | Ad image generator |
| Image Auto | `image_auto` | Higgsfield router | 5 | — | 14 | auto-picks a model from intent | — | Auto model |
| Higgsfield Popcorn | (UI) | Higgsfield | — | — | 4 | up to 8 consistent frames | — | Storyboard generator (§7.5) |
| Nano Banana Pro | `nano_banana_2` (alias `nano_banana_pro`) | Google | 10 | 1k/2k/4k (default 2k) | 14 | — | ✓ | — |
| Nano Banana 2 | `nano_banana_flash` | Google | +auto | 1k/2k/4k | many | `is_inpaint` + `mask` | ✓ | — |
| Nano Banana 2 Lite | `nano_banana_2_lite` | Google | +auto | 1k only | 14 | `thinking` MINIMAL/HIGH, inpaint | — | — |
| Nano Banana | `nano_banana` | Google | 10 | — | 8 | — | ✓ | — |
| GPT Image 2 | `gpt_image_2` | OpenAI | 11 incl. auto | 1k/2k/4k; quality low/med/high | many | `background` transparent; `is_inpaint` + `mask` | ✓ | — |
| GPT Image 2.5 | `gpt_image_2_5` | OpenAI | 15 incl. 27:16 / 16:27 | 1k–4k; quality low/medium/high/**xhigh/max** | 16 | `variant` flare/sunburst, transparent bg | — | — |
| GPT Image 2.6 Sunburst / Flare | `gpt_image_2_6` / `gpt_image_2_6_flare` | OpenAI | — | — | — | `output_format` png/jpeg/webp/**gif** (animated)/**svg** | — | — |
| GPT Image 1.5 / OpenAI Hazel | `openai_hazel` | OpenAI | 1:1 3:2 2:3 auto | quality low/med/high | 16 | "best text rendering" | — | — |
| Seedream 4.5 | `seedream_v4_5` | ByteDance | 8 | quality basic/high (4K) | 14 | — | ✓ | — |
| Seedream 5.0 Lite / Flash / Pro | `seedream_v5_lite` / `seedream_5_0_flash` / `seedream_v5_pro` | ByteDance | up to 9 | Pro/Flash 1k/1.5k/2k (+ width/height) | 10 (Pro) | Pro: `remove_bg`, `is_inpaint`; point/lasso editing [docs-summary] | Lite/Pro ✓ | — |
| Seedream 5.5 | (new) | ByteDance | — | 1K/1.5K/2K/**4K** (added 2026-11-26) | — | — | ? | [docs-summary, changelog] |
| FLUX.2 | `flux_2` | Black Forest Labs | 5 | 1k/2k | many | `variant` pro/flex/max | ✓ | — |
| FLUX.2 Pro Outpaint | `flux_2_pro_outpaint` | BFL | — | — | — | per-side expand −8192…+2048 px; negative values crop (crop-only runs are free) | — | Expand image |
| Flux Kontext (Max) | `flux_kontext` | BFL | 5 | — | 4 | context-aware edit / style transfer | — | — |
| FLUX 3 Image | (new, about 2026-11-12) | BFL | — | — | — | — | ? | [docs-summary] |
| Kling O1 Image | `kling_omni_image` | Kuaishou | 9 incl. auto | 1k/2k | 10 | — | ✓ | — |
| Grok Image / Grok Image 2.0 (Grok Imagine) | `grok_image` / `grok_image_2_0` | xAI | 10 incl. 1:2 / 2:1 | 1k/2k; mode std/quality | many | — | — | — |
| Recraft V4.1 (+Pro, Utility, Utility Pro) | `recraft_v4_1` | Recraft | 9 | 1k/2k | 0 | `model_type` standard/vector/utility/utility_vector; `colors[]` hex; `background_color` | — | — |
| Z-Image (Turbo) | `z_image` | Tongyi-MAI | 5 | — | 0 | fastest and cheapest | — | — |
| Ideogram 4.0 / 4.5 | `ideogram/v4.0` (API) | Ideogram | 23 ARs | rendering_speed TURBO/DEFAULT/QUALITY | 1 | `image_weight` | — | [verified API; 4.5 docs-summary] |
| Qwen Image 3 (+Edit) | `alibaba/qwen-image-3/*` (API) | Alibaba | 10 | 1k/2k | 3 (edit) | `enable_thinking`, negative prompt | — | [verified API] |
| Reve | (UI) | Reve | — | — | — | "Advanced image editing model" | — | [verified menu] |
| Topaz (image), Bytedance Image Upscale | `topaz_image`, `topaz_image_generative`, `bytedance_image_upscale` | Topaz / ByteDance | — | 2k/4k | 1 | variants Standard V2 / Low Res V2 / CGI / High Fidelity V2 / Text Refine; generative Redefine/Recovery; face enhancement | — | Upscale (§9) |
| Image Background Remover | `image_background_remover` | — | — | — | 1 | — | — | Remove background |
| Outpaint | `outpaint` | — | 11 incl. auto (default 21:9) | — | 1 | — | — | Expand image |
| AutoSprite | `autosprite` | Higgsfield | — | frame 32–512, 2–64 frames | 1 | `kind` idle/walk/run/attack/jump + 20 isometric directions; video_tier turbo/pro/max; remove_bg | — | Sprite-sheet maker |

**Default model picks (official skill):** general and text work → GPT Image 2.6; character or cartoon → Nano Banana 2; fashion/editorial or your own face → Soul 2.0 (+Soul ID); cinematic still → Soul Cinema; locations → Soul Location; logos and vector → Recraft V4.1 (`vector`); face edits and character sheets → Seedream 5.0 Pro; fast and cheap → Z-Image ([skills model-catalog.md](https://github.com/higgsfield-ai/skills/blob/main/higgsfield-generate/references/model-catalog.md)). [verified]

### 3.2 Image settings exposed in the UI [verified, Mobbin]

* **Model** chip with picker: Featured / All, search, badges NEW / UNLIMITED ([M](https://mobbin.com/screens/0d598ef9-27e2-4e01-8f1c-e9cd14504492?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
* **Aspect ratio** menu (Soul 2.0: 9:16, 3:4, 2:3, 1:1, 4:3, 16:9, 3:2) ([M](https://mobbin.com/screens/9425a248-fe7c-497c-ad1e-c05ef7d6c3a6?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
* **Quality/resolution**: Soul "1.5k — Fastest And Cheapest / 2k — Best Visual Fidelity" ([M](https://mobbin.com/screens/1b55d859-32a4-41c7-8455-e7aec6966e02?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)); Nano Banana Pro 1K/2K/4K.
* **Enhance** On/Off (prompt enhancer). **Batch** stepper 1–4 ("1/4"). **Reference "+"**. **CHARACTER** slot (Soul ID). **Style preset** card ("GENERAL", "SURREAL", "Change"). Inline **style chip** ("Nostalgic blue"). **Color Transfer** (New: palette from a reference [inferred]). **Draw** (sketch on the canvas to edit) ([M](https://mobbin.com/screens/7f689b3d-d086-47a0-96f0-cdb86d9f3345?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
* Generation counters ("2998 free gens left" on Soul 2.0: about 3,000 free Soul 2.0 generations on paid plans) [verified UI; the exact allowance is unknown].

### 3.3 Styles and presets

* **Soul styles**: "20+ built-in looks (editorial, retro, Y2K…)", passed as `style_id` from `higgsfield preset list soul-v2` [verified mechanism; names unverified]. The legacy Soul API default style is "General".
* **Photodump** (NEW): one photo becomes a 4-image "photo dump" in an aesthetic. Freefield's mapping uses City nights, Beach trip, Cozy home, Weekend outdoors, Mexico City, Flash editorial [verified for Freefield]. A Character-tab Photodump also offers about 29 **cartoon-show imitation presets** ("Simps", "West Park", "R&M", "Bikini Bottom", "Bricks"…) [docs-summary, OSideMedia]. **These are IP-risky. Do not replicate show-specific styles.**
* **Moodboard**: a style from several references (palette, light, texture, mood) [verified menu; mechanics docs-summary].
* **Cinema Studio image mode**: four "Cinematic models": Soul Cinema (default), Cinematic Characters, Cinematic Locations, Cinematic Cameras (camera/lens/focal/aperture stack with **All / Recommended / Saved** tabs and **+ Save setup**). There are 8 aspect ratios with 16:9 and 21:9 tagged "Cinematic" [docs-summary, OSideMedia].

### 3.4 Image post-tools toolbar ([M angles](https://mobbin.com/screens/03d56c23-a225-4d13-bf27-d7e42e7e498f?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M ×12](https://mobbin.com/screens/14d9918e-48a4-4880-8679-6aeb597121c2?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M grade](https://mobbin.com/screens/974ef91a-b28e-47fa-b8a3-e9a4f1f0f2f5?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [flow relight](https://mobbin.com/flows/69d29d0c-7a33-40df-8178-d30d2e53915d?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)) [verified]

| Tool | Controls seen | Cost seen | Generic name |
|---|---|---|---|
| Overview | metadata | — | Info |
| **Color Grading** (New) | Presets: **None, Natural, B&W Film, Split Tone, Soft Skin, Soft Nature R…, Cinematic, 16mm Film, Old Lens**. Toggles with expanders: **Color Correct, Soften Details, Bloom, Halation, Lens Instructions, Exposure, Film Grain**. Buttons: Reset, a download icon (exact function unknown), **Apply edits** | not shown | Grade |
| Upscale | (not captured) | — | Upscale |
| Enhancer | (not captured; likely skin/detail enhancer) | — | Enhance |
| **Relight** | Quick select **Top/Front/Right/Left/Back/Bottom**; drag sphere for light direction; **Soft/Hard**; Brightness 0–100%; Color hex | ✦2.0 | Relight |
| Inpaint | brush mask + prompt ("Select an area, describe the change") | — | Inpaint |
| **Angles** | Drag-sphere camera; **Rotation**, **Tilt**, **Zoom** sliders; checkbox **"Generate from 12 best angles"** (Rotation/Tilt become "All angles") | ✦0.2 single; ✦2.4–2.6 for 12 | Angles / turnaround |

---

## 4. Video generation

### 4.1 Video model catalog [verified: CLI MODELS.md; models_explore video snapshot 2026-09-26; public-API schemas 2026-11-26; skills catalog 2026-11-05]

| Display name | ID(s) | Provider | Duration | Res / mode | Audio | Inputs / refs | Modes and special params | Unlim | Status |
|---|---|---|---|---|---|---|---|---|---|
| **Seedance 2.5** (official default) | `seedance_2_5`; API `bytedance/seedance-2.5/{text-to-video, image-to-video, reference-to-video, video-edit, video-extend}` | ByteDance | **4–30 s** | 480p/720p/1080p (4K outside the US since 2026-11-11 [docs-summary]); bitrate standard/high | native, on by default | start/end image (in `omni_reference`); refs up to **30 img / 10 video / 10 audio** (API) | `mode` **t2v / omni_reference / video_edit / video_extension**; `extension_mode` forward/backward | — (7-day bonus) | live |
| Seedance 2.0 | `seedance_2_0` | ByteDance | 4–15 s | 480p–**4k**; mode std/fast (fast is 480/720 only) | on | ≤9 images (including start/end), ≤3 video, ≤3 audio, ≤12 total | `genre` auto/action/horror/comedy/noir/drama/epic; bitrate | ✓ | live |
| Seedance 2.0 Mini / Fast | `seedance_2_0_mini` | ByteDance | 4–15 s | 480p/720p | on | as 2.0 | budget | ✓ | live; "Exclusive Unlimited Seedance 2.0 Mini (BytePlus)" promo |
| Seedance 1.5 Pro | `seedance1_5` | ByteDance | 4/8/12 s | 480p–1080p | on | start/end | — | (was 365-day unlim) | live |
| **Kling 4.0** | (new, 2026-10-15/21) | Kuaishou | **3–30 s** | 720p/1080p on Higgsfield (Kling's own spec lists 4K) | stereo audio, multilingual dialogue | up to 10 keyframes | Edit video tab [docs-summary] | ✗ credit-only, no free gens | live |
| Kling 3.0 | `kling3_0`; API `kling-video/v3.0/{std,pro,4k}/{t2v,i2v}` | Kuaishou | 3–15 s | mode **std/pro/4k** | `sound` on/off (off is cheaper) | start + end frame | `multi_shots` (≤6 shots / 15 s), `cfg_scale` 0–1, **Elements** | ✓ (7-day windows) | live |
| Kling 3.0 Turbo | `kling3_0_turbo` | Kuaishou | 3–15 s | 720p/1080p | native | start only | fast/cheap | — | live |
| Kling 3.0 Omni (O3): FLF / image-ref / video-ref / **video edit** | `kling_video_edit`; API `kling-video/o3/*` | Kuaishou | — | std/pro/4k | — | ≤1 video + ≤4 images (edit) | instructional edit of source video | — | live |
| Kling O1 (Omni) video, edit, reference | API `kling-video/omni/*` | Kuaishou | 3–10 s edit input | 720p | — | up to 7 refs | "Kling O1 Edit" in the menu | — | legacy |
| Kling 3.0 / 2.6 **Motion Control** | API `kling-video/v3/motion-control/{std,pro}` | Kuaishou | **3–30 s** (1080p) | — | `keep_original_sound` | character image + driving video | `character_orientation` image/video | — | live (§9.6) |
| Kling 2.6 | `kling2_6` | Kuaishou | 5/10 s | — | sound | start | — | — | legacy |
| Kling 2.5 Turbo, 2.1 | API `kling-video/v2.5-turbo/*` | Kuaishou | 5/10 s | — | — | — | (2.5 Turbo was the "unlimited" model in early 2026) | — | legacy |
| Google **Veo 3.1** | `veo3_1` | Google | **4/6/8 s** | quality **basic/high/ultra**; variant preview/fast | native | start image | — | — | live |
| Veo 3.1 Lite | `veo3_1_lite` | Google | 4/6/8 (8 when both frames are set) | — | `generate_audio` (off by default) | start/end | batch volume | — | live |
| Veo 3 | `veo3` | Google | ~8 s | variant preview/fast | native | start required | — | — | legacy |
| **Gemini Omni Flash** / **1.1** | `gemini_omni`, `gemini_omni_flash_1_1` | Google | 4–10 / 3–10 s | 720p / 360p–4k | native | ≤7 images (≤5 with 1 video) | 1.1 modes text/image/reference-to-video + **edit** | ✓ (1.0) | live |
| **MAGI-2** | (new, 2026-11-25, "exclusive") | Sand AI | 4–30 s | 1080p | video and sound together | — | — | — | [docs-summary] |
| **Wan 3.0 / 3.0 Prime** | `wan3_0`, `wan3_0_prime` | Alibaba | 2–30 s (`-1` = smart duration, billed as 10 s) | 480p–1080p | native | start/end + img/vid/audio refs | `enable_thinking` | — | live |
| Wan 2.7 | `wan2_7` | Alibaba | 2–15 s | 720p/1080p | synced audio | start/end + 1 audio | — | ✓ | live |
| Wan 2.6 | `wan2_6` | Alibaba | 5/10/15 s | 720p/1080p | — | img/vid/audio refs | — | — | legacy |
| MiniMax Hailuo 2.3 (+fast) / 02 | `minimax_hailuo` | MiniMax | 6/10 s | 512/768/1080 | no | start/end | `variant` minimax / -fast / -2.3 / -2.3-fast | — | live |
| **MiniMax H3 / H3 Max** | `minimax_h3`, `minimax_h3_max` | MiniMax | 4–15 / 5–15 s | 2K / 480p–768p | native | start/end + img/vid/audio refs | batch 1–4 | — | live (used in faceless pipeline) |
| Grok Imagine (video) / **1.5** | `grok_video`, `grok_video_v15` | xAI | 1–15 / 2–15 s | 480p–1080p | native, audio ref | start **required** (1.5) or ≤7 refs | — | — | live; **credits are charged at start** [docs-summary] |
| **HappyHorse 1.0 / 1.1** | `happy_horse_video`; API `alibaba/happy-horse/*` | Alibaba | 3–15 s | 720p/1080p | — | start / refs | "Alibaba's #1 ranked video and audio model" | — | live |
| **LTX 2.5** Fast/Pro | API `lightricks/ltx-2.5/*` | Lightricks | 6/8/10 s | 720p/1080p; fps 24/25/50 | native | start | — | — | live (API) |
| **PixVerse V6** | API `pixverse/v6/*` | PixVerse | 1–15 s | 360p–1080p | native | start | negative prompt, seed | — | live (API) |
| **FLUX 3 Video** / **Video Edit** | `flux_3_video`, `flux_3_video_edit` | BFL | 5–20 s | 720p/1080p | synced | start/end + refs; **continuation** | edit: first 15 s, **1 credit/s** | — | live |
| Cinema Studio Video (v1, v2, 3.0, 3.5, **4.0**) | `cinematic_studio_*` | Higgsfield wrappers | up to 15 s (3.x); **4–30 s (4.0)** | up to 1080p (3.0 API: 4k) | native | see §10.1 | genre, speedramp, camera / lens / light / palette | — | live |
| Marketing Studio Video | `marketing_studio_video` | Higgsfield | 4–15 s (catalog says 12–15) | 480p–1080p | optional | avatars, products, hook, setting, ad reference | 9 modes (§6.2) | — | live |
| Ad Multiplier | `ad_multiplier` | Higgsfield (Seedance 2.5) | 4–30 s | 480p–1080p | — | — | many edited variants of one ad | — | live |
| Genjutsu (Motion Transfer / Object Swap) | `hf_mult_motion_control`, `hf_mult_replace_object`; API `higgsfield/genjutsu/*` | Higgsfield | source 4–30 s | 480p/720p(/1080p) | — | source video + ≤8 ref images | — | — | live (§9.6) |
| **Sora 2 / Pro** | `sora2-video` (internal) | OpenAI | 4/8/12 s | — | — | — | — | — | **Retired**: the OpenAI API shut down **2026-09-24** ([dev.to](https://dev.to/mr_manushukla/sora-2-and-the-videos-api-shut-down-on-24-september-2026-the-migration-and-the-real-cost-per-second-bek)). Still listed in the June menu, so removal is likely [inferred] |
| Higgsfield **DoP** Lite / Standard / Turbo | — | Higgsfield (2025 I2V) | 3–5 s | 720p | — | image | motion presets | — | **legacy, not in API catalog** [docs-summary] |
| `higgsfield_preset` | — | Higgsfield | — | — | — | 1 image | "legacy image-to-video for an existing preset ID" | — | legacy |

### 4.2 Video settings exposed (union across UI and API) [verified]

| Setting | Values seen | Notes for us |
|---|---|---|
| Start frame / End frame | optional image tiles (Kling, Seedance, Wan, Veo Lite, Hailuo) | Keyframe interpolation; the end frame of shot A becomes the start of shot B |
| Multi-shot | toggle + `multi_prompt[]`, `multi_shot_mode` auto/custom | In-model shot cuts, ≤15 s |
| Duration | model-specific integers (see 4.1) | Show the allowed set per model |
| Aspect ratio | 16:9, 9:16, 1:1, 4:3, 3:4, 21:9, auto | Per model |
| Resolution / quality / mode | 480p/720p/1080p/4k; std/pro/4k; basic/high/ultra | Main cost driver |
| Bitrate | standard / **high** (UI row "Bitrate: High") | Seedance |
| Audio | on/off (`sound`, `generate_audio`) | Off is cheaper on Kling 3.0 |
| Enhance prompt | toggle | — |
| Elements (@) | characters, locations, props | §7.4 |
| Genre | auto, action, horror, comedy, noir, drama, epic (+ western, suspense, intimate, spectacle on CS v2) | — |
| Speed ramp | auto, linear, slowmo, speedup, fast_to_slowmo, slowmo_to_fast, super_slowmo, impact (+ custom curve in CS 2.5) | §4.4 |
| cfg_scale | 0–1 (prompt adherence) | Kling and CS v2 |
| Batch | 1–4 | — |
| Preset | `preset_id` (camera / VFX preset) | §4.3 and §5 |
| Motion strength | not exposed on current models [inferred; was a DoP-era control] | — |
| Seed | Only some APIs (PixVerse, Wan, HappyHorse). **No seed on Seedance**, so "draft at 480p then re-render the same take at 1080p" is impossible [docs-summary, OSideMedia] | **Big opportunity**: our Director should keep seeds where providers allow |

### 4.3 Camera-motion preset catalog (complete as far as public evidence allows)

**Structure on Higgsfield.**
1. The **Camera Controls** library: "50+" on the page heading; **66 named tiles as of 2026-11-17** per one review [docs-summary].
2. **Viral/VFX presets** (§5), shown per model family with tabs. About 100 unique names expand to about **1,900 per-model variants** [docs-summary, OSideMedia field pull 2026-07-18].
3. **Cinema Studio** systems (§4.4).

Sources merged: OSideMedia `higgsfield-camera` skill (2026-09-26); the official Camera Controls tile names quoted in search (Hero Cam, Focus Change, Lazy Susan, Robo Arm, Super Dolly In/Out, YoYo Zoom); the public-API **Cinema Studio 4.0 `camera_movement` enum** [verified]; the Cinema Studio 2.5 Director Panel; and the 47-item Wan-effects camera list in the OSS lookalike [verified for that repo]. Where Higgsfield coined a name, the **generic name** column gives our neutral replacement.

**A. Push / pull, dolly and zoom**

| Higgsfield name | One-line description | Generic name |
|---|---|---|
| Dolly In / Dolly Out | Smooth physical move toward or away from the subject | Push in / Pull out |
| Super Dolly In / Out | Exaggerated fast rush toward, or yank away from, the subject | Rush in / Rush out |
| Dolly Zoom In / Out (incl. "Fast" variants) | Dolly and opposite zoom together: the subject holds size while the background warps (vertigo) | Vertigo shot |
| Zoom In / Zoom Out; Slow Zoom In/Out (CS 4.0) | Optical zoom without camera travel | Zoom in/out, slow zoom |
| Crash Zoom In / Out ("crush-zoom" in the CS 4.0 enum) | Sudden snap zoom for shock or emphasis | Snap zoom |
| YoYo Zoom | Rapid in-and-out zoom bounce (comedy, high energy) | Zoom bounce |
| Eyes In | Push all the way into the subject's eyes [docs-summary] | Eye push |
| Mouth In / Zoom Into Mouth | Camera dives into an open mouth as a transition | Mouth dive |
| Through Object In / Out (Zoom In/Out Through Object) | Passes through a keyhole, window or gap into or out of a new space | Pass-through |
| Focus Change / Rack Focus / Focus Shift | Focus pulls between foreground and background planes | Rack focus |
| Crane Punch-In | Rising crane that ends in a push | Crane push |

**B. Lateral and tracking**

| Higgsfield name | Description | Generic name |
|---|---|---|
| Dolly Left / Right; Truck Left/Right; Slider Left/Right | Lateral translation alongside the scene | Truck / slider |
| Pan Left / Right | Rotation on a fixed tripod | Pan |
| Whip Pan | Very fast blurred pan, often a transition | Whip pan |
| Tracking / Side Tracking / Camera Follows | Follows a moving subject from behind or the side | Follow / side track |
| Arc Left / Arc Right / Arc Shot | Semicircular sweep around the subject | Arc |

**C. Vertical**

| Higgsfield name | Description | Generic name |
|---|---|---|
| Tilt Up / Tilt Down | Vertical rotation from a fixed point | Tilt |
| Crane Up / Crane Down (Jib Up/Down in Cinema Studio) | Camera rises or descends on an arm | Crane / jib |
| Crane Over The Head / Crane Overhead | Rises to a top-down view directly above the subject | Overhead crane |
| Pedestal Up / Down | Vertical translation without tilt | Pedestal |
| Levitation | Dreamlike slow upward float | Float up |
| Overhead / Bird's-eye | Static top-down perspective | Top-down |

**D. Orbit, rotation and time-freeze**

| Higgsfield name | Description | Generic name |
|---|---|---|
| 360 Orbit / Orbit Around / Drone Orbit | Full circle around the subject | Orbit 360 |
| Lazy Susan | Slow turntable rotation with the subject centered (product, costume) | Turntable |
| 3D Rotation | Subject or object spins in 3D (logo, product) | Object spin |
| 360 Roll | Camera rolls around the lens axis | Barrel roll |
| Bullet Time / Matrix Shot (+ "Bullet Time Scene / White / Splash" VFX) | Moment freezes while the camera sweeps around it | Time-freeze orbit |
| Robo Arm / Robot Arm | Precise motion-control arm path (product, car) | Motion-control arm |
| Glam | Slow flattering beauty move [inferred description; name from 2025 library] | Beauty move |

**E. Aerial**

| Higgsfield name | Description | Generic name |
|---|---|---|
| FPV Drone | Agile racing-drone weave through space | FPV |
| Drone Shot / Flying | Smooth aerial glide | Aerial glide |
| Aerial Pullback | Rises and pulls away to reveal the geography | Aerial reveal |
| Helicopter Shot | Wide high-altitude sweep | Heli shot |
| Earth Zoom Out | Pulls back from the subject to orbit or planet scale | Planet pull-back |
| Hyperlapse | Moving time-lapse | Hyperlapse |

**F. Body-mounted, subjective and vehicle**

| Higgsfield name | Description | Generic name |
|---|---|---|
| Handheld | Organic operator shake | Handheld |
| Snorricam | Rig on the actor: face locked, world sways | Body-mount |
| Head Tracking | Locked to the head's movement | Head-lock |
| POV / Object POV | First person, or seen from an object | POV |
| Hero Cam / Hero Run | Low heroic angle following a striding or running subject | Hero follow |
| Action Run | Low follow behind a sprinting subject | Run follow |
| Car Grip / Car Mount Cam | Camera fixed to a vehicle | Car mount |
| Car Chasing / Car Chase | Low chase alongside speeding vehicles | Chase car |
| Buckle Up | Violent turbulence shake | Turbulence |
| Rap Flex / Rap Video Cam | Low wide-angle hip-hop video swagger | Music-video low-wide |
| Wiggle | Playful jitter or wobble | Wobble |
| BTS / Behind the Scenes | Pull back to reveal a film set around the shot | Set reveal |

**G. Lens, optics and time**

| Higgsfield name | Description | Generic name |
|---|---|---|
| Static / Static shot | Locked-off, no movement | Locked |
| Fisheye (Lens) | Wide curved distortion | Fisheye |
| Dutch Angle / Canted | Tilted horizon for unease | Dutch |
| Low Shutter / Motion Blur | Slow-shutter streaking | Slow shutter |
| Lens Flare · Dirty Lens · Lens Crack | Optical artifacts overlaid | Flare, dirty lens, crack |
| Timelapse Human / Timelapse Landscape | Fixed camera, time compressed | Time-lapse (people/landscape) |

**H. Angles and shot sizes** (as prompt or preset vocabulary): Low angle, High angle, Eye level, Bird's-eye, Worm's-eye, Ground level, Canted left/right, Static oblique, Over-the-shoulder, POV, Two-shot, Cowboy; ELS, LS/WS, MLS, MS, MCU, CU, ECU, Insert. [docs-summary, OSideMedia]

**Implementation hint for us** [inferred]: these camera presets can be realised three ways. (a) Prompt templates on strong models (Seedance 2.5, Kling, Veo). (b) Camera-control LoRAs or models: Wan 2.2 Fun Camera, the 24 open Wan effect LoRAs, camera-copy from a reference clip (Freefield `camera-moves` / `camera-copy` apps). (c) Provider-native camera params where they exist. Store each preset as `{id, name, category, description, promptTemplate, providerOverrides[], thumbnailVideo}`.

### 4.4 Cinema Studio camera systems (versions differ; vocabulary follows the model) [verified for the 4.0 API enums; others docs-summary]

* **CS 2.5 Director Panel (18 + Auto)**: Static, Handheld, Zoom Out, Zoom In, Camera Follows, Pan Left, Pan Right, Tilt Up, Tilt Down, Orbit Around, Dolly In, Dolly Out, Jib Up, Jib Down, Drone Shot, Dolly Left, Dolly Right, 360 Roll, Auto.
* **CS 3.5 "Camera Moveset Style" (9)**: `classic_static`, `silent_machine`, `one_take`, `epic_scale`, `intimate_observer`, `impossible_camera`, `documentary_snap`, `raw_chaos`, `dreamy_flow` [verified in CLI MODELS.md].
* **CS 4.0 `camera_movement` (33)**: snorricam, robot-arm, tilt-up, rack-focus, tilt-down, pov, pan-left, crane-up, pan-right, crane-down, side-tracking, pedestal-up, pedestal-down, handheld, tracking, drone-orbit, dolly-zoom, aerial-pullback, static-shot, bullet-time, whip-pan, slow-zoom-in, arc-left, slow-zoom-out, arc-right, truck-right, dolly-in, truck-left, dolly-out, slider-right, crush-zoom, slider-left, helicopter-shot [verified, public-API schema].
* **Speed ramps.**
  * CS 2.5: Linear, Slow Mo, Speed Up, Impact, Auto, **Custom curve** (draggable nodes).
  * CS 3.0: Auto, Slow-mo, Ramp Up, Flash In, Flash Out, Bullet Time, Hero Moment.
  * API enums: `auto, linear, slowmo, speedup, fast_to_slowmo, slowmo_to_fast, super_slowmo, impact`.
* **Mix** (since April 2025) combines two camera moves in one shot, for example Crane Overhead + Crash Zoom In ("Mix" button next to "Change"). It began on short 3–5 s clips [docs-summary, [blog](https://higgsfield.ai/blog/Introducing-Higgsfield-Mix-Motion-Reimagined)].

---

## 5. VFX and effects presets, Effects Mix, Transitions, Mixed Media

### 5.1 How presets are packaged [verified]

* Video page: **"250+ presets for camera control, framing, and high-quality VFX — or use the general preset for manual control."** The preset picker has **tabs per model** (Kling 3.0, Kling 3.0 Turbo, Seedance 2.0 Fast, Seedance 2.0, Higgsfield…) ([M](https://mobbin.com/screens/dc7524c2-a1eb-4cf4-b524-eb3a2fb4c8cb?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
* **Viral Presets** page: "Big-budget visual effects, from explosions to surreal transformations", with chips: BASEBALL GAME, DRIFT RACING, CGI BREAKDOWN, FOOTBALL INVADER, SUMMER HAZE, KUNG FU HIT, FINAL SERVE, ANDROID ASSEMBLE, 3D RENDER, STORM GIANT, BLUE DEPTH, … ([M](https://mobbin.com/screens/bbefe7c9-5580-444a-9380-976d40926f82?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)). Other names seen: NIGHTLINE, NEON CITY, SOUL FIGHTER, APEX HUNTER, IN THE DARK, DRAGON FANTASY, GENERAL (Kling); CGI BREAKDOWN, FINAL SERVE, ANDROID ASSEMBLE, FREE FALL, NIGHT VISION (Seedance 2.0) ([M](https://mobbin.com/screens/2e45fd59-a247-4fe1-bcb2-a402a2721dfd?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)). Further names [docs-summary]: EARTH ZOOM, FLOAT SPIN, ELEVATE, Agamemnon, Fallen Angel, Cyclope, Bullet Time.
* MCP: `get_presets(source:'viral')` browses and `execute_preset` runs [docs-summary, OSideMedia]. In the field, these presets are a **social/viral product**: none of 13 community film productions used them; serious work free-prompts its camera.

### 5.2 VFX catalog (named effects, grouped) [docs-summary: OSideMedia `higgsfield-motion` 2026-07-26; Freefield `effects` / `morph`]

| Group | Higgsfield names (one-line gist) | Generic group name |
|---|---|---|
| Transformation and body | Animalization (becomes an animal), Werewolf, Cyborg (mechanical parts), Turning Metal, Disintegration (particles), Gas Transformation (smoke), Clone Explosion, Monstrosity, X-Ray, Freezing (ice), Tattoo Animation, Hair Style (rapid restyle), Luminous Gaze (glowing eyes), Black Tears, Head Off, Head Explosion, Duplicate, Ghoulgao (ghoul) | Transformations |
| Elemental | Air Bending, Water Bending, Earth Wave (ground ripples), Fire / Water / Earth / Air Element, Firelava, Explosion, Building Explosion, Plasma Explosion, Atomic, Flame On, Northern Lights, Nature Bloom | Elements |
| Action | Fast Sprint, Giant Grab, I Can Fly, Hero Flight, Train Rush, Bullet Time Scene / White / Splash, Levitation, Shadow Smoke, Shadow, Glow Trace (light trails), Live Concert, 3D Rotation | Action FX |
| Surreal / artistic | Multiverse, Wonderland, Portal, Glitch, Point Cloud, Wireframe, Diamond, Innerlight, Polygon | Surreal |
| Nature | Earth Zoom Out, Cotton Cloud, Sakura Petals, Garden Bloom, Aquarium, Ice Rose, Color Rain, Glowing Fish, Bubbles | Nature |
| Horror | Horror Face, Spiders from Mouth, Storm Creature, Sand Worm | Horror |
| Social / fun | Money Rain, Group Photo, Firework, "Starship Troopers" (**IP-risky name**), Thunder God, Objects Around, Balloon, Saint Glow | Party |
| Open-LoRA set (Freefield parity) | Angry face, Crying, Laughing, Surrounded by puppies, Steam from ears, Money rain, **Cakeify, Hydraulic press, Deflate, Electrify, Explode, Inflate, Squish**, Rotate 360°, plus camera effects | Squish & morph pack |
| Face-keeping transformations | Renaissance portrait, Red carpet, Selfie with younger self, Clones, Cartoon self, Marble statue, Eighty years old, Astronaut, Assassin, Baby, Bride, Classy, Princess, Robot face reveal, Knight in armour | Glow-up morphs |

**Effects Mix** (May 2025) combines several VFX in one shot, for example Dirty Lens + Push to Glass + Fire. It launched with 23 VFX presets and works with motion presets, start/end frames and image styles [docs-summary, [blog](https://higgsfield.ai/blog/Higgsfield-Effects-Mix-Lets-You-Tell-Bigger-Stories)]. **Generic name:** Stack effects.

### 5.3 Transitions [verified for Freefield; docs-summary for Higgsfield]

* **Transitions app** ("How to combine your clips"): two images (first and last frame) become a morph or transition clip. Generic name: **Morph transition**.
* Transition presets: Raven, Splash, Flame, Melt, Smoke, Seamless, Jump, Hole (portal), Roll, Fly Cam, Display, Hand, Stranger, Column Wipe, Intermission (old-cinema card). Generic names: wipe/melt/smoke/portal/whip/card transitions.

### 5.4 Mixed Media (video restyle) [verified UI; preset list from OSideMedia, docs-summary]

* **Input**: one video, **1–10 s** ("Upload video to edit — Duration required: 1-10 seconds"). **Frame rate** 4–8 FPS (stylized stepped motion). **Resolution 1K**. Per-preset **Settings** with Reset/Save, for example Background color, Mid layer color, Main object color (hex + eyedropper), Main instrument color, **Main instrument** (Gouache, Marker, Watercolor, Brush, Crayon, Pencil). Tabs **All Presets / How it works / Community**. Cost about ✦34 ([M](https://mobbin.com/screens/2a38665b-3b11-4db2-a116-a0c846dc830b?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M](https://mobbin.com/screens/8e439fbe-51fd-44fd-94b6-c6e519d780c7?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M](https://mobbin.com/screens/94ae0b71-937e-4f76-8f20-6285100ea0e2?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
* **Gallery seen**: Layer mixed media ("Stacked mixed-media composition"), Sketch ("Hand-drawn textured linework"), Canvas, Flash comic, Overexposed, Paper, Noir, Particles, Hand paint, …
* **Full list** (about 50, docs-summary): Sketch, Canvas, Paper, Akrill, Hand Paint, Paint App, Marble, Origami; Noir, Overexposed, Ultraviolet, Glow Trace, Random Glow, Northern Lights, Neon, Cold Vision, Burning Sunset, Innerlight; Particles, Point Cloud, Wireframe, Polygon, Fragments, Multiverse, Collage, Comic, Flash Comic, Pixel Game, 3D Rotation; Bubbles, Ocean, Lava, Toxic, Acid, LSD, Cannabis, Sand Worm; Vintage, VHS, J-Magazine, 60s Cafe, Renaissance; Two Color, Palette, Modern, Windows, Magazine, Tracking; Broken Mirror, Glitch.
* Generic name: **Video Restyle**. Implementation: first frame restyled + structure-preserving video control (Freefield: FLUX Klein + Union Control IC-LoRA on LTX; 16 looks).

---

## 6. Apps and templates catalog

### 6.1 Overview

* Apps are **pre-baked model + prompt + settings with an upload-only UX**. Categories on the apps directory include Trending Templates, Most Popular, Trending Now, New, **Swaps**, **Realistic Ads**, **Relight**, **Shots** ("9 unique shots from one image"), **Games & Characters**, **Extras**, **Professional** [docs-summary, [llms.txt via search](https://higgsfield.ai/llms.txt)].
* **App Builder** lets anyone build no-code generative apps from a chat description inside Supercomputer. There are "500+ apps"; publishing goes to the marketplace, and a **$100k app contest** runs via `higgsfield website contest` [verified CLI; docs-summary].
* Most complete app enumeration found: Freefield's **120 rebuilt apps**, each tagged with the Higgsfield feature it mirrors [verified, [repo](https://github.com/neuregex/freefield)].

### 6.2 Catalog: input → output → generic name

(H = Higgsfield name. "img" = photo, "vid" = video clip. Rows marked † come from Higgsfield pages or skill docs rather than Freefield.)

| Category | H app | Input → Output | Generic name |
|---|---|---|---|
| **Camera / pro** | Angles 2.0 | img (+rotation/tilt/zoom or "12 best angles") → img(s) | Angles |
| | Shots | img → **9 framings** (wide, CU, ECU, top-down, low, ±45°, 90°, from behind) | Shot pack |
| | Zooms | img → 9 zoom levels | Zoom pack |
| | Behind the Scenes | img → vid (camera pulls back to reveal the film set) | Set reveal |
| | What's Next? | img → next-shot continuations (pull back, push in, pan, someone enters, dusk, rain, tilt up, reverse) | Next shot |
| | Camera Controls / Camera Copy | img + preset **or** reference vid → vid with that camera move | Camera moves / copy move |
| | Re-shoot (camera angles) | vid → same clip from a new orbit, height or distance | Re-angle clip |
| **Ads / product** | Click to Ad / Url to Ad | product URL (or img) → video ad. Styles: UGC, Gadget Saved Me, Giant Figure, Unboxing Try On, Unboxing ASMR ([M](https://mobbin.com/screens/41659a5b-32d0-4c73-9c58-7d477ea3bc03?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)) | Link-to-ad |
| | Marketing Studio formats | product + avatar + prompt → ad. Formats: **Hyper Motion, Unboxing, UGC, TV Spot, Wild Card, Pro Virtual Try On** ([flow](https://mobbin.com/flows/cb92c0b7-2ff8-41e0-a809-dbb1d70e0668?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)) | Ad formats |
| | Ad Reference | reference ad vid + your product → recreated ad | Ad remake |
| | Ad Multiplier | ad → many edited variants (Seedance 2.5) | Ad variations |
| | Packshot | product img → closing end-card frame with tagline space | End card |
| | Giant Product | product img → product as a city-scale monument | Giant product |
| | Macroshot Product / Macro Scene | product img → macro detail / macro-in-nature | Macro shot |
| | Billboard Ad / Graffiti Ad / Truck Ad / Fridge Ad / Volcano Ad / Kick Ad | product img → product on a billboard / graffiti mural / toy truck (vid) / lit fridge / erupting volcano (vid) / boxes knocked away (vid) | Placement scenes |
| | Magic Button / Chameleon | product → glowing button transforms the scene (vid) / color-matched chameleon on product (vid) | Product magic |
| | Product placement / Realistic Ads† | product + scene → product integrated into a real scene | Product placement |
| | Poster | product img + headline → print poster | Poster |
| | UGC Factory / UGC Shot | avatar + product → UGC video / phone-photo still | UGC maker |
| | ASMR Add-On / ASMR Promo / ASMR Host / ASMR Classic | product or portrait → ASMR clip (tapping, whisper, studio mic) | ASMR clips |
| | Product Photoshoot (10 modes: product_shot, lifestyle_scene, closeup_with_person, moodboard_pin, hero_banner, social_carousel, ad_creative_pack, virtual_model_tryout, conceptual_product, restyle)† | product img → brand stills | Product photoshoot |
| | Marketplace cards† | product → compliant main image + secondary + A+ modules | Marketplace kit |
| | Brand kit† | brief → palette, SVG logos, type, mockups, brandbook PDF/PPTX | Brand kit |
| **Character / face** | Face Swap / Video Face Swap | face img + target img/vid → swapped | Face swap (consent-gated) |
| | Character Swap 2.0 / Recast | character img + vid → person replaced, motion kept | Person swap |
| | Commercial Faces | img → campaign portraits (skincare, corporate, sport, editorial) | Campaign portraits |
| | AI Headshot | selfie → studio headshot | Headshot |
| | Skin Enhancer | portrait → natural retouch | Skin retouch |
| | AI Influencer / Soul ID | traits or photos → persistent character | Character creator / lock |
| | Style Snap / Outfit Swap / Outfit Shot / AI Stylist (Try-On) / Fashion Factory / Outfit Vending Machine | person + garment → new outfit / lookbook / try-on / catalog set / items in a vending machine | Fashion pack |
| | Photodump | img → 4 aesthetic photos | Photo dump |
| **Fun / lifestyle** | Japanese Show, Rap God, Mugshot, Renaissance, Comic Book, J-Magazine, J-Poster, 60s Cafe, Giallo Horror, Burning Sunset, Mascot, Victory Card, Surrounded by Animals (Micro-Beasts), Idol (vid), Mukbang (vid), Cloud Surf (vid), Roller Coaster (vid), Meme Generator, Street Mural / Signboard | portrait or scene img → themed img or vid | Fun filters |
| **3D / game / craft** | 3D Render, 3D Figure (blister pack), 3D Rotation, Plushies, Brick Cube, Pixel Game, GTAI / Game Dump (12 game styles), Melting Doodle (vid), Paint App, Sticker Match Cut (vid), Glitter Sticker, Breakdown (knolling) | img → stylized img or vid | Toy & game styles |
| **Effects video** | Bullet Time Scene / White / Splash, Storm Creature, Transformations (15), Effects (24) | img → 3–6 s effect clip | Effect clips |
| **Edit / utility** | Upscale (img/vid), Remove BG (img/vid), Expand Image, Edit Text (keeps font), Depth Map, Reframe (vid → new aspect ratio by outpainting), SDR→HDR, Clean Plate (remove people), Day to Night, Water Simulation, Smooth & Slow-mo, Color Grade | media → processed media | Utilities |
| **Audio / lip-sync** | Lipsync Studio, Talking Avatar, Speak, Dub, Music, SFX | portrait + audio/text → talking vid; text → audio | §8 |
| **Long / social** | Shorts Studio, Clipify, Video Explainer, Vibe Motion | §10 | §10 |

### 6.3 Marketing Studio specifics [verified: CLI + skills + Mobbin]

* **Modes (9)**: `ugc` (default), `ugc_how_to`, `ugc_unboxing`, `product_showcase`, `product_review`, `tv_spot`, `wild_card`, `ugc_virtual_try_on`, `virtual_try_on`. Hook and setting are allowed only on UGC-family modes plus review.
* **Assets**: avatars (preset or custom), products (fetched from URL or created), **ad references**, **brand kits**, hooks, settings, storyboards, web products (desktop/mobile screenshots) and an **App** toggle (app-promo ads).
* **UI**: composer with **Product | App** toggle, chips **UGC ▾ / Hook ▾ / Setting ▾**, **PRODUCT** and **AVATAR** slots, 9:16 / 480p / 4s settings, and "Generate across formats" gallery ([M](https://mobbin.com/screens/8173d516-e1cd-4af3-897b-3edb5f5e2787?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)). Prompts can @mention a product and an avatar ([flow](https://mobbin.com/flows/cb92c0b7-2ff8-41e0-a809-dbb1d70e0668?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
* **Template count** is "1,500+ templates across six categories" by one account, or 40 formats by another [docs-summary, conflicting].
* Badges "Symphony × Higgsfield" on Url-to-Ad styles suggest a TikTok Symphony content partnership [inferred].

---

## 7. Characters and consistency

### 7.1 Soul ID (identity training) → generic name **Character Lock**

* Train once on **5–20 photos** (official skill), or **20+ and up to 80** (help center) [verified skill; docs-summary help center: conflict]. Takes 3–5 min (some reports 8–15). Costs **25 credits** (blog) or about 50 [docs-summary].
* Returns a `reference_id`, used as `--soul-id` / `custom_reference_id` on **Soul 2.0** and **Soul Cinema**. Variant `--soul-2` for images. Training can fail on poor photos ("5+ unique faces, well-lit") [verified skill].
* Identity carries to video through Soul-made keyframes plus image-to-video, not natively in most video models [inferred].
* UI: a **CHARACTER** slot in the image composer ([M](https://mobbin.com/screens/0199bf2a-f25b-4783-9c45-d4f218620a86?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
* Teams: "Shareable elements and Soul ID" is a Teams feature ([M pricing](https://mobbin.com/screens/61fe9754-1f11-47bb-ac4a-04279babf3c7?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).

### 7.2 Soul Cast → generic name **Actor Generator**

Creates AI actors from **parameters**, with no photos [docs-summary, OSideMedia]:
* **Genre** (14: Action, Adventure, Comedy, Drama, Thriller, Horror, Detective, Romance, Sci-Fi, Fantasy, War, Western, Historical, Sitcom), **Budget** slider (the API `budget` defaults to 50), **Era** (decades from the 1900s), **Archetype** (12 Jungian: Innocent, Everyman, Hero, Caregiver, Explorer, Rebel, Lover, Creator, Jester, Sage, Magician, Ruler), **Identity**, **Physical appearance**, **Details** (scars, tattoos, freckles), **Outfit** (7).
* Auto-generates a **backstory and character sheet** (traits, motivation, fear, flaw, strength).
* Up to 3 actors per keyframe; **Save to elements**. CS 3.0 Soul Cast is about 0.125 credits per image.

### 7.3 AI Influencer Studio → generic name **Character Creator** ([flow](https://mobbin.com/flows/fe0b61fd-e9cf-45a2-a3da-7b36ea70804a?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)) [verified]

* **Builder** accordions: Character Type (Human, Ant, Bee, Octopus, Crocodile, Iguana, Lizard, Alien, Beetle, Reptile, Amphibian, Elf, Mantis), Gender (Female, Male, Trans man, Trans woman, Non-binary), Ethnicity/Origin, Skin Color, Eye Color, Skin Conditions, Age.
* **Advanced** tabs Face / Body / Style: Eyes Type/Details, Mouth & Teeth, Ears, Horns, Face Skin Material, Surface Pattern; **Accessories & Markings** (Tattoos, Piercing, Scarification, Symbols, Cyber markings); **Rendering Style** (Hyper-realistic, Anime, Cartoon, 3D illustration).
* Shuffle (randomize), **Generate Influencer ✦2**, then **EDIT ✦2** by text. Result card ("JUPITER — A fully customizable AI influencer designed for virality") with **to-video** and save actions.
* Monetization hook: "**Earn up to $3,500 with your AI influencer**".

### 7.4 Elements (`@` references) → generic name **Cast & Props library**

* Define **Characters / Locations / Props** once and reference them with `@Name` in any prompt (Cinema Studio, Kling 3.0 Elements, Seedance refs).
* The picker has source tabs **Uploads · Image Generations · Video Generations · Elements · Liked** and categories **All · Pinned · Shared · Characters · Locations · Props**.
* Cinema Studio adds **per-character emotion per scene** (Joy, Fear, Surprise, Sadness).
* Prompt fields carry a **512-character cap**, and each element chip consumes about 80–100 hidden characters (CS 2.5) [docs-summary].
* Video composer placeholder: "Add elements using @" ([M](https://mobbin.com/screens/dc7524c2-a1eb-4cf4-b524-eb3a2fb4c8cb?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).

### 7.5 Popcorn → generic name **Storyboard**

* Generates **up to 8 consistent frames** (characters, lighting, atmosphere) from one prompt.
* **Auto mode** (prompt + frame count + story arc) or **Manual**. Up to **4 reference images**, referenced by number ("man from image one in the setting of image three").
* Cost is about 5 credits per board (blog) or 1.5 credits per image (third-party).
* It is an Image-menu "model" ("Storyboard, edit, create"). Output feeds Cinema Studio as a shot list. Popcorn also supports **recasting a role** across frames [docs-summary; [help](https://higgsfield.ai/creator-hub/help-center/ai-models/how-do-i-use-popcorn)].

### 7.6 Swaps and recasting

| H feature | What | Limits / cost | Generic name |
|---|---|---|---|
| Face Swap (image) | face → target photo | 2 free, then paid; "Unlimited" label in UI per OSideMedia | Face swap |
| Video Face Swap | face → video | — | Video face swap |
| Character Swap (image) | full person replaced | 2 credits | Person swap |
| **Recast** (Character Swap 2.0) | replace the person in a video and keep motion, lighting, voice | about 33 credits per 10 s (third-party); best with one subject and little occlusion | Actor replace |
| Higgsfield Animate (Wan 2.2 Animate) | animate a still with a driving video, or **replace** a character in a clip | — | Animate / replace |
| **Genjutsu** | **Motion Transfer** (keep the source motion and timing, new scene or subject) and **Object Swap** (change one element); source 4–30 s; ≤8 ref images; 480p/720p; **Genjutsu Lite** via API/MCP/CLI | — | Video remix |

### 7.7 Consistency techniques Higgsfield users rely on (manual today → automate in our Director)

Reference anchors · hero frame first (about 1 credit) then animate · five-view **location sheets** · motion, outfit and palette **reference sheets** · end frame of shot A becomes the start of shot B (frame-extraction loop) · `@Video` references for camera and world (but not identity) · identity block vs motion block in prompts · "2-second stillness at shot boundaries" for clean cuts [docs-summary, OSideMedia]. **Each of these is a step our Director should do automatically.**

---

## 8. Audio and talking

| H feature | What it does | Models / params | Generic name |
|---|---|---|---|
| **Lipsync Studio** (Video → Lipsync Studio) | image-to-talking and video-to-video lip-sync; 8 models in the picker; 18+ languages | **Kling 2.6 Lipsync, Wan 2.5 Speak, Kling Avatars 2.0** (1 image + audio → **1080p 48 fps, minute-long**), **Higgsfield Speak 2.0** (voice-first, priority queue), **Infinite Talk** (long-form talking), **Kling Lipsync** (vid2vid), **Sync Lipsync 3** (`sync_so`, sync_mode bounce/loop/cut_off/silence/remap). Many cap at **15 s** [docs-summary; `sync_so` verified] | **Talking Studio** |
| **Speak** | photo + line → talking clip (one pass: voice + lips + motion) | voice presets (Freefield: Warm female, Calm male, Excited, Whisper, News anchor, Relaxed) | Speak |
| Talking Avatar / UGC Factory | portrait + audio/text → presenter video | — | Presenter |
| **Higgsfield Audio** (Audio tab) | **Voiceover** (TTS), **Change Voice** (swap the speaker, keep timing), **Translate** (dub a finished video; 18 languages, other pages say 70+) | voices "Roman", "Vesper" etc.; cloning; ElevenLabs v3 inline tags | **Voice Studio** |
| `text2speech_v2` | TTS with selectable **engine** | `variant` **elevenlabs / minimax / seed_speech / vibe_voice / cozy_voice**; `voice_type` preset or element (cloned); char limits 5k / 10k / 15k [verified] | TTS |
| `inworld_text_to_speech` | TTS with **113 built-in voices** in 14 languages | game pipeline [verified] | TTS (game) |
| `qwen_audio_tts` | Qwen Audio 3.0 TTS Flash | `instruction` (expressive), 13 languages, speed/pitch, batch 1–4 [verified] | TTS |
| **Seed Audio 1.0** (`seed_audio`) | **whole-scene audio in one pass**: multi-speaker dialogue + music + SFX + ambience, about 4 speakers max | wav/mp3/pcm/ogg; sample_rate up to 48k; speech_rate −50…100; pitch −12…12; voice refs ≤2 [verified] | Scene audio |
| Voice cloning (`create_voice`) | make a reusable "element" voice from audio | consent required; usable once `is_audio_eligible` | Voice clone |
| `voice-change`, `dubbing` workflows | swap a voice / dub into another ISO-639-3 language | no cost estimate available [verified CLI] | Re-voice / dub |
| Sonilo Music | text → music bed (duration param) | "game pipeline only" in catalog | Music |
| Mirelo Text-to-Audio | text → SFX / foley (duration) | — | SFX |
| `speech2text` | transcription | utility [verified list] | Transcribe |
| In-video native audio | Veo 3.x, Kling 2.6+/3.0/4.0, Seedance 1.5/2.x, Wan 2.7/3.0, MAGI-2, Gemini Omni, Grok, LTX, PixVerse | toggle per model | Native audio |

**Known lip-sync failure modes** [docs-summary]: best at 3–8 s, MCU framing, one speaking face, locked camera. Teeth blur. Background faces do not sync. **This is an opportunity:** our Director can plan dialogue shots inside those constraints automatically and run a lip-sync QA score.

---

## 9. Edit and enhance

| Capability | Higgsfield implementation | Generic name |
|---|---|---|
| Edit image by instruction | Nano Banana / GPT Image / Seedream 5 / Flux Kontext / Qwen Image Edit / Reve; image tool "Edit" | Edit image |
| Inpaint | brush mask + prompt (`is_inpaint` + `mask` on GPT Image 2, NB2, Seedream 5 Pro) | Inpaint |
| Draw to Edit | sketch over an image to direct the change (also a Photoshop/Premiere plugin tool) | Sketch edit |
| Relight | §3.4 panel (direction sphere, soft/hard, brightness, color) | Relight |
| Color grading | §3.4 presets + toggles; `color_grading_lut` utility (LUT export) | Grade / LUT |
| Upscale image | Topaz (Standard V2, Low Res V2, CGI, High Fidelity V2, Text Refine; generative Redefine/Recovery; face enhancement), ByteDance upscale 2k/4k | Upscale |
| Upscale video | **Topaz video** (1080p/2160p + enhancement + **frame interpolation**), **ByteDance video upscale** (1080p/2k/4k, fps 24–60, presets common/aigc/short_series/ugc/old_film, standard/pro), `video_upscale` | Video upscale |
| Deflicker | `video_deflicker` | Deflicker |
| Background removal | `image_background_remover`, `video_background_remover`, `sam_3_video` (masks) | Remove BG |
| Outpaint / expand | `outpaint`, FLUX.2 Pro Outpaint (per-side) | Expand |
| Reframe video | workflow `reframe` (new aspect ratio + resolution) | Reframe |
| Product placement | Realistic Ads app, Product-to-Video (2025), Marketing Studio | Product placement |
| **Draw-to-Video** | upload or generate an image, **draw arrows, frames and short captions** (2–3 numbered actions recommended; ≤3–4 inserted images) → video; 2025 docs say Veo 3 / Hailuo 02 only. CLI workflow `draw_to_video`: **source video + edited sketch frame + timestamp + prompt** → edited video (a newer "draw on a clip to edit") [verified CLI; docs-summary UI] | Sketch-to-motion |
| Sketch-to-Video (Sora 2) / Sketch-to-Real | sketch → video (retired with Sora) / sketch → photo | Sketch-to-photo |
| **Video edit (instructional)** | **Edit Video tab** ("Edit scenes, shots, elements"): Kling O1 Edit → **Kling 3.0 Omni (O3) Edit** (≤1 video + ≤4 images, std/pro/4k), **Seedance 2.5 `video_edit`** (billed by source duration), **FLUX 3 Video Edit** (1 credit/s, first 15 s), **Gemini Omni Flash 1.1 edit**; Kling 4.0 edit tab [docs-summary] | Edit video |
| **Motion transfer / animate** | **Kling 3.0 Motion Control** (character img + driving vid 3–30 s, 1080p; scene from image or video; orientation image/video; motion library or upload), **Genjutsu Motion Transfer**, Wan Animate | Motion transfer |
| Video extension | Seedance 2.5 `video_extension` (**forward/backward**), FLUX 3 continuation | Extend |
| Frame extraction | grab start/end frame of any video to reuse as a keyframe (Cinema Studio) | Frame grab |
| 3D | image/multi-image/text → GLB (Meshy 5/6/7, Tripo H3.1, Hunyuan3D v3/v3.1, SAM 3 3D Objects / 3D Body), rigging + an animation library of about 680–697 clips (`animation_action_id` 0–696), remesh, retexture; Gaussian-splat **3D Mode** inside CS 2.5 | 3D lab (P2) |
| Virality Predictor (`brain_activity`) | finished video → hook, attention, retention, virality score; peak second; report link | Attention score |
| Video Analysis | uploaded video or YouTube link → scene-by-scene breakdown (3–5 min; less accurate on long videos) | Scene breakdown |

---

## 10. Pro and agentic surfaces

### 10.1 Cinema Studio → generic name **Film Studio** (versions coexist; the user picks one)

| | 2.5 | 3.0 (Business/Team only at launch) | 3.5 | **4.0** (launched Aug–Oct 2026) |
|---|---|---|---|---|
| Engine [inferred] | Kling-class | Seedance 2.0-class (`prompt_language` en/zh) | Seedance-class | Seedance 2.5-class (same four modes) |
| Max duration | 12 s (multi-shot ≤6 scenes) | 15 s (≤6 scenes) | 4–15 s | **4–30 s** (API) |
| Video resolution | ≤1080p | 720p UI (API also lists 4k) | 480p/720p/1080p | 480p/720p API (official skill says up to 1080p) |
| Audio | on/off | native stereo | on/off | **on by default** |
| Camera | Director Panel (18) + **optical stack**: 6 bodies, 10–11 lenses, focal 8/14/35/50 mm, aperture f/1.4–f/11 | Smart (auto camera) or Custom | Camera pill: 3 bodies (Clean Digital / Fine Film / Raw 16mm), 5 lenses, focal 8/14/35/50/75, aperture f/1.4 / f/4 / f/11; Moveset style (9) | `camera_model` (modern, 35mm-film, 8mm-film, dv-camcorder), `camera_lens` (clean-sharp, anamorphic, vintage-anamorphic, warm-vintage, halation-vintage), `camera_aperture` (f/1.4, f/4, f/11), `camera_movement` (33) |
| Look | built-in **color-grade suite** on keyframes (temp, contrast, saturation, sharpness, highlights, grain, exposure, bloom) | — | Style pill: 8 palettes (naturalistic_clean, bleached_warm, hyper_neon, teal_orange_epic, sodium_decay, cold_steel, bleach_bypass, classic_bw), 6 lights (soft_cross, contre_jour, overhead_fall, window, practicals, silhouette), or a **Manual Style** text (≤2,000 chars) | `color_palette`: **50 named palettes** (evocative names; do not copy), `light` (same 6), **`era`** (1960s/1980s/1990s/2000s/2020s), **`pacing`/tempo** (chaotic/dynamic/calm/single-shot), `genre` (epic/drama/noir/comedy/horror/action) |
| Refs | Reference Anchor, Elements | @ refs: 9 img / 3 vid / 3 audio, ≤12 files, ≤15 s combined | as 3.0 | **30 img / 10 vid / 10 audio** (API); "up to 50 references" claimed |
| Extras | **3D Mode** (Gaussian splat of a still), **Grid generation** (2×2/3×3/4×4 variations for 1 credit), Soul Cast, frame extraction, object/person insertion, **clustering** of generations by prompt | Smart shot control | **AI Director toggle** (behavior undocumented), batch size, image mode (4 Cinematic models) | modes **t2v / omni_reference / video_edit / video_extension** |
| Cost | — | 48 credits per generation [docs-summary] | ✦14 at 480p 4s (UI) | 15 credits for 480p 5s t2v (CLI estimate) |

Sources: CLI MODELS.md [verified], public-API schema [verified], OSideMedia cinema skill [docs-summary], [CS home](https://mobbin.com/screens/4f9bf6e8-b81e-4d3b-8547-763160488647?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [style modal](https://mobbin.com/screens/34a46a36-d6e9-4c89-823a-97e081292aec?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).

**Generic UX we should match:** three pills (Genre · Look · Camera), each defaulting to Auto, opening a panel. The camera panel models camera body, lens, focal length, aperture and movement. Era and tempo controls. Saved "camera setups". Per-shot settings strip.

### 10.2 Canvas → generic name **Flow Canvas**

* An infinite board with typed nodes: **Prompt, Image generator, Video generator, Voice/audio generator, LLM assistant node, Style/motion, Render output, References (Upload, Assets)**. Edges are type-aware; fan-out is free.
* Models inside Canvas: Soul 2.0, Seedance 2.0, Kling 3.0, Wan 2.7, Veo 3.1, GPT Image 2, Nano Banana Pro.
* **Building the graph is free; you pay only when a node runs.** Boards save as **templates**. Assets drop in as nodes.
* **Shared Canvas**: live multi-user editing, auto versioning, node-attached comments, plus Team Chat and Share ([M](https://mobbin.com/screens/7e2a2284-f8e4-45bd-aaf0-f07a180ed3be?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)). In-canvas chatbot "**Higgsie**".
* Named patterns: Simple Seedance; **Extend Video** (last-frame chaining); Image Edit (multi-reference); **StoryBoard With Elements** (Assets → Story → Prompts columns plus an LLM node); **Long Video fan-out**.
* Unlimited never applies in Canvas [docs-summary].

### 10.3 Supercomputer (agent) → generic name **Agent** (ours: **Director**)

* Launched May 2026. A chat agent that **plans steps, routes models, runs them and assembles results**.
* **Smart vs Efficient mode**, with a selectable **LLM** (GLM 5.2, Claude Opus 4.8/4.6, Gemini 3.5 Flash/3.1 Pro; "GPT-6.1 Sol" added in Nov 2026 [docs-summary]).
* **Employees** (custom agents with persona, e.g. "Personal Clipper"), **Skills** (e.g. `ad-creative`, `higgsfield-app-builder`), **Connectors** (Slack, Google Drive, Notion, Figma; "40+ tools"), **Memory** (short-term, brand long-term, episodic workflows), Files, **Games**, **Marketplace**, **Scheduled** tasks, Usage, Gallery, Share.
* **Approve-before-spend** step cards showing model, quality, length, shape and credit cost [docs-summary].
* Templates: "Create games… REMIX", "Create 5 viral carousels & lead magnets", "**Launch faceless TikTok channel on autopilot**".
* Exposed as an API: `POST /v1/agent` sessions with states `idle/processing/awaiting_input/terminated`, media upload slots and per-turn `llm_cost_usd` [verified SDK].
* Evidence: [M](https://mobbin.com/screens/b3d37b95-b6a7-4d0b-a069-4239a27452f1?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [flow](https://mobbin.com/flows/20aaeafb-7714-413b-8f46-478cbe65df90?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp).
* **Limits:** it orchestrates existing tools. There is **no persistent timeline or episode state**. Unlimited does not apply. Output quality is still capped by 30 s clips plus agent-side stitching [inferred].

### 10.4 Assist (legacy) → generic name **Copilot**

A GPT-5 copilot at `/chat` ("Assistant" in the header). It writes prompts, recommends tools and presets and gives feedback. Planned features were gen-in-chat and storyboard building, now largely subsumed by Supercomputer [docs-summary; inferred].

### 10.5 Vibe Motion → generic name **Motion Graphics Agent** ([flow](https://mobbin.com/flows/6e075a62-3974-40f1-90e4-9e1c1e7085c6?tab=screens&utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)) [verified]

* Launched 2026-02-05. Start options: **Infographics, Text Animation, Posters, Presentation, From scratch**.
* The form has a reference image, prompt, quick chips (Social poster, Event promo, Minimal loop), **Style** (Minimal, Corporate, Fashion, Marketing), **Theme** (create new; font + palette themes) and **Duration** (Auto/5/10/15/30 s). "Estimated cost: 8–60 credits".
* The editor is a chat on the left (the agent writes files and passes "mandatory checks", so it is code-generated motion graphics [inferred]). The center preview has an aspect ratio switch, **Change details** and **Export**. The right panel has editable **Details** fields (Background, Image, Headline, Subtitle, Accent Text, Tagline) and a **Render Queue**. Labeled beta.

### 10.6 Long-form surfaces and their limits (the critical table for our Director)

| Surface | What | Max length | Automation level |
|---|---|---|---|
| Single model generation | Seedance 2.5 / Kling 4.0 / MAGI-2 / Wan 3.0 / CS 4.0 | **30 s** | one clip |
| Multi-shot in one generation | Kling 3.0 `multi_shots`, CS 2.5/3.x multi-shot | **12–15 s, ≤6 shots** | auto or custom shot list |
| Video extension | Seedance 2.5 forward/backward, FLUX 3 continuation, Canvas "Extend Video" | chainable, manual | manual per step |
| **Video Explainer** (`video_explainer`) | topic/files → narrated faceless explainer | **20–600 s** (multiple of 10) | **server-side automatic**; style presets; voices |
| Faceless video skill | 10 s blocks: Seed Audio narration + MiniMax H3 clips + **local FFmpeg assembly**, optional music, captions | user-defined | agent-side (CLI + local ffmpeg) |
| **Shorts Studio** (launch reported 2026-11-04, though its MCP tools already existed on 2026-09-26) | presenter-led 9:16 shorts (outputs 15 s / 30 s / 1 min / 2 min; 25+ presets), or restyle a 4–120 s source into shorts at 720p (sources conflict) | **2 min** | automatic |
| Clipify | 1 YouTube URL → 1–20 subtitled clips | segments 2–60 s | automatic |
| Originals (streaming hub) | AI series and films: Arena Zero (10-min pilot), Huntress's Tale, Kok Boru, "Spit and Glow", "Bucket List", "Mother Trucker"; feature *Hell Grind* (Cannes 2026) | episodes 10–22 min; features 95–110 min | **human teams** (blog: 28 people, 4 weeks, $2M for 110 min) |
| Kling Avatars 2.0 / InfiniteTalk | talking head | about 1 min+ | automatic |

**Conclusion** [inferred, high confidence]: Higgsfield has **no product that turns one prompt into a coherent multi-scene film**, keeps going indefinitely, or **auto-edits with QA**. Its long-form output is either faceless narration, short-form, or human-crafted.

---

## 11. Platform

### 11.1 Discover, community and recreate

* Explore shows hero launches, Originals episodes, plugin promos and per-model community grids ([M](https://mobbin.com/screens/c9cfacab-a126-4f36-897a-d9c91a3c6c9f?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
* Generations **Publish** to Explore. A profile toggle **"Auto-publish new generations"** makes outputs public by default ([M](https://mobbin.com/screens/3834ae29-f715-4343-ab3d-633e8cc88ad4?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
* Every preset and app page has a **Community** tab of examples.
* **Recreate** clones settings from a result. Posts can attach a **Project** or media. Comments and reactions; follow; views ([M](https://mobbin.com/screens/a9fc5aaa-ed94-4307-9b3d-2e4afe6775e2?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)). [verified]

### 11.2 Library, projects and folders

* **Assets** button in the global nav. **My generations** with filters (type, liked, downloaded, not viewed). **Add to folder**, and `folder_id` on most jobs [verified CLI].
* **Projects** in Cinema Studio, Marketing Studio, Video and Collab, with Private / Public / Open access levels [docs-summary].
* Generations are not guaranteed to be stored after cancellation ("We do not guarantee storage of your generations once your subscription ends") ([M](https://mobbin.com/screens/18525010-a092-44c4-93ec-670605c4017c?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).

### 11.3 Sharing

Share menu, Publish, **Share to Collab** (a toggle that sends a generation with its prompt, model and progress into project chat) [docs-summary].

### 11.4 Collab → generic name **Spaces**

* Shared projects with built-in chat and **audio/video calls** (persistent call bar).
* Community feed with **Karma**: welcome +800, +100 for joining as a collaborator (3 projects), +10 per image generation, likes and comments earn points. Karma **exchanges for credits** with a 20,000 cap.
* Free Orgs; paid Teams get shared credits and elements, admin controls and SSO [verified UI karma; docs-summary rest].

### 11.5 Mobile

**Diffuse** (iOS/Android) by Higgsfield, Inc. Mobile-first presets, daily free credits, watermark on free; it also exposes AI Influencer, Supercomputer and Draw-to-Video [docs-summary]. Not on Mobbin.

### 11.6 Developer surfaces [verified unless marked]

| Surface | Details |
|---|---|
| **REST API** | `https://api.higgsfield.ai` (SDK base). Console and keys at `console.higgsfield.ai` / `cloud.higgsfield.ai`. Model pages at `open.higgsfield.ai/models/<vendor>/<model>/<task>`. Auth `Authorization: Key {id}:{secret}`. **Separate prepaid dollar balance** (a subscription does not grant API access); per-second video and per-image pricing with list vs launch prices; an estimate endpoint [docs-summary] |
| **SDKs** | Node `@higgsfield/client` 0.2.6 (v1 + v2 + **Agents** API); Python `higgsfield-client` 0.2.0 (sync/async, `subscribe()`) |
| **MCP** | Hosted at `https://mcp.higgsfield.ai/mcp`, **OAuth** (no key), paid plan required. Tools include `models_explore`, `generate_image`, `generate_video`, `get_cost`, `media_upload_widget`, `media_import_url`, `jobs_wait`, `job_display`, `get_presets`, `execute_preset`, `voice_change`, `create_voice`, `list_voices`, `shorts_studio_*`, `video_analysis_*`, `virality_predictor`, `get_workflow_instructions`, `balance` / `transactions` [docs-summary from OSideMedia]. **Credits at standard rates; Unlimited does not apply** |
| **CLI** | `@higgsfield/cli` 1.2.2 (`higgs` / `higgsfield`; brew/curl/npm). Commands: `auth, account, workspace, model, generate {create,cost,wait,get,list,workflow}, workflow, preset, game, voices, upload, soul-id, marketing-studio, product-photoshoot, website, version` |
| **Agent skills** | `npx skills add higgsfield-ai/skills`: 9 skills (generate, soul-id, product-photoshoot, brandkit, marketplace-cards, **websites**, **faceless-video**, video-explainer, youtube-thumbnail); Claude Code / Cursor / Codex plugins |
| **Plugins** | **Photoshop** (generation, Realtime AI sketch-to-image, Mockup Studio, Layer Decompose, Angles, Shots, Remove BG), **Premiere Pro + After Effects** (Reframe, Remove BG, Upscale, Draw to Edit, Edit Video), **DaVinci Resolve 19+** (7 tools + AI LUT creator; launched 2026-07-28) [docs-summary] |
| **Websites, Games, Apps** | `higgsfield website create --type website\|app` (React 19 + TanStack Start on a Cloudflare Worker with D1/R2/KV/DO; templates app-detail/preset/studio/custom; deploy, publish, contest); `higgsfield game deploy` for browser games; App Builder in Supercomputer |
| **GPU rental** | changelog item, Nov 2026 [docs-summary] |

### 11.7 Teams and enterprise

* Mobbin pricing (around June 2026): **For Teams from $55/seat/mo billed annually** (promo $49), from 2 seats, starting at **1,000 credits/seat/mo, pooled**; shareable elements and Soul ID, shared workspace and projects with integrated chats, custom credit amounts, unlimited members, admin control, **SOC 2**, custom SSO, "70% cheaper" per credit ([M](https://mobbin.com/screens/61fe9754-1f11-47bb-ac4a-04279babf3c7?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)) [verified].
* Blog ladder: **Team $79/seat/mo, 1,000 credits/seat, 2–9 members**; **Scale $215/seat/mo, 2,500 credits/seat, 5–15 members**; Enterprise custom with rollover and unlimited seats [docs-summary].

---

## 12. Monetization

### 12.1 Plan ladders (both are real; they differ by region and date)

**Ladder A: Basic / Pro / Max / Teams.** Seen on Mobbin around June 2026 and in snapshots on 2026-10-20 and 2026-11-04 ([M](https://mobbin.com/screens/61fe9754-1f11-47bb-ac4a-04279babf3c7?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp), [M promo](https://mobbin.com/screens/fe7c5bed-bdf9-4e60-a62d-be8205db191c?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)) [verified UI + docs-summary].

| Plan | Monthly | Annual (per mo) | Credits / mo | Parallel jobs | Notes |
|---|---|---|---|---|---|
| Free | $0 | — | none monthly (official); some pages claim 10/day | 1 | watermark; no commercial rights; limited models |
| **Basic** | **$9** | $9 | **120** (fixed; = 60 Nano Banana Pro gens, about 14 Kling 3.0 videos) | 2 video / 2 image | "selected models only"; **Seedance 2.0: no access**, Seedance 2.0 Fast: full |
| **Pro** | **$29** (promo $28) | **$23** for 600 credits (snapshot); the promo view showed 900 credits at $26 with $43 struck through (40% off) | **600** (slider 600–900; 900 = about 103 Kling 3.0 videos) | 3 / 4 | all models and features, Supercomputer, early access |
| **Max** ("Most popular") | **$79** (promo $56, 29% off) | **$59** (promo $45, 43% off) | **1,800** (slider **1,800 / 3,600 / 5,400**; 1,800 = 900 NBP, about 206 Kling 3.0) | 8 / 8 | "Lowest cost per credit (60% cheaper)" |
| Teams | — | from $55/seat (promo $49) | from 1,000/seat, pooled | — | §11.7 |

**Ladder B: Starter / Plus / Ultra (+ Team / Scale / Enterprise).** From the official "pricing explained" blog and a US snapshot [docs-summary].

| Plan | Monthly | Annual (per mo) | Credits / mo |
|---|---|---|---|
| Starter | $19 | $15, rising to $19 after the July 2026 change | 270 (other sources: 200) |
| Plus | $59 | $47 (earlier $25, then $39) | 1,200 (other sources: 1,000) |
| Ultra | $129 / $250 / $375 | $99 | 3,000 / 6,000 / 9,000 |

An onboarding comparison modal uses Ultra/Plus/Starter with output counts: Nano Banana Pro 2K 1,500/600/100; Seedance 1.5 Pro (audio, 1080p, 4 s) 250/100/16; Kling 3.0 (audio, 720p, 5 s) 333/133/22 (+100 free on Ultra); Kling Motion Control 1080p 428/171/28; Veo 3 720p 51/20/3 ([M](https://mobbin.com/screens/6a7ec354-b52f-4fe6-a6ff-20eda257b4b4?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)) [verified].

* **Implied credit value** [inferred from the above]: **$0.033–$0.075 per credit** (Max annual $0.033; Pro monthly $0.048; Basic $0.075; packs $0.047–$0.0625). The cancel modal values 106 credits at $8.48, so $0.08 per credit.
* **Older ladders** (third-party, hand-maintained, last reviewed 2026-07): Free (25), Basic $6 (150), Pro $27 (700), Ultimate $55 (1,500) on annual billing. A "Creator" plan once cost $149.40/mo and was later offered at $37.40 [docs-summary].

### 12.2 Credit costs per model and feature

"(UI)" = the Generate-button price seen on Mobbin around June 2026 (some prices are discounted); "(3p)" = third party.

| Item | Credits | Source / tag |
|---|---|---|
| Z-Image | 0.15 | OSideMedia [docs-summary] |
| Soul 2.0 image | free gens (about 3,000 allowance shown "2998 free gens left"); else about 0.12–0.5 | (UI) [verified counter] / (3p) |
| Kling O1 Image | 0.5 | [docs-summary] |
| Nano Banana / Seedream 4.5 / Seedream 5.0 Lite | 1 | [docs-summary] |
| Nano Banana 2 / FLUX.2 Pro / Flux Kontext Max / Popcorn image | 1.5 | [docs-summary] |
| **Nano Banana Pro** (1K–2K) | **2** (UI shows ✦2; 4K = 4) | (UI) [verified]; blog |
| GPT Image 2 2k high (Canvas node) | ✦7 | (UI) [verified] |
| FLUX.2 Flex / Max | 5 / 6 | [docs-summary] |
| Character Swap (image) | 2 | [docs-summary] |
| Angles (1 angle / 12 angles) | 0.2 / 2.4–2.6 | (UI) [verified] |
| Relight | 2.0 | (UI) [verified] |
| AI Influencer generate / edit | 2 / 2 | (UI) [verified] |
| Soul ID training | 25 (blog) or about 50 | [docs-summary] |
| **Kling 3.0** 5 s 720p (start frame) | **✦10** (UI); 9 per 5 s at 720p, 10 at 1080p; 18 / 27 for 10 / 15 s | (UI) [verified]; jfikrat static table |
| Kling 3.0 5 s **4K** (preset) | ✦30 | (UI) [verified] |
| Seedance 2.0 preset i2v (CGI Breakdown) | ✦32 | (UI) [verified] |
| **Seedance 2.0 8 s 1080p, high bitrate** | ✦96.72 (the fractional price suggests a discount [inferred]) | (UI) [verified] |
| Seedance 2.0 5 s 720p / 1080p | about 22–25 / about 45 | (3p) |
| **Seedance 2.5 8 s 1080p** | **72** | (3p, Krea) |
| Seedance 1.5 Pro 4 s 1080p + audio | about 12 (derived from the plan modal) | [inferred] |
| Veo 3 720p 8 s + audio | about 58–60 | (3p) and modal-derived |
| Veo 3.1 Lite 8 s | 8 silent / 12 with audio | blog [docs-summary] |
| Veo 3.1 720p 4 s | about 29 | (3p) |
| Cinema Studio 3.0 video | 48 per generation | [docs-summary] |
| Cinema Studio 3.5, 480p, 4 s, audio on | ✦14 (24 struck through) | (UI) [verified] |
| Cinema Studio 4.0, 480p, 5 s t2v | 15 | CLI estimate [docs-summary] |
| Marketing Studio TV Spot 9:16 480p 4 s | ✦16.16 (likely discounted [inferred]); in another state ✦40 with 48 struck through | (UI) [verified] |
| Mixed Media (Sketch, 1K) | ✦34 | (UI) [verified] |
| Vibe Motion | 8–60 estimated | (UI) [verified] |
| FLUX 3 Video Edit | 1 per second | catalog [verified] |
| Seedance 2.5 / Ad Multiplier `video_edit` | billed by source duration | catalog [verified] |
| Wan 3.0 smart duration (`-1`) | billed as 10 s | catalog [verified] |
| Recast | about 33 per 10 s | (3p) |
| Popcorn storyboard | about 5 per scene (≤8 frames) | blog [docs-summary] |
| **API** (dollars, not credits): Kling 3.0 | about $0.084 per second | (3p) |
| API: Soul 2 | about $0.0032 per image | (3p) |

**Cost drivers**: model × duration × resolution/mode × audio × bitrate × batch × (for edits) source duration and number of video references. `get_cost` / `generate cost` endpoints give free pre-flight estimates [verified CLI].

### 12.3 "Unlimited" mechanics [verified UI + docs-summary]

* **Per-model unlimited windows**: a **365-day** set (mostly image models: Seedream 5.0 Lite, FLUX.2 Pro 1K, Seedream 4.5, Nano Banana, Kling O1 Image, GPT Image; NB2 1K/2K on Plus; NB Pro added on Ultra) and **7-day** flagship windows (Kling 3.0, Seedance 2.5, NB Pro, Seedream 5.0 Pro, GPT Image 2.5…). Earlier, Ultra users "picked one 365-day unlimited video model from a short list"; Seedance 1.5 Pro was once permanent unlimited on Plus+.
* **Unlimited toggle** per generation. A shared **slow queue**, reportedly **one job at a time** and possibly a **720p cap**. **Web only**: not MCP, CLI, API, Canvas, Marketing Studio, Shorts Studio or Supercomputer.
* Subscription page panel: "**Active unlimited models (Beta)**: 6 models · 11 free generations used · +$0.88 total savings" ([M](https://mobbin.com/screens/ba7bc49d-8289-49e0-b082-40a819784d53?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
* The catalog flag `supports_unlim` marks eligible models (§3.1, §4.1).

### 12.4 Top-ups, refill, speed and concurrency upsells [verified UI + docs-summary]

* **Credit packs**: about $5 per 80–100 credits up to 1,700 for $80; sizes 100/200/500/1k/2k/4k plus custom. **They expire after 90 days**, **need an active plan** and are **non-refundable**. Subscription credits **do not roll over**.
* **Auto-refill**: "Auto-refill is disabled — Set-up & Enable" ([M](https://mobbin.com/screens/ba7bc49d-8289-49e0-b082-40a819784d53?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
* **Boost speed** (priority queue), **Increase Concurrent** (more parallel slots), **Gifts**, **Promocode**, "**Add business email and get 50 credits**", **karma → credits** exchange.
* Profile shows "138.45 credits left — 23% of maximum credit pool" and a usage-history chart ([M](https://mobbin.com/screens/3834ae29-f715-4343-ab3d-633e8cc88ad4?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).

### 12.5 Promotion and retention patterns (what not to copy)

* Personalized discounts with **countdown timers** ("Personal 54% OFF applied for 34:52"; "One-time Offer Expires in 00:11:55").
* Struck-through anchor prices on CTAs. A pink "% OFF" badge on Upgrade in every view.
* A cancel flow that frames the loss in **dollars and generations** and warns about data loss ([M](https://mobbin.com/screens/18525010-a092-44c4-93ec-670605c4017c?utm_source=claude&utm_medium=ai-assistant&utm_source_platform=mcp)).
* Black-Friday first-month pricing (Plus $47 and Ultra $79 for the first month) [docs-summary].

---

## 13. Pain points (ranked by frequency × severity in the evidence)

| # | Pain point | Evidence | What we do instead |
|---|---|---|---|
| 1 | **Credit burn and opaque or unpredictable cost**: "one video cost all 6,000 credits ($235) for a 5-min video"; "spent half my monthly credits without a usable asset"; users ask for a preview before full generation | Trustpilot ([1](https://uk.trustpilot.com/review/higgsfield.ai?page=4), [2](https://ca.trustpilot.com/review/higgsfield.ai?page=7)); G2; Higgsfield's own "why credits run out" blog [docs-summary] | Up-front **movie budget**, per-shot estimates, hard caps, cheap previews (animatic/keyframes) before render |
| 2 | **"Unlimited" is not unlimited**: 7-day windows, slow shared queue, one job at a time, throttling clause (§10.6 of ToS), alleged mass bans of heavy users (Dec 2025), credits deducted "with toggle on" | Forbes via [mindstudio](https://www.mindstudio.ai/blog/higgsfield-subscription-cancellation-complaints), [teamblind](https://www.teamblind.com/post/higgsfield-is-a-total-bait-and-switch-8kda3a09), [digitalbusiness.kz](https://digitalbusiness.kz/2026-02-12/skandal-vokrug-higgsfield-ai-v-chem-obvinyayut-kazahstanskiy-startap/) [docs-summary] | No fake unlimited. Plain per-second pricing, rollover credits, a clear fair-use policy |
| 3 | **Billing and refunds**: charged after cancelling, refunds only for the first payment, credits forfeited at renewal, trial "didn't exist" | Trustpilot (several regions) [docs-summary] | One-click cancel, prorated refunds, rollover |
| 4 | **Paying for bad output**: refunds only on *technical* failure; moderation false positives (own and provider filters; "Check eligibility" blocks); Grok charges at start | [help center](https://higgsfield.ai/creator-hub/help-center/troubleshooting/generation-is-stuck-or-failed), [NSFW help](https://higgsfield.ai/creator-hub/help-center/troubleshooting/content-flagged-as-nsfw) [docs-summary] | **QA-gated billing**: auto-retry rejected takes at our cost (or capped), refund on QA fail |
| 5 | **Inconsistency across clips**: faces and products drift; prompt caps (512 chars); identity needs manual elements, sheets and anchors | [Luma](https://lumalabs.ai/news/higgsfield-limitations), OSideMedia field notes [docs-summary] | Director auto-builds character, location and prop bibles and injects references per shot; identity QA via face embeddings |
| 6 | **Short clips, no long-form, no timeline editing**: 5–30 s per generation, stitching in external NLEs, no layer-based or targeted revision | [dreamina review](https://dreamina.capcut.com/resource/higgsfield-ai-alternative), [lumalabs](https://lumalabs.ai/news/higgsfield-limitations), user-feedback summaries [docs-summary] | **One-prompt movie + real timeline + per-shot regenerate + continuous episodes** |
| 7 | **Queue slowness and outages**: Unlimited queue behind credit jobs; stuck jobs hold slots; Kling-wide failure on 2026-11-02 | Trustpilot; [changelog](https://higgsfield.ai/creator-hub/changelog); help center (support after 24 h in queue or 10 h processing) [docs-summary] | Multi-provider failover, transparent ETA, never blocks slots |
| 8 | **Trust and ethics controversies**: X account suspended for "inauthentic behavior" (Feb 2026); "replacing creative jobs" posts; promo kit with racist and sexual audio on cartoon characters; paid influencer posts; unlicensed-IP marketing allegations | [The Register](https://www.theregister.com/2026/02/06/higgsfield_ai_job_loss/), [nofilmschool](https://nofilmschool.com/ai-video), [Forbes KZ](https://forbes.kz/articles/startap-higgsfield-obvinyayut-v-manipulyatsiyah-s-marketingom-42a2a0/amp) [docs-summary] | Honest marketing; consent and likeness controls; no IP-imitating presets |
| 9 | **Model churn**: Sora 2 shut down, legacy model labels, plan renames confuse users | §4.1, §12.1 | A model registry with deprecation notices and automatic substitutes |
| 10 | **IA overload**: 15 top-nav items, overlapping studios (Image vs Cinema image vs Canvas vs Supercomputer), many near-duplicate apps | Mobbin [inferred] | Fewer, deeper surfaces (§14.1) |
| 11 | **Privacy defaults**: auto-publish to Explore; storage not guaranteed after cancel | Mobbin [verified] | Private by default; export everything; retention guarantees |

---

## 14. Feature-parity checklist (what we must ship), with generic names

### 14.1 Proposed IA for our product [inferred recommendation]

Top nav: **Discover · Create (Image · Video · Sound) · Director (movies & series) · Film Studio · Flow Canvas · Templates · Library · Spaces** · Developers (footer/menu) · Plans.

### 14.2 P0 (launch)

| Area | Requirement (acceptance) | Higgsfield equivalent |
|---|---|---|
| Model registry | DB-driven catalog of models with params schema, enums, limits, cost formula, `supportsAudio`, `maxRefs`, status (live/legacy/retired) | `models_explore`, `model get` |
| Image Studio | multi-model text-to-image and edit; aspect ratio, resolution/quality, batch 1–4, refs (≤14), enhance toggle, style presets, character slot; masonry history; live cost | Image page |
| Video Studio | T2V/I2V with start/end frames, duration per model, aspect ratio, resolution/mode, audio toggle, enhance, `@` elements, multi-shot where supported, bitrate; history list/grid with metadata sidecar; more-menu (reuse, regenerate, extend, upscale, translate, revoice, publish, folder, delete) | Video page |
| Camera Moves library | ≥40 moves across categories A–G (§4.3) with thumbnails; combine 2 moves | Camera Controls + Mix |
| Effects library | ≥40 effects (§5.2) incl. time-freeze, transformations, elements, transitions; per-model variants | Viral presets / VFX |
| Image tools | inpaint, instruction edit, relight (direction, soft/hard, brightness, color), angles (incl. 12-angle pack), color grade presets + toggles, upscale, remove BG, expand | Toolbar §3.4 |
| Video tools | upscale, extend (forward/back), reframe, remove BG, instruction edit, motion transfer, lip-sync/talk, voiceover/TTS, change voice, dub/translate, music, SFX | §8–§9 |
| Character Lock | train identity from 5–20 photos (consent check); use in image and keyframes; library of characters; share in team | Soul ID |
| Cast & Props (`@`) | characters, locations, props with reference images and descriptions; `@` autocomplete in all prompts | Elements |
| Storyboard | prompt → up to 8+ consistent frames; edit a frame; send to video | Popcorn |
| Library & projects | folders, projects, filters, likes, download originals, bulk export | Assets / My generations |
| Discover | publish, community grid per model, recreate, comments/likes, private-by-default | Explore / Community |
| Billing | credits with transparent per-run estimate, plan tiers, packs, auto-refill, refunds for failed/QA-failed jobs, rollover | Pricing |
| API + MCP | REST (jobs, estimate, upload, webhooks), MCP server mirroring tools, CLI later | API / MCP / CLI |

### 14.3 P1

Film Studio (genre/look/camera pills, camera body/lens/focal/aperture, era, tempo, palettes, light schemes, speed ramps, saved setups) · Flow Canvas (typed nodes, templates, free build/paid run, live collaboration) · Ad Studio (link-to-ad, product/avatar/hook/setting, 9 formats, ad remake, ad variations, product photoshoot modes) · Character Creator (trait builder) · Actor Generator (parameters → actor + backstory sheet) · Video Restyle (Mixed Media) · Person swap / Actor replace (consent-gated) · Attention score (virality) · Scene breakdown · Shorts maker and long-to-shorts clipper · Faceless explainer · Motion-graphics agent · Templates gallery (60+ one-click apps from §6.2).

### 14.4 P2

3D lab (image/multi-view/text → GLB, rig, animation library) · sprite sheets · plugins (Photoshop, Premiere/AE, DaVinci) · website/app builder · games · mobile app · GPU rental · karma/rewards economy.

---

## 15. Where we beat Higgsfield: ranked opportunities

> The flagship premise is **one prompt → a complete, continuous, self-edited movie that keeps going**. Nothing in Higgsfield's catalog does this (§10.6).

| Rank | Opportunity | Why it wins (evidence) | Concrete requirements for our build |
|---|---|---|---|
| **1** | **One-shot movie Director** (prompt → finished film, minutes long) | Higgsfield caps at 30 s per generation and 15 s multi-shot; long-form there is human-crewed (Originals) or faceless narration; Supercomputer orchestrates but has no timeline or story state (§10) | Pipeline: **logline → treatment → series/film bible** (characters, locations, props, voice cast, style guide) → **beat sheet → scene list → shot list** (durations from §4.3 shot-duration norms) → **keyframes** (Character Lock + references) → **clips** (per-shot model routing by need: dialogue, action, VFX, 4K) → **QA** → **assembly** → **audio** (dialogue TTS per character, lip-sync pass, score, SFX, mix) → **captions** → export. Budget preview before render. Resumable job graph in our Postgres queue |
| **2** | **Self-editing timeline** (auto-edit + human override) | "No timeline editor"; no layer or targeted revisions; users stitch in NLEs (§13 #6) | Multi-track timeline (video, dialogue, music, SFX, captions) persisted as an **EDL/OTIO-like JSON**; Editor agent applies rules (cut on stillness, J/L cuts, pacing per genre, match-on-action, avoid jump cuts, loudness normalize to -14 LUFS for web); trim dead frames; color-match shots (LUT); per-shot **regenerate/replace/extend** without re-rendering the film; FFmpeg render |
| **3** | **Continuous / never-ending episodes and a live channel** | No equivalent; Originals are hand-made pilots (§10.6) | Persistent **story state** (continuity ledger: who knows what, where everyone is, open threads, props state); "next episode" generation from state; a **live mode** that renders ahead of the playhead (buffer N minutes) with HLS output; optional viewer steering (votes/prompts); recap and previously-on auto-generation |
| **4** | **QA loop with fair billing** | Users pay for unusable or moderated output (§13 #1, #4) | Per-shot QA scores: identity similarity (face embeddings vs Character Lock), artifact/morph detector, prompt adherence (VLM judge), text legibility (OCR), lip-sync score, audio clipping; **auto-retry with alternate model/seed**; the user never pays for rejected takes (or a capped retry budget); QA report per film |
| **5** | **Consistency at film scale, automatically** | Drift complaints; manual elements, 512-char caps, hand-made reference sheets (§7.7) | The Director auto-creates **turnaround sheets** (front/¾/profile/back), expression sheets, outfit sheets, **five-view location sheets**, prop sheets; injects the right references per shot; propagates last-frame → first-frame for continuity shots; keeps a seed/ref ledger |
| **6** | **Transparent, honest pricing** | Unlimited backlash, opaque credits, dark-pattern promos (§12.5, §13 #2–3) | Cost = Σ shots (provider $/s × duration × resolution multiplier) shown before run; **budget cap per movie or episode**; draft tier (low-res animatic) then final; rollover credits; no countdown timers; one-click cancel |
| **7** | **Multi-provider routing and failover** | Kling outage on 2026-11-02; Sora shutdown on 2026-09-24 (§4.1) | Provider adapters (fal, Replicate, official APIs, self-hosted ComfyUI, mock) with health checks; route on capability, cost, latency and quality; automatic fallback; deprecation map |
| **8** | **Audio-first storytelling** | Lip-sync limits (3–8 s, one face); audio scattered across tools (§8) | Voice cast per character (consistent voice IDs), dialogue timing drives shot length, lip-sync only on MCU dialogue shots, score generation following the edit's cut points and emotional curve, SFX/foley per shot, ducking, subtitle/dub export |
| **9** | **Open agent surface** | Higgsfield's MCP charges credits and excludes unlimited; API is a separate wallet (§11.6) | Our REST + **MCP** expose Director actions (create film, get status, edit timeline, regenerate shot), webhooks, the same wallet as the UI |
| **10** | **Collaboration on story and timeline** | Canvas collab is node-level; no timeline review | Comments pinned to timeline ranges and shots, versions, share-for-review links, approvals |
| **11** | **Trust and safety done right** | Moderation false positives; likeness controversies (§13 #8) | Consent capture for Character Lock (selfie-video liveness), visible provenance (C2PA), appeal flow with credit return, no celebrity/IP-imitating presets |
| **12** | **Cost-floor via open weights** | Freefield proves about 120 apps run on open models (LTX-2.5, Wan 2.x, FLUX Klein, Qwen-Image-Edit, SeedVR2) | ComfyUI provider for bulk/draft passes and apps; reserve premium APIs for hero shots |

---

## 16. Unknowns and open questions (do not guess)

1. **Current live pricing** (late Nov 2026, Black Friday): which ladder (Basic/Pro/Max vs Starter/Plus/Ultra) shows for which region, and exact credit allowances. Needs WebFetch of `higgsfield.ai/pricing` (blocked).
2. **Official Camera Controls tile list** (66 tiles). Our §4.3 is a union of several sources; names like Glam, Eyes In and Rap Flex are unconfirmed for the current library.
3. **Exact per-model credit prices** for Kling 4.0, MAGI-2, Seedance 2.5 4K, Cinema Studio 4.0 at 1080p, Wan 3.0, HappyHorse, LTX, PixVerse on the web app.
4. **Cinema Studio 4.0 UI**: whether multi-shot exists in the UI, whether there is a focal-length control, the real max resolution (720p API vs 1080p skill claim), and what the "AI Director toggle" in 3.5 does.
5. **Lipsync Studio**: full current list of 8 models, durations and costs; Kling Avatars max length.
6. **Popcorn**: current max frames (8?) and price; whether it is now merged into Cinema Studio / Canvas.
7. **Free plan**: monthly vs daily credits; the free Soul 2.0 allowance (about 3,000 seen) and which plans get it.
8. **Unlimited**: the current 365-day and 7-day model lists per plan; the resolution cap.
9. **Shorts Studio**: conflicting descriptions (presenter-led generation vs restyle of uploaded footage).
10. **Sora 2 Trends / Sketch to Video**: removed from the UI after the 2026-09-24 OpenAI shutdown? (likely)
11. **Higgsfield iOS/Android (Diffuse)** IA: not on Mobbin; no screenshots available.
12. Whether Supercomputer exposes a **timeline or episode** object yet (none seen as of the June UI and the Nov SDK).

---

## Appendix A. Name map (Higgsfield → our neutral name)

| Higgsfield | Neutral name | | Higgsfield | Neutral name |
|---|---|---|---|---|
| Explore | Discover | | Soul / Soul 2.0 | House photoreal model |
| Supercomputer | Agent / **Director** | | Soul Cinema | Cinematic still model |
| Assist / Higgsie | Copilot / Canvas helper | | Soul ID | Character Lock |
| Cinema Studio | Film Studio | | Soul Cast | Actor Generator |
| Cinematic Cameras | Camera-rig stills | | Soul Location | Location generator |
| Director Panel | Camera moves panel | | Popcorn | Storyboard |
| Elements (@) | Cast & Props | | Recast / Character Swap 2.0 | Actor replace |
| Canvas | Flow Canvas | | Genjutsu | Video Remix |
| Marketing Studio | Ad Studio | | Mixed Media | Video Restyle |
| Click to Ad / Url to Ad | Link-to-ad | | Vibe Motion | Motion-graphics agent |
| Ad Multiplier | Ad variations | | Lipsync Studio | Talking Studio |
| Virality Predictor | Attention score | | Speak | Speak |
| Shorts Studio | Shorts maker | | Higgsfield Audio | Voice Studio |
| Clipify | Long-to-shorts clipper | | Draw to Video / Draw to Edit | Sketch-to-motion / Sketch edit |
| Photodump | Photo-dump pack | | AI Influencer Studio | Character Creator |
| Moodboard | Style board | | Viral presets / VFX | Effects library |
| Camera Controls | Camera moves | | Mix / Effects Mix | Combine moves / Stack effects |
| Collab / Karma | Spaces / Reputation points | | Originals | Premieres |
| Assets | Library | | Unlimited | Unmetered (only if truly unmetered) |
| Plugins | Integrations | | MCP & CLI | Developers |

## Appendix B. Higgsfield identifiers (for adapter mapping and research only; do not expose these names in our UI)

* **CLI `job_set_type`s** (2026-10-17): image: `nano_banana_2, nano_banana_2_lite, nano_banana_flash, nano_banana, flux_2, flux_kontext, gpt_image_2, gpt_image_2_5, text2image_soul_v2, seedream_v4_5, seedream_v5_lite, grok_image, openai_hazel, outpaint, recraft_v4_1, image_auto, image_background_remover, z_image, kling_omni_image, cinematic_studio_2_5, soul_cinematic, soul_location, soul_cast, marketing_studio_image`. Video: `brain_activity, gemini_omni, veo3_1, veo3_1_lite, veo3, kling3_0, kling3_0_turbo, kling2_6, seedance_2_5, seedance_2_0, seedance_2_0_mini, seedance1_5, wan2_7, wan2_6, minimax_hailuo, grok_video, grok_video_v15, cinematic_studio_3_0, cinematic_studio_video, cinematic_studio_video_3_5, cinematic_studio_video_v2, marketing_studio_video, video_background_remover`. 3D: `multi_image_to_3d, image_to_3d, tripo_3d, sam_3_3d, 3d_rigging`. Audio: `seed_audio, sonilo_music, mirelo_text_to_audio, text2speech_v2, inworld_text_to_speech`. Utilities: `autosprite, bytedance_image_upscale, bytedance_video_upscale, clipify, color_grading_lut, llm_text, sam_3_video, speech2text, topaz_image, topaz_video, video_deflicker, video_upscale`. Workflows: `draw_to_video, reframe, voice-change, dubbing, video_explainer, explainer_video, cinematic_studio_video_4_0`. Also in the catalog: `gpt_image_2_6(_flare), seedream_v5_pro, seedream_5_0_flash, grok_image_2_0, minimax_h3(_max), wan3_0(_prime), flux_3_video(_edit), kling_video_edit, happy_horse_video, gemini_omni_flash_1_1, ad_multiplier, hf_mult_motion_control, hf_mult_replace_object, sync_so, qwen_audio_tts`. [verified]
* **Public API model IDs** (`open.higgsfield.ai`, 2026-11-26; 80 total), for example `bytedance/seedance-2.5/{text-to-video,image-to-video,reference-to-video,video-edit,video-extend}`, `kling-video/v3.0/{std,pro,4k}/…`, `kling-video/o3/{first-last-frame,image-reference,video-reference,video-edit}`, `kling-video/v3/motion-control/{std,pro}`, `alibaba/wan-3.0(-prime)/…`, `minimax/h3/…`, `lightricks/ltx-2.5/…`, `pixverse/v6/…`, `alibaba/happy-horse/(v1.1/)…`, `xai/grok-imagine-video/v1.5/reference-to-video`, `higgsfield/cinema-studio/4.0`, `higgsfield/genjutsu/{motion-transfer,object-swap}/v1.0`, `higgsfield-ai/soul/{standard,v2/standard}`, `marketing-studio/image(/flare|/sunburst)`, `recraft/v4.1/…`, `ideogram/v4.0`, `alibaba/qwen-image-3/{text-to-image,edit}`, `z-image/turbo`, `xai/grok-imagine-image-2.0`. [verified]

## Appendix C. Sources

**Primary artifacts:**
* [higgsfield-ai/cli](https://github.com/higgsfield-ai/cli) (README, MODELS.md)
* [higgsfield-ai/skills](https://github.com/higgsfield-ai/skills) (model-catalog.md, marketing-modes.md, faceless-video, soul-id)
* npm [@higgsfield/cli](https://www.npmjs.com/package/@higgsfield/cli), [@higgsfield/client](https://www.npmjs.com/package/@higgsfield/client), [@nodetool-ai/higgsfield-nodes](https://www.npmjs.com/package/@nodetool-ai/higgsfield-nodes)
* PyPI `higgsfield-client`
* [OSideMedia/higgsfield-ai-prompt-skill](https://github.com/OSideMedia/higgsfield-ai-prompt-skill) (specs/models_explore_snapshot_*_2026-09-26.json and skills/*)
* [neuregex/freefield](https://github.com/neuregex/freefield) (apps/*/app.json)
* [jfikrat/higgsfield-mcp](https://github.com/jfikrat/higgsfield-mcp)
* [Anil-matcha/Open-Higgsfield-AI](https://github.com/Anil-matcha/Open-Higgsfield-AI)
* Mobbin screens and flows (§2.9)

**Web (via search snippets):**
* Higgsfield: [pricing explained](https://higgsfield.ai/blog/higgsfield-pricing-explained), [unlimited help](https://higgsfield.ai/creator-hub/help-center/credits-and-usage/what-are-unlimited-models-and-which-plans-include-them), [credit packs](https://higgsfield.ai/creator-hub/help-center/credits-and-usage/how-credit-packs-work), [free plan](https://higgsfield.ai/creator-hub/help-center/plans/what-does-the-free-plan-include?fpr=paul-47ffcf), [MCP connect](https://higgsfield.ai/creator-hub/help-center/integrations/how-do-i-connect-higgsfield-to-ai-agent), [Popcorn help](https://higgsfield.ai/creator-hub/help-center/ai-models/how-do-i-use-popcorn), [Supercomputer help](https://higgsfield.ai/creator-hub/help-center/tools-and-workflows/how-do-i-use-supercomputer), [Cinema Studio 4.0](https://higgsfield.ai/blog/cinema-studio-4-0), [Kling 4.0](https://higgsfield.ai/blog/kling-4-0-on-higgsfield), [MAGI-2](https://higgsfield.ai/blog/higgsfield-magi-2), [Genjutsu](https://higgsfield.ai/blog/higgsfield-genjutsu), [Kling Motion Control 3](https://higgsfield.ai/blog/kling-motion-control-3), [Shorts Studio](https://higgsfield.ai/blog/higgsfield-introduces-shorts-studio), [Higgsfield Audio](https://higgsfield.ai/blog/higgsfield-audio), [Mix](https://higgsfield.ai/blog/Introducing-Higgsfield-Mix-Motion-Reimagined), [Effects Mix](https://higgsfield.ai/blog/Higgsfield-Effects-Mix-Lets-You-Tell-Bigger-Stories), [Originals build](https://higgsfield.ai/blog/inside-higgsfield-3-how-we-built-higgsfield-originals), [DaVinci](https://higgsfield.ai/blog/higgsfield-davinci-resolve), [plugins](https://higgsfield.ai/plugins/photoshop), [changelog](https://higgsfield.ai/creator-hub/changelog), [stuck/failed](https://higgsfield.ai/creator-hub/help-center/troubleshooting/generation-is-stuck-or-failed)
* Third-party pricing and history: [pricingsaas](https://pricingsaas.com/companies/higgsfield), [Krea](https://www.krea.ai/blog/higgsfield-pricing-explained-2026-unlimited-credits-and-real-monthly-costs), [aieatingtheworld](https://www.aieatingtheworld.com/articles/higgsfield-ai-pricing), [creatify](https://creatify.ai/blog/is-higgsfield-free-free-plan-trials-and-promo-codes-explained-(2026))
* Reviews and controversy: [Trustpilot](https://trustpilot.com/review/higgsfield.ai), [The Register](https://www.theregister.com/2026/02/06/higgsfield_ai_job_loss/), [nofilmschool](https://nofilmschool.com/ai-video), [dealroom](https://dealroom.co/news/125907-higgsfields-rapid-growth-draws-scrutiny-over-racist-ai-videos-and-billin/), [mindstudio](https://www.mindstudio.ai/blog/higgsfield-subscription-cancellation-complaints), [lumalabs limitations](https://lumalabs.ai/news/higgsfield-limitations)
* Context: [Sora 2 API shutdown](https://dev.to/mr_manushukla/sora-2-and-the-videos-api-shut-down-on-24-september-2026-the-migration-and-the-real-cost-per-second-bek), [Originals launch](https://gamesbeat.com/higgsfield-launches-crowdsourced-ai-tv-pilot-where-influencers-are-ai-film-stars/), [Hell Grind](https://en.wikipedia.org/wiki/Hell_Grind), [Supercomputer coverage](https://headsupai.io/updates/higgsfield-launches-supercomputer-agent-orchestrate-end-end-creative-workflows), [Vibe Motion](https://siliconangle.com/2026/02/05/higgsfield-launches-vibe-editor-creating-motion-graphics/)
