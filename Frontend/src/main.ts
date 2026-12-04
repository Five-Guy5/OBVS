import "./styles/index.css";
import { App } from "./app.js";

const root = document.getElementById("root");

if (root === null) {
  throw new Error("Missing #root element");
}

new App(root).start();
