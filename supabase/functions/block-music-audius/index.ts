const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, authorization, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const rateBuckets = new Map<string, { started: number; count: number }>();
const searchCache = new Map<string, { time: number; tracks: any[] }>();

function reply(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}
function allowedKeys() {
  const keys = new Set<string>(["sb_publishable_oCI1Z4lbDn6c98DXiEy7WA_xvsHxQdE"]);
  for (const name of ["SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEY"]) {
    const value = Deno.env.get(name);
    if (value) keys.add(value);
  }
  const raw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  if (raw) try {
    const parsed = JSON.parse(raw);
    for (const value of Object.values(parsed || {})) if (typeof value === "string") keys.add(value);
  } catch {}
  return keys;
}
function rateAllowed(req: Request) {
  const ip = req.headers.get("cf-connecting-ip") || (req.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim() || "unknown";
  const now = Date.now();
  if (rateBuckets.size > 1500) for (const [key, value] of rateBuckets) if (now - value.started > 120000) rateBuckets.delete(key);
  let bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.started >= 60000) {
    bucket = { started: now, count: 0 };
    rateBuckets.set(ip, bucket);
  }
  bucket.count++;
  return bucket.count <= 30;
}
function safeHttps(value: unknown) {
  if (typeof value !== "string" || !value) return "";
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : "";
  } catch { return ""; }
}
async function audiusApi(path: string, params: Record<string, string> = {}) {
  const url = new URL("https://api.audius.co/v1" + path);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  url.searchParams.set("app_name", "BLOCK");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "BLOCK-MUSIC/1.0" },
      signal: controller.signal,
    });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error("Audius API ответил HTTP " + response.status + ".");
    if (!body || !Array.isArray(body.data)) throw new Error("Audius вернул некорректный ответ.");
    return body.data;
  } finally { clearTimeout(timer); }
}
function normalizeTrack(item: any) {
  const artwork = item?.artwork;
  return {
    id: String(item?.id || ""),
    title: String(item?.title || "Без названия").slice(0, 180),
    artist: String(item?.user?.name || item?.artist || "Неизвестный исполнитель").slice(0, 180),
    artwork: safeHttps(typeof artwork === "string" ? artwork : artwork?.["480x480"] || artwork?.["150x150"] || artwork?.["1000x1000"]),
    duration: Math.max(0, Number(item?.duration) || 0),
    license: String(item?.license || ""),
    audioDownloadAllowed: item?.is_downloadable === true,
    source: "Audius",
    permalink: safeHttps(item?.permalink),
  };
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const suppliedKey = req.headers.get("apikey") || "";
  if (!suppliedKey || !allowedKeys().has(suppliedKey)) return reply({ error: "Ключ проекта не принят." }, 401);
  if (!rateAllowed(req)) return reply({ error: "Слишком много запросов. Подожди минуту и попробуй снова." }, 429);
  let payload: any;
  try { payload = await req.json(); } catch { return reply({ error: "Некорректный JSON." }, 400); }
  const action = String(payload?.action || "");
  try {
    if (action === "search") {
      const query = String(payload?.query || "").trim().slice(0, 100);
      if (query.length < 2) return reply({ error: "Введи название песни или исполнителя." }, 400);
      const limit = Math.max(1, Math.min(100, Number(payload?.limit) || 50));
      const offset = Math.max(0, Math.min(10000, Number(payload?.offset) || 0));
      const cacheKey = query.toLocaleLowerCase() + "|" + limit + "|" + offset;
      const cached = searchCache.get(cacheKey);
      if (cached && Date.now() - cached.time < 90000) return reply({ ok: true, tracks: cached.tracks, cached: true });
      const results = await audiusApi("/tracks/search", {
        query,
        limit: String(limit),
        offset: String(offset),
        sort_method: "relevant",
      });
      const tracks = results.map(normalizeTrack).filter((track: any) => /^[a-zA-Z0-9_-]{1,100}$/.test(track.id));
      searchCache.set(cacheKey, { time: Date.now(), tracks });
      if (searchCache.size > 100) {
        const firstKey = searchCache.keys().next().value;
        if (firstKey) searchCache.delete(firstKey);
      }
      return reply({ ok: true, tracks, total: tracks.length, source: "Audius" });
    }
    if (action === "track") {
      const trackId = String(payload?.trackId || "").trim();
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(trackId)) return reply({ error: "Некорректный идентификатор композиции." }, 400);
      const results = await audiusApi("/tracks/" + encodeURIComponent(trackId));
      const track = results.length ? normalizeTrack(results[0]) : null;
      if (!track?.id) return reply({ error: "Композиция не найдена в Audius." }, 404);
      return reply({ ok: true, track, source: "Audius" });
    }
    if (action === "stream") {
      const trackId = String(payload?.trackId || "").trim();
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(trackId)) return reply({ error: "Некорректный идентификатор композиции." }, 400);
      const url = new URL("https://api.audius.co/v1/tracks/" + encodeURIComponent(trackId) + "/stream");
      url.searchParams.set("app_name", "BLOCK");
      return reply({ ok: true, url: url.href, source: "Audius" });
    }
    return reply({ error: "Неизвестное действие." }, 400);
  } catch (error) {
    console.error("[BLOCK MUSIC] Audius request failed", {
      action,
      name: (error as any)?.name || "Error",
      message: String((error as any)?.message || error).slice(0, 220),
    });
    const message = (error as any)?.name === "AbortError"
      ? "Audius не ответил за 12 секунд. Попробуй ещё раз."
      : String((error as any)?.message || "Не удалось связаться с Audius.").slice(0, 220);
    return reply({ error: message }, 502);
  }
});
