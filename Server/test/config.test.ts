import assert from "node:assert/strict";
import { resolve } from "node:path";
import { describe, it } from "node:test";

import {
  DEFAULT_ADMIN_PORT,
  DEFAULT_BROADCAST_PORT,
  DEFAULT_DATA_DIR,
  DEFAULT_FRONTEND_DIR,
  DEFAULT_MAX_SERIES_ONLY_GROUPS,
  DEFAULT_MAX_SUBSCRIBERS,
  DEFAULT_PRODUCTION,
  loadConfig,
} from "../src/config.js";

describe("server config", () => {
  it("uses defaults when nothing is set", () => {
    const config = loadConfig({});

    assert.equal(config.host, "127.0.0.1");
    assert.equal(config.port, 3000);
    assert.equal(config.broadcastPort, DEFAULT_BROADCAST_PORT);
    assert.equal(config.maxSubscribers, DEFAULT_MAX_SUBSCRIBERS);
    assert.equal(config.maxSeriesOnlyGroups, DEFAULT_MAX_SERIES_ONLY_GROUPS);
    assert.equal(config.authKey, null);
    assert.deepEqual(config.production, DEFAULT_PRODUCTION);
    assert.equal(config.dataDir, DEFAULT_DATA_DIR);
    assert.equal(config.adminPort, DEFAULT_ADMIN_PORT);
    assert.equal(config.adminKey, null);
    assert.deepEqual(config.adminOrigins, []);
    assert.equal(config.gepCapture, false);
    assert.equal(config.gepCaptureDir, null);
    assert.equal(config.gepCaptureMaxBytes, 512 * 1024 * 1024);
    assert.equal(config.useCustomTimer, false);
    assert.equal(config.frontendDir, DEFAULT_FRONTEND_DIR);
  });

  it("resolves an overridden frontend directory", () => {
    const config = loadConfig({ OBVS_FRONTEND_DIR: " ./build " });

    assert.equal(config.frontendDir, resolve("build"));
  });

  it("reads config API and storage settings from the environment", () => {
    const config = loadConfig({
      OBVS_ADMIN_PORT: "4002",
      OBVS_ADMIN_KEY: "admin-secret",
      OBVS_DATA_DIR: " /var/obvs ",
    });

    assert.equal(config.adminPort, 4002);
    assert.equal(config.adminKey, "admin-secret");
    assert.equal(config.dataDir, "/var/obvs");
  });

  it("reads the browser origins allowed to call the config API", () => {
    const config = loadConfig({
      OBVS_ADMIN_ORIGINS: "https://admin.example.com, http://localhost:5173",
    });

    assert.deepEqual(config.adminOrigins, ["https://admin.example.com", "http://localhost:5173"]);
    assert.throws(() => loadConfig({ OBVS_ADMIN_ORIGINS: "*" }), /OBVS_ADMIN_ORIGINS/);
    assert.throws(
      () => loadConfig({ OBVS_ADMIN_ORIGINS: "https://admin.example.com/" }),
      /OBVS_ADMIN_ORIGINS/,
    );
  });

  it("treats a blank admin key as unset, leaving the config API off", () => {
    assert.equal(loadConfig({ OBVS_ADMIN_KEY: "" }).adminKey, null);
  });

  it("reads GEP capture settings", () => {
    const config = loadConfig({
      OBVS_GEP_CAPTURE: "1",
      OBVS_GEP_CAPTURE_DIR: " C:\\captures ",
      OBVS_GEP_CAPTURE_MAX_MB: "64",
    });

    assert.equal(config.gepCapture, true);
    assert.equal(config.gepCaptureDir, "C:\\captures");
    assert.equal(config.gepCaptureMaxBytes, 64 * 1024 * 1024);
  });

  it("reads the custom timer switch", () => {
    assert.equal(loadConfig({ OBVS_USE_CUSTOM_TIMER: "1" }).useCustomTimer, true);
    assert.equal(loadConfig({ OBVS_USE_CUSTOM_TIMER: "true" }).useCustomTimer, true);
    assert.equal(loadConfig({ OBVS_USE_CUSTOM_TIMER: "0" }).useCustomTimer, false);
  });

  it("rejects an invalid GEP capture size", () => {
    assert.throws(
      () => loadConfig({ OBVS_GEP_CAPTURE_MAX_MB: "0" }),
      /OBVS_GEP_CAPTURE_MAX_MB/,
    );
    assert.throws(
      () => loadConfig({ OBVS_GEP_CAPTURE_MAX_MB: "1.5" }),
      /OBVS_GEP_CAPTURE_MAX_MB/,
    );
  });

  it("reads broadcast settings from the environment", () => {
    const config = loadConfig({
      OBVS_BROADCAST_PORT: "4001",
      OBVS_MAX_SUBSCRIBERS: "8",
      OBVS_MAX_SERIES_ONLY_GROUPS: "2000",
    });

    assert.equal(config.broadcastPort, 4001);
    assert.equal(config.maxSubscribers, 8);
    assert.equal(config.maxSeriesOnlyGroups, 2000);
  });

  it("rejects invalid values", () => {
    assert.throws(() => loadConfig({ OBVS_BROADCAST_PORT: "70000" }), /OBVS_BROADCAST_PORT/);
    assert.throws(() => loadConfig({ OBVS_BROADCAST_PORT: "abc" }), /OBVS_BROADCAST_PORT/);
    assert.throws(() => loadConfig({ OBVS_MAX_SUBSCRIBERS: "0" }), /OBVS_MAX_SUBSCRIBERS/);
    assert.throws(() => loadConfig({ OBVS_MAX_SUBSCRIBERS: "1.5" }), /OBVS_MAX_SUBSCRIBERS/);
    assert.throws(
      () => loadConfig({ OBVS_MAX_SERIES_ONLY_GROUPS: "0" }),
      /OBVS_MAX_SERIES_ONLY_GROUPS/,
    );
    assert.throws(() => loadConfig({ OBVS_ADMIN_PORT: "-1" }), /OBVS_ADMIN_PORT/);
  });
});
