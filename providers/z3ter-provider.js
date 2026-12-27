"use strict";

/**
 *   ©© This project is just a test made by AI
 */

const PROVIDER_NAME = "Z3ter Provider";
const ALOOY_OFFICIAL = "https://ilooytv.ink";
const ALOOY_OLD_LINKS = "https://fitnur.com/alooytv";
const ELCINEMA_SEARCH = "https://elcinema.com/search/work/";
const TMDB_API_KEY = "09c002491851747716f94bd211a6681b";

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) " +
  "AppleWebKit/537.36 (KHTML, like Gecko) " +
  "Chrome/131.0.0.0 Safari/537.36";

let cachedDomain = null;
let cachedDomainAt = 0;

const DOMAIN_CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_TTL_MS = 10 * 60 * 1000;
const requestCache = new Map();

/* =========================================================
   CACHE AND CONCURRENCY
========================================================= */

async function withCache(key, ttlMs, loader) {
  const now = Date.now();
  const cached = requestCache.get(key);

  if (cached && cached.expiresAt > now) {
    return cached.promise;
  }

  const promise = Promise.resolve().then(loader);

  requestCache.set(key, {
    expiresAt: now + ttlMs,
    promise
  });

  try {
    return await promise;
  } catch (error) {
    if (requestCache.get(key)?.promise === promise) {
      requestCache.delete(key);
    }
    throw error;
  }
}

async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let next = 0;

  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      while (true) {
        const index = next++;

        if (index >= items.length) return;

        results[index] = await mapper(items[index], index);
      }
    }
  );

  await Promise.all(workers);

  return results;
}

/* =========================================================
   TEXT AND URL UTILITIES
========================================================= */

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_, n) =>
      String.fromCharCode(Number(n))
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, n) =>
      String.fromCharCode(parseInt(n, 16))
    );
}

function stripTags(value) {
  return decodeHtml(
    String(value || "")
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]*>/g, " ")
  ).replace(/\s+/g, " ").trim();
}

function getAttribute(attributes, name) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

  const match = String(attributes || "").match(
    new RegExp(
      "\\b" + escaped + "\\s*=\\s*(?:" +
      '"([^"]*)"' + "|'([^']*)'|([^\\s>]+))",
      "i"
    )
  );

  return match
    ? decodeHtml(match[1] || match[2] || match[3] || "")
    : "";
}

function absoluteUrl(rawUrl, baseUrl) {
  const value = decodeHtml(String(rawUrl || "").trim());

  if (!value || /^(?:data:|blob:|javascript:|mailto:)/i.test(value)) {
    return "";
  }

  try {
    const url = new URL(value, baseUrl);

    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return "";
    }

    return url.href;
  } catch (_) {
    return "";
  }
}

function getOrigin(value, baseUrl) {
  try {
    return new URL(value, baseUrl).origin;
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
    .replace(/\s+/g, " ")
    .trim();
}

function getSeasonNumber(value) {
  const text = stripTags(value).toLowerCase();

  let match = text.match(
    /\b(?:season|s)\s*[-_.#]*\s*0*(\d{1,2})\b/i
  );

  if (match) return Number(match[1]);

  match = text.match(
    /\bpart\s*[-_.#]*\s*0*(\d{1,2})\b/i
  );

  if (match) return Number(match[1]);

  match = text.match(
    /(?:الموسم|موسم|الجزء|جزء|ج)\s*[-:#]?\s*(\d{1,2})/i
  );

  if (match) return Number(match[1]);

  const ordinals = [
    [/الأول|الاول|الأولى|الاولى/, 1],
    [/الثاني|الثانى|الثانية/, 2],
    [/الثالث|الثالثة/, 3],
    [/الرابع|الرابعة/, 4],
    [/الخامس|الخامسة/, 5],
    [/السادس|السادسة/, 6],
    [/السابع|السابعة/, 7],
    [/الثامن|الثامنة/, 8],
    [/التاسع|التاسعة/, 9],
    [/العاشر|العاشرة/, 10]
  ];

  if (/(الموسم|موسم|الجزء|جزء)/i.test(text)) {
    for (const item of ordinals) {
      if (item[0].test(text)) return item[1];
    }
  }

  return null;
}

/* =========================================================
   HTTP
========================================================= */

async function fetchText(url, extraHeaders) {
  const response = await fetch(url, {
    method: "GET",

    headers: Object.assign({
      "User-Agent": USER_AGENT,
      "Accept": "text/html,application/xhtml+xml,application/json,*/*",
      "Accept-Language": "ar,en;q=0.9"
    }, extraHeaders || {}),

    redirect: "follow"
  });

  if (!response || !response.ok) {
    throw new Error(
      "HTTP " +
      (response ? response.status : "NO_RESPONSE") +
      " for " + url
    );
  }

  return {
    text: await response.text(),
    url: response.url || url,
    contentType:
      response.headers && response.headers.get
        ? response.headers.get("content-type") || ""
        : ""
  };
}

async function fetchJson(url) {
  const response = await fetch(url, {
    method: "GET",

    headers: {
      "User-Agent": USER_AGENT,
      "Accept": "application/json"
    },

    redirect: "follow"
  });

  if (!response || !response.ok) {
    throw new Error(
      "HTTP " +
      (response ? response.status : "NO_RESPONSE") +
      " for " + url
    );
  }

  return response.json();
}

/* =========================================================
   OFFICIAL ALOOYTV DOMAIN DISCOVERY
========================================================= */

function isOfficialAlooyHost(hostname) {
  const host = String(hostname || "")
    .toLowerCase()
    .replace(/\.$/, "");

  return (
    host === "ilooytv.ink" ||
    host === "ilooytv.com" ||
    host === "aloooytv.com" ||
    host === "alooytv.com" ||
    host === "fitnur.com" ||
    host.endsWith(".fitnur.com")
  );
}

function isIgnoredLandingLink(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();

    return (
      /(^|\.)(youtube\.com|youtu\.be|instagram\.com|tiktok\.com|twitter\.com|x\.com|snapchat\.com|telegram\.org|t\.me|facebook\.com|fb\.com)$/i.test(host) ||
      /(^|\.)blog\./i.test(host) ||
      /ialooytv\.com$/i.test(host) ||
      /\/(?:support|contact|privacy|about)(?:\/|$)/i.test(parsed.pathname)
    );
  } catch (_) {
    return true;
  }
}

/**
 * Analyze the official landing page.
 *
 * Signals:
 * - Main watch button.
 * - Content/category links.
 * - Preconnect and DNS-prefetch.
 * - Redirect hints.
 *
 * The domain name itself is not used as a requirement.
 */

function collectLandingCandidates(html, baseUrl) {
  const source = String(html || "");
  const scores = new Map();

  function add(raw, points, reason) {
    const url = absoluteUrl(raw, baseUrl);

    if (!url || isIgnoredLandingLink(url)) return;

    const origin = getOrigin(url, baseUrl);

    if (!origin) return;

    if (isOfficialAlooyHost(new URL(origin).hostname)) {
      return;
    }

    const current = scores.get(origin) || {
      origin,
      score: 0,
      reasons: []
    };

    current.score += points;
    current.reasons.push(reason);

    scores.set(origin, current);
  }

  /* ---------- Anchor analysis ---------- */

  const anchorRegex =
    /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;

  let match;

  while ((match = anchorRegex.exec(source)) !== null) {
    const attrs = match[1];
    const inner = match[2];

    const href =
      getAttribute(attrs, "href") ||
      getAttribute(attrs, "data-href") ||
      getAttribute(attrs, "data-url");

    if (!href) continue;

    const label = stripTags(
      getAttribute(attrs, "aria-label") ||
      getAttribute(attrs, "title") ||
      inner
    );

    const classes = getAttribute(attrs, "class").toLowerCase();
    const id = getAttribute(attrs, "id").toLowerCase();

    const context = classes + " " + id;

    // Main watch CTA.
    if (
      /(شاهد|مشاهدة|شاهد المسلسلات الآن|watch now|watch series|enter site)/i.test(label) ||
      /\b(?:btn|button|cta|primary)\b/.test(context)
    ) {
      add(href, 100, "primary-watch-link");
      continue;
    }

    // Content sections and navigation.
    if (
      /(أحدث الحلقات|رمضان|مسلسلات|أفلام|تركية|فارسية|latest episodes|series|movies|genre)/i.test(label) ||
      /\b(?:sec|section|genre|category|nav)\b/.test(context)
    ) {
      add(href, 35, "content-section-link");
    }
  }

  /* ---------- Preconnect analysis ---------- */

  const linkRegex = /<link\b([^>]*)>/gi;

  while ((match = linkRegex.exec(source)) !== null) {
    const attrs = match[1];

    const rel = getAttribute(attrs, "rel").toLowerCase();

    if (!/(?:preconnect|dns-prefetch)/i.test(rel)) {
      continue;
    }

    const href = getAttribute(attrs, "href");

    if (href) {
      add(href, 45, "preconnect");
    }
  }

  /* ---------- Redirect hints ---------- */

  const redirectPatterns = [
    /<meta\b[^>]*http-equiv\s*=\s*["']?refresh["']?[^>]*content\s*=\s*["'][^"']*url\s*=\s*([^"';]+)[^"']*["']/ig,

    /(?:window\s*\.\s*)?location(?:\s*\.\s*href)?\s*=\s*["']([^"']+)["']/ig,

    /location\s*\.\s*replace\s*\(\s*["']([^"']+)["']\s*\)/ig,

    /location\s*\.\s*assign\s*\(\s*["']([^"']+)["']\s*\)/ig
  ];

  for (const pattern of redirectPatterns) {
    while ((match = pattern.exec(source)) !== null) {
      add(match[1], 15, "redirect-hint");
    }
  }

  return Array.from(scores.values()).sort(
    (a, b) => b.score - a.score
  );
}

/**
 * Visit a candidate domain and ensure it responds with a real page.
 * The final response URL is used in case the candidate redirects again.
 */

async function validateViewingOrigin(origin, landingUrl) {
  try {
    const page = await fetchText(origin + "/", {
      Referer: landingUrl,
      "Accept-Language": "ar,en;q=0.9"
    });

    const finalUrl = page.url || origin + "/";
    const finalOrigin = getOrigin(finalUrl, origin);

    if (!finalOrigin) return "";

    if (
      isOfficialAlooyHost(
        new URL(finalOrigin).hostname
      )
    ) {
      return "";
    }

    if (!page.text || page.text.length < 100) {
      return "";
    }

    return finalOrigin;

  } catch (error) {
    console.log(
      "[Z3ter] Candidate viewing origin failed:",
      origin,
      error.message || String(error)
    );

    return "";
  }
}

/**
 * Discover the current domain from the official page.
 */

async function getAlooyDomain(forceRefresh) {
  const now = Date.now();

  if (
    !forceRefresh &&
    cachedDomain &&
    now - cachedDomainAt < DOMAIN_CACHE_TTL_MS
  ) {
    return cachedDomain;
  }

  const landingPages = [
    ALOOY_OFFICIAL + "/",
    "https://ilooytv.com/",
    "https://aloooytv.com/",
    "https://alooytv.com/",
    ALOOY_OLD_LINKS
  ];

  let lastError = null;

  for (const landingUrl of landingPages) {
    try {
      const page = await fetchText(landingUrl);

      const finalLandingUrl = page.url || landingUrl;

      const finalLandingOrigin = getOrigin(
        finalLandingUrl,
        landingUrl
      );

      // Legacy address may redirect directly to the viewing website.
      if (
        finalLandingOrigin &&
        !isOfficialAlooyHost(
          new URL(finalLandingOrigin).hostname
        ) &&
        page.text.length > 100
      ) {
        const validated = await validateViewingOrigin(
          finalLandingOrigin,
          landingUrl
        );

        if (validated) {
          cachedDomain = validated;
          cachedDomainAt = Date.now();

          console.log(
            "[Z3ter] Current AlooyTV domain from landing redirect:",
            cachedDomain
          );

          return cachedDomain;
        }
      }

      const candidates = collectLandingCandidates(
        page.text,
        finalLandingUrl
      );

      console.log(
        "[Z3ter] Landing-page candidates:",
        candidates.slice(0, 6)
      );

      // Test candidates in score order.
      for (const candidate of candidates.slice(0, 8)) {
        const validated = await validateViewingOrigin(
          candidate.origin,
          finalLandingUrl
        );

        if (validated) {
          cachedDomain = validated;
          cachedDomainAt = Date.now();

          console.log(
            "[Z3ter] Current AlooyTV viewing domain:",
            cachedDomain,
            "| evidence:",
            candidate.reasons.join(",")
          );

          return cachedDomain;
        }
      }

    } catch (error) {
      lastError = error;

      console.log(
        "[Z3ter] Official landing-page probe failed:",
        landingUrl,
        error.message || String(error)
      );
    }
  }

  cachedDomain = null;
  cachedDomainAt = 0;

  throw new Error(
    "Could not discover a valid AlooyTV viewing domain from its official landing page" +
    (
      lastError
        ? ": " + (lastError.message || String(lastError))
        : ""
    )
  );
}

/* =========================================================
   TMDB TITLE LOOKUP
========================================================= */

async function tmdbJson(path, language) {
  const url =
    "https://api.themoviedb.org/3/" +
    path +
    "?api_key=" +
    encodeURIComponent(TMDB_API_KEY) +
    "&language=" +
    encodeURIComponent(language || "en-US");

  return withCache(
    "tmdb:" + url,
    30 * 60 * 1000,
    () => fetchJson(url)
  );
}

async function getTmdbTitles(tmdbId, mediaType) {
  const type = mediaType === "tv" ? "tv" : "movie";
  const id = encodeURIComponent(String(tmdbId));

  const titles = [];

  function addTitle(value) {
    const title = stripTags(value || "");

    if (!title) return;

    if (
      !titles.some(
        item => normalizeTitle(item) === normalizeTitle(title)
      )
    ) {
      titles.push(title);
    }
  }

  if (/^tt\d+$/i.test(String(tmdbId))) {
    try {
      const findUrl =
        "https://api.themoviedb.org/3/find/" +
        encodeURIComponent(String(tmdbId)) +
        "?api_key=" +
        encodeURIComponent(TMDB_API_KEY) +
        "&external_source=imdb_id&language=en-US";

      const found = await withCache(
        "tmdb-find:" + findUrl,
        30 * 60 * 1000,
        () => fetchJson(findUrl)
      );

      const list = type === "tv"
        ? (found.tv_results || found.movie_results || [])
        : (found.movie_results || found.tv_results || []);

      if (list[0] && list[0].id) {
        return getTmdbTitles(String(list[0].id), type);
      }

    } catch (error) {
      console.log(
        "[Z3ter] TMDB IMDb lookup failed:",
        error.message || String(error)
      );
    }
  }

  for (const language of ["ar-SA", "en-US"]) {
    try {
      const data = await tmdbJson(
        type + "/" + id,
        language
      );

      addTitle(
        type === "tv" ? data.name : data.title
      );

      addTitle(
        type === "tv"
          ? data.original_name
          : data.original_title
      );

    } catch (error) {
      console.log(
        "[Z3ter] TMDB title lookup failed:",
        language,
        error.message || String(error)
      );
    }
  }

  try {
    const data = await tmdbJson(
      type + "/" + id + "/alternative_titles",
      "en-US"
    );

    const alternatives = type === "tv"
      ? (data.results || [])
      : (data.titles || []);

    for (const item of alternatives) {
      addTitle(item.title || item.name);
    }

  } catch (error) {
    console.log(
      "[Z3ter] TMDB alternative titles unavailable:",
      error.message || String(error)
    );
  }

  if (!titles.length) {
    throw new Error(
      "TMDB returned no searchable title for ID " + tmdbId
    );
  }

  return titles;
}

/* =========================================================
   ALOOYTV SEARCH
========================================================= */

function isLikelyWorkUrl(rawUrl, baseUrl) {
  try {
    const url = new URL(rawUrl, baseUrl);
    const base = new URL(baseUrl);

    if (
      url.protocol !== "http:" &&
      url.protocol !== "https:"
    ) {
      return false;
    }

    if (url.hostname !== base.hostname) {
      return false;
    }

    const path = url.pathname.toLowerCase();

    if (
      path === "/" ||
      /\.(?:css|js|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|map|xml|json)$/i.test(path) ||
      /\/(?:search|category|categories|genre|genres|tag|page|login|register|contact|about|privacy|go|assets|static|wp-content|wp-admin)(?:\/|$)/i.test(path) ||
      /\/page\/\d+\/?$/i.test(path)
    ) {
      return false;
    }

    return true;

  } catch (_) {
    return false;
  }
}

function parseAlooyResults(html, baseUrl) {
  const source = String(html || "");

  const results = [];
  const seen = new Set();
  const preferredAnchors = [];

  const cardRegex =
    /<div\b(?=[^>]*class\s*=\s*["'][^"']*\bmovie-title\b[^"']*["'])[^>]*>([\s\S]*?)<\/div>/gi;

  let cardMatch;

  while ((cardMatch = cardRegex.exec(source)) !== null) {
    const inside = cardMatch[1];

    const aRegex = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;

    let aMatch;

    while ((aMatch = aRegex.exec(inside)) !== null) {
      preferredAnchors.push(aMatch);
    }
  }

  const anchorRegex =
    /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;

  const anchorsToParse = preferredAnchors.length
    ? preferredAnchors
    : Array.from(source.matchAll(anchorRegex));

  for (const anchorMatch of anchorsToParse) {
    const attrs = anchorMatch[1];
    const inner = anchorMatch[2];

    const title = stripTags(
      getAttribute(attrs, "title") ||
      getAttribute(attrs, "aria-label") ||
      getAttribute(attrs, "data-title") ||
      inner
    );

    const rawUrl =
      getAttribute(attrs, "href") ||
      getAttribute(attrs, "data-href") ||
      getAttribute(attrs, "data-url");

    const url = absoluteUrl(rawUrl, baseUrl);

    if (
      !title ||
      !url ||
      !isLikelyWorkUrl(url, baseUrl)
    ) {
      continue;
    }

    const key = url.replace(/#.*$/, "");

    if (seen.has(key)) continue;

    seen.add(key);

    results.push({
      title,
      url
    });
  }

  // JSON response fallback.
  if (!results.length) {
    try {
      const data = JSON.parse(source);
      const visited = new Set();

      function walk(value, depth) {
        if (
          !value ||
          typeof value !== "object" ||
          depth > 8 ||
          visited.has(value)
        ) {
          return;
        }

        visited.add(value);

        if (!Array.isArray(value)) {
          const title =
            value.title ||
            value.name ||
            value.label;

          const raw =
            value.url ||
            value.link ||
            value.href ||
            value.permalink ||
            value.watch_url;

          const url = absoluteUrl(raw, baseUrl);

          if (
            title &&
            url &&
            isLikelyWorkUrl(url, baseUrl)
          ) {
            const key = url.replace(/#.*$/, "");

            if (!seen.has(key)) {
              seen.add(key);

              results.push({
                title: stripTags(title),
                url
              });
            }
          }
        }

        const children = Array.isArray(value)
          ? value
          : Object.values(value);

        for (const child of children) {
          walk(child, depth + 1);
        }
      }

      walk(data, 0);

    } catch (_) {}
  }

  return results;
}

/* =========================================================
   TITLE MATCHING
========================================================= */

function scoreTitle(candidateTitle, targetTitle) {
  const candidate = normalizeTitle(candidateTitle);
  const target = normalizeTitle(targetTitle);

  if (!candidate || !target) return 0;

  if (candidate === target) return 100;

  if (
    candidate.startsWith(target) ||
    target.startsWith(candidate)
  ) {
    return 84;
  }

  const targetWords = target.split(" ").filter(Boolean);

  const candidateWords = new Set(
    candidate.split(" ").filter(Boolean)
  );

  const common = targetWords.filter(
    word => candidateWords.has(word)
  );

  return targetWords.length
    ? (common.length / targetWords.length) * 70
    : 0;
}

function chooseBestResult(results, targetTitles, mediaType, season) {
  const requestedSeason =
    mediaType === "tv" && season != null
      ? Number(season)
      : null;

  const hasExactSeason =
    requestedSeason != null &&
    results.some(item =>
      getSeasonNumber(item.title) === requestedSeason
    );

  let best = null;
  let bestScore = -1;

  for (const result of results) {
    const candidateSeason =
      mediaType === "tv"
        ? getSeasonNumber(result.title)
        : null;

    // Do not resolve another season by mistake.
    if (
      requestedSeason != null &&
      candidateSeason != null &&
      candidateSeason !== requestedSeason
    ) {
      continue;
    }

    if (hasExactSeason && candidateSeason == null) {
      continue;
    }

    let score = 0;

    for (const target of targetTitles) {
      score = Math.max(
        score,
        scoreTitle(result.title, target)
      );
    }

    if (
      requestedSeason != null &&
      candidateSeason === requestedSeason
    ) {
      score += 35;
    }

    if (score > bestScore) {
      best = result;
      bestScore = score;
    }
  }

  return best && bestScore >= 42
    ? Object.assign({}, best, { score: bestScore })
    : null;
}

function buildSearchQueries(titles, mediaType, season) {
  const queries = [];
  const seen = new Set();

  function add(value) {
    const text = String(value || "").trim();
    const key = normalizeTitle(text);

    if (text && key && !seen.has(key)) {
      seen.add(key);
      queries.push(text);
    }
  }

  if (
    mediaType === "tv" &&
    season != null &&
    Number(season) > 0
  ) {
    const number = Number(season);
    const padded = String(number).padStart(2, "0");

    for (const title of titles.slice(0, 3)) {
      add(title + " S" + padded);
    }
  }

  for (const title of titles.slice(0, 12)) {
    add(title);
  }

  return queries;
}

/* =========================================================
   SEARCH FORM DISCOVERY
========================================================= */

/**
 * Read the actual GET search form from the discovered viewing site.
 * Do not assume a specific search route or query parameter.
 */

function buildSearchUrls(domain, title, homepageHtml) {
  const requests = [];
  const seen = new Set();
  const source = String(homepageHtml || "");

  const formRegex =
    /<form\b([^>]*)>([\s\S]*?)<\/form>/gi;

  let formMatch;

  while ((formMatch = formRegex.exec(source)) !== null) {
    const attrs = formMatch[1];
    const body = formMatch[2];

    const method = (
      getAttribute(attrs, "method") || "get"
    ).toLowerCase();

    if (method !== "get") continue;

    const action = absoluteUrl(
      getAttribute(attrs, "action") || "/",
      domain + "/"
    );

    if (!action) continue;

    if (
      getOrigin(action, domain) !==
      getOrigin(domain, domain)
    ) {
      continue;
    }

    const inputRegex =
      /<(?:input|button)\b([^>]*)>/gi;

    let inputMatch;
    const names = [];

    while ((inputMatch = inputRegex.exec(body)) !== null) {
      const inputAttrs = inputMatch[1];

      const name = getAttribute(inputAttrs, "name");

      const type = (
        getAttribute(inputAttrs, "type") || ""
      ).toLowerCase();

      const placeholder = getAttribute(
        inputAttrs,
        "placeholder"
      );

      const aria = getAttribute(
        inputAttrs,
        "aria-label"
      );

      if (!name) continue;

      if (
        type === "hidden" ||
        type === "submit" ||
        type === "button"
      ) {
        continue;
      }

      if (
        type === "search" ||
        /search|بحث|كلمة|عنوان|query|keyword/i.test(
          name + " " + placeholder + " " + aria
        )
      ) {
        names.push(name);
      }
    }

    const uniqueNames = Array.from(new Set(names));

    for (const name of uniqueNames) {
      try {
        const url = new URL(action);

        url.searchParams.set(name, title);

        const value = url.href;

        if (!seen.has(value)) {
          seen.add(value);
          requests.push(value);
        }

      } catch (_) {}
    }
  }

  // Search links may reveal the route when the form is scripted.
  const anchorRegex =
    /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;

  while ((formMatch = anchorRegex.exec(source)) !== null) {
    const label = stripTags(formMatch[2]);

    const href = absoluteUrl(
      getAttribute(formMatch[1], "href"),
      domain + "/"
    );

    if (!href) continue;

    if (
      getOrigin(href, domain) !==
      getOrigin(domain, domain)
    ) {
      continue;
    }

    if (!/(بحث|search)/i.test(label + " " + href)) {
      continue;
    }

    try {
      const url = new URL(href);

      const params = Array.from(
        url.searchParams.keys()
      );

      const key = params.find(item =>
        /^(q|s|query|search|keyword|term)$/i.test(item)
      ) || "q";

      url.searchParams.set(key, title);

      if (!seen.has(url.href)) {
        seen.add(url.href);
        requests.push(url.href);
      }

    } catch (_) {}
  }

  // Compatibility fallbacks only if the real form was not found.
  if (!requests.length) {
    const encoded = encodeURIComponent(title);

    for (const value of [
      domain + "/search?q=" + encoded,
      domain + "/?s=" + encoded,
      domain + "/search?query=" + encoded
    ]) {
      if (!seen.has(value)) {
        seen.add(value);
        requests.push(value);
      }
    }
  }

  return requests;
}

async function getAlooySearchUrls(domain, title) {
  let homepageHtml = "";

  try {
    const home = await withCache(
      "alooy-home:" + domain,
      5 * 60 * 1000,
      () => fetchText(domain + "/")
    );

    homepageHtml = home.text || "";

  } catch (error) {
    console.log(
      "[Z3ter] Could not inspect search form:",
      error.message || String(error)
    );
  }

  return buildSearchUrls(
    domain,
    title,
    homepageHtml
  );
}

async function searchAlooy(title, domain) {
  const cacheKey =
    "alooy-search:" +
    domain +
    ":" +
    normalizeTitle(title);

  return withCache(
    cacheKey,
    3 * 60 * 1000,
    async () => {
      const searchUrls = await getAlooySearchUrls(
        domain,
        title
      );

      for (const url of searchUrls) {
        try {
          const page = await fetchText(url, {
            Referer: domain + "/"
          });

          const results = parseAlooyResults(
            page.text,
            page.url || domain
          );

          console.log(
            "[Z3ter] Alooy search:",
            title,
            "=>",
            results.length
          );

          if (results.length) return results;

        } catch (error) {
          console.log(
            "[Z3ter] Search endpoint failed:",
            url,
            error.message || String(error)
          );
        }
      }

      return [];
    }
  );
}

async function searchAlooyTitles(titles, domain) {
  const groups = await mapLimit(
    titles,
    3,
    async title => {
      try {
        return await searchAlooy(title, domain);
      } catch (error) {
        console.log(
          "[Z3ter] Search failed:",
          title,
          error.message || String(error)
        );

        return [];
      }
    }
  );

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

/* =========================================================
   ELCINEMA ALIASES
========================================================= */

async function getElcinemaAliases(query) {
  const key = "elcinema:" + normalizeTitle(query);

  return withCache(
    key,
    30 * 60 * 1000,
    async () => {
      try {
        const page = await fetchText(
          ELCINEMA_SEARCH + "?q=" + encodeURIComponent(query)
        );

        const aliases = [];
        const seen = new Set();

        const anchorRegex =
          /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;

        let match;

        while ((match = anchorRegex.exec(page.text)) !== null) {
          const url = absoluteUrl(
            getAttribute(match[1], "href"),
            page.url || ELCINEMA_SEARCH
          );

          const title =
            stripTags(match[2]) ||
            getAttribute(match[1], "title");

          if (!url || !title) continue;

          let parsed;

          try {
            parsed = new URL(url);
          } catch (_) {
            continue;
          }

          if (
            !/(^|\.)elcinema\.com$/i.test(parsed.hostname) ||
            !/\/work\/\d+\/?/i.test(parsed.pathname)
          ) {
            continue;
          }

          const normalized = normalizeTitle(title);

          if (
            normalized &&
            !seen.has(normalized)
          ) {
            seen.add(normalized);
            aliases.push(title);

            if (aliases.length >= 8) break;
          }
        }

        return aliases;

      } catch (error) {
        console.log(
          "[Z3ter] elCinema alias lookup failed:",
          error.message || String(error)
        );

        return [];
      }
    }
  );
}

/* =========================================================
   REQUEST ID NORMALIZATION
========================================================= */

function normalizeRequestId(rawId, mediaType, season, episode) {
  const parts = String(
    rawId == null ? "" : rawId
  ).trim().split(":").filter(Boolean);

  if (!parts.length) {
    throw new Error("Empty TMDB ID");
  }

  let id = parts[0];
  let extra = parts.slice(1);

  const prefix = parts[0].toLowerCase();

  let normalizedType = String(
    mediaType || ""
  ).toLowerCase();

  if (
    ["tmdb", "tv", "series", "movie"].includes(prefix) &&
    parts.length > 1
  ) {
    if (prefix === "movie") normalizedType = "movie";

    if (
      prefix === "tv" ||
      prefix === "series"
    ) {
      normalizedType = "tv";
    }

    id = parts[1];
    extra = parts.slice(2);
  }

  if (
    season == null &&
    extra.length >= 1 &&
    /^\d+$/.test(extra[0])
  ) {
    season = Number(extra[0]);
  }

  if (
    episode == null &&
    extra.length >= 2 &&
    /^\d+$/.test(extra[1])
  ) {
    episode = Number(extra[1]);
  }

  if (
    normalizedType === "series" ||
    normalizedType === "show"
  ) {
    normalizedType = "tv";
  }

  if (
    normalizedType !== "movie" &&
    normalizedType !== "tv"
  ) {
    throw new Error(
      "Unsupported media type: " + mediaType
    );
  }

  id = String(id || "").trim();

  if (!id) {
    throw new Error(
      "Missing TMDB ID after normalization"
    );
  }

  if (normalizedType === "tv" && episode != null) {
    episode = Number(episode);
  }

  if (normalizedType === "tv" && season != null) {
    season = Number(season);
  }

  return {
    id,
    mediaType: normalizedType,
    season,
    episode
  };
}

/* =========================================================
   SEASON AND EPISODE SELECTION
========================================================= */

function detectSeasonFromBlock(blockHtml, fallbackSeason) {
  const heading = String(blockHtml || "").match(
    /<[^>]*class\s*=\s*["'][^"']*\bmovie-heading\b[^"']*["'][^>]*>([\s\S]*?)<\/[^>]+>/i
  );

  if (heading) {
    const detected = getSeasonNumber(
      stripTags(heading[1])
    );

    if (detected != null) return detected;
  }

  return fallbackSeason == null
    ? null
    : Number(fallbackSeason);
}

function getEpisodeNumber(label) {
  const text = stripTags(label);

  const patterns = [
    /(?:episode|ep)\s*[-:#]?\s*0*(\d+)/i,
    /(?:الحلقة|الحلقه|حلقة)\s*[-:#]?\s*0*(\d+)/i,
    /^\s*0*(\d+)\s*$/
  ];

  for (const pattern of patterns) {
    const match = text.match(pattern);

    if (match) return Number(match[1]);
  }

  return null;
}

function parseSeasonBlocks(html, requestedSeason) {
  const source = String(html || "");

  const startRegex =
    /<div\b(?=[^>]*\bclass\s*=\s*["'][^"']*\bseason\b[^"']*["'])[^>]*>/gi;

  const starts = [];

  let match;

  while ((match = startRegex.exec(source)) !== null) {
    starts.push(match.index);
  }

  if (!starts.length) {
    return [{
      html: source,
      season: requestedSeason == null
        ? 1
        : Number(requestedSeason)
    }];
  }

  const blocks = [];

  if (starts[0] > 0) {
    const before = source.slice(0, starts[0]);

    if (/<a\b[^>]*\bkey=/i.test(before)) {
      blocks.push({
        html: before,
        season: requestedSeason == null
          ? 1
          : Number(requestedSeason)
      });
    }
  }

  for (let i = 0; i < starts.length; i++) {
    const end =
      i + 1 < starts.length
        ? starts[i + 1]
        : source.length;

    const blockHtml = source.slice(
      starts[i],
      end
    );

    blocks.push({
      html: blockHtml,
      season: detectSeasonFromBlock(
        blockHtml,
        i + 1
      )
    });
  }

  return blocks;
}

async function getEpisodeUrl(seriesUrl, season, episode, domain) {
  if (
    episode == null ||
    !Number.isFinite(Number(episode))
  ) {
    throw new Error(
      "TV request is missing a valid episode number"
    );
  }

  const page = await withCache(
    "series-page:" + seriesUrl,
    CACHE_TTL_MS,
    () => fetchText(seriesUrl, {
      Referer: domain + "/"
    })
  );

  const blocks = parseSeasonBlocks(
    page.text,
    season
  );

  const candidates = [];
  const seenUrls = new Set();

  const anchorRegex =
    /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;

  for (const block of blocks) {
    anchorRegex.lastIndex = 0;

    let match;

    while (
      (match = anchorRegex.exec(block.html)) !== null
    ) {
      const attrs = match[1];

      const label =
        stripTags(match[2]) ||
        getAttribute(attrs, "title") ||
        getAttribute(attrs, "aria-label");

      const rawUrl =
        getAttribute(attrs, "href") ||
        getAttribute(attrs, "data-href");

      const url = absoluteUrl(
        rawUrl,
        page.url || seriesUrl
      );

      const classes = getAttribute(
        attrs,
        "class"
      );

      const episodeNumber = getEpisodeNumber(label);

      // Episode buttons must have their own key.
      // Never substitute the series URL or episode one.
      if (
        !url ||
        !/[?&]key=[^&#]+/i.test(url)
      ) {
        continue;
      }

      if (
        !/(?:^|\s)btn-ep(?:\s|$)/i.test(classes) &&
        episodeNumber == null
      ) {
        continue;
      }

      if (episodeNumber == null) continue;

      if (seenUrls.has(url)) continue;

      seenUrls.add(url);

      candidates.push({
        url,
        label,
        season: block.season,
        episode: episodeNumber
      });
    }
  }

  const wantedEpisode = Number(episode);

  const wantedSeason =
    season == null
      ? null
      : Number(season);

  const episodeMatches = candidates.filter(
    item => item.episode === wantedEpisode
  );

  let selected = null;

  if (wantedSeason != null) {
    const exactSeason = episodeMatches.filter(
      item => item.season === wantedSeason
    );

    if (exactSeason.length === 1) {
      selected = exactSeason[0];

    } else if (exactSeason.length > 1) {
      throw new Error(
        "More than one AlooyTV link matched S" +
        wantedSeason +
        "E" +
        wantedEpisode
      );
    }
  }

  if (
    !selected &&
    episodeMatches.length === 1
  ) {
    if (
      blocks.length === 1 ||
      wantedSeason == null
    ) {
      selected = episodeMatches[0];
    }
  }

  if (!selected) {
    const available = candidates
      .map(item =>
        "S" + item.season + "E" + item.episode
      )
      .slice(0, 20)
      .join(", ");

    throw new Error(
      "AlooyTV episode not found: S" +
      (wantedSeason == null ? "?" : wantedSeason) +
      "E" +
      wantedEpisode +
      ". Found: " +
      (available || "no keyed episode links")
    );
  }

  const sibling = candidates.find(
    item => item.url !== selected.url
  );

  const episodeData = {
    url: selected.url,

    referer: sibling
      ? sibling.url
      : seriesUrl,

    season: selected.season,
    episode: selected.episode
  };

  console.log(
    "[Z3ter] Selected AlooyTV episode:",
    "S" + selected.season + "E" + selected.episode,
    selected.label,
    selected.url,
    "| referer:",
    episodeData.referer
  );

  return episodeData;
}

/* =========================================================
   DIRECT STREAM EXTRACTION
========================================================= */

function isMediaExtension(url) {
  return /\.(?:m3u8|mpd|mp4|mkv|mov|webm)(?:$|[?#])/i.test(
    String(url || "")
  );
}

function isMediaMime(type) {
  return /^(?:video\/|application\/(?:vnd\.apple\.mpegurl|x-mpegurl|dash\+xml))/i.test(
    String(type || "").trim()
  );
}

function isBlockedHost(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();

    return /doubleclick|googlesyndication|googleadservices|facebook|twitter|tiktok|adsystem|popads|adsterra|push-house|onclick|trafficjunky/i.test(
      host
    );

  } catch (_) {
    return true;
  }
}

function collectMediaUrls(html, baseUrl) {
  const source = String(html || "");

  const found = [];
  const seen = new Set();

  function add(rawUrl, mimeType, fromMediaElement) {
    const url = absoluteUrl(rawUrl, baseUrl);

    if (!url || isBlockedHost(url)) return;

    if (
      !isMediaExtension(url) &&
      !fromMediaElement
    ) {
      return;
    }

    if (!seen.has(url)) {
      seen.add(url);

      found.push({
        url,
        mimeType: String(mimeType || "")
      });
    }
  }

  const mediaTagRegex =
    /<(source|video)\b([^>]*)>/gi;

  let match;

  while (
    (match = mediaTagRegex.exec(source)) !== null
  ) {
    const tag = match[1].toLowerCase();
    const attrs = match[2];

    const rawUrl =
      getAttribute(attrs, "src") ||
      getAttribute(attrs, "data-src") ||
      getAttribute(attrs, "data-url") ||
      getAttribute(attrs, "data-file");

    const type = getAttribute(attrs, "type");

    add(
      rawUrl,
      type,
      tag === "video" || isMediaMime(type)
    );
  }

  const normalized = source
    .replace(/\\\//g, "/")
    .replace(/&amp;/gi, "&")
    .replace(/\\u0026/gi, "&")
    .replace(/\\x26/gi, "&");

  const directPattern =
    /https?:\/\/[^"'\\\s<>]+?\.(?:m3u8|mpd|mp4|mkv|mov|webm)(?:\?[^"'\\\s<>]*)?/gi;

  while (
    (match = directPattern.exec(normalized)) !== null
  ) {
    add(match[0], "", false);
  }

  const configPattern =
    /["'](?:file|src|url|source|hls|dash)["']\s*:\s*["']([^"']+\.(?:m3u8|mpd|mp4|mkv|mov|webm)(?:\?[^"']*)?)["']/gi;

  while (
    (match = configPattern.exec(normalized)) !== null
  ) {
    add(match[1], "", false);
  }

  return found;
}

async function extractStreams(pageUrl, domain, pageReferer) {
  const visited = new Set();
  const gathered = [];

  async function inspect(url, depth, referer) {
    if (
      !url ||
      visited.has(url) ||
      depth > 2
    ) {
      return;
    }

    visited.add(url);

    let page;

    try {
      page = await fetchText(url, {
        Referer:
          referer ||
          pageReferer ||
          domain + "/",

        "User-Agent": USER_AGENT,

        "Accept-Language":
          "ar-IQ,ar;q=0.9,en-US;q=0.8,en;q=0.7"
      });

    } catch (error) {
      console.log(
        "[Z3ter] Playback page failed:",
        url,
        error.message || String(error)
      );

      return;
    }

    const finalUrl = page.url || url;

    const media = collectMediaUrls(
      page.text,
      finalUrl
    );

    const videoReferer =
      getOrigin(finalUrl, domain) + "/";

    for (const item of media) {
      gathered.push({
        url: item.url,
        referer: videoReferer || finalUrl
      });
    }

    if (depth >= 2) return;

    const frameRegex =
      /<(?:iframe|embed)\b([^>]*)>/gi;

    const frames = [];

    let match;

    while (
      (match = frameRegex.exec(page.text)) !== null
    ) {
      const raw =
        getAttribute(match[1], "src") ||
        getAttribute(match[1], "data-src");

      const frameUrl = absoluteUrl(
        raw,
        finalUrl
      );

      if (
        !frameUrl ||
        isBlockedHost(frameUrl)
      ) {
        continue;
      }

      if (!frames.includes(frameUrl)) {
        frames.push(frameUrl);
      }
    }

    await mapLimit(
      frames.slice(0, 4),
      2,
      frameUrl =>
        inspect(frameUrl, depth + 1, finalUrl)
    );
  }

  await inspect(
    pageUrl,
    0,
    domain + "/"
  );

  const unique = [];
  const seen = new Set();

  for (const item of gathered) {
    if (!seen.has(item.url)) {
      seen.add(item.url);
      unique.push(item);
    }
  }

  const streams = unique.map(item => {
    const lower = item.url.toLowerCase();

    const quality =
      /2160|4k/.test(lower)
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

    const format =
      /\.m3u8(?:$|[?#])/.test(lower)
        ? "HLS"
        : /\.mpd(?:$|[?#])/.test(lower)
          ? "DASH"
          : /\.mp4(?:$|[?#])/.test(lower)
            ? "MP4"
            : /\.mkv(?:$|[?#])/.test(lower)
              ? "MKV"
              : "Direct";

    return {
      name: PROVIDER_NAME + " - AlooyTV",

      title:
        "AlooyTV | " +
        quality +
        " | " +
        format,

      url: item.url,

      quality,

      headers: {
        Referer:
          item.referer ||
          domain + "/",

        "User-Agent": USER_AGENT
      }
    };
  });

  console.log(
    "[Z3ter] Playback pages inspected:",
    visited.size,
    "| unique media URLs:",
    streams.length
  );

  return streams;
}

/* =========================================================
   NUVIO ENTRY POINT
========================================================= */

async function getStreams(
  tmdbId,
  mediaType,
  season,
  episode
) {
  let stage = "request normalization";

  try {
    const request = normalizeRequestId(
      tmdbId,
      mediaType,
      season,
      episode
    );

    tmdbId = request.id;
    mediaType = request.mediaType;
    season = request.season;
    episode = request.episode;

    console.log("[Z3ter] Request:", {
      id: tmdbId,
      mediaType,

      season:
        season == null
          ? null
          : Number(season),

      episode:
        episode == null
          ? null
          : Number(episode)
    });

    if (
      mediaType === "tv" &&
      episode == null
    ) {
      throw new Error(
        "Nuvio did not provide an episode number"
      );
    }

    stage = "AlooyTV domain discovery";

    let domain = await getAlooyDomain(false);

    stage = "TMDB title lookup";

    const tmdbTitles = await getTmdbTitles(
      tmdbId,
      mediaType
    );

    const searchTitles = tmdbTitles.slice();

    const aliasGroups = await mapLimit(
      tmdbTitles.slice(0, 5),
      3,
      title => getElcinemaAliases(title)
    );

    for (const aliases of aliasGroups) {
      for (const alias of aliases || []) {
        if (searchTitles.length >= 12) break;

        if (
          !searchTitles.some(
            item =>
              normalizeTitle(item) ===
              normalizeTitle(alias)
          )
        ) {
          searchTitles.push(alias);
        }
      }

      if (searchTitles.length >= 12) break;
    }

    stage = "AlooyTV title search";

    const searchQueries = buildSearchQueries(
      searchTitles,
      mediaType,
      season
    );

    let results = await searchAlooyTitles(
      searchQueries,
      domain
    );

    let selected = chooseBestResult(
      results,
      searchTitles,
      mediaType,
      season
    );

    // Refresh the official landing page if no result was found.
    if (!selected) {
      try {
        const refreshed = await getAlooyDomain(true);

        if (
          refreshed &&
          refreshed !== domain
        ) {
          domain = refreshed;

          results = await searchAlooyTitles(
            searchQueries,
            domain
          );

          selected = chooseBestResult(
            results,
            searchTitles,
            mediaType,
            season
          );
        }

      } catch (error) {
        console.log(
          "[Z3ter] Domain refresh failed:",
          error.message || String(error)
        );
      }
    }

    if (!selected) {
      console.log(
        "[Z3ter] No matching title found. Results:",
        results.length
      );

      return [];
    }

    console.log(
      "[Z3ter] Selected AlooyTV title:",
      selected.title,
      "| score:",
      selected.score,
      "| season:",
      getSeasonNumber(selected.title),
      "| url:",
      selected.url
    );

    let playbackPage = selected.url;
    let playbackReferer = selected.url;

    if (mediaType === "tv") {
      stage = "season/episode selection";

      const episodeData = await getEpisodeUrl(
        selected.url,
        season,
        episode,
        domain
      );

      playbackPage = episodeData.url;
      playbackReferer = episodeData.referer;
    }

    stage = "stream extraction";

    const streams = await extractStreams(
      playbackPage,
      domain,
      playbackReferer
    );

    console.log(
      "[Z3ter] Completed at",
      stage,
      "| stream count:",
      streams.length
    );

    return streams;

  } catch (error) {
    console.error(
      "[Z3ter] Failed at stage:",
      stage,
      "| Error:",
      error && error.message
        ? error.message
        : String(error)
    );

    return [];
  }
}

module.exports = {
  getStreams
};
