/* 파이썬 데일리 MiniMD: 호 JSON의 제한된 마크다운을 안전한 HTML로 바꾼다.
   모든 글자는 먼저 이스케이프하므로 원고 속 HTML은 글자 그대로 보인다.
   지원: 문단(줄바꿈은 <br>), **굵게**, `코드`, [글](https://…), - 목록, 1. 목록, ### 제목, 표, ``` 코드 블록, > 인용 */
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else root.MiniMD = mod;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

  function escapeHtml(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) => ESC[c]);
  }

  function formatText(text) {
    let h = escapeHtml(text);
    h = h.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
    h = h.replace(/\[([^\]]+)\]\(([^()\s]+)\)/g, (m, label, url) =>
      /^https:\/\//.test(url)
        ? `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`
        : label);
    return h;
  }

  function renderInline(s) {
    // 코드 조각을 먼저 떼어 내서 그 안은 서식을 적용하지 않는다.
    return String(s ?? "")
      .split(/(`[^`\n]+`)/)
      .map((part, i) => (i % 2 === 1 ? `<code>${escapeHtml(part.slice(1, -1))}</code>` : formatText(part)))
      .join("");
  }

  const FENCE = /^```[\w+-]*\s*$/;
  const HEADING = /^### /;
  const UL = /^- /;
  const OL = /^\d+\. /;
  const QUOTE = /^> ?/;
  const TABLE_SEP = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;

  function isTableStart(lines, i) {
    return /^\s*\|/.test(lines[i]) && i + 1 < lines.length && TABLE_SEP.test(lines[i + 1]);
  }

  function startsBlock(lines, i) {
    const line = lines[i];
    return FENCE.test(line) || HEADING.test(line) || UL.test(line) || OL.test(line) || QUOTE.test(line) || isTableStart(lines, i);
  }

  function splitRow(line) {
    let row = line.trim();
    if (row.startsWith("|")) row = row.slice(1);
    if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
    return row.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
  }

  function renderList(lines, i, marker, tag) {
    const items = [];
    while (i < lines.length && marker.test(lines[i])) {
      let item = renderInline(lines[i].replace(marker, ""));
      i++;
      // 들여쓴 다음 줄은 같은 항목의 줄바꿈으로 본다.
      while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !marker.test(lines[i])) {
        item += "<br>" + renderInline(lines[i].trim());
        i++;
      }
      items.push(`<li>${item}</li>`);
    }
    return [`<${tag}>${items.join("")}</${tag}>`, i];
  }

  function render(md) {
    const lines = String(md ?? "").replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) {
        i++;
        continue;
      }
      if (FENCE.test(line)) {
        const buf = [];
        i++;
        while (i < lines.length && !/^```\s*$/.test(lines[i])) buf.push(lines[i++]);
        i++;
        out.push(`<pre class="md-code"><code>${escapeHtml(buf.join("\n"))}</code></pre>`);
        continue;
      }
      if (HEADING.test(line)) {
        out.push(`<h3>${renderInline(line.slice(4).trim())}</h3>`);
        i++;
        continue;
      }
      if (isTableStart(lines, i)) {
        const head = splitRow(line).map((c) => `<th>${renderInline(c)}</th>`).join("");
        const rows = [];
        i += 2;
        while (i < lines.length && /^\s*\|/.test(lines[i])) {
          rows.push(`<tr>${splitRow(lines[i]).map((c) => `<td>${renderInline(c)}</td>`).join("")}</tr>`);
          i++;
        }
        out.push(`<table><thead><tr>${head}</tr></thead><tbody>${rows.join("")}</tbody></table>`);
        continue;
      }
      if (UL.test(line) || OL.test(line)) {
        const [html, next] = UL.test(line) ? renderList(lines, i, UL, "ul") : renderList(lines, i, OL, "ol");
        out.push(html);
        i = next;
        continue;
      }
      if (QUOTE.test(line)) {
        const buf = [];
        while (i < lines.length && QUOTE.test(lines[i])) buf.push(renderInline(lines[i++].replace(QUOTE, "")));
        out.push(`<blockquote>${buf.join("<br>")}</blockquote>`);
        continue;
      }
      const buf = [];
      while (i < lines.length && lines[i].trim() && (buf.length === 0 || !startsBlock(lines, i))) {
        buf.push(renderInline(lines[i++]));
      }
      out.push(`<p>${buf.join("<br>")}</p>`);
    }
    return out.join("\n");
  }

  return { escapeHtml, renderInline, render };
});
