import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { marked } from "/a0/webui/vendor/marked/marked.esm.js";
import {
  aceModeForLanguage,
  assignHeadingIdsInHtml,
  buildHeadingId,
  convertLatexDelimiters,
  escapeHtml,
  preprocessMarkdown,
  renderMarkdownToSafeHtml,
  rewriteMediaUrls,
  transformOutsideCode,
} from "../../webui/chatora-render.js";
import {
  POPOUT_INLINE_SCRIPT,
  POPOUT_SCRIPT_SHA256,
  buildPopoutCsp,
  buildPopoutHtml,
  extractSanitizedPopoutHtml,
  rebasePopoutAssetUrlsInNode,
  rewritePopoutAssetUrls,
  sanitizePopoutArticleHtml,
  sanitizePopoutNode,
} from "../../webui/chatora-popout.js";

/**
 * Minimal DOM element tree helper for testing pure DOM-traversal logic in Node
 * without pulling in external packages. Real Chromium DOMParser + DOMPurify
 * tests are also executed end-to-end against the live WebUI.
 */
function makeFakeElement(tagName, attrs = {}, children = [], textContent = "") {
  const attrMap = new Map(Object.entries(attrs));
  const node = {
    tagName: tagName.toUpperCase(),
    parentElement: null,
    children: [],
    textContent,
    get attributes() {
      return Array.from(attrMap.entries(), ([name, value]) => ({ name, value }));
    },
    getAttribute(name) {
      return attrMap.has(name) ? attrMap.get(name) : null;
    },
    hasAttribute(name) {
      return attrMap.has(name);
    },
    setAttribute(name, value) {
      attrMap.set(name, String(value));
    },
    removeAttribute(name) {
      attrMap.delete(name);
    },
    remove() {
      if (!this.parentElement) return;
      this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
      this.parentElement = null;
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSimpleSelector(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(selector) {
      const parts = selector.split(",").map((s) => s.trim()).filter(Boolean);
      const out = [];
      const walk = (el) => {
        for (const child of el.children) {
          if (parts.some((sel) => matchesSimpleSelector(child, sel))) {
            out.push(child);
          }
          walk(child);
        }
      };
      walk(this);
      return out;
    },
    cloneNode(deep = false) {
      const clonedAttrs = Object.fromEntries(attrMap.entries());
      const clonedChildren = deep ? this.children.map((c) => c.cloneNode(true)) : [];
      return makeFakeElement(this.tagName, clonedAttrs, clonedChildren, this.textContent);
    },
    get innerHTML() {
      const serialize = (el) => {
        const tag = el.tagName.toLowerCase();
        const attrsStr = Array.from(el.attributes)
          .map((a) => ` ${a.name}="${escapeHtml(a.value)}"`)
          .join("");
        const body = el.children.length
          ? el.children.map(serialize).join("")
          : escapeHtml(el.textContent);
        return `<${tag}${attrsStr}>${body}</${tag}>`;
      };
      return this.children.map(serialize).join("");
    },
  };
  for (const child of children) {
    child.parentElement = node;
    node.children.push(child);
  }
  return node;
}

function matchesSimpleSelector(el, selector) {
  if (selector === "*") return true;
  if (selector.startsWith(".")) {
    const cls = selector.slice(1);
    const list = String(el.getAttribute("class") || "").split(/\s+/);
    return list.includes(cls);
  }
  if (selector.startsWith("[") && selector.endsWith("]")) {
    const attr = selector.slice(1, -1);
    return el.hasAttribute(attr);
  }
  return el.tagName.toLowerCase() === selector.toLowerCase();
}

describe("transformOutsideCode", () => {
  it("transforms prose while leaving LF, CRLF, tilde, nested fenced, and inline code untouched", () => {
    const input = [
      "Before img://prose.png and `img://inline.png` and ``img://double.png``.",
      "",
      "```markdown",
      "img://fenced.png",
      "$$a_1 + b_2$$",
      "```",
      "",
      "~~~bash",
      "file:///tmp/demo.txt",
      "~~~",
      "",
      "````md",
      "```",
      "img://nested-fence.png",
      "```",
      "````",
      "",
      "After file:///tmp/out.txt",
    ].join("\n");

    const output = transformOutsideCode(input, (chunk) =>
      chunk.replace(/img:\/\//g, "IMG:").replace(/file:\/\//g, "FILE:"),
    );

    assert.match(output, /Before IMG:prose\.png/);
    assert.match(output, /`img:\/\/inline\.png`/);
    assert.match(output, /``img:\/\/double\.png``/);
    assert.match(output, /```markdown\nimg:\/\/fenced\.png\n\$\$a_1 \+ b_2\$\$\n```/);
    assert.match(output, /~~~bash\nfile:\/\/\/tmp\/demo\.txt\n~~~/);
    assert.match(output, /img:\/\/nested-fence\.png/);
    assert.match(output, /After FILE:\/tmp\/out\.txt/);

    // CRLF fenced code blocks must also be protected
    const crlf = "Before img://a.png\r\n```md\r\nimg://inside.png\r\n$$x^2$$\r\n```\r\nAfter img://b.png";
    const crlfOut = transformOutsideCode(crlf, (chunk) => chunk.replace(/img:\/\//g, "IMG:"));
    assert.ok(crlfOut.includes("Before IMG:a.png"));
    assert.ok(crlfOut.includes("img://inside.png"));
    assert.ok(crlfOut.includes("After IMG:b.png"));
  });
});

describe("convertLatexDelimiters", () => {
  it("converts display and inline delimiters outside code and encodes inner TeX", () => {
    const input = [
      "Inline \\(a_1 + b_2\\) and tag <latex>x_1 * y_2</latex>.",
      "",
      "$$\\sum_{i=1}^{n} i_k$$",
      "",
      "\\[E = mc^2\\]",
      "",
      "Code `$$keep_me$$` and:",
      "```tex",
      "\\[keep_fence\\]",
      "<latex>keep_tag</latex>",
      "```",
    ].join("\n");

    const out = convertLatexDelimiters(input);
    assert.match(out, /<latex>&#97;&#95;&#49;/);
    assert.match(out, /<latex>&#120;&#95;&#49;/);
    assert.match(out, /<latex data-display="true">&#92;&#115;&#117;&#109;/);
    assert.match(out, /<latex data-display="true">&#69;&#32;&#61;&#32;&#109;&#99;&#94;&#50;<\/latex>/);
    assert.match(out, /`\$\$keep_me\$\$`/);
    assert.match(out, /\\\[keep_fence\\\]/);
    assert.match(out, /<latex>keep_tag<\/latex>/);
  });

  it("preserves data-display attribute on existing latex tags without keeping arbitrary attributes", () => {
    const out = convertLatexDelimiters('<latex data-display="true" onclick="evil()">x + y</latex>');
    assert.ok(out.includes('<latex data-display="true">'));
    assert.ok(!out.includes("onclick"));
  });
});

describe("rewriteMediaUrls", () => {
  it("rewrites img://, file:// with safe percent-encoding, and valid <image> tags only outside code", () => {
    const input = [
      "![Diagram](img:///a0/usr/workdir/diagram%20v1.png)",
      "![Query](img:///a0/usr/workdir/a&b#1.png)",
      "[Report](file:///a0/usr/workdir/report#final.pdf)",
      "<image>QUJDRA==</image>",
      "<image>not\"valid<script></image>",
      "Inline `img:///stay.png` and `file:///stay.pdf`.",
      "```txt",
      "img:///code.png",
      "file:///code.pdf",
      "<image>QUJDRA==</image>",
      "```",
    ].join("\n");

    const out = rewriteMediaUrls(input);
    assert.ok(out.includes("![Query](/api/image_get?path=/a0/usr/workdir/a%26b%231.png)"));
    assert.ok(out.includes("[Report](/api/download_work_dir_file?path=/a0/usr/workdir/report%23final.pdf)"));
    assert.ok(out.includes('<img src="data:image/jpeg;base64,QUJDRA==" alt="Image Attachment" />'));
    assert.ok(!out.includes('src="data:image/jpeg;base64,not'));
    assert.ok(out.includes("`img:///stay.png`"));
    assert.ok(out.includes("`file:///stay.pdf`"));
    assert.match(out, /```txt\nimg:\/\/\/code\.png\nfile:\/\/\/code\.pdf\n<image>QUJDRA==<\/image>\n```/);
  });

  it("drops oversized <image> base64 payloads above 14M chars", () => {
    const oversized = `<image>${"A".repeat(14 * 1024 * 1024 + 4)}</image>`;
    assert.equal(rewriteMediaUrls(oversized), "");
  });
});

describe("aceModeForLanguage", () => {
  it("maps common language aliases to allowlisted bundled Ace modes", () => {
    assert.equal(aceModeForLanguage("py"), "python");
    assert.equal(aceModeForLanguage("Python"), "python");
    assert.equal(aceModeForLanguage("js"), "javascript");
    assert.equal(aceModeForLanguage("jsx"), "javascript");
    assert.equal(aceModeForLanguage("ts"), "typescript");
    assert.equal(aceModeForLanguage("tsx"), "typescript");
    assert.equal(aceModeForLanguage("bash"), "sh");
    assert.equal(aceModeForLanguage("zsh"), "sh");
    assert.equal(aceModeForLanguage("yml"), "yaml");
    assert.equal(aceModeForLanguage("md"), "markdown");
    assert.equal(aceModeForLanguage("c++"), "c_cpp");
    assert.equal(aceModeForLanguage("cpp"), "c_cpp");
    assert.equal(aceModeForLanguage("c#"), "csharp");
    assert.equal(aceModeForLanguage("rs"), "rust");
    assert.equal(aceModeForLanguage("dockerfile"), "dockerfile");
    assert.equal(aceModeForLanguage("json"), "json");
  });

  it("rejects empty, non-bundled, or unsafe language names", () => {
    assert.equal(aceModeForLanguage(""), "");
    assert.equal(aceModeForLanguage("   "), "");
    assert.equal(aceModeForLanguage("../evil"), "");
    assert.equal(aceModeForLanguage("js;alert(1)"), "");
    assert.equal(aceModeForLanguage("a/b"), "");
    assert.equal(aceModeForLanguage("nonexistent_lang_xyz"), "");
  });
});

describe("assignHeadingIdsInHtml & buildHeadingId", () => {
  it("fails closed without regex mutation when DOMParser is unavailable", () => {
    const raw = '<h1 title="x>y">Overview</h1><p>Body</p>';
    const res = assignHeadingIdsInHtml(raw, 7);
    assert.equal(res.html, raw);
    assert.deepEqual(res.headings, []);
    assert.equal(buildHeadingId(12, 0), "chatora-h-12-0");
  });

  it("assigns stable unique IDs to H1-H4 outside <details> via DOMParser", () => {
    const body = makeFakeElement("body", {}, [
      makeFakeElement("h1", { title: "a>b" }, [], "Overview"),
      makeFakeElement("p", {}, [], "Intro paragraph"),
      makeFakeElement("h2", {}, [], "API & Contracts"),
      makeFakeElement("h3", {}, [], "Details"),
      makeFakeElement("h4", {}, [], "Edge Case"),
      makeFakeElement("h5", {}, [], "Deep Note"),
      makeFakeElement("details", {}, [
        makeFakeElement("summary", {}, [], "Tool"),
        makeFakeElement("h2", {}, [], "Hidden Tool Heading"),
      ]),
    ]);
    class FakeDOMParser {
      parseFromString() {
        return { body };
      }
    }

    const { html: withIds, headings } = assignHeadingIdsInHtml("<h1>placeholder</h1>", 12, {
      DOMParser: FakeDOMParser,
    });

    assert.equal(headings.length, 4);
    assert.deepEqual(headings, [
      { id: "chatora-h-12-0", level: 1, text: "Overview", msgNo: 12 },
      { id: "chatora-h-12-1", level: 2, text: "API & Contracts", msgNo: 12 },
      { id: "chatora-h-12-2", level: 3, text: "Details", msgNo: 12 },
      { id: "chatora-h-12-3", level: 4, text: "Edge Case", msgNo: 12 },
    ]);
    assert.ok(withIds.includes('id="chatora-h-12-0"'));
    assert.ok(withIds.includes('title="a&gt;b"'));
    assert.ok(!withIds.includes('id="chatora-h-12-4"'));
  });
});

describe("renderMarkdownToSafeHtml", () => {
  it("runs preprocess, marked, sanitizeHtml with allowDataImages+allowLatex, link target helper, and style stripping", async () => {
    let seenSanitizeOptions = null;
    const fakeSanitize = (html, opts) => {
      seenSanitizeOptions = opts;
      return html
        .replace(/<script[\s\S]*?<\/script>/gi, "")
        .replace(/\sonerror="[^"]*"/gi, "");
    };
    const fakeAddBlank = (html) =>
      html.replace(/<a href="https:/g, '<a target="_blank" rel="noopener noreferrer" href="https:');

    const md = [
      "# Title",
      "",
      "| Col A | Col B |",
      "| --- | --- |",
      "| 1 | <latex>a_1 + b_2</latex> |",
      "",
      "![Pic](img:///a0/pic.png)",
      "[Docs](https://example.com)",
      '<script>alert(1)</script><img src="/x" onerror="alert(2)">',
      "",
      "```js",
      "const s = '$$not_math$$ img://not_img';",
      "```",
    ].join("\n");

    const html = await renderMarkdownToSafeHtml(md, {
      marked,
      sanitizeHtml: fakeSanitize,
      addBlankTargetsToLinks: fakeAddBlank,
    });

    assert.deepEqual(seenSanitizeOptions, { allowDataImages: true, allowLatex: true });
    assert.ok(html.includes("<table>"));
    assert.ok(html.includes("<latex>&#97;&#95;&#49;"));
    assert.ok(html.includes('src="/api/image_get?path=/a0/pic.png"'));
    assert.ok(html.includes('target="_blank" rel="noopener noreferrer" href="https://example.com"'));
    assert.ok(!html.includes("<script>"));
    assert.ok(!html.includes("onerror="));
    assert.ok(html.includes("$$not_math$$ img://not_img"));
  });

  it("strips inline style attributes when DOMParser is present", async () => {
    const styledDiv = makeFakeElement("div", { style: "position:fixed;inset:0" }, [], "Spoof");
    const body = makeFakeElement("body", {}, [styledDiv]);
    class FakeDOMParser {
      parseFromString() {
        return { body };
      }
    }
    const html = await renderMarkdownToSafeHtml("hello", {
      marked: { parse: () => '<div style="position:fixed;inset:0">Spoof</div>' },
      sanitizeHtml: (x) => x,
      addBlankTargetsToLinks: (x) => x,
      DOMParser: FakeDOMParser,
    });
    assert.ok(!html.includes("style="));
  });

  it("preprocessMarkdown returns empty string for nullish input", () => {
    assert.equal(preprocessMarkdown(null), "");
    assert.equal(preprocessMarkdown(undefined), "");
  });
});

describe("escapeHtml", () => {
  it("escapes HTML special characters", () => {
    assert.equal(
      escapeHtml(`<div class="a">'&'</div>`),
      "&lt;div class=&quot;a&quot;&gt;&#39;&amp;&#39;&lt;/div&gt;",
    );
  });
});

describe("chatora-popout security & DOM sanitization", () => {
  it("keeps POPOUT_SCRIPT_SHA256 strictly synchronized with POPOUT_INLINE_SCRIPT", () => {
    const actualHash = createHash("sha256").update(POPOUT_INLINE_SCRIPT, "utf8").digest("base64");
    assert.equal(actualHash, POPOUT_SCRIPT_SHA256);
    const csp = buildPopoutCsp("http://localhost:50001");
    assert.ok(csp.includes("default-src 'none'"));
    assert.ok(csp.includes("base-uri 'none'"));
    assert.ok(csp.includes("object-src 'none'"));
    assert.ok(csp.includes("form-action 'none'"));
    assert.ok(csp.includes(`script-src 'sha256-${POPOUT_SCRIPT_SHA256}'`));
  });

  it("sanitizePopoutArticleHtml fails closed when neither sanitizeHtml nor DOMParser is available", () => {
    const raw = '<p>Hello</p><script>alert(1)</script><img src="/x" onerror="alert(2)">';
    assert.equal(sanitizePopoutArticleHtml(raw), "");
  });

  it("sanitizePopoutNode strips Alpine templates/directives, scripts, unsafe URLs, and non-KaTeX SVGs while preserving KaTeX", () => {
    const katexSvg = makeFakeElement("svg", { viewBox: "0 0 10 10" }, []);
    const katexSpan = makeFakeElement("span", { class: "katex", style: "font-size:1.2em" }, [katexSvg]);
    const evilSvg = makeFakeElement("svg", { onload: "alert(1)" }, []);
    const nestedTemplate = makeFakeElement("template", { "x-if": "true" }, [
      makeFakeElement("template", { "x-for": "x in y" }, [makeFakeElement("p", {}, [], "Alpine")]),
    ]);
    const scriptNode = makeFakeElement("script", {}, [], "alert(1)");
    const badLink = makeFakeElement(
      "a",
      { href: "javascript:alert(1)", onclick: "alert(2)", "@click": "foo", "x-text": "bar", style: "color:red" },
      [],
      "Click",
    );
    const safeImg = makeFakeElement("img", { src: "/api/image_get?path=/a0/tmp/a.png" }, []);
    const codeSnippet = makeFakeElement("pre", {}, [
      makeFakeElement("code", {}, [], '<img src="/not-rewritten.png" href="/also-untouched">'),
    ]);
    const article = makeFakeElement("article", { class: "chatora-article" }, [
      katexSpan,
      evilSvg,
      nestedTemplate,
      scriptNode,
      badLink,
      safeImg,
      codeSnippet,
    ]);

    const cleanedHtml = extractSanitizedPopoutHtml(article, "https://a0.example.com");

    // Original live DOM must remain untouched (cloned before mutation)
    assert.equal(article.querySelectorAll("template").length, 2);

    assert.ok(!cleanedHtml.includes("<template"));
    assert.ok(!cleanedHtml.includes("<script"));
    assert.ok(!cleanedHtml.includes("javascript:"));
    assert.ok(!cleanedHtml.includes("onclick"));
    assert.ok(!cleanedHtml.includes("@click"));
    assert.ok(!cleanedHtml.includes("x-text"));
    assert.ok(!cleanedHtml.includes("color:red"));
    assert.ok(!cleanedHtml.includes("onload"));

    // KaTeX SVG and inline style are preserved
    assert.ok(cleanedHtml.includes('class="katex"'));
    assert.ok(cleanedHtml.includes("<svg"));
    assert.ok(cleanedHtml.includes("font-size:1.2em"));

    // Real element src is rebased, while text inside <pre><code> is untouched
    assert.ok(cleanedHtml.includes('src="https://a0.example.com/api/image_get?path=/a0/tmp/a.png"'));
    assert.ok(cleanedHtml.includes("&lt;img src=&quot;/not-rewritten.png&quot;"));
    assert.ok(!cleanedHtml.includes("https://a0.example.com/not-rewritten.png"));
  });

  it("buildPopoutHtml emits CSP meta tag, escapes title, validates theme/width/fontSize, and accepts articleEl", () => {
    const article = makeFakeElement("article", {}, [
      makeFakeElement("h1", {}, [], "Overview"),
      makeFakeElement("img", { src: "/api/image_get?path=/a0/tmp/a.png" }, []),
    ]);

    const html = buildPopoutHtml({
      title: '</title><script>alert("xss")</script>',
      theme: "invalid-theme",
      width: "invalid-width",
      fontSize: 99,
      origin: "http://localhost:50001",
      articleEl: article,
    });

    assert.match(html, /<!DOCTYPE html>/i);
    assert.ok(html.includes('http-equiv="Content-Security-Policy"'));
    assert.ok(html.includes(`script-src &#39;sha256-${POPOUT_SCRIPT_SHA256}&#39;`));
    assert.ok(html.includes("&lt;/title&gt;&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;"));
    assert.ok(!html.includes('alert("xss")'));
    assert.ok(html.includes('data-chatora-theme="whitey"'));
    assert.ok(html.includes('data-chatora-width="wide"'));
    assert.ok(html.includes("--chatora-font-size: 22px;"));
    assert.ok(html.includes('src="http://localhost:50001/api/image_get?path=/a0/tmp/a.png"'));
    assert.ok(html.includes("@media print"));
  });

  it("rebasePopoutAssetUrlsInNode ignores non-http(s) origins", () => {
    const root = makeFakeElement("div", {}, [
      makeFakeElement("a", { href: "/api/download_work_dir_file?path=/a.md" }, [], "dl"),
    ]);
    rebasePopoutAssetUrlsInNode(root, "javascript:alert(1)");
    assert.equal(root.children[0].getAttribute("href"), "/api/download_work_dir_file?path=/a.md");

    rebasePopoutAssetUrlsInNode(root, "https://a0.example.com/");
    assert.equal(
      root.children[0].getAttribute("href"),
      "https://a0.example.com/api/download_work_dir_file?path=/a.md",
    );
  });

  it("sanitizePopoutArticleHtml accepts injected sanitizeHtml and rewritePopoutAssetUrls uses DOMParser", () => {
    let called = false;
    const sanitized = sanitizePopoutArticleHtml("<p>OK</p><script>bad()</script>", {
      sanitizeHtml: (raw) => {
        called = true;
        return raw.replace(/<script[\s\S]*?<\/script>/gi, "");
      },
    });
    assert.equal(called, true);
    assert.equal(sanitized, "<p>OK</p>");

    const body = makeFakeElement("body", {}, [
      makeFakeElement("a", { href: "/api/download_work_dir_file?path=/a.md" }, [], "dl"),
    ]);
    class FakeDOMParser {
      parseFromString() {
        return { body };
      }
    }
    const rebased = rewritePopoutAssetUrls("<a href='/api/download_work_dir_file?path=/a.md'>dl</a>", "https://a0.example.com", {
      DOMParser: FakeDOMParser,
    });
    assert.ok(rebased.includes('href="https://a0.example.com/api/download_work_dir_file?path=/a.md"'));
  });
});

describe("scroll CSS regression", () => {
  const shellCss = readFileSync(new URL("../../webui/css/chatora-shell.css", import.meta.url), "utf8");

  it("does not apply smooth scroll-behavior to .chatora-scroll (prevents animated drift on refresh)", () => {
    const match = shellCss.match(/\.chatora-scroll\s*\{([^}]*)\}/);
    assert.ok(match, "expected .chatora-scroll rule in chatora-shell.css");
    assert.doesNotMatch(match[1], /scroll-behavior\s*:\s*smooth/i);
  });
});
