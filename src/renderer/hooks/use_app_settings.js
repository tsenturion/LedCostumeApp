import { useCallback, useEffect, useMemo, useState } from 'react';

const SETTINGS_STORAGE_KEY = 'led-costume-app-settings-v1';

export const WEMOS_BOARD_PROFILE = 'wemos-d1-mini-esp8266';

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
    baudRate: 115200,
    boardProfile: WEMOS_BOARD_PROFILE,
    allowD0: false,
    ledPinMap: DEFAULT_WEMOS_LED_PIN_MAP,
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
    baudRate: coercePositiveInteger(
      rawSettings?.mcu?.baudRate,
      DEFAULT_SETTINGS.mcu.baudRate,
    ),
    boardProfile:
      String(rawSettings?.mcu?.boardProfile || '').trim() ||
      WEMOS_BOARD_PROFILE,
    allowD0: Boolean(rawSettings?.mcu?.allowD0 ?? DEFAULT_SETTINGS.mcu.allowD0),
    ledPinMap: migrateLegacyPinMap(
      normalizePinMap(rawSettings?.mcu?.ledPinMap),
    ),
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
      setMcuBaudRate,
      setMcuLedPin,
      setMcuAllowD0,
      setPatternShowAllGroups,
    }),
    [
      settings,
      setMcuBaudRate,
      setMcuLedPin,
      setMcuAllowD0,
      setPatternShowAllGroups,
    ],
  );

  return api;
}

export default useAppSettings;
