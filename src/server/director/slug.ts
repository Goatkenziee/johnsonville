import "server-only";
import crypto from "node:crypto";

/** URL slug for a public production: readable title words plus a short random suffix. */
export function makeSlug(title: string): string {
  const base = title
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${base || "production"}-${crypto.randomBytes(4).toString("hex")}`;
}

const PLACEHOLDER_SLUG = "untitled-production-";

/**
 * A public production created without a title gets the slug "untitled-production-…". When the
 * story bible names it (or the user edits the title at bible approval), both before any episode
 * exists, its share link should carry that name. Returns the new slug, or null to keep the
 * current one. Slugs made from a real title are never changed, and later renames keep the slug,
 * so links people already shared keep working.
 */
export function slugForRename(currentSlug: string | null | undefined, newTitle: string): string | null {
  if (!currentSlug?.startsWith(PLACEHOLDER_SLUG)) return null;
  if (!newTitle.trim() || newTitle.trim() === "Untitled production") return null;
  return makeSlug(newTitle);
}
