import { dedupeIdenticalPageContent } from "../_shared/source-dedup.ts";

Deno.test("removes exact copies of readable pages across different URLs", () => {
  const shared = ("This is the same article body with enough detail to be considered readable. ").repeat(10);
  const result = dedupeIdenticalPageContent([
    { url: "https://one.example/story", pageText: shared },
    { url: "https://two.example/repost", pageText: shared },
  ]);
  if (result.length !== 1 || result[0].url !== "https://one.example/story") {
    throw new Error("Expected the exact duplicate page to be removed");
  }
});

Deno.test("retains different articles even when they are similarly sized", () => {
  const first = ("The first report describes a specific event and its verified details. ").repeat(10);
  const second = ("The second report describes a different event and its verified details. ").repeat(10);
  const result = dedupeIdenticalPageContent([
    { url: "https://one.example/story", pageText: first },
    { url: "https://two.example/story", pageText: second },
  ]);
  if (result.length !== 2) throw new Error("Different page contents must remain separate");
});

Deno.test("does not deduplicate short snippets or unreadable pages", () => {
  const result = dedupeIdenticalPageContent([
    { url: "https://one.example", pageText: "Short snippet" },
    { url: "https://two.example", pageText: "Short snippet" },
    { url: "https://three.example", pageText: "" },
  ]);
  if (result.length !== 3) throw new Error("Short or empty content must be retained");
});

Deno.test("normalizes whitespace and Unicode before exact comparison", () => {
  const body = ("Ａ useful article contains enough readable information to compare reliably. ").repeat(10);
  const variant = body.replace(/  /g, " ").toLowerCase();
  const result = dedupeIdenticalPageContent([
    { url: "https://one.example", pageText: body },
    { url: "https://two.example", pageText: variant },
  ]);
  if (result.length !== 1) throw new Error("Normalized exact copies should be deduplicated");
});
