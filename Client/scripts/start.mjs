import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const clientDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const root = resolve(clientDir, "..");
const envFile = join(root, ".env");

// ow-electron reads OW_DEV_KEY before the app's main module runs, so load the
// root environment in the launcher and pass it to the child process.
if (existsSync(envFile)) process.loadEnvFile(envFile);

const cli = join(root, "node_modules", "@overwolf", "ow-electron", "cli.js");
const child = spawn(process.execPath, [cli, "."], {
  cwd: clientDir,
  env: process.env,
  stdio: "inherit",
});

child.on("exit", (code, signal) => {
  if (signal !== null) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 0);
});
