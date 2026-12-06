import { app, BrowserWindow, dialog, globalShortcut, ipcMain, screen } from 'electron';
import type { ManualAction, ProductionConfig } from '@obvs/protocol';
import * as keytar from 'keytar';
import { userInfo } from 'node:os';
import { readFile, writeFile, mkdir, rename, rm } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { loadRootEnv } from './env';
import { createClientLog } from './log';
import { createFileOutbox } from './outbox';
import { startTimerSampler, type TimerSamplerHandle } from './timer-sampler';
import {
  Session,
  type GepUpdate,
  type SessionConfig,
  type SessionStatus,
  type SocketLike,
} from './session';
import {
  DEFAULT_ADMIN_URL,
  DEFAULT_HOTKEYS,
  HOTKEY_ACTIONS,
  normalizeHotkeys,
  validateSettings,
  type HotkeyAction,
  type HotkeyBindings,
  type PublicSettings,
  type SaveResult,
} from './settings';

loadRootEnv();

const SERVICE = 'io.obvs.client';
const ACCOUNT = 'server-auth-key';
const ADMIN_ACCOUNT = 'server-admin-key';
const MAX_LOGO_BYTES = 2 * 1024 * 1024;
// Non-TLS is a local-development escape hatch, never available in packaged builds.
const ALLOW_INSECURE_URL = !app.isPackaged && process.env.OBVS_ALLOW_INSECURE_URL === '1';
const VALORANT_GAME_ID = 21640; // kGepSupportedGameIds.VALORANT
const GEP_FEATURES = ['match_info', 'me', 'game_info', 'kill', 'death'];
const TOAST_WIDTH = 360;
const TOAST_HEIGHT = 64;
const TOAST_HTML = `<!doctype html><html><head><meta charset="utf-8"><style>
body { margin: 0; background: #111; color: #fff; font: 14px system-ui, sans-serif; }
#toast { padding: 20px 24px; text-align: center; }
</style></head><body><div id="toast"></div></body></html>`;

const MANUAL_ACTIONS: Record<
  Exclude<HotkeyAction, 'endMap'>,
  { action: ManualAction; sent: string; queued: string }
> = {
  techPause: {
    action: 'tech_pause_toggle',
    sent: 'Tech pause toggled',
    queued: 'Tech pause queued'
  },
  timeoutLeft: { action: 'timeout_left', sent: 'Left timeout sent', queued: 'Left timeout queued' },
  timeoutRight: {
    action: 'timeout_right',
    sent: 'Right timeout sent',
    queued: 'Right timeout queued'
  },
  spikePlanted: {
    action: 'spike_planted',
    sent: 'Spike planted sent',
    queued: 'Spike planted queued'
  },
};

interface TeamInput {
  name: string;
  tricode: string;
  logoUrl: string | null;
}

interface TeamResult {
  ok: boolean;
  message?: string;
  production?: ProductionConfig;
}

type SeriesFormat = 'BO1' | 'BO3' | 'BO5';
const SERIES_FORMATS: SeriesFormat[] = ['BO1', 'BO3', 'BO5'];

let mainWindow: BrowserWindow | null = null;
let toastWindow: BrowserWindow | null = null;
let timerSampler: TimerSamplerHandle | null = null;
let toastTimer: ReturnType<typeof setTimeout> | null = null;
let currentHotkeys: HotkeyBindings = { ...DEFAULT_HOTKEYS };
let hotkeyWarning: string | undefined;
let lastWarning: string | null = null;
let lastError: string | null = null;
let autoClearAttempted = false;
let saving = false;
let gepListening = false;
let gepAttached = false;
let sessionRestored = false;
let lastGroupCode = '';
const pendingGep: Array<{ kind: 'info' | 'event'; update: GepUpdate }> = [];

const outbox = createFileOutbox(() => join(app.getPath('userData'), 'outbox.json'));
const clientLog = createClientLog({
  filePath: () => join(app.getPath('userData'), 'obvs-client.log'),
});

const session = new Session({
  clientVersion: app.getVersion(),
  allowInsecure: ALLOW_INSECURE_URL,
  createSocket: (url) => new WebSocket(url) as unknown as SocketLike,
  onChange: publishStatus,
  outbox,
  log: clientLog,
  logText: () => clientLog.text(),
});

// Register before app readiness so Valorant is detected if it is already running.
setupGep();

interface GepLaunchEvent {
  enable(): void;
}

interface GepApi {
  on(event: 'game-detected', listener: (event: GepLaunchEvent, gameId: number) => void): void;
  on(event: 'new-info-update',
    listener: (event: unknown, gameId: number, data: GepUpdate) => void): void;
  on(event: 'new-game-event',
    listener: (event: unknown, gameId: number, data: GepUpdate) => void): void;
  on(event: 'error', listener: (event: unknown, gameId: number, error: string) => void): void;
  setRequiredFeatures(gameId: number, features: string[] | undefined): Promise<void>;
}

function settingsFile(): string {
  return join(app.getPath('userData'), 'settings.json');
}

async function readSettings(): Promise<PublicSettings | null> {
  let text: string;
  try {
    text = await readFile(settingsFile(), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  const data: unknown = JSON.parse(text);
  if (!data || typeof data !== 'object') throw new Error('Invalid settings file.');
  const s = data as Record<string, unknown>;
  if (typeof s.serverUrl !== 'string' ||
      typeof s.groupCode !== 'string' ||
      typeof s.displayName !== 'string') {
    throw new Error('Invalid settings file.');
  }
  return {
    serverUrl: s.serverUrl,
    groupCode: s.groupCode,
    displayName: s.displayName,
    adminUrl: typeof s.adminUrl === 'string' ? s.adminUrl : DEFAULT_ADMIN_URL,
    hotkeys: normalizeHotkeys(s.hotkeys),
  };
}

async function loadSettings() {
  let stored: PublicSettings | null = null;
  let warning: string | undefined;
  try {
    stored = await readSettings();
  } catch {
    warning = 'The saved settings file could not be read. Enter values and save to replace it.';
  }
  const hasAuthKey = (await keytar.getPassword(SERVICE, ACCOUNT)) !== null;
  const hasAdminKey = (await keytar.getPassword(SERVICE, ADMIN_ACCOUNT)) !== null;
  let defaultName = 'Observer';
  try { defaultName = userInfo().username.slice(0, 64) || 'Observer'; } catch { /* fallback */ }
  return {
    serverUrl: stored?.serverUrl ?? '',
    groupCode: stored?.groupCode ?? '',
    displayName: stored?.displayName ?? defaultName,
    adminUrl: stored?.adminUrl ?? DEFAULT_ADMIN_URL,
    hotkeys: stored?.hotkeys ?? { ...DEFAULT_HOTKEYS },
    hasAuthKey, // Never send the stored secret back to the UI.
    hasAdminKey,
    warning: [warning, hotkeyWarning].filter(Boolean).join(' ') || undefined
  };
}

async function refreshSessionConfig(): Promise<PublicSettings | null> {
  try {
    const stored = await readSettings();
    if (!stored) {
      session.setConfig(null);
      return null;
    }
    const authKey = (await keytar.getPassword(SERVICE, ACCOUNT)) ?? '';
    clientLog.addSecret(authKey);

    if (stored.groupCode !== lastGroupCode) {
      clientLog.clear();
      lastGroupCode = stored.groupCode;
    }

    const config: SessionConfig = {
      serverUrl: stored.serverUrl,
      groupCode: stored.groupCode,
      displayName: stored.displayName,
      authKey,
    };
    session.setConfig(config);
    return stored;
  } catch {
    session.setConfig(null);
    return null;
  }
}

function publishStatus(status: SessionStatus): void {
  // The settings window may be behind the game; surface buffer warnings as a toast.
  if (status.state === 'live') autoClearAttempted = false;
  if (status.warning && status.warning !== lastWarning) showToast(status.warning);
  if (status.error?.includes('Match Secret rejected') && status.error !== lastError) {
    showToast('Stale server match; use Clear stuck match in Settings.');
    if (!autoClearAttempted) {
      autoClearAttempted = true;
      void autoClearStuckMatch();
    }
  }
  lastWarning = status.warning;
  lastError = status.error;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('session:status', status);
  }

  // The final log is uploaded before the socket closes; earlier logs ride each logon.
  if (status.state === 'stopping') session.publishLogs(clientLog.text());
}

function createToastWindow(): void {
  const win = new BrowserWindow({
    width: TOAST_WIDTH,
    height: TOAST_HEIGHT,
    frame: false,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    show: false,
    backgroundColor: '#111111',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  toastWindow = win;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(TOAST_HTML)}`);
  win.on('closed', () => { if (toastWindow === win) toastWindow = null; });
}

/** Show confirmation immediately; the pre-created window keeps this under 250 ms. */
function showToast(message: string): void {
  const win = toastWindow;
  if (!win || win.isDestroyed()) return;

  const { workArea } = screen.getPrimaryDisplay();
  win.setPosition(
    workArea.x + workArea.width - TOAST_WIDTH - 24,
    workArea.y + workArea.height - TOAST_HEIGHT - 24,
  );

  const apply = () => {
    void win.webContents.executeJavaScript(
      `document.getElementById('toast').textContent = ${JSON.stringify(message)};`,
    ).catch(() => undefined);
  };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', apply);
  else apply();
  win.showInactive();

  if (toastTimer !== null) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastTimer = null;
    if (!win.isDestroyed()) win.hide();
  }, 2_000);
}

function triggerManual(hotkey: HotkeyAction): void {
  if (hotkey === 'endMap') {
    const result = session.endMap();
    showToast(result === 'sent' ? 'Map ended' : 'No live match to end');
    return;
  }

  const entry = MANUAL_ACTIONS[hotkey];
  const result = session.emitManual(entry.action);
  if (hotkey === 'spikePlanted' && result !== 'none') timerSampler?.markPlanted();
  if (result === 'none') showToast('No active match');
  else showToast(result === 'sent' ? entry.sent : entry.queued);
}

/** Register every binding, restoring the previous set if any registration fails. */
function applyHotkeys(bindings: HotkeyBindings): string | null {
  const previous = currentHotkeys;
  const error = registerHotkeys(bindings);
  if (error === null) {
    currentHotkeys = { ...bindings };
    return null;
  }
  registerHotkeys(previous);
  return error;
}

function registerHotkeys(bindings: HotkeyBindings): string | null {
  globalShortcut.unregisterAll();
  for (const action of HOTKEY_ACTIONS) {
    try {
      if (!globalShortcut.register(bindings[action], () => triggerManual(action))) {
        globalShortcut.unregisterAll();
        return `Could not register ${bindings[action]}; another app may be using it.`;
      }
    } catch {
      globalShortcut.unregisterAll();
      return `"${bindings[action]}" is not a valid hotkey.`;
    }
  }
  return null;
}

function setupGep(): void {
  if (gepListening) return;
  const packages = app.overwolf?.packages;
  if (!packages) return;
  gepListening = true;
  packages.on('ready', (_event, name) => {
    if (name === 'gep') attachGep();
  });
  attachGep();
}

/** Hold GEP updates until the stored Match Secret and outbox are restored. */
function deliverGep(kind: 'info' | 'event', update: GepUpdate): void {
  if (!sessionRestored) {
    if (pendingGep.length < 1_000) pendingGep.push({ kind, update });
    return;
  }
  if (kind === 'info') session.handleInfo(update);
  else session.handleEvent(update);
}

function attachGep(): void {
  if (gepAttached) return;
  const gep = (app.overwolf.packages as unknown as { gep?: GepApi }).gep;
  if (!gep) return;
  gepAttached = true;

  gep.on('game-detected', (event, gameId) => {
    if (gameId !== VALORANT_GAME_ID) return;
    event.enable();
    console.log(`[gep] Valorant detected (${gameId}); requesting features.`);
    clientLog.record('info', 'gep.detected', undefined, { gameId });
    gep.setRequiredFeatures(gameId, GEP_FEATURES).catch((error: unknown) => {
      console.error(`[gep] could not set required features: ${String(error)}`);
      clientLog.record('error', 'gep.features', String(error));
    });
  });
  gep.on('new-info-update', (_event, gameId, data) => {
    if (gameId !== VALORANT_GAME_ID) return;
    deliverGep('info', data);
  });
  gep.on('new-game-event', (_event, gameId, data) => {
    if (gameId !== VALORANT_GAME_ID) return;
    deliverGep('event', data);
  });
  gep.on('error', (_event, gameId, error) => {
    console.error(`[gep] game ${gameId}: ${error}`);
    clientLog.record('error', 'gep.error', error, { gameId });
  });
}

async function saveSettings(input: unknown): Promise<SaveResult> {
  if (saving) return { ok: false, message: 'Already saving settings.' };
  saving = true;
  const previousHotkeys = { ...currentHotkeys };
  let hotkeysChanged = false;
  try {
    const { data, errors } = validateSettings(input, ALLOW_INSECURE_URL);
    if (!data || Object.keys(errors).length) return { ok: false, errors };

    const hotkeyError = applyHotkeys(data.hotkeys);
    if (hotkeyError !== null) return { ok: false, message: hotkeyError };
    hotkeysChanged = true;

    // A blank key means "no key" or "keep the stored key"; only read the
    // credential store when the key is actually being replaced.
    const replacingKey = data.authKey.length > 0;
    const replacingAdminKey = data.adminKey.length > 0;
    const oldKey = replacingKey ? await keytar.getPassword(SERVICE, ACCOUNT) : null;
    const oldAdminKey = replacingAdminKey
      ? await keytar.getPassword(SERVICE, ADMIN_ACCOUNT)
      : null;

    const directory = app.getPath('userData');
    const file = settingsFile();
    const tempFile = `${file}.${process.pid}.tmp`;
    let keyWasUpdated = false;
    let adminKeyWasUpdated = false;

    try {
      if (replacingKey) {
        await keytar.setPassword(SERVICE, ACCOUNT, data.authKey);
        keyWasUpdated = true;
      }
      if (replacingAdminKey) {
        await keytar.setPassword(SERVICE, ADMIN_ACCOUNT, data.adminKey);
        adminKeyWasUpdated = true;
      }
      await mkdir(directory, { recursive: true });
      const publicSettings: PublicSettings = {
        serverUrl: data.serverUrl,
        groupCode: data.groupCode,
        displayName: data.displayName,
        adminUrl: data.adminUrl || DEFAULT_ADMIN_URL,
        hotkeys: data.hotkeys
      };
      await writeFile(tempFile, JSON.stringify(publicSettings, null, 2), {
        encoding: 'utf8', mode: 0o600
      });
      await rename(tempFile, file);
      await refreshSessionConfig();
      hotkeyWarning = undefined;
      return { ok: true };
    } catch {
      if (keyWasUpdated || adminKeyWasUpdated) {
        try {
          if (keyWasUpdated) {
            if (oldKey === null) await keytar.deletePassword(SERVICE, ACCOUNT);
            else await keytar.setPassword(SERVICE, ACCOUNT, oldKey);
          }
          if (adminKeyWasUpdated) {
            if (oldAdminKey === null) await keytar.deletePassword(SERVICE, ADMIN_ACCOUNT);
            else await keytar.setPassword(SERVICE, ADMIN_ACCOUNT, oldAdminKey);
          }
        } catch {
          applyHotkeys(previousHotkeys);
          return { ok: false, message: 'Save failed and credential rollback failed. Inspect OS credentials.' };
        }
      }
      applyHotkeys(previousHotkeys);
      return { ok: false, message: 'Could not save settings to disk or credential store.' };
    } finally {
      await rm(tempFile, { force: true }).catch(() => undefined);
    }
  } catch {
    if (hotkeysChanged) applyHotkeys(previousHotkeys);
    return { ok: false, message: 'Could not access the OS credential store.' };
  } finally {
    saving = false;
  }
}

async function adminJson(
  adminUrl: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ ok: true; body: unknown } | { ok: false; message: string }> {
  let base: URL;
  try {
    base = new URL(adminUrl);
  } catch {
    return { ok: false, message: 'Enter a valid config API URL.' };
  }

  const key = await keytar.getPassword(SERVICE, ADMIN_ACCOUNT);
  if (key === null) return { ok: false, message: 'Save the admin key first.' };

  let response: Response;
  try {
    response = await fetch(new URL(path, base), {
      method,
      headers: {
        Authorization: `Bearer ${key}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, message: 'Could not reach the config API.' };
  }

  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text.length === 0 ? null : JSON.parse(text);
  } catch {
    return { ok: false, message: 'The config API returned an invalid response.' };
  }

  if (!response.ok) {
    const error = parsed as { error?: unknown; details?: unknown } | null;
    const message = typeof error?.error === 'string'
      ? error.error
      : `Config API request failed (${response.status}).`;
    const details = Array.isArray(error?.details)
      ? error.details.filter((entry): entry is string => typeof entry === 'string')
      : [];
    return { ok: false, message: [message, ...details].join(' ') };
  }

  return { ok: true, body: parsed };
}

function adminTarget(input: unknown): { adminUrl: string; groupCode: string } | null {
  if (typeof input !== 'object' || input === null) return null;
  const values = input as Record<string, unknown>;
  if (typeof values.adminUrl !== 'string' || typeof values.groupCode !== 'string') return null;
  const adminUrl = values.adminUrl.trim();
  const groupCode = values.groupCode.trim();
  if (adminUrl.length === 0 || groupCode.length === 0) return null;
  return { adminUrl, groupCode };
}

function teamInput(input: unknown): TeamInput | null {
  if (typeof input !== 'object' || input === null) return null;
  const values = input as Record<string, unknown>;
  if (typeof values.name !== 'string' || typeof values.tricode !== 'string') return null;
  const name = values.name.trim();
  const tricode = values.tricode.trim();
  const logoUrl = typeof values.logoUrl === 'string' ? values.logoUrl.trim() : '';
  if (name.length === 0 || name.length > 64 || /[\x00-\x1f\x7f]/.test(name)) return null;
  if (!/^[A-Za-z0-9]{1,5}$/.test(tricode)) return null;
  return { name, tricode, logoUrl: logoUrl.length === 0 ? null : logoUrl };
}

async function loadTeams(input: unknown): Promise<TeamResult> {
  const target = adminTarget(input);
  if (target === null) return { ok: false, message: 'Save the group code and config API URL first.' };

  const result = await adminJson(
    target.adminUrl,
    'GET',
    `/groups/${encodeURIComponent(target.groupCode)}/config`,
  );
  if (!result.ok) return result;

  const production = (result.body as { production?: unknown } | null)?.production;
  if (typeof production !== 'object' || production === null) {
    return { ok: false, message: 'The config API response did not include a production config.' };
  }
  return { ok: true, production: production as ProductionConfig };
}

async function saveTeams(input: unknown): Promise<TeamResult> {
  const target = adminTarget(input);
  if (target === null) return { ok: false, message: 'Save the group code and config API URL first.' };
  if (typeof input !== 'object' || input === null) {
    return { ok: false, message: 'Team data is invalid.' };
  }
  const values = input as Record<string, unknown>;
  if (!Array.isArray(values.teams) || values.teams.length !== 2) {
    return { ok: false, message: 'Enter both teams.' };
  }
  const first = teamInput(values.teams[0]);
  const second = teamInput(values.teams[1]);
  if (first === null || second === null) {
    return { ok: false, message: 'Each team needs a name, a 1-5 character tricode, and a logo URL.' };
  }
  if (!SERIES_FORMATS.includes(values.seriesFormat as SeriesFormat)) {
    return { ok: false, message: 'Choose BO1, BO3, or BO5.' };
  }

  const loaded = await loadTeams(target);
  if (!loaded.ok || loaded.production === undefined) return loaded;

  const production: ProductionConfig = structuredClone(loaded.production);
  production.teams = [
    { ...first, startingSide: 'attack' },
    { ...second, startingSide: 'defense' },
  ];
  production.seriesFormat = values.seriesFormat as SeriesFormat;

  const result = await adminJson(
    target.adminUrl,
    'PUT',
    `/groups/${encodeURIComponent(target.groupCode)}/config`,
    production,
  );
  if (!result.ok) return result;

  const saved = (result.body as { production?: unknown } | null)?.production;
  return {
    ok: true,
    ...(typeof saved === 'object' && saved !== null
      ? { production: saved as ProductionConfig }
      : { production }),
  };
}

async function startSeries(input: unknown): Promise<{ ok: boolean; message?: string }> {
  const target = adminTarget(input);
  if (target === null) return { ok: false, message: 'Save the group code and config API URL first.' };
  if (typeof input !== 'object' || input === null) {
    return { ok: false, message: 'Starting map wins are invalid.' };
  }
  const values = input as Record<string, unknown>;
  const wins = values.startingWins;
  if (
    !Array.isArray(wins) ||
    wins.length !== 2 ||
    !wins.every((value) => Number.isInteger(value) && (value as number) >= 0)
  ) {
    return { ok: false, message: 'Starting map wins must be two whole numbers.' };
  }

  const result = await adminJson(
    target.adminUrl,
    'POST',
    `/groups/${encodeURIComponent(target.groupCode)}/series/start`,
    { startingWins: wins },
  );
  return result.ok ? { ok: true } : result;
}

async function clearStuckMatch(input: unknown): Promise<{ ok: boolean; message: string }> {
  const target = adminTarget(input);
  if (target === null) return { ok: false, message: 'Save the group code and config API URL first.' };

  const result = await adminJson(
    target.adminUrl,
    'DELETE',
    `/groups/${encodeURIComponent(target.groupCode)}/match`,
  );
  if (!result.ok) {
    // A missing Match is already the desired state.
    if (result.message.startsWith('No live Match')) {
      session.connect();
      return { ok: true, message: 'No live Match to clear.' };
    }
    return result;
  }

  session.connect();
  return { ok: true, message: 'Stuck Match cleared; reconnecting.' };
}

/** One automatic recovery attempt when a stale Match holds the group code. */
async function autoClearStuckMatch(): Promise<void> {
  try {
    const settings = await readSettings();
    if (settings === null) return;
    const result = await clearStuckMatch({
      adminUrl: settings.adminUrl,
      groupCode: settings.groupCode,
    });
    if (result.ok) showToast(result.message);
  } catch {
    // The visible error already points the operator at Settings.
  }
}

async function uploadTeamLogo(input: unknown): Promise<
  { ok: true; url: string } | { ok: false; message: string; canceled?: boolean }
> {
  const target = adminTarget(input);
  if (target === null) return { ok: false, message: 'Save the group code and config API URL first.' };
  if (mainWindow === null) return { ok: false, message: 'The settings window is not open.' };

  const picked = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose a team logo',
    properties: ['openFile'],
    filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
  });
  if (picked.canceled || picked.filePaths.length === 0) {
    return { ok: false, canceled: true, message: 'Logo upload canceled.' };
  }

  const filePath = picked.filePaths[0]!;
  const extension = extname(filePath).toLowerCase();
  const contentType = extension === '.png'
    ? 'image/png'
    : extension === '.webp' ? 'image/webp' : 'image/jpeg';
  let bytes: Buffer;
  try {
    bytes = await readFile(filePath);
  } catch {
    return { ok: false, message: 'Could not read the selected image.' };
  }
  if (bytes.length === 0 || bytes.length > MAX_LOGO_BYTES) {
    return { ok: false, message: 'Choose an image under 2 MB.' };
  }

  const result = await adminJson(
    target.adminUrl,
    'POST',
    `/groups/${encodeURIComponent(target.groupCode)}/assets`,
    { contentType, data: bytes.toString('base64') },
  );
  if (!result.ok) return result;

  const assetPath = (result.body as { path?: unknown } | null)?.path;
  if (typeof assetPath !== 'string') {
    return { ok: false, message: 'The config API did not return a logo URL.' };
  }

  try {
    return { ok: true, url: new URL(assetPath, target.adminUrl).toString() };
  } catch {
    return { ok: false, message: 'The config API returned an invalid logo URL.' };
  }
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 640,
    height: 980,
    title: 'OBVS Client Settings',
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });
  mainWindow = win;
  win.setMenuBarVisibility(false);
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event) => event.preventDefault());
  win.webContents.on('did-finish-load', () => {
    win.webContents.send('session:status', session.status);
  });
  void win.loadFile(join(__dirname, '../index.html'));
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
    // The hidden toast window would otherwise keep the app alive after the
    // settings window closes.
    if (process.platform !== 'darwin' && toastWindow && !toastWindow.isDestroyed()) {
      toastWindow.destroy();
    }
  });
}

app.whenReady().then(async () => {
  // Retry if the Overwolf package manager was not exposed at module load.
  setupGep();
  if (!gepListening) console.warn('[gep] Overwolf package manager is unavailable.');
  createToastWindow();
  const settings = await refreshSessionConfig();
  const hotkeyError = applyHotkeys(settings?.hotkeys ?? DEFAULT_HOTKEYS);
  if (hotkeyError !== null) {
    hotkeyWarning = `Saved hotkeys could not be registered; defaults are active. ${hotkeyError}`;
    console.error(`[hotkeys] ${hotkeyError}`);
    showToast('Some hotkeys are unavailable; open settings.');
  }

  try {
    const stored = await outbox.load();
    if (session.restore(stored)) session.resume();
  } catch (error) {
    console.error(`[outbox] could not load stored session: ${String(error)}`);
    clientLog.record('error', 'outbox.load', String(error));
  } finally {
    sessionRestored = true;
    for (const { kind, update } of pendingGep.splice(0)) {
      if (kind === 'info') session.handleInfo(update);
      else session.handleEvent(update);
    }
  }

  timerSampler = startTimerSampler(session, {
    enabled: process.env.OBVS_SPIKE_DETECTION !== '0',
    isWindowFocused: () => mainWindow?.isFocused() ?? false,
    log: (level, event, message, data) => clientLog.record(level, event, message, data),
  });

  ipcMain.handle('settings:load', (event) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unauthorized window.');
    return loadSettings();
  });
  ipcMain.handle('settings:save', (event, input: unknown) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unauthorized window.');
    return saveSettings(input);
  });
  ipcMain.handle('settings:clear-auth-key', async (event) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unauthorized window.');
    if (saving) throw new Error('A settings save is in progress.');
    await keytar.deletePassword(SERVICE, ACCOUNT);
    await refreshSessionConfig();
  });
  ipcMain.handle('settings:clear-admin-key', async (event) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unauthorized window.');
    if (saving) throw new Error('A settings save is in progress.');
    await keytar.deletePassword(SERVICE, ADMIN_ACCOUNT);
  });
  ipcMain.handle('teams:load', (event, input: unknown) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unauthorized window.');
    return loadTeams(input);
  });
  ipcMain.handle('teams:save', (event, input: unknown) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unauthorized window.');
    return saveTeams(input);
  });
  ipcMain.handle('series:start', (event, input: unknown) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unauthorized window.');
    return startSeries(input);
  });
  ipcMain.handle('teams:upload-logo', (event, input: unknown) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unauthorized window.');
    return uploadTeamLogo(input);
  });
  ipcMain.handle('match:clear-stuck', (event, input: unknown) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unauthorized window.');
    return clearStuckMatch(input);
  });
  ipcMain.handle('session:status', (event) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unauthorized window.');
    return session.status;
  });
  ipcMain.handle('session:connect', (event) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unauthorized window.');
    session.connect();
    return session.status;
  });
  ipcMain.handle('session:disconnect', (event) => {
    if (event.sender !== mainWindow?.webContents) throw new Error('Unauthorized window.');
    session.disconnect();
    return session.status;
  });

  createWindow();
}).catch(console.error);

app.on('will-quit', () => {
  timerSampler?.stop();
  globalShortcut.unregisterAll();
});
app.on('activate', () => {
  if (!mainWindow) createWindow();
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    void outbox.flush().finally(() => app.quit());
  }
});
