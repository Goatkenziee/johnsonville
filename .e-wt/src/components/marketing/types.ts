/** Serializable shapes the marketing server components hand to client sections. */

export interface MediaRef {
  kind: "video" | "image";
  url: string;
  poster: string | null;
}

/** A public showcase item reduced to what the marketing pages draw. */
export interface ShowcaseMedia extends MediaRef {
  id: string;
  /** width / height */
  ratio: number;
  prompt: string;
  modelName: string;
}

export interface LineupModel {
  id: string;
  name: string;
  vendor: string;
  modality: string;
  bestAt: string;
  maxLength: string | null;
  nativeAudio: boolean;
  badge: string | null;
  price: string;
  media: MediaRef | null;
}

export interface StyleCard {
  id: string;
  name: string;
  description: string;
  vertical: boolean;
  mode: "video" | "stills";
  captions: boolean;
  narration: boolean;
  previewUrl: string | null;
  previewKind: "video" | "image" | null;
}

export interface LandingStats {
  models: number;
  cameraMoves: number;
  effects: number;
  templates: number;
  styles: number;
}
