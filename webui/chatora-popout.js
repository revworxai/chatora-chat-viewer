// Chatora Chat Viewer — standalone print-ready Pop-out Tab generator.
// Pure helpers avoid global window assumptions so they run cleanly in Node (`node --test`).

import { escapeHtml } from "./chatora-render.js";

const VALID_THEMES = new Set([
  "whitey",
  "github",
  "gothic",
  "newsprint",
  "night",
  "pixyll",
]);

const VALID_WIDTHS = new Set(["paper", "wide", "full"]);

const FORBIDDEN_POPOUT_SELECTOR = [
  "template",
  "script",
  "iframe",
  "object",
  "embed",
  "base",
  "form",
  "meta",
  "link",
  "style",
  "noscript",
  "applet",
].join(", ");

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp|bmp);base64,[a-z0-9+/=\s]+$/i;
const SAFE_URL_SCHEME_RE = /^(?:https?:|mailto:|tel:)/i;
const URL_ATTRS = new Set(["href", "src", "action", "formaction", "xlink:href"]);

export const POPOUT_INLINE_SCRIPT = `(function () {
  function copyFallback(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text);
    }
    return new Promise(function (resolve, reject) {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      try {
        ta.focus();
        ta.select();
        var ok = typeof document.execCommand === "function" && document.execCommand("copy");
        if (ok) resolve();
        else reject(new Error("copy failed"));
      } catch (err) {
        reject(err);
      } finally {
        ta.remove();
      }
    });
  }

  var printBtn = document.getElementById("chatora-popout-print");
  if (printBtn) {
    printBtn.addEventListener("click", function () { window.print(); });
  }
  var copyButtons = document.querySelectorAll(".chatora-code-copy");
  copyButtons.forEach(function (btn) {
    btn.addEventListener("click", function () {
      var block = btn.closest(".chatora-code-block");
      var codeEl = block && block.querySelector("pre");
      var text = codeEl ? codeEl.textContent || "" : "";
      if (!text) return;
      var prev = btn.textContent || "Copy";
      copyFallback(text).then(function () {
        btn.textContent = "Copied";
        setTimeout(function () { btn.textContent = prev; }, 1600);
      }).catch(function () {
        btn.textContent = "Failed";
        setTimeout(function () { btn.textContent = prev; }, 1600);
      });
    });
  });
})();`;

// Exact SHA-256 of POPOUT_INLINE_SCRIPT (UTF-8), enforced in Content-Security-Policy and verified in tests.
export const POPOUT_SCRIPT_SHA256 = "k1QcWe453QgCpCmW6i45wtd2+VZlxOQy2gVVrjCN8xg=";

function safeTheme(theme) {
  return VALID_THEMES.has(theme) ? theme : "whitey";
}

function safeWidth(width) {
  return VALID_WIDTHS.has(width) ? width : "wide";
}

function clampFontSize(size) {
  const num = Number(size);
  if (!Number.isFinite(num)) return 16;
  return Math.min(22, Math.max(13, Math.round(num)));
}

function normalizeOrigin(origin) {
  if (!origin || typeof origin !== "string") return "";
  const trimmed = origin.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s"'<>]+$/i.test(trimmed)) return "";
  return trimmed;
}

function isSafePopoutUrl(value, attrName) {
  const normalized = String(value || "").trim();
  if (!normalized) return true;
  if (normalized.startsWith("#")) return true;
  if (normalized.startsWith("/") && !normalized.startsWith("//")) return true;
  if (attrName === "src" && SAFE_DATA_IMAGE_RE.test(normalized)) return true;
  if (SAFE_URL_SCHEME_RE.test(normalized)) return true;
  return false;
}

/**
 * Sanitize a detached DOM subtree in-place before embedding in a same-origin pop-out document.
 * Strips Alpine `<template>` and directives, active/embedded tags, inline `on*` handlers,
 * unsafe URL schemes, non-KaTeX `style` attributes, and non-KaTeX `<svg>`/`<math>` elements.
 */
export function sanitizePopoutNode(rootEl) {
  if (!rootEl || typeof rootEl.querySelectorAll !== "function") return;

  rootEl.querySelectorAll(FORBIDDEN_POPOUT_SELECTOR).forEach((el) => {
    el.remove();
  });

  rootEl.querySelectorAll("svg, math").forEach((el) => {
    if (typeof el.closest === "function" && el.closest(".katex")) return;
    el.remove();
  });

  rootEl.querySelectorAll("*").forEach((el) => {
    const attrs = Array.from(el.attributes || []);
    const insideKatex = typeof el.closest === "function" && Boolean(el.closest(".katex"));
    for (const attr of attrs) {
      const name = String(attr.name || "").toLowerCase();
      if (
        name.startsWith("on") ||
        name.startsWith("x-") ||
        name.startsWith("@") ||
        name.startsWith(":") ||
        name === "srcdoc"
      ) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (name === "style" && !insideKatex) {
        el.removeAttribute(attr.name);
        continue;
      }
      if (URL_ATTRS.has(name) && !isSafePopoutUrl(attr.value, name)) {
        el.removeAttribute(attr.name);
      }
    }
  });
}

/**
 * Rebase root-relative `src="/..."` and `href="/..."` element attributes to absolute origin URLs
 * without touching `<pre><code>` or text nodes.
 */
export function rebasePopoutAssetUrlsInNode(rootEl, origin) {
  const safeOrigin = normalizeOrigin(origin);
  if (!safeOrigin || !rootEl || typeof rootEl.querySelectorAll !== "function") return;

  rootEl.querySelectorAll("[src], [href]").forEach((el) => {
    for (const attr of ["src", "href"]) {
      if (!el.hasAttribute?.(attr)) continue;
      const val = String(el.getAttribute(attr) || "");
      if (val.startsWith("/") && !val.startsWith("//")) {
        el.setAttribute(attr, `${safeOrigin}${val}`);
      }
    }
  });
}

/**
 * Clone a live `.chatora-article` DOM element, sanitize it via DOM traversal,
 * and rebase root-relative asset URLs for the same-origin Blob pop-out tab.
 */
export function extractSanitizedPopoutHtml(articleEl, origin = "") {
  if (!articleEl || typeof articleEl.cloneNode !== "function") return "";
  const clone = articleEl.cloneNode(true);
  sanitizePopoutNode(clone);
  rebasePopoutAssetUrlsInNode(clone, origin);
  return String(clone.innerHTML || "");
}

/**
 * Sanitize an HTML string for pop-out embedding using real DOM parsing and/or injected DOMPurify.
 * Never mutates HTML with regexes; fails closed (returns empty string) if neither DOMParser nor
 * `deps.sanitizeHtml` is available.
 */
export function sanitizePopoutArticleHtml(articleHtml, deps = {}) {
  let html = String(articleHtml || "");
  if (!html) return "";

  const hasSanitizer = typeof deps.sanitizeHtml === "function";
  const ParserCtor = deps.DOMParser || globalThis.DOMParser;
  const hasParser = typeof ParserCtor === "function";

  if (!hasSanitizer && !hasParser) {
    // Fail closed: never ship unsanitized HTML without DOMPurify or a real HTML parser.
    return "";
  }

  if (hasSanitizer) {
    html = String(deps.sanitizeHtml(html, { allowDataImages: true, allowLatex: true }) || "");
  }

  if (hasParser) {
    const doc = new ParserCtor().parseFromString(html, "text/html");
    if (!doc?.body) return "";
    sanitizePopoutNode(doc.body);
    return doc.body.innerHTML;
  }

  return html;
}

/**
 * Rewrite root-relative `src="/..."` and `href="/..."` attributes to absolute origin URLs
 * using real DOM attribute traversal (never regex across text/code nodes).
 */
export function rewritePopoutAssetUrls(html, origin, deps = {}) {
  const safeOrigin = normalizeOrigin(origin);
  if (!safeOrigin || !html) return String(html || "");
  const ParserCtor = deps.DOMParser || globalThis.DOMParser;
  if (typeof ParserCtor !== "function") {
    return String(html);
  }
  const doc = new ParserCtor().parseFromString(String(html), "text/html");
  if (!doc?.body) return String(html);
  rebasePopoutAssetUrlsInNode(doc.body, safeOrigin);
  return doc.body.innerHTML;
}

export function buildPopoutCsp(origin) {
  const safeOrigin = normalizeOrigin(origin);
  const originPrefix = safeOrigin ? `${safeOrigin} ` : "";
  return [
    "default-src 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "form-action 'none'",
    `style-src ${originPrefix}'unsafe-inline'`,
    `font-src ${originPrefix}data:`,
    `img-src ${originPrefix}data:`,
    `script-src 'sha256-${POPOUT_SCRIPT_SHA256}'`,
  ].join("; ");
}

/**
 * Build a complete standalone HTML document styled with the active Chatora theme,
 * KaTeX stylesheet, vendored fonts, strict Content-Security-Policy, and `@media print` rules.
 */
export function buildPopoutHtml(options = {}) {
  const titleText = String(options.title || "Chatora Chat Viewer").trim() || "Chatora Chat Viewer";
  const safeTitle = escapeHtml(titleText);
  const theme = safeTheme(options.theme);
  const width = safeWidth(options.width);
  const fontSize = clampFontSize(options.fontSize);
  const assetBase = normalizeOrigin(options.origin);
  const csp = buildPopoutCsp(assetBase);

  let rewrittenArticle = "";
  if (options.articleEl && typeof options.articleEl.cloneNode === "function") {
    rewrittenArticle = extractSanitizedPopoutHtml(options.articleEl, assetBase);
  } else {
    const sanitizedArticle = sanitizePopoutArticleHtml(options.articleHtml || "", {
      sanitizeHtml: options.sanitizeHtml,
      DOMParser: options.DOMParser,
    });
    rewrittenArticle = rewritePopoutAssetUrls(sanitizedArticle, assetBase, {
      DOMParser: options.DOMParser,
    });
  }

  const fontsHref = `${assetBase}/vendor/fonts/fonts.css`;
  const katexHref = `${assetBase}/vendor/katex/katex.min.css`;
  const themesHref = `${assetBase}/plugins/chatora/webui/css/chatora-themes.css`;
  const shellHref = `${assetBase}/plugins/chatora/webui/css/chatora-shell.css`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}">
  <title>${safeTitle} — Chatora</title>
  <link rel="stylesheet" href="${escapeHtml(fontsHref)}">
  <link rel="stylesheet" href="${escapeHtml(katexHref)}">
  <link rel="stylesheet" href="${escapeHtml(themesHref)}">
  <link rel="stylesheet" href="${escapeHtml(shellHref)}">
  <style>
    html, body {
      margin: 0;
      padding: 0;
      min-height: 100%;
    }
    body.chatora-popout-body {
      background: var(--chatora-bg);
      color: var(--chatora-text);
      font-family: var(--chatora-font-body);
      font-size: var(--chatora-font-size, ${fontSize}px);
      line-height: 1.7;
      -webkit-font-smoothing: antialiased;
    }
    .chatora-popout-bar {
      position: sticky;
      top: 0;
      z-index: 10;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.75rem;
      padding: 0.55rem 1.25rem;
      background: var(--chatora-bg-chrome);
      border-bottom: 1px solid var(--chatora-border);
      font-family: "Rubik", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      font-size: 13px;
    }
    .chatora-popout-bar-title {
      font-weight: 600;
      color: var(--chatora-text-heading);
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .chatora-popout-bar-actions {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      flex-shrink: 0;
    }
    .chatora-popout-main {
      padding: 2rem 2.25rem 4.5rem;
    }
    .chatora-popout-body .chatora-prose .chatora-table-wrap {
      max-height: none;
      overflow-y: visible;
    }
    .chatora-popout-body .chatora-prose table thead th {
      position: static;
    }
    @media (max-width: 640px) {
      .chatora-popout-main {
        padding: 1.25rem 1rem 3rem;
      }
    }
    @page {
      margin: 15mm 14mm;
    }
    @media print {
      html, body, body.chatora-popout-body {
        background: #ffffff !important;
        color: #1a1a1a !important;
        height: auto !important;
        overflow: visible !important;
      }
      .chatora-popout-bar,
      .chatora-code-copy,
      .chatora-no-print {
        display: none !important;
      }
      .chatora-popout-main {
        padding: 0 !important;
      }
      .chatora-article {
        max-width: 100% !important;
        width: 100% !important;
        margin: 0 !important;
      }
      .chatora-prose .chatora-table-wrap {
        overflow: visible !important;
        max-height: none !important;
      }
      .chatora-prose table {
        page-break-inside: auto;
      }
      .chatora-prose table thead {
        display: table-header-group;
      }
      .chatora-prose table thead th {
        position: static !important;
        background: #f3f4f6 !important;
        color: #111111 !important;
      }
      .chatora-prose tr,
      .chatora-prose blockquote,
      .chatora-prose pre,
      .chatora-prose img,
      .chatora-prose .chatora-code-block {
        break-inside: avoid;
        page-break-inside: avoid;
      }
      .chatora-prose h1,
      .chatora-prose h2,
      .chatora-prose h3,
      .chatora-prose h4 {
        break-after: avoid;
        page-break-after: avoid;
      }
      .chatora-prose pre,
      .chatora-prose pre code {
        white-space: pre-wrap !important;
        word-break: break-word !important;
        overflow: visible !important;
      }
      .chatora-prose a {
        color: inherit !important;
        text-decoration: underline;
      }
    }
  </style>
</head>
<body class="chatora-theme-scope chatora-popout-body" data-chatora-theme="${theme}" style="--chatora-font-size: ${fontSize}px;">
  <header class="chatora-popout-bar" role="banner">
    <span class="chatora-popout-bar-title">${safeTitle}</span>
    <div class="chatora-popout-bar-actions">
      <button type="button" id="chatora-popout-print" class="chatora-btn chatora-btn-primary">Print / Save PDF</button>
    </div>
  </header>
  <main class="chatora-popout-main">
    <article class="chatora-article chatora-prose" data-chatora-width="${width}">
      ${rewrittenArticle}
    </article>
  </main>
  <script>${POPOUT_INLINE_SCRIPT}</script>
</body>
</html>
`;
}

/**
 * Open the rendered Chatora article in a new same-origin browser tab via a Blob URL.
 * Throws if the browser blocks the popup so the caller can show toast feedback.
 */
export function openChatoraPopout(options = {}) {
  const origin =
    options.origin ||
    (typeof globalThis.location?.origin === "string" ? globalThis.location.origin : "");
  const html = buildPopoutHtml({ ...options, origin });
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const blobUrl = URL.createObjectURL(blob);

  const popup = globalThis.open?.(blobUrl, "_blank");
  if (!popup) {
    URL.revokeObjectURL(blobUrl);
    throw new Error("Pop-out tab was blocked by the browser popup blocker.");
  }

  try {
    popup.opener = null;
  } catch {
    // Ignore cross-context opener restrictions.
  }

  setTimeout(() => {
    try {
      URL.revokeObjectURL(blobUrl);
    } catch {
      // Ignore revoke errors.
    }
  }, 60_000);

  return { ok: true, url: blobUrl };
}
