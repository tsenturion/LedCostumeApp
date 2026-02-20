import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Box,
  Button,
  Card,
  CardBody,
  Heading,
  InputGroup,
  InputLeftAddon,
  Select,
  Stack,
  Text,
  Wrap,
  WrapItem,
  useToast,
} from '@chakra-ui/react';
import CostumeEditor from '../components/costume_editor';
import UnsavedChangesDialog from '../components/unsaved_changes_dialog';
import useUnsavedChangesDialog from '../hooks/use_unsaved_changes_dialog';
import { APP_DATA_FOLDERS, hasPath, normalizePath } from '../../utils';
import {
  buildCostumePayload,
  createEmptyCostumeDocument,
  EMPTY_COSTUME_FILE,
  isCostumePayload,
  normalizeCostumeDocument,
} from '../services/costume_service';
import { generateRandomCostumeDocument } from '../services/generator_service';

function CostumesPage({ finder, onCostumeDirtyChange }) {
  const [selectedCostume, setSelectedCostume] = useState(EMPTY_COSTUME_FILE);
  const [editorVersion, setEditorVersion] = useState(0);
  const toast = useToast();

  const hasOpenedCostume = useMemo(
    () =>
      selectedCostume.opened &&
      Array.isArray(selectedCostume?.data?.template?.parts),
    [selectedCostume.data, selectedCostume.opened],
  );
  const hasUnsavedCostume = useMemo(
    () => selectedCostume.opened && !selectedCostume.saved,
    [selectedCostume.opened, selectedCostume.saved],
  );

  const unsavedDialog = useUnsavedChangesDialog({
    isDirty: hasUnsavedCostume,
    defaultMessage: 'Продолжить действие и потерять несохраненные изменения?',
  });

  const runWithUnsavedCheck = useCallback(
    (action) => {
      unsavedDialog.requestConfirmation(action);
    },
    [unsavedDialog],
  );

  const onChangeCostume = useCallback((newCostumeData) => {
    setSelectedCostume((prev) => ({
      ...prev,
      data: newCostumeData,
      saved: false,
      opened: true,
    }));
  }, []);

  const loadCostume = useCallback(
    async (filePath) => {
      if (!hasPath(filePath)) {
        return;
      }

      const readResult = await window.electron.readFile(filePath);
      if (!readResult.success) {
        toast({
          title: 'Ошибка при открытии костюма',
          description: String(readResult.error),
          status: 'error',
          duration: 2200,
        });
        return;
      }

      try {
        const loadedData = JSON.parse(readResult.data);
        if (!isCostumePayload(loadedData)) {
          throw new Error('Неизвестная структура костюма');
        }
        const normalizedCostume = normalizeCostumeDocument(loadedData);

        setSelectedCostume({
          filename: filePath,
          opened: true,
          data: normalizedCostume,
          saved: true,
        });
        setEditorVersion((prev) => prev + 1);
        toast({
          title: 'Костюм открыт',
          description: filePath,
          status: 'success',
          duration: 1200,
        });
      } catch (error) {
        toast({
          title: 'Некорректный JSON костюма',
          description: String(error),
          status: 'error',
          duration: 2500,
        });
      }
    },
    [toast],
  );

  const createCostume = useCallback(() => {
    runWithUnsavedCheck(() => {
      setSelectedCostume({
        ...EMPTY_COSTUME_FILE,
        opened: true,
        data: createEmptyCostumeDocument(),
      });
      setEditorVersion((prev) => prev + 1);
      toast({ title: 'Новый костюм создан', status: 'info', duration: 1000 });
    });
  }, [runWithUnsavedCheck, toast]);

  const generateCostume = useCallback(() => {
    runWithUnsavedCheck(() => {
      const generatedCostume = generateRandomCostumeDocument();
      setSelectedCostume((prev) => ({
        ...prev,
        opened: true,
        saved: false,
        data: generatedCostume,
      }));
      setEditorVersion((prev) => prev + 1);
      toast({
        title: 'Шаблон костюма сгенерирован',
        description: 'Проверьте результат и сохраните файл',
        status: 'success',
        duration: 1500,
      });
    });
  }, [runWithUnsavedCheck, toast]);

  const saveCostume = useCallback(async () => {
    if (!hasOpenedCostume) {
      toast({
        title: 'Нет данных для сохранения',
        status: 'error',
        duration: 1800,
      });
      return;
    }

    const dialogResult = await window.electron.saveFile({
      title: 'Сохранить костюм',
      defaultPath:
        selectedCostume.filename || `${APP_DATA_FOLDERS.costumes}/costume.json`,
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });

    if (dialogResult.canceled || !dialogResult.filePath) {
      toast({ title: 'Сохранение отменено', status: 'info', duration: 1000 });
      return;
    }

    const payload = JSON.stringify(
      buildCostumePayload(selectedCostume.data),
      null,
      2,
    );
    const writeResult = await window.electron.writeFile(
      dialogResult.filePath,
      payload,
    );

    if (!writeResult.success) {
      toast({
        title: 'Ошибка при сохранении',
        description: String(writeResult.error),
        status: 'error',
        duration: 2200,
      });
      return;
    }

    setSelectedCostume((prev) => ({
      ...prev,
      filename: dialogResult.filePath,
      saved: true,
    }));

    toast({
      title: 'Костюм сохранен',
      description: dialogResult.filePath,
      status: 'success',
      duration: 1500,
    });
  }, [hasOpenedCostume, selectedCostume.data, selectedCostume.filename, toast]);

  const closeCostume = useCallback(() => {
    runWithUnsavedCheck(() => {
      setSelectedCostume(EMPTY_COSTUME_FILE);
      setEditorVersion((prev) => prev + 1);
    });
  }, [runWithUnsavedCheck]);

  useEffect(() => {
    if (onCostumeDirtyChange) {
      onCostumeDirtyChange(hasUnsavedCostume);
    }
  }, [hasUnsavedCostume, onCostumeDirtyChange]);

  useEffect(
    () => () => {
      if (onCostumeDirtyChange) {
        onCostumeDirtyChange(false);
      }
    },
    [onCostumeDirtyChange],
  );

  return (
    <Stack spacing={4}>
      <UnsavedChangesDialog
        isOpen={unsavedDialog.isOpen}
        title="Текущая работа не сохранена"
        message={unsavedDialog.message}
        onConfirm={unsavedDialog.confirm}
        onCancel={unsavedDialog.cancel}
      />

      <Card>
        <CardBody>
          <Stack spacing={3}>
            <Box>
              <Heading size="sm">Редактор костюмов</Heading>
              <Text fontSize="sm" color="slate.600">
                Сначала настройте шаблон костюма, затем порты и расположение
                светодиодов на развертке
              </Text>
            </Box>

            <Wrap spacing={2}>
              <WrapItem>
                <Button onClick={createCostume}>Новый костюм</Button>
              </WrapItem>
              <WrapItem>
                <Button variant="outline" onClick={generateCostume}>
                  Сгенерировать шаблон
                </Button>
              </WrapItem>
              {hasOpenedCostume && (
                <WrapItem>
                  <Button onClick={saveCostume}>Сохранить костюм</Button>
                </WrapItem>
              )}
              {hasOpenedCostume && (
                <WrapItem>
                  <Button variant="outline" onClick={closeCostume}>
                    Закрыть костюм
                  </Button>
                </WrapItem>
              )}
              <WrapItem>
                <InputGroup display="inline-flex" w="auto" size="sm">
                  <InputLeftAddon>Открыть костюм</InputLeftAddon>
                  <Select
                    placeholder="---"
                    maxW={400}
                    value={selectedCostume.filename || ''}
                    size="sm"
                    onChange={(event) => {
                      const { value } = event.target;
                      if (!hasPath(value)) {
                        return;
                      }
                      runWithUnsavedCheck(() => {
                        loadCostume(value);
                      });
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
              </WrapItem>
            </Wrap>
          </Stack>
        </CardBody>
      </Card>

      {selectedCostume.opened && (
        <Card>
          <CardBody>
            <CostumeEditor
              key={`${selectedCostume.filename || 'new'}-${editorVersion}`}
              costume={selectedCostume.data}
              onChangeCostume={onChangeCostume}
            />
          </CardBody>
        </Card>
      )}
    </Stack>
  );
}

export default CostumesPage;
