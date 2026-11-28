// A post's stable identity, and the cheap text likeness used to find related ideas and duplicates.
import { normalizeUrl } from "@aihot/backend/lib/url";

const X_HOSTS = new Set(["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com", "mobile.x.com"]);

/**
 * One identity per post: an X post is its status id whatever host or handle the link uses; anything
 * else is its normalized address. Null for what is not an http(s) address.
 */
export function postKey(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (X_HOSTS.has(url.hostname.toLowerCase())) {
    const status = /^\/(?:[^/]+|i(?:\/web)?)\/status(?:es)?\/(\d{5,25})(?:\/|$)/.exec(url.pathname);
    if (status) return `x:${status[1]}`;
  }
  const normalized = normalizeUrl(url.toString());
  return normalized ? `url:${normalized}` : null;
}

/** Character pairs for Chinese text, lowercase words for the rest. */
function grams(text: string): Set<string> {
  const out = new Set<string>();
  const lower = text.toLowerCase();
  for (const run of lower.match(/[㐀-鿿]+/g) ?? []) {
    if (run.length === 1) out.add(run);
    for (let i = 0; i + 1 < run.length; i++) out.add(run.slice(i, i + 2));
  }
  for (const word of lower.match(/[a-z0-9][a-z0-9.+#-]*/g) ?? []) if (word.length > 1) out.add(word);
  return out;
}

/** Dice coefficient of the two texts' grams, 0–1. */
export function likeness(a: string, b: string): number {
  const ga = grams(a);
  const gb = grams(b);
  if (!ga.size || !gb.size) return 0;
  let shared = 0;
  for (const g of ga) if (gb.has(g)) shared++;
  return (2 * shared) / (ga.size + gb.size);
}

/** At least this alike counts as related (cards ↔ ideas) or as a possible duplicate (new idea). */
export const RELATED_AT = 0.22;
export const DUPLICATE_AT = 0.18;
