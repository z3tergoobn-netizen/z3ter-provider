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
let cachedSiteMap = null;
let cachedSiteMapAt = 0;
const SITE_MAP_TTL_MS = 5 * 60 * 1000;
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

async function fetchText(url, requestOptions) {
  const options = requestOptions || {};
  const response = await fetch(url, {
    ...options,
    headers: {
      "User-Agent": USER_AGENT,
      "Accept": "text/html,application/xhtml+xml,application/json,*/*",
      "Accept-Language": "ar,en;q=0.9",
      ...(options.headers || {})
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
  return host === "aloooytv.com" ||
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
  if (!forceRefresh && cachedDomain && now - cachedDomainAt < DOMAIN_CACHE_TTL_MS) return cachedDomain;

  // Prefer the live host published by Alooy's gateway.
  try {
    const gateway = await fetchText("https://ilooytv.ink/");
    const html = String(gateway.text || "");
    const hrefPattern = /href\s*=\s*["'](https?:\/\/[^"'<>]+)["']/gi;
    let match;
    while ((match = hrefPattern.exec(html)) !== null) {
      const origin = getUrlOrigin(match[1], gateway.url || "https://ilooytv.ink/");
      if (!origin) continue;
      const host = new URL(origin).hostname.toLowerCase();
      if (/(?:^|\.)(?:a|i)looy-?tv[^.]*\.(?:xyz|com|ink)$/i.test(host) ||
          /(?:^|\.)alooytv\d*\.[a-z]{2,}$/i.test(host)) {
        cachedDomain = origin.replace(/\/+$/, "");
        cachedDomainAt = Date.now();
        console.log("[Z3ter] Viewing domain discovered from gateway:", cachedDomain);
        return cachedDomain;
      }
    }
    const redirected = getUrlOrigin(gateway.url, "https://ilooytv.ink/");
    if (redirected && !isOfficialAlooyHost(new URL(redirected).hostname)) {
      cachedDomain = redirected.replace(/\/+$/, "");
      cachedDomainAt = Date.now();
      return cachedDomain;
    }
  } catch (error) {
    console.log("[Z3ter] Gateway lookup failed:", error.message || String(error));
  }

  // Retain the original route and links-page discovery as a fallback.
  const routes = mediaType === "movie"
    ? ["/go/movies", "/go/watch", "/go/series"]
    : ["/go/series", "/go/watch", "/go/movies"];
  const tried = [];

  for (const route of routes) {
    const url = ALOOY_OFFICIAL + route;
    try {
      const page = await fetchText(url);
      const finalOrigin = getUrlOrigin(page.url || url, ALOOY_OFFICIAL);
      if (finalOrigin && !isOfficialAlooyHost(new URL(finalOrigin).hostname)) {
        cachedDomain = finalOrigin.replace(/\/+$/, "");
        cachedDomainAt = Date.now();
        return cachedDomain;
      }
      const external = extractExternalRedirect(page.text, page.url || url);
      if (external) {
        cachedDomain = external.replace(/\/+$/, "");
        cachedDomainAt = Date.now();
        return cachedDomain;
      }
      tried.push(route + " remained on official host");
    } catch (error) {
      tried.push(route + ": " + (error.message || String(error)));
    }
  }

  try {
    const page = await fetchText(ALOOY_LINKS);
    const external = extractExternalRedirect(page.text, page.url || ALOOY_LINKS);
    if (external) {
      cachedDomain = external.replace(/\/+$/, "");
      cachedDomainAt = Date.now();
      return cachedDomain;
    }
  } catch (error) {
    console.log("[Z3ter] Links page unavailable:", error.message || String(error));
  }

  cachedDomain = null;
  cachedDomainAt = 0;
  throw new Error("Could not resolve AlooyTV viewing domain. " + tried.join(" | "));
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

  // Prefer the work link inside Alooy's .movie-title block.
  const movieTitleNodes = nodes.filter(node => node.tag === "div" && hasClass(node, "movie-title"));
  for (const titleNode of movieTitleNodes) {
    for (const anchor of descendants(titleNode, node => node.tag === "a")) add(anchor);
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

/* -------------------- Homepage-driven site discovery -------------------- */

function classifyHomepageLink(label, href) {
  const value = (String(label || "") + " " + String(href || "")).toLowerCase();
  if (/(بحث|search|find)/i.test(value)) return "search";
  if (/(مسلسل|مسلسلات|series|serial|tv-show)/i.test(value)) return "series";
  if (/(فيلم|افلام|أفلام|movies|films)/i.test(value)) return "movies";
  if (/(شاهد|مشاهدة|watch|play|stream)/i.test(value)) return "watch";
  if (/(حلقات|الحلقات|episodes|latest-episodes)/i.test(value)) return "episodes";
  return "other";
}

async function discoverAlooySite(domain, forceRefresh) {
  const now = Date.now();
  if (!forceRefresh && cachedSiteMap && cachedSiteMap.domain === domain &&
      now - cachedSiteMapAt < SITE_MAP_TTL_MS) return cachedSiteMap;

  const home = await fetchText(domain + "/");
  const nodes = parseHtml(home.text);
  const discovered = {
    domain,
    homepage: home.url || domain + "/",
    links: [],
    searchForms: [],
    searchLinks: [],
    sections: { series: [], movies: [], watch: [], episodes: [] }
  };
  const seenLinks = new Set();

  for (const node of nodes) {
    if (node.tag !== "a") continue;
    const href = getNodeUrl(node, "href", discovered.homepage);
    if (!href) continue;
    let parsed;
    try { parsed = new URL(href); } catch (_) { continue; }
    if (parsed.origin !== new URL(discovered.homepage).origin) continue;
    const label = nodeText(node) || getAttribute(node.attrs, "aria-label") || getAttribute(node.attrs, "title");
    const kind = classifyHomepageLink(label, href);
    if (!seenLinks.has(href)) {
      seenLinks.add(href);
      discovered.links.push({ href, label, kind });
    }
    if (kind === "search") discovered.searchLinks.push(href);
    if (discovered.sections[kind]) discovered.sections[kind].push(href);
  }

  for (const form of nodes.filter(node => node.tag === "form")) {
    const action = getNodeUrl(form, "action", discovered.homepage) || discovered.homepage;
    let actionOrigin = "";
    try { actionOrigin = new URL(action).origin; } catch (_) {}
    if (actionOrigin !== new URL(discovered.homepage).origin) continue;

    const fields = [];
    for (const input of descendants(form, node => node.tag === "input" || node.tag === "textarea")) {
      const name = getAttribute(input.attrs, "name");
      const type = (getAttribute(input.attrs, "type") || "text").toLowerCase();
      if (!name || ["submit", "button", "reset", "file", "image"].includes(type)) continue;
      fields.push({ name, value: getAttribute(input.attrs, "value"), type });
    }
    const searchField = fields.find(field =>
      /(^|[_-])(s|q|query|search|keyword|كلمة|بحث)($|[_-])/i.test(field.name) || field.type === "search"
    );
    const formText = nodeText(form) + " " + getAttribute(form.attrs, "class") + " " + getAttribute(form.attrs, "id");
    if (searchField || /(search|بحث)/i.test(formText)) {
      discovered.searchForms.push({
        action,
        method: (getAttribute(form.attrs, "method") || "get").toLowerCase(),
        field: searchField ? searchField.name : "s",
        fields
      });
    }
  }

  // Follow a small number of real homepage section links (series/movies/watch)
  // and inspect their source too; many sites place the search form only inside a section.
  const sectionPages = [...new Set([
    ...discovered.sections.series,
    ...discovered.sections.movies,
    ...discovered.sections.watch,
    ...discovered.sections.episodes
  ])].slice(0, 8);

  for (const sectionUrl of sectionPages) {
    try {
      const sectionPage = await fetchText(sectionUrl);
      const sectionNodes = parseHtml(sectionPage.text);
      for (const node of sectionNodes) {
        if (node.tag === "a") {
          const href = getNodeUrl(node, "href", sectionPage.url || sectionUrl);
          if (!href) continue;
          const kind = classifyHomepageLink(nodeText(node), href);
          if (kind === "search" && !discovered.searchLinks.includes(href)) discovered.searchLinks.push(href);
        }
      }
      for (const form of sectionNodes.filter(node => node.tag === "form")) {
        const action = getNodeUrl(form, "action", sectionPage.url || sectionUrl) || sectionPage.url || sectionUrl;
        let actionOrigin = "";
        try { actionOrigin = new URL(action).origin; } catch (_) {}
        if (actionOrigin !== new URL(discovered.homepage).origin) continue;
        const fields = [];
        for (const input of descendants(form, node => node.tag === "input" || node.tag === "textarea")) {
          const name = getAttribute(input.attrs, "name");
          const type = (getAttribute(input.attrs, "type") || "text").toLowerCase();
          if (!name || ["submit", "button", "reset", "file", "image"].includes(type)) continue;
          fields.push({ name, value: getAttribute(input.attrs, "value"), type });
        }
        const searchField = fields.find(field =>
          /(^|[_-])(s|q|query|search|keyword|كلمة|بحث)($|[_-])/i.test(field.name) || field.type === "search"
        );
        const formText = nodeText(form) + " " + getAttribute(form.attrs, "class") + " " + getAttribute(form.attrs, "id");
        if (searchField || /(search|بحث)/i.test(formText)) {
          const candidate = {
            action,
            method: (getAttribute(form.attrs, "method") || "get").toLowerCase(),
            field: searchField ? searchField.name : "s",
            fields
          };
          if (!discovered.searchForms.some(item => item.action === candidate.action && item.field === candidate.field)) {
            discovered.searchForms.push(candidate);
          }
        }
      }
    } catch (error) {
      console.log("[Z3ter] Section inspection failed:", sectionUrl, error.message || String(error));
    }
  }

  // Some themes expose the search route as a navigation link rather than a form.
  discovered.searchLinks = [...new Set(discovered.searchLinks)];
  for (const key of Object.keys(discovered.sections)) {
    discovered.sections[key] = [...new Set(discovered.sections[key])];
  }

  cachedSiteMap = discovered;
  cachedSiteMapAt = Date.now();
  console.log("[Z3ter] Homepage inspected:", discovered.homepage,
    "| links:", discovered.links.length,
    "| search forms:", discovered.searchForms.length,
    "| search links:", discovered.searchLinks.length);
  console.log("[Z3ter] Discovered homepage navigation:", discovered.links.map(item => ({
    label: item.label, kind: item.kind, href: item.href
  })));
  return discovered;
}

function buildDiscoveredSearchRequests(siteMap, title) {
  const requests = [];
  const encoded = encodeURIComponent(title);
  const add = request => {
    const key = request.method + ":" + request.url + ":" + (request.body || "");
    if (!requests.some(item => item.key === key)) requests.push({ ...request, key });
  };

  for (const form of siteMap.searchForms || []) {
    const values = new URLSearchParams();
    for (const field of form.fields || []) values.set(field.name, field.value || "");
    values.set(form.field || "s", title);
    if (form.method === "post") {
      add({ method: "POST", url: form.action, body: values.toString() });
    } else {
      const url = new URL(form.action);
      for (const [name, value] of values.entries()) url.searchParams.set(name, value);
      add({ method: "GET", url: url.href });
    }
  }

  for (const link of siteMap.searchLinks || []) {
    try {
      const url = new URL(link);
      const params = [...url.searchParams.keys()];
      const field = params.find(name => /(s|q|query|search|keyword)/i.test(name)) || "s";
      url.searchParams.set(field, title);
      add({ method: "GET", url: url.href });
    } catch (_) {}
  }

  // Generic patterns are fallback-only, after the homepage has been inspected.
  const domain = siteMap.domain;
  add({ method: "GET", url: domain + "/?s=" + encoded });
  add({ method: "GET", url: domain + "/search?q=" + encoded });
  add({ method: "GET", url: domain + "/search?query=" + encoded });
  add({ method: "GET", url: domain + "/search?keyword=" + encoded });
  add({ method: "GET", url: domain + "/search/" + encodeURIComponent(normalizeTitle(title).replace(/\s+/g, "-")) });
  return requests;
}

async function searchAlooy(title, domain) {
  const key = "alooy-search:" + domain + ":" + normalizeTitle(title);

  return withCache(key, 3 * 60 * 1000, async () => {
    let lastError = null;
    let siteMap;
    try {
      siteMap = await discoverAlooySite(domain, false);
    } catch (error) {
      lastError = error;
      console.log("[Z3ter] Homepage discovery failed:", error.message || String(error));
      siteMap = { domain, homepage: domain + "/", searchForms: [], searchLinks: [] };
    }

    const requests = buildDiscoveredSearchRequests(siteMap, title);
    const allResults = [];
    const seen = new Set();

    for (const request of requests) {
      try {
        const options = request.method === "POST" ? {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: request.body
        } : undefined;
        const page = await fetchText(request.url, options);
        const results = parseAlooyResults(page.text, page.url || domain);
        console.log("[Z3ter] Alooy discovered search", request.method, request.url, "=>", results.length, "results");
        for (const result of results) {
          if (!seen.has(result.url)) {
            seen.add(result.url);
            allResults.push(result);
          }
        }
      } catch (error) {
        lastError = error;
        console.log("[Z3ter] Discovered search request failed:", request.url, error.message || String(error));
      }
    }

    if (!allResults.length && lastError) {
      console.log("[Z3ter] No usable search response for", title, "| last error:", lastError.message || String(lastError));
    }
    return allResults;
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

  const html = String(page.text || "");
  const wantedEpisode = Number(episode);
  const wantedSeason = season == null ? null : Number(season);
  const candidates = [];
  const seen = new Set();

  function detectBlockSeason(blockHtml) {
    const heading = blockHtml.match(/<div[^>]*class=["'][^"']*movie-heading[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);
    if (!heading) return 1;
    const label = stripTags(heading[1]);
    const numeric = label.match(/(\d+)/);
    if (numeric) return Number(numeric[1]);
    const words = [
      [/الأول|الاول/, 1], [/الثاني|الثانى/, 2], [/الثالث/, 3],
      [/الرابع/, 4], [/الخامس/, 5], [/السادس/, 6],
      [/السابع/, 7], [/الثامن/, 8], [/التاسع/, 9], [/العاشر/, 10]
    ];
    for (const pair of words) if (pair[0].test(label)) return pair[1];
    return 1;
  }

  function addEpisode(rawUrl, label, blockSeason) {
    const url = absoluteUrl(rawUrl, page.url || seriesUrl);
    if (!url || seen.has(url)) return;
    const number = getEpisodeNumber(label);
    if (number == null) return;
    seen.add(url);
    candidates.push({ url, episode: number, season: blockSeason, label });
  }

  // Alooy episode buttons usually have class="btn-ep" and a ?key=... URL.
  const seasonParts = html.split(/(?=<div\s+class=["'][^"']*season[^"']*["'])/i);
  const blocks = seasonParts.length > 1 ? seasonParts : [html];

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    const blockSeason = blocks.length > 1 ? detectBlockSeason(block) : 1;
    const anchorPattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
    let match;
    while ((match = anchorPattern.exec(block)) !== null) {
      const tag = "<a " + match[1] + ">";
      const href = getAttribute(tag, "href") ||
        getAttribute(tag, "data-href") || getAttribute(tag, "data-url");
      const classes = getAttribute(tag, "class");
      const label = stripTags(match[2]);
      if (href && (/btn-ep/i.test(classes) ||
          /(?:episode|ep|الحلقة|الحلقه|حلقة)\s*[-:#]?\s*\d+|\b\d+\b/i.test(label))) {
        addEpisode(href, label, blockSeason);
      }
    }
  }

  // Fallback to parsed anchors for a different Alooy theme structure.
  if (!candidates.length) {
    const nodes = parseHtml(html);
    for (const node of nodes) {
      if (node.tag !== "a") continue;
      const label = nodeText(node);
      const href = getAttribute(node.attrs, "href") ||
        getAttribute(node.attrs, "data-href") || getAttribute(node.attrs, "data-url");
      if (href && (hasClass(node, "btn-ep") ||
          /(?:episode|ep|الحلقة|الحلقه|حلقة)\s*\d+/i.test(label))) {
        addEpisode(href, label, 1);
      }
    }
  }

  console.log("[Z3ter] Episode links found:", candidates.length,
    "| requested season:", wantedSeason, "| episode:", wantedEpisode);

  let matches = candidates.filter(item => item.episode === wantedEpisode);
  if (wantedSeason != null) {
    const seasonMatches = matches.filter(item => item.season === wantedSeason);
    if (seasonMatches.length) matches = seasonMatches;
  }

  if (matches.length === 1) return matches[0].url;
  if (matches.length > 1) {
    throw new Error("Ambiguous episode selection for season " +
      wantedSeason + ", episode " + wantedEpisode);
  }
  throw new Error("Episode " + wantedEpisode +
    (wantedSeason == null ? "" : " of season " + wantedSeason) +
    " was not found on the AlooyTV series page");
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

    if (
      !/\.m3u8(?:$|[?#])|\.mpd(?:$|[?#])|\.mp4(?:$|[?#])/i.test(lower) &&
      !/mpegurl|dash|video\/mp4/.test(type)
    ) return;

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
    /https?:\/\/[^"'\\\s<>]+?\.(?:m3u8|mpd|mp4)(?:\?[^"'\\\s<>]*)?/gi;

  let match;
  while ((match = directPattern.exec(normalized)) !== null) add(match[0], "", "");

  const configPattern =
    /["'](?:file|src|url|source|hls|dash)["']\s*:\s*["']([^"']+\.(?:m3u8|mpd|mp4)(?:\?[^"']*)?)["']/gi;

  while ((match = configPattern.exec(normalized)) !== null) add(match[1], "", "");

  return found;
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
      console.log("[Z3ter] Player page fetch failed:", url, error.message || String(error));
      return;
    }

    const finalUrl = page.url || url;
    const media = collectMediaUrls(page.text, finalUrl);

    for (const item of media) {
      gathered.push({ url: item.url, referer: referer || finalUrl });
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

      let host = "";
      try { host = new URL(frameUrl).hostname.toLowerCase(); } catch (_) { continue; }

      if (/doubleclick|googlesyndication|googleadservices|facebook|twitter|tiktok|adsystem/i.test(host)) {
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
          : "";

    const quality = /1080/.test(lower)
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

  console.log("[Z3ter] Player pages inspected:", visited.size, "| media URLs:", unique.length);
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
