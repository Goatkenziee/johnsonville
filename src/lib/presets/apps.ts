/**
 * Apps / templates (research 01 §6): pre-baked model + prompt + settings with an upload-only
 * UX. The UI renders `inputs` as upload slots and `fields` as small text/select controls;
 * `promptTemplate` placeholders `{{key}}` are filled from field values (see `renderAppPrompt`).
 */
import type { GenerationParams, InputRole, TaskKind } from "@/lib/types/generation";

export interface AppInput {
  role: InputRole;
  label: string;
  required: boolean;
  /** `accept` attribute for the upload control, e.g. "image/*". */
  accept: string;
}

export interface AppField {
  key: string;
  label: string;
  type: "text" | "select";
  options?: string[];
}

export interface AppTemplate {
  slug: string;
  name: string;
  description: string;
  category: string;
  kind: TaskKind;
  modelId: string;
  inputs: AppInput[];
  params: Partial<GenerationParams>;
  /** Prompt with `{{placeholders}}` for every field key. */
  promptTemplate: string;
  fields?: AppField[];
}

const IMG = "image/*";
const VID = "video/*";
const AUD = "audio/*";
const img = (role: InputRole, label: string, required = true): AppInput => ({ role, label, required, accept: IMG });
const vid = (role: InputRole, label: string, required = true): AppInput => ({ role, label, required, accept: VID });
const aud = (role: InputRole, label: string, required = true): AppInput => ({ role, label, required, accept: AUD });

export const APPS: AppTemplate[] = [
  // Ads / product
  {
    slug: "product-ad",
    name: "Product ad",
    description: "Turn one product photo into a polished 8-second commercial.",
    category: "Ads & product",
    kind: "image-to-video",
    modelId: "kling-4",
    inputs: [img("start_frame", "Product photo")],
    params: { durationSec: 8, aspectRatio: "9:16", resolution: "1080p", cameraMotionId: "motion_control_arm" },
    promptTemplate:
      "Premium commercial for {{product}}. {{style}} look, the product hero-lit on a clean set, precise motion-control camera sweep, light glints across the surface, ends on a confident packshot. Tagline mood: {{tagline}}",
    fields: [
      { key: "product", label: "Product name", type: "text" },
      { key: "style", label: "Style", type: "select", options: ["Luxury", "Tech", "Playful", "Minimal", "Sporty"] },
      { key: "tagline", label: "Tagline / mood", type: "text" },
    ],
  },
  {
    slug: "ugc-testimonial",
    name: "UGC testimonial",
    description: "A creator-style selfie video of someone recommending your product, with their own voice.",
    category: "Ads & product",
    kind: "reference-to-video",
    modelId: "seedance-2.5",
    inputs: [img("reference", "Product photo"), img("reference", "Creator / avatar photo", false)],
    params: { durationSec: 12, aspectRatio: "9:16", resolution: "720p", audio: true, cameraMotionId: "handheld" },
    promptTemplate:
      "Vertical selfie-style UGC video. A friendly {{persona}} holds {{product}} up to a phone camera in a {{setting}}, talks naturally and enthusiastically: \"{{script}}\". Authentic handheld phone footage, natural light, real room ambience.",
    fields: [
      { key: "product", label: "Product", type: "text" },
      { key: "persona", label: "Creator persona", type: "text" },
      { key: "setting", label: "Setting", type: "select", options: ["bright kitchen", "bedroom", "car", "bathroom mirror", "outdoor street", "gym"] },
      { key: "script", label: "What they say", type: "text" },
    ],
  },
  {
    slug: "unboxing",
    name: "Unboxing",
    description: "Satisfying hands-only unboxing of your product.",
    category: "Ads & product",
    kind: "image-to-video",
    modelId: "seedance-2.5",
    inputs: [img("start_frame", "Product or package photo")],
    params: { durationSec: 10, aspectRatio: "9:16", resolution: "720p", audio: true },
    promptTemplate:
      "Close-up hands-only unboxing of {{product}} on a {{surface}}. Tape peels, lid lifts, tissue paper rustles, the product is revealed and turned in the light. Crisp ASMR sounds, top-down and macro angles.",
    fields: [
      { key: "product", label: "Product", type: "text" },
      { key: "surface", label: "Surface", type: "select", options: ["white marble counter", "oak desk", "linen bedsheet", "black studio table"] },
    ],
  },
  {
    slug: "packshot",
    name: "Packshot end card",
    description: "A clean closing frame for your ad with room for a tagline.",
    category: "Ads & product",
    kind: "image-edit",
    modelId: "nano-banana-pro",
    inputs: [img("source_image", "Product photo")],
    params: { aspectRatio: "16:9", resolution: "2k" },
    promptTemplate:
      "Place this exact product as a hero packshot on a {{background}} backdrop, centered slightly right, soft studio reflections, generous empty space on the left for the headline \"{{headline}}\". Keep the product's label, shape and colors identical.",
    fields: [
      { key: "background", label: "Backdrop", type: "select", options: ["seamless white", "soft gradient", "deep black", "pastel color", "natural stone"] },
      { key: "headline", label: "Headline", type: "text" },
    ],
  },
  {
    slug: "giant-product",
    name: "Giant product",
    description: "Your product as a city-scale monument.",
    category: "Ads & product",
    kind: "image-edit",
    modelId: "nano-banana-pro",
    inputs: [img("source_image", "Product photo")],
    params: { aspectRatio: "9:16", resolution: "2k" },
    promptTemplate:
      "The exact product from the photo, enormous and towering like a monument in the middle of {{location}}, tiny people and cars around its base for scale, golden-hour light, photorealistic wide shot.",
    fields: [{ key: "location", label: "Location", type: "select", options: ["Times Square", "a desert highway", "a Tokyo crossing", "a mountain valley", "a beach at sunset"] }],
  },
  {
    slug: "product-photoshoot",
    name: "Product photoshoot",
    description: "Lifestyle and studio brand stills from one product photo.",
    category: "Ads & product",
    kind: "image-edit",
    modelId: "seedream-5.5",
    inputs: [img("source_image", "Product photo")],
    params: { numOutputs: 4, aspectRatio: "4:5" },
    promptTemplate:
      "Professional {{mode}} photograph of this exact product: {{scene}}. Keep the product identical (shape, label, colors). Commercial lighting, high-end brand campaign quality.",
    fields: [
      { key: "mode", label: "Shot type", type: "select", options: ["lifestyle scene", "studio hero", "flat lay", "in-hand close-up", "conceptual surreal"] },
      { key: "scene", label: "Scene", type: "text" },
    ],
  },
  {
    slug: "billboard",
    name: "Billboard placement",
    description: "See your product on a real-world billboard.",
    category: "Ads & product",
    kind: "image-edit",
    modelId: "gpt-image-2",
    inputs: [img("source_image", "Ad creative or product")],
    params: { aspectRatio: "16:9" },
    promptTemplate:
      "A photorealistic photo of a large {{placement}} displaying this exact creative, perspective-correct, natural daylight and reflections, busy surroundings, the creative fully legible.",
    fields: [{ key: "placement", label: "Placement", type: "select", options: ["highway billboard", "city bus side", "subway poster", "building wrap", "mall lightbox"] }],
  },
  {
    slug: "macro-product",
    name: "Macro shot",
    description: "Dramatic macro video of product details.",
    category: "Ads & product",
    kind: "image-to-video",
    modelId: "veo-3.1-fast",
    inputs: [img("start_frame", "Product photo")],
    params: { durationSec: 6, aspectRatio: "16:9", cameraMotionId: "macro", audio: true },
    promptTemplate: "Extreme macro shot gliding across the surface details of {{product}}, {{element}} interacting with it, razor-thin focus, cinematic light.",
    fields: [
      { key: "product", label: "Product", type: "text" },
      { key: "element", label: "Element", type: "select", options: ["water droplets", "drifting mist", "falling sparks", "flower petals", "ice crystals"] },
    ],
  },

  // Camera / pro
  {
    slug: "angles-pack",
    name: "Angles pack",
    description: "The same subject from a new camera angle.",
    category: "Camera & pro",
    kind: "image-edit",
    modelId: "nano-banana-pro",
    inputs: [img("source_image", "Photo")],
    params: { numOutputs: 4, resolution: "2k" },
    promptTemplate:
      "Re-photograph exactly the same subject, outfit, setting and lighting from a {{angle}} camera angle. Keep identity, proportions and details identical; only the camera position changes.",
    fields: [{ key: "angle", label: "Angle", type: "select", options: ["45° left", "45° right", "profile", "from behind", "low angle", "high angle", "top-down"] }],
  },
  {
    slug: "cinematic-shots-pack",
    name: "Cinematic shots pack",
    description: "Nine coverage framings of one scene (wide, close-up, low angle...).",
    category: "Camera & pro",
    kind: "image-edit",
    modelId: "nano-banana-pro",
    inputs: [img("source_image", "Scene photo")],
    params: { numOutputs: 4, aspectRatio: "16:9", resolution: "2k", styleId: "style_cinematic" },
    promptTemplate:
      "Create a {{framing}} of the same scene, same characters, wardrobe, location and lighting, as if a film crew covered it from another setup. Cinematic still.",
    fields: [{ key: "framing", label: "Framing", type: "select", options: ["extreme wide shot", "close-up", "extreme close-up", "low-angle shot", "top-down shot", "over-the-shoulder shot", "shot from behind"] }],
  },
  {
    slug: "zoom-pack",
    name: "Zoom pack",
    description: "Push deeper into or out of a photo with consistent detail.",
    category: "Camera & pro",
    kind: "image-edit",
    modelId: "nano-banana-2",
    inputs: [img("source_image", "Photo")],
    params: { numOutputs: 2 },
    promptTemplate: "The same scene at a {{level}} framing, keeping every detail, color and the lighting consistent with the original photo.",
    fields: [{ key: "level", label: "Zoom level", type: "select", options: ["much wider", "slightly wider", "slightly tighter", "much tighter", "extreme detail"] }],
  },
  {
    slug: "behind-the-scenes",
    name: "Behind the scenes",
    description: "The camera pulls back to reveal a film set around your photo.",
    category: "Camera & pro",
    kind: "image-to-video",
    modelId: "kling-4",
    inputs: [img("start_frame", "Photo")],
    params: { durationSec: 8, cameraMotionId: "set_reveal" },
    promptTemplate:
      "Start exactly on this frame, then the camera pulls back to reveal it was a film set: lighting rigs, boom mics, a director in a chair and crew members working around the scene.",
  },
  {
    slug: "next-shot",
    name: "Next shot",
    description: "Continue a still into what happens next.",
    category: "Camera & pro",
    kind: "image-to-video",
    modelId: "seedance-2.5",
    inputs: [img("start_frame", "Last frame / photo")],
    params: { durationSec: 6, audio: true },
    promptTemplate: "Continue directly from this frame: {{next}}. Same characters, location and lighting, seamless continuity.",
    fields: [{ key: "next", label: "What happens next", type: "select", options: ["the camera pulls back", "the camera pushes in", "someone enters the frame", "dusk falls", "it starts to rain", "the camera tilts up to the sky", "reverse angle on the subject"] }],
  },
  {
    slug: "camera-move",
    name: "Camera move",
    description: "Animate a photo with a chosen camera move.",
    category: "Camera & pro",
    kind: "image-to-video",
    modelId: "kling-4",
    inputs: [img("start_frame", "Photo")],
    params: { durationSec: 5 },
    promptTemplate: "{{action}}",
    fields: [{ key: "action", label: "What moves in the scene", type: "text" }],
  },

  // Transitions
  {
    slug: "morph-transition",
    name: "Morph transition",
    description: "Generate a seamless transition clip between two images.",
    category: "Transitions",
    kind: "frames-to-video",
    modelId: "pixverse-v6",
    inputs: [img("start_frame", "First image"), img("end_frame", "Last image")],
    params: { durationSec: 5 },
    promptTemplate: "{{transition}} from the first image into the second image, smooth and continuous.",
    fields: [{ key: "transition", label: "Transition", type: "select", options: ["Seamless morph", "Melt", "Smoke reveal", "Liquid splash", "Fire burn", "Portal fly-through", "Glass shatter"] }],
  },
  {
    slug: "keyframe-journey",
    name: "Keyframe journey",
    description: "A continuous flight between a start and end frame.",
    category: "Transitions",
    kind: "frames-to-video",
    modelId: "kling-4",
    inputs: [img("start_frame", "Start frame"), img("end_frame", "End frame")],
    params: { durationSec: 8, cameraMotionId: "fpv" },
    promptTemplate: "One continuous camera move travelling from the first frame to the last frame: {{path}}.",
    fields: [{ key: "path", label: "Path description", type: "text" }],
  },

  // Character / face
  {
    slug: "face-swap",
    name: "Face swap",
    description: "Swap a face into a photo. Only use faces you have consent to use.",
    category: "Character & face",
    kind: "face-swap-image",
    modelId: "face-swap",
    inputs: [img("source_image", "Target photo"), img("face", "Face to use")],
    params: {},
    promptTemplate: "Replace the face in the target photo with the provided face, matching skin tone, lighting, angle and expression naturally.",
  },
  {
    slug: "character-swap",
    name: "Character swap",
    description: "Replace the person in a video with your character; motion and camera are kept.",
    category: "Character & face",
    kind: "face-swap-video",
    modelId: "face-swap",
    inputs: [vid("source_video", "Video"), img("face", "Character image")],
    params: {},
    promptTemplate: "Replace the main person in the video with the character from the image, keeping the original motion, timing and camera.",
  },
  {
    slug: "motion-transfer",
    name: "Motion transfer",
    description: "Make your character perform the moves from a reference video.",
    category: "Character & face",
    kind: "motion-transfer",
    modelId: "kling-motion-control",
    inputs: [img("reference", "Character image"), vid("driving_video", "Motion reference video")],
    params: {},
    promptTemplate: "The character performs the exact movements of the reference video. {{notes}}",
    fields: [{ key: "notes", label: "Notes (optional)", type: "text" }],
  },
  {
    slug: "headshot",
    name: "Studio headshot",
    description: "A professional studio headshot from a casual selfie.",
    category: "Character & face",
    kind: "image-edit",
    modelId: "nano-banana-pro",
    inputs: [img("source_image", "Selfie")],
    params: { aspectRatio: "4:5", resolution: "2k" },
    promptTemplate:
      "Professional {{look}} headshot of the same person, identical face and identity, {{wardrobe}}, soft key light, clean background, shallow depth of field, natural skin retouch.",
    fields: [
      { key: "look", label: "Look", type: "select", options: ["corporate", "creative", "actor", "editorial", "LinkedIn"] },
      { key: "wardrobe", label: "Wardrobe", type: "text" },
    ],
  },
  {
    slug: "character-sheet",
    name: "Character sheet",
    description: "Turnaround sheet (front, 3/4, profile) for consistent casting.",
    category: "Character & face",
    kind: "image-edit",
    modelId: "nano-banana-pro",
    inputs: [img("reference", "Character reference")],
    params: { aspectRatio: "16:9", resolution: "2k" },
    promptTemplate:
      "Character turnaround sheet of exactly this character: front view, three-quarter view, profile and back view side by side on a neutral grey backdrop, consistent outfit and proportions, even studio light. {{notes}}",
    fields: [{ key: "notes", label: "Notes (optional)", type: "text" }],
  },
  {
    slug: "virtual-try-on",
    name: "Virtual try-on",
    description: "Dress a person in a garment from a product photo.",
    category: "Character & face",
    kind: "virtual-try-on",
    modelId: "virtual-try-on",
    inputs: [img("source_image", "Person photo"), img("garment", "Garment photo")],
    params: {},
    promptTemplate: "The person wearing the garment, natural fit and drape.",
  },

  // Talking
  {
    slug: "talking-photo",
    name: "Talking photo",
    description: "Make a portrait speak any line with lip-sync.",
    category: "Talking & audio",
    kind: "talking-avatar",
    modelId: "omnihuman-2",
    inputs: [img("reference", "Portrait"), aud("source_audio", "Voice audio (or leave empty and type a script)", false)],
    params: {},
    promptTemplate: "{{emotion}} delivery, natural head movement and blinking, expressive face.",
    fields: [{ key: "emotion", label: "Emotion", type: "select", options: ["Warm", "Excited", "Serious", "Calm", "Funny"] }],
  },
  {
    slug: "lipsync-video",
    name: "Lip-sync a video",
    description: "Re-sync a person's lips in a video to new audio (dubbing, fixes).",
    category: "Talking & audio",
    kind: "lipsync",
    modelId: "sync-lipsync-3",
    inputs: [vid("source_video", "Video"), aud("source_audio", "New audio")],
    params: {},
    promptTemplate: "",
  },
  {
    slug: "voiceover",
    name: "Voiceover",
    description: "Studio narration from a script.",
    category: "Talking & audio",
    kind: "text-to-speech",
    modelId: "elevenlabs-tts",
    inputs: [],
    params: {},
    promptTemplate: "{{script}}",
    fields: [{ key: "script", label: "Script", type: "text" }],
  },
  {
    slug: "music-video",
    name: "Music video",
    description: "A performance music-video clip of your artist from a photo.",
    category: "Talking & audio",
    kind: "image-to-video",
    modelId: "seedance-2.5",
    inputs: [img("start_frame", "Artist photo")],
    params: { durationSec: 10, aspectRatio: "9:16", audio: true, cameraMotionId: "low_wide_swagger" },
    promptTemplate: "{{genre}} music video: the artist performs to camera in {{location}}, rhythmic cuts of energy, dramatic colored lighting, crowd energy, beat-synced camera moves.",
    fields: [
      { key: "genre", label: "Genre", type: "select", options: ["Hip-hop", "Pop", "Rock", "Electronic", "R&B", "Indie"] },
      { key: "location", label: "Location", type: "text" },
    ],
  },
  {
    slug: "soundtrack",
    name: "Soundtrack",
    description: "An original instrumental score for your video.",
    category: "Talking & audio",
    kind: "music",
    modelId: "elevenlabs-music",
    inputs: [],
    params: { durationSec: 60 },
    promptTemplate: "{{mood}} {{genre}} instrumental score, cinematic arrangement, clear build and resolution. {{notes}}",
    fields: [
      { key: "mood", label: "Mood", type: "select", options: ["Uplifting", "Tense", "Melancholic", "Epic", "Playful", "Mysterious"] },
      { key: "genre", label: "Genre", type: "select", options: ["orchestral", "synthwave", "lo-fi", "ambient", "rock", "piano"] },
      { key: "notes", label: "Notes", type: "text" },
    ],
  },
  {
    slug: "foley",
    name: "Auto foley",
    description: "Generate synced sound effects for a silent clip.",
    category: "Talking & audio",
    kind: "video-to-audio",
    modelId: "mirelo-sfx-2",
    inputs: [vid("source_video", "Silent video")],
    params: {},
    promptTemplate: "{{sounds}}",
    fields: [{ key: "sounds", label: "Sounds to emphasise (optional)", type: "text" }],
  },

  // Story / long form
  {
    slug: "trailer",
    name: "Movie trailer",
    description: "A dramatic multi-shot trailer from a one-line premise.",
    category: "Story",
    kind: "text-to-video",
    modelId: "kling-4",
    inputs: [],
    params: { durationSec: 15, aspectRatio: "16:9", resolution: "1080p", styleId: "style_cinematic" },
    promptTemplate:
      "{{genre}} movie trailer for \"{{title}}\": {{premise}}. Multi-shot sequence: sweeping establishing shot, the hero in close-up, rising tension, a spectacular climax shot, ends on a title card. Epic trailer pacing.",
    fields: [
      { key: "title", label: "Title", type: "text" },
      { key: "genre", label: "Genre", type: "select", options: ["Sci-fi", "Thriller", "Fantasy", "Horror", "Action", "Drama", "Comedy"] },
      { key: "premise", label: "Premise", type: "text" },
    ],
  },
  {
    slug: "explainer",
    name: "Explainer",
    description: "A clear animated explainer clip with narration.",
    category: "Story",
    kind: "text-to-video",
    modelId: "veo-3.1-fast",
    inputs: [],
    params: { durationSec: 8, aspectRatio: "16:9", audio: true, styleId: "style_flat_vector" },
    promptTemplate: "Animated explainer: {{topic}}. Clean motion-graphics visuals, simple shapes and icons building the idea step by step, a friendly narrator says: \"{{line}}\"",
    fields: [
      { key: "topic", label: "Topic", type: "text" },
      { key: "line", label: "Narration line", type: "text" },
    ],
  },
  {
    slug: "storyboard-frames",
    name: "Storyboard frames",
    description: "Consistent storyboard panels for a scene.",
    category: "Story",
    kind: "text-to-image",
    modelId: "nano-banana-pro",
    inputs: [img("reference", "Character / style reference", false)],
    params: { numOutputs: 4, aspectRatio: "16:9", styleId: "style_marker" },
    promptTemplate: "Storyboard panel: {{scene}}. Consistent characters across panels, clear staging, cinematic composition.",
    fields: [{ key: "scene", label: "Scene", type: "text" }],
  },

  // Fun / craft
  {
    slug: "sticker",
    name: "Sticker",
    description: "Turn a photo into a glossy die-cut sticker.",
    category: "Fun & craft",
    kind: "image-edit",
    modelId: "gpt-image-2",
    inputs: [img("source_image", "Photo")],
    params: { aspectRatio: "1:1", styleId: "style_sticker" },
    promptTemplate: "Turn the main subject into a {{look}} die-cut sticker with a thick white border on a transparent background.",
    fields: [{ key: "look", label: "Look", type: "select", options: ["cute cartoon", "glossy realistic", "glitter", "retro badge", "kawaii"] }],
  },
  {
    slug: "plushie",
    name: "Plushie",
    description: "Your pet, person or object as a soft plush toy.",
    category: "Fun & craft",
    kind: "image-edit",
    modelId: "nano-banana-2",
    inputs: [img("source_image", "Photo")],
    params: { aspectRatio: "1:1", styleId: "style_plush" },
    promptTemplate: "Turn the subject into an adorable handmade plush toy with felt texture and stitched details, sitting on a {{place}}, keep its recognizable features and colors.",
    fields: [{ key: "place", label: "Where", type: "select", options: ["bed", "shop shelf", "kid's desk", "sofa", "studio backdrop"] }],
  },
  {
    slug: "action-figure",
    name: "Action figure",
    description: "A collectible figure in retail packaging.",
    category: "Fun & craft",
    kind: "image-edit",
    modelId: "nano-banana-pro",
    inputs: [img("source_image", "Photo")],
    params: { aspectRatio: "3:4", styleId: "style_figure_box" },
    promptTemplate: "The person as a collectible action figure inside retail blister packaging labelled \"{{name}}\", with accessories: {{accessories}}. Studio product shot.",
    fields: [
      { key: "name", label: "Figure name", type: "text" },
      { key: "accessories", label: "Accessories", type: "text" },
    ],
  },
  {
    slug: "effect-clip",
    name: "Effect clip",
    description: "A short viral effect clip from a photo.",
    category: "Fun & craft",
    kind: "image-to-video",
    modelId: "kling-4-flash",
    inputs: [img("start_frame", "Photo")],
    params: { durationSec: 5, aspectRatio: "9:16" },
    promptTemplate: "{{effect}}",
    fields: [{ key: "effect", label: "Effect", type: "select", options: ["the subject inflates like a balloon", "the subject turns to liquid chrome", "money rains from above", "the subject disintegrates into particles", "a giant hand grabs the subject", "flowers bloom across everything"] }],
  },

  // Utilities
  {
    slug: "upscale-video",
    name: "Upscale video",
    description: "Sharpen and upscale a video to up to 4K.",
    category: "Utilities",
    kind: "upscale-video",
    modelId: "seedvr2-video-upscale",
    inputs: [vid("source_video", "Video")],
    params: { scale: 2 },
    promptTemplate: "",
  },
  {
    slug: "remove-background",
    name: "Remove background",
    description: "Cut out the subject with a clean transparent background.",
    category: "Utilities",
    kind: "remove-background",
    modelId: "remove-background",
    inputs: [img("source_image", "Image")],
    params: {},
    promptTemplate: "",
  },
  {
    slug: "relight",
    name: "Relight",
    description: "Change the lighting of a photo.",
    category: "Utilities",
    kind: "relight",
    modelId: "relight",
    inputs: [img("source_image", "Photo")],
    params: {},
    promptTemplate: "{{light}} lighting",
    fields: [{ key: "light", label: "Lighting", type: "select", options: ["golden hour", "neon night", "soft studio", "dramatic side", "backlit rim", "candlelight", "overcast"] }],
  },
  {
    slug: "expand-image",
    name: "Expand image",
    description: "Outpaint a photo to a wider canvas.",
    category: "Utilities",
    kind: "outpaint",
    modelId: "outpaint",
    inputs: [img("source_image", "Photo")],
    params: { aspectRatio: "21:9" },
    promptTemplate: "Extend the scene naturally beyond the frame. {{notes}}",
    fields: [{ key: "notes", label: "What's beyond the frame (optional)", type: "text" }],
  },
];

export function getApp(slug: string): AppTemplate | undefined {
  return APPS.find((a) => a.slug === slug);
}

/** Fill `{{key}}` placeholders; unknown keys become empty, whitespace is tidied. */
export function renderAppPrompt(app: Pick<AppTemplate, "promptTemplate">, values: Record<string, string | undefined>): string {
  return app.promptTemplate
    .replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => (values[key] ?? "").trim())
    .replace(/\s+([.,:;!?])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/(^|[.!?]\s*)\.\s*/g, "$1")
    .trim();
}
