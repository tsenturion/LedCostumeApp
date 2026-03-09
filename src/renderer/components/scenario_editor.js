import React from 'react';
import {
  Box,
  Button,
  Card,
  CardBody,
  HStack,
  InputGroup,
  InputLeftAddon,
  IconButton,
  Input,
  Select,
  Stack,
  Text,
} from '@chakra-ui/react';
import { ArrowDownIcon, ArrowUpIcon, DeleteIcon } from '@chakra-ui/icons';
import { genUID, hasPath, normalizePath } from '../../utils';

const createPattern = () => ({
  id: `pattern-${genUID()}`,
  name: '',
  pause_len: 0,
});

const createRow = () => ({
  id: `row-${genUID()}`,
  costume: '',
  patterns: [createPattern()],
});

const normalizePattern = (pattern) => ({
  id: pattern?.id || `pattern-${genUID()}`,
  name: pattern?.name || '',
  pause_len: Number.isFinite(Number(pattern?.pause_len))
    ? Number(pattern.pause_len)
    : 0,
});

const normalizeRow = (row) => ({
  id: row?.id || `row-${genUID()}`,
  costume: row?.costume || '',
  patterns:
    Array.isArray(row?.patterns) && row.patterns.length > 0
      ? row.patterns.map(normalizePattern)
      : [createPattern()],
});

const buildPathKeys = (rawPath) => {
  if (!hasPath(rawPath)) {
    return [];
  }

  const parts = normalizePath(rawPath).split('/').filter(Boolean);
  if (parts.length === 0) {
    return [];
  }

  const keys = new Set();
  keys.add(parts.join('/'));
  keys.add(parts[parts.length - 1]);
  if (parts.length >= 2) {
    keys.add(parts.slice(-2).join('/'));
  }
  if (parts.length >= 3) {
    keys.add(parts.slice(-3).join('/'));
  }

  return Array.from(keys);
};

const isSameAssetPath = (leftPath, rightPath) => {
  const leftKeys = buildPathKeys(leftPath);
  const rightKeys = buildPathKeys(rightPath);
  if (leftKeys.length === 0 || rightKeys.length === 0) {
    return false;
  }

  const rightKeySet = new Set(rightKeys);
  return leftKeys.some((key) => rightKeySet.has(key));
};

const resolveCatalogPath = (rawPath, entries) => {
  if (!hasPath(rawPath)) {
    return '';
  }

  const matchedEntry = entries.find(
    (entry) =>
      isSameAssetPath(entry.filePath, rawPath) ||
      isSameAssetPath(entry.filename, rawPath),
  );

  return matchedEntry ? matchedEntry.filePath : rawPath;
};

const getCompatiblePatterns = (costumePath, patterns, costumes) => {
  if (!hasPath(costumePath)) {
    return [];
  }

  const resolvedCostumePath = resolveCatalogPath(costumePath, costumes);

  return patterns.filter((patternEntry) => {
    const patternCostumePath = resolveCatalogPath(
      patternEntry.costumeFilename,
      costumes,
    );
    if (!hasPath(patternCostumePath)) {
      return false;
    }

    return isSameAssetPath(patternCostumePath, resolvedCostumePath);
  });
};

function ScenarioEditor({ scenario, changeScenario, finder }) {
  const scenarioRows = Array.isArray(scenario)
    ? scenario.map(normalizeRow)
    : [createRow()];

  const applyRows = (nextRows) => {
    changeScenario(nextRows.map(normalizeRow));
  };

  const updateRow = (rowId, updater) => {
    applyRows(
      scenarioRows.map((row) =>
        row.id === rowId ? updater(normalizeRow(row)) : row,
      ),
    );
  };

  const moveRow = (rowId, direction) => {
    const sourceIndex = scenarioRows.findIndex((row) => row.id === rowId);
    if (sourceIndex < 0) {
      return;
    }

    const targetIndex = direction === 'up' ? sourceIndex - 1 : sourceIndex + 1;
    if (targetIndex < 0 || targetIndex >= scenarioRows.length) {
      return;
    }

    const orderedRows = [...scenarioRows];
    [orderedRows[sourceIndex], orderedRows[targetIndex]] = [
      orderedRows[targetIndex],
      orderedRows[sourceIndex],
    ];
    applyRows(orderedRows);
  };

  const deleteRow = (rowId) => {
    const filteredRows = scenarioRows.filter((row) => row.id !== rowId);
    applyRows(filteredRows.length > 0 ? filteredRows : [createRow()]);
  };

  const updatePattern = (rowId, patternId, updater) => {
    updateRow(rowId, (row) => ({
      ...row,
      patterns: row.patterns.map((pattern) =>
        pattern.id === patternId ? updater(normalizePattern(pattern)) : pattern,
      ),
    }));
  };

  const movePattern = (rowId, patternId, direction) => {
    updateRow(rowId, (row) => {
      const sourceIndex = row.patterns.findIndex(
        (pattern) => pattern.id === patternId,
      );
      if (sourceIndex < 0) {
        return row;
      }

      const targetIndex =
        direction === 'up' ? sourceIndex - 1 : sourceIndex + 1;
      if (targetIndex < 0 || targetIndex >= row.patterns.length) {
        return row;
      }

      const patterns = [...row.patterns];
      [patterns[sourceIndex], patterns[targetIndex]] = [
        patterns[targetIndex],
        patterns[sourceIndex],
      ];

      return { ...row, patterns };
    });
  };

  const deletePattern = (rowId, patternId) => {
    updateRow(rowId, (row) => {
      const patterns = row.patterns.filter(
        (pattern) => pattern.id !== patternId,
      );
      return {
        ...row,
        patterns: patterns.length > 0 ? patterns : [createPattern()],
      };
    });
  };

  const addPattern = (rowId) => {
    updateRow(rowId, (row) => ({
      ...row,
      patterns: [...row.patterns, createPattern()],
    }));
  };

  const addRow = () => {
    applyRows([...scenarioRows, createRow()]);
  };

  const handleCostumeChange = (rowId, costumePath) => {
    updateRow(rowId, (current) => {
      const normalizedCostumePath = resolveCatalogPath(
        costumePath,
        finder.costumes,
      );
      const allowedPatterns = getCompatiblePatterns(
        normalizedCostumePath,
        finder.patterns,
        finder.costumes,
      );
      const isAllowedPatternPath = (patternPath) =>
        allowedPatterns.some((patternEntry) =>
          isSameAssetPath(patternEntry.filePath, patternPath),
        );

      return {
        ...current,
        costume: normalizedCostumePath,
        patterns: current.patterns.map((pattern) => {
          if (!hasPath(pattern.name)) {
            return pattern;
          }

          if (isAllowedPatternPath(pattern.name)) {
            return pattern;
          }

          return { ...pattern, name: '' };
        }),
      };
    });
  };

  const resolvePatternValue = (patternPath, compatiblePatterns) => {
    if (!hasPath(patternPath)) {
      return '';
    }

    const matchedPattern = compatiblePatterns.find((entry) =>
      isSameAssetPath(entry.filePath, patternPath),
    );
    if (matchedPattern) {
      return matchedPattern.filePath;
    }

    return resolveCatalogPath(patternPath, finder.patterns);
  };

  return (
    <Box>
      <Stack spacing={2}>
        {scenarioRows.map((row, rowIndex) => {
          const resolvedCostume = resolveCatalogPath(
            row.costume,
            finder.costumes,
          );
          const hasCostume = hasPath(resolvedCostume);
          const compatiblePatterns = getCompatiblePatterns(
            resolvedCostume,
            finder.patterns,
            finder.costumes,
          );

          return (
            <Card key={row.id}>
              <CardBody p={2}>
                <Stack spacing={2}>
                  <HStack justifyContent="space-between" flexWrap="wrap">
                    <Text fontWeight="600" fontSize="sm" color="slate.700">
                      Костюм #{rowIndex + 1}
                    </Text>
                    <HStack spacing={1}>
                      <IconButton
                        size="sm"
                        aria-label="Переместить костюм вверх"
                        icon={<ArrowUpIcon />}
                        onClick={() => moveRow(row.id, 'up')}
                        isDisabled={rowIndex === 0}
                        variant="outline"
                      />
                      <IconButton
                        size="sm"
                        aria-label="Переместить костюм вниз"
                        icon={<ArrowDownIcon />}
                        onClick={() => moveRow(row.id, 'down')}
                        isDisabled={rowIndex === scenarioRows.length - 1}
                        variant="outline"
                      />
                      <IconButton
                        size="sm"
                        aria-label="Удалить костюм"
                        icon={<DeleteIcon />}
                        onClick={() => deleteRow(row.id)}
                        colorScheme="red"
                        variant="outline"
                      />
                    </HStack>
                  </HStack>

                  <InputGroup size="sm" maxW="500px">
                    <InputLeftAddon>Костюм</InputLeftAddon>
                    <Select
                      size="sm"
                      value={resolvedCostume}
                      onChange={(event) =>
                        handleCostumeChange(row.id, event.target.value)
                      }
                      placeholder="---"
                    >
                      {finder.costumes.map((option) => (
                        <option key={option.filePath} value={option.filePath}>
                          {option.name}
                        </option>
                      ))}
                      {hasPath(resolvedCostume) &&
                        !finder.costumes.some((option) =>
                          isSameAssetPath(option.filePath, resolvedCostume),
                        ) && (
                          <option value={resolvedCostume}>
                            {resolvedCostume}
                          </option>
                        )}
                    </Select>
                  </InputGroup>

                  <Stack spacing={1.5}>
                    {row.patterns.map((pattern, patternIndex) => {
                      const resolvedPattern = resolvePatternValue(
                        pattern.name,
                        compatiblePatterns,
                      );
                      const isPatternPresent = compatiblePatterns.some(
                        (patternEntry) =>
                          isSameAssetPath(
                            patternEntry.filePath,
                            resolvedPattern,
                          ),
                      );

                      return (
                        <Card key={pattern.id} variant="outline">
                          <CardBody p={2}>
                            <HStack
                              alignItems="center"
                              spacing={1.5}
                              flexWrap="wrap"
                            >
                              <Input
                                size="sm"
                                maxW="165px"
                                type="number"
                                placeholder="Пауза, мс"
                                value={pattern.pause_len}
                                onChange={(event) =>
                                  updatePattern(
                                    row.id,
                                    pattern.id,
                                    (current) => ({
                                      ...current,
                                      pause_len: parseInt(
                                        event.target.value || '0',
                                        10,
                                      ),
                                    }),
                                  )
                                }
                              />
                              <Select
                                size="sm"
                                value={resolvedPattern}
                                isDisabled={!hasCostume}
                                maxW="500px"
                                onChange={(event) =>
                                  updatePattern(
                                    row.id,
                                    pattern.id,
                                    (current) => ({
                                      ...current,
                                      name: event.target.value,
                                    }),
                                  )
                                }
                                placeholder={
                                  hasCostume
                                    ? 'Выберите паттерн'
                                    : 'Сначала выберите костюм'
                                }
                              >
                                {compatiblePatterns.map((option) => (
                                  <option
                                    key={option.filePath}
                                    value={option.filePath}
                                  >
                                    {option.name}
                                  </option>
                                ))}
                                {hasPath(resolvedPattern) &&
                                  !isPatternPresent && (
                                    <option value={resolvedPattern}>
                                      {resolvedPattern}
                                    </option>
                                  )}
                              </Select>
                              <HStack spacing={1}>
                                <IconButton
                                  size="sm"
                                  aria-label="Переместить паттерн вверх"
                                  icon={<ArrowUpIcon />}
                                  onClick={() =>
                                    movePattern(row.id, pattern.id, 'up')
                                  }
                                  isDisabled={patternIndex === 0}
                                  variant="outline"
                                />
                                <IconButton
                                  size="sm"
                                  aria-label="Переместить паттерн вниз"
                                  icon={<ArrowDownIcon />}
                                  onClick={() =>
                                    movePattern(row.id, pattern.id, 'down')
                                  }
                                  isDisabled={
                                    patternIndex === row.patterns.length - 1
                                  }
                                  variant="outline"
                                />
                                <IconButton
                                  size="sm"
                                  aria-label="Удалить паттерн"
                                  icon={<DeleteIcon />}
                                  onClick={() =>
                                    deletePattern(row.id, pattern.id)
                                  }
                                  colorScheme="red"
                                  variant="outline"
                                />
                              </HStack>
                            </HStack>
                          </CardBody>
                        </Card>
                      );
                    })}
                  </Stack>

                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => addPattern(row.id)}
                  >
                    Добавить паттерн
                  </Button>
                </Stack>
              </CardBody>
            </Card>
          );
        })}
        <Button size="sm" alignSelf="flex-start" onClick={addRow}>
          Добавить костюм
        </Button>
      </Stack>
    </Box>
  );
}

export default ScenarioEditor;
