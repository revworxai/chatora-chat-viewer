// Chatora Chat Viewer — pure Markdown, LaTeX, media-URL, TOC, and DOM enhancement pipeline.
// Pure functions have zero browser globals so they run cleanly under Node.js (`node --test`).
// Browser-only integrations (marked/DOMPurify/KaTeX/Ace) load lazily on demand.

const ACE_LANGUAGE_ALIASES = Object.freeze({
  py: "python",
  python: "python",
  python3: "python",
  js: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  jsx: "javascript",
  javascript: "javascript",
  ts: "typescript",
  mts: "typescript",
  cts: "typescript",
  tsx: "typescript",
  typescript: "typescript",
  sh: "sh",
  bash: "sh",
  zsh: "sh",
  shell: "sh",
  console: "sh",
  yml: "yaml",
  yaml: "yaml",
  md: "markdown",
  markdown: "markdown",
  c: "c_cpp",
  h: "c_cpp",
  cpp: "c_cpp",
  "c++": "c_cpp",
  cc: "c_cpp",
  cxx: "c_cpp",
  hpp: "c_cpp",
  cs: "csharp",
  "c#": "csharp",
  csharp: "csharp",
  rs: "rust",
  rust: "rust",
  rb: "ruby",
  ruby: "ruby",
  go: "golang",
  golang: "golang",
  kt: "kotlin",
  kotlin: "kotlin",
  ps1: "powershell",
  powershell: "powershell",
  htm: "html",
  html: "html",
  xml: "xml",
  svg: "xml",
  json: "json",
  jsonc: "json",
  sql: "sql",
  postgres: "pgsql",
  postgresql: "pgsql",
  mysql: "mysql",
  sqlite: "sql",
  docker: "dockerfile",
  dockerfile: "dockerfile",
  make: "makefile",
  makefile: "makefile",
  diff: "diff",
  patch: "diff",
  tex: "latex",
  latex: "latex",
  txt: "text",
  text: "text",
  plaintext: "text",
  css: "css",
  scss: "scss",
  less: "less",
  php: "php",
  java: "java",
  swift: "swift",
  dart: "dart",
  lua: "lua",
  perl: "perl",
  r: "r",
  scala: "scala",
  groovy: "groovy",
  haskell: "haskell",
  elixir: "elixir",
  erlang: "erlang",
  clojure: "clojure",
  ini: "ini",
  toml: "toml",
  nginx: "nginx",
  graphql: "graphqlschema",
  tf: "terraform",
  terraform: "terraform",
  hcl: "terraform",
  proto: "protobuf",
  protobuf: "protobuf",
});

// Explicit allowlist of modes bundled under Agent Zero's /vendor/ace-min/mode-*.js
const BUNDLED_ACE_MODES = new Set([
  "abap", "abc", "actionscript", "ada", "alda", "apache_conf", "apex", "applescript",
  "aql", "asciidoc", "asl", "assembly_arm32", "assembly_x86", "astro", "autohotkey",
  "basic", "batchfile", "bibtex", "c9search", "c_cpp", "cirru", "clojure", "clue",
  "cobol", "coffee", "coldfusion", "crystal", "csharp", "csound_document",
  "csound_orchestra", "csound_score", "csp", "css", "csv", "curly", "cuttlefish",
  "d", "dart", "diff", "django", "dockerfile", "dot", "drools", "edifact", "eiffel",
  "ejs", "elixir", "elm", "erlang", "flix", "forth", "fortran", "fsharp", "fsl",
  "ftl", "gcode", "gherkin", "gitignore", "glsl", "gobstones", "golang",
  "graphqlschema", "groovy", "haml", "handlebars", "haskell", "haskell_cabal",
  "haxe", "hjson", "html", "html_elixir", "html_ruby", "ini", "io", "ion", "jack",
  "jade", "java", "javascript", "jexl", "json", "json5", "jsoniq", "jsp", "jssm",
  "jsx", "julia", "kotlin", "latex", "latte", "less", "liquid", "lisp", "livescript",
  "logiql", "logtalk", "lsl", "lua", "luapage", "lucene", "makefile", "markdown",
  "mask", "matlab", "maze", "mediawiki", "mel", "mips", "mixal", "mushcode", "mysql",
  "nasal", "nginx", "nim", "nix", "nsis", "nunjucks", "objectivec", "ocaml", "odin",
  "partiql", "pascal", "perl", "pgsql", "php", "php_laravel_blade", "pig",
  "plain_text", "plsql", "powershell", "praat", "prisma", "prolog", "properties",
  "protobuf", "prql", "puppet", "python", "qml", "r", "raku", "razor", "rdoc", "red",
  "redshift", "rhtml", "robot", "rst", "ruby", "rust", "sac", "sass", "scad",
  "scala", "scheme", "scrypt", "scss", "sh", "sjs", "slim", "smarty", "smithy",
  "snippets", "soy_template", "space", "sparql", "sql", "sqlserver", "stylus", "svg",
  "swift", "tcl", "terraform", "tex", "text", "textile", "toml", "tsv", "tsx",
  "turtle", "twig", "typescript", "vala", "vbscript", "velocity", "verilog", "vhdl",
  "visualforce", "vue", "wollok", "xml", "xquery", "yaml", "zeek", "zig",
]);

const SAFE_BASE64_RE = /^[A-Za-z0-9+/=\s]+$/;
const MAX_INLINE_IMAGE_BASE64_CHARS = 14 * 1024 * 1024; // ~10.5 MB decoded cap

const HTML_ESCAPE_MAP = Object.freeze({
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  "'": "&#39;",
  '"': "&quot;",
});

export function escapeHtml(str) {
  if (str == null) return "";
  return String(str).replace(/[&<>'"]/g, (ch) => HTML_ESCAPE_MAP[ch]);
}

function encodeMediaPathParam(rawPath) {
  return String(rawPath || "")
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/**
 * Apply `transformFn` only to Markdown prose outside fenced code blocks and inline code spans.
 * Preserves backtick and tilde fences (including nested fences of differing lengths, LF and CRLF)
 * and multi-backtick inline code spans verbatim.
 */
export function transformOutsideCode(markdown, transformFn) {
  if (!markdown) return "";
  const lines = String(markdown).split("\n");
  const segments = [];
  let proseLines = [];
  let fenceChar = "";
  let closeRe = null;

  const flushProse = () => {
    if (!proseLines.length) return;
    segments.push({ isCode: false, text: proseLines.join("\n") });
    proseLines = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!fenceChar) {
      const openMatch = line.match(/^[ ]{0,3}(`{3,}|~{3,})([^\r]*)\r?$/);
      // Backtick fence info strings cannot contain backticks (CommonMark spec)
      if (openMatch && !(openMatch[1][0] === "`" && openMatch[2].includes("`"))) {
        flushProse();
        fenceChar = openMatch[1][0];
        const fenceLen = openMatch[1].length;
        closeRe = new RegExp(`^[ ]{0,3}${fenceChar}{${fenceLen},}[ \\t]*\\r?$`);
        segments.push({ isCode: true, lines: [line] });
        continue;
      }
      proseLines.push(line);
    } else {
      segments[segments.length - 1].lines.push(line);
      if (closeRe && closeRe.test(line)) {
        fenceChar = "";
        closeRe = null;
      }
    }
  }
  flushProse();

  return segments
    .map((seg) => {
      if (seg.isCode) return seg.lines.join("\n");
      return transformOutsideInlineCode(seg.text, transformFn);
    })
    .join("\n");
}

function transformOutsideInlineCode(text, transformFn) {
  let result = "";
  let cursor = 0;
  const len = text.length;

  while (cursor < len) {
    const tickStart = text.indexOf("`", cursor);
    if (tickStart === -1) {
      result += transformFn(text.slice(cursor));
      break;
    }

    // Count opening backticks
    let tickEnd = tickStart;
    while (tickEnd < len && text[tickEnd] === "`") tickEnd += 1;
    const tickCount = tickEnd - tickStart;

    // Find matching closing run of exact length `tickCount`
    let searchPos = tickEnd;
    let closeStart = -1;
    while (searchPos < len) {
      const nextTick = text.indexOf("`", searchPos);
      if (nextTick === -1) break;
      let nextEnd = nextTick;
      while (nextEnd < len && text[nextEnd] === "`") nextEnd += 1;
      if (nextEnd - nextTick === tickCount) {
        closeStart = nextTick;
        break;
      }
      searchPos = nextEnd;
    }

    if (closeStart === -1) {
      // Unclosed backtick run — treat literally as prose up through tickEnd
      result += transformFn(text.slice(cursor, tickEnd));
      cursor = tickEnd;
    } else {
      if (tickStart > cursor) {
        result += transformFn(text.slice(cursor, tickStart));
      }
      const codeEnd = closeStart + tickCount;
      result += text.slice(tickStart, codeEnd);
      cursor = codeEnd;
    }
  }

  return result;
}

function encodeTexEntities(tex) {
  return Array.from(String(tex ?? "").trim(), (ch) => `&#${ch.codePointAt(0)};`).join("");
}

/**
 * Normalize LaTeX delimiters (`\[...\]`, `\(...\)`, `$$...$$`, and `<latex>...</latex>`)
 * into `<latex>` tags with numeric-entity encoded TeX so Markdown parsing cannot corrupt
 * subscripts or symbols. Leaves fenced and inline code untouched.
 */
export function convertLatexDelimiters(markdown) {
  if (!markdown) return "";
  const latexRe =
    /<latex(\s[^>]*)?>([\s\S]*?)<\/latex>|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$\$([\s\S]*?)\$\$/gi;

  return transformOutsideCode(markdown, (chunk) =>
    chunk.replace(latexRe, (_match, attrs, tagTex, bracketTex, parenTex, dollarTex) => {
      let tex = "";
      let isDisplay = false;
      if (tagTex !== undefined) {
        tex = tagTex;
        isDisplay = /\bdata-display\s*=\s*["']?true["']?/i.test(attrs || "");
      } else if (bracketTex !== undefined) {
        tex = bracketTex;
        isDisplay = true;
      } else if (parenTex !== undefined) {
        tex = parenTex;
        isDisplay = false;
      } else {
        tex = dollarTex ?? "";
        isDisplay = true;
      }
      const displayAttr = isDisplay ? ' data-display="true"' : "";
      return `<latex${displayAttr}>${encodeTexEntities(tex)}</latex>`;
    }),
  );
}

/**
 * Rewrite Agent Zero `img://`, `file://`, and valid base64 `<image>` tags into
 * same-origin URLs / safe data-URI `<img>` tags outside code blocks and inline code.
 */
export function rewriteMediaUrls(markdown) {
  if (!markdown) return "";
  return transformOutsideCode(markdown, (chunk) => {
    let out = chunk.replace(/<image>([\s\S]*?)<\/image>/gi, (_match, payload) => {
      const compact = String(payload || "").replace(/\s+/g, "");
      if (
        !compact ||
        compact.length > MAX_INLINE_IMAGE_BASE64_CHARS ||
        !SAFE_BASE64_RE.test(compact)
      ) {
        return "";
      }
      return `<img src="data:image/jpeg;base64,${compact}" alt="Image Attachment" />`;
    });
    out = out.replace(/img:\/\/([^\s"'<>()]+)/g, (_m, path) => {
      return `/api/image_get?path=${encodeMediaPathParam(path)}`;
    });
    out = out.replace(/file:\/\/([^\s"'<>()]+)/g, (_m, path) => {
      return `/api/download_work_dir_file?path=${encodeMediaPathParam(path)}`;
    });
    return out;
  });
}

export function preprocessMarkdown(markdown) {
  if (markdown == null || markdown === "") return "";
  return rewriteMediaUrls(convertLatexDelimiters(String(markdown)));
}

export function aceModeForLanguage(language) {
  if (!language || typeof language !== "string") return "";
  const normalized = language.trim().toLowerCase();
  if (!normalized || normalized.length > 32) return "";
  if (Object.prototype.hasOwnProperty.call(ACE_LANGUAGE_ALIASES, normalized)) {
    const mapped = ACE_LANGUAGE_ALIASES[normalized];
    return BUNDLED_ACE_MODES.has(mapped) ? mapped : "";
  }
  return BUNDLED_ACE_MODES.has(normalized) ? normalized : "";
}

export function buildHeadingId(msgNo, index) {
  const safeNo = String(msgNo ?? 0).replace(/[^A-Za-z0-9_-]/g, "") || "0";
  const safeIdx = Number.isInteger(index) && index >= 0 ? index : 0;
  return `chatora-h-${safeNo}-${safeIdx}`;
}

/**
 * Assign stable unique IDs (`chatora-h-<msgNo>-<index>`) to H1–H4 headings outside
 * `<details>` blocks using real DOM parsing (never regex HTML mutation).
 * Fails closed (returns untouched HTML + empty headings) when no DOMParser is available.
 */
export function assignHeadingIdsInHtml(html, msgNo = 0, options = {}) {
  if (!html || typeof html !== "string") {
    return { html: "", headings: [] };
  }

  const ParserCtor = options.DOMParser || globalThis.DOMParser;
  if (typeof ParserCtor !== "function") {
    return { html, headings: [] };
  }

  const doc = new ParserCtor().parseFromString(html, "text/html");
  if (!doc?.body) {
    return { html, headings: [] };
  }

  const headings = [];
  let headingIndex = 0;
  const numericNo = Number.isFinite(Number(msgNo)) ? Number(msgNo) : msgNo;

  doc.body.querySelectorAll("h1, h2, h3, h4").forEach((el) => {
    if (typeof el.closest === "function" && el.closest("details")) return;
    const id = buildHeadingId(msgNo, headingIndex);
    headingIndex += 1;
    el.setAttribute("id", id);
    const plainText = String(el.textContent || "")
      .replace(/\s+/g, " ")
      .trim();
    headings.push({
      id,
      level: Number(String(el.tagName || "H1").slice(1)) || 1,
      text: plainText || `Section ${headingIndex}`,
      msgNo: numericNo,
    });
  });

  return { html: doc.body.innerHTML, headings };
}

function stripInlineStylesFromHtml(html, options = {}) {
  if (!html || typeof html !== "string") return "";
  const ParserCtor = options.DOMParser || globalThis.DOMParser;
  if (typeof ParserCtor !== "function") return html;
  const doc = new ParserCtor().parseFromString(html, "text/html");
  if (!doc?.body) return html;
  doc.body.querySelectorAll("[style]").forEach((el) => {
    el.removeAttribute("style");
  });
  return doc.body.innerHTML;
}

let _browserDepsPromise = null;

async function loadBrowserMarkdownDeps() {
  if (!_browserDepsPromise) {
    _browserDepsPromise = Promise.all([
      import("/vendor/marked/marked.esm.js"),
      import("/js/safe-markdown.js"),
      import("/js/html-links.js"),
    ]).then(([markedMod, safeMod, linksMod]) => ({
      marked: markedMod.marked,
      sanitizeHtml: safeMod.sanitizeHtml,
      addBlankTargetsToLinks: linksMod.addBlankTargetsToLinks,
    }));
  }
  return _browserDepsPromise;
}

/**
 * Render Markdown to sanitized HTML using Agent Zero's vendored `marked`, `DOMPurify`
 * (`sanitizeHtml` with `allowDataImages: true, allowLatex: true`), and link target helper.
 */
export async function renderMarkdownToSafeHtml(markdown, options = {}) {
  const preprocessed = preprocessMarkdown(markdown);
  if (!preprocessed) return "";

  let { marked, sanitizeHtml, addBlankTargetsToLinks } = options;
  if (!marked || !sanitizeHtml || !addBlankTargetsToLinks) {
    const browserDeps = await loadBrowserMarkdownDeps();
    marked = marked || browserDeps.marked;
    sanitizeHtml = sanitizeHtml || browserDeps.sanitizeHtml;
    addBlankTargetsToLinks = addBlankTargetsToLinks || browserDeps.addBlankTargetsToLinks;
  }

  let html = marked.parse(preprocessed, { breaks: true, gfm: true });
  html = sanitizeHtml(html, { allowDataImages: true, allowLatex: true });
  if (options.openExternalLinksInNewTab !== false && addBlankTargetsToLinks) {
    html = addBlankTargetsToLinks(html);
  }
  if (options.stripInlineStyles !== false) {
    html = stripInlineStylesFromHtml(html, options);
  }
  return html;
}

// ---------------------------------------------------------------------------
// Browser DOM enhancement helpers (KaTeX, sticky tables, Ace static highlight)
// ---------------------------------------------------------------------------

async function copyTextWithFallback(text) {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  if (typeof document === "undefined" || !document.body) {
    throw new Error("Clipboard API unavailable");
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.top = "-9999px";
  textarea.style.left = "-9999px";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  try {
    textarea.focus();
    textarea.select();
    const ok = typeof document.execCommand === "function" && document.execCommand("copy");
    if (!ok) {
      throw new Error("execCommand copy failed");
    }
  } finally {
    textarea.remove();
  }
}

let _aceHighlighterPromise = null;

function loadAceStaticHighlighter() {
  if (typeof document === "undefined" || !globalThis.ace?.require) {
    return Promise.reject(new Error("ACE editor runtime unavailable"));
  }
  if (_aceHighlighterPromise) return _aceHighlighterPromise;
  _aceHighlighterPromise = new Promise((resolve, reject) => {
    try {
      globalThis.ace.config?.set?.("basePath", "/vendor/ace-min");
    } catch {
      // Ignore if basePath is already locked.
    }
    let existing = null;
    try {
      existing = globalThis.ace.require("ace/ext/static_highlight");
    } catch {
      existing = null;
    }
    if (existing?.render) {
      resolve(existing);
      return;
    }
    const script = document.createElement("script");
    script.src = "/vendor/ace-min/ext-static_highlight.js";
    script.onload = () => {
      try {
        const loaded = globalThis.ace?.require?.("ace/ext/static_highlight");
        if (loaded?.render) {
          resolve(loaded);
          return;
        }
      } catch {
        // Handled below
      }
      _aceHighlighterPromise = null;
      reject(new Error("ACE static highlighter unavailable"));
    };
    script.onerror = () => {
      _aceHighlighterPromise = null;
      reject(new Error("Failed to load ACE static highlighter"));
    };
    document.head.appendChild(script);
  });
  return _aceHighlighterPromise;
}

function detectCodeLanguage(codeEl) {
  if (!codeEl?.classList) return "";
  for (const cls of codeEl.classList) {
    if (cls.startsWith("language-")) return cls.slice("language-".length);
    if (cls.startsWith("lang-")) return cls.slice("lang-".length);
  }
  return "";
}

async function highlightCodeElement(codeEl, language, isDarkTheme) {
  const aceMode = aceModeForLanguage(language);
  if (!aceMode || !globalThis.ace?.require) return;
  const source = codeEl.textContent || "";
  if (!source.trim()) return;

  try {
    const [highlighter, browserDeps] = await Promise.all([
      loadAceStaticHighlighter(),
      loadBrowserMarkdownDeps(),
    ]);
    const sanitizeHtml = browserDeps?.sanitizeHtml;
    if (typeof sanitizeHtml !== "function") return;
    const theme = isDarkTheme ? "ace/theme/github_dark" : "ace/theme/github";
    const mode = `ace/mode/${aceMode}`;
    highlighter.render(source, mode, theme, 1, true, (result) => {
      if (!result?.html || !codeEl.isConnected) return;
      codeEl.innerHTML = sanitizeHtml(result.html);
      codeEl.classList.add("chatora-code-highlighted");
    });
  } catch {
    // Graceful degradation: leave plain preformatted <code> text intact.
  }
}

export function renderLatexInContainer(container) {
  if (!container || !globalThis.katex?.render) return;
  container.querySelectorAll("latex").forEach((element) => {
    if (element.dataset.chatoraKatexDone === "true") return;
    try {
      globalThis.katex.render(element.textContent || "", element, {
        displayMode: element.dataset.display === "true",
        throwOnError: false,
        trust: false,
        maxSize: 10,
        maxExpand: 200,
      });
      element.dataset.chatoraKatexDone = "true";
    } catch {
      // Leave raw TeX text visible if KaTeX throws unexpectedly.
    }
  });
}

export function enhanceTablesInContainer(container) {
  if (!container) return;
  container.querySelectorAll("table").forEach((table) => {
    if (table.parentElement?.classList?.contains("chatora-table-wrap")) return;
    const wrap = document.createElement("div");
    wrap.className = "chatora-table-wrap";
    if (table.querySelector("thead")) {
      wrap.dataset.chatoraStickyTable = "true";
    }
    table.parentNode?.insertBefore(wrap, table);
    wrap.appendChild(table);
  });
}

export function enhanceCodeBlocksInContainer(
  container,
  { isDarkTheme = false, syntaxHighlighting = true } = {},
) {
  if (!container) return;
  container.querySelectorAll("pre").forEach((pre) => {
    if (pre.parentElement?.classList?.contains("chatora-code-block")) return;
    const code = pre.querySelector("code");
    if (!code) return;

    const language = detectCodeLanguage(code);
    const rawSource = code.textContent || "";

    const wrapper = document.createElement("div");
    wrapper.className = "chatora-code-block";

    const header = document.createElement("div");
    header.className = "chatora-code-header";

    const langBadge = document.createElement("span");
    langBadge.className = "chatora-code-lang";
    langBadge.textContent = language || "text";

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "chatora-code-copy";
    copyBtn.textContent = "Copy";
    copyBtn.setAttribute("aria-label", `Copy ${language || "code"} snippet`);
    copyBtn.addEventListener("click", async () => {
      try {
        await copyTextWithFallback(rawSource);
        copyBtn.textContent = "Copied";
        copyBtn.classList.add("is-copied");
        globalThis.setTimeout(() => {
          copyBtn.textContent = "Copy";
          copyBtn.classList.remove("is-copied");
        }, 1400);
      } catch {
        copyBtn.textContent = "Failed";
        globalThis.setTimeout(() => {
          copyBtn.textContent = "Copy";
        }, 1400);
      }
    });

    header.append(langBadge, copyBtn);
    pre.parentNode?.insertBefore(wrapper, pre);
    wrapper.append(header, pre);

    if (syntaxHighlighting && language) {
      highlightCodeElement(code, language, isDarkTheme);
    }
  });
}

/**
 * Post-process a rendered DOM container inside Chatora:
 * renders KaTeX math, wraps tables with sticky-header support, adds code-block headers/Copy,
 * and triggers async Ace syntax highlighting.
 */
export function enhanceRenderedContainer(container, options = {}) {
  if (!container) return;
  renderLatexInContainer(container);
  enhanceTablesInContainer(container);
  enhanceCodeBlocksInContainer(container, options);
}
