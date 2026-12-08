import { spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const server = join(root, "Server", "dist", "main.js");

if (!existsSync(server)) {
  console.error("[e2e] Server build is missing. Run `npm run build` first.");
  process.exit(1);
}

const data = mkdtempSync(join(tmpdir(), "obvs-e2e-"));
const env = {
  ...process.env,
  OBVS_HOST: "127.0.0.1",
  OBVS_PORT: "3200",
  OBVS_BROADCAST_PORT: "3201",
  OBVS_ADMIN_PORT: "3202",
  OBVS_ADMIN_KEY: "e2e-admin",
  OBVS_AUTH_KEY: "e2e-ingest",
  OBVS_DATA_DIR: data,
  OBVS_FRONTEND_DIR: join(root, "Frontend", "dist"),
  OBVS_GEP_CAPTURE: "0",
};

const child = spawn(process.execPath, [server], {
  cwd: root,
  env,
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => child.kill(signal));
}
child.once("exit", (code) => process.exit(code ?? 0));
