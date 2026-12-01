/**
 * Transition presets (research 01 §5.3). Two families:
 *  - Editor cuts (`native.timeline`): rendered by the FFmpeg timeline renderer (xfade types
 *    from src/lib/timeline TRANSITIONS).
 *  - Generated morphs: a short clip generated between two frames (start + end frame on a
 *    frames-to-video model); `promptFragment` describes the morph.
 */
import type { TransitionType } from "@/lib/timeline/schema";
import type { Preset } from "./types";

function cut(id: string, name: string, description: string, type: TransitionType, durationSec: number, promptFragment: string, tags: string[] = []): Preset {
  return { id, kind: "transition", name, category: "Editor", description, promptFragment, native: { timeline: { type, durationSec } }, tags };
}

function morph(id: string, name: string, description: string, promptFragment: string, tags: string[] = []): Preset {
  return {
    id,
    kind: "transition",
    name,
    category: "Generated morph",
    description,
    promptFragment,
    recommendedModels: ["pixverse-v6", "kling-4", "flux-3-video", "veo-3.1"],
    tags: ["generated", ...tags],
  };
}

export const TRANSITION_PRESETS: Preset[] = [
  cut("tr_cut", "Hard cut", "Instant cut with no transition.", "cut", 0, "hard cut"),
  cut("tr_dissolve", "Dissolve", "Soft cross-dissolve between shots.", "dissolve", 0.8, "soft cross-dissolve", ["soft"]),
  cut("tr_fade_black", "Dip to black", "Fade out to black and back in.", "fade", 1, "fade through black", ["soft", "scene-change"]),
  cut("tr_fade_white", "Dip to white", "Flash through white.", "fadewhite", 0.6, "flash through white", ["flash"]),
  cut("tr_wipe_left", "Wipe left", "Hard-edged wipe to the left.", "wipeleft", 0.6, "wipe to the left"),
  cut("tr_wipe_right", "Wipe right", "Hard-edged wipe to the right.", "wiperight", 0.6, "wipe to the right"),
  cut("tr_slide_left", "Push left", "New shot pushes the old one out to the left.", "slideleft", 0.5, "push slide to the left"),
  cut("tr_slide_right", "Push right", "New shot pushes the old one out to the right.", "slideright", 0.5, "push slide to the right"),
  cut("tr_iris_open", "Iris open", "Circular reveal from the center.", "circleopen", 0.8, "iris opening from the center", ["retro"]),
  cut("tr_iris_close", "Iris close", "Circle closes to the center.", "circleclose", 0.8, "iris closing to the center", ["retro"]),
  cut("tr_clock_wipe", "Clock wipe", "Radial sweep like a clock hand.", "radial", 0.8, "radial clock wipe"),
  cut("tr_smooth_left", "Smooth left", "Soft-edged directional blend to the left.", "smoothleft", 0.7, "smooth directional blend"),
  cut("tr_smooth_right", "Smooth right", "Soft-edged directional blend to the right.", "smoothright", 0.7, "smooth directional blend"),
  cut("tr_zoom", "Zoom through", "Punch through the center into the next shot.", "zoomin", 0.5, "zoom through into the next shot", ["energy"]),
  cut("tr_pixelate", "Pixelate", "Dissolve through blocky pixels.", "pixelize", 0.6, "pixelate dissolve", ["digital"]),
  cut("tr_blur", "Blur", "Horizontal blur blend.", "hblur", 0.6, "motion blur blend"),
  cut("tr_whip", "Whip", "Fast whip-pan style transition.", "whip", 0.35, "whip pan transition", ["energy"]),

  morph("tr_morph", "Seamless morph", "One shot fluidly morphs into the next.", "seamless fluid morph from the first frame into the last frame, shapes and colors flowing continuously"),
  morph("tr_melt", "Melt", "The first scene melts into the second.", "the first scene melts and drips away like wax, revealing the second scene beneath", ["surreal"]),
  morph("tr_smoke", "Smoke", "Smoke billows across and reveals the new scene.", "thick smoke billows across the frame and clears to reveal the new scene"),
  morph("tr_splash", "Splash", "A wave of liquid washes the scene away.", "a splash of liquid washes across the frame, carrying the first scene away into the second"),
  morph("tr_flame", "Flame", "Fire burns away the first scene.", "flames burn the first image away like paper, revealing the second scene behind", ["fire"]),
  morph("tr_portal", "Portal", "A portal opens from one scene into the next.", "a glowing portal opens in the center and the camera flies through it into the second scene", ["portal"]),
  morph("tr_fly_through", "Fly-through", "Camera flies from one location into the next.", "the camera flies forward continuously, travelling from the first location into the second without a cut", ["fpv"]),
  morph("tr_match_cut", "Match cut", "Matching shapes bridge two scenes.", "match cut where a shape in the first scene becomes the matching shape in the second scene"),
  morph("tr_shatter", "Shatter", "The frame shatters like glass.", "the first image shatters like glass and the shards fall away to reveal the second", ["energy"]),
  morph("tr_old_film_card", "Old-film card", "Intermission-style film burn and card.", "vintage film burn flicker and scratched celluloid leading into the next scene", ["retro"]),
];
