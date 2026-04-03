import React, { useCallback, useEffect, useRef } from 'react';
import { Box, Button, HStack, Text, useToast } from '@chakra-ui/react';
import { RepeatIcon } from '@chakra-ui/icons';
import { hasPath } from '../../utils';

const EMPTY_CATALOGS = {
  patterns: [],
  costumes: [],
  music: [],
  scenarios: [],
};
const CATALOGS_REFRESH_INTERVAL_MS = 10000;

function Finder({ setFinder }) {
  const toast = useToast();
  const refreshInFlightRef = useRef(false);

  const readPatternMeta = useCallback(async (patternEntry) => {
    if (!hasPath(patternEntry?.filePath)) {
      return {
        ...patternEntry,
        costumeFilename: null,
        musicFilename: null,
      };
    }

    const readResult = await window.electron.readFile(patternEntry.filePath);
    if (!readResult?.success) {
      return {
        ...patternEntry,
        costumeFilename: null,
        musicFilename: null,
      };
    }

    try {
      const parsedPattern = JSON.parse(readResult.data);
      return {
        ...patternEntry,
        costumeFilename: parsedPattern?.costume?.filename || null,
        musicFilename:
          parsedPattern?.music?.filename ||
          parsedPattern?.musicTrack?.audioFile ||
          null,
      };
    } catch (error) {
      return {
        ...patternEntry,
        costumeFilename: null,
        musicFilename: null,
      };
    }
  }, []);

  const refreshCatalogs = useCallback(
    async ({ silent = false } = {}) => {
      if (refreshInFlightRef.current) {
        return;
      }

      refreshInFlightRef.current = true;

      try {
        const patternsCatalog =
          await window.electron.readCatalog('data/patterns/');
        const costumes = await window.electron.readCatalog('data/costumes/');
        const music = await window.electron.readCatalog('data/music/');
        const scenarios = await window.electron.readCatalog('data/scenarios/');
        const patterns = Array.isArray(patternsCatalog)
          ? await Promise.all(patternsCatalog.map(readPatternMeta))
          : EMPTY_CATALOGS.patterns;
        setFinder((prev) => ({
          ...prev,
          patterns,
          costumes: Array.isArray(costumes)
            ? costumes
            : EMPTY_CATALOGS.costumes,
          music: Array.isArray(music) ? music : EMPTY_CATALOGS.music,
          scenarios: Array.isArray(scenarios)
            ? scenarios
            : EMPTY_CATALOGS.scenarios,
        }));
      } catch (error) {
        if (!silent) {
          toast({
            title: 'Не удалось обновить каталоги',
            description: String(error),
            status: 'error',
            duration: 2500,
          });
        }
      } finally {
        refreshInFlightRef.current = false;
      }
    },
    [readPatternMeta, setFinder, toast],
  );

  useEffect(() => {
    refreshCatalogs({ silent: true });

    const intervalId = window.setInterval(() => {
      refreshCatalogs({ silent: true });
    }, CATALOGS_REFRESH_INTERVAL_MS);

    const handleWindowFocus = () => {
      refreshCatalogs({ silent: true });
    };

    const handleVisibilityChange = () => {
      if (!document.hidden) {
        refreshCatalogs({ silent: true });
      }
    };

    window.addEventListener('focus', handleWindowFocus);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleWindowFocus);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [refreshCatalogs]);

  const handleManualRefresh = useCallback(() => {
    refreshCatalogs();
  }, [refreshCatalogs]);

  return (
    <Box>
      <HStack spacing={2}>
        <Button
          variant="outline"
          leftIcon={<RepeatIcon />}
          onClick={handleManualRefresh}
        >
          Обновить каталоги
        </Button>
        <Text fontSize="xs" color="slate.600">
          Сценарии, паттерны, костюмы, музыка. Автообновление каждые 10 секунд.
        </Text>
      </HStack>
    </Box>
  );
}

export default Finder;
