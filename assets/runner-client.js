/* 파이썬 데일리 실행기 (화면 쪽).
   new PDRunner.Runner({workerUrl, base, harnessUrl, timeoutMs, initTimeoutMs})
   state: "idle" | "loading" | "ready" | "failed". 실행이 timeoutMs를 넘으면 Worker를 끝내고 {timeout:true}로 reject한다.
   다음 실행 때 Worker를 새로 만든다. */
(function (root, factory) {
  const mod = factory();
  if (typeof module === "object" && module.exports) module.exports = mod;
  else root.PDRunner = mod;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function absolute(url) {
    const here = typeof location !== "undefined" ? location.href : undefined;
    return new URL(url, here).href;
  }

  class Runner {
    constructor({ workerUrl, base, harnessUrl, timeoutMs = 5000, initTimeoutMs = 60000 }) {
      this.workerUrl = workerUrl;
      this.base = base.endsWith("/") ? base : base + "/";
      this.harnessUrl = harnessUrl;
      this.timeoutMs = timeoutMs;
      this.initTimeoutMs = initTimeoutMs;
      this.state = "idle";
      this.lastError = null;
      this.onstate = null;
      this._worker = null;
      this._ready = null;
      this._init = null;
      this._harness = null;
      this._pending = new Map();
      this._nextId = 1;
    }

    _setState(state, detail) {
      if (this.state === state) return;
      this.state = state;
      if (typeof this.onstate === "function") {
        try {
          this.onstate(state, detail);
        } catch (e) {
          /* 화면 쪽 오류가 실행기를 멈추지 않게 */
        }
      }
    }

    _kill(reason) {
      if (this._worker) {
        this._worker.terminate();
        this._worker = null;
      }
      this._ready = null;
      if (this._init) {
        this._init.reject(new Error(reason || "stopped"));
        this._init = null;
      }
      for (const job of this._pending.values()) {
        clearTimeout(job.timer);
        job.reject({ terminated: true, reason });
      }
      this._pending.clear();
    }

    _onMessage(msg) {
      if (!msg) return;
      if (msg.type === "ready" && this._init) {
        this._init.resolve();
        this._init = null;
      } else if (msg.type === "init-error" && this._init) {
        this._init.reject(new Error(msg.message || "init failed"));
        this._init = null;
      } else if (msg.type === "result") {
        const job = this._pending.get(msg.id);
        if (!job) return;
        this._pending.delete(msg.id);
        clearTimeout(job.timer);
        job.resolve(msg.result);
      }
    }

    ensure() {
      if (this._ready) return this._ready;
      this._setState("loading");
      const attempt = (async () => {
        if (this._harness === null) {
          const resp = await fetch(this.harnessUrl);
          if (!resp.ok) throw new Error(`채점기를 불러오지 못했어요 (HTTP ${resp.status})`);
          this._harness = await resp.text();
        }
        const worker = new Worker(this.workerUrl);
        this._worker = worker;
        worker.onmessage = (ev) => this._onMessage(ev.data);
        worker.onerror = (ev) => {
          if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
          if (this._init) {
            this._init.reject(new Error((ev && ev.message) || "worker error"));
            this._init = null;
          }
        };
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error("파이썬을 불러오는 시간이 너무 오래 걸려요")), this.initTimeoutMs);
          this._init = {
            resolve: () => { clearTimeout(timer); resolve(); },
            reject: (err) => { clearTimeout(timer); reject(err); },
          };
          worker.postMessage({ type: "init", base: absolute(this.base), harness: this._harness });
        });
        this._setState("ready");
      })();
      this._ready = attempt.catch((err) => {
        this._kill("init failed");
        this.lastError = String((err && err.message) || err);
        this._setState("failed", this.lastError);
        throw err;
      });
      return this._ready;
    }

    run(request) {
      return this.ensure().then(() => new Promise((resolve, reject) => {
        const id = this._nextId++;
        const timer = setTimeout(() => {
          this._pending.delete(id);
          this._kill("timeout");
          this._setState("idle");
          reject({ timeout: true });
        }, this.timeoutMs);
        this._pending.set(id, { resolve, reject, timer });
        this._worker.postMessage({ type: "run", id, request });
      }));
    }
  }

  return { Runner };
});
