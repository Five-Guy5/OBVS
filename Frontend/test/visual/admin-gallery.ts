import fs from "node:fs";
import path from "node:path";

import { ADMIN_CASES, ADMIN_SIZES } from "./admin-cases.js";
import { DESIGN_ROOT, FRONTEND_ROOT } from "./helpers.js";

export const ADMIN_UI_ROOT = path.join(FRONTEND_ROOT, "test-results", "admin");
const CURRENT_DIR = path.join(ADMIN_UI_ROOT, "current");

export function buildAdminGallery(): void {
  const sections: string[] = [];

  for (const testCase of ADMIN_CASES) {
    for (const size of ADMIN_SIZES) {
      const file = path.join(CURRENT_DIR, `${testCase.id}-${size.id}.png`);
      if (!fs.existsSync(file)) continue;
      const relative = `current/${testCase.id}-${size.id}.png`;
      const reference = testCase.reference === undefined
        ? ""
        : `<figure class="reference"><a href="${escapeHtml(path.relative(ADMIN_UI_ROOT, path.join(DESIGN_ROOT, testCase.reference)).split(path.sep).join("/"))}"><img src="${escapeHtml(path.relative(ADMIN_UI_ROOT, path.join(DESIGN_ROOT, testCase.reference)).split(path.sep).join("/"))}" alt="${escapeHtml(testCase.reference)}"></a><figcaption>${escapeHtml(path.basename(testCase.reference))}</figcaption></figure>`;

      sections.push(`<section>
  <div class="heading">
    <h2>${escapeHtml(testCase.title)}</h2>
    <p class="subtitle">${escapeHtml(testCase.path)} — ${size.width}×${size.height}</p>
  </div>
  <div class="compare">
    <figure class="current">
      <a href="${relative}"><img src="${relative}" alt="${escapeHtml(testCase.title)}"></a>
      <figcaption>Current render — <a href="${relative}">full size</a></figcaption>
    </figure>
    <div class="references">${reference || "<p class=\"muted\">No design reference for this state.</p>"}</div>
  </div>
</section>`);
    }
  }

  if (sections.length === 0) return;

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OBVS admin review</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 28px; background: #10141a; color: #e7ebf0; font: 14px/1.45 system-ui, sans-serif; }
  h1 { margin: 0 0 4px; font-size: 24px; }
  h2 { margin: 0; font-size: 18px; }
  .intro { max-width: 980px; color: #aeb7c2; }
  .intro code { color: #e7ebf0; background: #1b222b; padding: 2px 5px; border-radius: 4px; }
  section { margin-top: 30px; padding-top: 20px; border-top: 1px solid #27303a; }
  .heading { margin-bottom: 12px; }
  .subtitle { margin: 4px 0 0; color: #8f9aa7; }
  .compare { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 18px; align-items: start; }
  figure { margin: 0; }
  a { color: inherit; }
  .current img { display: block; width: 100%; background: #1b222b; border: 1px solid #2c3641; }
  .references { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
  .reference img { display: block; max-width: 100%; max-height: 760px; object-fit: contain; background: #171d24; border: 1px solid #2c3641; }
  figcaption { margin-top: 5px; color: #8f9aa7; font-size: 12px; }
  .muted { color: #6f7b88; }
  @media (max-width: 1100px) { .compare { grid-template-columns: 1fr; } }
</style>
</head>
<body>
  <h1>OBVS admin review</h1>
  <p class="intro">Every admin fixture is rendered at the desktop sizes used by the test suite. References are the supplied admin prototypes in <code>Frontend/designs/admin</code>. The live preview is the real overlay route over the static Summit background.</p>
  <p class="intro">Regenerate with <code>npm run test:ui -w @obvs/frontend</code>. Open a full-size capture from the current-render column.</p>
  ${sections.join("\n")}
</body>
</html>`;

  fs.mkdirSync(ADMIN_UI_ROOT, { recursive: true });
  fs.writeFileSync(path.join(ADMIN_UI_ROOT, "index.html"), html);
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
