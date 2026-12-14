const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DEFAULT_SEARXNG_INSTANCES = [
  "https://www.isci.si",
  "https://searx.ononoki.org",
];

const rateBuckets = new Map();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function cleanText(value, maxLength = 700) {
  return String(value ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(0x10ffff, Number(n) || 32)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Math.min(0x10ffff, parseInt(n, 16) || 32)))
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function safePublicResultUrl(raw, base) {
  try {
    const url = new URL(String(raw || ""), base);
    if (!["https:", "http:"].includes(url.protocol)) return null;
    if (url.username || url.password) return null;
    const host = url.hostname.toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ||
        host.endsWith(".internal") || host.endsWith(".test") || host.endsWith(".invalid")) return null;
    // Do not expose local/private IPv4 or IPv6 addresses as source links.
    if (host.includes(":")) return null;
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
      const p = host.split(".").map(Number);
      if (p.some(n => n < 0 || n > 255) || p[0] === 10 || p[0] === 127 ||
          p[0] === 0 || p[0] >= 224 || (p[0] === 169 && p[1] === 254) ||
          (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
          (p[0] === 192 && p[1] === 168)) return null;
    }
    url.hash = "";
    return url.href.slice(0, 1200);
  } catch {
    return null;
  }
}

function parseJsonResults(data, base) {
  const input = Array.isArray(data?.results) ? data.results : [];
  return input.map(item => {
    const url = safePublicResultUrl(item?.url, base);
    const title = cleanText(item?.title, 180);
    let snippet = cleanText(item?.content ?? item?.snippet ?? item?.description, 650);
    if (/this site did not provide any description|no description available|описание не предоставлено/i.test(snippet)) snippet = "";
    if (!url || !title) return null;
    let domain = "";
    try { domain = new URL(url).hostname.replace(/^www\./, ""); } catch {}
    return {
      title,
      url,
      domain,
      snippet,
      published: cleanText(item?.publishedDate ?? item?.published_date ?? "", 40),
    };
  }).filter(Boolean);
}

function parseHtmlResults(html, base) {
  const blocks = [...String(html || "").matchAll(/<article\b[^>]*class=["'][^"']*\bresult\b[^"']*["'][^>]*>([\s\S]*?)<\/article>/gi)]
    .map(match => match[1]);
  const results = [];
  for (const block of blocks) {
    const anchor = block.match(/<h[1-6][^>]*>\s*<a[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!anchor) continue;
    const url = safePublicResultUrl(anchor[1], base);
    const title = cleanText(anchor[2], 180);
    const contentMatch = block.match(/<p[^>]*class=["'][^"']*(?:content|snippet)[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
    let snippet = cleanText(contentMatch?.[1] ?? "", 650);
    if (/this site did not provide any description|no description available|описание не предоставлено/i.test(snippet)) snippet = "";
    if (!url || !title) continue;
    let domain = "";
    try { domain = new URL(url).hostname.replace(/^www\./, ""); } catch {}
    results.push({ title, url, domain, snippet, published: "" });
    if (results.length >= 8) break;
  }
  return results;
}

function queryTokens(value) {
  const stop = new Set("что кто где когда почему зачем как это этот эта эти или для при про над под между мне меня тебя тебе ты вы они оно она он есть был была быть будут можно нужно надо такой такая такое такие очень просто пожалуйста расскажи расскажите объясни объяснить покажи найди найди мне поиск интернете internet the and for with from this that into about how what why who where when principle principles work works working device devices explain tell me about please today now current latest".split(" "));
  const generic = new Set("принцип принципы работа работы работает устройство устроен устроена устроены суть смысл вопрос ответ тема информацию информация расскажи объясни узнать изучить изучения основа основы".split(" "));
  return [...new Set(cleanText(value, 500).toLowerCase().replace(/ё/g, "е").match(/[a-zа-я0-9]{3,}/g) || [])]
    .filter(word => !stop.has(word) && !generic.has(word));
}

function termMatches(queryTerm, candidate) {
  if (queryTerm === candidate) return true;
  return queryTerm.length >= 5 && candidate.length >= 5 &&
    (queryTerm.slice(0, 5) === candidate.slice(0, 5));
}

function filterRelevantResults(query, results) {
  const wanted = queryTokens(query);
  if (!wanted.length) return results;
  return results.map((item, index) => {
    const found = queryTokens(item.title + " " + item.snippet);
    const matches = wanted.filter(term => found.some(word => termMatches(term, word))).length;
    return { ...item, _relevance: matches, _position: index };
  }).filter(item => item._relevance > 0)
    .sort((a, b) => b._relevance - a._relevance || a._position - b._position)
    .map(({ _relevance, _position, ...item }) => item);
}

function looksLikeRequestedLanguage(query, text) {
  const source = String(query || "");
  const snippet = String(text || "");
  const hasCyrillic = /[а-яё]/i.test(source);
  if (!hasCyrillic) return true;
  // Ignore non-Russian Cyrillic snippets (for example, Sakha-language pages)
  // rather than presenting them as a Russian-language explanation.
  if (/[үөһҥђћљњќџѓѕј]/i.test(snippet)) return false;
  const commonRussian = new Set("и в во не на я мы вы они оно это эта эти тот та те что как для при из по к с от до за но а или если уже также можно нужно есть был была были будет которые который которая которые их его ее неё чем о об".split(" "));
  const words = snippet.toLowerCase().replace(/ё/g, "е").match(/[а-я]{2,}/g) || [];
  return words.some(word => commonRussian.has(word));
}

function makeExtractiveSummary(query, results) {
  const wanted = queryTokens(query);
  const primary = wanted.filter(word => word.length >= 4);
  const candidates = [];
  for (let index = 0; index < results.length; index++) {
    const result = results[index];
    const resultWords = queryTokens(result.title + " " + result.snippet);
    const relevance = primary.filter(term => resultWords.some(word => termMatches(term, word))).length;
    if (primary.length && relevance === 0) continue;
    if (result.snippet && !looksLikeRequestedLanguage(query, result.snippet)) continue;
    const sentences = cleanText(result.snippet, 650)
      .split(/(?<=[.!?])\s+|\s*[•|]\s*/)
      .map(value => value.trim())
      .filter(value => value.length >= 35 && looksLikeRequestedLanguage(query, value));
    let best = "";
    let bestScore = -1;
    for (const sentence of sentences) {
      const words = queryTokens(sentence);
      let hits = 0;
      for (const term of wanted) {
        if (words.some(word => termMatches(term, word))) hits++;
      }
      // Only summarize an excerpt when the excerpt itself contains a query-specific term.
      // Matching only the page title is not enough to claim that its description answers the query.
      if (hits === 0) continue;
      const score = hits + relevance * 0.2 + Math.min(sentence.length, 220) / 1000;
      if (score > bestScore) { best = sentence; bestScore = score; }
    }
    if (best) candidates.push({ text: cleanText(best, 230), domain: result.domain, index, score: bestScore });
  }

  const selected = [];
  const domains = new Set();
  for (const item of candidates.sort((a, b) => b.score - a.score || a.index - b.index)) {
    if (item.domain && domains.has(item.domain)) continue;
    selected.push(item);
    if (item.domain) domains.add(item.domain);
    if (selected.length >= 3) break;
  }

  if (!selected.length) {
    return "SearXNG нашёл страницы по теме, но поисковая выдача не вернула достаточно содержательных фрагментов, чтобы составить надёжную сводку. Открой источники ниже и проверь подробности на самих сайтах.";
  }

  return "Я просмотрел фрагменты найденных страниц и собрал короткую сводку.\n\n" +
    selected.map((item, index) => (index + 1) + ". " + item.text + (item.domain ? " (" + item.domain + ")" : "")).join("\n\n") +
    "\n\nЭто краткая сводка поисковых фрагментов, а не полноценная проверка каждой статьи. Для деталей открой источники.";
}

function isRestrictedQuery(query) {
  return /(?:оруж(?:ие|ия|ием)|пистолет|винтовк|боеприпас|патрон|гранат|взрывчат|бомб|самодельн.{0,20}взрыв|нож(?:и|а|ом)?|кастет|тазер|электрошок|перцовый баллон|наркот|кокаин|героин|марихуан|каннабис|вейп|сигарет|табак|алкогол|водк|пив[оа]|казино|букмекер|ставк[аи]|рулетк[ауе]|порно|porn|эротическ|суицид|самоубийств|самоповрежден|навредить себе|опасн.{0,16}челлендж)/i.test(query);
}

function isPersonalQuery(query) {
  return /(?:мой пароль|моя пароль|пароль от|код из смс|код подтвержден|номер моей карты|данные карты|мой адрес|мой номер телефона|моя геолокац|мой паспорт|снилс|api.?key|secret key|private key|токен доступа)/i.test(query);
}

function validSearxInstances() {
  const configured = Deno.env.get("SEARXNG_URL") || "";
  const values = [configured, ...DEFAULT_SEARXNG_INSTANCES].filter(Boolean);
  const unique = [];
  for (const value of values) {
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password) continue;
      const base = url.origin;
      if (!unique.includes(base)) unique.push(base);
    } catch {}
  }
  return unique;
}

async function fetchSearx(base, query) {
  for (const format of ["json", "html"]) {
    const url = new URL("/search", base);
    url.searchParams.set("q", query);
    url.searchParams.set("categories", "general");
    url.searchParams.set("language", "ru-RU");
    url.searchParams.set("safesearch", "1");
    url.searchParams.set("format", format);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    try {
      const response = await fetch(url, {
        method: "GET",
        redirect: "error",
        signal: controller.signal,
        headers: {
          "Accept": format === "json" ? "application/json" : "text/html",
          "User-Agent": "BLOCK-AI-Search/1.0",
        },
      });
      if (!response.ok) continue;
      const contentType = response.headers.get("content-type") || "";
      const text = (await response.text()).slice(0, 900000);
      if (format === "json" || contentType.includes("application/json")) {
        try {
          const parsed = JSON.parse(text);
          const results = parseJsonResults(parsed, base);
          if (results.length) return results;
        } catch {}
      }
      const results = parseHtmlResults(text, base);
      if (results.length) return results;
    } catch {
      // Try the next response format or the next public SearXNG instance.
    } finally {
      clearTimeout(timer);
    }
  }
  return [];
}

function getAllowedApiKeys() {
  const keys = new Set();
  const legacy = Deno.env.get("SUPABASE_ANON_KEY");
  if (legacy) keys.add(legacy);
  for (const variable of ["SUPABASE_PUBLISHABLE_KEYS"]) {
    const raw = Deno.env.get(variable);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      for (const value of Object.values(parsed || {})) if (typeof value === "string") keys.add(value);
    } catch {}
  }
  return keys;
}

function checkRateLimit(req) {
  const ip = req.headers.get("cf-connecting-ip") ||
    (req.headers.get("x-forwarded-for") || "unknown").split(",")[0].trim() || "unknown";
  const now = Date.now();
  if (rateBuckets.size > 1200) {
    for (const [key, value] of rateBuckets) if (now - value.started > 120000) rateBuckets.delete(key);
  }
  const bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.started >= 60000) {
    rateBuckets.set(ip, { started: now, count: 1 });
    return true;
  }
  if (bucket.count >= 8) return false;
  bucket.count++;
  return true;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  // This endpoint is intentionally public for the BLOCK website. It checks the
  // project's public publishable key itself; no service-role key is exposed.
  const suppliedKey = req.headers.get("apikey") || "";
  const allowedKeys = getAllowedApiKeys();
  if (!suppliedKey || !allowedKeys.has(suppliedKey)) return json({ error: "Invalid project key" }, 401);

  if (!checkRateLimit(req)) return json({ error: "Слишком много поисковых запросов. Подожди немного и попробуй снова." }, 429);

  const length = Number(req.headers.get("content-length") || "0");
  if (length > 12000) return json({ error: "Запрос слишком большой" }, 413);

  let payload;
  try { payload = await req.json(); }
  catch { return json({ error: "Нужен корректный JSON" }, 400); }

  const query = cleanText(payload?.query, 280);
  if (query.length < 2) return json({ error: "Напиши тему для поиска" }, 400);
  if (isRestrictedQuery(query)) {
    return json({ error: "Этот поиск недоступен. Я могу помочь с безопасным, общим объяснением темы без инструкций и ссылок на опасные материалы." }, 403);
  }
  if (isPersonalQuery(query)) {
    return json({ error: "BLOCK AI не отправляет личные данные и секреты во внешний поисковик." }, 400);
  }

  const instances = validSearxInstances();
  let results = [];
  const simplifiedQuery = queryTokens(query).join(" ");
  for (let instanceIndex = 0; instanceIndex < instances.length; instanceIndex++) {
    const variants = instanceIndex === 0
      ? [...new Set([query, simplifiedQuery].filter(Boolean))]
      : [query];
    for (const variant of variants) {
      const found = await fetchSearx(instances[instanceIndex], variant);
      results = filterRelevantResults(query, found);
      if (results.length) break;
    }
    if (results.length) break;
  }
  if (!results.length) {
    return json({
      ok: false,
      engine: "SearXNG",
      error: "Поиск не нашёл достаточно совпадающих страниц по этой теме. Попробуй уточнить название или сформулировать запрос короче.",
    }, 503);
  }

  const unique = [];
  const seen = new Set();
  for (const item of results) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    unique.push(item);
    if (unique.length >= 6) break;
  }

  return json({
    ok: true,
    engine: "SearXNG",
    searchedAt: new Date().toISOString(),
    summary: makeExtractiveSummary(query, unique),
    results: unique,
  });
});
