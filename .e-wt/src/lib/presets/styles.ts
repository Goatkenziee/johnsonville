/**
 * Image / look styles (research 01 §3.3, §3.4 grading presets, §5.4 restyle looks — generic,
 * no show- or brand-specific imitations). Applied as prompt fragments to image and video.
 */
import type { Preset } from "./types";

function style(id: string, name: string, category: string, description: string, promptFragment: string, tags: string[] = []): Preset {
  return { id, kind: "style", name, category, description, promptFragment, tags };
}

export const IMAGE_STYLES: Preset[] = [
  // Photographic
  style("style_cinematic", "Cinematic", "Photographic", "Feature-film still with controlled light.", "cinematic film still, anamorphic 2.39 framing, motivated lighting, rich color grade, shallow depth of field", ["film"]),
  style("style_photoreal", "Photoreal", "Photographic", "True-to-life photograph.", "ultra-realistic photograph, natural light, accurate skin texture, 50mm lens, sharp focus", ["photo"]),
  style("style_editorial", "Editorial", "Photographic", "High-fashion magazine spread.", "high-fashion editorial photograph, styled wardrobe, dramatic pose, studio strobe, magazine quality", ["fashion"]),
  style("style_film_16mm", "16mm film", "Photographic", "Grainy vintage 16mm stock.", "shot on 16mm film, heavy organic grain, soft halation, slightly faded colors", ["film", "vintage"]),
  style("style_bw_film", "Black & white film", "Photographic", "Classic monochrome with deep contrast.", "black and white film photograph, deep blacks, silver gelatin tones, fine grain", ["mono"]),
  style("style_noir", "Noir", "Photographic", "Hard shadows and venetian-blind light.", "film noir, hard low-key lighting, venetian blind shadows, smoke, high contrast monochrome", ["mono", "dark"]),
  style("style_golden_hour", "Golden hour", "Photographic", "Warm low sun and long shadows.", "golden hour sunlight, warm backlight, long soft shadows, glowing rim light", ["warm"]),
  style("style_neon_night", "Neon night", "Photographic", "Rain-soaked streets under neon.", "night city street, wet pavement reflections, magenta and cyan neon signage, moody haze", ["city", "night"]),
  style("style_flash_snapshot", "Flash snapshot", "Photographic", "Direct on-camera flash party look.", "direct on-camera flash snapshot, harsh shadows, candid party aesthetic, slight overexposure", ["candid"]),
  style("style_product_studio", "Studio product", "Photographic", "Clean commercial product shot.", "clean commercial studio product photography, seamless backdrop, softbox reflections, crisp detail", ["product"]),
  style("style_documentary", "Documentary", "Photographic", "Natural, observational realism.", "documentary photography, natural available light, candid moment, photojournalistic", ["candid"]),
  style("style_split_tone", "Split tone", "Photographic", "Teal shadows, warm highlights.", "split-toned color grade, teal shadows and warm amber highlights", ["grade"]),
  style("style_soft_dream", "Soft dream", "Photographic", "Hazy pastel bloom.", "soft dreamy haze, pastel palette, gentle bloom and lens diffusion", ["dreamy"]),
  style("style_vhs", "VHS tape", "Photographic", "Low-fi camcorder footage.", "1990s VHS camcorder footage, scan lines, chroma bleed, date stamp aesthetic", ["retro"]),

  // Illustration
  style("style_anime", "Anime", "Illustration", "Cel-shaded Japanese animation look.", "anime style, clean cel shading, expressive eyes, vibrant painted backgrounds", ["animation"]),
  style("style_3d_cartoon", "3D animated", "Illustration", "Feature-animation 3D characters.", "3D animated feature film style, soft subsurface skin, appealing stylized proportions, global illumination", ["animation"]),
  style("style_comic", "Comic book", "Illustration", "Bold inks and halftone dots.", "comic book illustration, bold ink outlines, halftone dots, dynamic panel composition", ["ink"]),
  style("style_watercolor", "Watercolor", "Illustration", "Loose washes on textured paper.", "watercolor painting, loose translucent washes, soft bleeding edges, textured cold-press paper", ["paint"]),
  style("style_oil_painting", "Oil painting", "Illustration", "Classical oil on canvas.", "classical oil painting, visible brushstrokes, chiaroscuro lighting, canvas texture", ["paint", "classic"]),
  style("style_pencil_sketch", "Pencil sketch", "Illustration", "Graphite linework.", "detailed graphite pencil sketch, cross-hatching, paper grain", ["sketch"]),
  style("style_ink_wash", "Ink wash", "Illustration", "East-Asian ink brush painting.", "ink wash painting, expressive brush strokes, rice paper, minimal palette", ["ink"]),
  style("style_storybook", "Storybook", "Illustration", "Warm children's-book illustration.", "whimsical children's storybook illustration, gouache textures, warm palette", ["kids"]),
  style("style_pixel_art", "Pixel art", "Illustration", "Retro 16-bit game sprite look.", "16-bit pixel art, limited palette, crisp pixel edges, retro game aesthetic", ["game", "retro"]),
  style("style_flat_vector", "Flat vector", "Illustration", "Clean geometric vector graphics.", "flat vector illustration, clean geometric shapes, limited color palette, no gradients", ["design"]),
  style("style_mixed_media", "Mixed media collage", "Illustration", "Layered paper, paint and photo cut-outs.", "mixed media collage, layered torn paper, paint strokes and photo cut-outs", ["collage"]),
  style("style_marker", "Marker sketch", "Illustration", "Concept-art marker rendering.", "alcohol marker concept sketch, bold strokes, quick industrial-design rendering", ["sketch", "design"]),

  // 3D & craft
  style("style_clay", "Claymation", "3D & craft", "Hand-sculpted plasticine.", "claymation stop-motion style, hand-sculpted plasticine, visible fingerprints, miniature set", ["stop-motion"]),
  style("style_plush", "Plush toy", "3D & craft", "Soft felt and fabric toys.", "cute plush toy made of soft felt and fabric, stitched seams, studio lighting", ["toy"]),
  style("style_brick_toy", "Brick toy", "3D & craft", "Built from plastic toy bricks.", "built entirely from colorful plastic toy bricks, glossy studs, miniature diorama", ["toy"]),
  style("style_figure_box", "Collectible figure", "3D & craft", "Action figure in blister packaging.", "collectible action figure in retail blister packaging, accessories beside it, product shot", ["toy", "product"]),
  style("style_isometric", "Isometric diorama", "3D & craft", "Tiny isometric 3D world.", "isometric 3D diorama, miniature world on a floating tile, soft studio light", ["3d"]),
  style("style_low_poly", "Low-poly 3D", "3D & craft", "Faceted low-poly render.", "low-poly 3D render, flat-shaded facets, pastel gradient background", ["3d"]),
  style("style_papercraft", "Papercraft", "3D & craft", "Folded and layered paper.", "layered papercraft, folded paper sculpture, soft shadows between layers", ["craft"]),
  style("style_origami", "Origami", "3D & craft", "Crisp folded-paper forms.", "origami folded paper figures, crisp creases, minimal backdrop", ["craft"]),
  style("style_sticker", "Glossy sticker", "3D & craft", "Die-cut vinyl sticker with white border.", "die-cut glossy vinyl sticker, thick white border, subtle shadow, flat background", ["sticker"]),

  // Genre & era
  style("style_cyberpunk", "Cyberpunk", "Genre & era", "High-tech, low-life neon future.", "cyberpunk megacity, holographic billboards, chrome and neon, rain, dense atmosphere", ["sci-fi"]),
  style("style_fantasy_epic", "Epic fantasy", "Genre & era", "Grand painterly fantasy worlds.", "epic high-fantasy concept art, towering castles, volumetric god rays, painterly detail", ["fantasy"]),
  style("style_retro_70s", "1970s", "Genre & era", "Warm faded 70s color.", "1970s photograph, warm faded Kodachrome colors, soft vignette, period wardrobe", ["retro"]),
  style("style_y2k", "Y2K", "Genre & era", "Glossy early-2000s pop.", "Y2K aesthetic, glossy chrome, iridescent pastels, early-2000s pop styling", ["retro", "fashion"]),
  style("style_vaporwave", "Vaporwave", "Genre & era", "Pink-purple retro digital dreamscape.", "vaporwave aesthetic, pink and purple gradients, marble busts, grid horizon, retro digital", ["retro"]),
  style("style_western", "Western", "Genre & era", "Dusty frontier light.", "classic western, dusty frontier town, harsh sun, sepia-warm grade", ["genre"]),
  style("style_horror", "Horror", "Genre & era", "Unsettling, desaturated dread.", "horror film look, desaturated cold palette, deep shadows, unsettling atmosphere", ["genre", "dark"]),
  style("style_gothic", "Gothic", "Genre & era", "Candlelit Victorian darkness.", "gothic Victorian atmosphere, candlelight, ornate architecture, deep crimson and black", ["dark"]),
  style("style_solarpunk", "Solarpunk", "Genre & era", "Bright eco-futurism.", "solarpunk utopia, lush greenery on white architecture, solar panels, bright optimistic light", ["sci-fi"]),
];
