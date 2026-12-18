import { toHtml } from "hast-util-to-html";
import { describe, expect, it } from "vite-plus/test";

import { normalizeMathDelimitersToDollar } from "./normalizeMathDelimiters";
import { wordsHast } from "./wordsHast";

describe("normalizeMathDelimitersToDollar", () => {
  it("converts inline and display TeX delimiters to dollar delimiters", () => {
    expect(
      normalizeMathDelimitersToDollar(
        "Energy is \\( E = mc^2 \\) and:\n\n\\[\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n\\]\n\nInline display \\[a + b\\].",
      ),
    ).toBe(
      "Energy is $E = mc^2$ and:\n\n$$\n\\int_0^1 x^2\\,dx = \\frac{1}{3}\n$$\n\nInline display $$a + b$$.",
    );
  });

  it("preserves code blocks, inline code, and existing dollar delimiters", () => {
    const input = [
      "Use `$x$` or `\\(not math\\)` in code, and $y$ or \\(z\\) in prose.",
      "",
      "```tex",
      "\\[not_converted\\]",
      "```",
      "",
      "> \\[",
      "> a = b",
      "> \\]",
    ].join("\n");

    expect(normalizeMathDelimitersToDollar(input)).toBe(
      [
        "Use `$x$` or `\\(not math\\)` in code, and $y$ or $z$ in prose.",
        "",
        "```tex",
        "\\[not_converted\\]",
        "```",
        "",
        "> $$",
        "> a = b",
        "> $$",
      ].join("\n"),
    );
  });

  it("returns unchanged text when no TeX delimiters are present", () => {
    const input = "Costs $5 and $10, with $x^2$ and $$\ny = 1\n$$.";
    expect(normalizeMathDelimitersToDollar(input)).toBe(input);
  });

  it("emits $...$ and $$...$$ copy attributes on rendered math wrappers", () => {
    const html = toHtml(
      wordsHast("Inline \\(x^2\\) and display:\n\n\\[\na + b\n\\]", {
        math: true,
        breaks: false,
        escapeHtml: false,
        insights: false,
        extensions: {},
      }),
    );
    expect(html).toContain('data-markdown-math="inline" data-markdown-copy="$x^2$"');
    expect(html).toContain('data-markdown-math="display" data-markdown-copy="$$\na + b\n$$\n\n"');
  });
});
