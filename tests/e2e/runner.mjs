// 브라우저 실행기 e2e: node tests/e2e/runner.mjs → 마지막 줄 "ALL PASS"면 성공.
// Pyodide는 vendor/pyodide/(npm pack pyodide@0.29.5)에서 읽는다.
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { startServer, REPO } from "./server.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

if (!existsSync(`${REPO}/vendor/pyodide/pyodide.js`)) {
  console.error("vendor/pyodide가 없어요: npm pack pyodide@0.29.5 후 vendor/pyodide에 풀어 주세요.");
  process.exit(1);
}

const server = await startServer(8765);
const browser = await chromium.launch();
const failures = [];
try {
const page = await browser.newPage();
page.on("pageerror", (e) => console.log("pageerror:", e.message));
await page.goto(`${server.base}/tests/e2e/runner.html`);

async function check(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    console.log(`ok   ${name} (${Date.now() - t0}ms)`);
  } catch (e) {
    failures.push(name);
    console.log(`FAIL ${name}: ${e && e.message ? e.message : e}`);
  }
}
function expect(cond, msg) {
  if (!cond) throw new Error(msg);
}

await page.evaluate(() => { window.r = makeRunner("/vendor/pyodide/"); });

await check("run_code print", async () => {
  const res = await page.evaluate(() => r.run({ op: "run_code", code: "print('hi')" }));
  expect(res.stdout === "hi\n" && res.error === null, JSON.stringify(res));
  expect(await page.evaluate(() => r.state) === "ready", "state should be ready");
});

await check("run_tests 1/2", async () => {
  const res = await page.evaluate(() => r.run({
    op: "run_tests", code: "def f(x): return x * 2",
    tests: [{ code: "assert f(2) == 4", hidden: false }, { code: "assert f(3) == 7", hidden: true }],
  }));
  expect(res.passed === 1 && res.total === 2 && res.ok === false, JSON.stringify(res));
});

await check("errors carry type and line", async () => {
  const res = await page.evaluate(() => r.run({ op: "run_code", code: "a = 1\nb = a / 0\n" }));
  expect(res.error && res.error.type === "ZeroDivisionError" && res.error.line === 2, JSON.stringify(res));
});

await check("input() without stdin is EOFError, with stdin works", async () => {
  const a = await page.evaluate(() => r.run({ op: "run_code", code: "input()" }));
  expect(a.error && a.error.type === "EOFError", JSON.stringify(a));
  const b = await page.evaluate(() => r.run({ op: "run_code", code: "print(input())", stdin: "abc\n" }));
  expect(b.stdout === "abc\n", JSON.stringify(b));
});

await check("stdlib modules used by the curriculum import", async () => {
  const code = "import decimal, math, random, datetime, collections, itertools, functools, heapq, bisect, json, re, " +
    "string, statistics, fractions, dataclasses, typing, enum, copy, time, timeit, pathlib, csv, io, operator, " +
    "textwrap, unittest\nprint(decimal.Decimal('2.675').quantize(decimal.Decimal('0.01'), rounding=decimal.ROUND_HALF_UP))";
  const res = await page.evaluate((c) => r.run({ op: "run_code", code: c }), code);
  expect(res.error === null && res.stdout === "2.68\n", JSON.stringify(res));
});

await check("file write/read inside one run", async () => {
  const code = "with open('memo.txt', 'w', encoding='utf-8') as f:\n    f.write('안녕')\nprint(open('memo.txt', encoding='utf-8').read())";
  const res = await page.evaluate((c) => r.run({ op: "run_code", code: c }), code);
  expect(res.stdout === "안녕\n", JSON.stringify(res));
});

await check("huge output is truncated", async () => {
  const res = await page.evaluate(() => r.run({ op: "run_code", code: "for i in range(100000):\n    print('abcdefghij')" }));
  expect(res.stdout.length <= 20000 + 40 && res.stdout.includes("잘렸어요"), String(res.stdout.length));
});

await check("infinite loop times out within 6s, next run works", async () => {
  const out = await page.evaluate(async () => {
    const t0 = performance.now();
    let rejected = null;
    try {
      await r.run({ op: "run_code", code: "while True: pass" });
    } catch (e) {
      rejected = e;
    }
    const elapsed = performance.now() - t0;
    const stateAfter = r.state;
    const next = await r.run({ op: "run_code", code: "print(1 + 1)" });
    return { rejected, elapsed, stateAfter, next };
  });
  expect(out.rejected && out.rejected.timeout === true, JSON.stringify(out.rejected));
  expect(out.elapsed < 6000, `took ${out.elapsed}ms`);
  expect(out.stateAfter === "idle", `state after timeout: ${out.stateAfter}`);
  expect(out.next.stdout === "2\n", JSON.stringify(out.next));
});

await check("onstate reports loading then ready", async () => {
  const states = await page.evaluate(async () => {
    const seen = [];
    const r2 = makeRunner("/vendor/pyodide/");
    r2.onstate = (s) => seen.push(s);
    await r2.run({ op: "run_code", code: "pass" });
    return seen;
  });
  expect(JSON.stringify(states) === JSON.stringify(["loading", "ready"]), JSON.stringify(states));
});

await check("bad base fails within 20s", async () => {
  const out = await page.evaluate(async () => {
    const bad = makeRunner("/nope/");
    const t0 = performance.now();
    let err = null;
    try {
      await bad.run({ op: "run_code", code: "print(1)" });
    } catch (e) {
      err = String(e && e.message ? e.message : e);
    }
    return { state: bad.state, err, elapsed: performance.now() - t0 };
  });
  expect(out.state === "failed" && out.err, JSON.stringify(out));
  expect(out.elapsed < 20000, `took ${out.elapsed}ms`);
});

await check("stdlib modules that need extra packages (info)", async () => {
  const res = await page.evaluate(() => r.run({
    op: "run_code",
    code: "bad = []\nfor m in ['hashlib', 'sqlite3', 'ssl', 'lzma', '_pydecimal']:\n    try:\n        __import__(m)\n    except Exception as e:\n        bad.append(m)\nprint(bad)",
  }));
  console.log(`     info: not importable in the browser: ${res.stdout.trim()}`);
});

} catch (e) {
  failures.push("setup");
  console.log("FAIL setup:", e && e.message ? e.message : e);
} finally {
  await browser.close();
  server.stop();
}
if (failures.length) {
  console.log(`FAILED: ${failures.join(", ")}`);
  process.exit(1);
}
console.log("ALL PASS");
