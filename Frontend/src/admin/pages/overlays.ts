import type { AdminContext } from "../app.js";
import { div, el, span } from "../../ui/dom.js";
import { button, displayTitle, emptyState, pageTitle, toast } from "../components/ui.js";
import { icon } from "../components/icons.js";
import { previewFrame, type Preview } from "../components/preview.js";
import { OVERLAY_ROUTES, overlayUrl } from "../state/urls.js";

export function renderOverlays(context: AdminContext): { destroy(): void } {
  const page = div("overlays-page");
  page.append(pageTitle("Overlays"));
  const content = div("overlays-content");
  page.append(content);
  context.main.append(page);

  const previews: Preview[] = [];
  const groupCode = context.groupCode;

  if (groupCode === null) {
    content.append(
      emptyState("Select a group code", "Overlay URLs include the group code. Pick one on the Dashboard."),
      button("Go to Dashboard", () => context.navigate("/admin/dashboard")),
    );
    return { destroy };
  }

  function destroy(): void {
    for (const preview of previews) preview.destroy();
  }

  content.append(displayTitle("Previews"));
  for (const route of OVERLAY_ROUTES) {
    const card = el("article", "overlay-card");
    const heading = div(
      "overlay-card-heading",
      el("h3", "overlay-card-title", route.label),
      el("a", "overlay-open", "Open"),
    );
    const open = heading.querySelector<HTMLAnchorElement>(".overlay-open")!;
    const url = overlayUrl(location.origin, route.path, groupCode);
    open.href = url;
    open.target = "_blank";
    open.rel = "noopener";
    open.append(icon("external", "overlay-open-icon"));

    const copy = el("button", "overlay-url");
    copy.type = "button";
    copy.title = "Copy overlay URL";
    copy.setAttribute("aria-label", `Copy ${route.label} overlay URL`);
    copy.append(
      span("overlay-url-text", url),
      span("overlay-url-copy", "Click to copy"),
      icon("copy", "overlay-url-icon"),
    );
    copy.addEventListener("click", () => void copyUrl(url));

    const preview = previewFrame({
      route: route.path,
      groupCode,
      fixture: context.fixture,
      title: `${route.label} preview`,
    });
    previews.push(preview);
    card.append(heading, copy, preview.el);
    content.append(card);
  }

  async function copyUrl(url: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      toast("Overlay URL copied.");
    } catch {
      toast("Could not access the clipboard. Select the URL and copy it manually.");
    }
  }

  return { destroy };
}
