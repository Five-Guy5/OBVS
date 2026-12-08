import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

import { startAdminServer } from "../src/admin.js";
import { DEFAULT_CAPABILITIES, DEFAULT_PRODUCTION, type ServerConfig } from "../src/config.js";
import { MatchRegistry } from "../src/registry.js";
import { GroupStore } from "../src/store.js";

const ADMIN_KEY = "admin-secret";

function portOf(server: Server): number {
  const address = server.address();
  assert.ok(typeof address === "object" && address !== null);
  return address.port;
}

function stop(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

describe("admin static hosting", () => {
  let root: string;
  let server: Server;
  let base: string;

  before(async () => {
    root = mkdtempSync(join(tmpdir(), "obvs-frontend-"));
    mkdirSync(join(root, "static"), { recursive: true });
    mkdirSync(join(root, "assets", "icons"), { recursive: true });
    mkdirSync(join(root, "fonts"), { recursive: true });
    writeFileSync(join(root, "admin.html"), "<!doctype html><title>ADMIN_SHELL</title>");
    writeFileSync(join(root, "index.html"), "<!doctype html><title>OVERLAY_SHELL</title>");
    writeFileSync(join(root, "static", "app.js"), "console.log('app');");
    writeFileSync(join(root, "assets", "icons", "x.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    writeFileSync(join(root, "fonts", "f.woff2"), Buffer.from([0x77, 0x4f, 0x46, 0x32]));

    const config: ServerConfig = {
      port: 0,
      adminPort: 0,
      adminOrigins: [],
      authKey: null,
      capabilities: DEFAULT_CAPABILITIES,
      frontendDir: root,
    };
    server = await startAdminServer(
      config,
      new GroupStore(null, DEFAULT_PRODUCTION),
      ADMIN_KEY,
      new MatchRegistry(),
    );
    base = `http://127.0.0.1:${portOf(server)}`;
  });

  after(async () => {
    await stop(server);
    rmSync(root, { recursive: true, force: true });
  });

  it("serves the admin shell for every admin route", async () => {
    for (const path of ["/admin", "/admin/", "/admin/configure", "/admin/monitoring"]) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.status, 200, path);
      assert.match(await response.text(), /ADMIN_SHELL/, path);
    }
  });

  it("serves the overlay shell for every overlay route", async () => {
    for (const path of ["/live", "/leaderboard", "/agent-select", "/timeout", "/autoswitch"]) {
      const response = await fetch(`${base}${path}`);
      assert.equal(response.status, 200, path);
      assert.match(await response.text(), /OVERLAY_SHELL/, path);
    }
  });

  it("redirects the root and the direct admin entry to /admin", async () => {
    for (const path of ["/", "/admin.html"]) {
      const response = await fetch(`${base}${path}`, { redirect: "manual" });
      assert.equal(response.status, 302, path);
      assert.equal(response.headers.get("location"), "/admin", path);
    }
  });

  it("serves hashed bundles, fonts, and overlay assets", async () => {
    const script = await fetch(`${base}/static/app.js`);
    assert.equal(script.status, 200);
    assert.match(script.headers.get("content-type") ?? "", /text\/javascript/);
    assert.match(script.headers.get("cache-control") ?? "", /immutable/);

    const font = await fetch(`${base}/fonts/f.woff2`);
    assert.equal(font.status, 200);
    assert.match(font.headers.get("content-type") ?? "", /font\/woff2/);

    const image = await fetch(`${base}/assets/icons/x.png`);
    assert.equal(image.status, 200);
    assert.match(image.headers.get("content-type") ?? "", /image\/png/);
  });

  it("never lets a static path escape the frontend directory", async () => {
    const response = await fetch(`${base}/static/%2e%2e/secret.txt`);
    assert.notEqual(response.status, 200);
    assert.doesNotMatch(await response.text(), /ADMIN_SHELL/);
  });

  it("keeps the API authenticated and allows same-origin writes", async () => {
    assert.equal((await fetch(`${base}/groups`)).status, 401);

    const sameOrigin = await fetch(`${base}/groups/static_group/config`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${ADMIN_KEY}`,
        "Content-Type": "application/json",
        Origin: base,
      },
      body: JSON.stringify(DEFAULT_PRODUCTION),
    });
    assert.equal(sameOrigin.status, 201);

    const evil = await fetch(`${base}/groups/static_group/config`, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${ADMIN_KEY}`,
        "Content-Type": "application/json",
        Origin: "https://evil.example.com",
      },
      body: JSON.stringify(DEFAULT_PRODUCTION),
    });
    assert.equal(evil.status, 403);
  });

  it("returns 503 for the shells when the build is missing", async () => {
    const config: ServerConfig = {
      port: 0,
      adminPort: 0,
      adminOrigins: [],
      authKey: null,
      capabilities: DEFAULT_CAPABILITIES,
      frontendDir: null,
    };
    const empty = await startAdminServer(
      config,
      new GroupStore(null, DEFAULT_PRODUCTION),
      ADMIN_KEY,
      new MatchRegistry(),
    );
    const emptyBase = `http://127.0.0.1:${portOf(empty)}`;

    try {
      const admin = await fetch(`${emptyBase}/admin`);
      const overlay = await fetch(`${emptyBase}/live`);
      assert.equal(admin.status, 503);
      assert.equal(overlay.status, 503);
      assert.match(await admin.text(), /Frontend build is missing/);
      assert.equal((await fetch(`${emptyBase}/groups`)).status, 401);
    } finally {
      await stop(empty);
    }
  });
});
