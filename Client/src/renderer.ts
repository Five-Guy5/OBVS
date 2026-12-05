// This file is loaded as a classic browser script, not a CommonJS module, so
// it cannot import even type-only symbols. Keep these in sync with session.ts
// and settings.ts.
type SessionState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'stopping';
interface SessionStatus {
  state: SessionState;
  error: string | null;
  warning: string | null;
}

type Field = 'serverUrl' | 'groupCode' | 'displayName' | 'adminUrl' | 'authKey' | 'adminKey';
type HotkeyAction = 'techPause' | 'timeoutLeft' | 'timeoutRight' | 'spikePlanted' | 'endMap';
type HotkeyBindings = Record<HotkeyAction, string>;
type SettingsInput = Record<Field, string> & { hotkeys: HotkeyBindings };
type FieldErrors = Partial<Record<Field | 'hotkeys', string>>;

type TeamSide = 'attack' | 'defense';
interface TeamConfig {
  name: string;
  tricode: string;
  logoUrl: string | null;
  startingSide: TeamSide;
}
interface ProductionConfig {
  teams: [TeamConfig, TeamConfig];
  [key: string]: unknown;
}
interface TeamInput {
  name: string;
  tricode: string;
  logoUrl: string | null;
}
interface TeamTarget {
  adminUrl: string;
  groupCode: string;
}
type TeamResult = {
  ok: boolean;
  message?: string;
  production?: ProductionConfig;
};

interface Window {
  obvs: {
    loadSettings(): Promise<Omit<SettingsInput, 'authKey' | 'adminKey'> & {
      hasAuthKey: boolean;
      hasAdminKey: boolean;
      warning?: string;
    }>;
    saveSettings(values: SettingsInput): Promise<
      { ok: true } | { ok: false; errors?: FieldErrors; message?: string }
    >;
    clearAuthKey(): Promise<void>;
    clearAdminKey(): Promise<void>;
    loadTeams(target: TeamTarget): Promise<TeamResult>;
    saveTeams(target: TeamTarget & { teams: [TeamInput, TeamInput] }): Promise<TeamResult>;
    uploadTeamLogo(target: TeamTarget): Promise<
      { ok: true; url: string } | { ok: false; message: string; canceled?: boolean }
    >;
    clearStuckMatch(target: TeamTarget): Promise<{ ok: boolean; message: string }>;
    getSessionStatus(): Promise<SessionStatus>;
    connect(): Promise<SessionStatus>;
    disconnect(): Promise<SessionStatus>;
    onSessionStatus(callback: (status: SessionStatus) => void): void;
  };
}

const form = document.querySelector<HTMLFormElement>('#settings-form')!;
const saveButton = document.querySelector<HTMLButtonElement>('#save')!;
const clearKeyButton = document.querySelector<HTMLButtonElement>('#clear-auth-key')!;
const statusMessage = document.querySelector<HTMLElement>('#status')!;
const hint = document.querySelector<HTMLElement>('#key-hint')!;
const connectButton = document.querySelector<HTMLButtonElement>('#connect')!;
const disconnectButton = document.querySelector<HTMLButtonElement>('#disconnect')!;
const sessionIcon = document.querySelector<HTMLElement>('#session-icon')!;
const sessionStatus = document.querySelector<HTMLElement>('#session-status')!;
const sessionWarning = document.querySelector<HTMLElement>('#session-warning')!;
const hotkeysError = document.querySelector<HTMLElement>('#hotkeys-error')!;
const clearAdminKeyButton = document.querySelector<HTMLButtonElement>('#clear-admin-key')!;
const adminKeyHint = document.querySelector<HTMLElement>('#admin-key-hint')!;
const teamsStatus = document.querySelector<HTMLElement>('#teams-status')!;
const loadTeamsButton = document.querySelector<HTMLButtonElement>('#load-teams')!;
const saveTeamsButton = document.querySelector<HTMLButtonElement>('#save-teams')!;
const clearStuckButton = document.querySelector<HTMLButtonElement>('#clear-stuck-match')!;
const configStatus = document.querySelector<HTMLElement>('#config-status')!;

const SESSION_DISPLAY: Record<SessionState, { text: string; icon: string }> = {
  idle: { text: 'Idle', icon: '○' },
  connecting: { text: 'Connecting…', icon: '◌' },
  live: { text: 'Live', icon: '●' },
  reconnecting: { text: 'Reconnecting…', icon: '◌' },
  stopping: { text: 'Stopping…', icon: '■' }
};

function renderSessionStatus(status: SessionStatus): void {
  const display = SESSION_DISPLAY[status.state];
  sessionIcon.textContent = status.error ? '⚠' : display.icon;
  sessionStatus.textContent = status.error
    ? `${display.text} — ${status.error}`
    : display.text;
  sessionWarning.textContent = status.warning ?? '';
  connectButton.disabled = status.state !== 'idle';
  disconnectButton.disabled = status.state === 'idle' || status.state === 'stopping';
}
const fields: Record<Field, HTMLInputElement> = {
  serverUrl: document.querySelector<HTMLInputElement>('#serverUrl')!,
  groupCode: document.querySelector<HTMLInputElement>('#groupCode')!,
  displayName: document.querySelector<HTMLInputElement>('#displayName')!,
  adminUrl: document.querySelector<HTMLInputElement>('#adminUrl')!,
  authKey: document.querySelector<HTMLInputElement>('#authKey')!,
  adminKey: document.querySelector<HTMLInputElement>('#adminKey')!
};
const hotkeyFields: Record<HotkeyAction, HTMLInputElement> = {
  techPause: document.querySelector<HTMLInputElement>('#hotkey-techPause')!,
  timeoutLeft: document.querySelector<HTMLInputElement>('#hotkey-timeoutLeft')!,
  timeoutRight: document.querySelector<HTMLInputElement>('#hotkey-timeoutRight')!,
  spikePlanted: document.querySelector<HTMLInputElement>('#hotkey-spikePlanted')!,
  endMap: document.querySelector<HTMLInputElement>('#hotkey-endMap')!
};
const HOTKEY_ACTIONS = Object.keys(hotkeyFields) as HotkeyAction[];
const teamFields = [
  {
    name: document.querySelector<HTMLInputElement>('#team0-name')!,
    tricode: document.querySelector<HTMLInputElement>('#team0-tricode')!,
    logo: document.querySelector<HTMLInputElement>('#team0-logo')!,
    preview: document.querySelector<HTMLImageElement>('#team0-preview')!,
    upload: document.querySelector<HTMLButtonElement>('#team0-upload')!
  },
  {
    name: document.querySelector<HTMLInputElement>('#team1-name')!,
    tricode: document.querySelector<HTMLInputElement>('#team1-tricode')!,
    logo: document.querySelector<HTMLInputElement>('#team1-logo')!,
    preview: document.querySelector<HTMLImageElement>('#team1-preview')!,
    upload: document.querySelector<HTMLButtonElement>('#team1-upload')!
  }
] as const;
let hasAuthKey = false;
let hasAdminKey = false;

function showErrors(errors: FieldErrors = {}): void {
  for (const name of Object.keys(fields) as Field[]) {
    document.getElementById(`${name}-error`)!.textContent = errors[name] ?? '';
    fields[name].setAttribute('aria-invalid', String(Boolean(errors[name])));
  }
  hotkeysError.textContent = errors.hotkeys ?? '';
  for (const action of HOTKEY_ACTIONS) {
    hotkeyFields[action].setAttribute(
      'aria-invalid',
      String(Boolean(errors.hotkeys)),
    );
  }
  const first = (Object.keys(fields) as Field[]).find((name) => errors[name]);
  if (first) fields[first].focus();
  else if (errors.hotkeys) hotkeyFields.techPause.focus();
}

function updateHint(): void {
  hint.textContent = hasAuthKey
    ? 'Auth key saved securely. Leave blank to keep it, or enter a replacement.'
    : 'Auth key is optional. Leave blank if the server has no auth key.';
  adminKeyHint.textContent = hasAdminKey
    ? 'Admin key saved securely. Leave blank to keep it, or enter a replacement.'
    : 'Set OBVS_ADMIN_KEY on the server, then save that key here to edit team identity.';
  clearKeyButton.hidden = !hasAuthKey;
  clearAdminKeyButton.hidden = !hasAdminKey;
  if (!hasAdminKey) teamsStatus.textContent = 'Save an admin key to load team identity.';
}

function updateLogoPreview(index: 0 | 1): void {
  const field = teamFields[index];
  const url = field.logo.value.trim();
  field.preview.hidden = url.length === 0;
  if (url.length === 0) {
    field.preview.removeAttribute('src');
  } else {
    field.preview.src = url;
  }
}

function renderTeams(production: ProductionConfig): void {
  production.teams.forEach((team, index) => {
    const field = teamFields[index as 0 | 1];
    field.name.value = team.name;
    field.tricode.value = team.tricode;
    field.logo.value = team.logoUrl ?? '';
    updateLogoPreview(index as 0 | 1);
  });
}

async function loadTeamConfig(): Promise<void> {
  if (!hasAdminKey) {
    teamsStatus.textContent = 'Save an admin key to load team identity.';
    return;
  }
  teamsStatus.textContent = 'Loading teams…';
  try {
    const result = await window.obvs.loadTeams({
      adminUrl: fields.adminUrl.value.trim(),
      groupCode: fields.groupCode.value.trim()
    });
    if (!result.ok || result.production === undefined) {
      teamsStatus.textContent = result.message ?? 'Could not load teams.';
      return;
    }
    renderTeams(result.production);
    teamsStatus.textContent = 'Teams loaded.';
  } catch {
    teamsStatus.textContent = 'Could not load teams.';
  }
}

async function saveTeamConfig(): Promise<void> {
  teamsStatus.textContent = '';
  saveTeamsButton.disabled = true;
  try {
    const team = (index: 0 | 1): TeamInput => ({
      name: teamFields[index].name.value,
      tricode: teamFields[index].tricode.value,
      logoUrl: teamFields[index].logo.value.trim() || null
    });
    const result = await window.obvs.saveTeams({
      adminUrl: fields.adminUrl.value.trim(),
      groupCode: fields.groupCode.value.trim(),
      teams: [team(0), team(1)]
    });
    if (!result.ok || result.production === undefined) {
      teamsStatus.textContent = result.message ?? 'Could not save teams.';
      return;
    }
    renderTeams(result.production);
    teamsStatus.textContent = 'Teams saved.';
  } catch {
    teamsStatus.textContent = 'Could not save teams.';
  } finally {
    saveTeamsButton.disabled = false;
  }
}

async function chooseLogo(index: 0 | 1): Promise<void> {
  const button = teamFields[index].upload;
  button.disabled = true;
  teamsStatus.textContent = '';
  try {
    const result = await window.obvs.uploadTeamLogo({
      adminUrl: fields.adminUrl.value.trim(),
      groupCode: fields.groupCode.value.trim()
    });
    if (!result.ok) {
      if (!result.canceled) teamsStatus.textContent = result.message;
      return;
    }
    teamFields[index].logo.value = result.url;
    updateLogoPreview(index);
    teamsStatus.textContent = 'Logo uploaded. Save teams to apply it.';
  } catch {
    teamsStatus.textContent = 'Could not upload the logo.';
  } finally {
    button.disabled = false;
  }
}

async function clearStuckMatch(): Promise<void> {
  configStatus.textContent = '';
  clearStuckButton.disabled = true;
  try {
    const result = await window.obvs.clearStuckMatch({
      adminUrl: fields.adminUrl.value.trim(),
      groupCode: fields.groupCode.value.trim()
    });
    configStatus.textContent = result.message;
  } catch {
    configStatus.textContent = 'Could not clear the server Match.';
  } finally {
    clearStuckButton.disabled = false;
  }
}

async function initialize(): Promise<void> {
  saveButton.disabled = true;
  window.obvs.onSessionStatus(renderSessionStatus);
  void window.obvs.getSessionStatus().then(renderSessionStatus).catch(() => {
    statusMessage.textContent = 'Could not load the session status.';
  });
  try {
    const saved = await window.obvs.loadSettings();
    fields.serverUrl.value = saved.serverUrl;
    fields.groupCode.value = saved.groupCode;
    fields.displayName.value = saved.displayName;
    fields.adminUrl.value = saved.adminUrl;
    for (const action of HOTKEY_ACTIONS) {
      hotkeyFields[action].value = saved.hotkeys?.[action] ?? '';
    }
    hasAuthKey = saved.hasAuthKey;
    hasAdminKey = saved.hasAdminKey;
    updateHint();
    for (const index of [0, 1] as const) updateLogoPreview(index);
    if (saved.warning) statusMessage.textContent = saved.warning;
    if (hasAdminKey && fields.groupCode.value.trim() !== '') void loadTeamConfig();
  } catch {
    statusMessage.textContent = 'Could not load settings. Check OS credential access, then enter values and save.';
  } finally {
    saveButton.disabled = false;
  }
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  showErrors();
  statusMessage.textContent = '';
  saveButton.disabled = true;
  clearKeyButton.disabled = true;
  const values: SettingsInput = {
    serverUrl: fields.serverUrl.value,
    groupCode: fields.groupCode.value,
    displayName: fields.displayName.value,
    adminUrl: fields.adminUrl.value,
    authKey: fields.authKey.value,
    adminKey: fields.adminKey.value,
    hotkeys: {
      techPause: hotkeyFields.techPause.value.trim(),
      timeoutLeft: hotkeyFields.timeoutLeft.value.trim(),
      timeoutRight: hotkeyFields.timeoutRight.value.trim(),
      spikePlanted: hotkeyFields.spikePlanted.value.trim(),
      endMap: hotkeyFields.endMap.value.trim()
    }
  };
  try {
    const result = await window.obvs.saveSettings(values);
    if (!result.ok) {
      showErrors(result.errors);
      statusMessage.textContent = result.message ?? 'Fix the highlighted fields.';
      return;
    }
    fields.serverUrl.value = values.serverUrl.trim();
    fields.groupCode.value = values.groupCode.trim();
    fields.displayName.value = values.displayName.trim();
    fields.adminUrl.value = values.adminUrl.trim();
    for (const action of HOTKEY_ACTIONS) {
      hotkeyFields[action].value = values.hotkeys[action];
    }
    hasAuthKey = values.authKey.length > 0 || hasAuthKey;
    fields.authKey.value = '';
    hasAdminKey = values.adminKey.length > 0 || hasAdminKey;
    fields.adminKey.value = '';
    updateHint();
    statusMessage.textContent = 'Settings saved.';
    if (hasAdminKey && fields.groupCode.value.trim() !== '') void loadTeamConfig();
  } catch {
    statusMessage.textContent = 'Could not save settings.';
  } finally {
    saveButton.disabled = false;
    clearKeyButton.disabled = false;
  }
});

clearKeyButton.addEventListener('click', async () => {
  clearKeyButton.disabled = true;
  saveButton.disabled = true;
  statusMessage.textContent = '';
  try {
    await window.obvs.clearAuthKey();
    hasAuthKey = false;
    fields.authKey.value = '';
    updateHint();
    statusMessage.textContent = 'Saved auth key removed.';
  } catch {
    statusMessage.textContent = 'Could not remove the saved auth key.';
  } finally {
    clearKeyButton.disabled = false;
    saveButton.disabled = false;
  }
});

clearAdminKeyButton.addEventListener('click', async () => {
  clearAdminKeyButton.disabled = true;
  saveButton.disabled = true;
  teamsStatus.textContent = '';
  try {
    await window.obvs.clearAdminKey();
    hasAdminKey = false;
    fields.adminKey.value = '';
    updateHint();
    teamsStatus.textContent = 'Saved admin key removed.';
  } catch {
    teamsStatus.textContent = 'Could not remove the saved admin key.';
  } finally {
    clearAdminKeyButton.disabled = false;
    saveButton.disabled = false;
  }
});

clearStuckButton.addEventListener('click', () => { void clearStuckMatch(); });
loadTeamsButton.addEventListener('click', () => { void loadTeamConfig(); });
saveTeamsButton.addEventListener('click', () => { void saveTeamConfig(); });
for (const index of [0, 1] as const) {
  teamFields[index].upload.addEventListener('click', () => { void chooseLogo(index); });
  teamFields[index].logo.addEventListener('input', () => updateLogoPreview(index));
  teamFields[index].logo.addEventListener('change', () => updateLogoPreview(index));
  teamFields[index].preview.addEventListener('error', () => {
    teamFields[index].preview.hidden = true;
  });
}

async function runSessionAction(
  action: () => Promise<SessionStatus>,
  button: HTMLButtonElement
): Promise<void> {
  button.disabled = true;
  statusMessage.textContent = '';
  try {
    renderSessionStatus(await action());
  } catch {
    statusMessage.textContent = 'Could not change the session state.';
    try {
      renderSessionStatus(await window.obvs.getSessionStatus());
    } catch {
      button.disabled = false;
    }
  }
}

connectButton.addEventListener('click', () => {
  void runSessionAction(() => window.obvs.connect(), connectButton);
});

disconnectButton.addEventListener('click', () => {
  void runSessionAction(() => window.obvs.disconnect(), disconnectButton);
});

void initialize();
