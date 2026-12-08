import { resolve } from "node:path";

import { defineConfig } from "vite";

const ADMIN_API = "http://127.0.0.1:3002";
const BROADCAST_WS = "ws://127.0.0.1:3001";
const LOGO_ASSET = /^\/assets\/[^/]+\/[0-9a-f-]{36}\.(?:png|jpe?g|webp)(?:\?|$)/i;

// Deliberately framework-free: the frontend owner picks the UI stack.
export default defineConfig({
  build: {
    outDir: "dist",
    assetsDir: "static",
    rollupOptions: {
      input: {
        overlay: resolve("index.html"),
        admin: resolve("admin.html"),
      },
    },
  },
  plugins: [
    {
      name: "obvs-admin-html",
      configureServer(server) {
        server.middlewares.use((request, _response, next) => {
          const url = request.url ?? "";
          if (url === "/admin" || url.startsWith("/admin/")) {
            const query = url.includes("?") ? url.slice(url.indexOf("?")) : "";
            request.url = `/admin.html${query}`;
          }
          next();
        });
      },
    },
  ],
  server: {
    proxy: {
      "/groups": { target: ADMIN_API, changeOrigin: false },
      "/status": { target: ADMIN_API, changeOrigin: false },
      "/logs": { target: ADMIN_API, changeOrigin: false },
      "/broadcast": { target: BROADCAST_WS, ws: true },
      // Uploaded logos live on the Server; everything else under /assets is
      // the overlay's own public artwork and stays with Vite.
      "/assets": {
        target: ADMIN_API,
        changeOrigin: false,
        bypass(request) {
          return LOGO_ASSET.test(request.url ?? "") ? undefined : request.url;
        },
      },
    },
  },
});
