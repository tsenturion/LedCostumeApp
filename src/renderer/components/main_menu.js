import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertDialog,
  AlertDialogBody,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogOverlay,
  Box,
  Button,
  Heading,
  HStack,
  Text,
  useDisclosure,
  VStack,
} from '@chakra-ui/react';
import CostumesPage from '../pages/costumes_page';
import ScenarioPage from '../pages/scenario_page';
import MusicPage from '../pages/music_page';
import SettingsPage from '../pages/settings_page';
import Finder from './finder';
import useAppSettings from '../hooks/use_app_settings';
import useMcuConnection from '../hooks/use_mcu_connection';

const MENU_CATEGORY = {
  scenario: 'scenario',
  music: 'music',
  costumes: 'costumes',
  settings: 'settings',
};

const MENU_ITEMS = [
  { id: MENU_CATEGORY.scenario, label: 'Сценарий' },
  { id: MENU_CATEGORY.music, label: 'Музыка' },
  { id: MENU_CATEGORY.costumes, label: 'Костюмы' },
  { id: MENU_CATEGORY.settings, label: 'Настройки' },
];

function MainMenu() {
  const settingsApi = useAppSettings();
  const mcu = useMcuConnection();
  const [menuCategory, setMenuCategory] = useState(MENU_CATEGORY.scenario);
  const [pendingCategory, setPendingCategory] = useState(null);
  const [dirtyState, setDirtyState] = useState({
    scenario: false,
    pattern: false,
    costume: false,
  });
  const { isOpen, onOpen, onClose } = useDisclosure();
  const [finder, setFinder] = useState({
    music: [],
    scenarios: [],
    costumes: [],
    patterns: [],
  });

  const hasUnsavedWork = useMemo(() => {
    return Object.values(dirtyState).some(Boolean);
  }, [dirtyState]);

  const requestCategoryChange = (nextCategory) => {
    if (nextCategory !== menuCategory && hasUnsavedWork) {
      setPendingCategory(nextCategory);
      onOpen();
      return;
    }

    setMenuCategory(nextCategory);
  };

  const confirmCategoryChange = () => {
    if (pendingCategory) {
      setMenuCategory(pendingCategory);
      setPendingCategory(null);
      setDirtyState({
        scenario: false,
        pattern: false,
        costume: false,
      });
    }
    onClose();
  };

  const cancelCategoryChange = () => {
    setPendingCategory(null);
    onClose();
  };

  useEffect(() => {
    window.electron.setWindowUnsavedState(Boolean(hasUnsavedWork));
  }, [hasUnsavedWork]);

  useEffect(
    () => () => {
      window.electron.setWindowUnsavedState(false);
    },
    [],
  );

  return (
    <Box className="app-shell">
      <AlertDialog isOpen={isOpen} onClose={cancelCategoryChange}>
        <AlertDialogOverlay>
          <AlertDialogContent>
            <AlertDialogHeader fontSize="lg" fontWeight="bold">
              Есть несохраненные изменения
            </AlertDialogHeader>
            <AlertDialogBody>
              Перейти в другой раздел и потерять текущую несохраненную работу?
            </AlertDialogBody>
            <AlertDialogFooter>
              <Button onClick={cancelCategoryChange}>Нет</Button>
              <Button colorScheme="red" ml={3} onClick={confirmCategoryChange}>
                Да
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialogOverlay>
      </AlertDialog>

      <VStack spacing={4} align="stretch" position="relative" zIndex={1}>
        <HStack
          justifyContent="space-between"
          alignItems="flex-start"
          spacing={4}
          flexWrap="wrap"
        >
          <Box>
            <Heading size="md" color="slate.800">
              LED Costume Studio
            </Heading>
            <Text fontSize="sm" color="slate.600">
              Редактор сценариев, паттернов, костюмов и параметров подключения
            </Text>
          </Box>
          <Finder setFinder={setFinder} />
        </HStack>

        <HStack spacing={2} justifyContent="flex-start" flexWrap="wrap">
          {MENU_ITEMS.map((item) => {
            const isActive = menuCategory === item.id;
            return (
              <Button
                key={item.id}
                variant={isActive ? 'solid' : 'outline'}
                colorScheme={isActive ? 'brand' : 'gray'}
                onClick={() => requestCategoryChange(item.id)}
              >
                {item.label}
              </Button>
            );
          })}
        </HStack>

        <Box
          borderWidth="1px"
          borderRadius="18px"
          borderColor="rgba(140, 158, 180, 0.32)"
          bg="rgba(255, 255, 255, 0.82)"
          boxShadow="panel"
          p={4}
          minH="68vh"
        >
          {menuCategory === MENU_CATEGORY.scenario && (
            <ScenarioPage
              finder={finder}
              mcu={mcu}
              settingsApi={settingsApi}
              onScenarioDirtyChange={(isDirty) =>
                setDirtyState((prev) => ({ ...prev, scenario: isDirty }))
              }
            />
          )}

          {menuCategory === MENU_CATEGORY.music && (
            <MusicPage
              finder={finder}
              setFinder={setFinder}
              settingsApi={settingsApi}
              onPatternDirtyChange={(isDirty) =>
                setDirtyState((prev) => ({ ...prev, pattern: isDirty }))
              }
            />
          )}

          {menuCategory === MENU_CATEGORY.costumes && (
            <CostumesPage
              finder={finder}
              onCostumeDirtyChange={(isDirty) =>
                setDirtyState((prev) => ({ ...prev, costume: isDirty }))
              }
            />
          )}

          {menuCategory === MENU_CATEGORY.settings && (
            <SettingsPage settingsApi={settingsApi} mcu={mcu} />
          )}
        </Box>
      </VStack>
    </Box>
  );
}

export default MainMenu;
