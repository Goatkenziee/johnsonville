/**
 * Visual-effect presets (research 01 §5.2, neutral names). Effects are prompt-level: they
 * describe what happens to the subject/scene and stack with camera motions and styles.
 */
import type { Preset } from "./types";

function fx(id: string, name: string, category: string, description: string, promptFragment: string, tags: string[] = []): Preset {
  return { id, kind: "effect", name, category, description, promptFragment, tags };
}

export const EFFECTS: Preset[] = [
  // Transformations
  fx("fx_animal_morph", "Animal morph", "Transformations", "The subject transforms into an animal.", "the subject smoothly transforms into a majestic animal, fur and features morphing seamlessly", ["morph"]),
  fx("fx_werebeast", "Werebeast", "Transformations", "Fur, fangs and a monstrous growl.", "the character transforms into a snarling werewolf, fur erupting, bones shifting, glowing eyes", ["morph", "horror"]),
  fx("fx_cyborg", "Cyborg reveal", "Transformations", "Mechanical parts emerge beneath the skin.", "skin panels slide open to reveal glowing cybernetic mechanics beneath, the subject becomes a cyborg", ["morph", "sci-fi"]),
  fx("fx_liquid_metal", "Liquid metal", "Transformations", "The subject turns to polished chrome.", "the subject's surface turns into flowing liquid chrome metal with mirror reflections", ["morph"]),
  fx("fx_disintegrate", "Disintegrate", "Transformations", "The subject dissolves into drifting particles.", "the subject disintegrates into thousands of glowing particles drifting away on the wind", ["particles"]),
  fx("fx_smoke_form", "Smoke form", "Transformations", "The body turns into swirling smoke.", "the body dissolves into swirling dark smoke that curls and reforms", ["smoke"]),
  fx("fx_clone_burst", "Clone burst", "Transformations", "The subject splits into many copies.", "the subject multiplies into a burst of identical clones fanning out across the frame", ["clones", "social"]),
  fx("fx_xray", "X-ray", "Transformations", "See-through skeleton scan.", "x-ray scan sweeps across the subject revealing the glowing skeleton inside", ["sci-fi"]),
  fx("fx_freeze", "Flash freeze", "Transformations", "Ice spreads across the subject.", "frost and ice crystals rapidly spread over the subject until they are frozen solid", ["ice"]),
  fx("fx_living_tattoo", "Living tattoo", "Transformations", "Ink designs crawl across the skin.", "ink tattoo designs come alive and crawl across the skin", ["ink"]),
  fx("fx_glowing_eyes", "Glowing eyes", "Transformations", "Eyes ignite with an intense inner light.", "the character's eyes ignite with an intense luminous glow", ["glow"]),
  fx("fx_stone_statue", "Stone statue", "Transformations", "The subject petrifies into marble.", "the subject slowly petrifies into a cracked white marble statue", ["morph"]),
  fx("fx_age_morph", "Age morph", "Transformations", "The subject ages decades in seconds.", "the face ages gracefully over decades in a seamless morph", ["morph", "portrait"]),

  // Elements
  fx("fx_fire_bending", "Fire control", "Elements", "The subject conjures and shapes fire.", "the character conjures swirling ribbons of fire from their hands, embers filling the air", ["fire"]),
  fx("fx_water_bending", "Water control", "Elements", "Water lifts and spirals around the subject.", "streams of water rise and spiral around the character under their control", ["water"]),
  fx("fx_air_bending", "Wind control", "Elements", "Visible wind currents swirl around the subject.", "visible swirling wind currents and dust spiral around the character", ["air"]),
  fx("fx_earth_wave", "Earth wave", "Elements", "The ground ripples like a wave.", "the ground ripples outward like a wave, rocks and dust lifting", ["earth"]),
  fx("fx_explosion", "Explosion", "Elements", "A cinematic fireball erupts behind the subject.", "a massive cinematic fireball explosion erupts behind the subject, shockwave and debris", ["fire", "action"]),
  fx("fx_plasma_blast", "Plasma blast", "Elements", "A crackling energy discharge.", "a crackling blue plasma energy blast discharges with arcs of electricity", ["energy", "sci-fi"]),
  fx("fx_lightning", "Lightning strike", "Elements", "Lightning cracks and electrifies the scene.", "bolts of lightning strike around the subject, electric arcs crawling over everything", ["energy"]),
  fx("fx_aurora", "Aurora sky", "Elements", "Northern lights ripple overhead.", "vivid green and violet aurora ripples across the night sky", ["sky", "nature"]),
  fx("fx_bloom", "Nature bloom", "Elements", "Flowers and vines burst into growth.", "flowers and vines burst into bloom and grow rapidly across every surface", ["nature"]),
  fx("fx_flame_on", "Flame on", "Elements", "The subject's body ignites without burning.", "the character's body ignites in roaring flames without being harmed", ["fire", "hero"]),

  // Action
  fx("fx_flight", "Take flight", "Action", "The subject launches into the sky.", "the character launches upward and soars through the sky like a superhero", ["hero"]),
  fx("fx_giant_hand", "Giant hand", "Action", "An enormous hand reaches into frame and grabs.", "a colossal hand reaches down from the sky and grabs the subject", ["surreal", "social"]),
  fx("fx_speed_sprint", "Speed sprint", "Action", "Superhuman sprint with motion streaks.", "the character sprints at superhuman speed leaving motion streaks and a gust of debris", ["speed"]),
  fx("fx_levitate", "Levitate", "Action", "The subject floats off the ground.", "the subject gently levitates off the ground, clothes and hair floating", ["float"]),
  fx("fx_shadow_smoke", "Shadow smoke", "Action", "Dark smoke trails every movement.", "dark shadowy smoke trails behind every movement of the character", ["smoke", "dark"]),
  fx("fx_light_trails", "Light trails", "Action", "Glowing trails trace the motion.", "glowing neon light trails trace the path of every movement", ["glow"]),
  fx("fx_impact_shockwave", "Impact shockwave", "Action", "A punch or landing sends a shockwave.", "a powerful impact sends a visible shockwave rippling outward, dust and debris blasting away", ["action"]),

  // Surreal
  fx("fx_portal", "Portal", "Surreal", "A swirling portal opens into another world.", "a swirling glowing portal tears open revealing another world on the other side", ["portal"]),
  fx("fx_glitch", "Glitch", "Surreal", "Digital corruption and RGB splitting.", "digital glitch corruption, RGB channel splitting and datamosh artifacts", ["digital"]),
  fx("fx_point_cloud", "Point cloud", "Surreal", "The scene resolves into a 3D point cloud.", "the scene breaks into a shimmering 3D point cloud of tiny dots", ["digital"]),
  fx("fx_wireframe", "Wireframe", "Surreal", "Everything becomes a glowing wireframe mesh.", "the world turns into a glowing wireframe mesh render", ["digital"]),
  fx("fx_multiverse", "Multiverse", "Surreal", "Infinite versions of the scene fold out.", "the scene fractures into infinite mirrored versions of itself folding outward", ["surreal"]),
  fx("fx_crystal", "Crystal skin", "Surreal", "Surfaces turn to faceted diamond.", "surfaces crystallize into faceted diamond refracting rainbow light", ["morph"]),
  fx("fx_inner_light", "Inner light", "Surreal", "Light pours out from within the subject.", "warm radiant light pours out from cracks within the subject", ["glow"]),
  fx("fx_low_poly", "Low-poly", "Surreal", "The scene shatters into polygons.", "the scene breaks into faceted low-poly polygons", ["digital"]),

  // Nature
  fx("fx_petals", "Falling petals", "Nature", "Cherry-blossom petals drift through frame.", "soft pink cherry-blossom petals drift gently through the air", ["nature", "romance"]),
  fx("fx_cloud_soft", "Cotton clouds", "Nature", "Soft clouds envelop the scene.", "soft cotton-candy clouds drift in and envelop the scene", ["dreamy"]),
  fx("fx_underwater", "Aquarium", "Nature", "The scene floods into an underwater world.", "the room floods into a serene underwater world with drifting fish and caustic light", ["water"]),
  fx("fx_color_rain", "Color rain", "Nature", "Rain falls in vivid colors.", "rain falls in vivid neon colors splashing paint on every surface", ["rain"]),
  fx("fx_bubbles", "Bubbles", "Nature", "Iridescent bubbles float everywhere.", "iridescent soap bubbles float and pop all around", ["playful"]),
  fx("fx_snowfall", "Snowfall", "Nature", "Gentle snow begins to fall.", "gentle snowflakes begin to fall, frosty breath in the cold air", ["winter"]),

  // Horror
  fx("fx_horror_face", "Horror face", "Horror", "A face distorts into something terrifying.", "the face distorts into a terrifying horror mask, eyes black, skin cracking", ["horror"]),
  fx("fx_storm_creature", "Storm creature", "Horror", "A colossal creature emerges from the storm.", "a colossal creature emerges from the storm clouds above the city", ["horror", "epic"]),
  fx("fx_sand_worm", "Sand titan", "Horror", "A giant worm bursts from the ground.", "a gigantic worm-like creature bursts up from the sand dunes", ["horror", "epic"]),

  // Party
  fx("fx_money_rain", "Money rain", "Party", "Banknotes rain down from above.", "banknotes rain down from above and swirl around the subject", ["party", "social"]),
  fx("fx_fireworks", "Fireworks", "Party", "Fireworks burst in the sky behind.", "colorful fireworks burst in the night sky behind the subject", ["party", "celebration"]),
  fx("fx_balloons", "Balloons", "Party", "A wave of balloons floats up.", "a wave of colorful balloons floats up and fills the frame", ["party"]),
  fx("fx_confetti", "Confetti", "Party", "Confetti cannons fire.", "confetti cannons fire and glittering confetti showers down", ["party", "celebration"]),
  fx("fx_halo", "Halo glow", "Party", "A radiant halo appears above the subject.", "a radiant golden halo glows above the subject's head, divine light rays", ["glow"]),

  // Squish & morph
  fx("fx_cake_reveal", "Cake reveal", "Squish & morph", "Sliced open, the object is actually cake.", "a knife slices through the object revealing it is actually a realistic cake inside", ["morph", "social"]),
  fx("fx_hydraulic_press", "Press crush", "Squish & morph", "A hydraulic press flattens the object.", "a hydraulic press slowly crushes and flattens the object", ["social"]),
  fx("fx_inflate", "Inflate", "Squish & morph", "The subject puffs up like a balloon.", "the subject inflates like a balloon and floats upward", ["social", "comedy"]),
  fx("fx_deflate", "Deflate", "Squish & morph", "The subject sags and deflates.", "the subject deflates and sags like a punctured balloon", ["social", "comedy"]),
  fx("fx_squish", "Squish", "Squish & morph", "Squeezed like soft clay.", "hands squeeze the object and it squishes like soft clay", ["social"]),
  fx("fx_electrify", "Electrify", "Squish & morph", "Electric current surges through the subject.", "electric current surges through the subject, sparks and crackling arcs", ["energy", "comedy"]),

  // Glow-up morphs
  fx("fx_renaissance", "Old-master portrait", "Glow-up morphs", "The scene turns into a classical oil painting.", "the subject transforms into a classical Renaissance oil portrait with gilded frame", ["morph", "art"]),
  fx("fx_red_carpet", "Red carpet", "Glow-up morphs", "Paparazzi flashes on a premiere carpet.", "the subject stands on a premiere red carpet, paparazzi camera flashes popping", ["glam"]),
  fx("fx_astronaut", "Astronaut", "Glow-up morphs", "A spacesuit forms around the subject.", "a sleek spacesuit and helmet form around the subject, stars reflecting on the visor", ["sci-fi"]),
  fx("fx_knight_armor", "Knight armor", "Glow-up morphs", "Plate armor assembles piece by piece.", "polished plate armor assembles piece by piece around the subject", ["fantasy"]),
  fx("fx_cartoon_self", "Cartoon self", "Glow-up morphs", "The subject becomes an animated character.", "the subject morphs into a charming animated 3D cartoon version of themselves", ["morph", "animation"]),
];
