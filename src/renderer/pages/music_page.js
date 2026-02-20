import React, { useCallback, useRef } from 'react';
import {
  Box,
  Button,
  Card,
  CardBody,
  Heading,
  HStack,
  Stack,
  Text,
  useToast,
} from '@chakra-ui/react';
import PatternsPage from './patterns_page';
import { APP_DATA_FOLDERS, hasPath } from '../../utils';

function MusicPage({ finder, setFinder, onPatternDirtyChange, settingsApi }) {
  const toast = useToast();
  const patternsEditorRef = useRef(null);

  const refreshMusicCatalog = useCallback(async () => {
    const musicCatalog = await window.electron.readCatalog(
      APP_DATA_FOLDERS.music,
    );
    setFinder((prev) => ({
      ...prev,
      music: Array.isArray(musicCatalog) ? musicCatalog : prev.music,
    }));
  }, [setFinder]);

  const importMusicFile = useCallback(async () => {
    const dialogResult = await window.electron.openFile({
      title: 'Выберите музыкальный файл',
      defaultPath: APP_DATA_FOLDERS.music,
      filters: [
        { name: 'Audio', extensions: ['mp3', 'wav'] },
        { name: 'All Files', extensions: ['*'] },
      ],
    });

    if (dialogResult.canceled || !dialogResult.filePaths.length) {
      return;
    }

    const sourcePath = dialogResult.filePaths[0];
    if (!hasPath(sourcePath)) {
      return;
    }

    const importResult = await window.electron.importMusicFile(sourcePath);
    if (!importResult?.success) {
      toast({
        title: 'Ошибка импорта музыки',
        description: String(importResult?.error || 'Неизвестная ошибка'),
        status: 'error',
        duration: 2200,
      });
      return;
    }

    await refreshMusicCatalog();
    toast({
      title: 'Музыка загружена',
      description: importResult.filePath,
      status: 'success',
      duration: 1400,
    });
  }, [refreshMusicCatalog, toast]);

  const openPatternEditor = useCallback(() => {
    patternsEditorRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  }, []);

  return (
    <Stack spacing={4}>
      <Card>
        <CardBody>
          <Stack spacing={3}>
            <Box>
              <Heading size="sm">Музыка и паттерны</Heading>
              <Text fontSize="sm" color="slate.600">
                Загружайте аудио и редактируйте паттерны на временной шкале
              </Text>
            </Box>
            <HStack spacing={2} flexWrap="wrap">
              <Button onClick={openPatternEditor}>Редактор паттернов</Button>
              <Button variant="outline" onClick={importMusicFile}>
                Загрузить файл музыки
              </Button>
            </HStack>
          </Stack>
        </CardBody>
      </Card>

      <Box ref={patternsEditorRef}>
        <PatternsPage
          finder={finder}
          settingsApi={settingsApi}
          onPatternDirtyChange={onPatternDirtyChange}
        />
      </Box>
    </Stack>
  );
}

export default MusicPage;
