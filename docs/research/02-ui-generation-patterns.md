# 02 — Generation-side UI/UX patterns → original design system and page specs

> Research deliverable for the AI image + video studio (Next.js 16 · React 19 · Tailwind v4).
> Scope: everything on the **generation side**: image, video and audio tools, presets, the results feed, explore, library, credits, marketing pages, and auth.
> The **Director** (one-shot movie, continuous episodes) is out of scope except for the components it reuses (§9).
> Date: 2026-11-28. Sources: Mobbin MCP (screens, sections, flows), npm registry tarballs, web search.

---

## 0. How to read this document

| Tag | Meaning |
|---|---|
| **[verified]** | I examined it directly: a Mobbin screenshot, or a file inside an npm tarball, or an `npm view` result. |
| **[docs-summary]** | Came from a web-search summary of official docs or press. I could not fetch the page itself, because WebFetch was blocked. |
| **[inferred]** | My own reading or extrapolation. It is not confirmed by a source. |
| **Decision** | An original design choice for **our** product. It is not a claim about any competitor. The evidence behind it is cited next to it. |

- **Citations.** Mobbin screens are cited as reference links, for example [Magnific: queued vs. generating][m-magnific-queue]. Every key resolves to a `mobbin_url` in **Appendix A**, which also has a visible index table.
- **Originality rule.** We borrow interaction patterns that the whole category shares. We never borrow another company's name, logo, copy, signature colors, or distinctive type and layout combinations. §3.10 lists the specific things not to copy.
- **Naming.** The product brand is not decided yet, so this document writes `{Brand}`. Feature names here are generic: Image, Video, Audio, Director, Characters, Effects, Library.

---

## TL;DR for builders

1. **Shell.** Use a collapsible left sidebar that toggles between 240 px and a 64 px rail, plus a 52 px top bar with ⌘K search, the job tray, the credits pill, and the avatar. On mobile, use a bottom tab bar and a bottom-sheet composer. (§4)
2. **Theme "Projection Room".** Neutrals are blue-black (OKLCH hue 260). There is one warm primary, **Tungsten** `#FEA247`, used only for Generate, cost, and the main CTA. There is one cool secondary, **Grade** teal `#4DD4DB`, for selection, focus, and info. Every text token passes WCAG AA on its intended surfaces; I computed the ratios (§3.2). The two accents echo the teal-and-orange film grade, and they are deliberately **not** the lime/chartreuse of Higgsfield's CTAs. **[verified]** from screenshots: [hf-image-history][m-hf-image-history], [hf-createvideo][m-hf-createvideo].
3. **Type.** Geist for UI, Geist Mono for timecodes, credits and "slate" chips, and Instrument Serif for marketing display. All three are OFL-licensed and ship in `next/font/google` for next@16.4.6. **[verified]** in the package's `font-data.json`. (§3.4)
4. **One composer, four layouts.** The layouts are hero, dock, panel, and inline, and they share one state model. The model pill opens a quick menu, and the quick menu leads to a full picker with capability filters, speed, and cost. The credit cost always sits on the Generate button. (§5.1–5.7)
5. **Results are batches of "takes"** with explicit job states: queued → starting → running → finalizing → succeeded, failed, blocked, or canceled. New batches are inserted optimistically, progress shows as a "developing" preview, and hover actions are Download, Upscale, Animate, Remix, Add to project, Share, and Delete. (§5.9)
6. **Explore** is a virtualized masonry with hover-to-play video. TanStack Virtual's `lanes` option is **[verified]** in @tanstack/virtual-core@3.19.13. **Detail** opens as an intercepting-route lightbox with Recreate/Remix and a version strip. (§5.10–5.11)
7. **Credits are first-class.** That means the pill with its breakdown popover, a cost confirm on paid actions, a "what your credits make" calculator on Pricing, top-up packs, and auto-refill. (§4.7, §6.2, §6.11)

---

## 1. Method and coverage

- **Queries.** I ran 39 Mobbin queries on 2026-11-28 (deep-mode screens, sections, flows), mostly on web plus 5 on iOS, and examined about 360 screenshots. The query log is in Appendix B.
- **Apps with direct visual evidence:**
  - Higgsfield: about 30 screens.
  - Magnific, which is Freepik's AI suite: Freepik rebranded as Magnific on 2026-04-28 **[docs-summary]** ([tech.eu](https://tech.eu/2026/04/28/freepik-rebrands-as-magnific-unifying-its-ai-creative-stack-as-enterprise-and-no-collar-growth-accelerates/), [TNW](https://thenextweb.com/news/freepik-rebrands-as-magnific), [magnific.com/freepik](https://magnific.com/freepik)).
  - Also: Leonardo, Krea, Midjourney, Runway, Luma, ElevenLabs, Artlist, FLORA, Weavy, VEED, Grok, Recraft, Bloom, Synthesia, Sora, fal, Google AI Studio, Gemini, Descript, Visual Electric, Canva, Adobe Express, TikTok/YouTube/CapCut (iOS), and several SaaS apps for credits, pricing, and auth patterns.
- **Not indexed on Mobbin:** Pika, Kling's own app, Ideogram, Hedra, and Captions. Searches for them by name returned other apps only **[verified]**. Patterns attributed to them in this doc are **[inferred]** from peers that use the same models; for example, Kling models appear inside Higgsfield, Leonardo and Magnific.
- **Network limits:** WebFetch failed with ENOTFOUND for `tailwindcss.com`, `higgsfield.ai`, and `web.dev`. To get around that, I verified Tailwind v4 theme syntax, Next.js view-transition docs, and font availability from npm tarballs, unpacked into `/tmp/claude-0/-home-user-johnsonville/78d42db1-87c3-5918-8545-e6929f21071e/scratchpad/research/ui-generation-patterns/npm-pkgs/`. I did not execute any downloaded code.

---

## 2. Pattern synthesis: what the category converges on

### 2.1 Pattern table (evidence → our call)

| # | Pattern | Seen in (evidence) | Our call |
|---|---|---|---|
| P1 | **Composer docked at the bottom of a results feed.** Prompt, reference slot, and a row of setting chips. | Higgsfield image [1][m-hf-image-history], ElevenLabs [2][m-el-history-progress], Grok [3][m-grok-discover], Bloom [4][m-bloom-analyzing], Artlist [5][m-artlist-toolkit] **[verified]** | **Decision:** use the *dock* layout on Image, Explore and Home. |
| P2 | **Settings column on the left, feed on the right.** | Leonardo [1][m-leo-img], Magnific video [2][m-magnific-video], Higgsfield video [3][m-hf-createvideo] **[verified]** | **Decision:** use the *panel* layout on Video and every single-purpose tool page. |
| P3 | **Chips for model, ratio, resolution, count, duration, audio and enhance** inside the composer. Artlist folds several into one summary pill reading "16:9 / 2K / 1 Images". | VEED [1][m-veed-genmodal], ElevenLabs [2][m-el-history-video], Higgsfield [3][m-hf-image-history], Artlist [4][m-artlist-toolkit] **[verified]** | Adopt. Chips that don't fit collapse into ⚙ on narrow widths. |
| P4 | **Credit cost printed on the Generate button.** Leonardo shows "Generate 80", Higgsfield "Generate ✦ 32", TikTok "Generate ⚡14", Suno "Generate • 5 left". | [1][m-leo-img], [2][m-hf-createvideo], [3][m-tiktok-ios-create], [4][m-suno-coverart] **[verified]** | Adopt, with our own glyph and format (§5.7). |
| P5 | **Remaining allowance shown next to the composer.** ElevenLabs "87 left", Higgsfield "3000 free gens left", Character AI "10 left today". | [1][m-el-history-progress], [2][m-hf-image-history], [3][m-characterai-ios] **[verified]** | Optional: show it on free plans and when credits run low. |
| P6 | **Model quick menu** with Auto, Featured, Recent, and "All models →". Costs appear per model. | Magnific [1][m-magnific-modeldrop], VEED (per-second pricing such as "37.8/sec") [2][m-veed-videomodels], Artlist "Show all" [3][m-artlist-toolkit], Base44 "Auto mode" [4][m-base44-modeldrop] **[verified]** | Adopt (§5.4). |
| P7 | **Full model browser.** Filters by provider, features and "best for"; capability chips; time estimate; credit range; multi-select. | Magnific [1][m-magnific-modellist], Krea (cards, cost color-coded, preview panel) [2][m-krea-modelpicker], Relevance (three panes) [3][m-relevance-modelpicker], Leonardo (Start Frame / End Frame / Audio chips) [4][m-leo-videomodels] **[verified]** | Adopt, with capability gating against the current inputs (§5.4). |
| P8 | **Start and end frame slots** joined by a connector, plus loop and motion-strength options. | Midjourney [1][m-mj-startend], Magnific [2][m-magnific-video], Artlist [3][m-artlist-studio], ElevenLabs [4][m-el-history-video], Photoroom iOS [5][m-photoroom-ios-video] **[verified]** | Adopt as `FrameSlotPair` (§5.3). |
| P9 | **Camera-motion picker** as a grid of looping thumbnails. Camera body and lens appear as carousels or presets. | Leonardo [1][m-leo-motion], Artlist [2][m-artlist-studio], Magnific "Cinema Digital 35mm, f/4" [3][m-magnific-queue] **[verified]** | Adopt with our own move taxonomy (§5.6). |
| P10 | **@-mentions** for references and characters inside the prompt text. | Magnific "@noa" and "@Start image" [1][m-magnific-queue] [2][m-magnific-video], Grok "@Image 1" [3][m-grok-mention], fal "@alex_smith" [4][m-fal-newcharacter], Higgsfield "use @ to add characters & locations" [5][m-hf-cinema-director] **[verified]** | Adopt (§5.2). |
| P11 | **Reference roles**: style, character, structure, "omni" likeness. | Midjourney [1][m-mj-references], Magnific (Style / Character / Element / Structure / Effects / Camera / Color palette) [2][m-magnific-styles] **[verified]** | Adopt with five roles (§5.2). |
| P12 | **Enhance prompt** as a toggle or as modes. | VEED "Enhance" [1][m-veed-genmodal], Leonardo "Prompt Enhance" [2][m-leo-img], TikTok "Creative / Precise" [3][m-tiktok-ios-refine], Magnific "AI prompt" [4][m-magnific-empty-filter] **[verified]** | **Decision:** three states, Off / Precise / Creative, with the enhanced prompt shown in detail view. |
| P13 | **Batch rows**: prompt header, metadata chips, timestamp, then the takes. | Magnific [1][m-magnific-queue], Midjourney [2][m-mj-create-feed], Leonardo [3][m-leo-video-results], Canva [4][m-canva-dreamlab], ElevenLabs [5][m-el-history-video] **[verified]** | Adopt (§5.9). |
| P14 | **Distinct job states** with an ETA. Magnific shows "Queued" separately from "Generating… ~1 min". ElevenLabs shows "8% complete" over a blurred preview. Bloom shows "About 77 seconds remaining". Midjourney shows "Starting…". | [1][m-magnific-queue], [2][m-el-history-progress], [3][m-bloom-analyzing], [4][m-mj-create-feed] **[verified]** | Adopt with the full state machine (§5.9). |
| P15 | **Background-job reassurance, notifications, and a task tray.** | Suno ("can take up to 5 minutes… we will alert you") [1][m-suno-coverart], Runway "Get notifications when your generations are complete" [2][m-runway-actwo], FLORA "Tasks 0 active" [3][m-flora-node] **[verified]** | Adopt as the job tray plus opt-in notifications (§4.8, §7). |
| P16 | **Detail view**: right-hand info panel, a primary "Recreate", an action grid, prev/next, similar items, and sometimes a blurred backdrop of the image itself. | Higgsfield [1][m-hf-detail], Magnific [2][m-magnific-detail], Leonardo [3][m-leo-detail], Artlist [4][m-artlist-detail], Krea [5][m-krea-detail], ElevenLabs [6][m-el-detail], Runway [7][m-runway-detail], Midjourney [8][m-mj-detail] **[verified]** | Adopt (§5.10). |
| P17 | **Version lineage**: "Original ▾", a numbered version strip, "View latest ↓". | Leonardo [1][m-leo-detail], Runway [2][m-runway-actwo] **[verified]** | Adopt as the lineage strip (§5.10). |
| P18 | **Cost confirmation for paid follow-up actions.** Bloom shows "Remove background · 2 credits · Confirm". Higgsfield shows "Estimated cost: 8–60 credits". | [1][m-bloom-detail], [2][m-hf-posters] **[verified]** | Adopt (§5.7). |
| P19 | **Explore masonry**: sort tabs, category chips, image/video toggle, author and likes on hover. | Midjourney [1][m-mj-explore], Leonardo [2][m-leo-community], Higgsfield [3][m-hf-explore-model] **[verified]** | Adopt (§5.11, §6.3). |
| P20 | **Presets** as grids of looping thumbnails. Some carry typed parameters, such as color pickers or an instrument select. | Higgsfield [1][m-hf-presets-mixed] [2][m-hf-sketch-preset], Gemini [3][m-gemini-templates], Grok [4][m-grok-templates], Luma Discover [5][m-luma-discover], Google Ads (duration badges) [6][m-gads-templates] **[verified]** | Adopt with a typed `PresetSchema` (§5.8). |
| P21 | **Library**: counts per type, folders, date groups, density slider, bulk-select bar. | Higgsfield [1][m-hf-assets], Runway [2][m-runway-assets], fal [3][m-fal-assets], Perplexity [4][m-pplx-select], VEED [5][m-veed-assets], Grok [6][m-grok-saved] **[verified]** | Adopt (§6.7). |
| P22 | **Usage pages**: spend by feature or model, activity heatmap, packs, auto-refill, concurrency add-ons. | Higgsfield [1][m-hf-usage], Krea [2][m-krea-usage], FLORA autopay [3][m-flora-credits], Emergent credit breakdown [4][m-emergent-credits] **[verified]** | Adopt (§6.11). |
| P23 | **Pricing in outputs, not credits.** Lovart lists outputs per model per plan. Leonardo lists concurrency and queue limits per plan. Luma gives per-video cost examples. Zaro shows top-up packs with a per-1k rate. | [1][m-lovart-pricing], [2][m-leo-pricing], [3][m-luma-examples], [4][m-zaro-topup] **[verified]** | Adopt (§6.2). |
| P24 | **⌘K palette** spanning tools, assets and projects, with footer hints. Some apps let you pin tools in the launcher. | Runway [1][m-runway-cmdk], fal [2][m-fal-cmdk], Magnific (pin icons) [3][m-magnific-tools-launcher], v0 (includes "Buy More Credits") [4][m-v0-cmdk] **[verified]** | Adopt (§4.6). |
| P25 | **Split-screen auth** with a captioned generated showcase. Extras: a "Last used" badge on the sign-in method, and a consent dialog for faces and voices. | Runway [1][m-runway-onboarding], Leonardo [2][m-leo-signin], Lovable [3][m-lovable-login], Recraft [4][m-recraft-onboarding] **[verified]** | Adopt (§6.8). |
| P26 | **Agentic creation**, adjacent to the Director: a plan split into segments, "Replan this segment" in natural language, EDL export, and visible step progress. | Luma [1][m-luma-agent-scene] [2][m-luma-segment-edit] [3][m-luma-final-export], Higgsfield [4][m-hf-supercomputer], Dropbox Dash [5][m-dash-thinking], CapCut iOS [6][m-capcut-ios-agent] **[verified]** | Hand off to the Director spec (§9). |

### 2.2 Observed competitor IA: the parity checklist

Higgsfield's logged-in top nav reads: Explore · Image · Video · Audio · Supercomputer (New) · MCP & CLI (New) · Collab · Plugins (New) · Marketing Studio · Cinema Studio · AI Influencer · Canvas · Apps. Search with ⌘K, Upgrade (with a % OFF badge), and Assets sit on the right **[verified]** [hf-home][m-hf-home], [hf-presets-mixed][m-hf-presets-mixed].

Its mega menus split into two columns, **Features** and **Models**, and each entry carries a TOP or NEW badge **[verified]** [image menu][m-hf-image-menu], [image menu, scrolled][m-hf-image-menu-2], [video menu][m-hf-video-menu]. The table maps each of their surfaces to a generic slot in our IA (§4.3). We do not reuse their names.

| Their surface (observed) | What it does (observed) | Our IA slot (generic name) |
|---|---|---|
| Explore, model landing pages ("GPT IMAGE 2: 4K images…") | Community masonry, filterable by model | Explore, with model filter and model landing pages |
| Image › Features: Create Image, Cinematic Cameras, Canvas, Moodboard, character ID, AI Influencer, Photodump, Relight, Inpaint, Image Upscale, Face Swap, Character Swap, Draw to Edit, Fashion Factory | Image toolset | Image: Generate, Edit, Upscale, Relight, Swap, Product. Characters and Styles get their own slots. |
| Video › Features: Canvas, Mixed Media, Edit Video, Click to Ad, Sora 2 Trends, Lipsync Studio, Draw/Sketch to Video, UGC Factory, Video Upscale, Animate, Vibe Motion, Recast Studio | Video toolset | Video: Generate, Effects, Motion, Restyle, Lip sync, Upscale. Ad templates live in Presets. |
| Audio: Voiceover, Change Voice, Translate. The screen uses a rotary selector and a "Reference Video" drop zone [audio][m-hf-audio]. | Audio for scenes | Audio: Voice, Music, Sound FX, Dubbing |
| Supercomputer (agent chat with Smart/Efficient modes) [1][m-hf-supercomputer] [2][m-hf-mode-menu] | Agentic multi-tool runs | Director (flagship) plus an in-app assistant |
| Cinema Studio: its own shell, a "Director Panel" (movement, speed ramp, duration), start and end frames [1][m-hf-cinema-director] | Camera-controlled shots | The Lens & Camera section of the Video panel, plus the Director |
| AI Influencer, character ID | Consistent characters | Characters |
| Canvas: whiteboard nodes with a model settings panel [1][m-hf-canvas] | Node workflows | Not in v1. Listed as future "Boards". |
| Apps, Marketing Studio, Click to Ad | Template workflows | Presets (Effects, Ads, Social) |
| MCP & CLI, Plugins | Developer and integration surfaces | Developers (API/MCP keys) in Settings |
| Assets: counts per type and folders [1][m-hf-assets] | Asset management | Library |
| Usage history, concurrency boost credits, auto-refill [1][m-hf-usage] | Credits | Usage & Billing |

---

## 3. Visual direction: "Projection Room" (original)

### 3.1 Concept and principles

**Decision.** The room is dark and the screen is bright. Generated media is the only light source; chrome recedes into blue-black. The language is the film set's: takes, slates, timecode, frame guides. That vocabulary suits a product whose flagship is a Director.

| # | Principle | What it means in UI | Evidence for the need |
|---|---|---|---|
| 1 | **Media is the light** | Near-black low-chroma neutrals. No colored panels. Media renders edge to edge, on `--bg-sunken` stages in the detail view. | Every leading studio is dark-first: Higgsfield [1][m-hf-image-history], Leonardo [2][m-leo-img], FLORA [3][m-flora-node], Artlist [4][m-artlist-studio], Weavy [5][m-weavy-graph] **[verified]** |
| 2 | **One warm action color** | Amber "Tungsten" appears only on Generate, cost, and the single primary CTA per view. When everything is accented, nothing is. | Competitors reserve their loudest color for the Generate CTA: lime at Higgsfield [1][m-hf-createvideo], purple at Leonardo [2][m-leo-img] **[verified]** |
| 3 | **One cool state color** | Teal "Grade" marks selection, focus rings, links in the app, and info. Warm means *do*; cool means *selected* or *where you are*. | **Decision** |
| 4 | **Cost before commitment** | Every paid action shows credits before you click: on the button, in a tooltip breakdown, or in a confirm popover. | [bloom-detail][m-bloom-detail], [hf-posters][m-hf-posters], [leo-img][m-leo-img] **[verified]** |
| 5 | **Fast chrome, alive media** | UI motion stays at or under 200 ms. Life comes from hover-to-play, progressive "developing" previews, and looping preset tiles. | **Decision** |
| 6 | **Film-set vocabulary** | Variations are *takes* (T1–T4). Metadata sits on mono *slate chips*. Durations use *timecode* (`00:00:05:12`). The Director's hierarchy is Scene › Shot › Take. | **Decision** |

### 3.2 Color tokens

The neutrals sit at OKLCH hue 260, a faint cool blue, at very low chroma. Hex values are sRGB conversions I computed from the OKLCH values. Contrast ratios are WCAG 2.x ratios, computed with the standard relative-luminance formula. Alpha tokens were composited over `--bg`. All values are **[verified]** by that computation.

| Brief name | Token | OKLCH | Hex | Use | Contrast (key pairs) |
|---|---|---|---|---|---|
| background | `--bg` | `oklch(0.150 0.010 260)` | `#090B0F` | App canvas | — |
| background (sunken) | `--bg-sunken` | `oklch(0.120 0.008 260)` | `#040608` | Media stage, lightbox, letterbox bars | — |
| surface | `--surface` | `oklch(0.185 0.012 260)` | `#101318` | Sidebar, cards, panels | — |
| surface 2 | `--surface-2` | `oklch(0.220 0.013 260)` | `#171B21` | Hover and raised states, filled inputs, chips | — |
| elevated | `--elevated` | `oklch(0.245 0.014 260)` | `#1D2127` | Popovers, menus, dialogs, the dock composer | — |
| elevated 2 | `--elevated-2` | `oklch(0.280 0.015 260)` | `#252930` | Nested popovers, hovered menu rows | — |
| border | `--border` | `oklch(1 0 0 / 0.08)` | ≈`#1C1F23` on bg | Hairlines and dividers (decorative) | 1.19:1 (decorative only) |
| border (strong) | `--border-strong` | `oklch(1 0 0 / 0.14)` | ≈`#2B2D31` on bg | Hovered cards, panel edges | 1.43:1 |
| border (input) | `--border-input` | `oklch(0.500 0.012 260)` | `#5F636A` | Outlines on controls that carry no other affordance (WCAG 1.4.11) | 3.28:1 on bg; 3.11:1 on surface |
| text | `--text` | `oklch(0.970 0.004 260)` | `#F3F5F8` | Primary text | 18.15:1 on bg; 15.08:1 on elevated |
| muted | `--text-muted` | `oklch(0.760 0.012 260)` | `#ADB1B9` | Secondary text, chip labels | 9.22:1 on bg; 7.66:1 on elevated; 6.80:1 on elevated-2 |
| subtle | `--text-subtle` | `oklch(0.630 0.014 260)` | `#848992` | Tertiary text, placeholders, timestamps | 5.62:1 on bg; 4.64:1 on elevated; **4.17:1 on elevated-2 (do not use there)** |
| disabled | `--text-disabled` | `oklch(0.480 0.012 260)` | `#5A5E65` | Disabled labels only | 3.03:1 (exempt) |
| accent | `--accent` ("Tungsten") | `oklch(0.790 0.150 62)` | `#FEA247` | Generate, cost, primary CTA, plan highlight | 9.83:1 as text on bg |
| accent hover | `--accent-hover` | `oklch(0.830 0.120 64)` | `#FEB671` | Hover | — |
| accent press | `--accent-press` | `oklch(0.740 0.155 58)` | `#F28F36` | Pressed state | — |
| on-accent | `--accent-fg` | `oklch(0.210 0.035 55)` | `#251408` | Label on accent | 8.91:1 on accent; 7.41:1 on press |
| accent soft | `--accent-soft` | `oklch(0.790 0.150 62 / 0.14)` | ≈`#2B2017` on bg | Tinted backgrounds: selected plan, cost highlight | accent text on it 7.91:1 |
| accent 2 | `--accent-2` ("Grade") | `oklch(0.800 0.115 200)` | `#4DD4DB` | Selection, focus ring, in-app links, info | 11.00:1 on bg |
| accent 2 hover | `--accent-2-hover` | `oklch(0.850 0.095 200)` | `#7CE1E6` | Hover | — |
| on-accent-2 | `--accent-2-fg` | `oklch(0.210 0.030 215)` | `#051C21` | Label on teal | 9.85:1 |
| accent 2 soft | `--accent-2-soft` | `oklch(0.800 0.115 200 / 0.14)` | ≈`#12272C` on bg | Selected tile and row background | teal text on it 8.65:1 |
| success | `--success` | `oklch(0.780 0.150 152)` | `#62D286` | Done, refunds, "Saved" | 10.42:1 on bg |
| warning | `--warning` | `oklch(0.860 0.150 92)` | `#F4CD4B` | Low credits, degraded model, queue full | 12.84:1 on bg |
| danger | `--danger` | `oklch(0.680 0.190 25)` | `#F75D59` | Error text and icons | 6.26:1 on bg; 5.16:1 on elevated |
| danger (solid) | `--danger-solid` | `oklch(0.570 0.200 25)` | `#D42F34` | Destructive button background, with a white label | white on it 4.94:1 |
| live | `--live` | `oklch(0.640 0.220 27)` | `#F53E39` | "Rendering" and "On air" dot only | white on it is only 3.74:1, so never put small text on it |
| focus | `--focus` | `= --accent-2` | `#4DD4DB` | 2 px focus ring with 2 px bg offset | 11.00:1 on bg |
| scrim | `--scrim` | `oklch(0.080 0.010 260 / 0.72)` | — | Behind dialogs and the lightbox | — |

Further notes:

- **Hue separation.** The accent (hue 62) and warning (hue 92) are 30° apart, and warnings always carry an icon. **[inferred]** That gap is enough to tell them apart, but test it with a color-blindness simulator before ship.
- **Gamut.** I tuned the accents to sit just inside sRGB. Their maximum in-gamut chroma at that lightness and hue is about 0.152 **[verified]**, so they render identically on sRGB and P3 screens. On P3, a later brand pass could push chroma up behind `@media (color-gamut: p3)`.
- **Chart palette.** Usage charts need more series colors: accent, accent-2, `oklch(0.72 0.14 300)` violet, `oklch(0.74 0.12 240)` sky, `oklch(0.72 0.15 0)` rose, success, then `--text-subtle` for "Other". **Decision.**

### 3.3 Tokens as code (Tailwind v4)

Tailwind v4.3.5 defines its defaults as `@theme` CSS variables in OKLCH: for example, `--color-red-500: oklch(63.7% 0.237 25.331)`. Its namespaces are `--color-*`, `--font-*`, `--text-*` (with `--text-*--line-height`), `--radius-*`, `--shadow-*`, `--ease-*`, and `--animate-*`, and `@keyframes` sit inside `@theme`. The parser accepts the `@theme` options `reference`, `inline`, `default`, `static`, and `prefix()`. It also expands the `(--var)` shorthand, so `duration-(--dur-fast)` becomes `var(--dur-fast)`, and it provides the `motion-safe`/`motion-reduce` variants. **[verified]** in `tailwindcss@4.3.5/theme.css` and `dist/lib.js`.

The recommended two-layer setup: raw tokens on `:root`, mapped into Tailwind with `@theme inline`. That leaves room for a light theme or white-label themes later.

```css
/* src/styles/tokens.css: import once from app/globals.css */
@import "tailwindcss";

:root {
  color-scheme: dark;
  /* neutrals: "projection room" blue-black, hue 260 */
  --bg: oklch(0.150 0.010 260);            /* #090B0F */
  --bg-sunken: oklch(0.120 0.008 260);     /* #040608 */
  --surface: oklch(0.185 0.012 260);       /* #101318 */
  --surface-2: oklch(0.220 0.013 260);     /* #171B21 */
  --elevated: oklch(0.245 0.014 260);      /* #1D2127 */
  --elevated-2: oklch(0.280 0.015 260);    /* #252930 */
  --border: oklch(1 0 0 / 0.08);
  --border-strong: oklch(1 0 0 / 0.14);
  --border-input: oklch(0.500 0.012 260);  /* #5F636A */
  --text: oklch(0.970 0.004 260);          /* #F3F5F8 */
  --text-muted: oklch(0.760 0.012 260);    /* #ADB1B9 */
  --text-subtle: oklch(0.630 0.014 260);   /* #848992 */
  --text-disabled: oklch(0.480 0.012 260); /* #5A5E65 */
  /* accent: Tungsten */
  --accent: oklch(0.790 0.150 62);         /* #FEA247 */
  --accent-hover: oklch(0.830 0.120 64);   /* #FEB671 */
  --accent-press: oklch(0.740 0.155 58);   /* #F28F36 */
  --accent-fg: oklch(0.210 0.035 55);      /* #251408 */
  --accent-soft: oklch(0.790 0.150 62 / 0.14);
  /* accent 2: Grade teal */
  --accent-2: oklch(0.800 0.115 200);      /* #4DD4DB */
  --accent-2-hover: oklch(0.850 0.095 200);
  --accent-2-fg: oklch(0.210 0.030 215);
  --accent-2-soft: oklch(0.800 0.115 200 / 0.14);
  /* status */
  --success: oklch(0.780 0.150 152);       /* #62D286 */
  --warning: oklch(0.860 0.150 92);        /* #F4CD4B */
  --danger: oklch(0.680 0.190 25);         /* #F75D59 */
  --danger-solid: oklch(0.570 0.200 25);   /* #D42F34 */
  --live: oklch(0.640 0.220 27);           /* #F53E39 */
  --focus: var(--accent-2);
  --scrim: oklch(0.080 0.010 260 / 0.72);
  /* motion (see §3.8) */
  --dur-instant: 80ms; --dur-fast: 140ms; --dur-base: 200ms; --dur-slow: 280ms; --dur-slower: 420ms;
  /* layout */
  --sidebar-w: 240px; --rail-w: 64px; --topbar-h: 52px; --panel-w: 360px; --info-w: 400px;
}

@theme inline {
  --color-bg: var(--bg);
  --color-bg-sunken: var(--bg-sunken);
  --color-surface: var(--surface);
  --color-surface-2: var(--surface-2);
  --color-elevated: var(--elevated);
  --color-elevated-2: var(--elevated-2);
  --color-border: var(--border);
  --color-border-strong: var(--border-strong);
  --color-border-input: var(--border-input);
  --color-fg: var(--text);               /* text-fg (avoids "text-text") */
  --color-fg-muted: var(--text-muted);
  --color-fg-subtle: var(--text-subtle);
  --color-fg-disabled: var(--text-disabled);
  --color-accent: var(--accent);
  --color-accent-hover: var(--accent-hover);
  --color-accent-press: var(--accent-press);
  --color-accent-fg: var(--accent-fg);
  --color-accent-soft: var(--accent-soft);
  --color-accent-2: var(--accent-2);
  --color-accent-2-hover: var(--accent-2-hover);
  --color-accent-2-fg: var(--accent-2-fg);
  --color-accent-2-soft: var(--accent-2-soft);
  --color-success: var(--success);
  --color-warning: var(--warning);
  --color-danger: var(--danger);
  --color-danger-solid: var(--danger-solid);
  --color-live: var(--live);
  --color-focus: var(--focus);

  --font-sans: var(--font-geist), ui-sans-serif, system-ui, sans-serif;
  --font-mono: var(--font-geist-mono), ui-monospace, SFMono-Regular, Menlo, monospace;
  --font-display: var(--font-instrument), ui-serif, Georgia, serif;

  --text-2xs: 0.6875rem;  --text-2xs--line-height: 0.875rem;   /* 11/14 slate labels */
  --text-xs: 0.75rem;     --text-xs--line-height: 1rem;        /* 12/16 */
  --text-sm: 0.8125rem;   --text-sm--line-height: 1.125rem;    /* 13/18 controls */
  --text-base: 0.875rem;  --text-base--line-height: 1.25rem;   /* 14/20 app body */
  --text-md: 1rem;        --text-md--line-height: 1.5rem;      /* 16/24 marketing body */
  --text-lg: 1.125rem;    --text-lg--line-height: 1.625rem;
  --text-xl: 1.25rem;     --text-xl--line-height: 1.75rem;
  --text-2xl: 1.5rem;     --text-2xl--line-height: 1.875rem;
  --text-3xl: 1.875rem;   --text-3xl--line-height: 2.25rem;

  --radius-xs: 4px; --radius-sm: 6px; --radius-md: 10px; --radius-lg: 14px;
  --radius-xl: 20px; --radius-2xl: 28px; --radius-tile: 10px;

  --shadow-hairline: inset 0 1px 0 0 oklch(1 0 0 / 0.05);
  --shadow-popover: 0 0 0 1px oklch(1 0 0 / 0.08), 0 12px 32px -8px oklch(0 0 0 / 0.65);
  --shadow-modal: 0 0 0 1px oklch(1 0 0 / 0.08), 0 32px 80px -16px oklch(0 0 0 / 0.75);
  --shadow-glow-accent: 0 0 0 1px oklch(0.79 0.15 62 / 0.55), 0 8px 28px -6px oklch(0.79 0.15 62 / 0.45);
  --shadow-glow-select: 0 0 0 2px oklch(0.80 0.115 200 / 0.9), 0 0 24px -4px oklch(0.80 0.115 200 / 0.45);

  --ease-standard: cubic-bezier(0.2, 0, 0, 1);
  --ease-enter: cubic-bezier(0.16, 1, 0.3, 1);
  --ease-exit: cubic-bezier(0.7, 0, 0.84, 0);

  --animate-develop: develop 1.8s linear infinite;      /* sweep over the grain while running */
  --animate-indeterminate: indeterminate 1.4s var(--ease-standard) infinite;
  @keyframes develop { from { transform: translateX(-100%); } to { transform: translateX(100%); } }
  @keyframes indeterminate { 0% { transform: translateX(-60%) scaleX(0.4); } 100% { transform: translateX(160%) scaleX(0.4); } }
}

html { background: var(--bg); color: var(--text); }
*:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.tabular { font-variant-numeric: tabular-nums; }
```

Notes:

- Use `text-fg`, `text-fg-muted`, `bg-surface` and `border-border` in markup; that mapping avoids the awkward `text-text`.
- shadcn/ui's default variable names (`--background`, `--primary`, and so on) can alias these tokens if we use its generator. **[inferred]**
- Our `--radius-*` and `--text-*` values deliberately override Tailwind's defaults. Tailwind's default `--radius-md` is 0.375rem and `--text-sm` is 0.875rem **[verified]**. Engineers copying snippets from elsewhere should expect different sizes.

### 3.4 Typography

| Role | Family | License and loading | Why |
|---|---|---|---|
| UI and body | **Geist** (variable, wght 100–900, with italics) | SIL OFL. In `next/font/google` as `Geist`; also the npm package `geist@1.9.2` (OFL). **[verified]** | A neutral grotesk with good small sizes and tabular figures. It works for dense control rows at 12–14 px. |
| Mono | **Geist Mono** | OFL. `next/font/google` as `Geist_Mono`. **[verified]** | Timecode, credits, seeds, IDs, slate labels, keyboard hints. It is metric-matched to Geist. |
| Display (marketing, Home greeting, Director titles) | **Instrument Serif** (400, roman and italic) | OFL (`@fontsource/instrument-serif@5.3.0`). `next/font/google` as `Instrument_Serif`, which requires `weight: '400'`. **[verified]** | An editorial, festival-poster feel. It sets us apart from the heavy uppercase grotesk headlines at Higgsfield [1][m-hf-supercomputer] and Leonardo [2][m-leo-features] **[verified]**. |

```ts
// app/fonts.ts
import { Geist, Geist_Mono, Instrument_Serif } from "next/font/google";
export const fontSans = Geist({ subsets: ["latin"], variable: "--font-geist", display: "swap" });
export const fontMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono", display: "swap" });
export const fontDisplay = Instrument_Serif({ weight: "400", style: ["normal", "italic"], subsets: ["latin"], variable: "--font-instrument", display: "swap" });
// <html className={`${fontSans.variable} ${fontMono.variable} ${fontDisplay.variable}`}>
```

**Type scale (Decision).** App UI uses 14 px body because the tools are dense. Marketing uses 16 px.

| Token / class | Size / line-height | Weight | Family | Use |
|---|---|---|---|---|
| `text-2xs` + `uppercase tracking-[0.06em]` | 11 / 14 | 500 | Mono | Slate labels (`MODEL`, `RATIO`), badges, queue tags |
| `text-xs` | 12 / 16 | 400–500 | Sans | Meta, captions, chip values, timestamps |
| `text-sm` | 13 / 18 | 500 | Sans | Buttons, menus, chips, tabs (the default control size) |
| `text-base` | 14 / 20 | 400 | Sans | App body, prompt text in dock and panel |
| `text-md` | 16 / 24 | 400 | Sans | Marketing body; prompt text in the hero composer |
| `text-lg` | 18 / 26 | 600 | Sans | Panel section titles, dialog titles |
| `text-xl` | 20 / 28 | 600 | Sans | Page titles in the app |
| `text-2xl` | 24 / 30 | 600 | Sans | Empty-state titles, pricing plan names |
| `text-3xl` | 30 / 36 | 400 | Display | Home greeting ("What are we making tonight?") |
| `display-sm` | `clamp(2.25rem, 1.6rem + 2vw, 3rem)` / 1.05 | 400 | Display | Marketing H2 |
| `display-md` | `clamp(3rem, 2rem + 3.5vw, 4.5rem)` / 1.0 | 400 | Display | Marketing H1 on inner pages |
| `display-lg` | `clamp(3.5rem, 1.5rem + 7vw, 7.5rem)` / 0.95 | 400 | Display, italic for emphasis words | Landing hero |

Rules:

- Use `tabular-nums` for credits, progress %, timecode, and counts.
- Prompt text is never italic.
- Mono is never used for paragraphs.
- Uppercase appears only in 11 px mono slate labels. Headlines are never all-caps; all-caps headlines are a competitor tell (§3.10).
- Line length for prompt display is at most 72ch.

### 3.5 Spacing, sizing, and layout grid

The base unit is 4 px, which matches Tailwind's default `--spacing: 0.25rem` **[verified]**.

| Thing | Value | Notes |
|---|---|---|
| Sidebar | 240 px expanded / 64 px rail | Persisted per user in a cookie, so SSR renders the right width with no layout shift. |
| Top bar | 52 px | Sticky. A 1 px `--border` bottom edge appears only after scroll. |
| Tool panel (Video and tools) | 360 px (min 320, max 420; resizable) | The Generate footer pins to the bottom of the panel. |
| Info panel (detail view) | 400 px | 360 px below 1440 px of viewport. |
| Dock composer | max-width 880 px, 16 px from the bottom | 720 px on the Explore page. |
| Masonry gap | 6 px (Explore, dense) / 12 px (Library, comfortable) | Tiles have a 10 px radius. |
| Batch group gap | 32 px between groups, 8 px between takes | — |
| Content max width (marketing) | 1200 px; hero is full-bleed | — |
| Hit targets | ≥ 32 px desktop, ≥ 44 px touch | Chips are 28 px tall but get padded hit areas. |

### 3.6 Radii

| Token | px | Use |
|---|---|---|
| `rounded-xs` | 4 | Badges, `kbd`, progress tracks |
| `rounded-sm` | 6 | Small chips, menu-item highlight |
| `rounded-md` | 10 | Buttons, inputs, segmented controls |
| `rounded-tile` | 10 | Media tiles (masonry, results) |
| `rounded-lg` | 14 | Cards, frame slots, preset tiles |
| `rounded-xl` | 20 | Composer, popovers, panels, sheets |
| `rounded-2xl` | 28 | Dialogs, hero media, marketing cards |
| `rounded-full` | — | Pills: credits, model pill, avatar |

### 3.7 Elevation, borders, glass, and glow

| Level | Surface | Border | Shadow | Examples |
|---|---|---|---|---|
| e0 | `bg` | — | — | Page canvas |
| e1 | `surface` | `border` | `hairline` | Sidebar, cards, panels |
| e2 | `surface-2` | `border-strong` | `hairline` | Hovered card, chip, input |
| e3 | `elevated` | `border` (inside the shadow ring) | `popover` | Menus, popovers, model quick menu, dock composer |
| e4 | `elevated` over `scrim` | — | `modal` | Dialogs, model picker, lightbox info panel |

- **Glass (Decision).** Use glass only where the UI floats over media: the dock composer over the feed, toolbars over the lightbox stage. Recipe: `background: oklch(0.185 0.012 260 / 0.72); backdrop-filter: blur(16px) saturate(1.2)`. Fall back to a solid `--elevated` when `@supports not (backdrop-filter: blur(1px))`, or when the user prefers reduced transparency (`@media (prefers-reduced-transparency: reduce)`).
- **Glow (Decision).** `shadow-glow-accent` appears on the Generate button only, on hover and focus, and on the "Most chosen" pricing card. `shadow-glow-select` marks a selected tile, frame slot, or preset. Never glow text.
- **Borders.** In a dark UI, elevation reads through lightness steps plus a hairline. Avoid heavy drop shadows on e1 and e2.

### 3.8 Motion

| Token | Value | Use |
|---|---|---|
| `--dur-instant` | 80 ms | Press feedback, checkbox, toggle thumb |
| `--dur-fast` | 140 ms | Hover color, chip hover, tooltip in |
| `--dur-base` | 200 ms | Popovers and menus in (fade + 4 px rise + 0.98→1 scale); toast in |
| `--dur-slow` | 280 ms | Sheets, side panels, dialogs |
| `--dur-slower` | 420 ms | Route view transitions, hero reveals, the "develop" fade-in of a finished take |
| `--ease-enter` | `cubic-bezier(0.16, 1, 0.3, 1)` | Everything that enters |
| `--ease-exit` | `cubic-bezier(0.7, 0, 0.84, 0)` | Exits, at 0.7× the enter duration |
| `--ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` | Layout and reposition |
| Spring (Motion) | stiffness 400, damping 32 | Drag-and-drop, reorder, optimistic card insert (layout animation) |

Choreography (**Decision**):

1. **Popovers** grow from their trigger, using Radix's `--radix-popover-content-transform-origin` **[inferred]**.
2. **Optimistic insert.** A new batch slides in at the top of the feed (y −8 → 0, opacity 0 → 1, 200 ms). Existing groups animate down with layout animation.
3. **Developing → done.** The finished image crossfades from the blurred preview: `filter: blur(12px) → 0` and `opacity 0.6 → 1` over 420 ms. Then a "New" dot pulses once.
4. **Progress.** Bars animate `transform: scaleX()` linearly between server ticks. Interpolate toward the ETA, but never past 95% until the server says done.
5. **Hover-to-play.** Crossfade poster → video over 120 ms once the video fires `playing`. On leave, pause and reset to the poster.
6. **Route view transitions.** Card → detail morphs via React `<ViewTransition name={"take-" + id}>`. The Next.js 16.4.6 bundled docs say: *"View transitions work in the App Router with no configuration. React 19.3 includes the `<ViewTransition>` component and `addTransitionType` API"*. They also note that browsers without support simply don't animate. **[verified]** in `next@16.4.6/dist/docs/01-app/02-guides/view-transitions.md`. An earlier search summary described this as experimental **[docs-summary]**, so the engineering team should confirm before relying on it.
7. **Reduced motion** (`motion-reduce:`, **[verified]** that the variant exists). Turn off the sweep, shimmer and pulse; show a static grain. No hover autoplay; show a ▶ affordance instead. Route transitions become a 0–80 ms opacity fade. Marketing letterbox reveals and parallax are disabled.

### 3.9 Iconography, imagery, and original motifs

- **Icons.** `lucide-react@1.83.0` (ISC) **[verified]**: 1.5 px stroke, 16 px in chips, 18 px in buttons, 20 px in nav. Since Lucide has no filled variants, active nav items get a `surface-2` pill background plus `text-fg` (**Decision**). Provider and model logos appear only as small neutral monograms (§12, legal question).
- **Media placeholders.** Compute a `thumbhash` string (`thumbhash@0.1.1`, MIT, **[verified]**) when each asset is stored. Render it as a blurred placeholder at the exact aspect ratio: no layout shift, and the blur-up reads as "developing".
- **Original motifs (Decision):**
  - **Slate chips**: a mono uppercase label plus a value, e.g. `MODEL  Aurora 2` · `RATIO  16:9` · `TAKE  3/4`. Used in batch headers, detail panels, and Director shot cards.
  - **Timecode**: durations and playheads as `00:00:05:12` (frames at the clip's fps), or `0:05` in compact spaces.
  - **Grain-and-sweep "developing" state**: a darkroom metaphor that is ours. A static fine grain over the thumbhash, plus a soft diagonal light sweep while running.
  - **Letterbox reveal**: marketing hero media starts at 2.39:1 with black bars that open to full-bleed as you scroll.
  - **Takes**: variations in a batch are labelled T1–T4. "Take 3 of 4" appears in the lightbox counter.

### 3.10 Trade-dress guardrails (do / don't)

| Observed at | Distinctive element (observed) | Don't | Do instead |
|---|---|---|---|
| Higgsfield | Lime/chartreuse CTA on near-black, "Generate ✦ 32" [1][m-hf-createvideo]; all-caps heavy display headings ("WHAT ARE WE CREATING TODAY?") [2][m-hf-supercomputer]; two-column Features/Models mega menus with TOP/NEW tags [3][m-hf-image-menu]; rotary dial and LCD-style audio controls [4][m-hf-audio]; a speed-ramp curve widget in a "Director Panel" [5][m-hf-cinema-director]; product names (Soul, Cinema Studio, Supercomputer, Popcorn, DOP, Photodump, Recast, Vibe Motion, Click to Ad) **[verified]** | Copy the lime CTA, the all-caps display headings, the mega-menu structure, the dial, those names, or their preset names and thumbnails | Amber "Tungsten" CTA; serif display headings; sidebar IA (§4); a segmented speed control (§5.6); generic feature names |
| Leonardo | Purple Generate button with token count; all-caps heavy marketing type; colored all-caps plan names [1][m-leo-img] [2][m-leo-pricing] **[verified]** | Copy the plan naming or styling | Our own plan names (§6.2) |
| Midjourney | Coral accent on a light UI; nav words "Explore / Create / Edit / Organize"; "Vary (Subtle/Strong)" labels [1][m-mj-detail] **[verified]** | Copy the IA wording verbatim | "Variations: subtle / bold" (§5.10) |
| Krea | Centered top icon toolbar pill; blue CTA [1][m-krea-video] **[verified]** | Use a centered icon pill as the main nav | Sidebar |
| Magnific | Pink "+ Create"; "Spaces"; "Upscale Conf" banner [1][m-magnific-video] **[verified]** | — | — |
| Everyone | Marketing copy | Reuse any headline or FAQ wording | Original microcopy (§8) |

---

## 4. Global layout and navigation IA

### 4.1 Decision: left sidebar plus a slim top bar (marketing keeps a top nav)

Why a sidebar:

- **Higgsfield's way doesn't scale to wayfinding.** Its top nav carries 13+ items and relies on mega menus listing about 30 features and 25 models [image menu][m-hf-image-menu], [video menu][m-hf-video-menu] **[verified]**. That suits a marketing-driven catalog. Inside a tool, though, nothing shows which tool you're in or which ones you use, and hover menus are slow to scan.
- **Sidebars carry 20+ tools comfortably.** Runway [1][m-runway-cmdk], Magnific [2][m-magnific-video], Luma [3][m-luma-boards], ElevenLabs [4][m-el-explore], Midjourney [5][m-mj-explore] and Leonardo's labelled icon rail [6][m-leo-community] **[verified]** all use one. Sidebars support group headers, pinning (Magnific pins tools in its launcher [7][m-magnific-tools-launcher]), recents, and a persistent credits meter (Luma: "58% of credits remaining" [8][m-luma-boards]).
- **Collapsing to a rail** returns about 176 px to the canvas on 1280–1439 px screens. Leonardo and Runway both use rails [9][m-runway-actwo] **[verified]**.
- **The marketing site (logged out) keeps a top nav**, because there are few destinations and SEO needs crawlable links (§6.1).

### 4.2 App shell anatomy

```
┌──────────────┬─────────────────────────────────────────────────────────────────────┐
│ ◧ {Brand}  « │ Video › Generate   [Project: Coffee ad ▾]   [⌕ Search… ⌘K]   ◔2  ◎1,240  🔔  (A) │  ← top bar 52px
│ [+ New   N]  ├─────────────────────────────────────────────────────────────────────┤
│ ⌂ Home       │                                                                     │
│ ◎ Explore    │   page content (tool panel + feed / masonry / library …)            │
│ ▤ Library    │                                                                     │
│ DIRECTOR     │                                                                     │
│ 🎬 Productions│                                                                     │
│ ● Live       │                                                                     │
│ IMAGE      ▾ │                                                                     │
│   Generate   │                                                                     │
│   Edit …     │                                                                     │
│ VIDEO      ▾ │                                                                     │
│ AUDIO      ▸ │                                                                     │
│ CAST & LOOK  │                                                                     │
│ PINNED       │                                                                     │
│ ───────────  │                                                                     │
│ ◎ 1,240 credits  ◔ 62%   [Top up] │                                                 │
│ ? Help  ⚙ Settings │                                                              │
│ (A) Ana · Creator ▾ │                                                             │
└──────────────┴─────────────────────────────────────────────────────────────────────┘
```

### 4.3 Sitemap and route map (Next.js App Router)

`(marketing)` routes are public. `(app)` routes require auth. **Decision.**

| Group | Item (sidebar label) | Route | Primary job | Parity note (generic) |
|---|---|---|---|---|
| — | Home | `/home` | Hero composer, recents, quick tools, trending presets | Krea's home with a "Generate" tool list and Open buttons [1][m-krea-onboarding] |
| — | Explore | `/explore`, `/explore/[takeId]` (public) | Community masonry, Recreate | P19 |
| — | Library | `/library`, `/library?type=video`, `/library/f/[folderId]`, `/projects/[projectId]` | All takes and uploads, folders/projects | P21 |
| Director | Productions | `/director`, `/director/new`, `/director/[productionId]` | One-shot movies, series, storyboards (Director spec) | Agentic runs (P26) |
| Director | Live | `/live`, `/live/[channelId]` | Continuous channels (Director spec) | — |
| Image | Generate | `/image` | Text → image, references, characters | P1 |
| Image | Edit | `/image/edit` | Instruction edit, inpaint, expand/outpaint | Krea edit [1][m-krea-edit], Leonardo canvas [2][m-leo-canvas] |
| Image | Upscale | `/image/upscale` | Upscale and enhance, with compare | [1][m-hf-upscale] [2][m-leo-upscaler] [3][m-krea-enhance] |
| Image | Relight | `/image/relight` | Light direction and color | Listed as a Higgsfield feature [1][m-hf-image-menu] |
| Image | Swap | `/image/swap` | Face or character swap (consented) | Runway Character Swap [1][m-runway-charswap] |
| Image | Product shots | `/image/product` | Packshots and lifestyle scenes from a product photo | [1][m-fourmula-features] |
| Video | Generate | `/video` | Text/image → video, start and end frames, camera, audio | P2, P8, P9 |
| Video | Effects | `/video/effects` | One-click effect presets on an image or video | P20 |
| Video | Motion | `/video/motion` | Transfer motion from a reference video to a character | Runway Act-Two [1][m-runway-actwo] |
| Video | Restyle | `/video/restyle` | Video → video restyle and edit | — |
| Video | Lip sync | `/video/lipsync` | Character + speech → talking video | Krea lip sync [1][m-krea-lipsync] |
| Video | Upscale | `/video/upscale` | Resolution and fps upscale | — |
| Audio | Voice | `/audio/voice` | Text-to-speech, change voice | [1][m-hf-audio] |
| Audio | Music | `/audio/music` | Score and loops | — |
| Audio | Sound FX | `/audio/sfx` | Foley and ambience | — |
| Audio | Dubbing | `/audio/dub` | Translate and dub a video | — |
| Cast & look | Characters | `/characters`, `/characters/new`, `/characters/[id]` | Consistent characters from photos | [1][m-fal-newcharacter] [2][m-synthesia-selfie] [3][m-krea-train] |
| Cast & look | Styles | `/styles` | Style references and moodboards | [1][m-magnific-styles] |
| Cast & look | Presets | `/presets`, `/presets/[slug]` (also public) | Effects, camera moves, templates | P20 |
| — | Usage & billing | `/settings/usage`, `/settings/billing` | Credits, spend, packs, auto-refill | P22 |
| — | Developers | `/settings/developers` | API keys, MCP server connection | Higgsfield's "MCP & CLI" surface [1][m-hf-home] |
| Marketing | Landing, Pricing, Models | `/`, `/pricing`, `/models`, `/models/[slug]` | Acquisition, SEO | Model landing pages [1][m-hf-model-hero] |
| Auth | Sign in/up, verify, onboarding | `/sign-in`, `/sign-up`, `/verify`, `/onboarding` | — | P25 |

There are **21 tools** in total: 6 Image, 6 Video, 4 Audio, 3 Cast & look, and 2 Director surfaces. Canvas/Boards (node workflows, like Higgsfield Canvas [hf-canvas][m-hf-canvas], Weavy [weavy-models][m-weavy-models] and Luma boards [luma-agent-scene][m-luma-agent-scene]) is deliberately **not in v1**.

### 4.4 Sidebar behavior

| Aspect | Spec |
|---|---|
| Widths | 240 px expanded, 64 px rail. Toggle with the « button or **⌘\\** (Ctrl+\\). The state is saved to a cookie (`sb=rail`) so SSR renders the right width. |
| Rail mode | Icons only, with a tooltip on the right after 300 ms. Group headers become 1 px dividers. Clicking the logo or « opens an **overlay** expansion that doesn't push content; Esc closes it. No hover-to-expand, which causes accidental expansion. |
| "+ New" button | A neutral `surface-2` button with a + icon and `N` kbd hint. It opens the **Quick create** menu: Movie (Director), Image, Video, Audio, Character, Upload. Don't use the accent here, because the accent is reserved for Generate. |
| Items | 32 px tall, 13 px label, 18 px icon. The active item gets a `surface-2` pill, `text-fg`, and a 2 px **teal** bar on the left. Hover gets `surface-2` at 60%. Optional badges: `New` (teal-soft), `Beta` (border-strong outline). |
| Groups | Headers are 11 px mono uppercase in `text-fg-subtle`. Each group collapses with a chevron, and the state persists. Image and Video expand by default. |
| Pinned | Users pin tools from ⌘K (`⌘P` on a highlighted tool) or from a tool header's `⋯ → Pin to sidebar`. Pinned items appear under PINNED (max 6) and can be reordered by drag. |
| Recents | Up to 3 recent projects or productions, with thumbnail and title, shown only in the expanded state. |
| Footer | The credits meter card (§4.7), an Upgrade link on free plans, Help, Settings, and the user row: avatar, name, plan badge, ▾ (§4.9). |
| A11y | `<nav aria-label="Primary">`. The current page has `aria-current="page"`. Group toggles use `aria-expanded`. Arrow-key roving focus within the list. |

### 4.5 Top bar

- **Left: page context.** Breadcrumb, for example `Video › Generate`. Where relevant, a project switcher pill ("Project: Coffee ad ▾") scopes new takes to that project. This echoes the project dropdown in Magnific's workspace [magnific-video][m-magnific-video] **[verified]**.
- **Center: search trigger.** A fake input that opens ⌘K, reading `⌕ Search tools, takes, presets…  ⌘K` (360 px wide; just an icon below `lg`).
- **Right, in order:**
  1. `Upgrade` (outline; free plan only)
  2. **Job tray** button (§4.8)
  3. **Credits pill** (§4.7)
  4. Notifications bell, with a dot when there is something unread
  5. Avatar
- The top bar is sticky and transparent at the top of the page. A hairline border appears after scroll.

### 4.6 Command palette (⌘K)

**Library:** `cmdk@1.1.1` (MIT; peer dependency React 18/19) **[verified]**, inside a Radix Dialog.

| Section | Contents | Notes |
|---|---|---|
| Suggestions (contextual) | For example on `/video`: "Add start frame", "Switch model…", "Apply camera move…", "Open last take" | Driven by the route |
| Create | New movie (Director), New image, New video, New audio, Upload files…, New character | `N` also opens Quick create |
| Tools | All 21 tools, each with icon and a one-line description, plus a pin toggle (`⌘P`) | Like Magnific's launcher, with pins [m-magnific-tools-launcher] |
| Models | Typing a model name shows "Use {model} for Video", which sets the composer model and navigates if needed | fal shows models in its ⌘K [m-fal-cmdk] |
| Presets | Matching presets with looping thumbnails; ↵ applies the preset to the right tool | — |
| Recent takes | The last 20 takes, with thumbnail, prompt excerpt and age | Runway shows assets in search [m-runway-cmdk] |
| Projects and productions | By name | — |
| Navigate | Home, Explore, Library, Settings pages | — |
| Account | Buy credits, Usage, Keyboard shortcuts, Sign out | v0 puts "Buy More Credits" in its palette [m-v0-cmdk] |

- **Footer hints:** `↑↓ Navigate · ↵ Open · ⌘↵ Open in new tab · Esc Close`. This copies the hint pattern from Runway's search [runway-cmdk][m-runway-cmdk] **[verified]**.
- **Search:** fuzzy matching with a synonym map: upscale↔enhance, i2v↔image to video, lipsync↔talking, bg↔background.
- **Scopes:** prefixes `model:`, `preset:` and `take:`.
- **Empty state:** "Nothing matches "neon fox"." followed by a row "Search Explore for "neon fox" →".
- **Opening:** ⌘K / Ctrl+K anywhere, or `/` when focus is not in a text field.

### 4.7 Credits indicator (pill, popover, and meter)

The data is the plan allowance, top-ups, bonus credits, and *reserved* credits for in-flight jobs.

| State | Pill appearance | Trigger |
|---|---|---|
| Normal | `◔ 1,240` with a ring showing the % of monthly plan credits left, in `text-fg-muted` | — |
| Reserving | The number ticks down to the post-job balance (300 ms) and a ghost "−48" floats up and fades | On Generate (optimistic) |
| Refund | A "+48" success pulse and the number ticks up | Job failed, blocked, or canceled |
| Low | Ring and number turn `warning` and a small "Low" label appears | Balance below 10% of plan, or below the cost of the user's most recent job |
| Empty | `danger` ring, and the pill becomes a button reading "Top up" | Balance 0, or below the cheapest available job |
| Unlimited relaxed (if the plan has it) | `∞ Relaxed` plus the credit balance | Plan feature, per Leonardo's "relaxed" rows [m-leo-pricing] |

**Popover (on click):**

- Big balance number, in mono with tabular figures.
- Breakdown rows: **Plan** (resets Dec 14 · 760 of 2,000), **Top-up** (valid until …), **Bonus** (expires …), **Reserved** (2 jobs · 96).
- Buttons: `Top up` (accent), `Usage →`, and an auto-refill row ("Off · Set up").
- Sources: Emergent's plan/top-up/free breakdown [m-emergent-credits], FLORA's Autopay [m-flora-credits], Higgsfield's auto-refill [m-hf-usage], Base44's renewal date and coupon [m-base44-credits] **[verified]**.

**Sidebar meter card:** the same information compressed. The ring and number sit on one line, with "Top up" as a text button.

### 4.8 Job tray (global queue)

The tray is persistent across navigation. It answers "what is running, what is it costing me, and when will it be done?" FLORA's "Tasks 0 active" pill [m-flora-node] and Weavy's "Tasks" menu [m-weavy-graph] **[verified]** were the inspiration.

- **Button:** a stacked-frames icon wrapped in a progress ring (the average progress of active jobs), with a count badge. When nothing is running, the button shows a plain icon.
- **Panel:** a 400 px popover, up to 70 vh tall, with tabs **Active (n)** and **Recent**.
  - Each row: 40 px thumbhash or preview · prompt excerpt · tool icon · state label with ETA ("Developing 42% · ~30 s", "Queued · #2") · a thin progress bar · `Cancel` (with refund) and `Open`.
  - Director jobs show stepped progress: "Ep. 3 · Scene 2/6 · Shot 9/24 · rendering".
- **Footer:** "3 of 4 slots in use · 2 queued" plus `Get more slots`, which links to Pricing. Concurrency and queue limits are plan features at Leonardo [m-leo-pricing] and a paid add-on at Higgsfield [m-hf-usage] **[verified]**.
- **Events:** a completed job sends a toast with a `View` button and moves the row to Recent with an unread dot.

### 4.9 User menu

A Radix DropdownMenu anchored on the avatar.

- **Header:** avatar, name, email, plan badge (`Creator`), and "1,240 credits · resets Dec 14".
- **Items:**
  - Profile & account
  - Library
  - Characters
  - Usage & billing
  - Upgrade plan (hidden on the top plan)
  - Developers (API & MCP)
  - Keyboard shortcuts `?`
  - What's new
  - Help & docs
  - Content policy
  - Sign out
- This mirrors the grouping in Cursor's account menu [m-cursor-usermenu] **[verified]**.

### 4.10 Notifications

- The bell opens a list grouped by Today and Earlier. Types:
  - Takes ready (batched: "4 takes ready")
  - Failures, with the refund noted
  - Director episode published or needs review
  - Community: likes, remixes of your take, follows
  - Billing: low credits, payment failed
- Sora shows failed generations in an activity panel [m-sora-failed] **[verified]**.
- **Browser push** is opt-in, and we ask contextually, after a user's first job that runs longer than 60 s. Never ask on page load. This follows Runway's "Get notifications when your generations are complete · Later / Enable" banner [m-runway-actwo] **[verified]**.

### 4.11 Responsive behavior

Breakpoints are Tailwind v4 defaults: sm 40rem, md 48rem, lg 64rem, xl 80rem, 2xl 96rem **[verified]** in `theme.css`.

| Viewport | Navigation | Composer | Feeds | Detail view |
|---|---|---|---|---|
| ≥ 1536 (2xl) | Sidebar expanded | Dock up to 880 px; panel 360–420 px | Explore 5–6 columns, Library 6 | Two panes; info panel 400 px |
| 1280–1535 (xl) | Expanded (user can choose rail) | Same | Explore 4–5, Library 5 | Two panes |
| 1024–1279 (lg) | Rail by default; overlay expand | Dock; panel 320 px | 4 | Two panes; info 360 px |
| 768–1023 (md) | Rail as overlay | Dock full-width. The Video panel becomes a "Shot setup" bottom sheet opened from a chip. | 3 | Media on top; info in a bottom sheet |
| < 768 | **No sidebar.** Bottom tab bar (Home · Explore · ⊕ Create · Library · Activity); compact 48 px top bar (logo, credits, avatar) | Sticky bottom composer above the tab bar: one line + ⚙ + Generate. Settings open in a bottom sheet (`vaul`). The model picker opens full-screen. | Explore 2 columns; Library 2; video results 1 | Full-screen. Swipe ←/→ between takes, swipe down to close; actions in a bottom bar plus a More sheet. |

- **⊕ Create** opens a sheet with a tool grid, in the style of the Photoroom and CapCut iOS homes [m-photoroom-ios-home] [m-capcut-ios-home] **[verified]**.
- **Touch:** hover actions become a long-press context menu plus an always-visible `⋯`. Hover-to-play becomes in-view autoplay (muted, one tile at a time) or tap-to-play (§7.1).

<!-- CONTINUE-3 -->
