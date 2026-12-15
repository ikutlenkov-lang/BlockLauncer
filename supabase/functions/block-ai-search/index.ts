const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const DEFAULT_SEARXNG_INSTANCES = [
  // Public instances currently listed as online by searx.space.
  "https://searx.ononoki.org",
  "https://www.isci.si",
  "https://search.utilibre.org",
  "https://libresearch.space",
  "https://search.inetol.net",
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
  const stop = new Set("что кто где когда почему зачем как это этот эта эти или для при про над под между мне меня тебя тебе ты вы они оно она он есть был была быть будут можно нужно надо такой такая такое такие очень просто пожалуйста расскажи расскажите объясни объяснить покажи найди найди мне поиск интернете поиграть играть сыграть играй запустить включить открыть хочу подскажи скажи internet the and for with from this that into about how what why who where when principle principles work works working device devices explain tell me about please today now current latest".split(" "));
  const generic = new Set("принцип принципы работа работы работает устройство устроен устроена устроены суть смысл вопрос ответ тема информацию информация расскажи объясни узнать изучить изучения основа основы".split(" "));
  const normalized = cleanText(value, 5000).toLowerCase().replace(/ё/g, "е")
    // Preserve the GTA installment: GTA 6 must not collapse into generic GTA.
    .replace(/\b(?:гта|gta)\s*6\b/gi, "grand theft auto vi")
    .replace(/\b(?:гта|gta)\s*5\b/gi, "grand theft auto v")
    .replace(/\b(?:гта|gta)\s*4\b/gi, "grand theft auto iv")
    .replace(/\b(?:гта|gta)\b/gi, "grand theft auto");
  const words = normalized.match(/[a-zа-я0-9]{3,}/g) || [];
  const romanInstallments = normalized.match(/\b(?:vi|iv|v|ii)\b/g) || [];
  return [...new Set([...words, ...romanInstallments])]
    .filter(word => !stop.has(word) && !generic.has(word));
}

function termMatches(queryTerm, candidate) {
  if (queryTerm === candidate) return true;
  return queryTerm.length >= 5 && candidate.length >= 5 &&
    (queryTerm.slice(0, 5) === candidate.slice(0, 5));
}

function filterRelevantResults(query, results) {
  const wanted = queryTokens(query);
  if (!wanted.length) return [];

  const asksForNews = /новост|событи|что произошло|что случилось|сводка дня|последние события/i.test(query);
  const broadNewsTitle = /новост|событи[яй]|происшеств|политик[аи]|дайджест/i;

  return results.map((item, index) => {
    const titleWords = queryTokens(item.title);
    const snippetWords = queryTokens(item.snippet);
    const titleMatches = wanted.filter(term => titleWords.some(word => termMatches(term, word))).length;
    const snippetMatches = wanted.filter(term => snippetWords.some(word => termMatches(term, word))).length;
    const totalMatches = wanted.filter(term =>
      titleWords.some(word => termMatches(term, word)) ||
      snippetWords.some(word => termMatches(term, word))
    ).length;

    // Require the requested subject to appear in the title; snippet-only
    // matches can pull in unrelated pages.
    if (titleMatches === 0) return null;
    if (totalMatches === 0) return null;
    if (wanted.length >= 3 && totalMatches < 2) return null;
    if (!asksForNews && broadNewsTitle.test(item.title) && titleMatches === 0) return null;

    return {
      ...item,
      _relevance: titleMatches * 4 + snippetMatches * 2 + totalMatches + (/(?:^|\.)(?:rockstargames|playstation|xbox|microsoft|nintendo|steampowered|ea|ubisoft|epicgames|take2games)\.com$/i.test(item.domain || "") ? 4 : 0),
      _position: index,
    };
  }).filter(Boolean)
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
  // English official pages are still useful evidence for Russian questions.
  // Reject other Cyrillic languages, but accept Latin-script source material.
  return words.some(word => commonRussian.has(word)) || !/[а-яё]/i.test(snippet);
}


function htmlToReadableText(html) {
  const source = String(html || "").slice(0, 420000);
  const toText = (value) => value
    .replace(/<(script|style|svg|nav|footer|header|aside|form|noscript|iframe|template|button|input|select|textarea)\b[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\s*br\b[^>]*>/gi, ". ")
    .replace(/<\/(?:p|li|h[1-6]|section|article|div|tr|blockquote)>/gi, ". ")
    .replace(/<[^>]+>/g, " ");
  const candidates = [];
  for (const pattern of [
    /<article\b[^>]*>([\s\S]*?)<\/article>/gi,
    /<main\b[^>]*>([\s\S]*?)<\/main>/gi,
    /<div\b[^>]*(?:itemprop=["']articleBody["']|class=["'][^"']*(?:article-body|post-content|entry-content)[^"']*["'])[^>]*>([\s\S]*?)<\/div>/gi,
  ]) {
    for (const match of source.matchAll(pattern)) {
      const text = cleanText(toText(match[1]), 6500);
      if (text.length > 250) candidates.push(text);
      if (candidates.length >= 8) break;
    }
  }
  const best = candidates.sort((a, b) => b.length - a.length)[0] || "";
  const fallback = cleanText(toText(source), 6500);
  const text = best.length >= 250 ? best : fallback;
  return text.length >= 160 ? text : "";
}

async function readSearchPage(item) {
  const safeUrl = safePublicResultUrl(item?.url, "https://example.com");
  if (!safeUrl) return "";
  const parsed = new URL(safeUrl);
  if (parsed.protocol !== "https:" || (parsed.port && parsed.port !== "443")) return "";
  if (parsed.hostname.endsWith(".onion") || parsed.hostname.endsWith(".arpa") ||
      parsed.hostname.endsWith(".home") || parsed.hostname.endsWith(".lan")) return "";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4200);
  try {
    const response = await fetch(safeUrl, {
      method: "GET",
      redirect: "error",
      signal: controller.signal,
      headers: { "Accept": "text/html,application/xhtml+xml,text/plain;q=0.8" },
    });
    if (!response.ok) return "";
    const contentType = response.headers.get("content-type") || "";
    if (!/(?:text\/html|application\/xhtml\+xml|text\/plain)/i.test(contentType)) return "";
    const contentLength = Number(response.headers.get("content-length") || "0");
    if (contentLength > 420000) return "";

    const reader = response.body?.getReader();
    let raw = "";
    if (reader) {
      const limit = 360000;
      const chunks = [];
      let total = 0;
      while (total < limit) {
        const part = await reader.read();
        if (part.done) break;
        const bytes = part.value instanceof Uint8Array ? part.value : new Uint8Array(part.value);
        const slice = bytes.subarray(0, Math.min(bytes.length, limit - total));
        if (slice.length === 0) break;
        chunks.push(slice);
        total += slice.length;
        if (slice.length < bytes.length) break;
      }
      try { await reader.cancel(); } catch {}
      const joined = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.length; }
      raw = new TextDecoder("utf-8").decode(joined);
    } else {
      raw = (await response.text()).slice(0, 360000);
    }
    return contentType.includes("text/plain") ? cleanText(raw, 6500) : htmlToReadableText(raw);
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

function makeExtractiveSummary(query, results) {
  const wanted = queryTokens(query);
  const primary = wanted.filter(word => word.length >= 4);
  const asksOpenNow = /(?:какие|какой|где|список).{0,50}(?:магазин|магазины|магазинов).{0,50}(?:открыт|работа)|(?:открыт|работа).{0,50}(?:магазин|магазины|магазинов)|сейчас.{0,40}(?:открыт|работа)/i.test(query);
  const asksForList = /какие|список|перечисли|назови|найди/i.test(query);
  const candidates = [];

  for (let index = 0; index < results.length; index++) {
    const result = results[index];
    // Use the readable page when available, but don't throw away a useful
    // search snippet just because a site blocks automated page reading.
    const evidence = cleanText(result.pageText || result.snippet, 5000);
    if (!evidence || !looksLikeRequestedLanguage(query, evidence)) continue;

    const resultWords = queryTokens(result.title + " " + evidence);
    const relevance = primary.filter(term => resultWords.some(word => termMatches(term, word))).length;
    const titleWords = queryTokens(result.title);
    const titleSubjectMatches = primary.filter(term => titleWords.some(word => termMatches(term, word))).length;
    if (primary.length && relevance === 0) continue;
    if (primary.length && titleSubjectMatches === 0) continue;

    const sentences = evidence
      .split(/(?<=[.!?])\s+|\s*[•|]\s*|\s+(?=\d{1,2}[:.]\d{2})/)
      .map(value => cleanText(value, 360))
      .filter(value => value.length >= 24 && value.length <= 360 && looksLikeRequestedLanguage(query, value));

    const scored = [];
    for (const sentence of sentences) {
      const words = queryTokens(sentence);
      const hits = wanted.filter(term => words.some(word => termMatches(term, word))).length;
      const hoursSignal = /(?:открыт|закрыт|работа|режим|график|ежедневно|круглосуточно|\d{1,2}[:.]\d{2}|\d{1,2}\s*(?:до|-)\s*\d{1,2})/i.test(sentence);
      if (hits === 0 && !(asksOpenNow && hoursSignal)) continue;
      scored.push({ text: sentence, score: hits * 2 + (hoursSignal && asksOpenNow ? 5 : 0) });
    }

    scored.sort((a, b) => b.score - a.score);
    const chosen = [];
    for (const item of scored) {
      if (chosen.some(existing => existing.text === item.text)) continue;
      chosen.push(item);
      if (chosen.length >= 2) break;
    }

    if (chosen.length) candidates.push({
      title: cleanText(result.title, 120),
      text: chosen.map(item => item.text),
      index,
      score: chosen.reduce((sum, item) => sum + item.score, 0) + relevance,
    });
  }

  const selected = [];
  for (const item of candidates.sort((a, b) => b.score - a.score || a.index - b.index)) {
    selected.push(item);
    if (selected.length >= 4) break;
  }

  if (!selected.length) {
    // Even if pages could not be read, make use of short descriptions returned
    // by the search engine rather than returning an empty result.
    const snippets = results
      .filter(item => item.snippet && looksLikeRequestedLanguage(query, item.snippet))
      .slice(0, 3)
      .map(item => cleanText(item.snippet, 260))
      .filter(Boolean);
    if (snippets.length) {
      return snippets.join(" ") + " Если хочешь, уточни вопрос — я разберу именно эту часть подробнее.";
    }
    return "Пока не удалось найти достаточно точной информации по этой теме. Добавь название или одну важную подробность — так я не перепутаю её с чем-то похожим.";
  }

  const lines = selected.map(item => {
    const name = item.title
      .replace(/\s*[|—-]\s*[^|—-]{1,60}$/, "")
      .replace(/\s+/g, " ")
      .trim();
    const facts = item.text.join(" ");
    return name && !facts.toLowerCase().includes(name.toLowerCase())
      ? name + ": " + facts
      : facts;
  });

  const answer = lines.join("\n\n");
  const sourceNames = [...new Set(selected.map(item => item.domain).filter(Boolean))];
  const sourceNote = sourceNames.length ? "\n\nСверил материалы с сайтов: " + sourceNames.join(", ") + "." : "";
  if (asksOpenNow) {
    return answer + sourceNote + "\n\nУчти: опубликованный график может отличаться от фактической работы прямо сейчас.";
  }
  return answer + sourceNote;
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
  // Many public instances disable JSON output. Their normal /search response
  // is HTML, so the HTML fallback must omit the "format" parameter entirely.
  for (const format of ["json", "html"]) {
    const url = new URL("/search", base);
    url.searchParams.set("q", query);
    url.searchParams.set("categories", "general");
    url.searchParams.set("language", "ru-RU");
    url.searchParams.set("safesearch", "1");
    if (format === "json") url.searchParams.set("format", "json");

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1400);
    try {
      const response = await fetch(url, {
        method: "GET",
        redirect: "error",
        signal: controller.signal,
        headers: {
          "Accept": format === "json" ? "application/json" : "text/html",
          "User-Agent": "BLOCK-AI-Search/1.1",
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
      // Try the default HTML response or the next public SearXNG instance.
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

  const originalQuestion = cleanText(payload?.originalQuestion ?? payload?.query, 280);
  const topic = cleanText(payload?.topic, 280);
  // Keep short follow-ups attached to the last explicit topic (e.g. "дай инструкцию" + "GTA 6 on PC").
  const query = cleanText(topic ? `${topic} ${originalQuestion}` : (payload?.query ?? originalQuestion), 620);
  if (query.length < 2) return json({ error: "Напиши тему для поиска" }, 400);
  if (isRestrictedQuery(query)) {
    return json({ error: "Этот поиск недоступен. Я могу помочь с безопасным, общим объяснением темы без инструкций и ссылок на опасные материалы." }, 403);
  }
  if (isPersonalQuery(query)) {
    return json({ error: "BLOCK AI не отправляет личные данные и секреты во внешний поисковик." }, 400);
  }

  const instances = validSearxInstances();
  const simplifiedQuery = queryTokens(query).join(" ");
  const isDefinitionQuestion = /что такое|кто такой|кто такая|что значит|определение|объясни|расскажи про/i.test(query);
  const compactQuery = queryTokens(query).slice(0, 5).join(" ");
  const queryVariants = [...new Set([
    query,
    simplifiedQuery,
    compactQuery,
    ...(isDefinitionQuestion && simplifiedQuery ? [simplifiedQuery + " что это такое"] : []),
  ].filter(Boolean))];

  // Search in parallel across up to four independent SearXNG instances.
  // Every instance gets the original question; this prevents one fast server
  // from monopolizing all results and makes cross-checking more reliable.
  const searchGroups = await Promise.all(instances.slice(0, 4).map(async (base, index) => {
    const variants = index === 0 ? queryVariants.slice(0, 2) : [query];
    const foundGroups = await Promise.all(variants.map(variant => fetchSearx(base, variant)));
    return foundGroups.flatMap(found => filterRelevantResults(query, found));
  }));
  const collected = searchGroups.flat();
  const results = collected
    .filter((item, index, all) => all.findIndex(other => other.url === item.url) === index);
  if (!results.length) {
    return json({
      ok: true,
      engine: "SearXNG",
      searchedAt: new Date().toISOString(),
      pagesRead: 0,
      summary: "Пока не удалось найти материалы именно по этой теме. Добавь название игры, предмета или сервиса, о котором спрашиваешь.",
      results: [],
    });
  }

  const unique = [];
  const seenUrls = new Set();
  const seenDomains = new Set();
  // First take one strong result per domain, then fill any remaining slots.
  for (const item of results) {
    const domain = String(item.domain || "").toLowerCase();
    if (seenUrls.has(item.url) || !domain || seenDomains.has(domain)) continue;
    seenUrls.add(item.url);
    seenDomains.add(domain);
    unique.push(item);
    if (unique.length >= 4) break;
  }
  for (const item of results) {
    if (seenUrls.has(item.url)) continue;
    seenUrls.add(item.url);
    unique.push(item);
    if (unique.length >= 6) break;
  }

  const enriched = await Promise.all(unique.slice(0, 4).map(async item => ({
    ...item,
    pageText: await readSearchPage(item),
  })));
  const pageByUrl = new Map(enriched.map(item => [item.url, item.pageText]));
  const summaryResults = unique.map(item => ({ ...item, pageText: pageByUrl.get(item.url) || "" }));

  return json({
    ok: true,
    engine: "SearXNG",
    searchedAt: new Date().toISOString(),
    pagesRead: enriched.filter(item => item.pageText.length >= 160).length,
    summary: makeExtractiveSummary(query, summaryResults),
    results: unique,
  });
});
