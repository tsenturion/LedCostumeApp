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
import { execFile } from 'child_process';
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
  logs: pathlib.resolve('data/logs'),
};

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav']);
const MCU_TRANSPORT_MODE =
  process.platform === 'win32' ? 'serial-powershell' : 'unsupported';
const DEFAULT_MCU_BAUD_RATE = 115200;
const WEMOS_BOARD_PROFILE = 'wemos-d1-mini-esp8266';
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
const MCU_PROTOCOL_NAME = 'usb-serial-jsonl-v1';
const MCU_PROTOCOL_ENCODING = 'utf-8';
const MCU_PROTOCOL_FRAMING = 'newline-delimited-json';
const MCU_LOG_FILE_PATH = pathlib.join(APP_DATA_DIRS.logs, 'mcu_runtime.jsonl');
const MCU_STATE_FILE_PATH = pathlib.join(APP_DATA_DIRS.logs, 'mcu_state.json');
const MCU_LOG_ROTATE_BYTES = 8 * 1024 * 1024;
const CH340_DRIVER_EXECUTABLE_PATH = pathlib.resolve(
  'tools/drivers/ch340/CH341SER.EXE',
);

type SerialPortEntry = {
  path: string;
  name: string;
};

type SerialPowerShellResult = {
  success: boolean;
  error?: string;
  bytesWritten?: number;
  response?: string;
};

const mcuConnectionState = {
  connected: false,
  portPath: '',
  connectedPorts: [] as string[],
  baudRate: DEFAULT_MCU_BAUD_RATE,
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

const isLikelyUsbSerialPort = (portEntry: SerialPortEntry) => {
  const portName = `${String(portEntry?.name || '')} ${String(
    portEntry?.path || '',
  )}`.toLowerCase();

  return /(usb|wch|ch340|ch341|usb-serial|usb serial|cp210)/i.test(portName);
};

const getMcuStatusSnapshot = () => ({
  connected: mcuConnectionState.connected,
  portPath: mcuConnectionState.portPath,
  connectedPorts: mcuConnectionState.connectedPorts,
  baudRate: mcuConnectionState.baudRate,
  connectedAt: mcuConnectionState.connectedAt,
  transport: MCU_TRANSPORT_MODE,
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
  const statePayload = {
    updatedAt: new Date().toISOString(),
    lastEvent,
    status: getMcuStatusSnapshot(),
    protocol: {
      name: MCU_PROTOCOL_NAME,
      encoding: MCU_PROTOCOL_ENCODING,
      framing: MCU_PROTOCOL_FRAMING,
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

    const entry = {
      timestamp: new Date().toISOString(),
      level,
      event,
      protocol: {
        name: MCU_PROTOCOL_NAME,
        encoding: MCU_PROTOCOL_ENCODING,
        framing: MCU_PROTOCOL_FRAMING,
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

const runPowerShellScript = async (script: string) => {
  if (process.platform !== 'win32') {
    return '';
  }

  const stdout = await new Promise<string>((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { maxBuffer: 10 * 1024 * 1024 },
      (error, stdoutData, stderrData) => {
        const stdoutText = String(stdoutData || '').trim();
        if (error && !stdoutText) {
          reject(new Error(String(stderrData || error.message || error)));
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
): SerialPowerShellResult => {
  if (!isValidPath(rawOutput)) {
    return {
      success: false,
      error: fallbackError,
    };
  }

  try {
    const parsed = JSON.parse(rawOutput);
    return {
      success: Boolean(parsed?.success),
      error: isValidPath(parsed?.error) ? String(parsed.error) : undefined,
      bytesWritten: Number.isFinite(Number(parsed?.bytesWritten))
        ? Number(parsed.bytesWritten)
        : undefined,
      response: isValidPath(parsed?.response)
        ? String(parsed.response)
        : undefined,
    };
  } catch (error) {
    return {
      success: false,
      error: `${fallbackError}: ${String(error)}`,
    };
  }
};

const probeSerialPortWindows = async (
  portPath: string,
  baudRate: number,
): Promise<SerialPowerShellResult> => {
  writeMcuLog('mcu.port.probe.request', {
    portPath,
    baudRate,
    transport: MCU_TRANSPORT_MODE,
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
  $serial.DtrEnable = $true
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
        usbPowerState: probeResult.success
          ? 'likely-powered-via-usb'
          : 'unknown-or-no-serial-link',
      },
      probeResult.success ? 'info' : 'warn',
    );
    return probeResult;
  } catch (error: any) {
    const errorMessage = String(
      error?.message || error || 'Не удалось открыть COM-порт',
    );
    markMcuError(errorMessage);
    writeMcuLog(
      'mcu.port.probe.error',
      {
        portPath,
        baudRate: safeBaudRate,
        error: errorMessage,
      },
      'error',
    );
    return {
      success: false,
      error: errorMessage,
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
}): Promise<SerialPowerShellResult> => {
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
  $serial.ReadTimeout = 250
  $serial.WriteTimeout = 5000
  $serial.DtrEnable = $true
  $serial.RtsEnable = $false
  $serial.NewLine = "\`n"
  $serial.Open()
  Start-Sleep -Milliseconds 180

  $payload = [System.IO.File]::ReadAllText('${escapedPayloadPath}', [System.Text.Encoding]::UTF8)
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload + "\`n")
  $serial.BaseStream.Write($bytes, 0, $bytes.Length)
  $serial.BaseStream.Flush()
  Start-Sleep -Milliseconds 120

  $response = ''
  if ($serial.BytesToRead -gt 0) {
    $response = $serial.ReadExisting()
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
        responsePreview: responseText.slice(0, 400),
        error: transmitResult.error || '',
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

    const errorMessage = String(
      error?.message || error || 'Не удалось отправить данные в COM-порт',
    );
    markMcuError(errorMessage);
    writeMcuLog(
      'mcu.tx.error',
      {
        portPath,
        baudRate: safeBaudRate,
        payloadBytes: Buffer.byteLength(payloadText, 'utf8'),
        error: errorMessage,
      },
      'error',
    );

    return {
      success: false,
      error: errorMessage,
    };
  }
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
    baudRate: resolveBaudRate(rawConfig?.baudRate),
    allowD0,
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

  const script =
    'Get-CimInstance Win32_SerialPort | Select-Object DeviceID,Name | ConvertTo-Json -Compress';

  try {
    const stdout = await new Promise<string>((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-Command', script],
        (error, stdoutData) => {
          if (error) {
            reject(error);
            return;
          }

          resolve(String(stdoutData || '').trim());
        },
      );
    });

    if (!stdout) {
      return [];
    }

    const parsedResult = JSON.parse(stdout);
    const portRows = Array.isArray(parsedResult)
      ? parsedResult
      : [parsedResult];

    return portRows
      .filter((row: any) => isValidPath(row?.DeviceID))
      .map((row: any) => ({
        path: String(row.DeviceID),
        name: isValidPath(row?.Name) ? String(row.Name) : String(row.DeviceID),
      }));
  } catch (error) {
    return [];
  }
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
    transport: MCU_TRANSPORT_MODE,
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

ipcMain.handle('mcu:connect', async (event, { portPath, baudRate }) => {
  mcuRuntimeMetrics.connectionAttempts += 1;
  mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
  writeMcuLog('mcu.connect.request', {
    portPath,
    baudRate,
  });

  if (!isValidPath(portPath)) {
    markMcuError('Port path is required');
    mcuRuntimeMetrics.connectionFailed += 1;
    writeMcuLog(
      'mcu.connect.rejected',
      {
        reason: 'empty-port-path',
      },
      'warn',
    );
    return { success: false, error: 'Port path is required' };
  }

  const normalizedPortPath = String(portPath).trim();
  const normalizedBaudRate = resolveBaudRate(baudRate);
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
      },
      'warn',
    );
    return {
      success: false,
      error:
        'Не найдено ни одного USB serial порта. Подключите платы через USB и обновите список портов.',
    };
  }

  const probeResults = await Promise.all(
    targetPorts.map(async (targetPortPath) => {
      const probeResult = await probeSerialPortWindows(
        targetPortPath,
        normalizedBaudRate,
      );
      return {
        portPath: targetPortPath,
        probeResult,
      };
    }),
  );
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
  mcuConnectionState.baudRate = normalizedBaudRate;
  mcuConnectionState.connectedAt = new Date().toISOString();
  mcuRuntimeMetrics.connectionSuccess += 1;
  mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
  writeMcuLog('mcu.connect.success', {
    requested: normalizedPortPath,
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
    failedPorts,
    status: getMcuStatus(),
  };
});

ipcMain.handle('mcu:disconnect', async () => {
  const previousStatus = getMcuStatus();
  mcuConnectionState.connected = false;
  mcuConnectionState.portPath = '';
  mcuConnectionState.connectedPorts = [];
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

ipcMain.handle(
  'mcu:send-scenario',
  async (event, { scenarioData, mode, deviceConfig }) => {
    mcuRuntimeMetrics.sendAttempts += 1;
    mcuRuntimeMetrics.lastEventAt = new Date().toISOString();
    writeMcuLog('mcu.send.request', {
      mode: isValidPath(mode) ? mode : 'upload',
      rows: Array.isArray(scenarioData) ? scenarioData.length : -1,
      connectedPorts: mcuConnectionState.connectedPorts,
      baudRate: mcuConnectionState.baudRate,
    });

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
        error: 'Scenario data must be an array',
      };
    }

    try {
      ensureDataDirectories();
      ensureDirectory(APP_DATA_DIRS.deviceOutbox);
      const normalizedDeviceConfig = normalizeMcuDeviceConfig(deviceConfig);

      const payload = {
        protocolVersion: 1,
        createdAt: new Date().toISOString(),
        mode: isValidPath(mode) ? mode : 'upload',
        connection: getMcuStatus(),
        deviceConfig: normalizedDeviceConfig,
        scenario: scenarioData,
        hardware: {
          board: 'Wemos D1 mini (ESP8266)',
          channels: 5,
          ledsPerChannel: 10,
          suitsPlanned: 5,
          pinMapDefault: DEFAULT_WEMOS_LED_PIN_MAP,
        },
      };

      const payloadText = JSON.stringify(payload);
      const targetPorts = Array.from(
        new Set(
          mcuConnectionState.connectedPorts.length > 0
            ? mcuConnectionState.connectedPorts
            : [mcuConnectionState.portPath].filter((port) => isValidPath(port)),
        ),
      );
      if (!targetPorts.length) {
        markMcuError('Нет активных USB serial портов');
        mcuRuntimeMetrics.sendFailed += 1;
        writeMcuLog(
          'mcu.send.no-target-ports',
          {
            mode: payload.mode,
          },
          'warn',
        );
        return {
          success: false,
          error:
            'Нет активных USB serial портов. Выполните подключение к платам заново.',
          transport: MCU_TRANSPORT_MODE,
          status: getMcuStatus(),
        };
      }

      const transmissionResults = await Promise.all(
        targetPorts.map(async (targetPortPath) => {
          const serialResult = await transmitPayloadToSerialWindows({
            portPath: targetPortPath,
            baudRate: mcuConnectionState.baudRate,
            payloadText,
          });

          return {
            portPath: targetPortPath,
            serialResult,
          };
        }),
      );
      const sentPorts: {
        portPath: string;
        bytesWritten: number;
        response: string;
      }[] = transmissionResults
        .filter((entry) => entry.serialResult.success)
        .map((entry) => ({
          portPath: entry.portPath,
          bytesWritten:
            entry.serialResult.bytesWritten || Buffer.byteLength(payloadText),
          response: entry.serialResult.response || '',
        }));
      const failedPorts: { portPath: string; error: string }[] =
        transmissionResults
          .filter((entry) => !entry.serialResult.success)
          .map((entry) => ({
            portPath: entry.portPath,
            error:
              entry.serialResult.error || 'Не удалось отправить данные в порт',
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
            mode: payload.mode,
            targetPorts,
            failedPorts,
            payloadBytes: Buffer.byteLength(payloadText, 'utf8'),
            dataTransmitted: false,
            dataReceivedFromMcu: false,
            powerState: 'unknown-or-no-serial-link',
          },
          'error',
        );
        return {
          success: false,
          error:
            failedPorts[0]?.error ||
            'Не удалось отправить данные ни на одну плату',
          transport: MCU_TRANSPORT_MODE,
          status: getMcuStatus(),
          failedPorts,
        };
      }

      const auditFilePath = pathlib.join(
        APP_DATA_DIRS.deviceOutbox,
        `mcu_sent_${Date.now()}.json`,
      );
      fs.writeFileSync(
        auditFilePath,
        JSON.stringify(
          {
            ...payload,
            transmission: {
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
        mode: payload.mode,
        payloadBytes: Buffer.byteLength(payloadText, 'utf8'),
        sentPorts: sentPorts.map((sentPort) => ({
          portPath: sentPort.portPath,
          bytesWritten: sentPort.bytesWritten,
          responsePreview: sentPort.response.slice(0, 240),
          responsePresent: isValidPath(sentPort.response),
          powerState: 'likely-powered-via-usb',
        })),
        failedPorts,
        dataTransmitted: true,
        dataReceivedFromMcu: responsesReceived.length > 0,
        responsePorts: responsesReceived.map((entry) => entry.portPath),
        totalSentBytes,
        protocol: MCU_PROTOCOL_NAME,
        auditFilePath,
        connectionType: 'usb-serial',
      });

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
        auditFilePath,
        transport: MCU_TRANSPORT_MODE,
        rows: scenarioData.length,
        deviceConfig: normalizedDeviceConfig,
        status: getMcuStatus(),
      };
    } catch (error: any) {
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
  writeMcuLog('mcu.runtime.start', {
    appVersion: app.getVersion(),
    platform: process.platform,
    nodeVersion: process.version,
    transport: MCU_TRANSPORT_MODE,
    protocol: {
      name: MCU_PROTOCOL_NAME,
      encoding: MCU_PROTOCOL_ENCODING,
      framing: MCU_PROTOCOL_FRAMING,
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
