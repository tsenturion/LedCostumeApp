import { useCallback, useEffect, useMemo, useState } from 'react';

const SETTINGS_STORAGE_KEY = 'led-costume-app-settings-v1';

export const WEMOS_BOARD_PROFILE = 'wemos-d1-mini-esp8266';
export const MCU_TRANSPORT_SERIAL = 'serial-powershell';
export const MCU_TRANSPORT_WIFI = 'wifi-http';
export const MCU_PROTOCOL_JSON_FRAMES = 'json-frames-v1';
export const MCU_PROTOCOL_RAW_RGB = 'rgb-frames-v1';
export const MCU_USB_DISPATCH_SEQUENTIAL = 'sequential';
export const MCU_USB_DISPATCH_PARALLEL = 'parallel';

export const WEMOS_LED_CHANNELS = Object.freeze([
  { id: 'channel1', label: 'Канал 1' },
  { id: 'channel2', label: 'Канал 2' },
  { id: 'channel3', label: 'Канал 3' },
  { id: 'channel4', label: 'Канал 4' },
  { id: 'channel5', label: 'Канал 5' },
]);

export const WEMOS_LED_PIN_OPTIONS = Object.freeze([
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

const DEFAULT_SETTINGS = Object.freeze({
  mcu: {
    transport: MCU_TRANSPORT_SERIAL,
    protocolMode: MCU_PROTOCOL_JSON_FRAMES,
    usbDispatchMode: MCU_USB_DISPATCH_SEQUENTIAL,
    baudRate: 115200,
    ledBrightnessPercent: 35,
    boardProfile: WEMOS_BOARD_PROFILE,
    allowD0: false,
    testLedColor: '#FF5500',
    ledPinMap: DEFAULT_WEMOS_LED_PIN_MAP,
    wifi: {
      targets: '',
      protocol: 'http',
      port: 80,
      connectPath: '/status',
      sendPath: '/scenario',
      timeoutMs: 2500,
    },
  },
  patternEditor: {
    showAllGroups: false,
  },
});

const coercePositiveInteger = (rawValue, fallbackValue) => {
  const parsed = Number(rawValue);
  if (Number.isFinite(parsed) && parsed > 0) {
    return Math.floor(parsed);
  }

  return fallbackValue;
};

const normalizeBrightnessPercent = (rawValue, fallbackValue) => {
  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed)) {
    return fallbackValue;
  }

  return Math.max(1, Math.min(100, Math.floor(parsed)));
};

const normalizePin = (rawPin, fallbackPin) => {
  const normalized = String(rawPin || '')
    .trim()
    .toUpperCase();
  if (WEMOS_LED_PIN_OPTIONS.includes(normalized)) {
    return normalized;
  }
  return fallbackPin;
};

const normalizePinMap = (rawPinMap) => {
  const normalizedPinMap = {};

  WEMOS_LED_CHANNELS.forEach((channel) => {
    normalizedPinMap[channel.id] = normalizePin(
      rawPinMap?.[channel.id],
      DEFAULT_WEMOS_LED_PIN_MAP[channel.id],
    );
  });

  return normalizedPinMap;
};

const normalizeTransport = (rawTransport) => {
  const normalized = String(rawTransport || '')
    .trim()
    .toLowerCase();

  if (normalized === MCU_TRANSPORT_WIFI) {
    return MCU_TRANSPORT_WIFI;
  }

  return MCU_TRANSPORT_SERIAL;
};

const normalizeProtocolMode = (rawProtocolMode) => {
  const normalized = String(rawProtocolMode || '')
    .trim()
    .toLowerCase();

  if (normalized === MCU_PROTOCOL_RAW_RGB) {
    return MCU_PROTOCOL_RAW_RGB;
  }

  return MCU_PROTOCOL_JSON_FRAMES;
};

const normalizeUsbDispatchMode = (rawDispatchMode) => {
  const normalized = String(rawDispatchMode || '')
    .trim()
    .toLowerCase();

  if (normalized === MCU_USB_DISPATCH_PARALLEL) {
    return MCU_USB_DISPATCH_PARALLEL;
  }

  return MCU_USB_DISPATCH_SEQUENTIAL;
};

const normalizeHexColor = (rawColor, fallbackColor) => {
  const normalized = String(rawColor || '')
    .trim()
    .toUpperCase()
    .replace('#', '');
  if (/^[0-9A-F]{6}$/.test(normalized)) {
    return `#${normalized}`;
  }

  return fallbackColor;
};

const normalizeWifiProtocol = (rawProtocol) => {
  const normalized = String(rawProtocol || '')
    .trim()
    .toLowerCase();

  return normalized === 'https' ? 'https' : 'http';
};

const normalizeWifiPath = (rawPath, fallbackPath) => {
  const value = String(rawPath || '').trim();
  if (!value) {
    return fallbackPath;
  }

  return value.startsWith('/') ? value : `/${value}`;
};

const normalizeWifiTargets = (rawTargets) => {
  if (Array.isArray(rawTargets)) {
    return rawTargets
      .map((value) => String(value || '').trim())
      .filter((value) => value.length > 0)
      .join(', ');
  }

  return String(rawTargets || '')
    .split(/[\n,;]+/)
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .join(', ');
};

const normalizeWifiSettings = (rawWifi) => ({
  targets: normalizeWifiTargets(
    rawWifi?.targets ?? DEFAULT_SETTINGS.mcu.wifi.targets,
  ),
  protocol: normalizeWifiProtocol(
    rawWifi?.protocol ?? DEFAULT_SETTINGS.mcu.wifi.protocol,
  ),
  port: coercePositiveInteger(rawWifi?.port, DEFAULT_SETTINGS.mcu.wifi.port),
  connectPath: normalizeWifiPath(
    rawWifi?.connectPath,
    DEFAULT_SETTINGS.mcu.wifi.connectPath,
  ),
  sendPath: normalizeWifiPath(
    rawWifi?.sendPath,
    DEFAULT_SETTINGS.mcu.wifi.sendPath,
  ),
  timeoutMs: coercePositiveInteger(
    rawWifi?.timeoutMs,
    DEFAULT_SETTINGS.mcu.wifi.timeoutMs,
  ),
});

const migrateLegacyPinMap = (normalizedPinMap) => {
  if (normalizedPinMap.channel5 === 'D0') {
    return {
      ...normalizedPinMap,
      channel5: 'D1',
    };
  }

  return normalizedPinMap;
};

const mergeWithDefaults = (rawSettings) => ({
  mcu: {
    transport: normalizeTransport(rawSettings?.mcu?.transport),
    protocolMode: normalizeProtocolMode(rawSettings?.mcu?.protocolMode),
    usbDispatchMode: normalizeUsbDispatchMode(
      rawSettings?.mcu?.usbDispatchMode,
    ),
    ledBrightnessPercent: normalizeBrightnessPercent(
      rawSettings?.mcu?.ledBrightnessPercent,
      DEFAULT_SETTINGS.mcu.ledBrightnessPercent,
    ),
    baudRate: coercePositiveInteger(
      rawSettings?.mcu?.baudRate,
      DEFAULT_SETTINGS.mcu.baudRate,
    ),
    boardProfile:
      String(rawSettings?.mcu?.boardProfile || '').trim() ||
      WEMOS_BOARD_PROFILE,
    allowD0: Boolean(rawSettings?.mcu?.allowD0 ?? DEFAULT_SETTINGS.mcu.allowD0),
    testLedColor: normalizeHexColor(
      rawSettings?.mcu?.testLedColor,
      DEFAULT_SETTINGS.mcu.testLedColor,
    ),
    ledPinMap: migrateLegacyPinMap(
      normalizePinMap(rawSettings?.mcu?.ledPinMap),
    ),
    wifi: normalizeWifiSettings(rawSettings?.mcu?.wifi),
  },
  patternEditor: {
    showAllGroups: Boolean(
      rawSettings?.patternEditor?.showAllGroups ??
      DEFAULT_SETTINGS.patternEditor.showAllGroups,
    ),
  },
});

const readStoredSettings = () => {
  if (typeof window === 'undefined' || !window.localStorage) {
    return DEFAULT_SETTINGS;
  }

  try {
    const rawValue = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!rawValue) {
      return DEFAULT_SETTINGS;
    }

    const parsed = JSON.parse(rawValue);
    return mergeWithDefaults(parsed);
  } catch (error) {
    return DEFAULT_SETTINGS;
  }
};

function useAppSettings() {
  const [settings, setSettings] = useState(readStoredSettings);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.localStorage) {
      return;
    }

    window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  }, [settings]);

  const setMcuBaudRate = useCallback((nextBaudRate) => {
    setSettings((prev) => ({
      ...prev,
      mcu: {
        ...prev.mcu,
        baudRate: coercePositiveInteger(nextBaudRate, prev.mcu.baudRate),
      },
    }));
  }, []);

  const setMcuLedBrightnessPercent = useCallback((nextLedBrightnessPercent) => {
    setSettings((prev) => ({
      ...prev,
      mcu: {
        ...prev.mcu,
        ledBrightnessPercent: normalizeBrightnessPercent(
          nextLedBrightnessPercent,
          prev.mcu.ledBrightnessPercent,
        ),
      },
    }));
  }, []);

  const setMcuTransport = useCallback((nextTransport) => {
    setSettings((prev) => ({
      ...prev,
      mcu: {
        ...prev.mcu,
        transport: normalizeTransport(nextTransport),
      },
    }));
  }, []);

  const setMcuProtocolMode = useCallback((nextProtocolMode) => {
    setSettings((prev) => ({
      ...prev,
      mcu: {
        ...prev.mcu,
        protocolMode: normalizeProtocolMode(nextProtocolMode),
      },
    }));
  }, []);

  const setMcuUsbDispatchMode = useCallback((nextUsbDispatchMode) => {
    setSettings((prev) => ({
      ...prev,
      mcu: {
        ...prev.mcu,
        usbDispatchMode: normalizeUsbDispatchMode(nextUsbDispatchMode),
      },
    }));
  }, []);

  const setMcuLedPin = useCallback((channelId, nextPin) => {
    if (!WEMOS_LED_CHANNELS.some((channel) => channel.id === channelId)) {
      return;
    }

    setSettings((prev) => ({
      ...prev,
      mcu: {
        ...prev.mcu,
        ledPinMap: {
          ...prev.mcu.ledPinMap,
          [channelId]: normalizePin(nextPin, prev.mcu.ledPinMap[channelId]),
        },
      },
    }));
  }, []);

  const setMcuAllowD0 = useCallback((nextAllowD0) => {
    setSettings((prev) => {
      const allowD0 = Boolean(nextAllowD0);
      if (allowD0) {
        return {
          ...prev,
          mcu: {
            ...prev.mcu,
            allowD0: true,
          },
        };
      }

      const nextPinMap = { ...prev.mcu.ledPinMap };
      WEMOS_LED_CHANNELS.forEach((channel) => {
        if (nextPinMap[channel.id] === 'D0') {
          nextPinMap[channel.id] = 'D1';
        }
      });

      return {
        ...prev,
        mcu: {
          ...prev.mcu,
          allowD0: false,
          ledPinMap: nextPinMap,
        },
      };
    });
  }, []);

  const setMcuTestLedColor = useCallback((nextColor) => {
    setSettings((prev) => ({
      ...prev,
      mcu: {
        ...prev.mcu,
        testLedColor: normalizeHexColor(nextColor, prev.mcu.testLedColor),
      },
    }));
  }, []);

  const setMcuWifiTargets = useCallback((nextTargets) => {
    setSettings((prev) => ({
      ...prev,
      mcu: {
        ...prev.mcu,
        wifi: {
          ...prev.mcu.wifi,
          targets: normalizeWifiTargets(nextTargets),
        },
      },
    }));
  }, []);

  const setMcuWifiProtocol = useCallback((nextProtocol) => {
    setSettings((prev) => ({
      ...prev,
      mcu: {
        ...prev.mcu,
        wifi: {
          ...prev.mcu.wifi,
          protocol: normalizeWifiProtocol(nextProtocol),
        },
      },
    }));
  }, []);

  const setMcuWifiPort = useCallback((nextPort) => {
    setSettings((prev) => ({
      ...prev,
      mcu: {
        ...prev.mcu,
        wifi: {
          ...prev.mcu.wifi,
          port: coercePositiveInteger(nextPort, prev.mcu.wifi.port),
        },
      },
    }));
  }, []);

  const setMcuWifiConnectPath = useCallback((nextConnectPath) => {
    setSettings((prev) => ({
      ...prev,
      mcu: {
        ...prev.mcu,
        wifi: {
          ...prev.mcu.wifi,
          connectPath: normalizeWifiPath(
            nextConnectPath,
            prev.mcu.wifi.connectPath,
          ),
        },
      },
    }));
  }, []);

  const setMcuWifiSendPath = useCallback((nextSendPath) => {
    setSettings((prev) => ({
      ...prev,
      mcu: {
        ...prev.mcu,
        wifi: {
          ...prev.mcu.wifi,
          sendPath: normalizeWifiPath(nextSendPath, prev.mcu.wifi.sendPath),
        },
      },
    }));
  }, []);

  const setMcuWifiTimeoutMs = useCallback((nextTimeoutMs) => {
    setSettings((prev) => ({
      ...prev,
      mcu: {
        ...prev.mcu,
        wifi: {
          ...prev.mcu.wifi,
          timeoutMs: coercePositiveInteger(
            nextTimeoutMs,
            prev.mcu.wifi.timeoutMs,
          ),
        },
      },
    }));
  }, []);

  const setPatternShowAllGroups = useCallback((showAllGroups) => {
    setSettings((prev) => ({
      ...prev,
      patternEditor: {
        ...prev.patternEditor,
        showAllGroups: Boolean(showAllGroups),
      },
    }));
  }, []);

  const api = useMemo(
    () => ({
      settings,
      setMcuTransport,
      setMcuProtocolMode,
      setMcuUsbDispatchMode,
      setMcuLedBrightnessPercent,
      setMcuBaudRate,
      setMcuLedPin,
      setMcuAllowD0,
      setMcuTestLedColor,
      setMcuWifiTargets,
      setMcuWifiProtocol,
      setMcuWifiPort,
      setMcuWifiConnectPath,
      setMcuWifiSendPath,
      setMcuWifiTimeoutMs,
      setPatternShowAllGroups,
    }),
    [
      settings,
      setMcuTransport,
      setMcuProtocolMode,
      setMcuUsbDispatchMode,
      setMcuLedBrightnessPercent,
      setMcuBaudRate,
      setMcuLedPin,
      setMcuAllowD0,
      setMcuTestLedColor,
      setMcuWifiTargets,
      setMcuWifiProtocol,
      setMcuWifiPort,
      setMcuWifiConnectPath,
      setMcuWifiSendPath,
      setMcuWifiTimeoutMs,
      setPatternShowAllGroups,
    ],
  );

  return api;
}

export default useAppSettings;
