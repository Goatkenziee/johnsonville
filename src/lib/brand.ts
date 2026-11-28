/** Brand constants (isomorphic). NEXT_PUBLIC_APP_NAME renames the product everywhere. */
export const BRAND = {
  name: process.env.NEXT_PUBLIC_APP_NAME || "Cutprint",
  tagline: "The film studio that never wraps",
  description:
    "Give the Director one line. It writes the script, casts the characters, shoots and checks every take, cuts the episode, then keeps the story running on your own channel. Every image and video model in one studio.",
  /** Edge-print code used on raw stock in the UI (film stock flavour text). */
  stockCode: "CP 5219",
} as const;
