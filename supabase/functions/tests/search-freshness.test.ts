import { getSearchTimeRange } from "../_shared/search-freshness.ts";

Deno.test("explicit same-day news and event requests use the day range", () => {
  for (const query of [
    "Новости Minecraft сегодня",
    "Последние новости за последние 24 часа",
    "События сегодня в мире игр",
    "Что нового? Новости за сутки",
    "Minecraft news today",
  ]) {
    if (getSearchTimeRange(query) !== "day") {
      throw new Error(`Expected day range for: ${query}`);
    }
  }
});

Deno.test("explicit monthly and yearly news windows use supported ranges", () => {
  const cases: Array<[string, "month" | "year"]> = [
    ["Новости игр за последний месяц", "month"],
    ["События за последние 30 дней", "month"],
    ["Minecraft updates last month", "month"],
    ["Новости технологий за последний год", "year"],
    ["Game releases last 12 months", "year"],
  ];
  for (const [query, expected] of cases) {
    if (getSearchTimeRange(query) !== expected) {
      throw new Error(`Expected ${expected} range for: ${query}`);
    }
  }
});

Deno.test("prices, availability, opening hours and vague latest requests remain unfiltered", () => {
  for (const query of [
    "Сколько сейчас стоит Minecraft",
    "Последние обновления Minecraft",
    "Какие магазины сейчас открыты",
    "Новости Minecraft за последний месяц и сколько стоит игра",
    "Какие игры сейчас доступны",
  ]) {
    if (getSearchTimeRange(query) !== null) {
      throw new Error(`Expected no time range for: ${query}`);
    }
  }
});
