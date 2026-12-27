/**
 * Returns a SearXNG time range only when the user explicitly asks for
 * same-day news. Do not apply it to prices, availability, or general "latest"
 * queries because a narrow range can hide useful authoritative pages.
 */
export function getSearchTimeRange(query: string): "day" | null {
  const value = String(query || "").toLowerCase().replace(/ё/g, "е");
  const asksForSameDayNews =
    /(?:новост[ьи].{0,45}(?:сегодня|за сегодня|за последние 24 часа|за сутки)|(?:сегодня|за сегодня|за последние 24 часа|за сутки).{0,45}новост[ьи]|событи[яй].{0,45}(?:сегодня|за сутки)|(?:сегодня|за сутки).{0,45}событи[яй]|\bnews\b.{0,35}\b(?:today|past 24 hours)\b|\b(?:today|past 24 hours)\b.{0,35}\bnews\b)/i.test(value);
  return asksForSameDayNews ? "day" : null;
}
