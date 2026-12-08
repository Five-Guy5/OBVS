import "./styles/index.css";
import { App } from "./app.js";

const root = document.getElementById("root");

if (root === null) {
  throw new Error("Missing #root element");
}

// Do not make a parent admin preview scroll to this iframe when it loads.
root.focus({ preventScroll: true });
new App(root).start();
