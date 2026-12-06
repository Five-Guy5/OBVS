import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { loadRootEnv } from "../src/env.js";

describe("root environment", () => {
  it("loads a root .env and leaves shell values in front", () => {
    const root = mkdtempSync(join(tmpdir(), "obvs-env-"));
    const nested = join(root, "Server", "src");
    const key = "OBVS_ENV_TEST_VALUE";
    const previous = process.env[key];

    try {
      mkdirSync(nested, { recursive: true });
      writeFileSync(join(root, ".env"), `${key}=from-file\n`, "utf8");
      process.env[key] = "from-shell";
      loadRootEnv(nested);
      assert.equal(process.env[key], "from-shell");
    } finally {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
      rmSync(root, { recursive: true, force: true });
    }
  });
});
