const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, authorization, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const TEST_CLIENT_ID = "709fa152"; // Official Jamendo read-API test ID only.
const rateBuckets = new Map<string, { started: number; count: number }>();
const searchCache = new Map<string, { time: number; tracks: any[] }>();
function reply(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });
}
function allowedKeys() {
  const keys = new Set<string>(["sb_publishable_oCI1Z4lbDn6c98DXiEy7WA_xvsHxQdE"]);
  for (const name of ["SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEY"]) {
    const value = Deno.env.get(name); if (value) keys.add(value);
  }
  const raw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  if (raw) try { const parsed = JSON.parse(raw); for (const value of Object.values(parsed || {})) if (typeof value === "string") keys.add(value); } catch {}
  return keys;
}
function rateAllowed(req: Request) {
  const ip = req.headers.get("cf-connecting-ip") || (req.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim() || "unknown";
  const now = Date.now();
  if (rateBuckets.size > 1500) for (const [key, value] of rateBuckets) if (now - value.started > 120000) rateBuckets.delete(key);
  let bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.started >= 60000) { bucket = { started: now, count: 0 }; rateBuckets.set(ip, bucket); }
  bucket.count++; return bucket.count <= 30;
}
function safeHttps(value: unknown) {
  if (typeof value !== "string" || !value) return "";
  try { const url = new URL(value); return url.protocol === "https:" ? url.href : ""; } catch { return ""; }
}
async function jamendoTracks(params: Record<string, string>) {
  // Set JAMENDO_CLIENT_ID as a Supabase function secret after registering a permanent Jamendo app.
  const clientId = Deno.env.get("JAMENDO_CLIENT_ID") || TEST_CLIENT_ID;
  const url = new URL("https://api.jamendo.com/v3.0/tracks/");
  url.searchParams.set("client_id", clientId);
  url.searchParams.set("format", "json");
  url.searchParams.set("audioformat", "mp32");
  url.searchParams.set("imagesize", "300");
  url.searchParams.set("include", "licenses");
  url.searchParams.set("type", "single albumtrack");
  url.searchParams.set("limit", params.limit || "24");
  url.searchParams.set("order", "relevance");
  if (params.search) url.searchParams.set("search", params.search);
  if (params.id) url.searchParams.set("id", params.id);
  const controller = new AbortController(); const timer = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(url, { headers: { Accept: "application/json", "User-Agent": "BLOCK-MUSIC/1.0" }, signal: controller.signal });
    const body = await response.json().catch(() => null);
    if (!response.ok) throw new Error("Jamendo API ответил HTTP " + response.status + ".");
    if (!body || body?.headers?.status !== "success" || !Array.isArray(body?.results)) throw new Error(String(body?.headers?.error_message || "Jamendo вернул некорректный ответ.").slice(0, 180));
    return body.results;
  } finally { clearTimeout(timer); }
}
function normalizeTrack(item: any) {
  return {
    id: String(item?.id || ""),
    title: String(item?.name || "Без названия").slice(0, 180),
    artist: String(item?.artist_name || "Неизвестный исполнитель").slice(0, 180),
    artwork: safeHttps(item?.image || item?.album_image),
    duration: Math.max(0, Number(item?.duration) || 0),
    license: String(item?.license_ccurl || ""),
    audioDownloadAllowed: item?.audiodownload_allowed === true,
    source: "Jamendo",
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
      const limit = Math.max(1, Math.min(30, Number(payload?.limit) || 24));
      const cacheKey = query.toLocaleLowerCase() + "|" + limit;
      const cached = searchCache.get(cacheKey);
      if (cached && Date.now() - cached.time < 90000) return reply({ ok: true, tracks: cached.tracks, cached: true, clientIdMode: Deno.env.get("JAMENDO_CLIENT_ID") ? "configured" : "temporary-test" });
      const results = await jamendoTracks({ search: query, limit: String(limit) });
      const tracks = results.map(normalizeTrack).filter((track: any) => /^\\d{1,20}$/.test(track.id));
      searchCache.set(cacheKey, { time: Date.now(), tracks });
      if (searchCache.size > 100) { const firstKey = searchCache.keys().next().value; if (firstKey) searchCache.delete(firstKey); }
      return reply({ ok: true, tracks, total: tracks.length, clientIdMode: Deno.env.get("JAMENDO_CLIENT_ID") ? "configured" : "temporary-test" });
    }
    if (action === "stream") {
      const trackId = String(payload?.trackId || "").trim();
      if (!/^\\d{1,20}$/.test(trackId)) return reply({ error: "Некорректный номер композиции." }, 400);
      const results = await jamendoTracks({ id: trackId, limit: "1" });
      const streamUrl = safeHttps(results[0]?.audio);
      if (!streamUrl) return reply({ error: "Jamendo не предоставил аудиопоток для этой композиции." }, 403);
      return reply({ ok: true, url: streamUrl, quality: "mp32", source: "Jamendo" });
    }
    return reply({ error: "Неизвестное действие." }, 400);
  } catch (error) {
    console.error("[BLOCK MUSIC] Jamendo request failed", { action, name: (error as any)?.name || "Error", message: String((error as any)?.message || error).slice(0, 220) });
    const message = (error as any)?.name === "AbortError" ? "Jamendo не ответил за 12 секунд. Попробуй ещё раз." : String((error as any)?.message || "Не удалось связаться с Jamendo.").slice(0, 220);
    return reply({ error: message }, 502);
  }
});
