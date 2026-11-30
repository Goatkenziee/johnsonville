import "server-only";
/**
 * Reference-URL metadata for format analysis. YouTube: Data API v3 when YOUTUBE_API_KEY is
 * set (title, description, tags, duration), keyless oEmbed otherwise. TikTok: its oEmbed
 * endpoint. Any other http(s) URL: oEmbed discovery from the page's
 * `<link type="application/json+oembed">`, fetched through an SSRF guard (public hosts only).
 * We never download the video itself from a platform: metadata + thumbnail only.
 */
import dns from "node:dns/promises";
import net from "node:net";
import { env } from "@/server/env";
import type { FormatPlatform, FormatSourceMeta } from "@/lib/director/format";

const FETCH_TIMEOUT_MS = 8_000;
const MAX_HTML_BYTES = 512 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

export function detectPlatform(rawUrl: string): FormatPlatform {
  let host = "";
  try {
    host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "other";
  }
  if (host === "youtu.be" || host === "youtube.com" || host.endsWith(".youtube.com") || host === "youtube-nocookie.com") return "youtube";
  if (host === "tiktok.com" || host.endsWith(".tiktok.com")) return "tiktok";
  return "other";
}

/** YouTube video id from watch / shorts / embed / live / youtu.be URLs. */
export function youtubeId(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    if (host === "youtu.be") return u.pathname.split("/")[1] || null;
    const v = u.searchParams.get("v");
    if (v) return v;
    const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{6,})/);
    return m?.[1] ?? null;
  } catch {
    return null;
  }
}

/** ISO-8601 duration (PT1H2M3S) to seconds. */
export function parseIsoDuration(iso: string | undefined): number | undefined {
  const m = iso?.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/);
  if (!m) return undefined;
  return Number(m[1] ?? 0) * 86400 + Number(m[2] ?? 0) * 3600 + Number(m[3] ?? 0) * 60 + Math.round(Number(m[4] ?? 0));
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith("::ffff:")) return isPrivateIp(v.slice(7));
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80");
}

/** Throws unless `url` is http(s) and every address its host resolves to is public. */
export async function assertPublicUrl(url: URL): Promise<void> {
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Only http(s) URLs are supported");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) {
    if (isPrivateIp(host)) throw new Error("URL points to a private address");
    return;
  }
  const addrs = await dns.lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateIp(a.address))) throw new Error("URL points to a private address");
}

async function guardedFetch(rawUrl: string, init: RequestInit = {}, maxBytes = MAX_HTML_BYTES): Promise<{ res: Response; body: Buffer }> {
  let url = new URL(rawUrl);
  for (let hop = 0; hop < 4; hop++) {
    await assertPublicUrl(url);
    const res = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), headers: { "user-agent": "Mozilla/5.0 (compatible; FormatAnalyzer/1.0)", ...(init.headers ?? {}) } });
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      url = new URL(res.headers.get("location")!, url);
      continue;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const reader = res.body?.getReader();
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          break;
        }
        chunks.push(Buffer.from(value));
      }
    }
    return { res, body: Buffer.concat(chunks) };
  }
  throw new Error("Too many redirects");
}

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const { res, body } = await guardedFetch(url, { headers: { accept: "application/json" } });
    if (!res.ok) return null;
    return JSON.parse(body.toString("utf8")) as T;
  } catch {
    return null;
  }
}

interface OEmbed {
  title?: string;
  author_name?: string;
  thumbnail_url?: string;
  html?: string;
}

function fromOEmbed(o: OEmbed): FormatSourceMeta {
  return { title: o.title?.trim() || undefined, channel: o.author_name?.trim() || undefined, thumbnailUrl: o.thumbnail_url || undefined };
}

interface YtVideosResponse {
  items?: Array<{
    snippet?: { title?: string; description?: string; channelTitle?: string; tags?: string[]; thumbnails?: Record<string, { url: string }> };
    contentDetails?: { duration?: string };
  }>;
}

async function youtubeMeta(rawUrl: string): Promise<FormatSourceMeta> {
  const id = youtubeId(rawUrl);
  const warnings: string[] = [];
  const key = env.YOUTUBE_API_KEY?.trim();
  if (key && id) {
    const api = new URL("https://www.googleapis.com/youtube/v3/videos");
    api.searchParams.set("part", "snippet,contentDetails");
    api.searchParams.set("id", id);
    api.searchParams.set("key", key);
    const data = await getJson<YtVideosResponse>(api.toString());
    const item = data?.items?.[0];
    if (item?.snippet) {
      const t = item.snippet.thumbnails ?? {};
      return {
        title: item.snippet.title,
        channel: item.snippet.channelTitle,
        description: item.snippet.description?.slice(0, 4000),
        tags: item.snippet.tags?.slice(0, 40),
        thumbnailUrl: (t.maxres ?? t.high ?? t.medium ?? t.default)?.url,
        durationSec: parseIsoDuration(item.contentDetails?.duration),
      };
    }
    warnings.push("YouTube Data API returned nothing for this video (private, removed or bad key); fell back to oEmbed");
  }
  const o = await getJson<OEmbed>(`https://www.youtube.com/oembed?url=${encodeURIComponent(rawUrl)}&format=json`);
  if (o) {
    const meta = fromOEmbed(o);
    if (!meta.thumbnailUrl && id) meta.thumbnailUrl = `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
    if (!key) warnings.push("Set YOUTUBE_API_KEY for the full description, tags and duration");
    return { ...meta, warnings };
  }
  warnings.push("Could not read the YouTube video's metadata (is it public?)");
  return { thumbnailUrl: id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : undefined, warnings };
}

async function discoverOEmbed(rawUrl: string): Promise<FormatSourceMeta> {
  try {
    const { res, body } = await guardedFetch(rawUrl, { headers: { accept: "text/html" } });
    if (!res.ok) return { warnings: [`The page answered HTTP ${res.status}`] };
    const html = body.toString("utf8");
    const meta: FormatSourceMeta = {};
    const link = html.match(/<link[^>]+type=["']application\/json\+oembed["'][^>]*>/i)?.[0];
    const href = link?.match(/href=["']([^"']+)["']/i)?.[1]?.replace(/&amp;/g, "&");
    if (href) {
      const o = await getJson<OEmbed>(new URL(href, rawUrl).toString());
      if (o) Object.assign(meta, fromOEmbed(o));
    }
    const og = (prop: string) => html.match(new RegExp(`<meta[^>]+property=["']og:${prop}["'][^>]+content=["']([^"']*)["']`, "i"))?.[1];
    meta.title ??= og("title") ?? html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim();
    meta.description ??= og("description");
    meta.thumbnailUrl ??= og("image");
    return meta;
  } catch (err) {
    return { warnings: [`Could not read the page: ${err instanceof Error ? err.message : String(err)}`] };
  }
}

export async function fetchUrlMetadata(rawUrl: string): Promise<{ platform: FormatPlatform; meta: FormatSourceMeta }> {
  const platform = detectPlatform(rawUrl);
  if (platform === "youtube") return { platform, meta: await youtubeMeta(rawUrl) };
  if (platform === "tiktok") {
    const o = await getJson<OEmbed>(`https://www.tiktok.com/oembed?url=${encodeURIComponent(rawUrl)}`);
    return { platform, meta: o ? fromOEmbed(o) : { warnings: ["Could not read the TikTok metadata (is it public?)"] } };
  }
  return { platform, meta: await discoverOEmbed(rawUrl) };
}

/** Download a thumbnail for Claude's vision input (null on any failure). */
export async function fetchThumbnail(url: string): Promise<{ data: Buffer; mediaType: "image/jpeg" | "image/png" | "image/webp" } | null> {
  try {
    const { res, body } = await guardedFetch(url, { headers: { accept: "image/*" } }, MAX_IMAGE_BYTES);
    if (!res.ok || !body.length) return null;
    const type = res.headers.get("content-type")?.split(";")[0]?.trim();
    const mediaType = type === "image/png" || type === "image/webp" ? type : "image/jpeg";
    return { data: body, mediaType };
  } catch {
    return null;
  }
}
