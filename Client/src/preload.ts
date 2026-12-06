import type { SessionStatus } from './session';
import type { HotkeyBindings } from './settings';

const { contextBridge, ipcRenderer } =
  require('electron') as typeof import('electron');

type PreloadSettingsInput = {
  serverUrl: string;
  groupCode: string;
  displayName: string;
  adminUrl: string;
  authKey: string;
  adminKey: string;
  hotkeys: HotkeyBindings;
};

type TeamInput = {
  name: string;
  tricode: string;
  logoUrl: string | null;
};

type TeamTarget = {
  adminUrl: string;
  groupCode: string;
};

type SeriesFormat = 'BO1' | 'BO3' | 'BO5';

contextBridge.exposeInMainWorld('obvs', {
  loadSettings: () => ipcRenderer.invoke('settings:load'),

  saveSettings: (values: PreloadSettingsInput) =>
    ipcRenderer.invoke('settings:save', values),

  clearAuthKey: () => ipcRenderer.invoke('settings:clear-auth-key'),

  clearAdminKey: () => ipcRenderer.invoke('settings:clear-admin-key'),

  loadTeams: (target: TeamTarget) => ipcRenderer.invoke('teams:load', target),

  saveTeams: (
    target: TeamTarget & { teams: [TeamInput, TeamInput]; seriesFormat: SeriesFormat },
  ) => ipcRenderer.invoke('teams:save', target),

  startSeries: (target: TeamTarget & { startingWins: [number, number] }) =>
    ipcRenderer.invoke('series:start', target),

  uploadTeamLogo: (target: TeamTarget) =>
    ipcRenderer.invoke('teams:upload-logo', target),

  clearStuckMatch: (target: TeamTarget) =>
    ipcRenderer.invoke('match:clear-stuck', target),

  getSessionStatus: () => ipcRenderer.invoke('session:status'),

  connect: () => ipcRenderer.invoke('session:connect'),

  disconnect: () => ipcRenderer.invoke('session:disconnect'),

  onSessionStatus: (callback: (status: SessionStatus) => void) => {
    ipcRenderer.on('session:status', (_event, status: SessionStatus) => callback(status));
  }
});
