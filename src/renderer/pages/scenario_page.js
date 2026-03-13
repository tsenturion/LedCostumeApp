import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Box,
  Button,
  Card,
  CardBody,
  Heading,
  HStack,
  Input,
  InputGroup,
  InputLeftAddon,
  Select,
  Stack,
  Text,
  Wrap,
  WrapItem,
  useToast,
} from '@chakra-ui/react';
import CostumeViewer from '../components/costume_viewer';
import McuConnectionPanel from '../components/mcu_connection_panel';
import ScenarioEditor from '../components/scenario_editor';
import UnsavedChangesDialog from '../components/unsaved_changes_dialog';
import useUnsavedChangesDialog from '../hooks/use_unsaved_changes_dialog';
import useRafPlaybackClock from '../hooks/use_raf_playback_clock';
import {
  WEMOS_LED_CHANNELS,
  WEMOS_LED_PIN_OPTIONS,
} from '../hooks/use_app_settings';
import { APP_DATA_FOLDERS, hasPath, normalizePath } from '../../utils';
import { ensurePatternPayload } from '../services/pattern_service';
import {
  buildCombinedPattern,
  buildScenarioAudioSegments,
  createScenarioRow,
  normalizeScenarioData,
  normalizeScenarioRow,
} from '../services/scenario_service';
import { generateMusicMatchedScenario } from '../services/generator_service';

const EMPTY_SCENARIO_FILE = {
  filename: null,
  opened: false,
  saved: true,
  data: [],
};

function ScenarioPage({ finder, onScenarioDirtyChange, mcu, settingsApi }) {
  const [scenarioFile, setScenarioFile] = useState(EMPTY_SCENARIO_FILE);
  const [costumesData, setCostumesData] = useState([]);
  const [generatorMusicPath, setGeneratorMusicPath] = useState('');
  const [playbackDurationMs, setPlaybackDurationMs] = useState(0);
  const [audioSegments, setAudioSegments] = useState([]);
  const [audioBlobUrls, setAudioBlobUrls] = useState({});
  const [audioLoadError, setAudioLoadError] = useState('');
  const audioElementRef = useRef(null);
  const objectUrlPoolRef = useRef([]);
  const toast = useToast();
  const { currentTime, isPlaying, start, toggle, pause, reset, seek } =
    useRafPlaybackClock();

  const scenarioOpened = useMemo(
    () => scenarioFile.opened,
    [scenarioFile.opened],
  );
  const hasUnsavedScenario = useMemo(
    () => scenarioFile.opened && !scenarioFile.saved,
    [scenarioFile.opened, scenarioFile.saved],
  );
  const isMcuConnected = Boolean(mcu?.isConnected);
  const isMcuSending = Boolean(mcu?.isSending);
  const isMcuTestingLed = Boolean(mcu?.isTestingLed);

  const unsavedDialog = useUnsavedChangesDialog({
    isDirty: hasUnsavedScenario,
    defaultMessage: 'Продолжить действие и потерять несохраненные изменения?',
  });

  const loadJsonFile = useCallback(async (filePath) => {
    const readResult = await window.electron.readFile(filePath);
    if (!readResult.success) {
      return null;
    }

    try {
      return JSON.parse(readResult.data);
    } catch (error) {
      return null;
    }
  }, []);

  const loadCostumeData = useCallback(
    async (costumePath) => {
      const loadedCostume = await loadJsonFile(costumePath);
      if (!loadedCostume) {
        toast({
          title: 'Не удалось загрузить костюм',
          description: costumePath,
          status: 'error',
          duration: 2200,
        });
        return null;
      }
      return loadedCostume;
    },
    [loadJsonFile, toast],
  );

  const loadPatternFile = useCallback(
    async (patternPath) => {
      const loadedPattern = await loadJsonFile(patternPath);
      if (!loadedPattern) {
        toast({
          title: 'Не удалось загрузить паттерн',
          description: patternPath,
          status: 'error',
          duration: 2200,
        });
        return null;
      }

      return ensurePatternPayload(loadedPattern);
    },
    [loadJsonFile, toast],
  );

  const createScenarioInternal = useCallback(() => {
    reset();
    setCostumesData([]);
    setPlaybackDurationMs(0);
    setAudioSegments([]);
    setAudioLoadError('');
    setScenarioFile({
      filename: null,
      opened: true,
      saved: false,
      data: [createScenarioRow()],
    });
  }, [reset]);

  const closeScenarioInternal = useCallback(() => {
    reset();
    setCostumesData([]);
    setPlaybackDurationMs(0);
    setAudioSegments([]);
    setAudioLoadError('');
    setScenarioFile(EMPTY_SCENARIO_FILE);
  }, [reset]);

  const saveScenario = useCallback(async () => {
    if (!scenarioOpened) {
      return;
    }

    const dialogResult = await window.electron.saveFile({
      title: 'Сохранить сценарий',
      defaultPath:
        scenarioFile.filename || `${APP_DATA_FOLDERS.scenarios}/scenario.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });

    if (dialogResult.canceled || !dialogResult.filePath) {
      return;
    }

    const payload = JSON.stringify(scenarioFile.data, null, 2);
    const writeResult = await window.electron.writeFile(
      dialogResult.filePath,
      payload,
    );

    if (!writeResult.success) {
      toast({
        title: 'Ошибка при сохранении сценария',
        description: String(writeResult.error),
        status: 'error',
        duration: 2200,
      });
      return;
    }

    setScenarioFile((prev) => ({
      ...prev,
      filename: dialogResult.filePath,
      saved: true,
    }));
    toast({
      title: 'Сценарий сохранен',
      description: dialogResult.filePath,
      status: 'success',
      duration: 1400,
    });
  }, [scenarioFile.data, scenarioFile.filename, scenarioOpened, toast]);

  const loadScenario = useCallback(
    async (filePath) => {
      const loadedData = await loadJsonFile(filePath);
      if (!loadedData) {
        toast({
          title: 'Ошибка при открытии сценария',
          description: filePath,
          status: 'error',
          duration: 2200,
        });
        return;
      }

      reset();
      setCostumesData([]);
      setPlaybackDurationMs(0);
      setAudioSegments([]);
      setAudioLoadError('');
      setScenarioFile({
        filename: filePath,
        opened: true,
        saved: true,
        data: normalizeScenarioData(loadedData, finder.patterns),
      });
      toast({
        title: 'Сценарий загружен',
        description: filePath,
        status: 'success',
        duration: 1200,
      });
    },
    [finder.patterns, loadJsonFile, reset, toast],
  );

  const promptScenarioLoad = useCallback(async () => {
    const dialogResult = await window.electron.openFile({
      title: 'Открыть сценарий',
      defaultPath: `${APP_DATA_FOLDERS.scenarios}/`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });

    if (dialogResult.canceled || !dialogResult.filePaths.length) {
      return;
    }

    await loadScenario(dialogResult.filePaths[0]);
  }, [loadScenario]);

  const playScenarioScreen = useCallback(async () => {
    if (!scenarioFile.data.length) {
      toast({
        title: 'Сценарий пуст',
        description: 'Добавьте хотя бы один костюм и паттерн',
        status: 'warning',
        duration: 2000,
      });
      return;
    }

    const playbackRows = await Promise.all(
      scenarioFile.data.map(async (row) => {
        const normalizedRow = normalizeScenarioRow(row);
        if (!hasPath(normalizedRow.costume)) {
          return null;
        }

        const [costumeData, mergedPattern] = await Promise.all([
          loadCostumeData(normalizedRow.costume),
          buildCombinedPattern({
            patternRefs: normalizedRow.patterns,
            loadPatternByPath: loadPatternFile,
            getTrackDuration: (trackPath) =>
              window.electron.trackDuration(trackPath),
          }),
        ]);

        if (!mergedPattern?.bigPattern || !costumeData) {
          return null;
        }

        return {
          id: normalizedRow.id,
          name: normalizedRow.costume,
          data: costumeData,
          bigPattern: mergedPattern.bigPattern,
          duration: mergedPattern.totalDuration,
        };
      }),
    );

    const validRows = playbackRows.filter(
      (entry) => entry?.data && entry?.bigPattern,
    );
    if (!validRows.length) {
      setCostumesData([]);
      setAudioSegments([]);
      setPlaybackDurationMs(0);
      toast({
        title: 'Нет данных для воспроизведения',
        description:
          'Проверьте, что у строк сценария заданы костюмы и валидные паттерны',
        status: 'warning',
        duration: 2400,
      });
      return;
    }

    const longestDuration = validRows.reduce(
      (maxDuration, entry) => Math.max(maxDuration, entry.duration),
      0,
    );

    const normalizedRows = scenarioFile.data.map((row) =>
      normalizeScenarioRow(row),
    );
    const sourceAudioRow = normalizedRows.find((row) =>
      (row.patterns || []).some((patternRef) => hasPath(patternRef.name)),
    );

    let scenarioAudioSegments = [];
    let scenarioAudioDuration = 0;
    if (sourceAudioRow) {
      const audioTimeline = await buildScenarioAudioSegments({
        patternRefs: sourceAudioRow.patterns,
        loadPatternByPath: loadPatternFile,
        getTrackDuration: (trackPath) =>
          window.electron.trackDuration(trackPath),
      });
      scenarioAudioSegments = audioTimeline.segments || [];
      scenarioAudioDuration = Number(audioTimeline.totalDuration || 0);
    }

    const playbackDuration = Math.max(longestDuration, scenarioAudioDuration);
    setCostumesData(validRows);
    setAudioLoadError('');
    setAudioSegments(scenarioAudioSegments);
    setPlaybackDurationMs(playbackDuration);
    if (playbackDuration > 0) {
      start(playbackDuration, 0);
    } else {
      reset();
    }
  }, [
    loadCostumeData,
    loadPatternFile,
    reset,
    scenarioFile.data,
    start,
    toast,
  ]);

  const createScenarioArchive = useCallback(async () => {
    const dialogResult = await window.electron.openFile({
      title: 'Выберите сценарий для архивации',
      defaultPath: `${APP_DATA_FOLDERS.scenarios}/`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });

    if (dialogResult.canceled || !dialogResult.filePaths.length) {
      return;
    }

    const archiveResult = await window.electron.createScenarioArchive(
      dialogResult.filePaths[0],
    );

    if (!archiveResult?.success) {
      toast({
        title: 'Ошибка формирования архива',
        description: String(archiveResult?.error || 'Неизвестная ошибка'),
        status: 'error',
        duration: 2500,
      });
      return;
    }

    toast({
      title: 'Архив сформирован',
      description: archiveResult.archivePath,
      status: 'success',
      duration: 1800,
    });
  }, [toast]);

  const queueScenarioForMcu = useCallback(
    async (mode) => {
      if (!scenarioFile.data.length) {
        toast({
          title: 'Сценарий пуст',
          description: 'Добавьте данные перед отправкой на МК',
          status: 'warning',
          duration: 2000,
        });
        return;
      }

      if (!mcu?.sendScenario) {
        toast({
          title: 'MCU API недоступен',
          status: 'error',
          duration: 2000,
        });
        return;
      }

      if (mode === 'play') {
        // Для режима "на костюмах" параллельно запускаем экранный playback,
        // чтобы музыка и визуал шли так же, как при "на экране".
        playScenarioScreen().catch(() => null);
      }

      const result = await mcu.sendScenario({
        scenarioData: scenarioFile.data,
        mode,
        deviceConfig: {
          transport: settingsApi.settings.mcu.transport,
          protocolMode: settingsApi.settings.mcu.protocolMode,
          usbDispatchMode: settingsApi.settings.mcu.usbDispatchMode,
          ledBrightnessPercent: settingsApi.settings.mcu.ledBrightnessPercent,
          boardProfile: settingsApi.settings.mcu.boardProfile,
          baudRate: settingsApi.settings.mcu.baudRate,
          ledPinMap: settingsApi.settings.mcu.ledPinMap,
          allowD0: settingsApi.settings.mcu.allowD0,
          wifi: settingsApi.settings.mcu.wifi,
        },
      });

      if (result?.cancelled) {
        toast({
          title: 'Передача остановлена',
          description: String(
            result?.error || 'Операция прервана пользователем',
          ),
          status: 'info',
          duration: 1800,
        });
        return;
      }

      if (!result?.success) {
        const errorDescription = hasPath(result?.deviceResponse)
          ? `${String(result?.error || 'Неизвестная ошибка')}\n${String(result.deviceResponse)}`
          : String(result?.error || 'Неизвестная ошибка');
        toast({
          title: 'Ошибка передачи на МК',
          description: errorDescription,
          status: 'error',
          duration: 2500,
        });
        return;
      }

      const hasSendWarning = hasPath(result?.warning);
      const baseSuccessDescription =
        (Array.isArray(result.sentPorts) && result.sentPorts.length > 1
          ? `Плат получило данные: ${result.sentPorts.length}`
          : '') ||
        result.portPath ||
        result.auditFilePath ||
        `${result.sentBytes || 0} байт`;
      let successTitle = 'Сценарий отправлен на костюмы';
      if (hasSendWarning) {
        successTitle = 'Данные отправлены, но МК не ответил';
      } else if (mode === 'play') {
        successTitle = 'Сценарий отправлен для воспроизведения';
      }

      toast({
        title: successTitle,
        description: hasSendWarning
          ? `${String(result.warning)}\n${baseSuccessDescription}`
          : baseSuccessDescription,
        status: hasSendWarning ? 'warning' : 'success',
        duration: hasSendWarning ? 3800 : 2200,
      });
    },
    [
      mcu,
      settingsApi.settings.mcu.transport,
      settingsApi.settings.mcu.protocolMode,
      settingsApi.settings.mcu.usbDispatchMode,
      settingsApi.settings.mcu.ledBrightnessPercent,
      scenarioFile.data,
      settingsApi.settings.mcu.allowD0,
      settingsApi.settings.mcu.baudRate,
      settingsApi.settings.mcu.boardProfile,
      settingsApi.settings.mcu.ledPinMap,
      settingsApi.settings.mcu.wifi,
      playScenarioScreen,
      toast,
    ],
  );

  const stopScenarioPlayback = useCallback(async () => {
    pause();
    if (playbackDurationMs > 0) {
      seek(0);
    }

    if (!isMcuConnected) {
      toast({
        title: 'Воспроизведение остановлено',
        description: 'Экран остановлен',
        status: 'info',
        duration: 1800,
      });
      return;
    }

    if (mcu?.stopScenario) {
      const stopResult = await mcu.stopScenario();
      if (stopResult?.success) {
        toast({
          title: 'Воспроизведение остановлено',
          description: 'Передача прервана, ленты выключены',
          status: 'success',
          duration: 1800,
        });
        return;
      }

      toast({
        title: 'Остановка выполнена частично',
        description: String(
          stopResult?.error ||
            'Не удалось подтвердить остановку на всех платах',
        ),
        status: 'warning',
        duration: 2800,
      });
    }

    if (!mcu?.testLed) {
      return;
    }

    const result = await mcu.testLed({
      color: '#000000',
      deviceConfig: {
        transport: settingsApi.settings.mcu.transport,
        protocolMode: settingsApi.settings.mcu.protocolMode,
        usbDispatchMode: settingsApi.settings.mcu.usbDispatchMode,
        ledBrightnessPercent: settingsApi.settings.mcu.ledBrightnessPercent,
        boardProfile: settingsApi.settings.mcu.boardProfile,
        baudRate: settingsApi.settings.mcu.baudRate,
        ledPinMap: settingsApi.settings.mcu.ledPinMap,
        allowD0: settingsApi.settings.mcu.allowD0,
        wifi: settingsApi.settings.mcu.wifi,
      },
    });

    if (!result?.success) {
      toast({
        title: 'Экран остановлен, но выключение лент не подтверждено',
        description: String(result?.error || 'Неизвестная ошибка'),
        status: 'warning',
        duration: 2800,
      });
      return;
    }

    toast({
      title: 'Воспроизведение остановлено',
      description: 'Ленты выключены',
      status: 'success',
      duration: 1800,
    });
  }, [
    isMcuConnected,
    mcu,
    pause,
    playbackDurationMs,
    seek,
    settingsApi.settings.mcu.allowD0,
    settingsApi.settings.mcu.baudRate,
    settingsApi.settings.mcu.boardProfile,
    settingsApi.settings.mcu.ledPinMap,
    settingsApi.settings.mcu.protocolMode,
    settingsApi.settings.mcu.usbDispatchMode,
    settingsApi.settings.mcu.ledBrightnessPercent,
    settingsApi.settings.mcu.transport,
    settingsApi.settings.mcu.wifi,
    toast,
  ]);

  const noop = useCallback(() => {}, []);

  const getAudioMimeType = useCallback((filePath) => {
    const normalizedPath = String(filePath || '').toLowerCase();
    if (normalizedPath.endsWith('.wav')) {
      return 'audio/wav';
    }

    return 'audio/mpeg';
  }, []);

  const revokeAudioObjectUrls = useCallback(() => {
    if (!objectUrlPoolRef.current.length) {
      return;
    }

    objectUrlPoolRef.current.forEach((objectUrl) => {
      URL.revokeObjectURL(objectUrl);
    });
    objectUrlPoolRef.current = [];
  }, []);

  const handleScenarioSeek = useCallback(
    (nextTimeMs) => {
      if (playbackDurationMs <= 0) {
        return;
      }

      const targetTime = Math.max(
        0,
        Math.min(playbackDurationMs, Number(nextTimeMs) || 0),
      );
      if (isPlaying) {
        start(playbackDurationMs, targetTime);
      } else {
        seek(targetTime);
      }
    },
    [isPlaying, playbackDurationMs, seek, start],
  );

  const generateScenarioFromMusic = useCallback(() => {
    if (!hasPath(generatorMusicPath)) {
      toast({
        title: 'Музыка не выбрана',
        description: 'Выберите трек для генерации сценария',
        status: 'warning',
        duration: 2000,
      });
      return;
    }

    const generated = generateMusicMatchedScenario({
      musicPath: generatorMusicPath,
      patternCatalog: finder.patterns,
    });
    if (!generated.rows.length) {
      toast({
        title: 'Не удалось сгенерировать сценарий',
        description:
          generated.reason === 'no-patterns-for-music'
            ? 'Для выбранного трека нет готовых паттернов'
            : 'Проверьте доступность паттернов и костюмов',
        status: 'warning',
        duration: 2400,
      });
      return;
    }

    reset();
    setCostumesData([]);
    setPlaybackDurationMs(0);
    setAudioSegments([]);
    setAudioLoadError('');
    setScenarioFile({
      filename: null,
      opened: true,
      saved: false,
      data: generated.rows,
    });
    toast({
      title: 'Сценарий сгенерирован',
      description: `Костюмов: ${generated.rows.length}, паттернов: ${generated.usedPatternCount}`,
      status: 'success',
      duration: 1800,
    });
  }, [finder.patterns, generatorMusicPath, reset, toast]);

  useEffect(() => {
    if (onScenarioDirtyChange) {
      onScenarioDirtyChange(hasUnsavedScenario);
    }
  }, [hasUnsavedScenario, onScenarioDirtyChange]);

  useEffect(() => {
    if (!hasPath(generatorMusicPath) && finder.music.length > 0) {
      setGeneratorMusicPath(finder.music[0].filePath);
    }
  }, [finder.music, generatorMusicPath]);

  useEffect(() => {
    let cancelled = false;

    const loadAudioBlobs = async () => {
      revokeAudioObjectUrls();
      setAudioBlobUrls({});
      setAudioLoadError('');

      const uniquePaths = Array.from(
        new Set(
          (Array.isArray(audioSegments) ? audioSegments : [])
            .map((segment) => segment.musicPath)
            .filter((musicPath) => hasPath(musicPath)),
        ),
      );
      if (!uniquePaths.length) {
        return;
      }

      const loadedAudioEntries = await Promise.all(
        uniquePaths.map(async (musicPath) => {
          const readResult = await window.electron.readRawFile(musicPath);
          if (!readResult?.success) {
            return {
              musicPath,
              objectUrl: '',
              errorMessage: `Не удалось загрузить аудио: ${musicPath} (${String(readResult?.error || 'ошибка')})`,
            };
          }

          const audioBlob = new Blob([readResult.data], {
            type: getAudioMimeType(musicPath),
          });
          return {
            musicPath,
            objectUrl: URL.createObjectURL(audioBlob),
            errorMessage: '',
          };
        }),
      );

      const nextAudioBlobUrls = {};
      let firstErrorMessage = '';
      loadedAudioEntries.forEach((entry) => {
        if (hasPath(entry.objectUrl)) {
          objectUrlPoolRef.current.push(entry.objectUrl);
          nextAudioBlobUrls[entry.musicPath] = entry.objectUrl;
        } else if (!hasPath(firstErrorMessage) && hasPath(entry.errorMessage)) {
          firstErrorMessage = entry.errorMessage;
        }
      });

      if (!cancelled) {
        if (hasPath(firstErrorMessage)) {
          setAudioLoadError(firstErrorMessage);
        }
        setAudioBlobUrls(nextAudioBlobUrls);
      }
    };

    loadAudioBlobs();

    return () => {
      cancelled = true;
    };
  }, [audioSegments, getAudioMimeType, revokeAudioObjectUrls]);

  useEffect(() => {
    const audioElement = audioElementRef.current;
    if (!audioElement) {
      return;
    }

    const activeSegment = (audioSegments || []).find(
      (segment) =>
        currentTime >= Number(segment.startMs) &&
        currentTime < Number(segment.endMs),
    );
    if (!activeSegment) {
      audioElement.pause();
      return;
    }

    const sourceUrl = audioBlobUrls[activeSegment.musicPath];
    if (!hasPath(sourceUrl)) {
      audioElement.pause();
      return;
    }

    const segmentKey = `${activeSegment.musicPath}:${activeSegment.startMs}`;
    if (audioElement.dataset.segmentKey !== segmentKey) {
      audioElement.dataset.segmentKey = segmentKey;
      audioElement.src = sourceUrl;
      audioElement.load();
    }

    const targetSeconds = Math.max(
      0,
      (currentTime - Number(activeSegment.startMs)) / 1000,
    );
    if (
      Number.isFinite(targetSeconds) &&
      Math.abs((audioElement.currentTime || 0) - targetSeconds) > 0.22
    ) {
      try {
        audioElement.currentTime = targetSeconds;
      } catch (error) {
        audioElement.pause();
      }
    }

    if (isPlaying) {
      const playPromise = audioElement.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => null);
      }
    } else {
      audioElement.pause();
    }
  }, [audioBlobUrls, audioSegments, currentTime, isPlaying]);

  useEffect(
    () => () => {
      const audioElement = audioElementRef.current;
      if (audioElement) {
        audioElement.pause();
        audioElement.removeAttribute('src');
      }
      revokeAudioObjectUrls();
    },
    [revokeAudioObjectUrls],
  );

  useEffect(
    () => () => {
      if (onScenarioDirtyChange) {
        onScenarioDirtyChange(false);
      }
    },
    [onScenarioDirtyChange],
  );

  return (
    <Stack spacing={3}>
      <UnsavedChangesDialog
        isOpen={unsavedDialog.isOpen}
        title="Сценарий не сохранен"
        message={unsavedDialog.message}
        onConfirm={unsavedDialog.confirm}
        onCancel={unsavedDialog.cancel}
      />

      <Card>
        <CardBody p={3}>
          <Stack spacing={2}>
            <Box>
              <Heading size="xs">Работа со сценариями</Heading>
              <Text fontSize="xs" color="slate.600">
                Создайте последовательность паттернов и управляйте
                воспроизведением на экране и на костюмах
              </Text>
            </Box>
            <McuConnectionPanel
              mcu={mcu}
              transportMode={settingsApi.settings.mcu.transport}
              onChangeTransportMode={settingsApi.setMcuTransport}
              protocolMode={settingsApi.settings.mcu.protocolMode}
              onChangeProtocolMode={settingsApi.setMcuProtocolMode}
              usbDispatchMode={settingsApi.settings.mcu.usbDispatchMode}
              onChangeUsbDispatchMode={settingsApi.setMcuUsbDispatchMode}
              ledBrightnessPercent={
                settingsApi.settings.mcu.ledBrightnessPercent
              }
              onChangeLedBrightnessPercent={
                settingsApi.setMcuLedBrightnessPercent
              }
              baudRate={settingsApi.settings.mcu.baudRate}
              onChangeBaudRate={settingsApi.setMcuBaudRate}
              boardProfile={settingsApi.settings.mcu.boardProfile}
              ledPinMap={settingsApi.settings.mcu.ledPinMap}
              pinOptions={WEMOS_LED_PIN_OPTIONS}
              channelLabels={WEMOS_LED_CHANNELS}
              allowD0={settingsApi.settings.mcu.allowD0}
              onChangeAllowD0={settingsApi.setMcuAllowD0}
              onChangeLedPin={settingsApi.setMcuLedPin}
              wifiSettings={settingsApi.settings.mcu.wifi}
              onChangeWifiTargets={settingsApi.setMcuWifiTargets}
              onChangeWifiProtocol={settingsApi.setMcuWifiProtocol}
              onChangeWifiPort={settingsApi.setMcuWifiPort}
              onChangeWifiConnectPath={settingsApi.setMcuWifiConnectPath}
              onChangeWifiSendPath={settingsApi.setMcuWifiSendPath}
              onChangeWifiTimeoutMs={settingsApi.setMcuWifiTimeoutMs}
              testLedColor={settingsApi.settings.mcu.testLedColor}
              onChangeTestLedColor={settingsApi.setMcuTestLedColor}
              compact
            />
          </Stack>
        </CardBody>
      </Card>

      <Card>
        <CardBody p={3}>
          <Stack spacing={2}>
            <Wrap spacing={1.5}>
              <WrapItem>
                <Button
                  size="sm"
                  onClick={() =>
                    unsavedDialog.requestConfirmation(
                      createScenarioInternal,
                      'Создать новый сценарий и потерять текущие несохраненные изменения?',
                    )
                  }
                >
                  Создать сценарий
                </Button>
              </WrapItem>

              {scenarioOpened && (
                <>
                  <WrapItem>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        unsavedDialog.requestConfirmation(
                          closeScenarioInternal,
                          'Закрыть сценарий и потерять несохраненные изменения?',
                        )
                      }
                    >
                      Закрыть сценарий
                    </Button>
                  </WrapItem>
                  <WrapItem>
                    <Button size="sm" onClick={saveScenario}>
                      Сохранить сценарий
                    </Button>
                  </WrapItem>
                  <WrapItem>
                    <Button size="sm" onClick={playScenarioScreen}>
                      Воспроизвести на экране
                    </Button>
                  </WrapItem>
                  <WrapItem>
                    <Button
                      size="sm"
                      variant="outline"
                      isDisabled={costumesData.length === 0}
                      onClick={toggle}
                    >
                      {isPlaying ? 'Пауза' : 'Продолжить'}
                    </Button>
                  </WrapItem>
                  <WrapItem>
                    <Button
                      size="sm"
                      variant="outline"
                      isDisabled={!isPlaying && !isMcuConnected}
                      isLoading={isMcuTestingLed}
                      onClick={stopScenarioPlayback}
                    >
                      Стоп
                    </Button>
                  </WrapItem>
                  <WrapItem>
                    <Button
                      size="sm"
                      isDisabled={!isMcuConnected || isMcuSending}
                      isLoading={isMcuSending}
                      onClick={() => queueScenarioForMcu('play')}
                    >
                      Воспроизвести на костюмах
                    </Button>
                  </WrapItem>
                  <WrapItem>
                    <Button
                      size="sm"
                      variant="outline"
                      isDisabled={!isMcuConnected || isMcuSending}
                      isLoading={isMcuSending}
                      onClick={() => queueScenarioForMcu('upload')}
                    >
                      Передача данных на костюмы
                    </Button>
                  </WrapItem>
                  <WrapItem>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={createScenarioArchive}
                    >
                      Сформировать архив сценария
                    </Button>
                  </WrapItem>
                  <WrapItem>
                    <Button
                      size="sm"
                      isDisabled
                      variant="outline"
                      onClick={noop}
                    >
                      Тест костюмов
                    </Button>
                  </WrapItem>
                </>
              )}

              <WrapItem>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    unsavedDialog.requestConfirmation(
                      promptScenarioLoad,
                      'Открыть другой сценарий и потерять текущие несохраненные изменения?',
                    )
                  }
                >
                  Загрузить сценарий
                </Button>
              </WrapItem>
            </Wrap>

            <HStack alignItems="center" flexWrap="wrap" spacing={2}>
              <InputGroup size="sm" maxW="520px">
                <InputLeftAddon>Музыка для генерации</InputLeftAddon>
                <Select
                  placeholder="---"
                  value={generatorMusicPath}
                  onChange={(event) =>
                    setGeneratorMusicPath(event.target.value)
                  }
                >
                  {finder.music.map((musicEntry) => (
                    <option
                      key={musicEntry.filePath}
                      value={musicEntry.filePath}
                    >
                      {musicEntry.name}
                    </option>
                  ))}
                  {hasPath(generatorMusicPath) &&
                    !finder.music.some(
                      (musicEntry) =>
                        normalizePath(musicEntry.filePath) ===
                        normalizePath(generatorMusicPath),
                    ) && (
                      <option value={generatorMusicPath}>
                        {generatorMusicPath}
                      </option>
                    )}
                </Select>
              </InputGroup>

              <Button
                size="sm"
                isDisabled={!hasPath(generatorMusicPath)}
                onClick={() =>
                  unsavedDialog.requestConfirmation(
                    generateScenarioFromMusic,
                    'Сгенерировать новый сценарий на основе выбранной музыки?',
                  )
                }
              >
                Сгенерировать сценарий по музыке
              </Button>
            </HStack>
            <Text fontSize="11px" color="slate.600">
              Генератор использует готовые паттерны, привязанные к выбранному
              треку, и автоматически подбирает совместимые костюмы
            </Text>
          </Stack>
        </CardBody>
      </Card>

      {scenarioOpened && (
        <Card>
          <CardBody p={3}>
            <Stack spacing={3}>
              <Box>
                <Heading size="xs">Редактор сценария</Heading>
                <Text fontSize="xs" color="slate.600">
                  Настройте порядок костюмов, паттернов и пауз
                </Text>
              </Box>
              <ScenarioEditor
                scenario={scenarioFile.data}
                changeScenario={(data) => {
                  setScenarioFile((prev) => ({
                    ...prev,
                    data: normalizeScenarioData(data, finder.patterns),
                    saved: false,
                  }));
                }}
                finder={finder}
              />
            </Stack>
          </CardBody>
        </Card>
      )}

      {scenarioOpened && costumesData.length > 0 && (
        <Card>
          <CardBody p={3}>
            <Stack spacing={2}>
              <HStack justifyContent="space-between" flexWrap="wrap">
                <Heading as="h3" size="xs">
                  Предпросмотр воспроизведения
                </Heading>
                <Text fontSize="xs" color="slate.600">
                  Текущее время: {(currentTime / 1000).toFixed(2)} сек
                </Text>
              </HStack>
              <HStack spacing={2} alignItems="center" flexWrap="wrap">
                <Button
                  size="xs"
                  variant={isPlaying ? 'solid' : 'outline'}
                  isDisabled={playbackDurationMs <= 0}
                  onClick={toggle}
                >
                  {isPlaying ? 'Пауза' : 'Продолжить'}
                </Button>
                <Button
                  size="xs"
                  variant="outline"
                  isDisabled={playbackDurationMs <= 0}
                  onClick={() => handleScenarioSeek(currentTime - 5000)}
                >
                  -5 сек
                </Button>
                <Input
                  flex="1"
                  minW="220px"
                  size="sm"
                  type="range"
                  min={0}
                  max={Math.max(playbackDurationMs, 1)}
                  step={200}
                  value={Math.max(
                    0,
                    Math.min(currentTime, Math.max(playbackDurationMs, 1)),
                  )}
                  onChange={(event) =>
                    handleScenarioSeek(
                      Number.parseInt(String(event.target.value || '0'), 10),
                    )
                  }
                />
                <Button
                  size="xs"
                  variant="outline"
                  isDisabled={playbackDurationMs <= 0}
                  onClick={() => handleScenarioSeek(currentTime + 5000)}
                >
                  +5 сек
                </Button>
                <Text fontSize="xs" color="slate.600" minW="130px">
                  {(Math.max(0, currentTime) / 1000).toFixed(2)} /{' '}
                  {(Math.max(0, playbackDurationMs) / 1000).toFixed(2)} сек
                </Text>
              </HStack>
              {audioSegments.length > 0 && (
                <Text fontSize="11px" color="slate.600">
                  Аудиодорожка синхронизирована со сценарием. Можно листать
                  ползунком, звук подстроится автоматически.
                </Text>
              )}
              {audioLoadError && (
                <Text fontSize="11px" color="red.500">
                  {audioLoadError}
                </Text>
              )}
              <audio
                ref={audioElementRef}
                preload="auto"
                style={{ display: 'none' }}
              >
                <track kind="captions" />
              </audio>
              <Stack overflowY="auto" maxH="560px" pr={1} spacing={3}>
                {costumesData.slice(0, 6).map((costume) => (
                  <Stack key={costume.id} spacing={1.5}>
                    <Heading as="h4" size="xs" color="slate.700">
                      {costume.name}
                    </Heading>
                    <CostumeViewer
                      selection={[]}
                      costume={costume.data}
                      pattern={costume.bigPattern}
                      currentTime={currentTime}
                      onChangeSelection={noop}
                    />
                  </Stack>
                ))}
              </Stack>
            </Stack>
          </CardBody>
        </Card>
      )}
    </Stack>
  );
}

export default ScenarioPage;
