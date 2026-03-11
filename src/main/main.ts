/**
 * Этот модуль выполняется в основном процессе Electron.
 * Из него запускается процесс отрисовки и настраивается
 * межпроцессное взаимодействие (IPC).
 *
 * При запуске `npm run build` или `npm run build:main` этот файл
 * компилируется в `./src/main.js` через сборщик, что улучшает производительность.
 */
import * as pathlib from 'path';
import os from 'os';
import { execFile, spawn } from 'child_process';
import * as http from 'http';
import * as https from 'https';
import { URL } from 'url';
import { app, BrowserWindow, shell, ipcMain, dialog } from 'electron';
import { autoUpdater } from 'electron-updater';
import log from 'electron-log';
import sourceMapSupport from 'source-map-support';
import electronDebug from 'electron-debug';
import installExtension, {
  REACT_DEVELOPER_TOOLS,
} from 'electron-devtools-installer';
import fs from 'fs';
import * as mm from 'music-metadata';
import MenuBuilder from './menu';
import resolveHtmlPath from './util';

class AppUpdater {
  constructor() {
    log.transports.file.level = 'info';
    autoUpdater.logger = log;
    autoUpdater.checkForUpdatesAndNotify();
  }
}

let mainWindow: BrowserWindow | null = null;
let rendererHasUnsavedChanges = false;

const isValidPath = (inputPath: unknown): inputPath is string => {
  return typeof inputPath === 'string' && inputPath.trim().length > 0;
};

const APP_DATA_DIRS = {
  music: pathlib.resolve('data/music'),
  patterns: pathlib.resolve('data/patterns'),
  costumes: pathlib.resolve('data/costumes'),
  scenarios: pathlib.resolve('data/scenarios'),
  archives: pathlib.resolve('data/archives'),
  deviceOutbox: pathlib.resolve('data/device_outbox'),
  firmwareProfiles: pathlib.resolve('data/firmware_profiles'),
  logs: pathlib.resolve('data/logs'),
};

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav']);
const MCU_TRANSPORT_SERIAL = 'serial-powershell';
const MCU_TRANSPORT_WIFI = 'wifi-http';
const MCU_TRANSPORT_MODE =
  process.platform === 'win32' ? MCU_TRANSPORT_SERIAL : MCU_TRANSPORT_WIFI;
const DEFAULT_MCU_BAUD_RATE = 115200;
const DEFAULT_WIFI_PROTOCOL = 'http';
const DEFAULT_WIFI_PORT = 80;
const DEFAULT_WIFI_CONNECT_PATH = '/status';
const DEFAULT_WIFI_SEND_PATH = '/scenario';
const DEFAULT_WIFI_TIMEOUT_MS = 2500;
const WIFI_TEST_LED_REPEAT_COUNT = 2;
const WIFI_TEST_LED_REPEAT_DELAY_MS = 35;
const DEFAULT_WIFI_DISCOVERY_TIMEOUT_MS = 220;
const DEFAULT_WIFI_DISCOVERY_MAX_HOSTS = 512;
const DEFAULT_WIFI_DISCOVERY_CONCURRENCY = 48;
const LED_FRAME_MS = 200;
const LED_FPS = 5;
const WEMOS_BOARD_PROFILE = 'wemos-d1-mini-esp8266';
const MCU_PROTOCOL_JSON_FRAMES = 'json-frames-v1';
const MCU_PROTOCOL_RAW_RGB = 'rgb-frames-v1';
const MCU_USB_DISPATCH_SEQUENTIAL = 'sequential';
const MCU_USB_DISPATCH_PARALLEL = 'parallel';
const DEFAULT_MCU_USB_DISPATCH_MODE = MCU_USB_DISPATCH_SEQUENTIAL;
const WEMOS_PIN_OPTIONS = new Set([
  'D0',
  'D1',
  'D2',
  'D3',
  'D4',
  'D5',
  'D6',
  'D7',
  'D8',
]);
const DEFAULT_WEMOS_LED_PIN_MAP = Object.freeze({
  channel1: 'D8',
  channel2: 'D7',
  channel3: 'D6',
  channel4: 'D5',
  channel5: 'D1',
});
const MCU_CHANNEL_IDS = Object.keys(DEFAULT_WEMOS_LED_PIN_MAP);
const MCU_SERIAL_PROTOCOL_NAME = 'usb-serial-jsonl-v1';
const MCU_SERIAL_PROTOCOL_FRAMING = 'newline-delimited-json';
const MCU_WIFI_PROTOCOL_NAME = 'wifi-http-json-v1';
const MCU_WIFI_PROTOCOL_FRAMING = 'http-json-post';
const MCU_PROTOCOL_ENCODING = 'utf-8';
const MCU_LOG_FILE_PATH = pathlib.join(APP_DATA_DIRS.logs, 'mcu_runtime.jsonl');
const MCU_DRIVER_LOG_FILE_PATH = pathlib.join(
  APP_DATA_DIRS.logs,
  'mcu_driver_runtime.jsonl',
);
const MCU_STATE_FILE_PATH = pathlib.join(APP_DATA_DIRS.logs, 'mcu_state.json');
const MCU_LOG_ROTATE_BYTES = 8 * 1024 * 1024;
const MCU_SEND_ABORT_ERROR_CODE = 'mcu-send-aborted';
const CH340_DRIVER_EXECUTABLE_PATH = pathlib.resolve(
  'tools/drivers/ch340/CH341SER.EXE',
);
const WIFI_PROVISION_CONFIG_PATH = '/provision/config';
const WIFI_PROVISION_CLEAR_PATH = '/provision/clear';
const WIFI_PROVISION_RESTART_PATH = '/provision/restart';
const WIFI_FIRMWARE_TEMPLATE_PATH = pathlib.resolve(
  'firmware/wemos_wifi_http_json/wemos_wifi_http_json.ino',
);
const WIFI_FIRMWARE_GENERATED_DIR = pathlib.join(
  APP_DATA_DIRS.firmwareProfiles,
  'wemos_wifi_http_json_generated',
);
const DEFAULT_LED_BRIGHTNESS_PERCENT = 35;

type SerialPortEntry = {
  path: string;
  name: string;
};

type McuTransportMode = typeof MCU_TRANSPORT_SERIAL | typeof MCU_TRANSPORT_WIFI;

type McuWifiProtocol = 'http' | 'https';

type McuWifiConfig = {
  targets: string[];
  protocol: McuWifiProtocol;
  port: number;
  connectPath: string;
  sendPath: string;
  timeoutMs: number;
};

type McuWifiTarget = {
  id: string;
  host: string;
  protocol: McuWifiProtocol;
  port: number;
  connectPath: string;
  sendPath: string;
  timeoutMs: number;
  connectUrl: string;
  sendUrl: string;
};

type McuTransferResult = {
  success: boolean;
  error?: string;
  rawError?: string;
  bytesWritten?: number;
  response?: string;
  statusCode?: number;
  bytesRead?: number;
};

type McuProtocolMode =
  | typeof MCU_PROTOCOL_JSON_FRAMES
  | typeof MCU_PROTOCOL_RAW_RGB;
type McuUsbDispatchMode =
  | typeof MCU_USB_DISPATCH_SEQUENTIAL
  | typeof MCU_USB_DISPATCH_PARALLEL;

const mcuConnectionState = {
  connected: false,
  transport: MCU_TRANSPORT_MODE as McuTransportMode,
  portPath: '',
  connectedPorts: [] as string[],
  connectedTargets: [] as string[],
  wifiTargets: [] as McuWifiTarget[],
  wifi: {
    targets: [] as string[],
    protocol: DEFAULT_WIFI_PROTOCOL as McuWifiProtocol,
    port: DEFAULT_WIFI_PORT,
    connectPath: DEFAULT_WIFI_CONNECT_PATH,
    sendPath: DEFAULT_WIFI_SEND_PATH,
    timeoutMs: DEFAULT_WIFI_TIMEOUT_MS,
  },
  baudRate: DEFAULT_MCU_BAUD_RATE,
  usbDispatchMode: DEFAULT_MCU_USB_DISPATCH_MODE as McuUsbDispatchMode,
  connectedAt: null as string | null,
};
const mcuRuntimeMetrics = {
  connectionAttempts: 0,
  connectionSuccess: 0,
  connectionFailed: 0,
  sendAttempts: 0,
  sendSuccess: 0,
  sendFailed: 0,
  txMessages: 0,
  txBytes: 0,
  rxMessages: 0,
  rxBytes: 0,
  lastError: '',
  lastEventAt: '',
};
const mcuSendControl = {
  activeJobId: 0,
  cancelRequested: false,
  cancelReason: '',
};

const startMcuSendJob = () => {
  mcuSendControl.activeJobId += 1;
  mcuSendControl.cancelRequested = false;
  mcuSendControl.cancelReason = '';
  return mcuSendControl.activeJobId;
};

const requestMcuSendCancel = (reason = 'cancel-requested') => {
  mcuSendControl.cancelRequested = true;
  mcuSendControl.cancelReason = reason;
};

const isMcuSendJobAborted = (jobId: number) => {
  return mcuSendControl.cancelRequested || mcuSendControl.activeJobId !== jobId;
};

const throwIfMcuSendJobAborted = (jobId: number) => {
  if (!isMcuSendJobAborted(jobId)) {
    return;
  }

  const abortError = new Error(MCU_SEND_ABORT_ERROR_CODE);
  (abortError as any).code = MCU_SEND_ABORT_ERROR_CODE;
  (abortError as any).details = {
    jobId,
    activeJobId: mcuSendControl.activeJobId,
    cancelRequested: mcuSendControl.cancelRequested,
    cancelReason: mcuSendControl.cancelReason,
  };
  throw abortError;
};

const ensureDirectory = (directoryPath: string) => {
  if (!fs.existsSync(directoryPath)) {
    fs.mkdirSync(directoryPath, { recursive: true });
  }
};

const ensureDataDirectories = () => {
  Object.values(APP_DATA_DIRS).forEach((directoryPath) => {
    ensureDirectory(directoryPath);
  });
};

const normalizeMcuTransportMode = (rawTransport: unknown): McuTransportMode => {
  const normalized = String(rawTransport || '')
    .trim()
    .toLowerCase();

  if (normalized === MCU_TRANSPORT_WIFI) {
    return MCU_TRANSPORT_WIFI;
  }

  return MCU_TRANSPORT_SERIAL;
};

const normalizeMcuProtocolMode = (
  rawProtocolMode: unknown,
): McuProtocolMode => {
  const normalized = String(rawProtocolMode || '')
    .trim()
    .toLowerCase();

  if (normalized === MCU_PROTOCOL_RAW_RGB) {
    return MCU_PROTOCOL_RAW_RGB;
  }

  return MCU_PROTOCOL_JSON_FRAMES;
};

const normalizeMcuUsbDispatchMode = (
  rawDispatchMode: unknown,
): McuUsbDispatchMode => {
  const normalized = String(rawDispatchMode || '')
    .trim()
    .toLowerCase();

  if (normalized === MCU_USB_DISPATCH_PARALLEL) {
    return MCU_USB_DISPATCH_PARALLEL;
  }

  return MCU_USB_DISPATCH_SEQUENTIAL;
};

const normalizeWifiProtocol = (rawProtocol: unknown): McuWifiProtocol => {
  const normalized = String(rawProtocol || '')
    .trim()
    .toLowerCase();

  return normalized === 'https' ? 'https' : 'http';
};

const normalizeHttpPath = (rawPath: unknown, fallbackPath: string) => {
  const normalized = String(rawPath || '').trim();
  if (!normalized) {
    return fallbackPath;
  }

  return normalized.startsWith('/') ? normalized : `/${normalized}`;
};

const resolvePositiveInteger = (
  rawValue: unknown,
  fallbackValue: number,
  minValue = 1,
) => {
  const parsed = Number(rawValue);
  if (Number.isFinite(parsed) && parsed >= minValue) {
    return Math.floor(parsed);
  }

  return fallbackValue;
};

const splitWifiTargets = (rawTargets: unknown) => {
  if (Array.isArray(rawTargets)) {
    return rawTargets
      .map((entry) => String(entry || '').trim())
      .filter((entry) => entry.length > 0);
  }

  return String(rawTargets || '')
    .split(/[\n,; ]+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
};

const IPV4_HOST_REGEX =
  /^(25[0-5]|2[0-4]\d|1?\d{1,2})(\.(25[0-5]|2[0-4]\d|1?\d{1,2})){3}$/;

const isIpv4Host = (rawHost: unknown) => {
  const normalized = String(rawHost || '').trim();
  return IPV4_HOST_REGEX.test(normalized);
};

const tryParseJsonText = (rawText: unknown) => {
  try {
    return JSON.parse(String(rawText || ''));
  } catch (_error) {
    return null;
  }
};

const parseWifiTargetHostPort = (target: string, fallbackPort: number) => {
  const directUrlMatch = /^https?:\/\//i.test(target);
  if (directUrlMatch) {
    try {
      const parsed = new URL(target);
      const host = String(parsed.hostname || '').trim();
      const port = resolvePositiveInteger(
        parsed.port || '',
        parsed.protocol === 'https:' ? 443 : fallbackPort,
      );
      if (!host) {
        return null;
      }

      return {
        host,
        port,
      };
    } catch (_error) {
      return null;
    }
  }

  const match = String(target).match(/^([^:\s/]+):(\d{1,5})$/);
  if (match) {
    return {
      host: String(match[1]).trim(),
      port: resolvePositiveInteger(match[2], fallbackPort),
    };
  }

  return {
    host: String(target || '').trim(),
    port: fallbackPort,
  };
};

const parseProvisionRuntimeIp = (rawResponseText: unknown) => {
  const parsed = tryParseJsonText(rawResponseText);
  if (!parsed || typeof parsed !== 'object') {
    return '';
  }

  const runtimeIpCandidates = [
    (parsed as any).staIp,
    (parsed as any).ip,
    (parsed as any).runtimeIp,
  ];
  const candidate = runtimeIpCandidates
    .map((entry) => String(entry || '').trim())
    .find((entry) => isIpv4Host(entry) && entry !== '0.0.0.0');

  return candidate || '';
};

const listLocalIpv4NetworkSegments = () => {
  const interfacesMap = os.networkInterfaces();
  const uniqueSegments = new Map<string, Set<number>>();

  Object.values(interfacesMap).forEach((entries) => {
    (entries || []).forEach((entry) => {
      const family = String((entry as any)?.family || '').toLowerCase();
      const isIpv4Family = family === 'ipv4' || family === '4';
      if (!isIpv4Family || Boolean(entry?.internal)) {
        return;
      }

      const address = String((entry as any)?.address || '').trim();
      if (!isIpv4Host(address) || address.startsWith('169.254.')) {
        return;
      }

      const octets = address.split('.').map((chunk) => Number(chunk));
      if (
        octets.length !== 4 ||
        octets.some((chunk) => !Number.isFinite(chunk))
      ) {
        return;
      }

      const segment = `${octets[0]}.${octets[1]}.${octets[2]}`;
      if (!uniqueSegments.has(segment)) {
        uniqueSegments.set(segment, new Set<number>());
      }
      uniqueSegments.get(segment)?.add(octets[3]);
    });
  });

  return Array.from(uniqueSegments.entries()).map(([segment, ownHosts]) => ({
    segment,
    ownHosts,
  }));
};

const buildWifiDiscoveryCandidates = ({
  rawTargets,
  fallbackPort,
  maxHosts,
}: {
  rawTargets: unknown;
  fallbackPort: number;
  maxHosts: number;
}) => {
  const candidates: { host: string; source: string }[] = [];
  const seenHosts = new Set<string>();
  const safeMaxHosts = Math.max(1, maxHosts);

  const pushHost = (host: string, source: string) => {
    const normalizedHost = String(host || '').trim();
    if (!isIpv4Host(normalizedHost) || seenHosts.has(normalizedHost)) {
      return;
    }
    seenHosts.add(normalizedHost);
    candidates.push({
      host: normalizedHost,
      source,
    });
  };

  splitWifiTargets(rawTargets).forEach((rawTarget) => {
    const parsed = parseWifiTargetHostPort(rawTarget, fallbackPort);
    if (parsed?.host) {
      pushHost(parsed.host, 'settings');
    }
  });

  const localSegments = listLocalIpv4NetworkSegments();
  localSegments.forEach(({ segment, ownHosts }) => {
    for (let hostTail = 1; hostTail <= 254; hostTail += 1) {
      if (!ownHosts.has(hostTail)) {
        pushHost(`${segment}.${hostTail}`, 'local-subnet');
      }
      if (candidates.length >= safeMaxHosts) {
        break;
      }
    }
  });

  return candidates.slice(0, safeMaxHosts);
};

const normalizeWifiConfig = (rawWifi: any): McuWifiConfig => {
  const protocol = normalizeWifiProtocol(rawWifi?.protocol);
  const defaultPort = protocol === 'https' ? 443 : DEFAULT_WIFI_PORT;
  const targets = Array.from(new Set(splitWifiTargets(rawWifi?.targets)));

  return {
    targets,
    protocol,
    port: resolvePositiveInteger(rawWifi?.port, defaultPort),
    connectPath: normalizeHttpPath(
      rawWifi?.connectPath,
      DEFAULT_WIFI_CONNECT_PATH,
    ),
    sendPath: normalizeHttpPath(rawWifi?.sendPath, DEFAULT_WIFI_SEND_PATH),
    timeoutMs: resolvePositiveInteger(
      rawWifi?.timeoutMs,
      DEFAULT_WIFI_TIMEOUT_MS,
      200,
    ),
  };
};

const buildWifiTargets = (wifiConfig: McuWifiConfig): McuWifiTarget[] => {
  const targets: McuWifiTarget[] = [];
  const seenIds = new Set<string>();

  wifiConfig.targets.forEach((rawTarget) => {
    const parsed = parseWifiTargetHostPort(rawTarget, wifiConfig.port);
    if (!parsed || !parsed.host) {
      return;
    }

    const targetUrl = `${wifiConfig.protocol}://${parsed.host}:${parsed.port}`;
    if (seenIds.has(targetUrl)) {
      return;
    }
    seenIds.add(targetUrl);

    targets.push({
      id: targetUrl,
      host: parsed.host,
      protocol: wifiConfig.protocol,
      port: parsed.port,
      connectPath: wifiConfig.connectPath,
      sendPath: wifiConfig.sendPath,
      timeoutMs: wifiConfig.timeoutMs,
      connectUrl: `${targetUrl}${wifiConfig.connectPath}`,
      sendUrl: `${targetUrl}${wifiConfig.sendPath}`,
    });
  });

  return targets;
};

const getProtocolByTransport = (transport: McuTransportMode) => {
  if (transport === MCU_TRANSPORT_WIFI) {
    return {
      name: MCU_WIFI_PROTOCOL_NAME,
      framing: MCU_WIFI_PROTOCOL_FRAMING,
    };
  }

  return {
    name: MCU_SERIAL_PROTOCOL_NAME,
    framing: MCU_SERIAL_PROTOCOL_FRAMING,
  };
};

const isLikelyUsbSerialPort = (portEntry: SerialPortEntry) => {
  const portName = `${String(portEntry?.name || '')} ${String(
    portEntry?.path || '',
  )}`.toLowerCase();

  return /(usb|wch|ch340|ch341|usb-serial|usb serial|cp210)/i.test(portName);
};

const getMcuStatusSnapshot = () => ({
  connected: mcuConnectionState.connected,
  transport: mcuConnectionState.transport,
  portPath: mcuConnectionState.portPath,
  connectedPorts: mcuConnectionState.connectedPorts,
  connectedTargets: mcuConnectionState.connectedTargets,
  baudRate: mcuConnectionState.baudRate,
  usbDispatchMode: mcuConnectionState.usbDispatchMode,
  wifi: {
    ...mcuConnectionState.wifi,
    targets: mcuConnectionState.wifi.targets,
  },
  connectedAt: mcuConnectionState.connectedAt,
});

const buildDriverDiagnostics = (ports: SerialPortEntry[] = []) => {
  const detectedUsbPorts = ports.filter(isLikelyUsbSerialPort);
  const driverFileExists = fs.existsSync(CH340_DRIVER_EXECUTABLE_PATH);

  return {
    ch340DriverFilePath: CH340_DRIVER_EXECUTABLE_PATH,
    ch340DriverFileExists: driverFileExists,
    portsDetected: ports.length,
    usbSerialLikePorts: detectedUsbPorts.length,
    usbSerialPortPaths: detectedUsbPorts.map((portEntry) => portEntry.path),
    driverLikelyReady: driverFileExists || detectedUsbPorts.length > 0,
  };
};

const rotateMcuLogIfNeeded = () => {
  if (!fs.existsSync(MCU_LOG_FILE_PATH)) {
    return;
  }

  const logStat = fs.statSync(MCU_LOG_FILE_PATH);
  if (logStat.size < MCU_LOG_ROTATE_BYTES) {
    return;
  }

  const archivePath = pathlib.join(
    APP_DATA_DIRS.logs,
    `mcu_runtime_${Date.now()}.jsonl`,
  );
  fs.renameSync(MCU_LOG_FILE_PATH, archivePath);
};

const stringifyLogEntry = (entry: Record<string, unknown>) => {
  return JSON.stringify(entry, (key, value) => {
    if (Buffer.isBuffer(value)) {
      return `<Buffer bytes=${value.length}>`;
    }

    if (typeof value === 'string' && value.length > 1200) {
      return `${value.slice(0, 1200)}... [truncated ${value.length - 1200}]`;
    }

    return value;
  });
};

const persistMcuStateFile = (
  lastEvent: string,
  details: Record<string, unknown>,
) => {
  const protocol = getProtocolByTransport(mcuConnectionState.transport);
  const statePayload = {
    updatedAt: new Date().toISOString(),
    lastEvent,
    status: getMcuStatusSnapshot(),
    protocol: {
      name: protocol.name,
      encoding: MCU_PROTOCOL_ENCODING,
      framing: protocol.framing,
    },
    metrics: mcuRuntimeMetrics,
    details,
  };

  fs.writeFileSync(
    MCU_STATE_FILE_PATH,
    JSON.stringify(statePayload, null, 2),
    'utf8',
  );
};

const writeMcuLog = (
  event: string,
  details: Record<string, unknown> = {},
  level: 'info' | 'warn' | 'error' = 'info',
) => {
  try {
    ensureDirectory(APP_DATA_DIRS.logs);
    rotateMcuLogIfNeeded();
    const protocol = getProtocolByTransport(mcuConnectionState.transport);

    const entry = {
      timestamp: new Date().toISOString(),
      level,
      event,
      protocol: {
        name: protocol.name,
        encoding: MCU_PROTOCOL_ENCODING,
        framing: protocol.framing,
      },
      status: getMcuStatusSnapshot(),
      details,
    };

    fs.appendFileSync(
      MCU_LOG_FILE_PATH,
      `${stringifyLogEntry(entry)}\n`,
      'utf8',
    );
    persistMcuStateFile(event, details);
  } catch (error: any) {
    log.error('Ошибка записи MCU-лога', error);
  }
};

const writeMcuDriverLog = (
  event: string,
  details: Record<string, unknown> = {},
  level: 'info' | 'warn' | 'error' = 'info',
) => {
  try {
    ensureDirectory(APP_DATA_DIRS.logs);
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      event,
      details,
    };
    fs.appendFileSync(
      MCU_DRIVER_LOG_FILE_PATH,
      `${stringifyLogEntry(entry)}\n`,
      'utf8',
    );
  } catch (error: any) {
    log.error('Ошибка записи лога драйвера', error);
  }
};

const markMcuError = (errorMessage: string) => {
  mcuRuntimeMetrics.lastError = errorMessage;
  mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
};

const resolveInputPath = (inputPath: string) => {
  return pathlib.isAbsolute(inputPath) ? inputPath : pathlib.resolve(inputPath);
};

const escapePowerShellString = (value: string) => {
  return value.replace(/'/g, "''");
};

const resolveBaudRate = (rawBaudRate: unknown) => {
  const parsedBaudRate = Number(rawBaudRate);
  if (Number.isFinite(parsedBaudRate) && parsedBaudRate > 0) {
    return Math.floor(parsedBaudRate);
  }

  return DEFAULT_MCU_BAUD_RATE;
};

const sleepMs = (timeoutMs: number) => {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, Math.max(0, timeoutMs));
  });
};

const mapSequential = async <TInput, TResult>(
  items: TInput[],
  mapper: (item: TInput, index: number) => Promise<TResult>,
) => {
  return items.reduce<Promise<TResult[]>>(
    (chainPromise, item, index) => {
      return chainPromise.then(async (collectedResults) => {
        const nextResult = await mapper(item, index);
        return [...collectedResults, nextResult];
      });
    },
    Promise.resolve([] as TResult[]),
  );
};

const mapWithConcurrency = async <TInput, TResult>({
  items,
  concurrency,
  mapper,
}: {
  items: TInput[];
  concurrency: number;
  mapper: (item: TInput, index: number) => Promise<TResult>;
}) => {
  if (!items.length) {
    return [] as TResult[];
  }

  const results = new Array<TResult>(items.length);
  const workersCount = Math.max(1, Math.min(concurrency, items.length));
  let currentIndex = 0;

  const runWorker = async (): Promise<void> => {
    const index = currentIndex;
    currentIndex += 1;
    if (index >= items.length) {
      return;
    }

    results[index] = await mapper(items[index], index);
    await runWorker();
  };

  await Promise.all(
    Array.from({ length: workersCount }, async () => runWorker()),
  );

  return results;
};

const mapByUsbDispatchMode = async <TInput, TResult>({
  items,
  dispatchMode,
  mapper,
}: {
  items: TInput[];
  dispatchMode: McuUsbDispatchMode;
  mapper: (item: TInput, index: number) => Promise<TResult>;
}) => {
  if (dispatchMode === MCU_USB_DISPATCH_PARALLEL) {
    return Promise.all(items.map((item, index) => mapper(item, index)));
  }

  return mapSequential(items, mapper);
};

const launchCh340DriverFromApp = async () => {
  if (process.platform !== 'win32') {
    const errorMessage = 'Запуск CH340 поддерживается только на Windows';
    writeMcuDriverLog(
      'mcu.driver.launch.skipped',
      {
        reason: 'unsupported-platform',
        platform: process.platform,
      },
      'warn',
    );
    return {
      success: false,
      error: errorMessage,
    };
  }

  if (!fs.existsSync(CH340_DRIVER_EXECUTABLE_PATH)) {
    const errorMessage =
      'Файл драйвера CH340 не найден (tools/drivers/ch340/CH341SER.EXE)';
    writeMcuDriverLog(
      'mcu.driver.launch.failed',
      {
        reason: 'driver-file-not-found',
        driverPath: CH340_DRIVER_EXECUTABLE_PATH,
      },
      'error',
    );
    return {
      success: false,
      error: errorMessage,
      driverPath: CH340_DRIVER_EXECUTABLE_PATH,
    };
  }

  try {
    const childProcess = spawn(CH340_DRIVER_EXECUTABLE_PATH, [], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    childProcess.unref();
    const launchedAt = new Date().toISOString();
    writeMcuDriverLog('mcu.driver.launch.success', {
      driverPath: CH340_DRIVER_EXECUTABLE_PATH,
      pid: childProcess.pid || 0,
      launchedAt,
    });
    writeMcuLog('mcu.driver.launch.success', {
      driverPath: CH340_DRIVER_EXECUTABLE_PATH,
      pid: childProcess.pid || 0,
      launchedAt,
    });

    return {
      success: true,
      driverPath: CH340_DRIVER_EXECUTABLE_PATH,
      pid: childProcess.pid || 0,
      launchedAt,
    };
  } catch (error: any) {
    const errorMessage =
      error?.message || 'Не удалось запустить установщик CH340';
    writeMcuDriverLog(
      'mcu.driver.launch.error',
      {
        driverPath: CH340_DRIVER_EXECUTABLE_PATH,
        error: errorMessage,
      },
      'error',
    );
    return {
      success: false,
      error: errorMessage,
      driverPath: CH340_DRIVER_EXECUTABLE_PATH,
    };
  }
};

const normalizePowerShellOutputEncoding = (script: string) => {
  return [
    '$OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    script,
  ].join('; ');
};

const stringifyErrorLike = (rawError: unknown) => {
  return String(rawError || '').trim();
};

const humanizeSerialErrorMessage = (
  rawError: unknown,
  fallbackError: string,
) => {
  const normalizedError = stringifyErrorLike(rawError);
  if (!normalizedError) {
    return fallbackError;
  }

  const lowered = normalizedError.toLowerCase();
  if (
    /access is denied|access to the port|denied|отказано в доступе|занят другим процессом/i.test(
      lowered,
    )
  ) {
    return 'Нет доступа к COM-порту. Закройте Arduino Serial Monitor/Plotter и другие программы, которые могут держать порт.';
  }

  if (
    /cannot find|file specified|не удается найти|not found|port does not exist/i.test(
      lowered,
    )
  ) {
    return 'COM-порт не найден. Переподключите устройство и обновите список портов.';
  }

  if (
    /device is not functioning|device not functioning|i\/o|ошибка ввода\/вывода|не работает/i.test(
      lowered,
    ) ||
    (/open/i.test(lowered) && /0/.test(lowered))
  ) {
    return 'Не удалось открыть COM-порт: устройство не отвечает. Проверьте USB-кабель, питание, USB-хаб и попробуйте другой порт.';
  }

  if (/timeout|timed out|тайм-аут/i.test(lowered)) {
    return 'Тайм-аут при работе с COM-портом.';
  }

  if (/�/.test(normalizedError)) {
    return `${fallbackError}. Детали ошибки не удалось декодировать корректно.`;
  }

  return normalizedError;
};

const runPowerShellScript = async (script: string) => {
  if (process.platform !== 'win32') {
    return '';
  }

  const wrappedScript = normalizePowerShellOutputEncoding(script);

  const stdout = await new Promise<string>((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', wrappedScript],
      {
        maxBuffer: 10 * 1024 * 1024,
        encoding: 'utf8',
        windowsHide: true,
      },
      (error, stdoutData, stderrData) => {
        const stdoutText = stringifyErrorLike(stdoutData);
        if (error && !stdoutText) {
          const stderrText = stringifyErrorLike(stderrData);
          reject(new Error(stderrText || error.message || String(error)));
          return;
        }

        resolve(stdoutText);
      },
    );
  });

  return stdout;
};

const parsePowerShellResult = (
  rawOutput: string,
  fallbackError: string,
): McuTransferResult => {
  if (!isValidPath(rawOutput)) {
    return {
      success: false,
      error: fallbackError,
    };
  }

  try {
    const parsed = JSON.parse(rawOutput);
    const rawError = isValidPath(parsed?.error) ? String(parsed.error) : '';
    const normalizedError = rawError
      ? humanizeSerialErrorMessage(rawError, fallbackError)
      : undefined;
    return {
      success: Boolean(parsed?.success),
      error: normalizedError,
      rawError: rawError || undefined,
      bytesWritten: Number.isFinite(Number(parsed?.bytesWritten))
        ? Number(parsed.bytesWritten)
        : undefined,
      response: isValidPath(parsed?.response)
        ? String(parsed.response)
        : undefined,
    };
  } catch (error) {
    const parseError = stringifyErrorLike(error);
    return {
      success: false,
      error: humanizeSerialErrorMessage(
        `${fallbackError}: ${parseError}`,
        fallbackError,
      ),
      rawError: parseError || undefined,
    };
  }
};

const normalizeMcuResponseText = (rawResponse: unknown) => {
  return String(rawResponse || '').trim();
};

const hasNegativeProtocolResponse = (rawResponse: unknown) => {
  const responseText = normalizeMcuResponseText(rawResponse);
  if (!responseText) {
    return false;
  }

  return /(error|fail|invalid|exception|panic|stack|trace|unsupported|unknown)/i.test(
    responseText.toLowerCase(),
  );
};

const hasProtocolAck = (rawResponse: unknown) => {
  const responseText = normalizeMcuResponseText(rawResponse);
  if (!responseText) {
    return false;
  }

  const lowered = responseText.toLowerCase();
  if (
    /(ack|ok|pong|ready|accepted|received|applied|done|started|playing|run|running|queued|saved|stored|written)/i.test(
      lowered,
    ) &&
    !hasNegativeProtocolResponse(lowered)
  ) {
    return true;
  }

  try {
    const parsed = JSON.parse(responseText);
    if (parsed?.ack === true) {
      return true;
    }
    if (parsed?.success === true) {
      return true;
    }
    if (
      String(parsed?.status || '')
        .trim()
        .toLowerCase() === 'ok'
    ) {
      return true;
    }
    if (
      String(parsed?.type || '')
        .trim()
        .toLowerCase() === 'pong'
    ) {
      return true;
    }
  } catch (_error) {
    // Неструктурированный текст тоже допустим, если содержит ACK-маркер
  }

  return false;
};

const hasPositiveMcuResponse = (
  rawResponse: unknown,
  mode: string,
): boolean => {
  if (hasProtocolAck(rawResponse)) {
    return true;
  }

  const responseText = normalizeMcuResponseText(rawResponse);
  if (!responseText) {
    return false;
  }

  if (hasNegativeProtocolResponse(responseText)) {
    return false;
  }

  const lowered = responseText.toLowerCase();
  if (
    String(mode || '').toLowerCase() === 'play' &&
    /(play|start|run|running|started|queue|queued|stream)/i.test(lowered)
  ) {
    return true;
  }

  if (
    String(mode || '').toLowerCase() !== 'play' &&
    /(upload|stored|saved|written|received|applied)/i.test(lowered)
  ) {
    return true;
  }

  return false;
};

const probeSerialPortWindows = async (
  portPath: string,
  baudRate: number,
): Promise<McuTransferResult> => {
  writeMcuLog('mcu.port.probe.request', {
    portPath,
    baudRate,
    transport: MCU_TRANSPORT_SERIAL,
  });

  if (process.platform !== 'win32') {
    writeMcuLog(
      'mcu.port.probe.skipped',
      {
        portPath,
        reason: 'unsupported-platform',
        platform: process.platform,
      },
      'warn',
    );
    return {
      success: false,
      error: 'Подключение к МК поддерживается только на Windows',
    };
  }

  const escapedPortPath = escapePowerShellString(portPath);
  const safeBaudRate = resolveBaudRate(baudRate);
  const script = `
$ErrorActionPreference = 'Stop'
$serial = $null
$result = @{ success = $false; error = '' }
try {
  $serial = New-Object System.IO.Ports.SerialPort '${escapedPortPath}', ${safeBaudRate}, ([System.IO.Ports.Parity]::None), 8, ([System.IO.Ports.StopBits]::One)
  $serial.Handshake = [System.IO.Ports.Handshake]::None
  $serial.ReadTimeout = 250
  $serial.WriteTimeout = 1000
  $serial.DtrEnable = $false
  $serial.RtsEnable = $false
  $serial.Open()
  Start-Sleep -Milliseconds 140
  $result = @{ success = $true }
} catch {
  $result = @{ success = $false; error = $_.Exception.Message }
} finally {
  if ($serial -and $serial.IsOpen) {
    $serial.Close()
  }
}
$result | ConvertTo-Json -Compress
`;

  try {
    const output = await runPowerShellScript(script);
    const probeResult = parsePowerShellResult(
      output,
      'Не удалось открыть COM-порт',
    );
    writeMcuLog(
      'mcu.port.probe.result',
      {
        portPath,
        baudRate: safeBaudRate,
        success: probeResult.success,
        error: probeResult.error || '',
        rawError: probeResult.rawError || '',
        usbPowerState: probeResult.success
          ? 'likely-powered-via-usb'
          : 'unknown-or-no-serial-link',
      },
      probeResult.success ? 'info' : 'warn',
    );
    return probeResult;
  } catch (error: any) {
    const fallbackError = 'Не удалось открыть COM-порт';
    const rawErrorMessage = String(error?.message || error || fallbackError);
    const errorMessage = humanizeSerialErrorMessage(
      rawErrorMessage,
      fallbackError,
    );
    markMcuError(errorMessage);
    writeMcuLog(
      'mcu.port.probe.error',
      {
        portPath,
        baudRate: safeBaudRate,
        error: errorMessage,
        rawError: rawErrorMessage,
      },
      'error',
    );
    return {
      success: false,
      error: errorMessage,
      rawError: rawErrorMessage,
    };
  }
};

const transmitPayloadToSerialWindows = async ({
  portPath,
  baudRate,
  payloadText,
}: {
  portPath: string;
  baudRate: number;
  payloadText: string;
}): Promise<McuTransferResult> => {
  writeMcuLog('mcu.tx.request', {
    portPath,
    baudRate,
    payloadBytes: Buffer.byteLength(payloadText, 'utf8'),
  });

  if (process.platform !== 'win32') {
    writeMcuLog(
      'mcu.tx.skipped',
      {
        portPath,
        reason: 'unsupported-platform',
        platform: process.platform,
      },
      'warn',
    );
    return {
      success: false,
      error: 'Передача на МК поддерживается только на Windows',
    };
  }

  const tempPayloadPath = pathlib.join(
    os.tmpdir(),
    `led_mcu_payload_${Date.now()}_${Math.random().toString(16).slice(2)}.json`,
  );
  fs.writeFileSync(tempPayloadPath, payloadText, 'utf8');

  const escapedPayloadPath = escapePowerShellString(tempPayloadPath);
  const escapedPortPath = escapePowerShellString(portPath);
  const safeBaudRate = resolveBaudRate(baudRate);
  const script = `
$ErrorActionPreference = 'Stop'
$serial = $null
$result = @{ success = $false; error = '' }
try {
  $serial = New-Object System.IO.Ports.SerialPort '${escapedPortPath}', ${safeBaudRate}, ([System.IO.Ports.Parity]::None), 8, ([System.IO.Ports.StopBits]::One)
  $serial.Handshake = [System.IO.Ports.Handshake]::None
  $serial.ReadTimeout = 1000
  $serial.WriteTimeout = 5000
  $serial.DtrEnable = $false
  $serial.RtsEnable = $false
  $serial.NewLine = "\`n"
  $serial.Open()
  Start-Sleep -Milliseconds 900

  $payload = [System.IO.File]::ReadAllText('${escapedPayloadPath}', [System.Text.Encoding]::UTF8)
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload + "\`n")
  $serial.BaseStream.Write($bytes, 0, $bytes.Length)
  $serial.BaseStream.Flush()
  Start-Sleep -Milliseconds 80

  $response = ''
  $deadline = [DateTime]::UtcNow.AddMilliseconds(1400)
  while ([DateTime]::UtcNow -lt $deadline) {
    if ($serial.BytesToRead -gt 0) {
      $response += $serial.ReadExisting()
      Start-Sleep -Milliseconds 70
      if ($serial.BytesToRead -le 0) {
        break
      }
    } else {
      Start-Sleep -Milliseconds 70
    }
  }

  $result = @{
    success = $true
    bytesWritten = $bytes.Length
    response = $response
  }
} catch {
  $result = @{ success = $false; error = $_.Exception.Message }
} finally {
  if ($serial -and $serial.IsOpen) {
    $serial.Close()
  }
  if (Test-Path '${escapedPayloadPath}') {
    Remove-Item -LiteralPath '${escapedPayloadPath}' -Force -ErrorAction SilentlyContinue
  }
}
$result | ConvertTo-Json -Compress
`;

  try {
    const output = await runPowerShellScript(script);
    const transmitResult = parsePowerShellResult(
      output,
      'Не удалось отправить данные в COM-порт',
    );
    const responseText = transmitResult.response || '';
    const ackDetected = hasProtocolAck(responseText);
    const responseBytes = Buffer.byteLength(responseText, 'utf8');
    if (transmitResult.success) {
      mcuRuntimeMetrics.txMessages += 1;
      mcuRuntimeMetrics.txBytes += Number(
        transmitResult.bytesWritten || Buffer.byteLength(payloadText, 'utf8'),
      );
      if (responseBytes > 0) {
        mcuRuntimeMetrics.rxMessages += 1;
        mcuRuntimeMetrics.rxBytes += responseBytes;
      }
      mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
    } else if (isValidPath(transmitResult.error)) {
      markMcuError(String(transmitResult.error));
    }
    writeMcuLog(
      'mcu.tx.result',
      {
        portPath,
        baudRate: safeBaudRate,
        success: transmitResult.success,
        sentBytes: transmitResult.bytesWritten || 0,
        rxBytes: responseBytes,
        rxDetected: responseBytes > 0,
        ackDetected,
        responsePreview: responseText.slice(0, 400),
        error: transmitResult.error || '',
        rawError: transmitResult.rawError || '',
      },
      transmitResult.success ? 'info' : 'warn',
    );
    return transmitResult;
  } catch (error: any) {
    try {
      fs.rmSync(tempPayloadPath, { force: true });
    } catch (_cleanupError) {
      // Игнорируем ошибку очистки временного файла
    }

    const rawErrorMessage = String(
      error?.message || error || 'Не удалось отправить данные в COM-порт',
    );
    const errorMessage = humanizeSerialErrorMessage(
      rawErrorMessage,
      'Не удалось отправить данные в COM-порт',
    );
    markMcuError(errorMessage);
    writeMcuLog(
      'mcu.tx.error',
      {
        portPath,
        baudRate: safeBaudRate,
        payloadBytes: Buffer.byteLength(payloadText, 'utf8'),
        error: errorMessage,
        rawError: rawErrorMessage,
      },
      'error',
    );

    return {
      success: false,
      error: errorMessage,
      rawError: rawErrorMessage,
    };
  }
};

const transmitLineStreamToSerialWindows = async ({
  portPath,
  baudRate,
  lines,
  interLineDelayMs = 0,
}: {
  portPath: string;
  baudRate: number;
  lines: string[];
  interLineDelayMs?: number;
}): Promise<McuTransferResult> => {
  if (!Array.isArray(lines) || lines.length === 0) {
    return {
      success: false,
      error: 'Нет данных для потоковой передачи в COM-порт',
    };
  }

  writeMcuLog('mcu.tx.stream.request', {
    portPath,
    baudRate,
    linesCount: lines.length,
    interLineDelayMs,
  });

  if (process.platform !== 'win32') {
    writeMcuLog(
      'mcu.tx.stream.skipped',
      {
        portPath,
        reason: 'unsupported-platform',
        platform: process.platform,
      },
      'warn',
    );
    return {
      success: false,
      error: 'Передача на МК поддерживается только на Windows',
    };
  }

  const tempPayloadPath = pathlib.join(
    os.tmpdir(),
    `led_mcu_lines_${Date.now()}_${Math.random().toString(16).slice(2)}.txt`,
  );
  fs.writeFileSync(tempPayloadPath, lines.join('\n'), 'utf8');

  const escapedPayloadPath = escapePowerShellString(tempPayloadPath);
  const escapedPortPath = escapePowerShellString(portPath);
  const safeBaudRate = resolveBaudRate(baudRate);
  const safeInterLineDelayMs = resolvePositiveInteger(interLineDelayMs, 0, 0);

  const script = `
$ErrorActionPreference = 'Stop'
$serial = $null
$result = @{ success = $false; error = '' }
try {
  $serial = New-Object System.IO.Ports.SerialPort '${escapedPortPath}', ${safeBaudRate}, ([System.IO.Ports.Parity]::None), 8, ([System.IO.Ports.StopBits]::One)
  $serial.Handshake = [System.IO.Ports.Handshake]::None
  $serial.ReadTimeout = 1000
  $serial.WriteTimeout = 5000
  $serial.DtrEnable = $false
  $serial.RtsEnable = $false
  $serial.NewLine = "\`n"
  $serial.Open()
  Start-Sleep -Milliseconds 900

  $lines = [System.IO.File]::ReadAllLines('${escapedPayloadPath}', [System.Text.Encoding]::UTF8)
  $response = ''
  $bytesWritten = 0
  foreach ($line in $lines) {
    if ([string]::IsNullOrWhiteSpace($line)) {
      continue
    }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($line + "\`n")
    $serial.BaseStream.Write($bytes, 0, $bytes.Length)
    $serial.BaseStream.Flush()
    $bytesWritten += $bytes.Length
    if (${safeInterLineDelayMs} -gt 0) {
      Start-Sleep -Milliseconds ${safeInterLineDelayMs}
    } else {
      Start-Sleep -Milliseconds 8
    }
    if ($serial.BytesToRead -gt 0) {
      $response += $serial.ReadExisting()
    }
  }

  $deadline = [DateTime]::UtcNow.AddMilliseconds(2200)
  while ([DateTime]::UtcNow -lt $deadline) {
    if ($serial.BytesToRead -gt 0) {
      $response += $serial.ReadExisting()
      Start-Sleep -Milliseconds 60
      if ($serial.BytesToRead -le 0) {
        break
      }
    } else {
      Start-Sleep -Milliseconds 60
    }
  }

  $result = @{
    success = $true
    bytesWritten = $bytesWritten
    response = $response
  }
} catch {
  $result = @{ success = $false; error = $_.Exception.Message }
} finally {
  if ($serial -and $serial.IsOpen) {
    $serial.Close()
  }
  if (Test-Path '${escapedPayloadPath}') {
    Remove-Item -LiteralPath '${escapedPayloadPath}' -Force -ErrorAction SilentlyContinue
  }
}
$result | ConvertTo-Json -Compress
`;

  try {
    const output = await runPowerShellScript(script);
    const transmitResult = parsePowerShellResult(
      output,
      'Не удалось передать поток кадров в COM-порт',
    );
    const responseText = transmitResult.response || '';
    const responseBytes = Buffer.byteLength(responseText, 'utf8');
    if (transmitResult.success) {
      mcuRuntimeMetrics.txMessages += 1;
      mcuRuntimeMetrics.txBytes += Number(transmitResult.bytesWritten || 0);
      if (responseBytes > 0) {
        mcuRuntimeMetrics.rxMessages += 1;
        mcuRuntimeMetrics.rxBytes += responseBytes;
      }
      mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
    } else if (isValidPath(transmitResult.error)) {
      markMcuError(String(transmitResult.error));
    }
    writeMcuLog(
      'mcu.tx.stream.result',
      {
        portPath,
        baudRate: safeBaudRate,
        linesCount: lines.length,
        interLineDelayMs: safeInterLineDelayMs,
        success: transmitResult.success,
        sentBytes: transmitResult.bytesWritten || 0,
        rxBytes: responseBytes,
        ackDetected: hasProtocolAck(responseText),
        responsePreview: responseText.slice(0, 400),
        error: transmitResult.error || '',
        rawError: transmitResult.rawError || '',
      },
      transmitResult.success ? 'info' : 'warn',
    );
    return transmitResult;
  } catch (error: any) {
    try {
      fs.rmSync(tempPayloadPath, { force: true });
    } catch (_cleanupError) {
      // Ошибка очистки временного файла не влияет на передачу
    }

    const rawErrorMessage = String(
      error?.message || error || 'Не удалось передать поток кадров в COM-порт',
    );
    const errorMessage = humanizeSerialErrorMessage(
      rawErrorMessage,
      'Не удалось передать поток кадров в COM-порт',
    );
    markMcuError(errorMessage);
    writeMcuLog(
      'mcu.tx.stream.error',
      {
        portPath,
        baudRate: safeBaudRate,
        linesCount: lines.length,
        interLineDelayMs: safeInterLineDelayMs,
        error: errorMessage,
        rawError: rawErrorMessage,
      },
      'error',
    );
    return {
      success: false,
      error: errorMessage,
      rawError: rawErrorMessage,
    };
  }
};

const runHttpRequest = async ({
  url,
  method,
  bodyText,
  timeoutMs,
  headers = {},
}: {
  url: string;
  method: 'GET' | 'POST';
  bodyText?: string;
  timeoutMs: number;
  headers?: Record<string, string>;
}): Promise<McuTransferResult> => {
  try {
    const targetUrl = new URL(url);
    const transportModule = targetUrl.protocol === 'https:' ? https : http;
    const requestBody = isValidPath(bodyText) ? bodyText : '';

    const responsePayload = await new Promise<{
      statusCode: number;
      responseText: string;
    }>((resolve, reject) => {
      let settled = false;
      let hardTimeoutId: ReturnType<typeof setTimeout> | null = null;
      const finishReject = (error: unknown) => {
        if (settled) {
          return;
        }
        settled = true;
        if (hardTimeoutId) {
          clearTimeout(hardTimeoutId);
          hardTimeoutId = null;
        }
        reject(error);
      };
      const finishResolve = (payload: {
        statusCode: number;
        responseText: string;
      }) => {
        if (settled) {
          return;
        }
        settled = true;
        if (hardTimeoutId) {
          clearTimeout(hardTimeoutId);
          hardTimeoutId = null;
        }
        resolve(payload);
      };

      const req = transportModule.request(
        targetUrl,
        {
          method,
          headers: {
            Accept: 'application/json, text/plain, */*',
            ...(requestBody
              ? {
                  'Content-Type': 'application/json; charset=utf-8',
                  'Content-Length': String(
                    Buffer.byteLength(requestBody, 'utf8'),
                  ),
                }
              : {}),
            ...headers,
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk) => {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          });
          res.on('end', () => {
            finishResolve({
              statusCode: Number(res.statusCode || 0),
              responseText: Buffer.concat(chunks).toString('utf8'),
            });
          });
        },
      );

      hardTimeoutId = setTimeout(() => {
        req.destroy(new Error(`Таймаут HTTP-запроса (${timeoutMs} мс)`));
      }, timeoutMs);

      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`Таймаут HTTP-запроса (${timeoutMs} мс)`));
      });

      req.on('error', (error) => {
        finishReject(error);
      });

      if (requestBody) {
        req.write(requestBody);
      }

      req.end();
    });

    return {
      success: responsePayload.statusCode > 0,
      statusCode: responsePayload.statusCode,
      response: responsePayload.responseText,
      bytesWritten: requestBody ? Buffer.byteLength(requestBody, 'utf8') : 0,
      bytesRead: Buffer.byteLength(responsePayload.responseText || '', 'utf8'),
    };
  } catch (error: any) {
    return {
      success: false,
      error: String(
        error?.message || error || 'HTTP-запрос завершился ошибкой',
      ),
      statusCode: 0,
      bytesWritten: isValidPath(bodyText)
        ? Buffer.byteLength(bodyText, 'utf8')
        : 0,
      bytesRead: 0,
    };
  }
};

const probeWifiTarget = async (
  target: McuWifiTarget,
): Promise<McuTransferResult> => {
  writeMcuLog('mcu.wifi.probe.request', {
    targetId: target.id,
    connectUrl: target.connectUrl,
    timeoutMs: target.timeoutMs,
  });

  const probeResult = await runHttpRequest({
    url: target.connectUrl,
    method: 'GET',
    timeoutMs: target.timeoutMs,
  });
  const responsePreview = String(probeResult.response || '').slice(0, 300);
  const probeSuccess =
    Boolean(probeResult.success) &&
    Number(probeResult.statusCode || 0) > 0 &&
    Number(probeResult.statusCode || 0) < 500;

  if (!probeSuccess && isValidPath(probeResult.error)) {
    markMcuError(String(probeResult.error));
  }

  writeMcuLog(
    'mcu.wifi.probe.result',
    {
      targetId: target.id,
      connectUrl: target.connectUrl,
      success: probeSuccess,
      statusCode: probeResult.statusCode || 0,
      responsePreview,
      rxBytes: probeResult.bytesRead || 0,
      powerState: probeSuccess
        ? 'network-link-active'
        : 'unknown-or-no-network-link',
      error: probeResult.error || '',
    },
    probeSuccess ? 'info' : 'warn',
  );

  return {
    ...probeResult,
    success: probeSuccess,
  };
};

const probeWifiHostForDiscovery = async ({
  protocol,
  host,
  port,
  connectPath,
  timeoutMs,
}: {
  protocol: McuWifiProtocol;
  host: string;
  port: number;
  connectPath: string;
  timeoutMs: number;
}) => {
  const connectUrl = `${protocol}://${host}:${port}${connectPath}`;
  const startedAt = Date.now();
  const response = await runHttpRequest({
    url: connectUrl,
    method: 'GET',
    timeoutMs,
  });
  const elapsedMs = Date.now() - startedAt;
  const responseText = String(response.response || '');
  const responseJson = tryParseJsonText(responseText);
  const statusCode = Number(response.statusCode || 0);
  const isHttpOk = statusCode >= 200 && statusCode < 300;
  const hasExpectedShape =
    Boolean(responseJson) &&
    typeof responseJson === 'object' &&
    ((responseJson as any).ok === true ||
      isValidPath((responseJson as any).deviceId) ||
      isValidPath((responseJson as any).type) ||
      typeof (responseJson as any).brightnessPercent !== 'undefined');
  const runtimeIp = parseProvisionRuntimeIp(responseText);
  const discoveredHost = runtimeIp || host;
  const success = isHttpOk && hasExpectedShape && isIpv4Host(discoveredHost);

  return {
    success,
    host: discoveredHost,
    ip: discoveredHost,
    runtimeIp,
    statusCode,
    elapsedMs,
    deviceId: isValidPath((responseJson as any)?.deviceId)
      ? String((responseJson as any).deviceId)
      : '',
    mode: isValidPath((responseJson as any)?.mode)
      ? String((responseJson as any).mode)
      : '',
    responsePreview: responseText.slice(0, 180),
    error: String(response.error || ''),
    connectUrl,
  };
};

const transmitPayloadToWifiTarget = async ({
  target,
  payloadText,
}: {
  target: McuWifiTarget;
  payloadText: string;
}): Promise<McuTransferResult> => {
  writeMcuLog('mcu.wifi.tx.request', {
    targetId: target.id,
    sendUrl: target.sendUrl,
    payloadBytes: Buffer.byteLength(payloadText, 'utf8'),
    timeoutMs: target.timeoutMs,
  });

  const response = await runHttpRequest({
    url: target.sendUrl,
    method: 'POST',
    bodyText: payloadText,
    timeoutMs: target.timeoutMs,
  });

  const responseText = String(response.response || '');
  const responseBytes = Buffer.byteLength(responseText, 'utf8');
  const success =
    Boolean(response.success) &&
    Number(response.statusCode || 0) >= 200 &&
    Number(response.statusCode || 0) < 300;
  if (success) {
    mcuRuntimeMetrics.txMessages += 1;
    mcuRuntimeMetrics.txBytes += Number(
      response.bytesWritten || Buffer.byteLength(payloadText, 'utf8'),
    );
    if (responseBytes > 0) {
      mcuRuntimeMetrics.rxMessages += 1;
      mcuRuntimeMetrics.rxBytes += responseBytes;
    }
    mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
  } else if (isValidPath(response.error)) {
    markMcuError(String(response.error));
  }

  writeMcuLog(
    'mcu.wifi.tx.result',
    {
      targetId: target.id,
      sendUrl: target.sendUrl,
      success,
      statusCode: response.statusCode || 0,
      sentBytes:
        response.bytesWritten || Buffer.byteLength(payloadText, 'utf8'),
      rxBytes: responseBytes,
      responsePreview: responseText.slice(0, 400),
      dataTransmitted: success,
      dataReceivedFromMcu: responseBytes > 0,
      error: response.error || '',
    },
    success ? 'info' : 'warn',
  );

  return {
    ...response,
    success,
    response: responseText,
  };
};

const transmitJsonStreamToWifiTarget = async ({
  target,
  payloads,
  interPayloadDelayMs = 0,
  sendJobId,
}: {
  target: McuWifiTarget;
  payloads: string[];
  interPayloadDelayMs?: number;
  sendJobId?: number;
}): Promise<McuTransferResult> => {
  if (Number.isFinite(sendJobId)) {
    throwIfMcuSendJobAborted(Number(sendJobId));
  }

  writeMcuLog('mcu.wifi.tx.stream.request', {
    targetId: target.id,
    sendUrl: target.sendUrl,
    payloadCount: Array.isArray(payloads) ? payloads.length : 0,
    payloadBytes: (Array.isArray(payloads) ? payloads : []).reduce(
      (sumBytes, payloadText) =>
        sumBytes + Buffer.byteLength(payloadText || '', 'utf8'),
      0,
    ),
    timeoutMs: target.timeoutMs,
    interPayloadDelayMs,
  });

  if (!Array.isArray(payloads) || payloads.length === 0) {
    return {
      success: false,
      error: 'Пустой поток данных для отправки по Wi-Fi',
      statusCode: 0,
      bytesWritten: 0,
      bytesRead: 0,
    };
  }

  const payloadResults = await mapSequential(
    payloads,
    async (payloadText, i) => {
      if (Number.isFinite(sendJobId)) {
        throwIfMcuSendJobAborted(Number(sendJobId));
      }
      const response = await runHttpRequest({
        url: target.sendUrl,
        method: 'POST',
        bodyText: payloadText,
        timeoutMs: target.timeoutMs,
      });
      const responseText = String(response.response || '');
      const isSuccess =
        Boolean(response.success) &&
        Number(response.statusCode || 0) >= 200 &&
        Number(response.statusCode || 0) < 300;

      if (interPayloadDelayMs > 0 && i < payloads.length - 1 && isSuccess) {
        if (Number.isFinite(sendJobId)) {
          throwIfMcuSendJobAborted(Number(sendJobId));
        }
        await sleepMs(interPayloadDelayMs);
      }

      return {
        index: i,
        payloadText,
        response,
        responseText,
        success: isSuccess,
      };
    },
  );

  let totalSentBytes = 0;
  let totalRxBytes = 0;
  let successfulMessages = 0;
  let lastResponseText = '';
  let failedEntry: {
    index: number;
    response: McuTransferResult;
    responseText: string;
  } | null = null;

  payloadResults.forEach((entry) => {
    const sentBytes = Buffer.byteLength(entry.payloadText || '', 'utf8');
    totalSentBytes += sentBytes;
    const rxBytes = Buffer.byteLength(entry.responseText || '', 'utf8');
    totalRxBytes += rxBytes;

    if (entry.success) {
      successfulMessages += 1;
      if (isValidPath(entry.responseText)) {
        lastResponseText = entry.responseText;
      }
      return;
    }

    if (!failedEntry) {
      failedEntry = {
        index: entry.index,
        response: entry.response,
        responseText: entry.responseText,
      };
    }
  });

  const success = !failedEntry;
  if (success) {
    mcuRuntimeMetrics.txMessages += successfulMessages;
    mcuRuntimeMetrics.txBytes += totalSentBytes;
    if (totalRxBytes > 0) {
      mcuRuntimeMetrics.rxMessages += successfulMessages;
      mcuRuntimeMetrics.rxBytes += totalRxBytes;
    }
    mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
  } else if (isValidPath(failedEntry?.response?.error)) {
    markMcuError(String(failedEntry?.response?.error));
  }

  writeMcuLog(
    'mcu.wifi.tx.stream.result',
    {
      targetId: target.id,
      sendUrl: target.sendUrl,
      success,
      payloadCount: payloads.length,
      successfulMessages,
      failedIndex: failedEntry?.index ?? -1,
      statusCode: failedEntry?.response?.statusCode || 200,
      sentBytes: totalSentBytes,
      rxBytes: totalRxBytes,
      responsePreview: String(
        failedEntry?.responseText || lastResponseText || '',
      ).slice(0, 400),
      dataTransmitted: success,
      dataReceivedFromMcu: totalRxBytes > 0,
      error:
        failedEntry?.response?.error ||
        (success ? '' : 'Не удалось отправить поток кадров по Wi-Fi'),
    },
    success ? 'info' : 'warn',
  );

  if (!success) {
    return {
      success: false,
      error:
        failedEntry?.response?.error ||
        'Не удалось отправить поток кадров по Wi-Fi',
      statusCode: Number(failedEntry?.response?.statusCode || 0),
      response: failedEntry?.responseText || '',
      bytesWritten: totalSentBytes,
      bytesRead: totalRxBytes,
    };
  }

  return {
    success: true,
    statusCode: 200,
    response: lastResponseText,
    bytesWritten: totalSentBytes,
    bytesRead: totalRxBytes,
  };
};

const extractWifiPayloadType = (payloadText: string) => {
  if (!isValidPath(payloadText)) {
    return '';
  }

  try {
    const parsedPayload = JSON.parse(payloadText);
    return String(parsedPayload?.type || '')
      .trim()
      .toLowerCase();
  } catch (_parseError) {
    return '';
  }
};

const transmitSynchronizedPlayStreamToWifiTargets = async ({
  plans,
  frameMs,
  sendJobId,
}: {
  plans: Array<{
    target: McuWifiTarget;
    payloads: string[];
  }>;
  frameMs: number;
  sendJobId: number;
}): Promise<Map<string, McuTransferResult>> => {
  throwIfMcuSendJobAborted(sendJobId);

  const targetStates = new Map<
    string,
    {
      success: boolean;
      totalSentBytes: number;
      totalRxBytes: number;
      successfulMessages: number;
      failedIndex: number;
      statusCode: number;
      error: string;
      lastResponse: string;
    }
  >();

  plans.forEach((plan) => {
    targetStates.set(plan.target.id, {
      success: true,
      totalSentBytes: 0,
      totalRxBytes: 0,
      successfulMessages: 0,
      failedIndex: -1,
      statusCode: 200,
      error: '',
      lastResponse: '',
    });
  });

  const maxPayloadCount = plans.reduce(
    (maxCount, plan) => Math.max(maxCount, plan.payloads.length),
    0,
  );
  const safeFrameMs = resolvePositiveInteger(frameMs, LED_FRAME_MS, 1);

  writeMcuLog('mcu.wifi.tx.sync.request', {
    frameMs: safeFrameMs,
    targets: plans.map((plan) => ({
      targetId: plan.target.id,
      payloadCount: Array.isArray(plan.payloads) ? plan.payloads.length : 0,
      payloadBytes: (Array.isArray(plan.payloads) ? plan.payloads : []).reduce(
        (sumBytes, payloadText) =>
          sumBytes + Buffer.byteLength(payloadText || '', 'utf8'),
        0,
      ),
      timeoutMs: plan.target.timeoutMs,
    })),
  });

  let frameTick = 0;
  const streamStartedAt = Date.now();
  const payloadIndexes = Array.from(
    { length: maxPayloadCount },
    (_unused, payloadIndex) => payloadIndex,
  );
  await mapSequential(payloadIndexes, async (payloadIndex) => {
    throwIfMcuSendJobAborted(sendJobId);

    const activeBatchPlans = plans.filter((plan) => {
      const targetState = targetStates.get(plan.target.id);
      return (
        Boolean(targetState?.success) &&
        Array.isArray(plan.payloads) &&
        payloadIndex < plan.payloads.length
      );
    });
    if (!activeBatchPlans.length) {
      return;
    }

    const batchResults = await Promise.all(
      activeBatchPlans.map(async (plan) => {
        throwIfMcuSendJobAborted(sendJobId);
        const payloadText = String(plan.payloads[payloadIndex] || '');
        const transferResult = await transmitPayloadToWifiTarget({
          target: plan.target,
          payloadText,
        });
        return {
          targetId: plan.target.id,
          payloadText,
          transferResult,
        };
      }),
    );

    batchResults.forEach((batchEntry) => {
      const targetState = targetStates.get(batchEntry.targetId);
      if (!targetState) {
        return;
      }

      const responseText = String(batchEntry.transferResult.response || '');
      const sentBytes = Number(
        batchEntry.transferResult.bytesWritten ||
          Buffer.byteLength(batchEntry.payloadText, 'utf8'),
      );
      const rxBytes = Number(
        batchEntry.transferResult.bytesRead ||
          Buffer.byteLength(responseText, 'utf8'),
      );

      targetState.totalSentBytes += sentBytes;
      targetState.totalRxBytes += rxBytes;

      if (batchEntry.transferResult.success) {
        targetState.successfulMessages += 1;
        if (isValidPath(responseText)) {
          targetState.lastResponse = responseText;
        }
        return;
      }

      if (targetState.success) {
        targetState.success = false;
        targetState.failedIndex = payloadIndex;
        targetState.statusCode = Number(
          batchEntry.transferResult.statusCode || 0,
        );
        targetState.error =
          batchEntry.transferResult.error ||
          'Не удалось синхронно отправить поток кадров по Wi-Fi';
        if (isValidPath(responseText)) {
          targetState.lastResponse = responseText;
        }
      }
    });

    const samplePayloadType = extractWifiPayloadType(
      activeBatchPlans[0].payloads[payloadIndex] || '',
    );
    if (samplePayloadType === 'frame') {
      frameTick += 1;
      const nextFrameAt = streamStartedAt + frameTick * safeFrameMs;
      const waitMs = nextFrameAt - Date.now();
      if (waitMs > 0) {
        throwIfMcuSendJobAborted(sendJobId);
        await sleepMs(waitMs);
      }
    }
  });

  const resultByTarget = new Map<string, McuTransferResult>();
  plans.forEach((plan) => {
    const targetState = targetStates.get(plan.target.id);
    if (!targetState) {
      resultByTarget.set(plan.target.id, {
        success: false,
        error: 'Не удалось получить состояние передачи для Wi-Fi узла',
      });
      return;
    }

    if (targetState.success) {
      resultByTarget.set(plan.target.id, {
        success: true,
        statusCode: 200,
        response: targetState.lastResponse,
        bytesWritten: targetState.totalSentBytes,
        bytesRead: targetState.totalRxBytes,
      });
      return;
    }

    resultByTarget.set(plan.target.id, {
      success: false,
      error: targetState.error,
      statusCode: targetState.statusCode,
      response: targetState.lastResponse,
      bytesWritten: targetState.totalSentBytes,
      bytesRead: targetState.totalRxBytes,
    });
  });

  const failedTargets = plans
    .map((plan) => ({
      targetId: plan.target.id,
      state: targetStates.get(plan.target.id),
    }))
    .filter((entry) => !entry.state?.success)
    .map((entry) => ({
      targetId: entry.targetId,
      failedIndex: entry.state?.failedIndex ?? -1,
      statusCode: entry.state?.statusCode ?? 0,
      error: entry.state?.error || '',
    }));

  writeMcuLog(
    'mcu.wifi.tx.sync.result',
    {
      frameMs: safeFrameMs,
      payloadCount: maxPayloadCount,
      targets: plans.map((plan) => {
        const targetState = targetStates.get(plan.target.id);
        return {
          targetId: plan.target.id,
          success: Boolean(targetState?.success),
          successfulMessages: targetState?.successfulMessages || 0,
          sentBytes: targetState?.totalSentBytes || 0,
          rxBytes: targetState?.totalRxBytes || 0,
          failedIndex: targetState?.failedIndex ?? -1,
          error: targetState?.error || '',
        };
      }),
      failedTargets,
    },
    failedTargets.length > 0 ? 'warn' : 'info',
  );

  return resultByTarget;
};

const normalizeFirmwareCStrValue = (rawValue: unknown, fallbackValue = '') => {
  return String(rawValue ?? fallbackValue)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .trim();
};

const replaceFirmwareConstantLine = ({
  source,
  constantName,
  value,
}: {
  source: string;
  constantName: string;
  value: string;
}) => {
  const constantRegex = new RegExp(
    `static\\s+const\\s+char\\*\\s+${constantName}\\s*=\\s*".*?";`,
  );
  const replacement = `static const char* ${constantName} = "${value}";`;
  if (constantRegex.test(source)) {
    return source.replace(constantRegex, replacement);
  }

  return `${source}\n${replacement}\n`;
};

const buildProvisioningTargetUrls = ({
  rawTargets,
  protocol,
  port,
  path,
}: {
  rawTargets: unknown;
  protocol: McuWifiProtocol;
  port: number;
  path: string;
}) => {
  const uniqueUrls = new Set<string>();
  const normalizedTargets = splitWifiTargets(rawTargets);
  normalizedTargets.forEach((targetEntry) => {
    const parsedTarget = parseWifiTargetHostPort(targetEntry, port);
    if (!parsedTarget?.host) {
      return;
    }
    uniqueUrls.add(
      `${protocol}://${parsedTarget.host}:${parsedTarget.port}${path}`,
    );
  });

  return Array.from(uniqueUrls);
};

const normalizeWemosPinName = (rawPin: unknown, fallbackPin: string) => {
  const normalizedPin = String(rawPin || '')
    .trim()
    .toUpperCase();

  if (WEMOS_PIN_OPTIONS.has(normalizedPin)) {
    return normalizedPin;
  }

  return fallbackPin;
};

const normalizeHexColorToken = (
  rawColor: unknown,
  fallbackColor = 'FF5500',
) => {
  const normalized = String(rawColor || '')
    .trim()
    .toUpperCase()
    .replace('#', '');
  if (/^[0-9A-F]{6}$/.test(normalized)) {
    return normalized;
  }

  return fallbackColor;
};

const normalizeLedBrightnessPercent = (
  rawValue: unknown,
  fallbackValue = DEFAULT_LED_BRIGHTNESS_PERCENT,
) => {
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed)) {
    return fallbackValue;
  }

  return Math.max(1, Math.min(100, Math.floor(parsed)));
};

const scaleHexColorByBrightness = (
  rawColor: unknown,
  brightnessPercent: number,
) => {
  const normalizedColor = normalizeHexColorToken(rawColor, '000000');
  const safeBrightnessPercent = normalizeLedBrightnessPercent(
    brightnessPercent,
    DEFAULT_LED_BRIGHTNESS_PERCENT,
  );
  if (safeBrightnessPercent >= 100) {
    return normalizedColor;
  }

  const ratio = safeBrightnessPercent / 100;
  const red = Math.round(
    Number.parseInt(normalizedColor.slice(0, 2), 16) * ratio,
  );
  const green = Math.round(
    Number.parseInt(normalizedColor.slice(2, 4), 16) * ratio,
  );
  const blue = Math.round(
    Number.parseInt(normalizedColor.slice(4, 6), 16) * ratio,
  );

  return [red, green, blue]
    .map((channelValue) =>
      Math.max(0, Math.min(255, channelValue))
        .toString(16)
        .padStart(2, '0')
        .toUpperCase(),
    )
    .join('');
};

const normalizeMcuDeviceConfig = (rawConfig: any) => {
  const resolvedPinMap: Record<string, string> = {};
  Object.keys(DEFAULT_WEMOS_LED_PIN_MAP).forEach((channelId) => {
    resolvedPinMap[channelId] = normalizeWemosPinName(
      rawConfig?.ledPinMap?.[channelId],
      DEFAULT_WEMOS_LED_PIN_MAP[
        channelId as keyof typeof DEFAULT_WEMOS_LED_PIN_MAP
      ],
    );
  });

  const allowD0 = Boolean(rawConfig?.allowD0 ?? false);
  const warnings: string[] = [];

  if (!allowD0) {
    Object.keys(resolvedPinMap).forEach((channelId) => {
      if (resolvedPinMap[channelId] === 'D0') {
        resolvedPinMap[channelId] = 'D1';
        warnings.push(
          `Канал ${channelId} автоматически переведен с D0 на D1 (D0 отключен в настройках)`,
        );
      }
    });
  }

  return {
    boardProfile:
      String(rawConfig?.boardProfile || '').trim() || WEMOS_BOARD_PROFILE,
    protocolMode: normalizeMcuProtocolMode(rawConfig?.protocolMode),
    usbDispatchMode: normalizeMcuUsbDispatchMode(rawConfig?.usbDispatchMode),
    baudRate: resolveBaudRate(rawConfig?.baudRate),
    ledBrightnessPercent: normalizeLedBrightnessPercent(
      rawConfig?.ledBrightnessPercent,
      DEFAULT_LED_BRIGHTNESS_PERCENT,
    ),
    allowD0,
    testLedColor: normalizeHexColorToken(rawConfig?.testLedColor, 'FF5500'),
    ledPinMap: resolvedPinMap,
    warnings,
  };
};

const CONNECT_ALL_USB_PORTS = '__USB_ALL__';
const getMcuStatus = () => getMcuStatusSnapshot();

const listWindowsSerialPorts = async (): Promise<SerialPortEntry[]> => {
  if (process.platform !== 'win32') {
    return [];
  }

  const normalizeComPortPath = (rawValue: unknown) => {
    const normalized = String(rawValue || '')
      .trim()
      .toUpperCase();
    const matched = normalized.match(/COM\d+/);
    return matched ? matched[0] : '';
  };

  const parseJsonRows = (rawOutput: string) => {
    if (!isValidPath(rawOutput)) {
      return [];
    }

    try {
      const parsed = JSON.parse(rawOutput);
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch (_error) {
      return [];
    }
  };

  const uniquePorts = new Map<string, SerialPortEntry>();
  const scanDetails: Record<string, unknown>[] = [];
  const addPort = (path: string, name?: string) => {
    const normalizedPath = normalizeComPortPath(path);
    if (!normalizedPath) {
      return;
    }

    if (!uniquePorts.has(normalizedPath)) {
      uniquePorts.set(normalizedPath, {
        path: normalizedPath,
        name: isValidPath(name) ? String(name) : normalizedPath,
      });
      return;
    }

    const existingEntry = uniquePorts.get(normalizedPath);
    if (
      existingEntry &&
      (!isValidPath(existingEntry.name) ||
        existingEntry.name === existingEntry.path) &&
      isValidPath(name)
    ) {
      existingEntry.name = String(name);
    }
  };

  const scanUsingSource = async (
    sourceId: string,
    script: string,
    handler: (rows: any[]) => void,
  ) => {
    try {
      const output = await runPowerShellScript(script);
      const rows = parseJsonRows(output);
      handler(rows);
      scanDetails.push({
        source: sourceId,
        rowsCount: rows.length,
      });
    } catch (error: any) {
      scanDetails.push({
        source: sourceId,
        rowsCount: 0,
        error: String(error?.message || error || 'scan-failed'),
      });
    }
  };

  await scanUsingSource(
    'win32_serial_port_cim',
    "$ErrorActionPreference='Stop'; Get-CimInstance Win32_SerialPort | Select-Object DeviceID,Name | ConvertTo-Json -Compress",
    (rows) => {
      rows.forEach((row) => {
        const path = normalizeComPortPath(row?.DeviceID);
        if (!path) {
          return;
        }

        addPort(path, isValidPath(row?.Name) ? String(row.Name) : path);
      });
    },
  );

  await scanUsingSource(
    'serial_port_names',
    "$ErrorActionPreference='Stop'; [System.IO.Ports.SerialPort]::GetPortNames() | Sort-Object | ConvertTo-Json -Compress",
    (rows) => {
      rows.forEach((row) => {
        const path = normalizeComPortPath(row);
        if (path) {
          addPort(path, path);
        }
      });
    },
  );

  await scanUsingSource(
    'pnp_entity_name_parse',
    "$ErrorActionPreference='Stop'; Get-CimInstance Win32_PnPEntity | Where-Object { $_.Name -match '\\(COM\\d+\\)' } | Select-Object Name | ConvertTo-Json -Compress",
    (rows) => {
      rows.forEach((row) => {
        const name = isValidPath(row?.Name) ? String(row.Name) : '';
        const matched = name.match(/\(COM\d+\)/i);
        if (!matched) {
          return;
        }

        const path = normalizeComPortPath(matched[0]);
        if (path) {
          addPort(path, name || path);
        }
      });
    },
  );

  const ports = Array.from(uniquePorts.values()).sort((left, right) =>
    left.path.localeCompare(right.path, undefined, {
      numeric: true,
      sensitivity: 'base',
    }),
  );
  if (
    ports.length === 0 ||
    scanDetails.some((detail) => isValidPath(detail?.error))
  ) {
    writeMcuLog(
      'mcu.ports.discovery.debug',
      {
        portsCount: ports.length,
        sources: scanDetails,
      },
      ports.length > 0 ? 'info' : 'warn',
    );
  }

  return ports;
};

const getUniqueFilePath = (directoryPath: string, fileName: string) => {
  const extension = pathlib.extname(fileName);
  const baseName = pathlib.basename(fileName, extension);
  let candidatePath = pathlib.join(directoryPath, fileName);
  let index = 1;

  while (fs.existsSync(candidatePath)) {
    candidatePath = pathlib.join(
      directoryPath,
      `${baseName}_${index}${extension}`,
    );
    index += 1;
  }

  return candidatePath;
};

const tryReadJsonFile = (filePath: string) => {
  try {
    const content = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(content);
  } catch (error) {
    return null;
  }
};

const resolveAssetPath = (
  rawPath: unknown,
  fallbackBasePath?: string,
  scenarioDir?: string,
) => {
  if (!isValidPath(rawPath)) {
    return null;
  }

  const normalized = rawPath.trim();
  const looksLikeDataPath = /^(?:\.?[\\/])?data[\\/]/i.test(normalized);

  if (pathlib.isAbsolute(normalized)) {
    return normalized;
  }

  if (looksLikeDataPath) {
    return pathlib.resolve(normalized);
  }

  if (isValidPath(fallbackBasePath)) {
    return pathlib.resolve(fallbackBasePath, normalized);
  }

  if (isValidPath(scenarioDir)) {
    return pathlib.resolve(scenarioDir, normalized);
  }

  return pathlib.resolve(normalized);
};

type LedTarget = {
  channelId: string;
  ledIndex: number;
};

type PatternSegment = {
  start: number;
  end: number;
  color: string;
};

type NormalizedPatternSequence = {
  id: string;
  leds: string[];
  segments: PatternSegment[];
};

type RuntimeSequence = {
  id: string;
  targets: LedTarget[];
  segments: PatternSegment[];
};

type CompiledFrameRow = {
  rowId: string;
  costumePath: string;
  frameMs: number;
  totalDurationMs: number;
  channelLedCounts: Record<string, number>;
  frames: Record<string, string[]>[];
  warnings: string[];
};

type CompiledScenarioFrames = {
  rows: CompiledFrameRow[];
  warnings: string[];
  frameMs: number;
  fps: number;
};

const normalizeLedKey = (rawValue: unknown) => {
  return String(rawValue || '')
    .trim()
    .toLowerCase();
};

const parseLegacySequenceStringToSegments = (
  rawSequence: unknown,
  frameMs: number,
): PatternSegment[] => {
  if (!isValidPath(rawSequence)) {
    return [];
  }

  const segments: PatternSegment[] = [];
  const tokens = String(rawSequence).split(',');
  let activeColor = '';
  tokens.forEach((token, tokenIndex) => {
    const normalizedColor = normalizeHexColorToken(token, '');
    if (normalizedColor) {
      activeColor = normalizedColor;
    }

    if (!activeColor) {
      return;
    }

    const start = tokenIndex * frameMs;
    const end = start + frameMs;
    const previousSegment = segments[segments.length - 1];
    if (
      previousSegment &&
      previousSegment.color === activeColor &&
      previousSegment.end === start
    ) {
      previousSegment.end = end;
      return;
    }

    segments.push({
      start,
      end,
      color: activeColor,
    });
  });

  return segments;
};

const extractPatternSequencesForMcu = (
  patternPayload: any,
  frameMs: number,
): {
  sequences: NormalizedPatternSequence[];
  warnings: string[];
  maxDurationMs: number;
} => {
  const warnings: string[] = [];
  const normalizedSequences: NormalizedPatternSequence[] = [];
  let maxDurationMs = 0;

  const directSequences = Array.isArray(patternPayload?.pattern?.seqs)
    ? patternPayload.pattern.seqs
    : [];
  if (directSequences.length > 0) {
    directSequences.forEach((sequenceEntry: any, sequenceIndex: number) => {
      const leds = Array.isArray(sequenceEntry?.leds)
        ? sequenceEntry.leds
            .map((ledName: unknown) => String(ledName || '').trim())
            .filter((ledName: string) => ledName.length > 0)
        : [];
      const segments = Array.isArray(sequenceEntry?.sequence)
        ? sequenceEntry.sequence
            .map((segment: any) => {
              const start = Number(segment?.start);
              const end = Number(segment?.end);
              const color = normalizeHexColorToken(segment?.color, '');
              if (
                !Number.isFinite(start) ||
                !Number.isFinite(end) ||
                end <= start ||
                !color
              ) {
                return null;
              }
              return {
                start: Math.max(0, Math.floor(start)),
                end: Math.max(0, Math.floor(end)),
                color,
              };
            })
            .filter((segment: PatternSegment | null) => Boolean(segment))
        : [];
      if (segments.length > 0) {
        maxDurationMs = Math.max(
          maxDurationMs,
          ...segments.map((segment) => segment.end),
        );
      }
      normalizedSequences.push({
        id: String(sequenceEntry?.id || `seq_${sequenceIndex}`),
        leds,
        segments,
      });
    });

    return {
      sequences: normalizedSequences,
      warnings,
      maxDurationMs,
    };
  }

  const legacyLedSequences = patternPayload?.musicTrack?.ledSequences;
  if (!legacyLedSequences || typeof legacyLedSequences !== 'object') {
    warnings.push(
      'В паттерне не найдены данные sequence для компиляции кадров',
    );
    return {
      sequences: [],
      warnings,
      maxDurationMs: 0,
    };
  }

  const sequenceToLeds = new Map<string, string[]>();
  const legacyLedsConfig = patternPayload?.musicTrack?.leds;
  if (legacyLedsConfig && typeof legacyLedsConfig === 'object') {
    Object.entries(legacyLedsConfig).forEach(([ledName, ledSettings]: any) => {
      const sequenceName = String(ledSettings?.sequence || '').trim();
      if (!sequenceName) {
        return;
      }
      const nextLeds = sequenceToLeds.get(sequenceName) || [];
      nextLeds.push(String(ledName || '').trim());
      sequenceToLeds.set(sequenceName, nextLeds);
    });
  }

  Object.entries(legacyLedSequences).forEach(
    ([sequenceName, sequenceString], sequenceIndex) => {
      const segments = parseLegacySequenceStringToSegments(
        sequenceString,
        frameMs,
      );
      if (segments.length > 0) {
        maxDurationMs = Math.max(
          maxDurationMs,
          ...segments.map((segment) => segment.end),
        );
      }
      normalizedSequences.push({
        id: String(sequenceName || `legacy_seq_${sequenceIndex}`),
        leds: sequenceToLeds.get(String(sequenceName || '')) || [],
        segments,
      });
    },
  );

  return {
    sequences: normalizedSequences,
    warnings,
    maxDurationMs,
  };
};

const resolveMcuAssetPath = (rawPath: unknown, scenarioDir = '') => {
  const resolved = resolveAssetPath(rawPath, undefined, scenarioDir);
  if (resolved && fs.existsSync(resolved)) {
    return resolved;
  }

  if (isValidPath(rawPath)) {
    const fallback = resolveInputPath(String(rawPath).trim());
    if (fs.existsSync(fallback)) {
      return fallback;
    }
  }

  return resolved;
};

const buildCostumeLayoutForMcu = (costumePayload: any) => {
  const warnings: string[] = [];
  const rawParts = Array.isArray(costumePayload?.parts)
    ? costumePayload.parts
    : [];
  const normalizedParts: {
    name: string;
    portNumber: number;
    ledsCount: number;
  }[] = [];

  if (rawParts.length > 0) {
    rawParts.forEach((partEntry: any, partIndex: number) => {
      const name = String(partEntry?.name || `part_${partIndex + 1}`).trim();
      if (!name) {
        return;
      }
      const portNumber = Math.min(
        MCU_CHANNEL_IDS.length,
        Math.max(
          1,
          resolvePositiveInteger(partEntry?.port_number, partIndex + 1),
        ),
      );
      const ledsCount = resolvePositiveInteger(
        partEntry?.leds_count ??
          partEntry?.led_count ??
          (Array.isArray(partEntry?.leds_positions)
            ? partEntry.leds_positions.length
            : 0),
        0,
        0,
      );
      if (ledsCount <= 0) {
        return;
      }
      normalizedParts.push({
        name,
        portNumber,
        ledsCount,
      });
    });
  }

  if (
    normalizedParts.length === 0 &&
    Array.isArray(costumePayload?.body_parts)
  ) {
    costumePayload.body_parts.forEach((partEntry: any, partIndex: number) => {
      const baseName = String(partEntry?.name || `part_${partIndex + 1}`)
        .trim()
        .replace(/\s+/g, '_')
        .toLowerCase();
      const portNumber = Math.min(
        MCU_CHANNEL_IDS.length,
        Math.max(
          1,
          resolvePositiveInteger(partEntry?.port_number, partIndex + 1),
        ),
      );
      const frontLedCount = resolvePositiveInteger(
        partEntry?.front_led_strip?.led_count ??
          (Array.isArray(partEntry?.front_led_strip?.led_positions)
            ? partEntry.front_led_strip.led_positions.length
            : 0),
        0,
        0,
      );
      const backLedCount = resolvePositiveInteger(
        partEntry?.back_led_strip?.led_count ??
          (Array.isArray(partEntry?.back_led_strip?.led_positions)
            ? partEntry.back_led_strip.led_positions.length
            : 0),
        0,
        0,
      );

      if (frontLedCount > 0) {
        normalizedParts.push({
          name: `${baseName}_front`,
          portNumber,
          ledsCount: frontLedCount,
        });
      }
      if (backLedCount > 0) {
        normalizedParts.push({
          name: `${baseName}_back`,
          portNumber,
          ledsCount: backLedCount,
        });
      }
    });
  }

  const channelOffsets: Record<string, number> = {};
  const channelLedCounts: Record<string, number> = {};
  const partMap = new Map<
    string,
    {
      channelId: string;
      offset: number;
      ledsCount: number;
    }
  >();
  const linearTargets: LedTarget[] = [];

  normalizedParts.forEach((partEntry) => {
    const channelId = `channel${partEntry.portNumber}`;
    const offset = channelOffsets[channelId] || 0;
    const partKey = normalizeLedKey(partEntry.name);
    partMap.set(partKey, {
      channelId,
      offset,
      ledsCount: partEntry.ledsCount,
    });
    channelOffsets[channelId] = offset + partEntry.ledsCount;
    channelLedCounts[channelId] = channelOffsets[channelId];

    const basePartKey = partKey.replace(/_(front|back)$/i, '');
    if (basePartKey && !partMap.has(basePartKey)) {
      partMap.set(basePartKey, {
        channelId,
        offset,
        ledsCount: partEntry.ledsCount,
      });
    }

    for (let ledOffset = 0; ledOffset < partEntry.ledsCount; ledOffset += 1) {
      linearTargets.push({
        channelId,
        ledIndex: offset + ledOffset,
      });
    }
  });

  MCU_CHANNEL_IDS.forEach((channelId) => {
    if (!Number.isFinite(channelLedCounts[channelId])) {
      channelLedCounts[channelId] = 10;
    }
  });

  if (normalizedParts.length === 0) {
    warnings.push(
      'В костюме не найдены части тела с LED. Для всех каналов применено значение по умолчанию 10.',
    );
  }

  return {
    partMap,
    linearTargets,
    channelLedCounts,
    warnings,
  };
};

const resolveLedTargetForMcu = (
  ledName: string,
  layout: {
    partMap: Map<
      string,
      { channelId: string; offset: number; ledsCount: number }
    >;
    linearTargets: LedTarget[];
    channelLedCounts: Record<string, number>;
  },
): LedTarget | null => {
  const normalizedLedName = normalizeLedKey(ledName);
  if (!normalizedLedName) {
    return null;
  }

  const partMatch = normalizedLedName.match(/^(.+)_([0-9]+)$/);
  if (partMatch) {
    const partName = normalizeLedKey(partMatch[1]);
    const ledIndex = Number(partMatch[2]);
    const partEntry = layout.partMap.get(partName);
    if (
      partEntry &&
      Number.isFinite(ledIndex) &&
      ledIndex >= 0 &&
      ledIndex < partEntry.ledsCount
    ) {
      return {
        channelId: partEntry.channelId,
        ledIndex: partEntry.offset + ledIndex,
      };
    }
  }

  const channelMatch = normalizedLedName.match(
    /^channel([1-9]\d*)[_:\-.]?led([0-9]+)$/,
  );
  if (channelMatch) {
    const channelId = `channel${Number(channelMatch[1])}`;
    const ledIndex = Number(channelMatch[2]);
    const ledsCount = Number(layout.channelLedCounts[channelId] || 0);
    if (
      ledsCount > 0 &&
      Number.isFinite(ledIndex) &&
      ledIndex >= 0 &&
      ledIndex < ledsCount
    ) {
      return {
        channelId,
        ledIndex,
      };
    }
  }

  const linearMatch = normalizedLedName.match(/^led([0-9]+)$/);
  if (linearMatch) {
    const linearIndex = Number(linearMatch[1]) - 1;
    if (
      Number.isFinite(linearIndex) &&
      linearIndex >= 0 &&
      linearIndex < layout.linearTargets.length
    ) {
      return layout.linearTargets[linearIndex];
    }
  }

  return null;
};

const dedupeLedTargets = (targets: LedTarget[]) => {
  const uniqueTargets = new Map<string, LedTarget>();
  targets.forEach((targetEntry) => {
    const key = `${targetEntry.channelId}:${targetEntry.ledIndex}`;
    if (!uniqueTargets.has(key)) {
      uniqueTargets.set(key, targetEntry);
    }
  });
  return Array.from(uniqueTargets.values());
};

const createBlankFrame = (channelLedCounts: Record<string, number>) => {
  const frame: Record<string, string[]> = {};
  Object.keys(channelLedCounts).forEach((channelId) => {
    const ledCount = resolvePositiveInteger(channelLedCounts[channelId], 0, 0);
    frame[channelId] = Array.from({ length: ledCount }, () => '000000');
  });
  return frame;
};

const buildFramesFromRuntimeSequences = ({
  runtimeSequences,
  channelLedCounts,
  totalDurationMs,
  frameMs,
}: {
  runtimeSequences: RuntimeSequence[];
  channelLedCounts: Record<string, number>;
  totalDurationMs: number;
  frameMs: number;
}) => {
  const frameCount = Math.max(
    1,
    Math.ceil(Math.max(frameMs, totalDurationMs) / frameMs),
  );
  const frames = Array.from({ length: frameCount }, () =>
    createBlankFrame(channelLedCounts),
  );

  runtimeSequences.forEach((sequenceEntry) => {
    sequenceEntry.segments.forEach((segment) => {
      const startFrame = Math.max(0, Math.floor(segment.start / frameMs));
      const endFrameExclusive = Math.min(
        frameCount,
        Math.max(startFrame + 1, Math.ceil(segment.end / frameMs)),
      );
      for (
        let frameIndex = startFrame;
        frameIndex < endFrameExclusive;
        frameIndex += 1
      ) {
        const frameEntry = frames[frameIndex];
        sequenceEntry.targets.forEach((targetEntry) => {
          const channelFrame = frameEntry[targetEntry.channelId];
          if (
            Array.isArray(channelFrame) &&
            targetEntry.ledIndex >= 0 &&
            targetEntry.ledIndex < channelFrame.length
          ) {
            channelFrame[targetEntry.ledIndex] = segment.color;
          }
        });
      }
    });
  });

  return frames;
};

const applyBrightnessToFrame = (
  frame: Record<string, string[]>,
  brightnessPercent: number,
) => {
  const safeBrightnessPercent = normalizeLedBrightnessPercent(
    brightnessPercent,
    DEFAULT_LED_BRIGHTNESS_PERCENT,
  );
  if (safeBrightnessPercent >= 100) {
    return frame;
  }

  const scaledFrame: Record<string, string[]> = {};
  Object.entries(frame).forEach(([channelId, channelColors]) => {
    if (!Array.isArray(channelColors)) {
      scaledFrame[channelId] = [];
      return;
    }
    scaledFrame[channelId] = channelColors.map((colorToken) =>
      scaleHexColorByBrightness(colorToken, safeBrightnessPercent),
    );
  });

  return scaledFrame;
};

const applyBrightnessToCompiledRows = ({
  rows,
  brightnessPercent,
}: {
  rows: CompiledFrameRow[];
  brightnessPercent: number;
}) => {
  const safeBrightnessPercent = normalizeLedBrightnessPercent(
    brightnessPercent,
    DEFAULT_LED_BRIGHTNESS_PERCENT,
  );
  if (safeBrightnessPercent >= 100) {
    return rows;
  }

  return rows.map((rowEntry) => ({
    ...rowEntry,
    frames: rowEntry.frames.map((frameEntry) =>
      applyBrightnessToFrame(frameEntry, safeBrightnessPercent),
    ),
  }));
};

const enforceWemosFixedLedCount = ({
  rows,
  fixedLedCount = 10,
}: {
  rows: CompiledFrameRow[];
  fixedLedCount?: number;
}) => {
  const safeFixedLedCount = resolvePositiveInteger(fixedLedCount, 10, 1);
  return rows.map((rowEntry) => {
    const nextChannelLedCounts = {
      ...rowEntry.channelLedCounts,
    };
    MCU_CHANNEL_IDS.forEach((channelId) => {
      nextChannelLedCounts[channelId] = safeFixedLedCount;
    });

    const nextFrames = rowEntry.frames.map((frameEntry) => {
      const nextFrame: Record<string, string[]> = {};
      Object.entries(frameEntry || {}).forEach(([channelId, colorTokens]) => {
        if (!MCU_CHANNEL_IDS.includes(channelId)) {
          nextFrame[channelId] = Array.isArray(colorTokens)
            ? [...colorTokens]
            : [];
        }
      });

      MCU_CHANNEL_IDS.forEach((channelId) => {
        const sourceColors = Array.isArray(frameEntry?.[channelId])
          ? frameEntry[channelId]
          : [];
        nextFrame[channelId] = Array.from(
          { length: safeFixedLedCount },
          (_unused, ledIndex) =>
            normalizeHexColorToken(sourceColors[ledIndex], '000000'),
        );
      });

      return nextFrame;
    });

    return {
      ...rowEntry,
      channelLedCounts: nextChannelLedCounts,
      frames: nextFrames,
    };
  });
};

const compileScenarioRowsToFrames = ({
  scenarioData,
  frameMs,
  scenarioDir,
}: {
  scenarioData: any[];
  frameMs: number;
  scenarioDir?: string;
}): CompiledScenarioFrames => {
  const warnings: string[] = [];
  const compiledRows: CompiledFrameRow[] = [];
  const safeFrameMs = resolvePositiveInteger(frameMs, LED_FRAME_MS);

  (Array.isArray(scenarioData) ? scenarioData : []).forEach(
    (scenarioRow: any, rowIndex: number) => {
      const rowId = isValidPath(scenarioRow?.id)
        ? String(scenarioRow.id)
        : `row_${rowIndex + 1}`;
      const costumePathRaw = isValidPath(scenarioRow?.costume)
        ? String(scenarioRow.costume).trim()
        : '';
      if (!costumePathRaw) {
        warnings.push(`Строка ${rowId}: не указан костюм`);
        return;
      }

      const resolvedCostumePath = resolveMcuAssetPath(
        costumePathRaw,
        scenarioDir,
      );
      if (
        !isValidPath(resolvedCostumePath) ||
        !fs.existsSync(resolvedCostumePath)
      ) {
        warnings.push(
          `Строка ${rowId}: файл костюма не найден (${costumePathRaw})`,
        );
        return;
      }

      const loadedCostume = tryReadJsonFile(resolvedCostumePath);
      if (!loadedCostume) {
        warnings.push(
          `Строка ${rowId}: не удалось прочитать костюм (${resolvedCostumePath})`,
        );
        return;
      }

      const layout = buildCostumeLayoutForMcu(loadedCostume);
      warnings.push(
        ...layout.warnings.map((warning) => `Строка ${rowId}: ${warning}`),
      );

      const patternRefs = Array.isArray(scenarioRow?.patterns)
        ? scenarioRow.patterns
        : [];
      const runtimeSequences: RuntimeSequence[] = [];
      let timelineOffsetMs = 0;

      patternRefs.forEach((patternRef: any, patternIndex: number) => {
        const pauseMs = resolvePositiveInteger(patternRef?.pause_len, 0, 0);
        if (!isValidPath(patternRef?.name)) {
          timelineOffsetMs += pauseMs;
          return;
        }

        const resolvedPatternPath = resolveMcuAssetPath(
          patternRef.name,
          scenarioDir,
        );
        if (
          !isValidPath(resolvedPatternPath) ||
          !fs.existsSync(resolvedPatternPath)
        ) {
          warnings.push(
            `Строка ${rowId}: файл паттерна не найден (${String(patternRef.name)})`,
          );
          timelineOffsetMs += pauseMs;
          return;
        }

        const loadedPattern = tryReadJsonFile(resolvedPatternPath);
        if (!loadedPattern) {
          warnings.push(
            `Строка ${rowId}: не удалось прочитать паттерн (${resolvedPatternPath})`,
          );
          timelineOffsetMs += pauseMs;
          return;
        }

        const extractedPattern = extractPatternSequencesForMcu(
          loadedPattern,
          safeFrameMs,
        );
        warnings.push(
          ...extractedPattern.warnings.map(
            (warning) =>
              `Строка ${rowId}, паттерн ${patternIndex + 1}: ${warning}`,
          ),
        );

        let patternDurationMs = extractedPattern.maxDurationMs;
        extractedPattern.sequences.forEach((sequenceEntry, sequenceIndex) => {
          const resolvedTargets = dedupeLedTargets(
            sequenceEntry.leds
              .map((ledName) => resolveLedTargetForMcu(ledName, layout))
              .filter((target): target is LedTarget => Boolean(target)),
          );
          if (!resolvedTargets.length || !sequenceEntry.segments.length) {
            return;
          }
          patternDurationMs = Math.max(
            patternDurationMs,
            ...sequenceEntry.segments.map((segment) => segment.end),
          );
          runtimeSequences.push({
            id: `${rowId}_p${patternIndex + 1}_s${sequenceIndex + 1}`,
            targets: resolvedTargets,
            segments: sequenceEntry.segments.map((segment) => ({
              start: segment.start + timelineOffsetMs,
              end: segment.end + timelineOffsetMs,
              color: segment.color,
            })),
          });
        });

        timelineOffsetMs += patternDurationMs + pauseMs;
      });

      const totalDurationMs = Math.max(safeFrameMs, timelineOffsetMs);
      const frames = buildFramesFromRuntimeSequences({
        runtimeSequences,
        channelLedCounts: layout.channelLedCounts,
        totalDurationMs,
        frameMs: safeFrameMs,
      });

      compiledRows.push({
        rowId,
        costumePath: resolvedCostumePath,
        frameMs: safeFrameMs,
        totalDurationMs,
        channelLedCounts: layout.channelLedCounts,
        frames,
        warnings: [],
      });
    },
  );

  return {
    rows: compiledRows,
    warnings,
    frameMs: safeFrameMs,
    fps: LED_FPS,
  };
};

const getOrderedChannelIds = (channelLedCounts: Record<string, number>) => {
  const knownChannelIds = MCU_CHANNEL_IDS.filter((channelId) =>
    Object.prototype.hasOwnProperty.call(channelLedCounts, channelId),
  );
  const extraChannelIds = Object.keys(channelLedCounts).filter(
    (channelId) => !MCU_CHANNEL_IDS.includes(channelId),
  );
  return [...knownChannelIds, ...extraChannelIds];
};

const buildJsonFrameStreamLines = ({
  compiledRow,
  mode,
}: {
  compiledRow: CompiledFrameRow;
  mode: string;
}) => {
  const lines: string[] = [];
  lines.push(
    JSON.stringify({
      protocolVersion: 1,
      protocolMode: MCU_PROTOCOL_JSON_FRAMES,
      type: 'start',
      mode,
      frameMs: compiledRow.frameMs,
      fps: LED_FPS,
      rowId: compiledRow.rowId,
      totalFrames: compiledRow.frames.length,
      channelLedCounts: compiledRow.channelLedCounts,
    }),
  );
  compiledRow.frames.forEach((frameEntry, frameIndex) => {
    lines.push(
      JSON.stringify({
        protocolVersion: 1,
        protocolMode: MCU_PROTOCOL_JSON_FRAMES,
        type: 'frame',
        rowId: compiledRow.rowId,
        index: frameIndex,
        channels: frameEntry,
      }),
    );
  });
  lines.push(
    JSON.stringify({
      protocolVersion: 1,
      protocolMode: MCU_PROTOCOL_JSON_FRAMES,
      type: 'end',
      rowId: compiledRow.rowId,
      totalFrames: compiledRow.frames.length,
    }),
  );
  return lines;
};

const buildWifiFrameStreamPayloads = ({
  compiledRow,
  mode,
  protocolMode,
  brightnessPercent,
}: {
  compiledRow: CompiledFrameRow;
  mode: string;
  protocolMode: McuProtocolMode;
  brightnessPercent: number;
}) => {
  const payloads: string[] = [];
  payloads.push(
    JSON.stringify({
      protocolVersion: 1,
      protocolMode,
      type: 'start',
      mode,
      frameMs: compiledRow.frameMs,
      fps: LED_FPS,
      rowId: compiledRow.rowId,
      totalFrames: compiledRow.frames.length,
      channelLedCounts: compiledRow.channelLedCounts,
      brightnessPercent,
    }),
  );

  compiledRow.frames.forEach((frameEntry, frameIndex) => {
    payloads.push(
      JSON.stringify({
        protocolVersion: 1,
        protocolMode,
        type: 'frame',
        rowId: compiledRow.rowId,
        index: frameIndex,
        channels: frameEntry,
      }),
    );
  });

  payloads.push(
    JSON.stringify({
      protocolVersion: 1,
      protocolMode,
      type: 'end',
      rowId: compiledRow.rowId,
      totalFrames: compiledRow.frames.length,
    }),
  );

  return payloads;
};

const buildRawRgbFrameStreamLines = ({
  compiledRow,
  mode,
}: {
  compiledRow: CompiledFrameRow;
  mode: string;
}) => {
  const orderedChannelIds = getOrderedChannelIds(compiledRow.channelLedCounts);
  const channelSpec = orderedChannelIds
    .map(
      (channelId) => `${channelId}:${compiledRow.channelLedCounts[channelId]}`,
    )
    .join(',');
  const lines: string[] = [
    `START|${mode}|${compiledRow.frameMs}|${compiledRow.frames.length}|${channelSpec}`,
  ];

  compiledRow.frames.forEach((frameEntry, frameIndex) => {
    const channelChunks = orderedChannelIds.map((channelId) =>
      Array.isArray(frameEntry[channelId])
        ? frameEntry[channelId].join(',')
        : '',
    );
    lines.push(`FRAME|${frameIndex}|${channelChunks.join('|')}`);
  });
  lines.push(`END|${compiledRow.frames.length}`);
  return lines;
};

const collectScenarioAssetPaths = (scenarioPath: string) => {
  const scenarioJson = tryReadJsonFile(scenarioPath);
  if (!scenarioJson) {
    return {
      patternPaths: [] as string[],
      musicPaths: [] as string[],
      error: 'Не удалось прочитать сценарий',
    };
  }

  const scenarioDirectory = pathlib.dirname(scenarioPath);
  const patternPaths = new Set<string>();
  const musicPaths = new Set<string>();

  const addPatternPath = (rawPath: unknown, baseFolder?: string) => {
    const resolved = resolveAssetPath(rawPath, baseFolder, scenarioDirectory);
    if (!resolved) {
      return;
    }

    patternPaths.add(resolved);
  };

  const addMusicPath = (rawPath: unknown, baseFolder?: string) => {
    const resolved = resolveAssetPath(rawPath, baseFolder, scenarioDirectory);
    if (!resolved) {
      return;
    }

    musicPaths.add(resolved);
  };

  const addPatternRows = (
    rows: any[],
    patternFolder?: string,
    trackFolder?: string,
  ) => {
    rows.forEach((row) => {
      if (Array.isArray(row?.patterns)) {
        row.patterns.forEach((patternRef: any) => {
          addPatternPath(patternRef?.name, patternFolder);
        });
      }

      if (isValidPath(row?.pattern_name)) {
        addPatternPath(row.pattern_name, patternFolder);
      }

      if (isValidPath(row?.track_name)) {
        addMusicPath(row.track_name, trackFolder);
      }
    });
  };

  if (Array.isArray(scenarioJson)) {
    addPatternRows(scenarioJson);
  }

  if (Array.isArray(scenarioJson?.scenario)) {
    addPatternRows(
      scenarioJson.scenario,
      scenarioJson.pattern_folder,
      scenarioJson.track_folder,
    );
  }

  Array.from(patternPaths).forEach((patternPath) => {
    const patternJson = tryReadJsonFile(patternPath);
    if (!patternJson) {
      return;
    }

    if (isValidPath(patternJson?.music?.filename)) {
      addMusicPath(patternJson.music.filename);
    }

    if (isValidPath(patternJson?.musicTrack?.audioFile)) {
      addMusicPath(patternJson.musicTrack.audioFile);
    }
  });

  return {
    patternPaths: Array.from(patternPaths),
    musicPaths: Array.from(musicPaths),
    error: null,
  };
};

const createScenarioArchiveFile = async (
  scenarioPath: string,
  outputPath?: string,
) => {
  if (process.platform !== 'win32') {
    return {
      success: false,
      error:
        'Формирование архива поддерживается только на Windows в текущей сборке',
    };
  }

  const resolvedScenarioPath = resolveInputPath(scenarioPath);
  if (!fs.existsSync(resolvedScenarioPath)) {
    return { success: false, error: 'Файл сценария не найден' };
  }

  const { patternPaths, musicPaths, error } =
    collectScenarioAssetPaths(resolvedScenarioPath);
  if (error) {
    return { success: false, error };
  }

  ensureDataDirectories();
  ensureDirectory(APP_DATA_DIRS.archives);

  const scenarioBaseName = pathlib.basename(
    resolvedScenarioPath,
    pathlib.extname(resolvedScenarioPath),
  );
  const defaultArchivePath = pathlib.join(
    APP_DATA_DIRS.archives,
    `${scenarioBaseName}_${Date.now()}.zip`,
  );
  const archivePath = isValidPath(outputPath)
    ? resolveInputPath(outputPath)
    : defaultArchivePath;

  ensureDirectory(pathlib.dirname(archivePath));

  const tempDirectory = fs.mkdtempSync(
    pathlib.join(os.tmpdir(), 'led-scenario-archive-'),
  );

  try {
    const tempScenarioDir = pathlib.join(tempDirectory, 'scenario');
    const tempPatternsDir = pathlib.join(tempDirectory, 'patterns');
    const tempMusicDir = pathlib.join(tempDirectory, 'music');
    ensureDirectory(tempScenarioDir);
    ensureDirectory(tempPatternsDir);
    ensureDirectory(tempMusicDir);

    fs.copyFileSync(
      resolvedScenarioPath,
      pathlib.join(tempScenarioDir, pathlib.basename(resolvedScenarioPath)),
    );

    patternPaths
      .filter((filePath) => fs.existsSync(filePath))
      .forEach((filePath) => {
        fs.copyFileSync(
          filePath,
          pathlib.join(tempPatternsDir, pathlib.basename(filePath)),
        );
      });

    musicPaths
      .filter((filePath) => fs.existsSync(filePath))
      .forEach((filePath) => {
        fs.copyFileSync(
          filePath,
          pathlib.join(tempMusicDir, pathlib.basename(filePath)),
        );
      });

    const archiveSource = `${tempDirectory}\\*`;
    const script = `Compress-Archive -Path '${escapePowerShellString(
      archiveSource,
    )}' -DestinationPath '${escapePowerShellString(archivePath)}' -Force`;

    await new Promise<void>((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-Command', script],
        (execError) => {
          if (execError) {
            reject(execError);
            return;
          }
          resolve();
        },
      );
    });

    return {
      success: true,
      archivePath,
      patternFiles: patternPaths,
      musicFiles: musicPaths,
    };
  } catch (archiveError: any) {
    return {
      success: false,
      error: archiveError?.message || 'Не удалось сформировать архив',
    };
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
};

ipcMain.on('ipc-example', async (event, arg) => {
  const msgTemplate = (pingPong: string) => `IPC test: ${pingPong}`;
  log.info(msgTemplate(arg));
  event.reply('ipc-example', msgTemplate('pong'));
});

ipcMain.on('window:set-unsaved-state', (event, hasUnsavedChanges) => {
  rendererHasUnsavedChanges = Boolean(hasUnsavedChanges);
});

ipcMain.handle('read-catalog', async (event, { path }) => {
  if (!isValidPath(path)) {
    return [];
  }

  const catalogPath = resolveInputPath(path);

  try {
    if (!fs.existsSync(catalogPath)) {
      return [];
    }

    const files = fs.readdirSync(catalogPath);
    return files.map((file) => ({
      filename: file,
      name: file.split('.')[0],
      filePath: pathlib.join(catalogPath, file),
    }));
  } catch (error) {
    log.error('Ошибка чтения каталога', error);
    return [];
  }
});

ipcMain.handle('track-duration', async (event, { path }) => {
  if (!isValidPath(path)) {
    throw new Error('Path is required to read track duration');
  }

  const metadata = await mm.parseFile(resolveInputPath(path));
  if (metadata && metadata.format && metadata.format.duration) {
    return metadata.format.duration * 1000; // Преобразуем секунды в миллисекунды
  }
  throw new Error('Cannot find duration in the file metadata');
});

ipcMain.handle('write-file', async (event, { path, data }) => {
  if (!isValidPath(path)) {
    return { success: false, error: 'Path is required to write file' };
  }

  try {
    const resolvedPath = resolveInputPath(path);
    ensureDirectory(pathlib.dirname(resolvedPath));
    fs.writeFileSync(resolvedPath, data, 'utf8');
    return { success: true };
  } catch (error: any) {
    log.error('Ошибка записи файла:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('read-file', async (event, { path }) => {
  if (!isValidPath(path)) {
    return { success: false, error: 'Path is required to read file' };
  }

  try {
    const resolvedPath = resolveInputPath(path);
    const data = fs.readFileSync(resolvedPath, 'utf8');
    return { success: true, data };
  } catch (error: any) {
    log.error('Ошибка чтения файла:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('read-raw-file', async (event, { path }) => {
  if (!isValidPath(path)) {
    return { success: false, error: 'Path is required to read raw file' };
  }

  try {
    const resolvedPath = resolveInputPath(path);
    const data = fs.readFileSync(resolvedPath);
    return { success: true, data };
  } catch (error: any) {
    log.error('Ошибка чтения файла:', error);
    return { success: false, error: error.message };
  }
});

ipcMain.handle('dialog:save-file', async (event, options) => {
  const result = await dialog.showSaveDialog({
    title: options.title || 'Save File',
    defaultPath: options.defaultPath || '',
    filters: options.filters || [{ name: 'All Files', extensions: ['*'] }],
  });

  return result;
});

ipcMain.handle('import-music-file', async (event, { sourcePath }) => {
  if (!isValidPath(sourcePath)) {
    return { success: false, error: 'Source path is required' };
  }

  const resolvedSourcePath = resolveInputPath(sourcePath);
  if (!fs.existsSync(resolvedSourcePath)) {
    return { success: false, error: 'Source music file does not exist' };
  }

  const sourceExtension = pathlib.extname(resolvedSourcePath).toLowerCase();
  if (!AUDIO_EXTENSIONS.has(sourceExtension)) {
    return {
      success: false,
      error: 'Only mp3 and wav files are supported',
    };
  }

  try {
    ensureDataDirectories();
    const targetPath = getUniqueFilePath(
      APP_DATA_DIRS.music,
      pathlib.basename(resolvedSourcePath),
    );
    fs.copyFileSync(resolvedSourcePath, targetPath);
    return {
      success: true,
      filePath: targetPath,
      filename: pathlib.basename(targetPath),
    };
  } catch (copyError: any) {
    return {
      success: false,
      error: copyError?.message || 'Failed to import music file',
    };
  }
});

ipcMain.handle('create-scenario-archive', async (event, { scenarioPath }) => {
  if (!isValidPath(scenarioPath)) {
    return { success: false, error: 'Scenario path is required' };
  }

  return createScenarioArchiveFile(scenarioPath);
});

ipcMain.handle('mcu:list-ports', async () => {
  const ports = await listWindowsSerialPorts();
  const driverDiagnostics = buildDriverDiagnostics(ports);
  writeMcuLog('mcu.ports.scan', {
    portsCount: ports.length,
    ports: ports.map((portEntry) => ({
      path: portEntry.path,
      name: portEntry.name,
      usbSerialLike: isLikelyUsbSerialPort(portEntry),
    })),
    driverDiagnostics,
  });
  return {
    success: true,
    ports,
    driverDiagnostics,
    transport: mcuConnectionState.transport,
  };
});

ipcMain.handle('mcu:launch-ch340-driver', async () => {
  const launchResult = await launchCh340DriverFromApp();
  if (!launchResult.success) {
    return launchResult;
  }

  const ports = await listWindowsSerialPorts();
  const driverDiagnostics = buildDriverDiagnostics(ports);
  return {
    ...launchResult,
    ports,
    driverDiagnostics,
  };
});

ipcMain.handle('mcu:generate-wifi-ino', async (event, payload) => {
  try {
    ensureDataDirectories();
    ensureDirectory(WIFI_FIRMWARE_GENERATED_DIR);

    if (!fs.existsSync(WIFI_FIRMWARE_TEMPLATE_PATH)) {
      return {
        success: false,
        error: `Файл шаблона не найден: ${WIFI_FIRMWARE_TEMPLATE_PATH}`,
      };
    }

    const sourceCode = fs.readFileSync(WIFI_FIRMWARE_TEMPLATE_PATH, 'utf8');
    const normalizedSsid = normalizeFirmwareCStrValue(
      payload?.ssid,
      'YOUR_WIFI_SSID',
    );
    const normalizedPassword = normalizeFirmwareCStrValue(
      payload?.password,
      'YOUR_WIFI_PASSWORD',
    );
    const normalizedDeviceId = normalizeFirmwareCStrValue(
      payload?.deviceId,
      'wemos-led-01',
    );

    const withSsid = replaceFirmwareConstantLine({
      source: sourceCode,
      constantName: 'WIFI_SSID',
      value: normalizedSsid,
    });
    const withPassword = replaceFirmwareConstantLine({
      source: withSsid,
      constantName: 'WIFI_PASSWORD',
      value: normalizedPassword,
    });
    const withDeviceId = replaceFirmwareConstantLine({
      source: withPassword,
      constantName: 'DEVICE_ID',
      value: normalizedDeviceId,
    });

    const outputPath = pathlib.join(
      WIFI_FIRMWARE_GENERATED_DIR,
      'wemos_wifi_http_json_generated.ino',
    );
    fs.writeFileSync(outputPath, withDeviceId, 'utf8');

    writeMcuLog('mcu.wifi.firmware.generated', {
      templatePath: WIFI_FIRMWARE_TEMPLATE_PATH,
      outputPath,
      ssid: normalizedSsid,
      deviceId: normalizedDeviceId,
    });

    return {
      success: true,
      filePath: outputPath,
      templatePath: WIFI_FIRMWARE_TEMPLATE_PATH,
    };
  } catch (error: any) {
    return {
      success: false,
      error: String(error?.message || 'Не удалось сгенерировать INO'),
    };
  }
});

ipcMain.handle('mcu:provision-wifi', async (event, payload) => {
  const protocol = normalizeWifiProtocol(payload?.protocol);
  const defaultPort = protocol === 'https' ? 443 : DEFAULT_WIFI_PORT;
  const port = resolvePositiveInteger(payload?.port, defaultPort);
  const timeoutMs = resolvePositiveInteger(
    payload?.timeoutMs,
    DEFAULT_WIFI_TIMEOUT_MS,
    200,
  );
  const primaryTargetUrls = buildProvisioningTargetUrls({
    rawTargets: payload?.targets,
    protocol,
    port,
    path: WIFI_PROVISION_CONFIG_PATH,
  });
  const runtimeTargetUrls = buildProvisioningTargetUrls({
    rawTargets: payload?.runtimeTargets || mcuConnectionState.wifi.targets,
    protocol,
    port,
    path: WIFI_PROVISION_CONFIG_PATH,
  });
  const targetUrls = Array.from(
    new Set([...primaryTargetUrls, ...runtimeTargetUrls]),
  );
  const normalizedSsid = String(payload?.ssid || '').trim();
  const normalizedPassword = String(payload?.password || '').trim();
  const normalizedDeviceId = String(payload?.deviceId || '').trim();
  const restartAfterSave = Boolean(payload?.restartAfterSave);

  if (!targetUrls.length) {
    return {
      success: false,
      error: 'Не заданы цели первичной настройки (IP/host)',
    };
  }

  if (!normalizedSsid) {
    return {
      success: false,
      error: 'SSID обязателен для первичной настройки',
    };
  }

  writeMcuLog('mcu.wifi.provision.request', {
    primaryTargets: primaryTargetUrls,
    runtimeTargets: runtimeTargetUrls,
    targets: targetUrls,
    protocol,
    port,
    timeoutMs,
    ssid: normalizedSsid,
    deviceId: normalizedDeviceId,
    restartAfterSave,
  });

  const results = await Promise.all(
    targetUrls.map(async (targetUrl) => {
      const configureResponse = await runHttpRequest({
        url: targetUrl,
        method: 'POST',
        timeoutMs,
        bodyText: JSON.stringify({
          ssid: normalizedSsid,
          password: normalizedPassword,
          deviceId: normalizedDeviceId,
          applyNow: true,
        }),
      });

      let restartResponse: McuTransferResult | null = null;
      if (
        restartAfterSave &&
        Number(configureResponse.statusCode || 0) >= 200 &&
        Number(configureResponse.statusCode || 0) < 300
      ) {
        const restartUrl = targetUrl.replace(
          WIFI_PROVISION_CONFIG_PATH,
          WIFI_PROVISION_RESTART_PATH,
        );
        restartResponse = await runHttpRequest({
          url: restartUrl,
          method: 'POST',
          timeoutMs,
          bodyText: JSON.stringify({ reason: 'app-provisioning' }),
        });
      }

      const isSuccess =
        Number(configureResponse.statusCode || 0) >= 200 &&
        Number(configureResponse.statusCode || 0) < 300;

      return {
        targetUrl,
        success: isSuccess,
        statusCode: Number(configureResponse.statusCode || 0),
        response: String(configureResponse.response || ''),
        error: String(configureResponse.error || ''),
        restartStatusCode: Number(restartResponse?.statusCode || 0),
      };
    }),
  );

  const successfulTargets = results
    .filter((entry) => entry.success)
    .map((entry) => entry.targetUrl);
  const runtimeTargets = Array.from(
    new Set(
      results
        .map((entry) => parseProvisionRuntimeIp(entry.response))
        .filter((entry) => isIpv4Host(entry)),
    ),
  );
  const failedTargets = results
    .filter((entry) => !entry.success)
    .map((entry) => ({
      targetUrl: entry.targetUrl,
      error: entry.error || `HTTP ${entry.statusCode}`,
    }));
  const provisionSucceeded = successfulTargets.length > 0;
  let provisionError = '';
  if (!provisionSucceeded) {
    provisionError =
      failedTargets[0]?.error ||
      'Не удалось выполнить первичную настройку ни для одной платы';
    if (
      /(таймаут|ehostunreach|econnrefused|enotfound)/i.test(provisionError) &&
      primaryTargetUrls.some((targetUrl) => targetUrl.includes('192.168.4.1'))
    ) {
      provisionError +=
        '. Плата, вероятно, не в AP-режиме первичной настройки (WEMOS-PROV-...).';
    }
  }

  writeMcuLog(
    'mcu.wifi.provision.result',
    {
      primaryTargets: primaryTargetUrls,
      runtimeTargetCandidates: runtimeTargetUrls,
      targets: targetUrls,
      successfulTargets,
      runtimeTargets,
      failedTargets,
      restartAfterSave,
    },
    failedTargets.length > 0 ? 'warn' : 'info',
  );

  return {
    success: provisionSucceeded,
    error: provisionError,
    successfulTargets,
    runtimeTargets,
    failedTargets,
    results,
  };
});

ipcMain.handle('mcu:provision-clear', async (event, payload) => {
  const protocol = normalizeWifiProtocol(payload?.protocol);
  const defaultPort = protocol === 'https' ? 443 : DEFAULT_WIFI_PORT;
  const port = resolvePositiveInteger(payload?.port, defaultPort);
  const timeoutMs = resolvePositiveInteger(
    payload?.timeoutMs,
    DEFAULT_WIFI_TIMEOUT_MS,
    200,
  );
  const primaryTargetUrls = buildProvisioningTargetUrls({
    rawTargets: payload?.targets,
    protocol,
    port,
    path: WIFI_PROVISION_CLEAR_PATH,
  });
  const runtimeTargetUrls = buildProvisioningTargetUrls({
    rawTargets: payload?.runtimeTargets || mcuConnectionState.wifi.targets,
    protocol,
    port,
    path: WIFI_PROVISION_CLEAR_PATH,
  });
  const targetUrls = Array.from(
    new Set([...primaryTargetUrls, ...runtimeTargetUrls]),
  );

  if (!targetUrls.length) {
    return {
      success: false,
      error: 'Не заданы цели первичной настройки (IP/host)',
    };
  }

  const results = await Promise.all(
    targetUrls.map(async (targetUrl) => {
      const clearResponse = await runHttpRequest({
        url: targetUrl,
        method: 'POST',
        timeoutMs,
        bodyText: JSON.stringify({ clear: true }),
      });
      const success =
        Number(clearResponse.statusCode || 0) >= 200 &&
        Number(clearResponse.statusCode || 0) < 300;
      return {
        targetUrl,
        success,
        statusCode: Number(clearResponse.statusCode || 0),
        response: String(clearResponse.response || ''),
        error: String(clearResponse.error || ''),
      };
    }),
  );

  const successfulTargets = results
    .filter((entry) => entry.success)
    .map((entry) => entry.targetUrl);
  const failedTargets = results
    .filter((entry) => !entry.success)
    .map((entry) => ({
      targetUrl: entry.targetUrl,
      error: entry.error || `HTTP ${entry.statusCode}`,
    }));
  const clearSucceeded = successfulTargets.length > 0;
  const clearError = clearSucceeded
    ? ''
    : failedTargets[0]?.error ||
      'Не удалось очистить настройки ни для одной платы';

  writeMcuLog(
    'mcu.wifi.provision.clear.result',
    {
      primaryTargets: primaryTargetUrls,
      runtimeTargets: runtimeTargetUrls,
      successfulTargets,
      failedTargets,
    },
    failedTargets.length > 0 ? 'warn' : 'info',
  );

  return {
    success: clearSucceeded,
    error: clearError,
    successfulTargets,
    failedTargets,
    results,
  };
});

ipcMain.handle('mcu:discover-wifi-targets', async (event, payload) => {
  const normalizedPayload =
    payload && typeof payload === 'object' ? payload : {};
  const wifiConfig = normalizeWifiConfig(normalizedPayload);
  const timeoutMs = resolvePositiveInteger(
    normalizedPayload.timeoutMs,
    DEFAULT_WIFI_DISCOVERY_TIMEOUT_MS,
    120,
  );
  const maxHosts = resolvePositiveInteger(
    normalizedPayload.maxHosts,
    DEFAULT_WIFI_DISCOVERY_MAX_HOSTS,
    1,
  );
  const concurrency = resolvePositiveInteger(
    normalizedPayload.concurrency,
    DEFAULT_WIFI_DISCOVERY_CONCURRENCY,
    1,
  );
  const rawTargetsForPriority =
    normalizedPayload.targets || mcuConnectionState.wifi.targets;

  const candidates = buildWifiDiscoveryCandidates({
    rawTargets: rawTargetsForPriority,
    fallbackPort: wifiConfig.port,
    maxHosts,
  });

  writeMcuLog('mcu.wifi.discovery.request', {
    protocol: wifiConfig.protocol,
    port: wifiConfig.port,
    connectPath: wifiConfig.connectPath,
    timeoutMs,
    maxHosts,
    concurrency,
    candidatesCount: candidates.length,
  });

  if (!candidates.length) {
    return {
      success: false,
      error:
        'Не найдено локальных IPv4-подсетей для автообнаружения Wi-Fi узлов',
      targets: [],
      discovered: [],
    };
  }

  const scanResults = await mapWithConcurrency({
    items: candidates,
    concurrency,
    mapper: async (candidate) => {
      return probeWifiHostForDiscovery({
        protocol: wifiConfig.protocol,
        host: candidate.host,
        port: wifiConfig.port,
        connectPath: wifiConfig.connectPath,
        timeoutMs,
      });
    },
  });

  const successfulEntries = scanResults.filter((entry) => entry.success);
  const uniqueHosts = Array.from(
    new Set(
      successfulEntries
        .map((entry) => String(entry.host || '').trim())
        .filter((entry) => isIpv4Host(entry)),
    ),
  );

  writeMcuLog(
    'mcu.wifi.discovery.result',
    {
      protocol: wifiConfig.protocol,
      port: wifiConfig.port,
      connectPath: wifiConfig.connectPath,
      timeoutMs,
      scannedHosts: candidates.length,
      foundHosts: uniqueHosts,
      foundCount: uniqueHosts.length,
      discovered: successfulEntries.map((entry) => ({
        host: entry.host,
        statusCode: entry.statusCode,
        elapsedMs: entry.elapsedMs,
        deviceId: entry.deviceId,
        mode: entry.mode,
      })),
    },
    uniqueHosts.length > 0 ? 'info' : 'warn',
  );

  return {
    success: uniqueHosts.length > 0,
    targets: uniqueHosts,
    discovered: successfulEntries,
    scannedHosts: candidates.length,
  };
});

ipcMain.handle('mcu:status', async () => {
  writeMcuLog('mcu.status.read', {
    status: getMcuStatus(),
    metrics: mcuRuntimeMetrics,
  });
  return {
    success: true,
    status: getMcuStatus(),
  };
});

ipcMain.handle('mcu:test-link', async (event, payload) => {
  const normalizedPayload =
    payload && typeof payload === 'object' ? payload : {};
  const transport = normalizeMcuTransportMode(
    normalizedPayload.transport || mcuConnectionState.transport,
  );
  const baudRate = resolveBaudRate(
    normalizedPayload.baudRate || mcuConnectionState.baudRate,
  );
  let portPath = '';
  if (isValidPath(normalizedPayload.portPath)) {
    portPath = String(normalizedPayload.portPath).trim();
  } else if (isValidPath(mcuConnectionState.portPath)) {
    portPath = String(mcuConnectionState.portPath).trim();
  }
  const wifiConfig = normalizeWifiConfig(
    normalizedPayload.wifi || mcuConnectionState.wifi,
  );

  writeMcuLog('mcu.test-link.request', {
    transport,
    portPath,
    baudRate,
    wifiConfig,
  });

  if (transport === MCU_TRANSPORT_WIFI) {
    const wifiTargets = buildWifiTargets(wifiConfig);
    if (!wifiTargets.length) {
      const error = 'Не заданы Wi-Fi узлы для проверки связи';
      writeMcuLog(
        'mcu.test-link.failed',
        {
          transport,
          error,
        },
        'warn',
      );
      return {
        success: false,
        error,
      };
    }

    const firstTarget = wifiTargets[0];
    const probeResult = await probeWifiTarget(firstTarget);
    writeMcuLog(
      'mcu.test-link.result',
      {
        transport,
        target: firstTarget.id,
        success: probeResult.success,
        statusCode: probeResult.statusCode || 0,
        responsePreview: String(probeResult.response || '').slice(0, 220),
        error: probeResult.error || '',
      },
      probeResult.success ? 'info' : 'warn',
    );

    return {
      success: probeResult.success,
      transport,
      target: firstTarget.id,
      statusCode: probeResult.statusCode || 0,
      response: probeResult.response || '',
      error: probeResult.error || '',
    };
  }

  if (!isValidPath(portPath)) {
    const error = 'Порт не выбран';
    writeMcuLog(
      'mcu.test-link.failed',
      {
        transport,
        error,
      },
      'warn',
    );
    return {
      success: false,
      error,
    };
  }

  const probeResult = await probeSerialPortWindows(portPath, baudRate);
  writeMcuLog(
    'mcu.test-link.result',
    {
      transport,
      portPath,
      baudRate,
      success: probeResult.success,
      error: probeResult.error || '',
      rawError: probeResult.rawError || '',
    },
    probeResult.success ? 'info' : 'warn',
  );

  return {
    success: probeResult.success,
    transport,
    portPath,
    baudRate,
    error: probeResult.error || '',
    rawError: probeResult.rawError || '',
  };
});

ipcMain.handle('mcu:connect', async (event, payload) => {
  const normalizedPayload =
    payload && typeof payload === 'object' ? payload : {};
  const transport = normalizeMcuTransportMode(normalizedPayload.transport);
  const normalizedBaudRate = resolveBaudRate(normalizedPayload.baudRate);
  const normalizedPortPath = isValidPath(normalizedPayload.portPath)
    ? String(normalizedPayload.portPath).trim()
    : '';
  const usbDispatchMode = normalizeMcuUsbDispatchMode(
    normalizedPayload.usbDispatchMode || mcuConnectionState.usbDispatchMode,
  );
  const wifiConfig = normalizeWifiConfig(normalizedPayload.wifi);

  mcuRuntimeMetrics.connectionAttempts += 1;
  mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
  writeMcuLog('mcu.connect.request', {
    transport,
    portPath: normalizedPortPath,
    baudRate: normalizedBaudRate,
    usbDispatchMode,
    wifiConfig: {
      ...wifiConfig,
      targets: wifiConfig.targets,
    },
  });

  mcuConnectionState.transport = transport;
  mcuConnectionState.wifi = wifiConfig;
  mcuConnectionState.baudRate = normalizedBaudRate;
  mcuConnectionState.usbDispatchMode = usbDispatchMode;
  mcuConnectionState.connected = false;
  mcuConnectionState.portPath = '';
  mcuConnectionState.connectedPorts = [];
  mcuConnectionState.connectedTargets = [];
  mcuConnectionState.wifiTargets = [];
  mcuConnectionState.connectedAt = null;

  if (transport === MCU_TRANSPORT_WIFI) {
    const wifiTargets = buildWifiTargets(wifiConfig);
    if (!wifiTargets.length) {
      markMcuError('Не заданы Wi-Fi узлы подключения');
      mcuRuntimeMetrics.connectionFailed += 1;
      writeMcuLog(
        'mcu.connect.rejected',
        {
          reason: 'empty-wifi-targets',
          transport,
        },
        'warn',
      );
      return {
        success: false,
        error:
          'Не заданы Wi-Fi узлы. Укажите IP/host плат в настройках подключения.',
      };
    }

    const probeResults = await Promise.all(
      wifiTargets.map(async (wifiTarget) => {
        const probeResult = await probeWifiTarget(wifiTarget);
        return {
          target: wifiTarget,
          probeResult,
        };
      }),
    );
    const successfulTargets = probeResults
      .filter((entry) => entry.probeResult.success)
      .map((entry) => entry.target);
    const failedTargets = probeResults
      .filter((entry) => !entry.probeResult.success)
      .map((entry) => ({
        target: entry.target.id,
        error:
          entry.probeResult.error || 'Не удалось связаться с узлом по Wi-Fi',
        statusCode: Number(entry.probeResult.statusCode || 0),
      }));

    if (!successfulTargets.length) {
      markMcuError(
        failedTargets[0]?.error || 'Не удалось подключиться к Wi-Fi узлам',
      );
      mcuRuntimeMetrics.connectionFailed += 1;
      writeMcuLog(
        'mcu.connect.failed',
        {
          transport,
          requestedTargets: wifiTargets.map((target) => target.id),
          failedTargets,
        },
        'error',
      );
      return {
        success: false,
        error:
          failedTargets[0]?.error || 'Не удалось подключиться к Wi-Fi узлам',
        failedTargets,
      };
    }

    mcuConnectionState.connected = true;
    mcuConnectionState.portPath = successfulTargets[0].id;
    mcuConnectionState.connectedPorts = successfulTargets.map(
      (target) => target.id,
    );
    mcuConnectionState.connectedTargets = successfulTargets.map(
      (target) => target.id,
    );
    mcuConnectionState.wifiTargets = successfulTargets;
    mcuConnectionState.baudRate = normalizedBaudRate;
    mcuConnectionState.connectedAt = new Date().toISOString();
    mcuRuntimeMetrics.connectionSuccess += 1;
    mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
    writeMcuLog('mcu.connect.success', {
      transport,
      usbDispatchMode,
      connectedTargets: mcuConnectionState.connectedTargets,
      failedTargets,
      physicalConnection: 'wifi',
      protocol: getProtocolByTransport(MCU_TRANSPORT_WIFI),
    });

    return {
      success: true,
      connectedPorts: mcuConnectionState.connectedPorts,
      connectedTargets: mcuConnectionState.connectedTargets,
      failedTargets,
      status: getMcuStatus(),
    };
  }

  if (!isValidPath(normalizedPortPath)) {
    markMcuError('Port path is required');
    mcuRuntimeMetrics.connectionFailed += 1;
    writeMcuLog(
      'mcu.connect.rejected',
      {
        reason: 'empty-port-path',
        transport,
      },
      'warn',
    );
    return { success: false, error: 'Port path is required' };
  }

  let targetPorts: string[] = [normalizedPortPath];
  let scannedPorts: SerialPortEntry[] = [];

  if (normalizedPortPath === CONNECT_ALL_USB_PORTS) {
    scannedPorts = await listWindowsSerialPorts();
    const preferredPorts = scannedPorts
      .filter(isLikelyUsbSerialPort)
      .map((portEntry) => portEntry.path);
    const fallbackPorts = scannedPorts.map((portEntry) => portEntry.path);
    targetPorts = Array.from(
      new Set(preferredPorts.length > 0 ? preferredPorts : fallbackPorts),
    );
  }

  if (!targetPorts.length) {
    markMcuError('Не найдено ни одного USB serial порта');
    mcuRuntimeMetrics.connectionFailed += 1;
    writeMcuLog(
      'mcu.connect.no-target-ports',
      {
        requested: normalizedPortPath,
        scannedPortsCount: scannedPorts.length,
        driverDiagnostics: buildDriverDiagnostics(scannedPorts),
        transport,
      },
      'warn',
    );
    return {
      success: false,
      error:
        'Не найдено ни одного USB serial порта. Подключите платы через USB и обновите список портов.',
    };
  }

  const probeResults = await mapByUsbDispatchMode({
    items: targetPorts,
    dispatchMode: usbDispatchMode,
    mapper: async (targetPortPath, portIndex) => {
      const probeResult = await probeSerialPortWindows(
        targetPortPath,
        normalizedBaudRate,
      );
      if (
        usbDispatchMode === MCU_USB_DISPATCH_SEQUENTIAL &&
        portIndex < targetPorts.length - 1
      ) {
        await sleepMs(70);
      }
      return {
        portPath: targetPortPath,
        probeResult,
      };
    },
  });
  const successfulPorts = probeResults
    .filter((probeEntry) => probeEntry.probeResult.success)
    .map((probeEntry) => probeEntry.portPath);
  const failedPorts = probeResults
    .filter((probeEntry) => !probeEntry.probeResult.success)
    .map((probeEntry) => ({
      portPath: probeEntry.portPath,
      error: probeEntry.probeResult.error || 'Не удалось открыть COM-порт',
    }));

  if (!successfulPorts.length) {
    markMcuError(
      failedPorts[0]?.error || 'Не удалось открыть выбранные USB serial порты',
    );
    mcuRuntimeMetrics.connectionFailed += 1;
    writeMcuLog(
      'mcu.connect.failed',
      {
        requested: normalizedPortPath,
        baudRate: normalizedBaudRate,
        probeResults: probeResults.map((probeEntry) => ({
          portPath: probeEntry.portPath,
          success: probeEntry.probeResult.success,
          error: probeEntry.probeResult.error || '',
          powerState: probeEntry.probeResult.success
            ? 'likely-powered-via-usb'
            : 'unknown-or-no-serial-link',
        })),
        transport,
      },
      'error',
    );
    return {
      success: false,
      error:
        failedPorts[0]?.error ||
        'Не удалось открыть выбранные USB serial порты',
      failedPorts,
    };
  }

  mcuConnectionState.connected = true;
  const [firstSuccessfulPort] = successfulPorts;
  mcuConnectionState.portPath = firstSuccessfulPort;
  mcuConnectionState.connectedPorts = successfulPorts;
  mcuConnectionState.connectedTargets = [];
  mcuConnectionState.wifiTargets = [];
  mcuConnectionState.baudRate = normalizedBaudRate;
  mcuConnectionState.connectedAt = new Date().toISOString();
  mcuRuntimeMetrics.connectionSuccess += 1;
  mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
  writeMcuLog('mcu.connect.success', {
    requested: normalizedPortPath,
    transport,
    usbDispatchMode,
    baudRate: normalizedBaudRate,
    connectedPorts: successfulPorts,
    failedPorts,
    probeResults: probeResults.map((probeEntry) => ({
      portPath: probeEntry.portPath,
      success: probeEntry.probeResult.success,
      error: probeEntry.probeResult.error || '',
      powerState: probeEntry.probeResult.success
        ? 'likely-powered-via-usb'
        : 'unknown-or-no-serial-link',
    })),
    driverDiagnostics: buildDriverDiagnostics(scannedPorts),
    physicalConnection: 'usb',
  });

  return {
    success: true,
    connectedPorts: successfulPorts,
    connectedTargets: [],
    failedPorts,
    status: getMcuStatus(),
  };
});

const pickCompiledRowForTarget = ({
  rows,
  targetIndex,
  targetsCount,
}: {
  rows: CompiledFrameRow[];
  targetIndex: number;
  targetsCount: number;
}) => {
  if (!rows.length) {
    return null;
  }
  if (rows.length === 1) {
    return rows[0];
  }
  if (targetsCount === rows.length) {
    return rows[targetIndex];
  }
  if (targetsCount <= 1) {
    return rows[0];
  }
  return rows[targetIndex % rows.length];
};

const buildTestLedFrameRow = ({
  colorHex,
  frameMs,
}: {
  colorHex: string;
  frameMs: number;
}): CompiledFrameRow => {
  const channelLedCounts: Record<string, number> = {};
  MCU_CHANNEL_IDS.forEach((channelId) => {
    channelLedCounts[channelId] = 10;
  });

  const frame: Record<string, string[]> = {};
  Object.entries(channelLedCounts).forEach(([channelId, ledCount]) => {
    frame[channelId] = Array.from({ length: ledCount }, () => colorHex);
  });

  return {
    rowId: 'test-led',
    costumePath: '',
    frameMs,
    totalDurationMs: frameMs,
    channelLedCounts,
    frames: [frame],
    warnings: [],
  };
};

const buildFrameStreamLinesByProtocol = ({
  protocolMode,
  compiledRow,
  mode,
}: {
  protocolMode: McuProtocolMode;
  compiledRow: CompiledFrameRow;
  mode: string;
}) => {
  if (protocolMode === MCU_PROTOCOL_RAW_RGB) {
    return buildRawRgbFrameStreamLines({
      compiledRow,
      mode,
    });
  }

  return buildJsonFrameStreamLines({
    compiledRow,
    mode,
  });
};

const sendBlackoutToConnectedMcu = async ({
  transport,
  usbDispatchMode,
}: {
  transport: McuTransportMode;
  usbDispatchMode: McuUsbDispatchMode;
}) => {
  const payloadText = JSON.stringify({
    protocolVersion: 1,
    protocolMode: MCU_PROTOCOL_JSON_FRAMES,
    type: 'test-led',
    color: '000000',
    brightnessPercent: 100,
  });

  if (transport === MCU_TRANSPORT_WIFI) {
    const targetWifiNodes =
      mcuConnectionState.wifiTargets.length > 0
        ? mcuConnectionState.wifiTargets
        : buildWifiTargets(mcuConnectionState.wifi);
    if (!targetWifiNodes.length) {
      return {
        sentPorts: [] as string[],
        failedPorts: [] as { portPath: string; error: string }[],
      };
    }

    const wifiResults = await Promise.all(
      targetWifiNodes.map(async (targetNode) => {
        const transferResult = await transmitPayloadToWifiTarget({
          target: targetNode,
          payloadText,
        });
        return {
          portPath: targetNode.id,
          transferResult,
        };
      }),
    );

    return {
      sentPorts: wifiResults
        .filter((entry) => entry.transferResult.success)
        .map((entry) => entry.portPath),
      failedPorts: wifiResults
        .filter((entry) => !entry.transferResult.success)
        .map((entry) => ({
          portPath: entry.portPath,
          error: entry.transferResult.error || 'Не удалось отправить blackout',
        })),
    };
  }

  const targetPorts = Array.from(
    new Set(
      mcuConnectionState.connectedPorts.length > 0
        ? mcuConnectionState.connectedPorts
        : [mcuConnectionState.portPath].filter((portPath) =>
            isValidPath(portPath),
          ),
    ),
  );
  if (!targetPorts.length) {
    return {
      sentPorts: [] as string[],
      failedPorts: [] as { portPath: string; error: string }[],
    };
  }

  const serialResults = await mapByUsbDispatchMode({
    items: targetPorts,
    dispatchMode: usbDispatchMode,
    mapper: async (targetPortPath, targetIndex) => {
      const transferResult = await transmitPayloadToSerialWindows({
        portPath: targetPortPath,
        baudRate: mcuConnectionState.baudRate,
        payloadText,
      });
      if (
        usbDispatchMode === MCU_USB_DISPATCH_SEQUENTIAL &&
        targetIndex < targetPorts.length - 1
      ) {
        await sleepMs(60);
      }
      return {
        portPath: targetPortPath,
        transferResult,
      };
    },
  });

  return {
    sentPorts: serialResults
      .filter((entry) => entry.transferResult.success)
      .map((entry) => entry.portPath),
    failedPorts: serialResults
      .filter((entry) => !entry.transferResult.success)
      .map((entry) => ({
        portPath: entry.portPath,
        error: entry.transferResult.error || 'Не удалось отправить blackout',
      })),
  };
};

ipcMain.handle('mcu:disconnect', async () => {
  const previousStatus = getMcuStatus();
  mcuConnectionState.connected = false;
  mcuConnectionState.portPath = '';
  mcuConnectionState.connectedPorts = [];
  mcuConnectionState.connectedTargets = [];
  mcuConnectionState.wifiTargets = [];
  mcuConnectionState.baudRate = DEFAULT_MCU_BAUD_RATE;
  mcuConnectionState.connectedAt = null;
  mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
  writeMcuLog('mcu.disconnect', {
    previousStatus,
  });

  return {
    success: true,
    status: getMcuStatus(),
  };
});

ipcMain.handle('mcu:stop-scenario', async () => {
  const transport = normalizeMcuTransportMode(mcuConnectionState.transport);
  const usbDispatchMode = normalizeMcuUsbDispatchMode(
    mcuConnectionState.usbDispatchMode,
  );
  requestMcuSendCancel('stop-scenario');
  mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
  writeMcuLog('mcu.stop.request', {
    transport,
    usbDispatchMode,
    connected: mcuConnectionState.connected,
    activeJobId: mcuSendControl.activeJobId,
  });

  if (!mcuConnectionState.connected) {
    return {
      success: true,
      sentPorts: [],
      failedPorts: [],
      status: getMcuStatus(),
    };
  }

  try {
    const stopResult = await sendBlackoutToConnectedMcu({
      transport,
      usbDispatchMode,
    });
    const hasFailures = stopResult.failedPorts.length > 0;
    writeMcuLog(
      hasFailures ? 'mcu.stop.partial' : 'mcu.stop.success',
      {
        transport,
        sentPorts: stopResult.sentPorts,
        failedPorts: stopResult.failedPorts,
      },
      hasFailures ? 'warn' : 'info',
    );

    return {
      success: !hasFailures,
      sentPorts: stopResult.sentPorts,
      failedPorts: stopResult.failedPorts,
      status: getMcuStatus(),
      error: hasFailures
        ? 'Не все устройства подтвердили остановку'
        : undefined,
    };
  } catch (error: any) {
    const errorMessage = String(
      error?.message || error || 'Не удалось остановить воспроизведение',
    );
    writeMcuLog(
      'mcu.stop.error',
      {
        transport,
        error: errorMessage,
      },
      'error',
    );
    return {
      success: false,
      error: errorMessage,
      status: getMcuStatus(),
    };
  }
});

ipcMain.handle(
  'mcu:send-scenario',
  async (event, { scenarioData, mode, deviceConfig }) => {
    const sendJobId = startMcuSendJob();
    const normalizedMode = isValidPath(mode) ? mode : 'upload';
    const requestedTransport = normalizeMcuTransportMode(
      deviceConfig?.transport || mcuConnectionState.transport,
    );
    const activeTransport = mcuConnectionState.connected
      ? normalizeMcuTransportMode(mcuConnectionState.transport)
      : requestedTransport;
    const normalizedWifiConfig = normalizeWifiConfig(deviceConfig?.wifi);
    const requireSerialAck = Boolean(deviceConfig?.requireSerialAck ?? false);
    const normalizedDeviceConfig = normalizeMcuDeviceConfig(deviceConfig);
    const usbDispatchMode = normalizeMcuUsbDispatchMode(
      deviceConfig?.usbDispatchMode || mcuConnectionState.usbDispatchMode,
    );
    const requestedProtocolMode = normalizeMcuProtocolMode(
      deviceConfig?.protocolMode || normalizedDeviceConfig.protocolMode,
    );
    const protocolMode =
      activeTransport === MCU_TRANSPORT_WIFI
        ? MCU_PROTOCOL_JSON_FRAMES
        : requestedProtocolMode;
    mcuConnectionState.usbDispatchMode = usbDispatchMode;

    mcuRuntimeMetrics.sendAttempts += 1;
    mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
    writeMcuLog('mcu.send.request', {
      sendJobId,
      mode: normalizedMode,
      transport: activeTransport,
      requestedProtocolMode,
      protocolMode,
      usbDispatchMode,
      ledBrightnessPercent: normalizeLedBrightnessPercent(
        normalizedDeviceConfig.ledBrightnessPercent,
        DEFAULT_LED_BRIGHTNESS_PERCENT,
      ),
      rows: Array.isArray(scenarioData) ? scenarioData.length : -1,
      connectedPorts: mcuConnectionState.connectedPorts,
      connectedTargets: mcuConnectionState.connectedTargets,
      baudRate: mcuConnectionState.baudRate,
      wifiConfig: normalizedWifiConfig,
      requireSerialAck,
    });

    if (
      activeTransport === MCU_TRANSPORT_WIFI &&
      requestedProtocolMode !== protocolMode
    ) {
      writeMcuLog('mcu.send.protocol.coerced', {
        transport: activeTransport,
        requestedProtocolMode,
        protocolMode,
        reason: 'Для Wi-Fi поддерживается только JSON-протокол',
      });
    }

    if (!mcuConnectionState.connected) {
      markMcuError('МК не подключен');
      mcuRuntimeMetrics.sendFailed += 1;
      writeMcuLog(
        'mcu.send.rejected',
        {
          reason: 'mcu-not-connected',
        },
        'warn',
      );
      return {
        success: false,
        error: 'МК не подключен',
      };
    }

    if (!Array.isArray(scenarioData)) {
      markMcuError('Scenario data must be an array');
      mcuRuntimeMetrics.sendFailed += 1;
      writeMcuLog(
        'mcu.send.rejected',
        {
          reason: 'invalid-scenario-payload',
        },
        'warn',
      );
      return {
        success: false,
        error: 'Сценарий должен быть массивом',
      };
    }

    try {
      throwIfMcuSendJobAborted(sendJobId);
      ensureDataDirectories();
      ensureDirectory(APP_DATA_DIRS.deviceOutbox);
      const protocol = getProtocolByTransport(activeTransport);
      const compiledScenario = compileScenarioRowsToFrames({
        scenarioData,
        frameMs: LED_FRAME_MS,
      });
      const ledBrightnessPercent = normalizeLedBrightnessPercent(
        normalizedDeviceConfig.ledBrightnessPercent,
        DEFAULT_LED_BRIGHTNESS_PERCENT,
      );
      let compiledRows =
        activeTransport === MCU_TRANSPORT_WIFI
          ? compiledScenario.rows
          : applyBrightnessToCompiledRows({
              rows: compiledScenario.rows,
              brightnessPercent: ledBrightnessPercent,
            });
      const compilationWarnings = [...compiledScenario.warnings];
      const shouldEnforceWemosFixedLedCount =
        normalizedDeviceConfig.boardProfile === WEMOS_BOARD_PROFILE;
      if (shouldEnforceWemosFixedLedCount) {
        const hasNonFixedCounts = compiledRows.some((rowEntry) =>
          MCU_CHANNEL_IDS.some(
            (channelId) =>
              resolvePositiveInteger(
                rowEntry.channelLedCounts[channelId],
                0,
                0,
              ) !== 10,
          ),
        );
        if (hasNonFixedCounts) {
          compilationWarnings.push(
            'Для профиля Wemos применена фиксированная длина 10 LED на каждый канал (D8, D7, D6, D5, D1).',
          );
        }
        compiledRows = enforceWemosFixedLedCount({
          rows: compiledRows,
          fixedLedCount: 10,
        });
      }
      if (!compiledScenario.rows.length) {
        const compileError =
          compilationWarnings[0] ||
          'Не удалось скомпилировать сценарий в кадры LED';
        markMcuError(compileError);
        mcuRuntimeMetrics.sendFailed += 1;
        writeMcuLog(
          'mcu.send.compile-failed',
          {
            mode: normalizedMode,
            transport: activeTransport,
            protocolMode,
            rows: Array.isArray(scenarioData) ? scenarioData.length : -1,
            warnings: compilationWarnings,
          },
          'error',
        );
        return {
          success: false,
          error: compileError,
          warnings: compilationWarnings,
          transport: activeTransport,
          status: getMcuStatus(),
        };
      }

      let transmissionResults: {
        portPath: string;
        transferResult: McuTransferResult;
        rowId: string;
        payloadBytesEstimate: number;
      }[] = [];
      if (activeTransport === MCU_TRANSPORT_WIFI) {
        const targetWifiNodes =
          mcuConnectionState.wifiTargets.length > 0
            ? mcuConnectionState.wifiTargets
            : buildWifiTargets(normalizedWifiConfig);
        if (!targetWifiNodes.length) {
          markMcuError('Нет активных Wi-Fi узлов для отправки');
          mcuRuntimeMetrics.sendFailed += 1;
          writeMcuLog(
            'mcu.send.no-target-ports',
            {
              mode: normalizedMode,
              transport: activeTransport,
            },
            'warn',
          );
          return {
            success: false,
            error:
              'Нет активных Wi-Fi узлов. Выполните подключение к устройствам заново.',
            transport: activeTransport,
            status: getMcuStatus(),
          };
        }
        const invalidWifiResults: {
          portPath: string;
          transferResult: McuTransferResult;
          rowId: string;
          payloadBytesEstimate: number;
        }[] = [];
        const validWifiPlans: Array<{
          target: McuWifiTarget;
          rowId: string;
          payloads: string[];
          payloadBytesEstimate: number;
        }> = [];

        targetWifiNodes.forEach((target, targetIndex) => {
          const targetRow = pickCompiledRowForTarget({
            rows: compiledRows,
            targetIndex,
            targetsCount: targetWifiNodes.length,
          });
          if (!targetRow) {
            invalidWifiResults.push({
              portPath: target.id,
              rowId: '',
              payloadBytesEstimate: 0,
              transferResult: {
                success: false,
                error: 'Не удалось подобрать строку сценария для Wi-Fi узла',
              },
            });
            return;
          }

          const payloads = buildWifiFrameStreamPayloads({
            compiledRow: targetRow,
            mode: normalizedMode,
            protocolMode,
            brightnessPercent: ledBrightnessPercent,
          });
          validWifiPlans.push({
            target,
            rowId: targetRow.rowId,
            payloads,
            payloadBytesEstimate: payloads.reduce(
              (sumBytes, payloadText) =>
                sumBytes + Buffer.byteLength(payloadText, 'utf8'),
              0,
            ),
          });
        });

        let streamedWifiResults: {
          portPath: string;
          transferResult: McuTransferResult;
          rowId: string;
          payloadBytesEstimate: number;
        }[] = [];

        if (normalizedMode === 'play' && validWifiPlans.length > 0) {
          const syncedTransferResults =
            await transmitSynchronizedPlayStreamToWifiTargets({
              plans: validWifiPlans.map((plan) => ({
                target: plan.target,
                payloads: plan.payloads,
              })),
              frameMs: resolvePositiveInteger(
                compiledScenario.frameMs,
                LED_FRAME_MS,
              ),
              sendJobId,
            });

          streamedWifiResults = validWifiPlans.map((plan) => ({
            portPath: plan.target.id,
            rowId: plan.rowId,
            payloadBytesEstimate: plan.payloadBytesEstimate,
            transferResult: syncedTransferResults.get(plan.target.id) || {
              success: false,
              error: 'Не удалось синхронно отправить поток кадров по Wi-Fi',
            },
          }));
        } else {
          streamedWifiResults = await Promise.all(
            validWifiPlans.map(async (plan) => {
              throwIfMcuSendJobAborted(sendJobId);
              const transferResult = await transmitJsonStreamToWifiTarget({
                target: plan.target,
                payloads: plan.payloads,
                interPayloadDelayMs: 2,
                sendJobId,
              });
              return {
                portPath: plan.target.id,
                rowId: plan.rowId,
                payloadBytesEstimate: plan.payloadBytesEstimate,
                transferResult,
              };
            }),
          );
        }

        transmissionResults = [...invalidWifiResults, ...streamedWifiResults];
      } else {
        const targetPorts = Array.from(
          new Set(
            mcuConnectionState.connectedPorts.length > 0
              ? mcuConnectionState.connectedPorts
              : [mcuConnectionState.portPath].filter((port) =>
                  isValidPath(port),
                ),
          ),
        );
        if (!targetPorts.length) {
          markMcuError('Нет активных USB serial портов');
          mcuRuntimeMetrics.sendFailed += 1;
          writeMcuLog(
            'mcu.send.no-target-ports',
            {
              mode: normalizedMode,
              transport: activeTransport,
            },
            'warn',
          );
          return {
            success: false,
            error:
              'Нет активных USB serial портов. Выполните подключение к платам заново.',
            transport: activeTransport,
            status: getMcuStatus(),
          };
        }

        const interLineDelayMs =
          normalizedMode === 'play' ? compiledScenario.frameMs : 0;
        transmissionResults = await mapByUsbDispatchMode({
          items: targetPorts,
          dispatchMode: usbDispatchMode,
          mapper: async (targetPortPath, targetIndex) => {
            throwIfMcuSendJobAborted(sendJobId);
            const targetRow = pickCompiledRowForTarget({
              rows: compiledRows,
              targetIndex,
              targetsCount: targetPorts.length,
            });
            if (!targetRow) {
              return {
                portPath: targetPortPath,
                rowId: '',
                payloadBytesEstimate: 0,
                transferResult: {
                  success: false,
                  error: 'Не удалось подобрать строку сценария для COM-порта',
                },
              };
            }

            const lines = buildFrameStreamLinesByProtocol({
              protocolMode,
              compiledRow: targetRow,
              mode: normalizedMode,
            });
            const transferResult = await transmitLineStreamToSerialWindows({
              portPath: targetPortPath,
              baudRate: mcuConnectionState.baudRate,
              lines,
              interLineDelayMs,
            });
            const payloadBytesEstimate = Buffer.byteLength(
              lines.join('\n'),
              'utf8',
            );
            if (
              usbDispatchMode === MCU_USB_DISPATCH_SEQUENTIAL &&
              targetIndex < targetPorts.length - 1
            ) {
              throwIfMcuSendJobAborted(sendJobId);
              await sleepMs(60);
            }

            return {
              portPath: targetPortPath,
              rowId: targetRow.rowId,
              payloadBytesEstimate,
              transferResult,
            };
          },
        });
      }

      const sentPorts: {
        portPath: string;
        bytesWritten: number;
        response: string;
      }[] = transmissionResults
        .filter((entry) => entry.transferResult.success)
        .map((entry) => ({
          portPath: entry.portPath,
          bytesWritten:
            entry.transferResult.bytesWritten || entry.payloadBytesEstimate,
          response: entry.transferResult.response || '',
        }));
      const failedPorts: { portPath: string; error: string }[] =
        transmissionResults
          .filter((entry) => !entry.transferResult.success)
          .map((entry) => ({
            portPath: entry.portPath,
            error:
              entry.transferResult.error ||
              'Не удалось отправить данные в целевое устройство',
          }));
      if (!sentPorts.length) {
        markMcuError(
          failedPorts[0]?.error ||
            'Не удалось отправить данные ни на одну плату',
        );
        mcuRuntimeMetrics.sendFailed += 1;
        writeMcuLog(
          'mcu.send.failed',
          {
            mode: normalizedMode,
            transport: activeTransport,
            protocolMode,
            targetPorts: transmissionResults.map((entry) => entry.portPath),
            failedPorts,
            rows: compiledRows.map((row) => ({
              rowId: row.rowId,
              frames: row.frames.length,
            })),
            warnings: compilationWarnings,
            dataTransmitted: false,
            dataReceivedFromMcu: false,
            powerState:
              activeTransport === MCU_TRANSPORT_WIFI
                ? 'unknown-or-no-network-link'
                : 'unknown-or-no-serial-link',
          },
          'error',
        );
        return {
          success: false,
          error:
            failedPorts[0]?.error ||
            'Не удалось отправить данные ни на одну плату',
          transport: activeTransport,
          status: getMcuStatus(),
          failedPorts,
        };
      }

      const ackReceivedPorts = sentPorts
        .filter((sentPort) =>
          hasPositiveMcuResponse(sentPort.response, normalizedMode),
        )
        .map((sentPort) => sentPort.portPath);
      const ackMissingPorts = sentPorts
        .filter(
          (sentPort) =>
            !hasPositiveMcuResponse(sentPort.response, normalizedMode),
        )
        .map((sentPort) => sentPort.portPath);
      if (
        activeTransport === MCU_TRANSPORT_SERIAL &&
        requireSerialAck &&
        ackMissingPorts.length > 0
      ) {
        const ackErrorMessage =
          ackReceivedPorts.length > 0
            ? `Нет ACK от части плат: ${ackMissingPorts.join(', ')}`
            : 'МК не подтвердил прием данных (нет ACK). Возможно прошивка на плате не поддерживает протокол приложения.';
        markMcuError(ackErrorMessage);
        mcuRuntimeMetrics.sendFailed += 1;
        writeMcuLog(
          'mcu.send.no-ack',
          {
            mode: normalizedMode,
            transport: activeTransport,
            protocolMode,
            usbDispatchMode,
            requireSerialAck,
            sentPorts: sentPorts.map((sentPort) => sentPort.portPath),
            ackReceivedPorts,
            ackMissingPorts,
            responsePreviewByPort: sentPorts.map((sentPort) => ({
              portPath: sentPort.portPath,
              responsePreview: String(sentPort.response || '').slice(0, 180),
            })),
            hint: 'Проверьте прошивку МК и обработку JSONL протокола',
          },
          'error',
        );

        const deviceResponse = sentPorts
          .map((sentPort) =>
            normalizeMcuResponseText(sentPort.response)
              ? `${sentPort.portPath}: ${normalizeMcuResponseText(sentPort.response).slice(0, 220)}`
              : '',
          )
          .filter((line) => isValidPath(line))
          .join('\n');

        return {
          success: false,
          error: ackErrorMessage,
          transport: activeTransport,
          status: getMcuStatus(),
          sentPorts: sentPorts.map((sentPort) => sentPort.portPath),
          ackReceivedPorts,
          ackMissingPorts,
          deviceResponse,
          failedPorts,
        };
      }

      const auditFilePath = pathlib.join(
        APP_DATA_DIRS.deviceOutbox,
        `mcu_sent_${Date.now()}.json`,
      );
      const sentRowsByPort = transmissionResults.map((entry) => ({
        portPath: entry.portPath,
        rowId: entry.rowId,
        success: entry.transferResult.success,
      }));
      fs.writeFileSync(
        auditFilePath,
        JSON.stringify(
          {
            protocolVersion: 1,
            createdAt: new Date().toISOString(),
            mode: normalizedMode,
            transport: activeTransport,
            protocolMode,
            connection: getMcuStatus(),
            deviceConfig: {
              ...normalizedDeviceConfig,
              protocolMode,
              transport: activeTransport,
              wifi: normalizedWifiConfig,
              requireSerialAck,
            },
            protocol,
            scenario: scenarioData,
            compiled: {
              frameMs: compiledScenario.frameMs,
              fps: compiledScenario.fps,
              ledBrightnessPercent,
              rows: compiledRows.map((row) => ({
                rowId: row.rowId,
                costumePath: row.costumePath,
                totalDurationMs: row.totalDurationMs,
                totalFrames: row.frames.length,
                channelLedCounts: row.channelLedCounts,
              })),
              warnings: compilationWarnings,
            },
            transmission: {
              transport: activeTransport,
              protocolMode,
              usbDispatchMode,
              sentRowsByPort,
              sentPorts,
              failedPorts,
            },
          },
          null,
          2,
        ),
        'utf8',
      );

      const totalSentBytes = sentPorts.reduce(
        (bytesSum, sentPort) => bytesSum + sentPort.bytesWritten,
        0,
      );
      const responsesReceived = sentPorts.filter((sentPort) =>
        isValidPath(sentPort.response),
      );
      mcuRuntimeMetrics.sendSuccess += 1;
      mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
      writeMcuLog('mcu.send.success', {
        mode: normalizedMode,
        transport: activeTransport,
        protocolMode,
        usbDispatchMode,
        requireSerialAck,
        frameMs: compiledScenario.frameMs,
        fps: compiledScenario.fps,
        ledBrightnessPercent,
        compiledRows: compiledRows.map((row) => ({
          rowId: row.rowId,
          totalFrames: row.frames.length,
          totalDurationMs: row.totalDurationMs,
          channelLedCounts: row.channelLedCounts,
          sampleFrameChannelLengths: MCU_CHANNEL_IDS.reduce(
            (accumulator, channelId) => ({
              ...accumulator,
              [channelId]: Array.isArray(row.frames?.[0]?.[channelId])
                ? row.frames[0][channelId].length
                : 0,
            }),
            {},
          ),
          sampleFrameNonBlackCounts: MCU_CHANNEL_IDS.reduce(
            (accumulator, channelId) => {
              const channelColors = Array.isArray(row.frames?.[0]?.[channelId])
                ? row.frames[0][channelId]
                : [];
              return {
                ...accumulator,
                [channelId]: channelColors.filter(
                  (colorToken) =>
                    normalizeHexColorToken(colorToken, '000000') !== '000000',
                ).length,
              };
            },
            {},
          ),
          sampleFrameColorPreview: MCU_CHANNEL_IDS.reduce(
            (accumulator, channelId) => ({
              ...accumulator,
              [channelId]: Array.isArray(row.frames?.[0]?.[channelId])
                ? row.frames[0][channelId].slice(0, 10)
                : [],
            }),
            {},
          ),
        })),
        warnings: compilationWarnings,
        sentPorts: sentPorts.map((sentPort) => ({
          portPath: sentPort.portPath,
          bytesWritten: sentPort.bytesWritten,
          responsePreview: sentPort.response.slice(0, 240),
          responsePresent: isValidPath(sentPort.response),
          ackDetected: hasPositiveMcuResponse(
            sentPort.response,
            normalizedMode,
          ),
          powerState:
            activeTransport === MCU_TRANSPORT_WIFI
              ? 'network-link-active'
              : 'likely-powered-via-usb',
        })),
        failedPorts,
        ackReceivedPorts,
        ackMissingPorts,
        dataTransmitted: true,
        dataReceivedFromMcu: responsesReceived.length > 0,
        responsePorts: responsesReceived.map((entry) => entry.portPath),
        totalSentBytes,
        protocol: protocol.name,
        auditFilePath,
        connectionType:
          activeTransport === MCU_TRANSPORT_WIFI ? 'wifi-http' : 'usb-serial',
      });
      const serialNoResponseWarning =
        activeTransport === MCU_TRANSPORT_SERIAL &&
        responsesReceived.length === 0
          ? 'Данные записаны в COM-порт, но ответ от прошивки не получен. Проверьте поддержку протокола приложения в прошивке и питание устройства.'
          : '';
      const wifiFirmwareBuildWarning = (() => {
        if (activeTransport !== MCU_TRANSPORT_WIFI) {
          return '';
        }
        const parsedResponses = sentPorts
          .map((sentPort) => tryParseJsonText(sentPort.response))
          .filter(
            (responseJson) =>
              Boolean(responseJson) && typeof responseJson === 'object',
          );
        if (!parsedResponses.length) {
          return '';
        }
        const hasFirmwareBuild = parsedResponses.some((responseJson) =>
          isValidPath((responseJson as any)?.firmwareBuild),
        );
        if (hasFirmwareBuild) {
          return '';
        }
        return 'Ответ МК не содержит firmwareBuild. Возможно залита устаревшая версия прошивки, не соответствующая текущему приложению.';
      })();
      const compileWarningsPreview =
        compilationWarnings.length > 0
          ? `Предупреждения компиляции:\n${compilationWarnings.slice(0, 5).join('\n')}`
          : '';
      const combinedWarning = [
        serialNoResponseWarning,
        wifiFirmwareBuildWarning,
        compileWarningsPreview,
      ]
        .filter((warning) => isValidPath(warning))
        .join('\n');

      return {
        success: true,
        portPath: sentPorts[0].portPath,
        sentBytes: totalSentBytes,
        deviceResponse: sentPorts
          .map((sentPort) => sentPort.response)
          .filter((responseText) => isValidPath(responseText))
          .join('\n'),
        sentPorts: sentPorts.map((sentPort) => sentPort.portPath),
        failedPorts,
        ackReceivedPorts,
        ackMissingPorts,
        responsePorts: responsesReceived.map((entry) => entry.portPath),
        warning: combinedWarning,
        warnings: compilationWarnings,
        auditFilePath,
        transport: activeTransport,
        protocolMode,
        usbDispatchMode,
        rows: scenarioData.length,
        deviceConfig: {
          ...normalizedDeviceConfig,
          protocolMode,
          transport: activeTransport,
          wifi: normalizedWifiConfig,
        },
        status: getMcuStatus(),
      };
    } catch (error: any) {
      if (
        String(error?.code || '') === MCU_SEND_ABORT_ERROR_CODE ||
        String(error?.message || '') === MCU_SEND_ABORT_ERROR_CODE
      ) {
        mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
        writeMcuLog(
          'mcu.send.cancelled',
          {
            sendJobId,
            mode: normalizedMode,
            transport: activeTransport,
            protocolMode,
            cancelReason: mcuSendControl.cancelReason,
          },
          'warn',
        );
        return {
          success: false,
          cancelled: true,
          error: 'Воспроизведение остановлено пользователем',
          transport: activeTransport,
          status: getMcuStatus(),
        };
      }

      const errorMessage = error?.message || 'Не удалось передать данные на МК';
      markMcuError(String(errorMessage));
      mcuRuntimeMetrics.sendFailed += 1;
      writeMcuLog(
        'mcu.send.error',
        {
          error: String(errorMessage),
        },
        'error',
      );
      return {
        success: false,
        error: errorMessage,
      };
    }
  },
);

ipcMain.handle('mcu:test-led', async (event, { color, deviceConfig }) => {
  const requestedTransport = normalizeMcuTransportMode(
    deviceConfig?.transport || mcuConnectionState.transport,
  );
  const activeTransport = mcuConnectionState.connected
    ? normalizeMcuTransportMode(mcuConnectionState.transport)
    : requestedTransport;
  const normalizedWifiConfig = normalizeWifiConfig(deviceConfig?.wifi);
  const normalizedDeviceConfig = normalizeMcuDeviceConfig(deviceConfig);
  const usbDispatchMode = normalizeMcuUsbDispatchMode(
    deviceConfig?.usbDispatchMode || mcuConnectionState.usbDispatchMode,
  );
  const requestedProtocolMode = normalizeMcuProtocolMode(
    deviceConfig?.protocolMode || normalizedDeviceConfig.protocolMode,
  );
  const protocolMode =
    activeTransport === MCU_TRANSPORT_WIFI
      ? MCU_PROTOCOL_JSON_FRAMES
      : requestedProtocolMode;
  mcuConnectionState.usbDispatchMode = usbDispatchMode;
  const ledBrightnessPercent = normalizeLedBrightnessPercent(
    normalizedDeviceConfig.ledBrightnessPercent,
    DEFAULT_LED_BRIGHTNESS_PERCENT,
  );
  const testColorHex = normalizeHexColorToken(
    color,
    normalizedDeviceConfig.testLedColor,
  );
  const appliedTestColorHex = scaleHexColorByBrightness(
    testColorHex,
    ledBrightnessPercent,
  );
  const outboundTestColorHex =
    activeTransport === MCU_TRANSPORT_WIFI ? testColorHex : appliedTestColorHex;

  writeMcuLog('mcu.test-led.request', {
    transport: activeTransport,
    requestedProtocolMode,
    protocolMode,
    usbDispatchMode,
    color: testColorHex,
    appliedColor: outboundTestColorHex,
    ledBrightnessPercent,
    wifiRepeatCount:
      activeTransport === MCU_TRANSPORT_WIFI ? WIFI_TEST_LED_REPEAT_COUNT : 1,
    wifiRepeatDelayMs:
      activeTransport === MCU_TRANSPORT_WIFI
        ? WIFI_TEST_LED_REPEAT_DELAY_MS
        : 0,
  });

  if (
    activeTransport === MCU_TRANSPORT_WIFI &&
    requestedProtocolMode !== protocolMode
  ) {
    writeMcuLog('mcu.test-led.protocol.coerced', {
      transport: activeTransport,
      requestedProtocolMode,
      protocolMode,
      reason: 'Для Wi-Fi поддерживается только JSON-протокол',
    });
  }

  if (!mcuConnectionState.connected) {
    return {
      success: false,
      error: 'МК не подключен',
    };
  }

  const compiledRow = buildTestLedFrameRow({
    colorHex: outboundTestColorHex,
    frameMs: LED_FRAME_MS,
  });

  let transmissionResults: {
    portPath: string;
    transferResult: McuTransferResult;
    payloadBytesEstimate: number;
  }[] = [];

  if (activeTransport === MCU_TRANSPORT_WIFI) {
    const targetWifiNodes =
      mcuConnectionState.wifiTargets.length > 0
        ? mcuConnectionState.wifiTargets
        : buildWifiTargets(normalizedWifiConfig);
    if (!targetWifiNodes.length) {
      return {
        success: false,
        error: 'Нет активных Wi-Fi узлов',
      };
    }

    transmissionResults = await Promise.all(
      targetWifiNodes.map(async (targetNode) => {
        const payload = {
          protocolVersion: 1,
          protocolMode,
          type: 'test-led',
          // В Wi-Fi тесте отправляем минимальный payload без кадров,
          // чтобы изолировать диагностику цвета от JSON-парсинга frame/channels.
          brightnessPercent: ledBrightnessPercent,
          color: outboundTestColorHex,
        };
        const payloadText = JSON.stringify(payload);
        const repeatIndexes = Array.from(
          { length: WIFI_TEST_LED_REPEAT_COUNT },
          (_, index) => index,
        );
        // Повторяем тестовый пакет, чтобы устранить редкие неполные обновления
        // первого кадра при работе FastLED одновременно с Wi-Fi стеком ESP8266.
        const repeatResults = await mapSequential(
          repeatIndexes,
          async (_index, attempt) => {
            const nextResult = await transmitPayloadToWifiTarget({
              target: targetNode,
              payloadText,
            });
            if (attempt < repeatIndexes.length - 1) {
              await sleepMs(WIFI_TEST_LED_REPEAT_DELAY_MS);
            }
            return nextResult;
          },
        );
        const transferResult = repeatResults[repeatResults.length - 1] ?? {
          success: false,
          error: 'Не удалось отправить тест LED по Wi-Fi',
        };
        return {
          portPath: targetNode.id,
          transferResult,
          payloadBytesEstimate: Buffer.byteLength(payloadText, 'utf8'),
        };
      }),
    );
  } else {
    const targetPorts = Array.from(
      new Set(
        mcuConnectionState.connectedPorts.length > 0
          ? mcuConnectionState.connectedPorts
          : [mcuConnectionState.portPath].filter((portPath) =>
              isValidPath(portPath),
            ),
      ),
    );
    if (!targetPorts.length) {
      return {
        success: false,
        error: 'Нет активных COM-портов',
      };
    }

    transmissionResults = await mapByUsbDispatchMode({
      items: targetPorts,
      dispatchMode: usbDispatchMode,
      mapper: async (targetPortPath, targetIndex) => {
        if (protocolMode === MCU_PROTOCOL_JSON_FRAMES) {
          const payload = {
            protocolVersion: 1,
            protocolMode,
            type: 'test-led',
            frameMs: compiledRow.frameMs,
            brightnessPercent: ledBrightnessPercent,
            channelLedCounts: compiledRow.channelLedCounts,
            channels: compiledRow.frames[0],
            frame: compiledRow.frames[0],
            color: outboundTestColorHex,
          };
          const payloadText = JSON.stringify(payload);
          const transferResult = await transmitPayloadToSerialWindows({
            portPath: targetPortPath,
            baudRate: mcuConnectionState.baudRate,
            payloadText,
          });
          if (
            usbDispatchMode === MCU_USB_DISPATCH_SEQUENTIAL &&
            targetIndex < targetPorts.length - 1
          ) {
            await sleepMs(60);
          }
          return {
            portPath: targetPortPath,
            transferResult,
            payloadBytesEstimate: Buffer.byteLength(payloadText, 'utf8'),
          };
        }

        const lines = buildFrameStreamLinesByProtocol({
          protocolMode,
          compiledRow,
          mode: 'test',
        });
        const transferResult = await transmitLineStreamToSerialWindows({
          portPath: targetPortPath,
          baudRate: mcuConnectionState.baudRate,
          lines,
          interLineDelayMs: 0,
        });
        if (
          usbDispatchMode === MCU_USB_DISPATCH_SEQUENTIAL &&
          targetIndex < targetPorts.length - 1
        ) {
          await sleepMs(60);
        }
        return {
          portPath: targetPortPath,
          transferResult,
          payloadBytesEstimate: Buffer.byteLength(lines.join('\n'), 'utf8'),
        };
      },
    });
  }

  const sentPorts = transmissionResults
    .filter((entry) => entry.transferResult.success)
    .map((entry) => ({
      portPath: entry.portPath,
      bytesWritten:
        entry.transferResult.bytesWritten || entry.payloadBytesEstimate,
      response: entry.transferResult.response || '',
    }));
  const failedPorts = transmissionResults
    .filter((entry) => !entry.transferResult.success)
    .map((entry) => ({
      portPath: entry.portPath,
      error: entry.transferResult.error || 'Не удалось отправить тест LED',
    }));

  if (!sentPorts.length) {
    const errorMessage =
      failedPorts[0]?.error || 'Не удалось отправить тест LED ни на одну плату';
    markMcuError(errorMessage);
    writeMcuLog(
      'mcu.test-led.failed',
      {
        transport: activeTransport,
        protocolMode,
        usbDispatchMode,
        color: testColorHex,
        appliedColor: outboundTestColorHex,
        ledBrightnessPercent,
        failedPorts,
      },
      'error',
    );
    return {
      success: false,
      error: errorMessage,
      failedPorts,
    };
  }

  const auditFilePath = pathlib.join(
    APP_DATA_DIRS.deviceOutbox,
    `mcu_test_led_${Date.now()}.json`,
  );
  fs.writeFileSync(
    auditFilePath,
    JSON.stringify(
      {
        protocolVersion: 1,
        type: 'test-led',
        createdAt: new Date().toISOString(),
        transport: activeTransport,
        protocolMode,
        usbDispatchMode,
        color: testColorHex,
        appliedColor: outboundTestColorHex,
        ledBrightnessPercent,
        frameMs: compiledRow.frameMs,
        channelLedCounts: compiledRow.channelLedCounts,
        sentPorts,
        failedPorts,
      },
      null,
      2,
    ),
    'utf8',
  );

  writeMcuLog('mcu.test-led.success', {
    transport: activeTransport,
    protocolMode,
    usbDispatchMode,
    color: testColorHex,
    appliedColor: outboundTestColorHex,
    ledBrightnessPercent,
    sentPorts: sentPorts.map((entry) => entry.portPath),
    failedPorts,
    auditFilePath,
  });

  const wifiFirmwareBuildWarning = (() => {
    if (activeTransport !== MCU_TRANSPORT_WIFI) {
      return '';
    }
    const parsedResponses = sentPorts
      .map((sentPort) => tryParseJsonText(sentPort.response))
      .filter(
        (responseJson) =>
          Boolean(responseJson) && typeof responseJson === 'object',
      );
    if (!parsedResponses.length) {
      return '';
    }
    const hasFirmwareBuild = parsedResponses.some((responseJson) =>
      isValidPath((responseJson as any)?.firmwareBuild),
    );
    if (hasFirmwareBuild) {
      return '';
    }
    return 'Ответ МК не содержит firmwareBuild. Возможно залита устаревшая версия прошивки.';
  })();

  return {
    success: true,
    transport: activeTransport,
    protocolMode,
    usbDispatchMode,
    color: `#${outboundTestColorHex}`,
    requestedColor: `#${testColorHex}`,
    ledBrightnessPercent,
    sentPorts: sentPorts.map((entry) => entry.portPath),
    failedPorts,
    portPath: sentPorts[0].portPath,
    sentBytes: sentPorts.reduce(
      (sumBytes, sentPort) => sumBytes + sentPort.bytesWritten,
      0,
    ),
    deviceResponse: sentPorts
      .map((sentPort) => sentPort.response)
      .filter((responseText) => isValidPath(responseText))
      .join('\n'),
    warning: wifiFirmwareBuildWarning,
    auditFilePath,
    status: getMcuStatus(),
  };
});

ipcMain.handle('dialog:open-file', async (event, options) => {
  const result = await dialog.showOpenDialog({
    title: options.title || 'Open File',
    filters: options.filters || [{ name: 'All Files', extensions: ['*'] }],
    properties: ['openFile'],
  });

  return result;
});

if (process.env.NODE_ENV === 'production') {
  sourceMapSupport.install();
}

const isDebug =
  process.env.NODE_ENV === 'development' || process.env.DEBUG_PROD === 'true';

if (isDebug) {
  electronDebug({ showDevTools: false });
}

const installExtensions = async () => {
  const forceDownload = !!process.env.UPGRADE_EXTENSIONS;
  const extensions = [REACT_DEVELOPER_TOOLS];

  return installExtension(extensions, forceDownload).catch((error) => {
    log.warn('Не удалось установить devtools-расширения', error);
  });
};

const createWindow = async () => {
  if (isDebug) {
    await installExtensions();
  }

  const RESOURCES_PATH = app.isPackaged
    ? pathlib.join(process.resourcesPath, 'assets')
    : pathlib.join(__dirname, '../../assets');

  const getAssetPath = (...paths: string[]): string => {
    return pathlib.join(RESOURCES_PATH, ...paths);
  };

  mainWindow = new BrowserWindow({
    show: false,
    width: 1024,
    height: 850,
    icon: getAssetPath('icon.png'),
    webPreferences: {
      preload: app.isPackaged
        ? pathlib.join(__dirname, 'preload.js')
        : pathlib.join(__dirname, '../../.erb/dll/preload.js'),
    },
  });

  mainWindow.loadURL(resolveHtmlPath('index.html'));

  rendererHasUnsavedChanges = false;

  mainWindow.on('ready-to-show', () => {
    if (!mainWindow) {
      throw new Error('"mainWindow" is not defined');
    }
    if (process.env.START_MINIMIZED) {
      mainWindow.minimize();
    } else {
      mainWindow.show();
    }
  });

  mainWindow.on('closed', () => {
    rendererHasUnsavedChanges = false;
    mainWindow = null;
  });

  mainWindow.on('close', (event) => {
    if (!rendererHasUnsavedChanges) {
      return;
    }

    const clickedButton = dialog.showMessageBoxSync(mainWindow, {
      type: 'warning',
      title: 'Есть несохраненные изменения',
      message: 'Закрыть приложение и потерять текущую несохраненную работу?',
      buttons: ['Нет', 'Да'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });

    if (clickedButton === 0) {
      event.preventDefault();
    }
  });

  const menuBuilder = new MenuBuilder(mainWindow);
  menuBuilder.buildMenu();

  // Открываем внешние URL в браузере пользователя
  mainWindow.webContents.setWindowOpenHandler((edata) => {
    shell.openExternal(edata.url);
    return { action: 'deny' };
  });

  // Удалите этот вызов, если в приложении не используется автообновление
  const startAutoUpdater = () => new AppUpdater();
  startAutoUpdater();
};

const logInitialMcuDiagnostics = async () => {
  const ports = await listWindowsSerialPorts();
  const driverDiagnostics = buildDriverDiagnostics(ports);
  const protocol = getProtocolByTransport(mcuConnectionState.transport);
  writeMcuLog('mcu.runtime.start', {
    appVersion: app.getVersion(),
    platform: process.platform,
    nodeVersion: process.version,
    transport: mcuConnectionState.transport,
    protocol: {
      name: protocol.name,
      encoding: MCU_PROTOCOL_ENCODING,
      framing: protocol.framing,
    },
    driverDiagnostics,
    status: getMcuStatus(),
  });
};

/**
 * Регистрируем обработчики событий приложения
 */

app.on('window-all-closed', () => {
  // Следуем соглашению macOS: не завершаем приложение сразу после
  // закрытия всех окон
  writeMcuLog('mcu.runtime.window-all-closed', {
    platform: process.platform,
  });
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', () => {
  writeMcuLog('mcu.runtime.before-quit', {
    status: getMcuStatus(),
    metrics: mcuRuntimeMetrics,
  });
});

app
  .whenReady()
  .then(async () => {
    ensureDataDirectories();
    await logInitialMcuDiagnostics();
    createWindow();
    app.on('activate', () => {
      // На macOS принято пересоздавать окно, если пользователь нажал
      // на иконку в Dock и открытых окон нет.
      if (mainWindow === null) createWindow();
    });
    return undefined;
  })
  .catch((error) => {
    log.error('Ошибка инициализации приложения', error);
  });
