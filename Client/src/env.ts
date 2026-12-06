import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Load the repository root `.env`; shell values keep precedence. */
export function loadRootEnv(start = __dirname): void {
  let directory = start;

  while (true) {
    const file = join(directory, '.env');
    if (existsSync(file)) {
      process.loadEnvFile(file);
      return;
    }

    const parent = dirname(directory);
    if (parent === directory) return;
    directory = parent;
  }
}
