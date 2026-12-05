import fs from "node:fs";
import path from "node:path";

import { CARD_CASES, PAGE_CASES } from "./cases.js";
import { CARD_DIR, CURRENT_DIR, DESIGN_ROOT, UI_ROOT } from "./helpers.js";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function referenceMarkup(references: readonly string[] | undefined): string {
  return (references ?? [])
    .map((reference) => {
      const file = path.join(DESIGN_ROOT, reference);
      const relative = path.relative(UI_ROOT, file).split(path.sep).join("/");
      return `<figure class="reference"><a href="${escapeHtml(relative)}"><img src="${escapeHtml(relative)}" alt="${escapeHtml(reference)}"></a><figcaption>${escapeHtml(path.basename(reference))}</figcaption></figure>`;
    })
    .join("");
}

function sectionMarkup(
  title: string,
  subtitle: string,
  currentPath: string,
  references: readonly string[] | undefined,
  note: string | undefined,
  compact = false,
): string {
  return `<section class="${compact ? "compact" : ""}">
  <div class="heading">
    <h2>${escapeHtml(title)}</h2>
    <p class="subtitle">${escapeHtml(subtitle)}</p>
    ${note === undefined ? "" : `<p class="note">${escapeHtml(note)}</p>`}
  </div>
  <div class="compare">
    <figure class="current">
      <a href="${escapeHtml(currentPath)}"><img src="${escapeHtml(currentPath)}" alt="${escapeHtml(title)} current render"></a>
      <figcaption>Current render — <a href="${escapeHtml(currentPath)}">full size</a></figcaption>
    </figure>
    <div class="references">
      ${referenceMarkup(references) || "<p class=\"muted\">No design reference for this state.</p>"}
    </div>
  </div>
</section>`;
}

export function buildGallery(): void {
  const pages = PAGE_CASES.flatMap((pageCase) => {
    const file = path.join(CURRENT_DIR, `${pageCase.id}.png`);
    if (!fs.existsSync(file)) {
      return [];
    }
    return [sectionMarkup(
      pageCase.title,
      pageCase.path,
      `current/${pageCase.id}.png`,
      pageCase.references,
      pageCase.note,
    )];
  });

  const cards = CARD_CASES.flatMap((cardCase) => {
    const file = path.join(CARD_DIR, `${cardCase.id}.png`);
    if (!fs.existsSync(file)) {
      return [];
    }
    return [sectionMarkup(
      cardCase.title,
      "Native-size card capture",
      `cards/${cardCase.id}.png`,
      cardCase.references,
      cardCase.note,
      true,
    )];
  });

  if (pages.length === 0 && cards.length === 0) {
    return;
  }

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>OBVS UI review</title>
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
  .subtitle, .note { margin: 4px 0 0; color: #8f9aa7; }
  .note { color: #c5a76c; }
  .compare { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 18px; align-items: start; }
  .compact .current img { width: auto; max-width: 100%; }
  figure { margin: 0; }
  a { color: inherit; }
  .current img { display: block; width: 100%; background-color: #1b222b; background-image: repeating-conic-gradient(#242c36 0 25%, #1a2028 0 50%); background-size: 24px 24px; border: 1px solid #2c3641; }
  .references { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
  .reference img { display: block; max-width: 100%; max-height: 520px; object-fit: contain; background: #171d24; border: 1px solid #2c3641; }
  figcaption { margin-top: 5px; color: #8f9aa7; font-size: 12px; }
  .muted { color: #6f7b88; }
  @media (max-width: 1100px) { .compare { grid-template-columns: 1fr; } }
</style>
</head>
<body>
  <h1>OBVS UI review</h1>
  <p class="intro">Current renders are transparent and shown over a checkerboard. Reference images include the game background, so compare the overlay geometry, spacing, and scale rather than the scene.</p>
  <p class="intro">Regenerate with <code>npm run test:ui -w @obvs/frontend</code>. Live, leaderboard, timeout, and agent-select card/row captures use native design size; live cards force <code>--card-scale: 1</code> before capture.</p>
  ${cards.join("\n")}
  ${pages.join("\n")}
</body>
</html>`;

  fs.mkdirSync(UI_ROOT, { recursive: true });
  fs.writeFileSync(path.join(UI_ROOT, "index.html"), html);
}
