import { recordBrowserVisits } from "./db.ts";

export const FAVICON_HTML_FETCH_KEY = "faviconHtmlFetchEnabled";

const HISTORY_CURSOR_KEY = "browserHistoryCursor";
const MAX_RESULTS = 100_000;
const FAVICON_FETCH_LIMIT = 20;
const FAVICON_FETCH_CONCURRENCY = 4;
const FAVICON_TIMEOUT_MS = 4_000;
const MAX_FAVICON_LENGTH = 65_536;
const IS_FIREFOX = import.meta.env.IS_FIREFOX;

export async function getFaviconHtmlFetchEnabled(): Promise<boolean> {
  const data = (await browser.storage.local.get(FAVICON_HTML_FETCH_KEY)) as Record<
    string,
    unknown
  >;
  return data[FAVICON_HTML_FETCH_KEY] === true;
}

type BrowserHistoryEntry = {
  url: string;
  title: string;
  favicon: string;
  visitedAt: number;
};

function toTimestamp(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value instanceof Date && Number.isFinite(value.getTime())) return value.getTime();
  return undefined;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname.length > 0;
  } catch {
    return false;
  }
}

function decodeAttribute(value: string): string {
  return value
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

function getAttribute(tag: string, name: string): string {
  const match = new RegExp(
    `\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`,
    "i",
  ).exec(tag);
  return match ? decodeAttribute(match[1] ?? match[2] ?? match[3] ?? "") : "";
}

function findFaviconHref(html: string, pageUrl: string): string | undefined {
  let fallback: string | undefined;
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rels = getAttribute(tag, "rel").toLowerCase().split(/\s+/).filter(Boolean);
    if (!rels.includes("icon") && !rels.includes("apple-touch-icon")) continue;
    const href = getAttribute(tag, "href");
    if (!href) continue;
    try {
      const resolved = new URL(href, pageUrl);
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
      if (rels.includes("icon")) return resolved.toString();
      fallback ??= resolved.toString();
    } catch {
      // Ignore malformed favicon links.
    }
  }
  return fallback;
}

function fetchWithTimeout(url: string): Promise<Response> {
  return fetch(url, {
    credentials: "omit",
    redirect: "follow",
    signal: AbortSignal.timeout(FAVICON_TIMEOUT_MS),
  });
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

function normalizeSavedFavicon(value: string): string {
  if (!value || value.length > MAX_FAVICON_LENGTH) return "";
  return /^(https?:|data:image\/)/i.test(value) ? value : "";
}

async function fetchChromeFavicon(pageUrl: string): Promise<string> {
  try {
    const url = new URL(browser.runtime.getURL("/_favicon/"));
    url.searchParams.set("pageUrl", pageUrl);
    url.searchParams.set("size", "32");
    const response = await fetchWithTimeout(url.toString());
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return "";
    }
    const contentType =
      response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() ?? "";
    if (!contentType.startsWith("image/")) {
      await response.body?.cancel().catch(() => undefined);
      return "";
    }
    const dataUrl = `data:${contentType};base64,${bytesToBase64(
      new Uint8Array(await response.arrayBuffer()),
    )}`;
    return dataUrl.length <= MAX_FAVICON_LENGTH ? dataUrl : "";
  } catch {
    return "";
  }
}

async function fetchHtmlFaviconUrl(pageUrl: string): Promise<string> {
  try {
    const response = await fetchWithTimeout(pageUrl);
    if (response.ok) {
      const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
      if (contentType.includes("text/html") || contentType.includes("xhtml")) {
        const href = findFaviconHref(await response.text(), response.url || pageUrl);
        if (href) return normalizeSavedFavicon(href);
      } else {
        await response.body?.cancel().catch(() => undefined);
      }
    } else {
      await response.body?.cancel().catch(() => undefined);
    }

    const fallback = new URL("/favicon.ico", pageUrl).toString();
    const iconResponse = await fetchWithTimeout(fallback);
    await iconResponse.body?.cancel().catch(() => undefined);
    return iconResponse.ok
      ? normalizeSavedFavicon(iconResponse.url || fallback)
      : "";
  } catch {
    return "";
  }
}

async function getOpenTabFavicons(): Promise<Map<string, string>> {
  const favicons = new Map<string, string>();
  try {
    const tabs = await browser.tabs.query({});
    for (const tab of tabs) {
      if (!tab.url || typeof tab.favIconUrl !== "string") continue;
      const favicon = normalizeSavedFavicon(tab.favIconUrl);
      if (favicon) favicons.set(tab.url, favicon);
    }
  } catch {
    // Ignore tabs we cannot inspect.
  }
  return favicons;
}

async function fetchFavicons(entries: BrowserHistoryEntry[]): Promise<BrowserHistoryEntry[]> {
  const targets = [...entries]
    .sort((a, b) => b.visitedAt - a.visitedAt)
    .slice(0, FAVICON_FETCH_LIMIT);
  if (targets.length === 0) return entries;

  const htmlFetchEnabled = await getFaviconHtmlFetchEnabled();
  const openTabFavicons = await getOpenTabFavicons();
  const favicons = new Map<string, string>();
  let next = 0;

  const worker = async () => {
    while (next < targets.length) {
      const entry = targets[next++];
      let favicon = IS_FIREFOX ? "" : await fetchChromeFavicon(entry.url);
      if (!favicon) favicon = openTabFavicons.get(entry.url) ?? "";
      if (!favicon && htmlFetchEnabled) favicon = await fetchHtmlFaviconUrl(entry.url);
      if (favicon) favicons.set(entry.url, favicon);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(FAVICON_FETCH_CONCURRENCY, targets.length) }, worker),
  );
  return entries.map((entry) => ({ ...entry, favicon: favicons.get(entry.url) ?? "" }));
}

/** Pull the latest HTTP(S) URL visits recorded by the browser since the last run. */
export async function collectBrowserHistory(): Promise<number> {
  const data = (await browser.storage.local.get(HISTORY_CURSOR_KEY)) as Record<string, unknown>;
  const stored = data[HISTORY_CURSOR_KEY];
  const cursor =
    typeof stored === "number" && Number.isFinite(stored) && stored > 0 ? stored : 0;

  const items = await browser.history.search({
    text: "",
    startTime: cursor,
    maxResults: MAX_RESULTS,
  });

  const entries: BrowserHistoryEntry[] = [];
  let nextCursor = cursor;
  for (const item of items) {
    const visitedAt = toTimestamp(item.lastVisitTime);
    if (visitedAt === undefined || visitedAt <= cursor) continue;
    if (visitedAt > nextCursor) nextCursor = visitedAt;
    if (!item.url || !isHttpUrl(item.url)) continue;
    entries.push({
      url: item.url,
      title: (item.title ?? "").trim(),
      favicon: "",
      visitedAt,
    });
  }

  const withFavicons = await fetchFavicons(entries);
  const collected = await recordBrowserVisits(withFavicons);
  if (nextCursor > cursor) {
    await browser.storage.local.set({ [HISTORY_CURSOR_KEY]: nextCursor });
  }
  return collected;
}
