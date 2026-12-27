import { getSearchTimeRange } from "../_shared/search-freshness.ts";

Deno.test("same-day Russian news requests use the day range", () => {
  for (const query of [
    "Новости Minecraft сегодня",
    "Последние новости за последние 24 часа",
    "События сегодня в мире игр",
    "Что нового? Новости за сутки",
  ]) {
    if (getSearchTimeRange(query) !== "day") {
      throw new Error(`Expected day range for: ${query}`);
    }
  }
});

Deno.test("current prices and general latest queries are not narrowed to one day", () => {
  for (const query of [
    "Сколько сейчас стоит Minecraft",
    "Последние обновления Minecraft",
    "Какие магазины сейчас открыты",
    "Новости Minecraft за последний месяц",
  ]) {
    if (getSearchTimeRange(query) !== null) {
      throw new Error(`Expected no time range for: ${query}`);
    }
  }
});

Deno.test("English same-day news requests use the day range", () => {
  if (getSearchTimeRange("Minecraft news today") !== "day") {
    throw new Error("Expected day range for English news query");
  }
});
