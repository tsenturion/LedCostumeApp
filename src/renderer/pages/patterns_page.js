import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardBody,
  HStack,
  InputGroup,
  InputLeftAddon,
  Select,
  Stack,
  Text,
  useToast,
} from '@chakra-ui/react';
import CostumeViewer from '../components/costume_viewer';
import AudioTimeline from '../components/audio_timeline';
import { APP_DATA_FOLDERS, hasPath, normalizePath } from '../../utils';
import {
  EMPTY_PATTERN,
  ensurePatternPayload,
  getPatternCostumePath,
  getPatternMusicPath,
} from '../services/pattern_service';
import { normalizeCostumeDocument } from '../services/costume_service';
import { generateMusicMatchedPattern } from '../services/generator_service';

const EMPTY_ASSET = {
  filename: '',
  data: null,
  opened: false,
};

const EMPTY_PATTERN_FILE = {
  filename: '',
  opened: false,
  saved: true,
};

const collectAvailableLeds = (costumeData) => {
  if (!costumeData) {
    return [];
  }

  const normalizedCostume = normalizeCostumeDocument(costumeData);
  const result = [];

  (normalizedCostume.parts || []).forEach((part) => {
    (part.leds_positions || []).forEach((_, index) => {
      result.push(`${part.name}_${index}`);
    });
  });

  return result;
};

function PatternsPage({ finder, onPatternDirtyChange, settingsApi }) {
  const toast = useToast();

  const [currentTime, setCurrentTime] = useState(0);
  const [selectedCostume, setSelectedCostume] = useState(EMPTY_ASSET);
  const [selectedMusic, setSelectedMusic] = useState(EMPTY_ASSET);
  const [ledSelection, setLedSelection] = useState([]);
  const [patternFile, setPatternFile] = useState(EMPTY_PATTERN_FILE);
  const [pattern, setPattern] = useState(null);
  const [isGeneratingPattern, setIsGeneratingPattern] = useState(false);

  const patternOpened = Boolean(patternFile.opened && pattern);
  const isDirty = Boolean(patternFile.opened && !patternFile.saved);

  const availableLeds = useMemo(
    () => collectAvailableLeds(selectedCostume.data),
    [selectedCostume.data],
  );

  const markDirty = useCallback(() => {
    setPatternFile((prev) => ({ ...prev, saved: false }));
  }, []);

  const handlePatternUpdate = useCallback(
    (nextPattern) => {
      setPattern(nextPattern);
      markDirty();
    },
    [markDirty],
  );

  const confirmDiscard = useCallback(
    (message) => {
      if (!isDirty) {
        return true;
      }
      return window.confirm(message);
    },
    [isDirty],
  );

  const showError = useCallback(
    (title, description) => {
      toast({ title, description, status: 'error', duration: 2500 });
    },
    [toast],
  );

  const loadCostume = useCallback(
    async (filePath) => {
      if (!hasPath(filePath)) {
        setSelectedCostume(EMPTY_ASSET);
        return null;
      }

      const readResult = await window.electron.readFile(filePath);
      if (!readResult.success) {
        showError('Ошибка чтения костюма', String(readResult.error));
        return null;
      }

      try {
        const parsedCostume = JSON.parse(readResult.data);
        setSelectedCostume({
          filename: filePath,
          opened: true,
          data: parsedCostume,
        });
        return parsedCostume;
      } catch (error) {
        showError('Ошибка JSON костюма', String(error));
        return null;
      }
    },
    [showError],
  );

  const loadMusic = useCallback(
    async (filePath) => {
      if (!hasPath(filePath)) {
        setSelectedMusic(EMPTY_ASSET);
        return null;
      }

      const readResult = await window.electron.readRawFile(filePath);
      if (!readResult.success) {
        showError('Ошибка чтения музыки', `${filePath}: ${readResult.error}`);
        return null;
      }

      const nextMusic = {
        filename: filePath,
        opened: true,
        data: readResult.data,
      };
      setSelectedMusic(nextMusic);
      return nextMusic;
    },
    [showError],
  );

  const resolveCatalogPath = useCallback((rawPath, entries) => {
    if (!hasPath(rawPath)) {
      return '';
    }

    const matchedEntry = (Array.isArray(entries) ? entries : []).find(
      (entry) => normalizePath(entry.filePath) === normalizePath(rawPath),
    );

    return matchedEntry ? matchedEntry.filePath : rawPath;
  }, []);

  const loadPattern = useCallback(
    async (filePath) => {
      if (!hasPath(filePath)) {
        return;
      }

      const readResult = await window.electron.readFile(filePath);
      if (!readResult.success) {
        showError('Ошибка чтения паттерна', String(readResult.error));
        return;
      }

      try {
        const parsed = ensurePatternPayload(JSON.parse(readResult.data));
        const nextPattern =
          parsed?.pattern && Array.isArray(parsed.pattern.seqs)
            ? parsed.pattern
            : { ...EMPTY_PATTERN };

        setPattern(nextPattern);
        setPatternFile({
          filename: filePath,
          opened: true,
          saved: true,
        });

        const rawMusicPath = getPatternMusicPath(parsed);
        const rawCostumePath = getPatternCostumePath(parsed);
        const musicPath = resolveCatalogPath(rawMusicPath, finder.music);
        const costumePath = resolveCatalogPath(rawCostumePath, finder.costumes);

        const loaders = [];
        if (hasPath(musicPath)) {
          loaders.push(loadMusic(musicPath));
        } else {
          setSelectedMusic(EMPTY_ASSET);
        }

        if (hasPath(costumePath)) {
          loaders.push(loadCostume(costumePath));
        } else {
          setSelectedCostume(EMPTY_ASSET);
        }

        if (loaders.length) {
          await Promise.all(loaders);
        }
      } catch (error) {
        showError('Ошибка JSON паттерна', String(error));
      }
    },
    [
      finder.costumes,
      finder.music,
      loadCostume,
      loadMusic,
      resolveCatalogPath,
      showError,
    ],
  );

  const handleOpenPattern = useCallback(async () => {
    if (
      !confirmDiscard(
        'Открыть другой паттерн и потерять несохраненные изменения?',
      )
    ) {
      return;
    }

    const dialogResult = await window.electron.openFile({
      title: 'Открыть паттерн',
      defaultPath:
        patternFile.filename || `${APP_DATA_FOLDERS.patterns}/led_pattern.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });

    if (dialogResult.canceled || !dialogResult.filePaths.length) {
      return;
    }

    await loadPattern(dialogResult.filePaths[0]);
  }, [confirmDiscard, loadPattern, patternFile.filename]);

  const newPattern = useCallback(() => {
    if (
      !confirmDiscard(
        'Создать новый паттерн и потерять несохраненные изменения?',
      )
    ) {
      return;
    }

    setSelectedCostume(EMPTY_ASSET);
    setSelectedMusic(EMPTY_ASSET);
    setLedSelection([]);
    setCurrentTime(0);
    setPattern({ ...EMPTY_PATTERN });
    setPatternFile({
      filename: '',
      opened: true,
      saved: false,
    });
  }, [confirmDiscard]);

  const closePattern = useCallback(() => {
    if (
      !confirmDiscard('Закрыть паттерн и потерять несохраненные изменения?')
    ) {
      return;
    }

    setSelectedCostume(EMPTY_ASSET);
    setSelectedMusic(EMPTY_ASSET);
    setLedSelection([]);
    setCurrentTime(0);
    setPattern(null);
    setPatternFile(EMPTY_PATTERN_FILE);
  }, [confirmDiscard]);

  const savePattern = useCallback(async () => {
    if (!patternOpened || !pattern) {
      return;
    }

    const dialogResult = await window.electron.saveFile({
      title: 'Сохранить паттерн',
      defaultPath:
        patternFile.filename || `${APP_DATA_FOLDERS.patterns}/led_pattern.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });

    if (dialogResult.canceled || !dialogResult.filePath) {
      return;
    }

    const payload = JSON.stringify(
      {
        music: {
          filename: selectedMusic.filename,
        },
        musicTrack: {
          audioFile: selectedMusic.filename,
        },
        costume: {
          filename: selectedCostume.filename,
        },
        pattern,
      },
      null,
      2,
    );

    const writeResult = await window.electron.writeFile(
      dialogResult.filePath,
      payload,
    );
    if (!writeResult.success) {
      showError('Ошибка при сохранении паттерна', String(writeResult.error));
      return;
    }

    setPatternFile({
      filename: dialogResult.filePath,
      opened: true,
      saved: true,
    });

    toast({
      title: 'Паттерн сохранен',
      description: dialogResult.filePath,
      status: 'success',
      duration: 1500,
    });
  }, [
    pattern,
    patternFile.filename,
    patternOpened,
    selectedCostume.filename,
    selectedMusic.filename,
    showError,
    toast,
  ]);

  const generatePatternFromMusic = useCallback(async () => {
    if (!hasPath(selectedMusic.filename)) {
      showError('Музыка не выбрана', 'Выберите файл музыки для генерации');
      return;
    }

    if (!availableLeds.length) {
      showError('Костюм не выбран', 'Сначала выберите костюм с LED');
      return;
    }

    setIsGeneratingPattern(true);
    try {
      const trackDurationResult = await window.electron.trackDuration(
        selectedMusic.filename,
      );
      const generated = await generateMusicMatchedPattern({
        audioBinary: selectedMusic.data,
        trackDurationMs:
          trackDurationResult?.success &&
          Number.isFinite(trackDurationResult.ms)
            ? trackDurationResult.ms
            : 0,
        availableLeds,
      });

      setPattern(generated);
      markDirty();
      toast({
        title: 'Паттерн сгенерирован',
        status: 'success',
        duration: 1200,
      });
    } catch (error) {
      showError('Ошибка генерации паттерна', String(error));
    } finally {
      setIsGeneratingPattern(false);
    }
  }, [
    availableLeds,
    markDirty,
    selectedMusic.data,
    selectedMusic.filename,
    showError,
    toast,
  ]);

  useEffect(() => {
    if (!onPatternDirtyChange) {
      return;
    }
    onPatternDirtyChange(isDirty);
  }, [isDirty, onPatternDirtyChange]);

  useEffect(
    () => () => {
      if (onPatternDirtyChange) {
        onPatternDirtyChange(false);
      }
    },
    [onPatternDirtyChange],
  );

  return (
    <Stack spacing={3}>
      <Box display="inline-flex" alignItems="center" flexWrap="wrap" gap={2}>
        <Button size="sm" onClick={handleOpenPattern}>
          Открыть паттерн
        </Button>
        <Button size="sm" variant="outline" onClick={newPattern}>
          Новый паттерн
        </Button>
        {patternFile.opened && (
          <>
            <Button size="sm" variant="outline" onClick={closePattern}>
              Закрыть паттерн
            </Button>
            <Button
              size="sm"
              onClick={savePattern}
              isDisabled={patternFile.saved}
            >
              Сохранить паттерн
            </Button>
            <Button
              size="sm"
              variant="outline"
              isLoading={isGeneratingPattern}
              isDisabled={
                !hasPath(selectedMusic.filename) || !availableLeds.length
              }
              onClick={generatePatternFromMusic}
            >
              Сгенерировать по музыке
            </Button>
          </>
        )}
      </Box>

      {patternFile.opened && (
        <Card>
          <CardBody p={3}>
            <HStack spacing={2} alignItems="stretch" flexWrap="wrap">
              <InputGroup size="sm" maxW="460px">
                <InputLeftAddon>Музыка</InputLeftAddon>
                <Select
                  value={selectedMusic.filename || ''}
                  placeholder="---"
                  onChange={async (event) => {
                    const filePath = event.target.value;
                    if (!hasPath(filePath)) {
                      setSelectedMusic(EMPTY_ASSET);
                      markDirty();
                      return;
                    }
                    await loadMusic(filePath);
                    markDirty();
                  }}
                >
                  {finder.music.map((entry) => (
                    <option key={entry.filePath} value={entry.filePath}>
                      {entry.name}
                    </option>
                  ))}
                  {hasPath(selectedMusic.filename) &&
                    !finder.music.some(
                      (entry) =>
                        normalizePath(entry.filePath) ===
                        normalizePath(selectedMusic.filename),
                    ) && (
                      <option value={selectedMusic.filename}>
                        {selectedMusic.filename}
                      </option>
                    )}
                </Select>
              </InputGroup>

              <InputGroup size="sm" maxW="460px">
                <InputLeftAddon>Костюм</InputLeftAddon>
                <Select
                  value={selectedCostume.filename || ''}
                  placeholder="---"
                  onChange={async (event) => {
                    const filePath = event.target.value;
                    if (!hasPath(filePath)) {
                      setSelectedCostume(EMPTY_ASSET);
                      markDirty();
                      return;
                    }
                    await loadCostume(filePath);
                    markDirty();
                  }}
                >
                  {finder.costumes.map((entry) => (
                    <option key={entry.filePath} value={entry.filePath}>
                      {entry.name}
                    </option>
                  ))}
                  {hasPath(selectedCostume.filename) &&
                    !finder.costumes.some(
                      (entry) =>
                        normalizePath(entry.filePath) ===
                        normalizePath(selectedCostume.filename),
                    ) && (
                      <option value={selectedCostume.filename}>
                        {selectedCostume.filename}
                      </option>
                    )}
                </Select>
              </InputGroup>
            </HStack>
          </CardBody>
        </Card>
      )}

      {pattern && selectedCostume.data && (
        <Card>
          <CardBody p={3}>
            <Text fontSize="sm" color="slate.600" mb={2}>
              Развертка костюма
            </Text>
            <CostumeViewer
              costume={selectedCostume.data}
              selection={ledSelection}
              onChangeSelection={setLedSelection}
              pattern={pattern}
              currentTime={currentTime}
            />
          </CardBody>
        </Card>
      )}

      {pattern && (
        <Card>
          <CardBody p={3}>
            <Text fontSize="sm" color="slate.600" mb={2}>
              Аудио и таймлайн
            </Text>
            <AudioTimeline
              audioFile={selectedMusic}
              initialItems={[]}
              initialGroups={[]}
              selection={ledSelection}
              onChangeSelection={setLedSelection}
              pattern={pattern}
              updatePattern={handlePatternUpdate}
              updateCurrentTime={setCurrentTime}
              showAllGroups={
                typeof settingsApi?.settings?.patternEditor?.showAllGroups ===
                'boolean'
                  ? settingsApi.settings.patternEditor.showAllGroups
                  : true
              }
              onShowAllGroupsChange={(nextValue) =>
                settingsApi?.setPatternShowAllGroups?.(nextValue)
              }
            />
          </CardBody>
        </Card>
      )}
    </Stack>
  );
}

export default PatternsPage;
