import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const MiniMD = require("../../assets/markdown.js");
const R = (md) => MiniMD.render(md);

test("HTML is escaped, never interpreted", () => {
  const html = R("<script>alert(1)</script> & <img src=x onerror=alert(1)>");
  assert.ok(!html.includes("<script"));
  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("&lt;script&gt;"));
  assert.ok(html.includes("&amp;"));
});

test("escapeHtml escapes quotes too", () => {
  assert.equal(MiniMD.escapeHtml(`<a href="x">'&'</a>`), "&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;");
});

test("bold and inline code", () => {
  assert.equal(MiniMD.renderInline("**b**"), "<strong>b</strong>");
  assert.equal(MiniMD.renderInline("`c`"), "<code>c</code>");
  assert.equal(MiniMD.renderInline("`**not bold** <b>`"), "<code>**not bold** &lt;b&gt;</code>");
});

test("only https links get an href", () => {
  const bad = MiniMD.renderInline("[x](javascript:alert(1))");
  assert.ok(!bad.includes("href"), bad);
  assert.ok(!MiniMD.renderInline("[x](http://example.com)").includes("href"));
  const good = MiniMD.renderInline("[문서](https://docs.python.org/3/library/stdtypes.html)");
  assert.ok(good.includes('href="https://docs.python.org/3/library/stdtypes.html"'), good);
  assert.ok(good.includes('target="_blank"') && good.includes('rel="noopener noreferrer"'));
  assert.ok(good.includes(">문서</a>"));
});

test("a quote in a link cannot break out of the attribute", () => {
  const html = MiniMD.renderInline('[x](https://docs.python.org/3/"onmouseover="alert(1))');
  assert.ok(!html.includes('"onmouseover="'), html);
});

test("paragraphs and line breaks", () => {
  assert.equal(R("첫 줄\n둘째 줄\n\n새 문단"), "<p>첫 줄<br>둘째 줄</p>\n<p>새 문단</p>");
});

test("unordered list", () => {
  assert.equal(R("- 하나\n- **둘**"), "<ul><li>하나</li><li><strong>둘</strong></li></ul>");
});

test("ordered list", () => {
  assert.equal(R("1. 하나\n2. 둘"), "<ol><li>하나</li><li>둘</li></ol>");
});

test("heading ###", () => {
  assert.equal(R("### 제목 `x`"), "<h3>제목 <code>x</code></h3>");
});

test("blockquote", () => {
  assert.equal(R("> 인용 **굵게**\n> 둘째 줄"), "<blockquote>인용 <strong>굵게</strong><br>둘째 줄</blockquote>");
});

test("fenced code block is escaped and not formatted", () => {
  const html = R("```python\nif a < b and **x**:\n    print('<b>')\n```");
  assert.equal(html, "<pre class=\"md-code\"><code>if a &lt; b and **x**:\n    print(&#39;&lt;b&gt;&#39;)</code></pre>");
});

test("table with header and inline formatting", () => {
  const html = R("| 연산 | 예 |\n|---|:---:|\n| `//` | `7 // 2` |\n| 거듭제곱 | **1024** |");
  assert.equal(html,
    "<table><thead><tr><th>연산</th><th>예</th></tr></thead><tbody>" +
    "<tr><td><code>//</code></td><td><code>7 // 2</code></td></tr>" +
    "<tr><td>거듭제곱</td><td><strong>1024</strong></td></tr></tbody></table>");
});

test("escaped pipe inside a table cell", () => {
  const html = R("| 식 | 뜻 |\n|---|---|\n| `a \\| b` | 합집합 |");
  assert.ok(html.includes("<td><code>a | b</code></td>"), html);
});

test("blocks in sequence", () => {
  const html = R("문단\n- 목록\n\n```\ncode\n```\n끝");
  assert.equal(html, "<p>문단</p>\n<ul><li>목록</li></ul>\n<pre class=\"md-code\"><code>code</code></pre>\n<p>끝</p>");
});

test("empty and non-string input", () => {
  assert.equal(R(""), "");
  assert.equal(R(null), "");
});
