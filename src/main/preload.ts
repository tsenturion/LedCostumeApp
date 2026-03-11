import { contextBridge, ipcRenderer, IpcRendererEvent } from 'electron';

export type Channels = 'ipc-example';

const electronHandler = {
  saveFile: (options: object) =>
    ipcRenderer.invoke('dialog:save-file', options),
  openFile: (options: object) =>
    ipcRenderer.invoke('dialog:open-file', options),
  writeFile: (path: string, data: object) =>
    ipcRenderer.invoke('write-file', { path, data }),
  readFile: (path: string) => ipcRenderer.invoke('read-file', { path }),
  readRawFile: (path: string) => ipcRenderer.invoke('read-raw-file', { path }),
  trackDuration: (path: string) =>
    ipcRenderer.invoke('track-duration', { path }),
  importMusicFile: (sourcePath: string) =>
    ipcRenderer.invoke('import-music-file', { sourcePath }),
  createScenarioArchive: (scenarioPath: string) =>
    ipcRenderer.invoke('create-scenario-archive', { scenarioPath }),
  mcuListPorts: () => ipcRenderer.invoke('mcu:list-ports'),
  mcuStatus: () => ipcRenderer.invoke('mcu:status'),
  mcuLaunchCh340Driver: () => ipcRenderer.invoke('mcu:launch-ch340-driver'),
  mcuGenerateWifiIno: (payload?: {
    ssid?: string;
    password?: string;
    deviceId?: string;
  }) => ipcRenderer.invoke('mcu:generate-wifi-ino', payload || {}),
  mcuProvisionWifi: (payload?: {
    targets?: string | string[];
    protocol?: string;
    port?: number;
    timeoutMs?: number;
    ssid?: string;
    password?: string;
    deviceId?: string;
    restartAfterSave?: boolean;
  }) => ipcRenderer.invoke('mcu:provision-wifi', payload || {}),
  mcuProvisionClear: (payload?: {
    targets?: string | string[];
    protocol?: string;
    port?: number;
    timeoutMs?: number;
  }) => ipcRenderer.invoke('mcu:provision-clear', payload || {}),
  mcuDiscoverWifiTargets: (payload?: {
    targets?: string | string[];
    protocol?: string;
    port?: number;
    connectPath?: string;
    timeoutMs?: number;
    maxHosts?: number;
    concurrency?: number;
  }) => ipcRenderer.invoke('mcu:discover-wifi-targets', payload || {}),
  mcuConnect: (
    payloadOrPortPath:
      | {
          portPath?: string;
          baudRate?: number;
          transport?: string;
          usbDispatchMode?: string;
          wifi?: any;
        }
      | string,
    baudRate?: number,
  ) => {
    if (typeof payloadOrPortPath === 'string') {
      return ipcRenderer.invoke('mcu:connect', {
        portPath: payloadOrPortPath,
        baudRate,
      });
    }

    return ipcRenderer.invoke('mcu:connect', payloadOrPortPath || {});
  },
  mcuDisconnect: () => ipcRenderer.invoke('mcu:disconnect'),
  mcuStopScenario: () => ipcRenderer.invoke('mcu:stop-scenario'),
  mcuTestLink: (payload?: {
    portPath?: string;
    baudRate?: number;
    transport?: string;
    usbDispatchMode?: string;
    wifi?: any;
  }) => ipcRenderer.invoke('mcu:test-link', payload || {}),
  mcuTestLed: (payload?: { color?: string; deviceConfig?: any }) =>
    ipcRenderer.invoke('mcu:test-led', payload || {}),
  mcuSendScenario: (scenarioData: any[], mode?: string, deviceConfig?: any) =>
    ipcRenderer.invoke('mcu:send-scenario', {
      scenarioData,
      mode,
      deviceConfig,
    }),

  readCatalog: (path: string) => ipcRenderer.invoke('read-catalog', { path }),
  setWindowUnsavedState: (hasUnsavedChanges: boolean) =>
    ipcRenderer.send('window:set-unsaved-state', hasUnsavedChanges),

  sendMessage(channel: Channels, ...args: unknown[]) {
    ipcRenderer.send(channel, ...args);
  },
  on(channel: Channels, func: (...args: unknown[]) => void) {
    const subscription = (_event: IpcRendererEvent, ...args: unknown[]) =>
      func(...args);
    ipcRenderer.on(channel, subscription);

    return () => {
      ipcRenderer.removeListener(channel, subscription);
    };
  },
  once(channel: Channels, func: (...args: unknown[]) => void) {
    ipcRenderer.once(channel, (_event, ...args) => func(...args));
  },
};

contextBridge.exposeInMainWorld('electron', electronHandler);

export type ElectronHandler = typeof electronHandler;
