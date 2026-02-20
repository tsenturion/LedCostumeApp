const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const DRIVER_URLS = [
  'https://cdn.sparkfun.com/assets/learn_tutorials/8/4/4/CH341SER.EXE',
];
const DRIVER_DIR = path.resolve(__dirname, '../../tools/drivers/ch340');
const DRIVER_PATH = path.join(DRIVER_DIR, 'CH341SER.EXE');
const TEMP_DRIVER_PATH = `${DRIVER_PATH}.download`;
const LOG_DIR = path.resolve(__dirname, '../../data/logs');
const DRIVER_LOG_PATH = path.join(LOG_DIR, 'mcu_driver_runtime.jsonl');

const isWindows = process.platform === 'win32';
const shouldSkip = process.env.SKIP_CH340_DRIVER === 'true';

function writeDriverLog(event, details = {}, level = 'info') {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    const entry = {
      timestamp: new Date().toISOString(),
      level,
      event,
      details,
    };
    fs.appendFileSync(DRIVER_LOG_PATH, `${JSON.stringify(entry)}\n`, 'utf8');
  } catch (error) {
    // Намеренно не прерываем установку из-за ошибки записи лога
  }
}

function isValidExe(filePath) {
  if (!fs.existsSync(filePath)) {
    return false;
  }

  const stat = fs.statSync(filePath);
  if (!stat.isFile() || stat.size < 2) {
    return false;
  }

  const descriptor = fs.openSync(filePath, 'r');
  try {
    const header = Buffer.alloc(2);
    fs.readSync(descriptor, header, 0, 2, 0);
    return header[0] === 0x4d && header[1] === 0x5a;
  } finally {
    fs.closeSync(descriptor);
  }
}

function cleanupTempFile() {
  if (fs.existsSync(TEMP_DRIVER_PATH)) {
    fs.unlinkSync(TEMP_DRIVER_PATH);
  }
}

function toPowerShellLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

function downloadFile(url) {
  cleanupTempFile();

  const command = [
    "$ProgressPreference='SilentlyContinue';",
    `Invoke-WebRequest -UseBasicParsing -Uri ${toPowerShellLiteral(url)} -OutFile ${toPowerShellLiteral(TEMP_DRIVER_PATH)}`,
  ].join(' ');

  const result = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      command,
    ],
    {
      encoding: 'utf8',
      stdio: 'pipe',
    },
  );

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    const details = String(result.stderr || result.stdout || '').trim();
    throw new Error(details || 'Не удалось выполнить Invoke-WebRequest.');
  }

  fs.renameSync(TEMP_DRIVER_PATH, DRIVER_PATH);
}

function installCh340Driver() {
  writeDriverLog('driver.install.start', {
    platform: process.platform,
    skip: shouldSkip,
    driverPath: DRIVER_PATH,
  });

  if (!isWindows) {
    writeDriverLog('driver.install.skipped', {
      reason: 'unsupported-platform',
      platform: process.platform,
    });
    console.log('CH340: пропуск загрузки, так как текущая ОС не Windows.');
    return;
  }

  if (shouldSkip) {
    writeDriverLog('driver.install.skipped', {
      reason: 'skip-env-flag',
      envValue: process.env.SKIP_CH340_DRIVER,
    });
    console.log(
      'CH340: загрузка пропущена (установлен SKIP_CH340_DRIVER=true).',
    );
    return;
  }

  fs.mkdirSync(DRIVER_DIR, { recursive: true });

  if (isValidExe(DRIVER_PATH)) {
    writeDriverLog('driver.install.exists', {
      driverPath: DRIVER_PATH,
    });
    console.log(`CH340: драйвер уже загружен (${DRIVER_PATH}).`);
    return;
  }

  cleanupTempFile();

  const downloadFromUrl = (index) => {
    if (index >= DRIVER_URLS.length) {
      throw new Error('Не удалось загрузить драйвер CH340.');
    }

    const url = DRIVER_URLS[index];
    try {
      writeDriverLog('driver.download.attempt', {
        url,
        attemptIndex: index + 1,
      });
      console.log(`CH340: загрузка драйвера из ${url}`);
      downloadFile(url);
      if (!isValidExe(DRIVER_PATH)) {
        throw new Error('Загруженный файл не похож на Windows EXE.');
      }
      writeDriverLog('driver.download.success', {
        url,
        driverPath: DRIVER_PATH,
      });
    } catch (error) {
      writeDriverLog(
        'driver.download.failed',
        {
          url,
          attemptIndex: index + 1,
          error: error.message || String(error),
        },
        'error',
      );
      cleanupTempFile();
      if (fs.existsSync(DRIVER_PATH) && !isValidExe(DRIVER_PATH)) {
        fs.unlinkSync(DRIVER_PATH);
      }

      if (index === DRIVER_URLS.length - 1) {
        throw error;
      }
      downloadFromUrl(index + 1);
    }
  };

  downloadFromUrl(0);
  writeDriverLog('driver.install.completed', {
    driverPath: DRIVER_PATH,
  });
  console.log(`CH340: драйвер сохранен в ${DRIVER_PATH}`);
  console.log(
    'CH340: при необходимости запустите CH341SER.EXE от имени администратора.',
  );
}

try {
  installCh340Driver();
} catch (error) {
  writeDriverLog(
    'driver.install.error',
    {
      error: error.message || String(error),
    },
    'error',
  );
  console.error('CH340:', error.message || error);
  process.exit(1);
}
