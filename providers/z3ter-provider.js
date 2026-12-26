
"use strict";

/**
 * ©© This project is just a test made by AI
 */

const PROVIDER_NAME = "Z3ter Provider";
const ALOOY_OFFICIAL = "https://ilooytv.ink";
const ALOOY_LINKS = "https://fitnur.com/alooytv";
const ELCINEMA_SEARCH = "https://elcinema.com/search/work/";

const TMDB_API_KEY = "09c002491851747716f94bd211a6681b";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
  "AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/131.0.0.0 Safari/537.36";

let cachedDomain = null;
let cachedDomainAt = 0;
const DOMAIN_CACHE_TTL_MS = 5 * 60 * 1000;

const requestCache = new Map();
const CACHE_TTL_MS = 10 * 60 * 1000;

async function withCache(key, ttlMs, loader) {
  const now = Date.now();
  const cached = requestCache.get(key);

  if (cached && cached.expiresAt > now) return cached.promise;

  const promise = Promise.resolve().then(loader);
  requestCache.set(key, { expiresAt: now + ttlMs, promise });

  try {
    return await promise;
  } catch (error) {
    if (requestCache.get(key)?.promise === promise) requestCache.delete(key);
    throw error;
  }
}

async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;

  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (true) {
        const index = nextIndex++;
        if (index >= items.length) return;
        results[index] = await mapper(items[index], index);
      }
    }
  );

  await Promise.all(workers);
  return results;
}

/* -------------------- Text utilities -------------------- */

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
}

function stripTags(value) {
  return decodeHtml(
    String(value || "")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]*>/g, " ")
  ).replace(/\s+/g, " ").trim();
}

function getAttribute(tag, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = String(tag || "").match(
    new RegExp(
      "\\b" + escaped +
      "\\s*=\\s*(?:" +
      '"([^"]*)"' +
      "|'([^']*)'" +
      "|([^\\s>]+))",
      "i"
    )
  );

  return match
    ? decodeHtml(match[1] || match[2] || match[3] || "")
    : "";
}

function absoluteUrl(url, base) {
  const value = decodeHtml(String(url || "").trim());
  if (!value || /^(data:|blob:|javascript:)/i.test(value)) return "";

  try {
    return new URL(value, base).href;
  } catch (_) {
    return "";
  }
}

function normalizeTitle(value) {
  return stripTags(value)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670ـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/\b(?:مدبلج|مترجم|كامل|حصريا|الحلقه|الحلقة)\b/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

/* -------------------- HTTP -------------------- */

async function fetchText(url) {
  const response = await fetch(url, {
    headers: {
      "User-Agent": USER_AGENT,
      "Accept": "text/html,application/xhtml+xml,application/json,*/*",
      "Accept-Language": "ar,en;q=0.9"
    },
    redirect: "follow"
  });

  if (!response.ok) throw new Error("HTTP " + response.status + " for " + url);

  return {
    text: await response.text(),
    url: response.url || url,
    contentType: response.headers.get("content-type") || ""
  };
}

/* -------------------- Simple HTML parser -------------------- */

function parseHtml(html) {
  const source = String(html || "");
  const nodes = [];
  const stack = [];
  const tokenPattern = /<!--[\s\S]*?-->|<![^>]*>|<\/?[a-zA-Z][^>]*>/g;

  const voidTags = new Set([
    "area", "base", "br", "col", "embed", "hr",
    "img", "input", "link", "meta", "param",
    "source", "track", "wbr"
  ]);

  let match;

  while ((match = tokenPattern.exec(source)) !== null) {
    const token = match[0];
    if (token.startsWith("<!--") || token.startsWith("<!")) continue;

    const closing = /^<\//.test(token);
    const tagMatch = token.match(/^<\/?([a-zA-Z][\w:-]*)/);
    if (!tagMatch) continue;

    const tag = tagMatch[1].toLowerCase();

    if (closing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if (stack[i].tag === tag) {
          stack[i].end = tokenPattern.lastIndex;
          stack[i].inner = source.slice(stack[i].openEnd, match.index);
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const node = {
      tag,
      attrs: token,
      start: match.index,
      openEnd: tokenPattern.lastIndex,
      end: null,
      inner: "",
      parent: stack.length ? stack[stack.length - 1] : null,
      children: []
    };

    if (node.parent) node.parent.children.push(node);
    nodes.push(node);

    if (!voidTags.has(tag) && !/\/\s*>$/.test(token)) {
      stack.push(node);
    } else {
      node.end = tokenPattern.lastIndex;
    }
  }

  for (const node of stack) {
    node.end = source.length;
    node.inner = source.slice(node.openEnd);
  }

  return nodes;
}

function hasClass(node, className) {
  return getAttribute(node.attrs, "class").split(/\s+/).includes(className);
}

function descendants(node, predicate) {
  const found = [];

  function visit(current) {
    for (const child of current.children || []) {
      if (predicate(child)) found.push(child);
      visit(child);
    }
  }

  visit(node);
  return found;
}

function nodeText(node) {
  return stripTags(node && node.inner || "");
}

function getNodeUrl(node, attribute, base) {
  return absoluteUrl(getAttribute(node.attrs, attribute), base);
}

/* -------------------- AlooyTV domain discovery -------------------- */

function getUrlOrigin(value, base) {
  try {
    const parsed = new URL(value, base);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.origin;
  } catch (_) {
    return "";
  }
}

function isOfficialAlooyHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  return host === "ilooytv.ink" ||
    host.endsWith(".ilooytv.ink") ||
    host === "aloooytv.com" ||
    host.endsWith(".aloooytv.com") ||
    host === "fitnur.com" ||
    host.endsWith(".fitnur.com");
}

function extractExternalRedirect(html, baseUrl) {
  const source = String(html || "");
  const candidates = [];

  const patterns = [
    /<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["'][^"']*url\s*=\s*([^"';]+)[^"']*["']/ig,
    /(?:window\s*\.\s*)?location(?:\s*\.\s*href)?\s*=\s*["']([^"']+)["']/ig,
    /location\s*\.\s*replace\s*\(\s*["']([^"']+)["']\s*\)/ig,
    /(?:window\s*\.\s*)?location\s*\.\s*assign\s*\(\s*["']([^"']+)["']\s*\)/ig
  ];

  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(source)) !== null) {
      candidates.push(decodeHtml(match[1].trim()));
    }
  }

  const anchors = source.match(/<a\b[^>]*>[\s\S]*?<\/a>/gi) || [];
  for (const anchor of anchors) {
    const href = getAttribute(anchor, "href");
    const label = stripTags(anchor);
    if (href && /(شاهد|مشاهدة|ابدأ|watch|stream|enter)/i.test(label)) candidates.push(href);
  }

  const frames = source.match(/<iframe\b[^>]*>/gi) || [];
  for (const frame of frames) {
    const src = getAttribute(frame, "src");
    if (src) candidates.push(src);
  }

  for (const candidate of candidates) {
    const origin = getUrlOrigin(candidate, baseUrl);
    if (!origin) continue;

    try {
      const host = new URL(origin).hostname;
      if (!isOfficialAlooyHost(host)) return origin;
    } catch (_) {}
  }

  return "";
}

async function getAlooyDomain(mediaType, forceRefresh) {
  const now = Date.now();

  if (!forceRefresh && cachedDomain && now - cachedDomainAt < DOMAIN_CACHE_TTL_MS) {
    return cachedDomain;
  }

  const tried = [];

  // The official landing page publishes the current external viewing host.
  try {
    const page = await fetchText(ALOOY_OFFICIAL + "/");
    const finalOrigin = getUrlOrigin(page.url || ALOOY_OFFICIAL, ALOOY_OFFICIAL);

    if (finalOrigin && !isOfficialAlooyHost(new URL(finalOrigin).hostname)) {
      cachedDomain = finalOrigin;
      cachedDomainAt = Date.now();
      console.log("[Z3ter] Viewing domain discovered from official homepage:", cachedDomain);
      return cachedDomain;
    }

    const external = extractExternalRedirect(page.text, page.url || ALOOY_OFFICIAL);
    if (external) {
      cachedDomain = external;
      cachedDomainAt = Date.now();
      console.log("[Z3ter] Viewing domain discovered from official homepage link:", cachedDomain);
      return cachedDomain;
    }
  } catch (error) {
    tried.push("official homepage: " + (error.message || String(error)));
    console.log("[Z3ter] Official homepage probe failed:", error.message || String(error));
  }

  const routes = mediaType === "movie"
    ? ["/go/movies", "/go/watch", "/go/series"]
    : ["/go/series", "/go/watch", "/go/movies"];

  for (const route of routes) {
    const url = ALOOY_OFFICIAL + route;

    try {
      const page = await fetchText(url);
      const finalOrigin = getUrlOrigin(page.url || url, ALOOY_OFFICIAL);

      if (finalOrigin && !isOfficialAlooyHost(new URL(finalOrigin).hostname)) {
        cachedDomain = finalOrigin;
        cachedDomainAt = Date.now();
        console.log("[Z3ter] AlooyTV viewing domain discovered:", cachedDomain, "via", route);
        return cachedDomain;
      }

      const external = extractExternalRedirect(page.text, page.url || url);
      if (external) {
        cachedDomain = external;
        cachedDomainAt = Date.now();
        console.log("[Z3ter] AlooyTV viewing domain found in redirect page:", cachedDomain);
        return cachedDomain;
      }

      tried.push(route + " remained on official host");
    } catch (error) {
      tried.push(route + ": " + (error.message || String(error)));
      console.log("[Z3ter] Route probe failed:", route, error.message || String(error));
    }
  }

  try {
    const page = await fetchText(ALOOY_LINKS);
    const external = extractExternalRedirect(page.text, page.url || ALOOY_LINKS);

    if (external) {
      cachedDomain = external;
      cachedDomainAt = Date.now();
      console.log("[Z3ter] Viewing domain discovered from official links page:", cachedDomain);
      return cachedDomain;
    }
  } catch (error) {
    console.log("[Z3ter] Official links page unavailable:", error.message || String(error));
  }

  cachedDomain = null;
  cachedDomainAt = 0;

  throw new Error(
    "Could not resolve the current AlooyTV viewing host from its official redirect routes. " +
    tried.join(" | ")
  );
}

/* -------------------- TMDB official API -------------------- */

async function tmdbJson(path, language) {
  const url =
    "https://api.themoviedb.org/3/" + path +
    "?api_key=" + encodeURIComponent(TMDB_API_KEY) +
    "&language=" + encodeURIComponent(language);

  return withCache("tmdb:" + url, 30 * 60 * 1000, async () => {
    const response = await fetch(url, {
      headers: {
        "Accept": "application/json",
        "User-Agent": USER_AGENT
      },
      redirect: "follow"
    });

    if (!response.ok) throw new Error("TMDB API HTTP " + response.status + " for " + path);
    return response.json();
  });
}

async function getTmdbTitles(tmdbId, mediaType) {
  const type = mediaType === "tv" ? "tv" : "movie";
  const id = encodeURIComponent(String(tmdbId));
  const titles = [];

  function addTitle(value) {
    const title = stripTags(value || "").trim();
    if (
      title &&
      !titles.some(existing => normalizeTitle(existing) === normalizeTitle(title))
    ) titles.push(title);
  }

  for (const language of ["ar-SA", "en-US"]) {
    try {
      const data = await tmdbJson(type + "/" + id, language);
      addTitle(type === "tv" ? data.name : data.title);
      addTitle(type === "tv" ? data.original_name : data.original_title);
      console.log("[Z3ter] TMDB " + language + ":", type === "tv" ? data.name : data.title);
    } catch (error) {
      console.error("[Z3ter] TMDB lookup " + language + ":", error.message || String(error));
    }
  }

  try {
    const data = await tmdbJson(type + "/" + id + "/alternative_titles", "en-US");
    const alternatives = type === "tv" ? (data.results || []) : (data.titles || []);
    for (const item of alternatives) addTitle(item.title || item.name);
  } catch (error) {
    console.log("[Z3ter] TMDB alternative titles unavailable:", error.message || String(error));
  }

  if (!titles.length) {
    throw new Error("TMDB returned no titles. Check the API key and TMDB ID.");
  }

  return titles;
}

/* -------------------- AlooyTV search -------------------- */

function isLikelyAlooyWorkUrl(url, baseUrl) {
  try {
    const parsed = new URL(url, baseUrl);
    const base = new URL(baseUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (parsed.hostname !== base.hostname) return false;

    const path = parsed.pathname.toLowerCase();

    if (
      path === "/" ||
      /\.(?:css|js|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|map|xml|json)$/i.test(path) ||
      /\/(?:search|category|categories|genre|genres|tag|page|login|register|contact|about|privacy|go|assets|static|wp-content|wp-admin)(?:\/|$)/i.test(path) ||
      /\/page\/\d+\/?$/i.test(path)
    ) return false;

    return true;
  } catch (_) {
    return false;
  }
}

function parseAlooyResults(html, baseUrl) {
  const source = String(html || "");
  const nodes = parseHtml(source);
  const results = [];
  const seen = new Set();

  function add(anchor, titleOverride, urlOverride) {
    const title = stripTags(
      titleOverride ||
      nodeText(anchor) ||
      getAttribute(anchor.attrs, "title") ||
      getAttribute(anchor.attrs, "aria-label") ||
      getAttribute(anchor.attrs, "data-title")
    );

    const rawUrl = urlOverride ||
      getAttribute(anchor.attrs, "href") ||
      getAttribute(anchor.attrs, "data-href") ||
      getAttribute(anchor.attrs, "data-url");

    const url = absoluteUrl(rawUrl, baseUrl);
    if (!title || !url || !isLikelyAlooyWorkUrl(url, baseUrl)) return;

    const key = url.split("#")[0];
    if (seen.has(key)) return;
    seen.add(key);

    results.push({ title, url, poster: "" });
  }

  const containers = nodes.filter(
    node =>
      node.tag === "div" &&
      (hasClass(node, "movie-container") ||
       hasClass(node, "movie-card") ||
       hasClass(node, "item") ||
       hasClass(node, "film-card"))
  );

  for (const container of containers) {
    const anchors = [
      ...(container.tag === "a" ? [container] : []),
      ...descendants(container, node => node.tag === "a")
    ];

    for (const anchor of anchors) {
      add(
        anchor,
        getAttribute(anchor.attrs, "title") ||
        getAttribute(anchor.attrs, "aria-label") ||
        nodeText(anchor)
      );
    }
  }

  for (const anchor of nodes.filter(node => node.tag === "a")) add(anchor);

  if (!results.length) {
    try {
      const data = JSON.parse(source);
      const visited = new Set();

      function walk(value, depth) {
        if (!value || typeof value !== "object" || depth > 8 || visited.has(value)) return;
        visited.add(value);

        if (!Array.isArray(value)) {
          const title = value.title || value.name || value.label;
          const rawUrl = value.url || value.link || value.href || value.permalink || value.watch_url;
          if (title && rawUrl) {
            add({ attrs: "", inner: "" }, title, absoluteUrl(rawUrl, baseUrl));
          }
        }

        const children = Array.isArray(value) ? value : Object.values(value);
        for (const child of children) walk(child, depth + 1);
      }

      walk(data, 0);
    } catch (_) {}
  }

  return results;
}

function scoreTitle(candidateTitle, targetTitle) {
  const candidate = normalizeTitle(candidateTitle);
  const target = normalizeTitle(targetTitle);

  if (!candidate || !target) return 0;
  if (candidate === target) return 100;

  if (candidate.startsWith(target) || target.startsWith(candidate)) return 82;

  const targetWords = target.split(" ").filter(Boolean);
  const candidateWords = new Set(candidate.split(" ").filter(Boolean));
  const common = targetWords.filter(word => candidateWords.has(word));

  return targetWords.length ? (common.length / targetWords.length) * 70 : 0;
}

function chooseBestResult(results, targetTitles) {
  let best = null;
  let bestScore = 0;

  for (const result of results) {
    for (const target of targetTitles) {
      const score = scoreTitle(result.title, target);
      if (score > bestScore) {
        best = result;
        bestScore = score;
      }
    }
  }

  return bestScore >= 45 ? { ...best, score: bestScore } : null;
}

function buildAlooySearchUrls(domain, title) {
  const encoded = encodeURIComponent(title);
  const slug = normalizeTitle(title).replace(/\s+/g, "-");

  return [
    domain + "/search?q=" + encoded,
    domain + "/search?query=" + encoded,
    domain + "/search?keyword=" + encoded,
    domain + "/?s=" + encoded,
    domain + "/search/" + encodeURIComponent(slug)
  ];
}

async function searchAlooy(title, domain) {
  const key = "alooy-search:" + domain + ":" + normalizeTitle(title);

  return withCache(key, 3 * 60 * 1000, async () => {
    let lastError = null;

    for (const url of buildAlooySearchUrls(domain, title)) {
      try {
        const page = await fetchText(url);
        const results = parseAlooyResults(page.text, page.url || domain);

        console.log("[Z3ter] Alooy search", url, "=>", results.length, "results");
        if (results.length) return results;
      } catch (error) {
        lastError = error;
        console.log("[Z3ter] Search endpoint failed:", url, error.message || String(error));
      }
    }

    if (lastError) {
      console.log("[Z3ter] No usable search response for", title, "| last error:", lastError.message || String(lastError));
    }

    return [];
  });
}

async function searchAlooyTitles(titles, domain) {
  const groups = await mapLimit(titles, 3, async title => {
    try {
      return await searchAlooy(title, domain);
    } catch (error) {
      console.log("[Z3ter] Search failed for", title + ":", error.message || String(error));
      return [];
    }
  });

  const results = [];
  const seen = new Set();

  for (const group of groups) {
    for (const item of group || []) {
      if (!seen.has(item.url)) {
        seen.add(item.url);
        results.push(item);
      }
    }
  }

  return results;
}

/* -------------------- elCinema optional aliases -------------------- */

async function fetchElcinemaAliases(query) {
  try {
    const page = await fetchText(
      ELCINEMA_SEARCH + "?q=" + encodeURIComponent(query)
    );

    const nodes = parseHtml(page.text);
    const aliases = [];
    const seen = new Set();

    for (const anchor of nodes.filter(node => node.tag === "a")) {
      const url = getNodeUrl(anchor, "href", page.url || ELCINEMA_SEARCH);
      const title = nodeText(anchor) || getAttribute(anchor.attrs, "title");
      if (!url || !title) continue;

      let parsed;
      try { parsed = new URL(url); } catch (_) { continue; }

      if (
        !/(^|\.)elcinema\.com$/i.test(parsed.hostname) ||
        !/\/work\/\d+\/?/i.test(parsed.pathname)
      ) continue;

      const normalized = normalizeTitle(title);
      if (!normalized || seen.has(normalized)) continue;

      seen.add(normalized);
      aliases.push(title);
      if (aliases.length >= 8) break;
    }

    console.log("[Z3ter] elCinema aliases for", query + ":", aliases.length);
    return aliases;
  } catch (error) {
    console.log("[Z3ter] elCinema unavailable:", error.message || String(error));
    return [];
  }
}

async function getElcinemaAliases(query) {
  return withCache(
    "elcinema:" + normalizeTitle(query),
    30 * 60 * 1000,
    () => fetchElcinemaAliases(query)
  );
}

/* -------------------- Episode selection -------------------- */

function getEpisodeNumber(label) {
  const text = stripTags(label);
  const patterns = [
    /(?:episode|ep|الحلقة|حلقة|الحلقه)\s*[-:#]?\s*(\d+)/i,
    /^\s*(\d+)\s*$/
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);
    if (match) return Number(match[1]);
  }

  return null;
}

async function getEpisodeUrl(seriesUrl, season, episode) {
  const page = await withCache(
    "episode-page:" + seriesUrl,
    CACHE_TTL_MS,
    () => fetchText(seriesUrl)
  );

  const nodes = parseHtml(page.text);
  const episodeLinks = nodes.filter(
    node =>
      node.tag === "a" &&
      (hasClass(node, "btn-ep") ||
       /episode|ep\s*#?\s*\d+|الحلقة|حلقة|الحلقه/i.test(nodeText(node)))
  );

  const candidates = episodeLinks
    .map(node => ({
      label: nodeText(node),
      url: getNodeUrl(node, "href", page.url || seriesUrl)
    }))
    .filter(item => item.url && getEpisodeNumber(item.label) !== null);

  console.log("[Z3ter] Episode links found:", candidates.length);

  const wanted = Number(episode);
  const matches = candidates.filter(item => getEpisodeNumber(item.label) === wanted);

  if (matches.length === 1) return matches[0].url;

  if (matches.length > 1) {
    const wantedSeason = Number(season);
    const seasonMatches = matches.filter(item =>
      new RegExp("(?:season|الموسم|موسم)\\s*" + wantedSeason, "i")
        .test(normalizeTitle(item.label))
    );

    if (seasonMatches.length === 1) return seasonMatches[0].url;
    throw new Error("Multiple links match episode " + wanted);
  }

  if (!candidates.length) {
    throw new Error("No episode links detected on the series page.");
  }

  throw new Error("Requested episode " + wanted + " was not found");
}

/* -------------------- Stream extraction -------------------- */

function collectMediaUrls(html, baseUrl) {
  const source = String(html || "");
  const nodes = parseHtml(source);
  const found = [];

  function add(rawUrl, typeHint, titleHint) {
    const url = absoluteUrl(rawUrl, baseUrl);
    if (!url || !/^https?:\/\//i.test(url)) return;

    const lower = url.toLowerCase();
    const type = String(typeHint || "").toLowerCase();

    // Never return an embed/player webpage as a playable stream.
    // Nuvio must receive a real media-file URL, not a MIME hint from a <video> tag.
    if (!/\.m3u8(?:$|[?#])|\.mpd(?:$|[?#])|\.mp4(?:$|[?#])|\.mkv(?:$|[?#])/i.test(lower)) {
      return;
    }

    found.push({ url, type, title: titleHint || "" });
  }

  for (const node of nodes) {
    if (node.tag === "source") {
      add(
        getAttribute(node.attrs, "src") || getAttribute(node.attrs, "data-src"),
        getAttribute(node.attrs, "type"),
        getAttribute(node.attrs, "title")
      );
    } else if (node.tag === "video") {
      add(
        getAttribute(node.attrs, "src") || getAttribute(node.attrs, "data-src"),
        "video/mp4",
        ""
      );
    }
  }

  const normalized = source
    .replace(/\\\//g, "/")
    .replace(/&amp;/gi, "&")
    .replace(/\\u0026/gi, "&");

  const directPattern =
    /https?:\/\/[^"'\\\s<>]+?\.(?:m3u8|mpd|mp4|mkv)(?:\?[^"'\\\s<>]*)?/gi;

  let match;
  while ((match = directPattern.exec(normalized)) !== null) add(match[0], "", "");

  const configPattern =
    /["'](?:file|src|url|source|hls|dash)["']\s*:\s*["']([^"']+\.(?:m3u8|mpd|mp4|mkv)(?:\?[^"']*)?)["']/gi;

  while ((match = configPattern.exec(normalized)) !== null) add(match[1], "", "");

  return found.filter(
    (item, index, all) => all.findIndex(other => other.url === item.url) === index
  );
}

async function extractStreams(pageUrl, domain) {
  const visited = new Set();
  const gathered = [];

  async function inspect(url, depth, referer) {
    if (!url || visited.has(url) || depth > 2) return;
    visited.add(url);

    let page;
    try {
      page = await fetchText(url);
    } catch (error) {
      console.log("[Z3ter] Source page fetch failed:", url, error.message || String(error));
      return;
    }

    const finalUrl = page.url || url;
    const media = collectMediaUrls(page.text, finalUrl);

    for (const item of media) {
      // Only the actual media file is passed to Nuvio.
      // The iframe/embed URL itself is never added as a stream.
      gathered.push({ url: item.url, referer: finalUrl });
    }

    if (depth >= 2) return;

    const nodes = parseHtml(page.text);
    const frames = nodes.filter(node => node.tag === "iframe");
    const frameUrls = [];

    for (const frame of frames) {
      const frameUrl = absoluteUrl(
        getAttribute(frame.attrs, "src") || getAttribute(frame.attrs, "data-src"),
        finalUrl
      );

      if (!frameUrl) continue;

      let parsed;
      try { parsed = new URL(frameUrl); } catch (_) { continue; }

      if (!/^https?:$/.test(parsed.protocol)) continue;

      const host = parsed.hostname.toLowerCase();
      if (/doubleclick|googlesyndication|googleadservices|facebook|twitter|tiktok|adsystem|popads|adsterra/i.test(host)) {
        continue;
      }

      frameUrls.push(frameUrl);
    }

    await mapLimit(
      [...new Set(frameUrls)].slice(0, 3),
      2,
      frameUrl => inspect(frameUrl, depth + 1, finalUrl)
    );
  }

  await inspect(pageUrl, 0, pageUrl);

  const unique = gathered.filter(
    (item, index, all) => all.findIndex(other => other.url === item.url) === index
  );

  const streams = unique.map(item => {
    const lower = item.url.toLowerCase();

    const format = /\.m3u8(?:$|[?#])/.test(lower)
      ? "HLS"
      : /\.mpd(?:$|[?#])/.test(lower)
        ? "DASH"
        : /\.mp4(?:$|[?#])/.test(lower)
          ? "MP4"
          : /\.mkv(?:$|[?#])/.test(lower)
            ? "MKV"
            : "";

    const quality = /2160|4k/.test(lower)
      ? "2160p"
      : /1440/.test(lower)
        ? "1440p"
        : /1080/.test(lower)
          ? "1080p"
          : /720/.test(lower)
            ? "720p"
            : /480/.test(lower)
              ? "480p"
              : "auto";

    return {
      name: PROVIDER_NAME + " - AlooyTV",
      title: "AlooyTV | " + quality + (format ? " | " + format : ""),
      url: item.url,
      quality,
      headers: {
        Referer: item.referer || domain + "/",
        "User-Agent": USER_AGENT
      }
    };
  });

  console.log("[Z3ter] Source pages inspected:", visited.size, "| direct media URLs:", unique.length);
  return streams;
}

/* -------------------- Nuvio entry point -------------------- */

async function getStreams(tmdbId, mediaType, season, episode) {
  let stage = "validation";

  try {
    if (!tmdbId || !["movie", "tv"].includes(mediaType)) {
      console.log("[Z3ter] Invalid input:", { tmdbId, mediaType, season, episode });
      return [];
    }

    stage = "domain discovery";
    let domain = await getAlooyDomain(mediaType, false);
    console.log("[Z3ter] Active domain:", domain);

    stage = "TMDB API title lookup";
    const tmdbTitles = await getTmdbTitles(tmdbId, mediaType);
    const searchTitles = [...tmdbTitles];

    const aliasGroups = await mapLimit(
      tmdbTitles,
      3,
      title => getElcinemaAliases(title)
    );

    for (const aliases of aliasGroups) {
      for (const alias of aliases) {
        if (!searchTitles.some(existing => normalizeTitle(existing) === normalizeTitle(alias))) {
          searchTitles.push(alias);
        }
      }
    }

    console.log("[Z3ter] Titles to search:", searchTitles);

    stage = "AlooyTV search";
    let allResults = await searchAlooyTitles(searchTitles, domain);

    if (!allResults.length) {
      try {
        const refreshedDomain = await getAlooyDomain(mediaType, true);

        if (refreshedDomain && refreshedDomain !== domain) {
          console.log("[Z3ter] Viewing domain changed; retrying:", refreshedDomain);
          domain = refreshedDomain;
          allResults = await searchAlooyTitles(searchTitles, domain);
        }
      } catch (error) {
        console.log("[Z3ter] Domain refresh failed:", error.message || String(error));
      }
    }

    const match = chooseBestResult(allResults, searchTitles);

    if (!match) {
      console.log("[Z3ter] No matching AlooyTV title. Candidates:", allResults.length);
      return [];
    }

    console.log(
      "[Z3ter] Selected title:",
      match.title,
      "| score:",
      match.score,
      "| URL:",
      match.url
    );

    let playbackPage = match.url;

    if (mediaType === "tv") {
      stage = "episode selection";

      if (episode == null) {
        console.log("[Z3ter] TV request has no episode number.");
        return [];
      }

      playbackPage = await getEpisodeUrl(match.url, season, episode);
      console.log("[Z3ter] Selected episode page:", playbackPage);
    } else if (mediaType === "movie") {
      stage = "movie playback selection";
      playbackPage = match.url;
      console.log("[Z3ter] Selected movie page:", playbackPage);
    }

    stage = "stream extraction";
    const streams = await extractStreams(playbackPage, domain);

    console.log("[Z3ter] Finished. Stream count:", streams.length);
    return streams;
  } catch (error) {
    console.error(
      "[Z3ter] Failed at stage:",
      stage,
      "| Error:",
      error && error.message ? error.message : String(error)
    );

    return [];
  }
}

module.exports = {
  getStreams
};
