import type { AdminSession } from "./api-types.js";
import { confirmDialog } from "./components/ui.js";
import { renderShell, type Shell } from "./shell.js";
import {
  clearSession,
  getSelectedGroup,
  getSession,
  saveSelectedGroup,
  saveSession,
} from "./session.js";
import { renderLogin, renderLoginLoading } from "./pages/login.js";
import { renderDashboard } from "./pages/dashboard.js";
import { renderConfigure } from "./pages/configure.js";
import { renderSeries } from "./pages/series.js";
import { renderOverlays } from "./pages/overlays.js";
import { renderMonitoring } from "./pages/monitoring.js";

export interface AdminContext {
  session: AdminSession;
  fixture: string | null;
  groupCode: string | null;
  main: HTMLElement;
  navigate(path: string): void;
  setDirtyGuard(guard: (() => boolean) | null): void;
  sessionExpired(): void;
}

type PageRenderer = (context: AdminContext) => { destroy?: () => void } | void;

interface ActivePage {
  destroy?: () => void;
}

const PAGES: Record<string, { active: "dashboard" | "configure" | "series" | "overlays" | "monitoring"; render: PageRenderer }> = {
  "/admin": { active: "dashboard", render: renderDashboard },
  "/admin/dashboard": { active: "dashboard", render: renderDashboard },
  "/admin/configure": { active: "configure", render: renderConfigure },
  "/admin/series": { active: "series", render: renderSeries },
  "/admin/overlays": { active: "overlays", render: renderOverlays },
  "/admin/monitoring": { active: "monitoring", render: renderMonitoring },
};

export class AdminApp {
  #page: ActivePage | null = null;
  #shell: Shell | null = null;
  #dirtyGuard: (() => boolean) | null = null;
  #fixture: string | null;
  #path = "";
  #loginMessage: string | null = null;

  constructor(
    private readonly root: HTMLElement,
    fixture: string | null,
  ) {
    this.#fixture = fixture;
  }

  start(): void {
    if (this.#fixture === "login-loading") {
      this.root.replaceChildren(renderLoginLoading());
      return;
    }

    window.addEventListener("popstate", () => {
      void this.handlePopState();
    });
    this.render();
  }

  navigate = (path: string): void => {
    void this.handleNavigate(path);
  };

  private async handleNavigate(path: string): Promise<void> {
    if (!(await this.#confirmDiscard())) {
      return;
    }
    const target = this.withFixture(path);
    if (target !== `${location.pathname}${location.search}`) {
      history.pushState(null, "", target);
    }
    this.render();
  }

  private async handlePopState(): Promise<void> {
    if (!(await this.#confirmDiscard())) {
      history.pushState(null, "", this.#path);
      return;
    }
    this.render();
  }

  selectGroup = (groupCode: string): void => {
    void this.handleSelectGroup(groupCode);
  };

  private async handleSelectGroup(groupCode: string): Promise<void> {
    if (!(await this.#confirmDiscard())) return;
    saveSelectedGroup(groupCode);
    const url = new URL(location.href);
    url.searchParams.set("group", groupCode);
    history.replaceState(null, "", `${url.pathname}${url.search}`);
    this.render();
  }

  setDirtyGuard = (guard: (() => boolean) | null): void => {
    this.#dirtyGuard = guard;
  };

  sessionExpired = (): void => {
    clearSession();
    this.#dirtyGuard = null;
    this.#loginMessage = "Your admin key was rejected or expired. Sign in again.";
    this.navigate("/admin/login");
  };

  logout = (): void => {
    void this.handleLogout();
  };

  private async handleLogout(): Promise<void> {
    if (!(await this.#confirmDiscard())) return;
    clearSession();
    saveSelectedGroup(null);
    this.#dirtyGuard = null;
    history.pushState(null, "", this.withFixture("/admin/login"));
    this.render();
  }

  private render(): void {
    this.#page?.destroy?.();
    this.#page = null;
    this.#shell?.destroy();
    this.#shell = null;
    this.#dirtyGuard = null;
    this.root.replaceChildren();

    const nextPath = `${location.pathname}${location.search}`;
    const pathChanged = nextPath !== this.#path;
    this.#path = nextPath;
    const session = getSession();

    if (session === null || location.pathname === "/admin/login") {
      if (session !== null) {
        history.replaceState(null, "", "/admin/dashboard");
      }
      this.renderLogin(session);
      if (pathChanged) window.scrollTo(0, 0);
      return;
    }

    const route = PAGES[location.pathname] ?? PAGES["/admin/dashboard"]!;
    const groupCode = selectedGroup();
    const shell = renderShell({
      session,
      groupCode,
      fixture: this.#fixture,
      active: route.active,
      navigate: this.navigate,
      selectGroup: this.selectGroup,
      sessionExpired: this.sessionExpired,
      logout: this.logout,
    });
    this.#shell = shell;
    this.root.append(shell.el);

    const context: AdminContext = {
      session,
      fixture: this.#fixture,
      groupCode,
      main: shell.main,
      navigate: this.navigate,
      setDirtyGuard: this.setDirtyGuard,
      sessionExpired: this.sessionExpired,
    };
    this.#page = route.render(context) ?? null;
    if (pathChanged) window.scrollTo(0, 0);
  }

  private renderLogin(session: AdminSession | null): void {
    if (session !== null) {
      history.replaceState(null, "", "/admin/dashboard");
      this.render();
      return;
    }

    const initialError = this.#fixture === "login-error"
      ? "Wrong username or admin key."
      : this.#loginMessage;
    this.#loginMessage = null;
    this.root.append(
      renderLogin({
        initialError,
        onSuccess: ({ name, key }) => {
          const next = new URLSearchParams(location.search).get("next") ??
            "/admin/dashboard";
          saveSession({ key, name });
          history.replaceState(null, "", this.withFixture(next));
          this.render();
        },
      }),
    );
  }

  private withFixture(path: string): string {
    if (this.#fixture === null) return path;
    const url = new URL(path, location.origin);
    if (!url.searchParams.has("fixture")) {
      url.searchParams.set("fixture", this.#fixture);
    }
    return `${url.pathname}${url.search}`;
  }

  async #confirmDiscard(): Promise<boolean> {
    const dirty = this.#dirtyGuard?.() ?? false;
    if (!dirty) return true;

    return confirmDialog(
      "Discard unsaved changes?",
      "This page has configuration edits that have not been saved.",
      "Discard",
      true,
    );
  }
}

export function selectedGroup(): string | null {
  const fromUrl = new URLSearchParams(location.search).get("group");
  if (fromUrl !== null && fromUrl.trim() !== "") return fromUrl;
  return getSelectedGroup();
}
