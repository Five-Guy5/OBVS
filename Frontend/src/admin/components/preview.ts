import summit from "../assets/summit.webp";
import { div, el } from "../../ui/dom.js";
import { previewUrl } from "../state/urls.js";

export interface PreviewOptions {
  route: string;
  groupCode: string;
  fixture: string | null;
  title: string;
  className?: string;
}

export interface Preview {
  el: HTMLElement;
  destroy(): void;
}

/** Real overlay page over the static game image; the iframe itself stays transparent. */
export function previewFrame(options: PreviewOptions): Preview {
  const frame = div(`preview-frame${options.className === undefined ? "" : ` ${options.className}`}`);
  frame.style.backgroundImage = `url("${summit}")`;

  const iframe = el("iframe", "preview-iframe");
  iframe.title = options.title;
  iframe.src = previewUrl(options.route, options.groupCode, options.fixture);
  iframe.tabIndex = -1;
  iframe.setAttribute("scrolling", "no");
  frame.append(iframe);

  const scale = (): void => {
    const width = frame.clientWidth;
    if (width <= 0) return;
    const factor = width / 1920;
    iframe.style.transform = `scale(${factor})`;
    iframe.style.width = "1920px";
    iframe.style.height = "1080px";
    frame.style.setProperty("--preview-height", `${Math.round(width * 9 / 16)}px`);
  };

  const observer = new ResizeObserver(scale);
  observer.observe(frame);
  requestAnimationFrame(scale);

  return {
    el: frame,
    destroy() {
      observer.disconnect();
    },
  };
}
