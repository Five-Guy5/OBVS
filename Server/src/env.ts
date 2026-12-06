import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Load the repository's root `.env` without overriding variables already set
 * by the shell. Node 22's loadEnvFile follows the usual dotenv precedence.
 */
export function loadRootEnv(start = dirname(fileURLToPath(import.meta.url))): void {
  let directory = start;

  while (true) {
    const file = join(directory, ".env");
    if (existsSync(file)) {
      process.loadEnvFile(file);
      return;
    }

    const parent = dirname(directory);
    if (parent === directory) return;
    directory = parent;
  }
}
