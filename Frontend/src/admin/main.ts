import "./styles/admin.css";
import { AdminApp } from "./app.js";
import { api, realBackend, setBackend } from "./api.js";
import { clearSession, getSession, saveSession } from "./session.js";
import { renderLoginLoading } from "./pages/login.js";

const root = document.getElementById("root");

if (root === null) {
  throw new Error("Missing #root element");
}

const params = new URLSearchParams(location.search);
const fixture = import.meta.env.DEV ? params.get("fixture") : null;

void start();

async function start(): Promise<void> {
  if (fixture !== null) {
    const { createFixtureBackend, fixtureNeedsLogin } = await import("./data/fixtures.js");
    setBackend(createFixtureBackend(fixture));
    if (fixtureNeedsLogin(fixture)) {
      clearSession();
    } else if (getSession() === null) {
      saveSession({ key: "fixture-admin-key", name: "Fixture Admin" });
    }
  } else {
    setBackend(realBackend);
    const session = getSession();
    if (session !== null) {
      root!.replaceChildren(renderLoginLoading());
      try {
        await api().validateKey(session.key);
      } catch {
        clearSession();
      }
    }
  }

  new AdminApp(root!, fixture).start();
}
