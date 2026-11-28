/**
 * Camera-motion presets (research 01 §4.3 / §4.4, neutral names). Each carries a strong
 * prompt fragment for prompt-controlled models and native parameters where a model family
 * exposes camera control:
 *  - `ltx`        LTX 2.5 `camera_motion` (8 values)
 *  - `minimax`    MiniMax H3 Max camera-controls `free_camera_preset` (13 values)
 *  - `higgsfield` Cinema Studio 4.0 `camera_movement` (33 values)
 *  - `kling`      Kling direct API `camera_control` ({ type, config })
 */
import type { Preset } from "./types";

type Native = NonNullable<Preset["native"]>;
interface CamOpts {
  ltx?: string;
  minimax?: string;
  higgsfield?: string;
  kling?: { type: string; config?: Partial<Record<"horizontal" | "vertical" | "pan" | "tilt" | "roll" | "zoom", number>> };
  tags?: string[];
  recommendedModels?: string[];
}

function cam(id: string, name: string, category: string, description: string, promptFragment: string, o: CamOpts = {}): Preset {
  const native: Native = {};
  if (o.ltx) native.ltx = { camera_motion: o.ltx };
  if (o.minimax) native.minimax = { free_camera_preset: o.minimax };
  if (o.higgsfield) native.higgsfield = { camera_movement: o.higgsfield };
  if (o.kling) native.kling = { camera_control: o.kling.config ? { type: o.kling.type, config: o.kling.config } : { type: o.kling.type } };
  return {
    id,
    kind: "camera",
    name,
    category,
    description,
    promptFragment,
    ...(Object.keys(native).length ? { native } : {}),
    ...(o.recommendedModels ? { recommendedModels: o.recommendedModels } : {}),
    tags: o.tags ?? [],
  };
}

const simple = (config: NonNullable<CamOpts["kling"]>["config"]) => ({ type: "simple", config });

export const CAMERA_MOTIONS: Preset[] = [
  // Basic
  cam("static", "Locked off", "Basic", "Tripod shot, no camera movement.", "static locked-off camera on a tripod, no camera movement, steady frame", {
    ltx: "static", higgsfield: "static-shot", tags: ["calm", "dialogue"],
  }),
  cam("handheld", "Handheld", "Basic", "Organic operator sway and micro-shake.", "handheld camera with subtle organic sway and natural micro-shake, documentary feel", {
    higgsfield: "handheld", tags: ["documentary", "energy"],
  }),
  cam("slow_drift", "Slow drift", "Basic", "Barely-there floating move that keeps the frame alive.", "very slow gentle camera drift, almost imperceptible floating movement", { tags: ["calm", "ambient"] }),
  cam("auto_camera", "Director's choice", "Basic", "Let the model pick the most cinematic move for the action.", "cinematic camera movement that best serves the action, motivated and smooth", { tags: ["auto"] }),

  // Push & pull
  cam("dolly_in", "Dolly in", "Push & pull", "Camera glides steadily toward the subject.", "slow smooth dolly-in toward the subject, steady forward camera travel", {
    ltx: "dolly_in", minimax: "dolly_in", higgsfield: "dolly-in", kling: simple({ zoom: 5 }), tags: ["push", "tension"],
  }),
  cam("dolly_out", "Pull out", "Push & pull", "Camera travels backward away from the subject.", "smooth dolly-out pulling the camera back away from the subject, revealing more of the scene", {
    ltx: "dolly_out", minimax: "dolly_out", higgsfield: "dolly-out", kling: simple({ zoom: -5 }), tags: ["pull", "reveal"],
  }),
  cam("rush_in", "Rush in", "Push & pull", "Exaggerated fast push that slams toward the subject.", "extremely fast aggressive dolly rush toward the subject, dramatic forward momentum", {
    minimax: "dolly_in", higgsfield: "dolly-in", kling: simple({ zoom: 10 }), tags: ["push", "energy", "social"],
  }),
  cam("rush_out", "Rush out", "Push & pull", "Camera yanks backward at speed.", "very fast dramatic pull-back, camera yanked away from the subject at speed", {
    minimax: "dolly_out", higgsfield: "dolly-out", kling: simple({ zoom: -10 }), tags: ["pull", "energy"],
  }),
  cam("vertigo", "Vertigo shot", "Push & pull", "Dolly and opposite zoom: subject holds size while the background warps.", "dolly zoom vertigo effect, the subject stays the same size while the background stretches and warps", {
    higgsfield: "dolly-zoom", tags: ["tension", "horror", "reveal"],
  }),
  cam("eye_push", "Eye push", "Push & pull", "Push all the way into the subject's eyes.", "slow intense push-in ending in an extreme close-up of the subject's eyes", { tags: ["push", "emotion"] }),
  cam("pass_through", "Pass-through", "Push & pull", "Camera passes through a window, keyhole or gap into a new space.", "camera flies forward through a window or narrow gap, passing through into the space beyond in one continuous move", { tags: ["transition", "fpv"] }),
  cam("crane_push", "Crane push", "Push & pull", "Rising crane that ends in a push toward the subject.", "camera rises on a crane and then pushes in toward the subject in one fluid move", {
    higgsfield: "crane-up", kling: { type: "forward_up" }, tags: ["push", "epic"],
  }),
  cam("mouth_dive", "Mouth dive", "Push & pull", "Camera dives into an open mouth as a transition.", "camera dives straight into the character's open mouth, darkness swallowing the frame as a transition", { tags: ["transition", "surreal", "social"] }),

  // Zoom
  cam("zoom_in", "Zoom in", "Zoom", "Optical zoom toward the subject without camera travel.", "smooth optical zoom in on the subject, camera position fixed", {
    higgsfield: "slow-zoom-in", kling: simple({ zoom: 4 }), tags: ["zoom"],
  }),
  cam("zoom_out", "Zoom out", "Zoom", "Optical zoom out to widen the frame.", "smooth optical zoom out widening the frame, camera position fixed", {
    higgsfield: "slow-zoom-out", kling: simple({ zoom: -4 }), tags: ["zoom", "reveal"],
  }),
  cam("snap_zoom", "Snap zoom", "Zoom", "Sudden crash zoom for shock or emphasis.", "sudden snap crash zoom onto the subject for emphasis, fast and punchy", {
    higgsfield: "crush-zoom", kling: simple({ zoom: 10 }), tags: ["zoom", "comedy", "energy"],
  }),
  cam("snap_zoom_out", "Snap zoom out", "Zoom", "Abrupt crash zoom away from the subject.", "abrupt crash zoom out away from the subject, sudden widening of the frame", { kling: simple({ zoom: -10 }), tags: ["zoom", "comedy"] }),
  cam("zoom_bounce", "Zoom bounce", "Zoom", "Rapid in-and-out zoom bounce for comic energy.", "rapid playful zoom in and out bounce, yo-yo zoom with high energy", { tags: ["zoom", "comedy", "social"] }),
  cam("rack_focus", "Rack focus", "Zoom", "Focus pulls between foreground and background planes.", "rack focus shifting from the foreground to the background, shallow depth of field", {
    ltx: "focus_shift", higgsfield: "rack-focus", tags: ["focus", "dialogue"],
  }),

  // Lateral & tracking
  cam("truck_left", "Truck left", "Lateral & tracking", "Camera slides sideways to the left.", "smooth lateral truck to the left, camera slides sideways parallel to the scene", {
    ltx: "dolly_left", minimax: "truck_left", higgsfield: "truck-left", kling: simple({ horizontal: -5 }), tags: ["lateral"],
  }),
  cam("truck_right", "Truck right", "Lateral & tracking", "Camera slides sideways to the right.", "smooth lateral truck to the right, camera slides sideways parallel to the scene", {
    ltx: "dolly_right", minimax: "truck_right", higgsfield: "truck-right", kling: simple({ horizontal: 5 }), tags: ["lateral"],
  }),
  cam("slider_left", "Slider left", "Lateral & tracking", "Short precise slider move to the left.", "short precise slider move to the left with slight parallax, product-commercial smoothness", {
    higgsfield: "slider-left", kling: simple({ horizontal: -3 }), tags: ["lateral", "product"],
  }),
  cam("slider_right", "Slider right", "Lateral & tracking", "Short precise slider move to the right.", "short precise slider move to the right with slight parallax, product-commercial smoothness", {
    higgsfield: "slider-right", kling: simple({ horizontal: 3 }), tags: ["lateral", "product"],
  }),
  cam("pan_left", "Pan left", "Lateral & tracking", "Camera rotates left on a fixed tripod.", "slow pan left from a fixed tripod position", {
    minimax: "pan_left", higgsfield: "pan-left", kling: simple({ pan: -5 }), tags: ["pan"],
  }),
  cam("pan_right", "Pan right", "Lateral & tracking", "Camera rotates right on a fixed tripod.", "slow pan right from a fixed tripod position", {
    minimax: "pan_right", higgsfield: "pan-right", kling: simple({ pan: 5 }), tags: ["pan"],
  }),
  cam("whip_pan", "Whip pan", "Lateral & tracking", "Very fast blurred pan, often used as a transition.", "very fast whip pan with strong horizontal motion blur", {
    higgsfield: "whip-pan", kling: simple({ pan: 10 }), tags: ["pan", "transition", "energy"],
  }),
  cam("follow", "Follow", "Lateral & tracking", "Camera follows the moving subject from behind.", "tracking shot following the subject from behind at a steady distance", {
    higgsfield: "tracking", tags: ["tracking", "action"],
  }),
  cam("side_track", "Side track", "Lateral & tracking", "Camera moves alongside the subject at the same speed.", "side tracking shot moving alongside the walking subject at the same speed, profile view", {
    higgsfield: "side-tracking", tags: ["tracking", "action"],
  }),
  cam("lead", "Lead", "Lateral & tracking", "Camera retreats in front of the subject as they advance.", "leading shot, camera moves backward in front of the subject as they walk toward the lens", { tags: ["tracking", "dialogue"] }),
  cam("arc_left", "Arc left", "Lateral & tracking", "Semicircular sweep around the subject to the left.", "smooth arc shot sweeping around the subject to the left, keeping them centered", {
    higgsfield: "arc-left", tags: ["arc", "orbit"],
  }),
  cam("arc_right", "Arc right", "Lateral & tracking", "Semicircular sweep around the subject to the right.", "smooth arc shot sweeping around the subject to the right, keeping them centered", {
    higgsfield: "arc-right", kling: { type: "right_turn_forward" }, tags: ["arc", "orbit"],
  }),

  // Vertical
  cam("tilt_up", "Tilt up", "Vertical", "Camera tilts upward from a fixed point.", "slow tilt up from a fixed position, revealing what is above", {
    minimax: "tilt_up", higgsfield: "tilt-up", kling: simple({ tilt: 5 }), tags: ["tilt", "reveal"],
  }),
  cam("tilt_down", "Tilt down", "Vertical", "Camera tilts downward from a fixed point.", "slow tilt down from a fixed position", {
    minimax: "tilt_down", higgsfield: "tilt-down", kling: simple({ tilt: -5 }), tags: ["tilt"],
  }),
  cam("crane_up", "Crane up", "Vertical", "Camera rises on an arm above the scene.", "camera rises smoothly on a crane, lifting above the scene", {
    ltx: "jib_up", minimax: "pedestal_up", higgsfield: "crane-up", kling: simple({ vertical: 5 }), tags: ["crane", "epic", "reveal"],
  }),
  cam("crane_down", "Crane down", "Vertical", "Camera descends on an arm into the scene.", "camera descends smoothly on a crane down into the scene", {
    ltx: "jib_down", minimax: "pedestal_down", higgsfield: "crane-down", kling: { type: "down_back" }, tags: ["crane"],
  }),
  cam("overhead_crane", "Overhead crane", "Vertical", "Rises to a top-down view directly above the subject.", "camera cranes up and over the subject's head into a top-down bird's-eye view", {
    higgsfield: "crane-up", tags: ["crane", "top-down"],
  }),
  cam("pedestal_up", "Pedestal up", "Vertical", "Vertical rise with no tilt.", "camera pedestals straight up without tilting, level horizon", {
    minimax: "pedestal_up", higgsfield: "pedestal-up", kling: simple({ vertical: 4 }), tags: ["vertical"],
  }),
  cam("pedestal_down", "Pedestal down", "Vertical", "Vertical descent with no tilt.", "camera pedestals straight down without tilting, level horizon", {
    minimax: "pedestal_down", higgsfield: "pedestal-down", kling: simple({ vertical: -4 }), tags: ["vertical"],
  }),
  cam("float_up", "Float up", "Vertical", "Dreamlike slow upward levitation.", "dreamlike slow upward floating camera, weightless levitation", { tags: ["dreamy", "vertical"] }),
  cam("top_down", "Top-down", "Vertical", "Static overhead bird's-eye perspective.", "static top-down overhead shot, bird's-eye perspective looking straight down", { tags: ["angle", "top-down"] }),

  // Orbit & rotation
  cam("orbit_360", "Orbit 360", "Orbit & rotation", "Full circle around the subject.", "camera orbits a full 360 degrees around the subject, keeping them centered", {
    higgsfield: "drone-orbit", tags: ["orbit", "hero"],
  }),
  cam("orbit_left", "Orbit left", "Orbit & rotation", "Partial orbit counter-clockwise around the subject.", "camera orbits slowly counter-clockwise around the subject", { higgsfield: "arc-left", tags: ["orbit"] }),
  cam("orbit_right", "Orbit right", "Orbit & rotation", "Partial orbit clockwise around the subject.", "camera orbits slowly clockwise around the subject", { higgsfield: "arc-right", tags: ["orbit"] }),
  cam("turntable", "Turntable", "Orbit & rotation", "Slow turntable rotation with the subject centered.", "slow turntable rotation around the centered subject, product showcase, even lighting", {
    tags: ["orbit", "product"], recommendedModels: ["kling-4", "seedance-2.5"],
  }),
  cam("object_spin", "Object spin", "Orbit & rotation", "The subject itself spins in 3D.", "the object spins smoothly in 3D in front of a static camera", { tags: ["product", "logo"] }),
  cam("barrel_roll", "Barrel roll", "Orbit & rotation", "Camera rolls around the lens axis.", "camera performs a full barrel roll around the lens axis, horizon rotating", {
    minimax: "roll_right", kling: simple({ roll: 8 }), tags: ["roll", "energy"],
  }),
  cam("dutch_roll", "Dutch roll", "Orbit & rotation", "Slow roll into a canted angle.", "slow camera roll into a tilted dutch angle, growing unease", { minimax: "roll_left", kling: simple({ roll: -4 }), tags: ["roll", "tension"] }),
  cam("time_freeze", "Time-freeze orbit", "Orbit & rotation", "The moment freezes while the camera sweeps around it.", "bullet-time effect, the action freezes mid-moment while the camera sweeps around it", {
    higgsfield: "bullet-time", tags: ["orbit", "action", "vfx"],
  }),
  cam("motion_control_arm", "Motion-control arm", "Orbit & rotation", "Precise robotic arm path, perfect for products and cars.", "precise high-speed robotic motion-control arm move, sweeping macro-to-wide path, commercial look", {
    higgsfield: "robot-arm", tags: ["product", "commercial"],
  }),
  cam("beauty_move", "Beauty move", "Orbit & rotation", "Slow flattering glide for portraits and beauty.", "slow flattering beauty camera glide, soft light, gentle arc around the face", { tags: ["portrait", "fashion"] }),
  cam("s_curve", "S-curve glide", "Orbit & rotation", "Forward glide weaving in a gentle S.", "camera glides forward in a gentle S-curve, weaving through the scene", { minimax: "s_curve_forward", tags: ["glide"] }),

  // Aerial
  cam("fpv", "FPV", "Aerial", "Agile racing-drone weave through space.", "fast FPV drone flight weaving through the environment, banking turns, close passes", { tags: ["aerial", "energy"] }),
  cam("aerial_glide", "Aerial glide", "Aerial", "Smooth drone glide over the landscape.", "smooth aerial drone glide over the landscape, high altitude, stable horizon", { tags: ["aerial", "establishing"] }),
  cam("aerial_reveal", "Aerial reveal", "Aerial", "Rises and pulls away to reveal the geography.", "drone rises and pulls back to reveal the vast surrounding landscape", {
    higgsfield: "aerial-pullback", tags: ["aerial", "reveal", "establishing"],
  }),
  cam("heli_shot", "Heli shot", "Aerial", "Wide high-altitude sweep.", "wide sweeping helicopter shot at high altitude over the scene", { higgsfield: "helicopter-shot", tags: ["aerial", "epic"] }),
  cam("planet_pullback", "Planet pull-back", "Aerial", "Pulls back from the subject all the way to orbit.", "continuous pull-back from the subject up through the clouds to a view of the planet from orbit", { tags: ["aerial", "reveal", "social"] }),
  cam("drone_orbit", "Drone orbit", "Aerial", "High orbit around a landmark or subject.", "drone orbits high around the subject, wide landscape context", { higgsfield: "drone-orbit", tags: ["aerial", "orbit"] }),
  cam("hyperlapse", "Hyperlapse", "Aerial", "Moving time-lapse with compressed time.", "hyperlapse, camera moves forward while time is compressed, streaking lights and fast clouds", { tags: ["time", "city"] }),

  // Body & vehicle
  cam("body_mount", "Body-mount", "Body & vehicle", "Rig on the actor: face locked, world sways.", "body-mounted snorricam, the character's face locked in frame while the world sways around them", {
    higgsfield: "snorricam", tags: ["subjective", "tension"],
  }),
  cam("pov", "POV", "Body & vehicle", "First-person point of view.", "first-person POV shot through the character's eyes", { higgsfield: "pov", tags: ["subjective"] }),
  cam("hero_follow", "Hero follow", "Body & vehicle", "Low heroic angle following a striding subject.", "low heroic angle tracking the striding subject, powerful and confident", { higgsfield: "tracking", tags: ["hero", "action"] }),
  cam("run_follow", "Run follow", "Body & vehicle", "Low fast follow behind a sprinting subject.", "low fast camera running behind the sprinting subject, intense motion", { higgsfield: "tracking", tags: ["action", "energy"] }),
  cam("car_mount", "Car mount", "Body & vehicle", "Camera fixed to the side of a moving vehicle.", "camera rigidly mounted on the side of a moving car, road blurring past", { tags: ["vehicle"] }),
  cam("chase_car", "Chase car", "Body & vehicle", "Low chase alongside speeding vehicles.", "low chase-car shot racing alongside speeding vehicles, motion blur", { tags: ["vehicle", "action"] }),
  cam("turbulence", "Turbulence", "Body & vehicle", "Violent shake as if hit by turbulence.", "violent camera shake and turbulence, impacts rattling the frame", { tags: ["shake", "action"] }),
  cam("low_wide_swagger", "Low-wide swagger", "Body & vehicle", "Low wide-angle music-video swagger.", "low wide-angle fisheye camera close to the performer, music-video swagger", { tags: ["music-video", "social"] }),
  cam("wobble", "Wobble", "Body & vehicle", "Playful jitter and wobble.", "playful camera wobble and jitter", { tags: ["comedy", "social"] }),
  cam("set_reveal", "Set reveal", "Body & vehicle", "Pull back to reveal the film set around the shot.", "camera pulls back to reveal the film set, crew, lights and cameras surrounding the scene", { tags: ["reveal", "bts", "social"] }),

  // Lens & optics
  cam("fisheye", "Fisheye", "Lens & optics", "Wide curved lens distortion.", "ultra-wide fisheye lens with curved distortion", { tags: ["lens"] }),
  cam("dutch_angle", "Dutch angle", "Lens & optics", "Tilted horizon for unease.", "dutch angle with a canted horizon, uneasy composition", { tags: ["angle", "tension"] }),
  cam("slow_shutter", "Slow shutter", "Lens & optics", "Slow-shutter streaking and motion blur.", "slow shutter speed, long motion-blur streaks on moving elements", { tags: ["lens", "dreamy"] }),
  cam("anamorphic_flare", "Anamorphic flare", "Lens & optics", "Horizontal lens flares and oval bokeh.", "anamorphic lens, horizontal blue lens flares and oval bokeh", { tags: ["lens", "cinematic"] }),
  cam("macro", "Macro", "Lens & optics", "Extreme close-up with razor-thin focus.", "macro lens extreme close-up with razor-thin depth of field", { tags: ["lens", "product"] }),
  cam("tilt_shift", "Miniature", "Lens & optics", "Tilt-shift look that makes the world feel tiny.", "tilt-shift lens miniature effect, the scene looks like a tiny model", { tags: ["lens", "stylized"] }),

  // Angles & framing
  cam("low_angle", "Low angle", "Angles & framing", "Camera looks up at the subject.", "low-angle shot looking up at the subject, imposing", { tags: ["angle", "hero"] }),
  cam("high_angle", "High angle", "Angles & framing", "Camera looks down on the subject.", "high-angle shot looking down on the subject, vulnerable", { tags: ["angle"] }),
  cam("worms_eye", "Worm's-eye", "Angles & framing", "Ground-level view looking straight up.", "worm's-eye view from ground level looking straight up", { tags: ["angle"] }),
  cam("over_shoulder", "Over-the-shoulder", "Angles & framing", "Framed over one character's shoulder.", "over-the-shoulder shot framed past the foreground character toward the other", { tags: ["dialogue", "framing"] }),
  cam("two_shot", "Two-shot", "Angles & framing", "Two characters share the frame.", "medium two-shot with both characters sharing the frame", { tags: ["dialogue", "framing"] }),
  cam("extreme_wide", "Extreme wide", "Angles & framing", "Tiny subject in a vast environment.", "extreme wide establishing shot, tiny subject in a vast environment", { tags: ["establishing", "framing"] }),
  cam("close_up", "Close-up", "Angles & framing", "Face fills the frame.", "tight close-up, the face fills the frame, shallow depth of field", { tags: ["emotion", "framing"] }),
  cam("extreme_close_up", "Extreme close-up", "Angles & framing", "A single detail fills the frame.", "extreme close-up on a single detail, eyes or hands filling the frame", { tags: ["detail", "framing"] }),
  cam("insert_shot", "Insert", "Angles & framing", "Cutaway detail of an object.", "insert shot of the key object in crisp detail", { tags: ["detail", "product"] }),

  // Time
  cam("timelapse_city", "Time-lapse (city)", "Time", "Fixed camera, people and traffic streak by.", "fixed-camera time-lapse, crowds and traffic streak by, light changes rapidly", { tags: ["time", "city"] }),
  cam("timelapse_landscape", "Time-lapse (landscape)", "Time", "Fixed camera, clouds and light race across.", "landscape time-lapse, clouds race across the sky and shadows sweep over the land", { tags: ["time", "nature"] }),
  cam("slow_motion", "Slow motion", "Time", "High-frame-rate slow motion.", "high-frame-rate slow motion, every detail suspended", { tags: ["time", "action"] }),
  cam("speed_ramp", "Speed ramp", "Time", "Real-time action snaps into slow motion at the peak.", "speed ramp from real-time into dramatic slow motion at the peak of the action", { tags: ["time", "action", "social"] }),
];
