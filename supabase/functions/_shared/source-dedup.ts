/**
 * Remove only exact copies of readable page text.
 * Similar titles or partially overlapping articles are intentionally retained.
 */
export function dedupeIdenticalPageContent<T extends { url: string; pageText?: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  const output: T[] = [];

  for (const item of items) {
    const normalized = String(item.pageText || "")
      .normalize("NFKC")
      .toLowerCase()
      .replace(/\s+/g, " ")
      .trim();

    // Do not deduplicate short snippets or unreadable pages.
    if (normalized.length < 500) {
      output.push(item);
      continue;
    }

    if (seen.has(normalized)) continue;
    seen.add(normalized);
    output.push(item);
  }

  return output;
}
