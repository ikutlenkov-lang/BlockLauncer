const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, authorization, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SEARCH_QUERY = `query getSearch($query: String, $limit: Int, $searchSessionId: String) {
  quickSearch(query: $query, limit: $limit, searchSessionId: $searchSessionId) {
    searchSessionId
    content {
      __typename
      ... on Track {
        id
        availability
        title
        artistTemplate
        artistNames
        release {
          image { src palette paletteBottom }
        }
      }
      ... on Artist {
        id
        title
        image { src palette paletteBottom }
        profile { id }
      }
      ... on Release {
        id
        availability
        title
        artistTemplate
        artistNames
        date
        image { src palette paletteBottom }
      }
      ... on Playlist {
        id
        isPublic
        title
        image { src palette paletteBottom }
        description
      }
    }
  }
}`;

const STREAM_QUERY = `query getStream($ids: [ID!]!) {
  mediaContents(ids: $ids) {
    __typename
    ... on Track {
      stream { expire expireDelta mid }
    }
  }
}`;

let cachedToken = "";
let tokenExpiresAt = 0;
const rateBuckets = new Map();
const searchCache = new Map();

function reply(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function allowedKeys() {
  const keys = new Set();
  // This is the project's public publishable key already exposed to the BLOCK client.
  keys.add("sb_publishable_oCI1Z4lbDn6c98DXiEy7WA_xvsHxQdE");
  const legacy = Deno.env.get("SUPABASE_ANON_KEY");
  if (legacy) keys.add(legacy);
  const single = Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (single) keys.add(single);
  const raw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      for (const value of Object.values(parsed || {})) if (typeof value === "string") keys.add(value);
    } catch {}
  }
  return keys;
}

function rateAllowed(req) {
  const ip = req.headers.get("cf-connecting-ip") ||
    (req.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim() || "unknown";
  const now = Date.now();
  if (rateBuckets.size > 1500) {
    for (const [key, value] of rateBuckets) if (now - value.started > 120000) rateBuckets.delete(key);
  }
  let bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.started >= 60000) {
    bucket = { started: now, count: 0 };
    rateBuckets.set(ip, bucket);
  }
  bucket.count++;
  return bucket.count <= 16;
}

async function getToken() {
  if (cachedToken && Date.now() < tokenExpiresAt) return cachedToken;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  try {
    const response = await fetch("https://zvuk.com/api/tiny/profile", {
      headers: {
        Accept: "application/json, text/plain, */*",
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
        Origin: "https://zvuk.com",
        Referer: "https://zvuk.com/",
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      const preview = (await response.text().catch(() => "")).slice(0, 220);
      console.error("[BLOCK MUSIC] Zvuk guest endpoint rejected", {
        status: response.status,
        contentType: response.headers.get("content-type") || "",
        bodyPreview: preview.replace(/\\s+/g, " "),
      });
      throw new Error("Сервер Звука отклонил гостевой запрос (HTTP " + response.status + ").");
    }
    const payload = await response.json();
    const token = payload?.result?.token;
    if (typeof token !== "string" || token.length < 10) throw new Error("Звук не выдал гостевой токен.");
    cachedToken = token;
    tokenExpiresAt = Date.now() + 20 * 60 * 1000;
    return cachedToken;
  } finally {
    clearTimeout(timer);
  }
}

async function graphQL(operationName, query, variables) {
  const token = await getToken();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch("https://zvuk.com/api/v1/graphql", {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Auth-Token": token,
        Origin: "https://zvuk.com",
        Referer: "https://zvuk.com/",
        "User-Agent": "Mozilla/5.0 BLOCK-MUSIC/1.0",
      },
      body: JSON.stringify({ operationName, variables, query }),
      signal: controller.signal,
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error("Каталог Звука ответил ошибкой " + response.status + ".");
    if (body?.errors?.length) {
      const message = String(body.errors[0]?.message || "");
      throw new Error(message.slice(0, 180) || "Ошибка запроса к каталогу Звука.");
    }
    if (!body?.data) throw new Error("Каталог Звука вернул пустой ответ.");
    return body.data;
  } finally {
    clearTimeout(timer);
  }
}

function safeImage(value) {
  if (typeof value !== "string" || !value) return "";
  try {
    const url = new URL(value.startsWith("//") ? "https:" + value : value, "https://zvuk.com");
    return url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

function cleanTrack(item) {
  const image = safeImage(item?.release?.image?.src || item?.image?.src || "");
  return {
    id: String(item?.id || ""),
    title: String(item?.title || "Без названия").slice(0, 180),
    artist: Array.isArray(item?.artistNames) ? item.artistNames.join(", ").slice(0, 180) :
      String(item?.artistTemplate || "Неизвестный исполнитель").slice(0, 180),
    artwork: image,
    availability: item?.availability ?? null,
    source: "Звук",
  };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const suppliedKey = req.headers.get("apikey") || "";
  const keys = allowedKeys();
  if (!suppliedKey || !keys.has(suppliedKey)) return reply({ error: "Ключ проекта не принят." }, 401);
  if (!rateAllowed(req)) return reply({ error: "Слишком много запросов. Подожди минуту и попробуй снова." }, 429);

  let payload;
  try { payload = await req.json(); } catch { return reply({ error: "Некорректный JSON." }, 400); }

  const action = String(payload?.action || "");
  console.info("[BLOCK MUSIC] request accepted", action === "search" ? "search" : action === "stream" ? "stream" : "other");
  let stage = "request";
  try {
    if (action === "search") {
      const query = String(payload?.query || "").trim().slice(0, 100);
      if (query.length < 2) return reply({ error: "Введи название песни или исполнителя." }, 400);
      const limit = Math.max(1, Math.min(30, Number(payload?.limit) || 24));
      const cacheKey = query.toLowerCase() + "|" + limit;
      const cached = searchCache.get(cacheKey);
      if (cached && Date.now() - cached.time < 90000) return reply({ ok: true, tracks: cached.tracks, cached: true });
      stage = "Zvuk guest token / search API";
      const data = await graphQL("getSearch", SEARCH_QUERY, { query, limit });
      const content = data?.quickSearch?.content;
      const tracks = (Array.isArray(content) ? content : [])
        .filter(item => item?.__typename === "Track" && item?.id)
        .map(cleanTrack)
        .filter(item => item.id);
      searchCache.set(cacheKey, { time: Date.now(), tracks });
      if (searchCache.size > 100) {
        const firstKey = searchCache.keys().next().value;
        if (firstKey) searchCache.delete(firstKey);
      }
      return reply({ ok: true, tracks, total: tracks.length });
    }

    if (action === "stream") {
      const trackId = String(payload?.trackId || "").trim();
      if (!/^\d{1,20}$/.test(trackId)) return reply({ error: "Некорректный номер трека." }, 400);
      stage = "Zvuk guest token / stream API";
      const data = await graphQL("getStream", STREAM_QUERY, { ids: [trackId] });
      const item = Array.isArray(data?.mediaContents) ? data.mediaContents[0] : null;
      const streamUrl = item?.stream?.mid;
      if (typeof streamUrl !== "string" || !streamUrl) {
        return reply({ error: "Для этой композиции Звук не предоставил гостевой аудиопоток. Возможно, требуется доступ по правилам сервиса." }, 403);
      }
      let parsed;
      try { parsed = new URL(streamUrl); } catch { return reply({ error: "Звук вернул некорректный аудиопоток." }, 502); }
      if (parsed.protocol !== "https:") return reply({ error: "Небезопасный адрес аудиопотока." }, 502);
      return reply({ ok: true, url: parsed.href, quality: "mid" });
    }

    return reply({ error: "Неизвестное действие." }, 400);
  } catch (error) {
    console.error("[BLOCK MUSIC] upstream request failed", { stage, name: error?.name || "Error", message: String(error?.message || "").slice(0, 180) });
    const message = error?.name === "AbortError" ?
      "Каталог Звука не ответил вовремя. Попробуй ещё раз." :
      String(error?.message || "Не удалось связаться с каталогом Звука.").slice(0, 240);
    return reply({ error: message }, 502);
  }
});