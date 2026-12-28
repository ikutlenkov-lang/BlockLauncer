/**
 * Apply SearXNG's supported time filters only when the user states an
 * explicit reporting window. Broad "latest/current" requests stay unfiltered
 * so authoritative evergreen pages are not accidentally hidden.
 */
export function getSearchTimeRange(query: string): "day" | "month" | "year" | null {
  const value = String(query || "").toLowerCase().replace(/ё/g, "е");

  const newsOrEvents = /(?:новост[ьи]|событи[яй]|происшеств|обновлени[яй]|релиз[ыа]?|news|events?|updates?|releases?)/i;
  const dayWindow = /(?:сегодня|за сегодня|за последние 24 часа|за сутки|за последние сутки|today|past 24 hours|last 24 hours)/i;
  const monthWindow = /(?:за последний месяц|за последние 30 дней|за месяц|за последние 4 недели|last month|past month|last 30 days)/i;
  const yearWindow = /(?:за последний год|за последние 12 месяцев|за год|last year|past year|last 12 months)/i;

  // Avoid narrowing prices, stock and opening-hours checks, even if the
  // query happens to contain a news-related word in another clause.
  const operationalQuery = /(?:сколько стоит|цена|стоимость|в наличии|доступен ли|магазин.{0,25}открыт|открыт.{0,25}магазин|работает ли)/i.test(value);
  if (operationalQuery) return null;

  const hasWindow = (window: RegExp) =>
    (newsOrEvents.test(value) && window.test(value)) ||
    (window.test(value) && /(?:новост|событи|обновлени|релиз|news|events?|updates?|releases?)/i.test(value));

  if (hasWindow(dayWindow)) return "day";
  if (hasWindow(monthWindow)) return "month";
  if (hasWindow(yearWindow)) return "year";
  return null;
}
