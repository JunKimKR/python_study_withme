/* 파이썬 데일리 실행기 (Web Worker).
   init: Pyodide를 불러오고 harness.py를 실행해 둔다. run: harness의 run_json으로 코드를 돌린다.
   무한 루프는 여기서 멈출 수 없으므로, 화면 쪽(runner-client.js)이 시간이 넘으면 이 Worker를 통째로 끝낸다. */
/* global importScripts, loadPyodide */
"use strict";

let runJson = null;

function errorResult(e) {
  return { error: { type: "RunnerError", message: String((e && e.message) || e), line: null, traceback: "" } };
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  if (msg.type === "init") {
    try {
      importScripts(msg.base + "pyodide.js");
      const pyodide = await loadPyodide({ indexURL: msg.base });
      pyodide.runPython(msg.harness);
      runJson = pyodide.globals.get("run_json");
      self.postMessage({ type: "ready" });
    } catch (e) {
      self.postMessage({ type: "init-error", message: String((e && e.message) || e) });
    }
    return;
  }
  if (msg.type === "run") {
    let result;
    try {
      result = runJson ? JSON.parse(runJson(JSON.stringify(msg.request))) : errorResult("not initialized");
    } catch (e) {
      result = errorResult(e);
    }
    self.postMessage({ type: "result", id: msg.id, result });
  }
};
