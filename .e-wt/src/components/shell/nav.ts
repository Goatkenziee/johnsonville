import {
  AudioLines,
  Clapperboard,
  Compass,
  House,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  LayoutTemplate,
  Library,
  Maximize2,
  Move3d,
  RadioTower,
  UserRound,
  Video,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** One line for the home tools grid and the command palette. */
  hint?: string;
  /** Extra keywords for the command palette. */
  keywords?: string[];
}

export interface NavGroup {
  label?: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    items: [
      { href: "/app", label: "Home", icon: House },
      { href: "/explore", label: "Showcase", icon: Compass, hint: "Public takes you can recreate", keywords: ["explore", "community"] },
      { href: "/app/library", label: "Library", icon: Library, hint: "Every take, upload and project", keywords: ["assets", "files"] },
    ],
  },
  {
    label: "Director",
    items: [
      { href: "/app/director", label: "Productions", icon: Clapperboard, hint: "One line in, a finished film out", keywords: ["director", "film", "series"] },
      { href: "/app/formats", label: "Formats", icon: Layers, hint: "Make videos like this, episode after episode", keywords: ["format", "reference", "youtube", "tiktok", "clone", "style", "series"] },
      { href: "/app/channels", label: "Channels", icon: RadioTower, hint: "Endless shows that keep airing", keywords: ["live", "stream", "on air"] },
    ],
  },
  {
    label: "Studio",
    items: [
      { href: "/app/image", label: "Image", icon: ImageIcon, hint: "Stills from any image model", keywords: ["picture", "photo", "text to image"] },
      { href: "/app/video", label: "Video", icon: Video, hint: "Shots from text, frames or references", keywords: ["clip", "text to video", "image to video"] },
      { href: "/app/voices", label: "Lip sync and voices", icon: AudioLines, hint: "Speech, lip sync, music and effects", keywords: ["tts", "audio", "music", "sfx", "avatar"] },
      { href: "/app/characters", label: "Characters", icon: UserRound, hint: "Faces that stay the same in every shot", keywords: ["cast", "actor"] },
      { href: "/app/moves", label: "Moves and effects", icon: Move3d, hint: "Camera moves and visual effects", keywords: ["camera", "motion", "vfx"] },
      { href: "/app/enhance", label: "Upscale and edit", icon: Maximize2, hint: "Upscale, relight, remove backgrounds", keywords: ["upscale", "edit", "background", "relight", "face swap"] },
      { href: "/app/storyboards", label: "Storyboards", icon: LayoutGrid, hint: "A full board from one prompt", keywords: ["board", "frames"] },
      { href: "/app/templates", label: "Templates", icon: LayoutTemplate, hint: "Ready-made apps for common shots", keywords: ["apps", "presets"] },
    ],
  },
];

export const STUDIO_ITEMS = NAV_GROUPS[2].items;
export const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

/** Account and other routes (palette + avatar menu). */
export const ACCOUNT_ITEMS: Array<{ href: string; label: string; keywords?: string[] }> = [
  { href: "/app/integrations", label: "Integrations", keywords: ["connect", "higgsfield", "mcp", "api keys", "providers", "byok", "claude"] },
  { href: "/app/settings?tab=profile", label: "Settings: profile", keywords: ["account", "name"] },
  { href: "/app/settings?tab=providers", label: "Settings: providers", keywords: ["keys", "byok", "api keys"] },
  { href: "/app/settings?tab=connections", label: "Settings: connections", keywords: ["mcp", "higgsfield", "oauth"] },
  { href: "/app/settings?tab=developers", label: "Settings: developers", keywords: ["api", "mcp"] },
  { href: "/app/billing", label: "Billing and credits", keywords: ["top up", "plan", "credits", "invoice"] },
  { href: "/app/developers", label: "Developers", keywords: ["api keys", "mcp", "sdk"] },
  { href: "/app/notifications", label: "Notifications", keywords: ["inbox", "alerts"] },
  { href: "/docs", label: "Docs", keywords: ["help", "guide", "api reference"] },
  { href: "/pricing", label: "Pricing", keywords: ["plans"] },
];

/** Is `href` the active route for `pathname`? Home only matches exactly. */
export function isActive(pathname: string, href: string): boolean {
  const path = href.split("?")[0];
  if (path === "/app") return pathname === "/app";
  return pathname === path || pathname.startsWith(`${path}/`);
}

/** Running production statuses ("shooting"). */
export const RUNNING_PRODUCTION = new Set(["planning", "casting", "producing", "editing", "publishing"]);
