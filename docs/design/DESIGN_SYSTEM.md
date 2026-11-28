# Cutprint design system

> ## Revision 2 — media first, no gimmicks (overrides everything below)
>
> Owner feedback on the first mockups: they read as AI-generated. The cause was decoration standing
> in for real content. These rules win over any older section or mockup detail:
>
> 1. **No illustration, ever.** No SVG/CSS "scenes", silhouettes, fake film frames or drawn art.
>    Every media slot shows real media (generated outputs, uploads, public showcase items). With no
>    media yet, show a quiet dark frame (`bg-surface`) with one small icon and a plain label.
> 2. **No faux-film decoration.** No perforations, edge-print text, grease-pencil circles, light leaks,
>    grain overlays or "negative" effects. The film vocabulary survives only where it is the plain
>    word for the thing (shot, scene, episode, take) — never as ornament.
> 3. **Typography:** Archivo for everything — body/UI at normal width; big headlines at width
>    112–125, weight 750–800, tight leading, used sparingly. Courier Prime appears **only** inside the
>    Director's script view and Director chat (screenplay text). Prompt boxes use Archivo.
> 4. **Look & density:** like a premium pro tool (Higgsfield / Runway / Linear grade): true black stage,
>    big media grids with 4px gaps, tiles with 6px radius, 1px hairline borders, controls 6px radius,
>    no shadows except menus/dialogs, no gradients as decoration, no glows, no emoji, no icon soup.
>    One accent (Tungsten #FFB054) only on the primary action per view; Daylight #8FB6FF for
>    selection and focus. Generous whitespace on marketing; dense but calm in the app.
> 5. **Generation states** (`PrintFrame`): queued = dark frame + "Queued" (+ position); generating =
>    the start frame or latest preview blurred and dimmed with a thin progress line + percentage;
>    done = clean media, hover plays video; failed = dimmed + plain reason + "Not billed" + Retry.
> 6. **Copy:** plain verbs. "Generate", "Generate 4 videos · 48 credits" is fine as a button with a
>    clear cost; "Retry", "Download", "Upscale", "Extend". No jokes, no film puns in labels.
> 7. **Landing:** a confident type-led hero (headline + one prompt field + primary button) over a
>    **wall of real generated media** pulled from `/api/v1/explore` (autoplaying muted videos,
>    masonry); if the wall is empty, show the product UI itself (a live, non-interactive composer +
>    results preview) — not art. Then: how the Director works (real UI), model lineup as a clean
>    list, pricing teaser, FAQ, footer.
>
> Mockups in `docs/design/mockups/` remain useful only for **layout and density** (sidebar, composer
> column, results column, director studio arrangement). Ignore their illustrations and film ornament.


A projection booth at night: **the picture is the only light.** Every take is born as a
colour negative and is *printed* by a slit of tungsten light when it passes the check,
the moment a director calls "Cut! Print!". The film metaphor is the state machine itself,
not decoration.

Reference mockups (open the HTML in a browser; screenshots alongside):
`docs/design/mockups/cutprint/{landing,create-video,director}.html` (+ `cutprint.css`) is
**the visual source of truth**. `docs/design/mockups/light-table/` is the runner-up we grafted
ideas from. Tokens and the signature CSS are already in `src/app/globals.css`; primitives in
`src/components/ui` already use them.

## 1. Brand & voice

- Name: **Cutprint** (`BRAND` in `src/lib/brand.ts`; `NEXT_PUBLIC_APP_NAME` overrides). Tagline: "The film studio that never wraps."
- Voice: a calm, precise first AD. Plain verbs, sentence case, active voice, no hype, no filler.
  Say exactly what happens: "Shoot 4 takes", "Write my treatment", "Print take 3", "Reshoot".
  The same action keeps its name end to end (button "Publish" → toast "Published").
- Film-set vocabulary where it helps: takes (T1–T4), circled takes, shot, scene, episode,
  slate, edge print, dailies, "on air". Never cute for its own sake.
- Errors explain what happened and how to fix it ("Take 2 failed the check: the left hand
  changes shape at 0:03. 32 credits refunded." + **Reshoot take 2**). Empty states invite
  action ("Nothing is playing on your channel yet" + **Start a film**).
- Banned tells: ALL-CAPS tracked eyebrows over headings, "A · B · C" meta strings,
  "WORD — fragment" labels, "→" appended to buttons, one italic/coloured word in a headline,
  01/02/03 markers on non-sequences, identical rounded SaaS cards with soft shadows, gradient washes.

## 2. Color (dark only — media is judged against true black)

| Token (Tailwind) | Value | Role |
|---|---|---|
| `background` | #000000 Masking | page, stage, letterbox |
| `surface` | #1D1915 Booth | the one raised surface: sidebar, composer, panels, chat |
| `surface-2` / `elevated` / `elevated-2` | #27221D / #322C26 / #3B342D | hover + filled controls / menus, popovers, dialogs / hovered menu rows |
| `fg` | #F3EEE6 Screen | primary text (18.2:1) |
| `muted` / `subtle` / `disabled` | #A9A298 / #968F85 / #5E5850 | secondary / tertiary / disabled text |
| `border` / `border-strong` | rgba(243,238,230,.10 / .18) | rules |
| `input-border` | #6B645B Edge | outlines of controls (3.1:1) |
| `accent` (+`-hover`, `-active`, `-fg`) | #FFB054 Tungsten | **only** what spends light or credits: Shoot / Generate, the printing light, the playhead, cost |
| `grade` (+`-fg`), `ring` | #8FB6FF Daylight | your selection, focus rings, *your* overrides (locked cut, "from your note", circled by you) |
| `danger` / `tally` | #FF5A47 | on air, stop, destructive |
| `success` / `warning` | #7FD69A / #F5C451 | connected/ok, caution |
| `mask`, `mask-deep`, `mask-base`, `mask-ink` | #C2622A … | colour-negative orange: **only inside takes still in the lab**, never on chrome |

Rule: warm does, cool chooses. One Tungsten action per view.

## 3. Typography

Self-hosted via fontsource (imported in `src/app/layout.tsx`), no runtime font fetch.

- **Archivo Variable** (`font-sans`, `font-display`): the machine voice. Its width axis gives three voices:
  - `t-scope` (wdth 125, 800, −0.035em, lh 0.92): marketing headlines 64–92px; sentence case.
  - `t-title` (wdth 112, 760): app page titles 22–28px.
  - UI body at wdth 100: 13.5–15px; labels 12.5–13px, weight 500–600.
  - `t-data` (wdth 74, tabular nums): timecode, credits, counts, durations, model params. **Use this instead of monospace for numbers.**
  - `t-edge` (wdth 62, 9.5px, tracked, uppercase): edge print on film stock only.
- **Courier Prime** (`font-script`, `t-script`, `t-slug`): **only authored words that become the film**: prompts, loglines, sluglines (`t-slug`), action, dialogue, captions on the timeline, the Director's notes and the Director chat (formatted like a screenplay with character cues). Never for labels or numbers.
- Measures: 40–64ch for prose. Body lh 1.5.

## 4. Shape, elevation, spacing

- Picture (media frames, takes, players, thumbnails) is **hard-edged** (`rounded-none`).
- Controls use 3px (`rounded-md`/`rounded-lg` are mapped to 3px). Dialogs/menus 4–6px.
- Pills (`rounded-full`) only for tokens: the model pill, `@cast` chips, filters-as-chips.
- No soft drop-shadow kit and no glows, except the printing light (`shadow-print`). Separation = surface change + 1px rule.
- 4px grid; page gutters 24px desktop / 16px mobile; panel padding 16–20px; dense pro tool,
  but give media room.

## 5. Signature element: The Print (`src/components/media/print-frame.tsx`)

CSS is in globals.css (`.print`, `.is-queued | .is-developing | .is-printed | .is-ng`,
`.plate.pos/.neg`, `.slit`, `.stock.top/.bottom`, `.edge`, `.state`, `.grain`). Build one
React component and use it everywhere a take or shot appears (results grid, shot board,
timeline picture clips, Director live view, library):

| State | Look | Data mapping |
|---|---|---|
| Queued | raw stock: orange mask base, grain, perforation strips, edge print like `CP 5219 ARDENT TAKE 4 KL 4.0 0412+08` (stock code, project, take, model, frame count) | job queued |
| Developing | the colour negative of the start frame / poster (or of the prompt's placeholder art); a vertical slit of tungsten light sits at `--p` = progress %; left of the slit is already printed | running, progress 0–1 |
| Printed | clean positive; film furniture disappears; hover plays video | succeeded |
| Not good | fogged by a light leak + struck label "Failed the check, not billed" + **Reshoot** | failed / QA rejected (credits refunded) |

Circled takes: a hand-drawn grease-pencil ellipse (`.circled`, SVG path) around "Take 2";
white when the Director circles it, Daylight (`.by-you`) when you do. It draws on once.
The slit is the progress bar: animate `--p` with a 700ms standard ease as progress events arrive.

## 6. Motion

- UI transitions ≤ 220ms (`--ease-standard`), entrances use `--ease-enter`.
- **One orchestrated moment per surface**: on the landing hero the live frame prints itself
  (negative → positive as the slit sweeps) and the headline de-squeezes (wdth 62→125) synced to the
  slit. In the app: a take printing. Nothing else fades in on scroll.
- Responsive motion is welcome: menus, sheets, the grease-pencil circle, the tally pulse on air.
- `prefers-reduced-motion`: everything renders in its end state (already enforced globally).

## 7. App shell (`src/app/app/layout.tsx`)

```
┌ sidebar 232px (Booth) ┬ top bar 56px (Masking): project switcher | ⌘K search | ◔ N developing | credits pill | bell | avatar
│ [+ New  N]            │
│ Home                  │  page content (Masking stage; panels in Booth)
│ Showcase (explore)    │
│ Library               │
│ Director              │
│   Productions         │
│   Channels  ● 1 on air│
│ Studio                │
│   Image  Video        │
│   Lip sync and voices │
│   Characters          │
│   Moves and effects   │
│   Upscale and edit    │
│   Storyboards         │
│   Templates           │
│ ────────────────────  │
│ credits meter (strip of exposed vs unexposed frames, "Top up") │
│ user (plan)           │
└───────────────────────┘
```
Sidebar collapses to a 64px rail (`[`), mobile uses a 5-item bottom tab bar (Home, Studio,
Director, Library, You) and composers become bottom sheets. ⌘K command palette (cmdk) jumps to
any tool, model, production or setting. Job tray (◔ N developing) lists running generations
and productions with their Print thumbnails.

## 8. Components (beyond src/components/ui)

- **Shot setup composer** (create pages): mode tabs (Generate / Extend / Restyle), model pill
  (logo dot + name + chevron → model picker dialog with search, capability filters: audio,
  end frame, 4K, length, speed, cost; each row shows quality/speed and credits), the script box
  in Courier Prime with `@` cast/place mentions (chips), "Rewrite: Precise ▾" (enhance prompt),
  char count, start/end frame slots (drop, paste, pick from library; duration between them),
  camera-move strip (8 tiles + "See all 64"), length / frame (aspect) / takes / quality
  segmented controls, native sound switch with a one-line description, and the **Shoot button**:
  Tungsten, divided like a slate: "Shoot 4 takes | 48 credits / 12 a take", with "About 2 minutes"
  and "Takes that fail our check are free" underneath.
- **Takes column**: filter tabs All / Circled / No good, grid/list toggle; each generation is a
  slate row (prompt in Courier + labelled slate cells Model, Move, Length, Frame, Shot time)
  followed by its takes as Print frames 2-up; hover tools: Upscale, Extend, Lip sync, Download, ⋯.
- **Preset tiles**: hard-edged stills with a white motion diagram overlay (arrows for the move),
  name below; hover plays a loop when a preview exists.
- **Lightbox / take detail**: full-bleed Masking stage, filmstrip of sibling takes, metadata slate,
  actions (Download original, Upscale, Extend, Lip sync, Animate, Use as start frame, Remix, Publish).
- **Showcase feed**: masonry of printed takes, hover-to-play, Recreate (loads the slate into the composer).
- **Credit pill**: `t-data` balance; popover with plan, what credits make, Top up.
- **Director chat**: screenplay formatting: "YOU" / "DIRECTOR" character cues in Courier, action
  lines for what it did (✓ Printed shot 4, ⟳ Reshooting shot 6 with Seedance 2.5), approval cards
  ("Episode 13 will cost about 280 credits. Approve?").
- **Timeline**: tracks Captions, Picture (clips as Print frames: printed / negative / raw), Dialogue,
  Score, Effects; Tungsten playhead; your locks/notes in Daylight, the Director's pencil notes in Screen.

## 9. Pages (layouts follow the mockups; anything not shown follows the same grammar)

- **Landing** (`/`): full-bleed 2.39:1 live frame with "● On air · show, episode · timecode"
  strip (a real public production when one exists, else an SVG/canvas scene); headline "The film
  studio that never wraps." breaking the frame edge; one-line pitch field in Courier + **Write my
  treatment** (Tungsten) + "Free to plan. Nothing is shot until you approve the budget." Then:
  "From one line to a live channel" (six artifacts with elapsed timecode, not numbers),
  "Every take is checked before you pay for it" (the four Print states, drag-the-printing-light
  scrubber), "Every department in one studio" (camera-move tiles; features set as end credits
  role | names), models marquee as a plain credit roll, closing CTA "Nothing is playing on your channel yet".
- **Pricing**: a lab rate card: plans as columns (Free, Creator, Pro, Studio), credits per month,
  "what your credits make" calculator (seconds of 1080p video per model), packs, honest notes (no countdowns).
- **Auth**: centered Booth panel on a dark still; email + password, Google/GitHub if configured.
- **App home**: "Continue" (running productions with live Print thumbnails), quick tools grid, recent takes, templates.
- **Create image / video**: shot setup left (400px Booth) + takes right (Masking) as in the mockup.
- **Moves and effects**: filterable tile grid by category; detail drawer with prompt fragment and recommended models.
- **Characters**: cast sheets (turnaround image + name in Courier + voice); create from photos; generate sheet.
- **Lip sync and voices / Upscale and edit / Storyboards / Templates**: same composer + results grammar, tool-specific inputs.
- **Library**: projects + filters (type, source, model), Print grid, bulk select.
- **Director list + new production**: one big Courier field ("Your film in one line"), format pills, mode
  (One film / Series / Endless channel), length, aspect, quality, budget cap, cast picker, checkpoints toggles,
  cost estimate, **Write my treatment**.
- **Director studio**: as `director.html`: header (title, episode budget meter, Pause after this shot, Stop),
  left Story bible (logline, rules, cast locked, continuity), center live channel player (2.39, ● On air, viewers,
  changeover cue, buffered-ahead bar, episode rail: aired / on air / shooting / writing) + episode shot board
  (id, Print thumb, slug + action, model, status, retry), right Director chat, bottom timeline.
- **Timeline editor** (`/app/edit/[id]`): monitor + tracks + inspector; render dialog.
- **Watch** (`/watch/[id]`): cinema page: player, episode list (film cans), "Up next is being shot" state, share.
- **Settings**: Profile · Providers (BYOK keys with status + Test) · Connections (MCP; one-click "Higgsfield account" OAuth) ·
  Developers (API keys, MCP server URL + Claude config snippet). **Billing**: plan, credits meter, packs, usage table.
  **Admin**: stats, jobs table (states as tally dots), users, platform keys.
