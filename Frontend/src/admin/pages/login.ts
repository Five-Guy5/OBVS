import logo from "../assets/obvs-logo.svg";
import mask from "../assets/obvs-mask.svg";
import { div, el, img, span } from "../../ui/dom.js";
import { ApiError, api } from "../api.js";
import { button, infoDialog, spinner } from "../components/ui.js";

export interface LoginCallbacks {
  initialError: string | null;
  onSuccess: (session: { key: string; name: string }) => void;
}

export function renderLogin(callbacks: LoginCallbacks): HTMLElement {
  const password = el("input", "auth-input");
  password.type = "password";
  password.placeholder = "Password";
  password.autocomplete = "current-password";
  password.setAttribute("aria-label", "Admin key");

  const username = el("input", "auth-input");
  username.type = "text";
  username.placeholder = "Username";
  username.autocomplete = "username";
  username.setAttribute("aria-label", "Username (display name)");

  const error = el("div", "auth-error");
  error.setAttribute("role", "alert");
  error.textContent = callbacks.initialError ?? "";

  const submit = el("button", "auth-submit", "Login Now");
  submit.type = "submit";

  const form = el("form", "auth-form");
  const forgot = el("button", "auth-link");
  forgot.type = "button";
  forgot.append(span("", "Forgot Password? "), span("auth-link-underline", "Click here."));
  forgot.addEventListener("click", () => {
    infoDialog(
      "Admin key",
      "The Config Panel uses the Server's OBVS_ADMIN_KEY. Ask the server operator for that key. " +
        "Changing it requires editing .env and restarting the Server.",
    );
  });

  form.append(username, password, error, forgot, submit);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void login();
  });

  async function login(): Promise<void> {
    error.textContent = "";
    const name = username.value.trim();
    const key = password.value;

    if (name.length === 0) {
      error.textContent = "Enter a username.";
      username.focus();
      return;
    }
    if (key.length === 0) {
      error.textContent = "Enter the admin key.";
      password.focus();
      return;
    }

    submit.disabled = true;
    submit.textContent = "Logging in…";
    try {
      await api().validateKey(key);
      callbacks.onSuccess({ name, key });
    } catch (caught) {
      error.textContent = caught instanceof ApiError && caught.status === 401
        ? "Wrong username or admin key."
        : caught instanceof ApiError
          ? caught.message
          : "Could not sign in.";
      password.focus();
    } finally {
      submit.disabled = false;
      submit.textContent = "Login Now";
    }
  }

  const card = div(
    "auth-card",
    img(logo, "auth-logo", "OBVS"),
    el("h1", "auth-title", "Welcome Back!"),
    el(
      "p",
      "auth-intro",
      "Need access? Ask the server operator for the admin key.",
    ),
    form,
  );

  return authPage(card);
}

export function renderLoginLoading(): HTMLElement {
  const card = div(
    "auth-card auth-card-loading",
    img(logo, "auth-logo", "OBVS"),
    spinner("Checking session…"),
  );
  return authPage(card);
}

function authPage(card: HTMLElement): HTMLElement {
  const brand = div("auth-brand");
  const words = div("auth-words");
  for (let index = 0; index < 5; index += 1) {
    words.append(span(`auth-word auth-word-${index % 2 === 0 ? "light" : "dark"}`, "OBVS"));
  }
  brand.append(img(mask, "auth-mask", ""), words);

  const panel = div("auth-panel", card);
  return div("auth-page", brand, panel);
}
