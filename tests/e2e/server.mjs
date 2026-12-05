// e2e용 정적 서버: python3 -m http.server로 저장소 루트를 띄우고 응답할 때까지 기다린다.
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

export const REPO = fileURLToPath(new URL("../../", import.meta.url));

export async function startServer(port = 8765) {
  const proc = spawn("python3", ["-m", "http.server", String(port), "--bind", "127.0.0.1", "--directory", REPO],
    { stdio: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${base}/index.html`).catch(() => fetch(`${base}/`));
      if (r) break;
    } catch (e) { /* 아직 안 뜸 */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  return { base, stop: () => proc.kill() };
}
