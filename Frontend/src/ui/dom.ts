export type Child = Node | string;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== "") {
    node.className = className;
  }
  node.append(...children);
  return node;
}

export function div(className = "", ...children: Child[]): HTMLDivElement {
  return el("div", className, ...children);
}

export function span(className = "", ...children: Child[]): HTMLSpanElement {
  return el("span", className, ...children);
}

export function img(src: string, className = "", alt = ""): HTMLImageElement {
  const node = document.createElement("img");
  node.className = className;
  node.src = src;
  node.alt = alt;
  node.decoding = "async";
  node.draggable = false;
  return node;
}
