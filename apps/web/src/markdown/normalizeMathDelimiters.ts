import { markdownMathRanges } from "./wordsHast";

/**
 * Rewrites TeX-delimited math (`\(...\)` and `\[...\]`) in Markdown to `$...$` and `$$...$$`,
 * leaving code blocks, inline code, and existing dollar-delimited formulas untouched.
 */
export function normalizeMathDelimitersToDollar(markdown: string): string {
  if (!markdown.includes("\\(") && !markdown.includes("\\[")) return markdown;
  const ranges = markdownMathRanges(markdown);
  if (ranges.length === 0) return markdown;

  let out = "";
  let cursor = 0;
  for (const { start, end } of ranges) {
    if (start < cursor) continue;
    out += markdown.slice(cursor, start);
    const raw = markdown.slice(start, end);
    if (raw.startsWith("\\(") && raw.endsWith("\\)")) {
      out += `$${raw.slice(2, -2).trim()}$`;
    } else if (raw.startsWith("\\[") && raw.endsWith("\\]")) {
      const inner = raw.slice(2, -2);
      out += inner.includes("\n") ? `$$${inner}$$` : `$$${inner.trim()}$$`;
    } else {
      out += raw;
    }
    cursor = end;
  }
  return out + markdown.slice(cursor);
}
