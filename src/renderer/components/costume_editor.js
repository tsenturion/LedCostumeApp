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
  Checkbox,
  FormLabel,
  Grid,
  GridItem,
  HStack,
  Input,
  Select,
  SimpleGrid,
  Stack,
  Text,
} from '@chakra-ui/react';
import {
  buildCostumePayload,
  DEFAULT_LED_COLOR,
  normalizeCostumeDocument,
} from '../services/costume_service';

const GRID_SIZE = 1400;
const LED_RADIUS = 2;
const LED_LINE_WIDTH = 0.3;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 8;
const ZOOM_STEP = 1.08;

const clamp = (value, min, max) => Math.max(min, Math.min(value, max));

const toNumber = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const toPortNumber = (value) => Math.max(1, Math.round(toNumber(value, 1)));

const isHexColor = (value) => /^#[0-9A-Fa-f]{6}$/.test(String(value || ''));

const normalizeHexColor = (value, fallback) => {
  const candidate = String(value || '').trim();
  if (!isHexColor(candidate)) {
    return fallback;
  }
  return candidate.toUpperCase();
};

function CostumeEditor({ costume, onChangeCostume }) {
  const canvasRef = useRef(null);
  const paperRef = useRef(null);
  const viewStateRef = useRef({ center: null, zoom: null });
  const bodyPartsRef = useRef(new Map());
  const activeLedRef = useRef(null);
  const dragOffsetRef = useRef(null);
  const panStateRef = useRef(null);

  const [contextMenu, setContextMenu] = useState({
    visible: false,
    position: { x: 0, y: 0 },
    partId: '',
    portNumber: '1',
    ledsCount: '0',
    ledColor: DEFAULT_LED_COLOR,
  });

  const costumeDocument = useMemo(
    () => normalizeCostumeDocument(costume),
    [costume],
  );
  const templateParts = useMemo(
    () => costumeDocument?.template?.parts || [],
    [costumeDocument?.template?.parts],
  );

  const serializePartsFromCanvas = useCallback(() => {
    const serializedParts = [];
    bodyPartsRef.current.forEach((partInfo) => {
      serializedParts.push({
        name: partInfo.dataId,
        port_number: toPortNumber(partInfo.portNumber),
        leds_count: partInfo.leds.length,
        leds_positions: partInfo.leds.map((led) => ({
          x: led.position.x - partInfo.part.bounds.left,
          y: led.position.y - partInfo.part.bounds.top,
        })),
        led_color: normalizeHexColor(partInfo.ledColor, DEFAULT_LED_COLOR),
      });
    });

    return serializedParts;
  }, []);

  const commitLedChanges = useCallback(() => {
    const payload = buildCostumePayload({
      template: { parts: templateParts },
      parts: serializePartsFromCanvas(),
    });
    onChangeCostume(payload);
  }, [onChangeCostume, serializePartsFromCanvas, templateParts]);

  const applyTemplateParts = useCallback(
    (nextTemplateParts) => {
      const existingPartMap = new Map(
        (costumeDocument.parts || []).map((part) => [part.name, part]),
      );
      const nextParts = nextTemplateParts
        .filter((part) => part.enabled !== false)
        .map(
          (part) =>
            existingPartMap.get(part.id) || {
              name: part.id,
              port_number: 1,
              leds_count: 0,
              leds_positions: [],
            },
        );

      const payload = buildCostumePayload({
        template: { parts: nextTemplateParts },
        parts: nextParts,
      });

      onChangeCostume(payload);
      setContextMenu((prev) => ({ ...prev, visible: false }));
    },
    [costumeDocument.parts, onChangeCostume],
  );

  const updateTemplatePart = useCallback(
    (partId, updater) => {
      const nextTemplateParts = templateParts.map((part) => {
        if (part.id !== partId) {
          return part;
        }
        return updater(part);
      });
      applyTemplateParts(nextTemplateParts);
    },
    [applyTemplateParts, templateParts],
  );

  const clearPartLeds = useCallback((partInfo) => {
    partInfo.leds.forEach((led) => led.remove());
    partInfo.lines.forEach((line) => line.remove());
    partInfo.leds = [];
    partInfo.lines = [];
  }, []);

  const repaintPartLeds = useCallback((partInfo, ledColor) => {
    const nextLedColor = normalizeHexColor(ledColor, DEFAULT_LED_COLOR);
    partInfo.ledColor = nextLedColor;
    partInfo.leds.forEach((led) => {
      led.fillColor = nextLedColor;
    });
  }, []);

  const setPartLeds = useCallback(
    (partInfo, positions) => {
      const paper = paperRef.current;
      if (!paper) {
        return;
      }

      clearPartLeds(partInfo);

      const generatedLeds = positions.map((position, index) => {
        const boundedX = clamp(
          toNumber(position?.x, 0),
          0,
          partInfo.part.bounds.width,
        );
        const boundedY = clamp(
          toNumber(position?.y, 0),
          0,
          partInfo.part.bounds.height,
        );

        return new paper.Path.Circle({
          center: new paper.Point(
            partInfo.part.bounds.left + boundedX,
            partInfo.part.bounds.top + boundedY,
          ),
          radius: LED_RADIUS,
          fillColor: normalizeHexColor(partInfo.ledColor, DEFAULT_LED_COLOR),
          data: {
            dataId: partInfo.dataId,
            movable: true,
            index,
          },
        });
      });

      const generatedLines = generatedLeds.slice(1).map((led, index) => {
        const previousLed = generatedLeds[index];
        return new paper.Path.Line({
          from: previousLed.position,
          to: led.position,
          strokeColor: 'red',
          strokeWidth: LED_LINE_WIDTH,
          data: {
            dataId: partInfo.dataId,
            start: index,
            end: index + 1,
          },
        });
      });

      partInfo.leds = generatedLeds;
      partInfo.lines = generatedLines;
    },
    [clearPartLeds],
  );

  const distributeLedsInPart = useCallback(
    (partInfo, ledsCount) => {
      const ledCount = Math.max(0, Math.round(toNumber(ledsCount, 0)));
      if (ledCount === 0) {
        clearPartLeds(partInfo);
        return;
      }

      const stepX = partInfo.part.bounds.width / (ledCount + 1);
      const stepY = partInfo.part.bounds.height / (ledCount + 1);
      const positions = Array.from({ length: ledCount }).map((_, index) => ({
        x: (index + 1) * stepX,
        y: (index + 1) * stepY,
      }));

      setPartLeds(partInfo, positions);
    },
    [clearPartLeds, setPartLeds],
  );

  const loadCostumeIntoParts = useCallback(
    (parts) => {
      if (!Array.isArray(parts)) {
        return;
      }

      parts.forEach((partData) => {
        const partInfo = bodyPartsRef.current.get(partData.name);
        if (!partInfo) {
          return;
        }

        partInfo.portNumber = toPortNumber(partData.port_number);
        partInfo.ledColor = normalizeHexColor(
          partData?.led_color ?? partData?.ledColor,
          DEFAULT_LED_COLOR,
        );
        partInfo.portText.content = String(partInfo.portNumber);
        setPartLeds(partInfo, partData.leds_positions || []);
      });
    },
    [setPartLeds],
  );

  useEffect(() => {
    let mounted = true;
    let detachEvents = () => {};

    const setupCanvas = async () => {
      const canvas = canvasRef.current;
      if (!canvas) {
        return;
      }

      if (!paperRef.current) {
        const paperModule = await import('paper');
        if (!mounted) {
          return;
        }
        paperModule.default.setup(canvas);
        paperRef.current = paperModule.default;
        viewStateRef.current = {
          center: paperModule.default.view.center.clone(),
          zoom: paperModule.default.view.zoom,
        };
      }

      const paper = paperRef.current;
      paper.project.clear();

      if (viewStateRef.current.center && viewStateRef.current.zoom) {
        paper.view.center = viewStateRef.current.center;
        paper.view.zoom = viewStateRef.current.zoom;
      }

      const centerX = paper.view.center.x;
      const centerY = paper.view.center.y;

      const background = new paper.Path.Rectangle({
        from: [-GRID_SIZE + centerX, -GRID_SIZE + centerY],
        to: [GRID_SIZE + centerX, GRID_SIZE + centerY],
        fillColor: '#202020',
      });
      background.sendToBack();

      Array.from({ length: GRID_SIZE * 2 + 1 })
        .filter((_, index) => index % 10 === 0)
        .forEach((_, index) => {
          const x = index - GRID_SIZE + centerX;
          const verticalLine = new paper.Path.Line({
            from: [x, -GRID_SIZE + centerY],
            to: [x, GRID_SIZE + centerY],
            strokeColor: '#343434',
            strokeWidth: index % 50 === 0 ? 1 : 0.3,
          });
          verticalLine.sendToBack();
        });

      Array.from({ length: GRID_SIZE * 2 + 1 })
        .filter((_, index) => index % 10 === 0)
        .forEach((_, index) => {
          const y = index - GRID_SIZE + centerY;
          const horizontalLine = new paper.Path.Line({
            from: [-GRID_SIZE + centerX, y],
            to: [GRID_SIZE + centerX, y],
            strokeColor: '#343434',
            strokeWidth: index % 50 === 0 ? 1 : 0.3,
          });
          horizontalLine.sendToBack();
        });

      bodyPartsRef.current.clear();

      templateParts
        .filter((part) => part.enabled !== false)
        .forEach((partTemplate) => {
          const width = Math.max(12, toNumber(partTemplate?.size?.width, 40));
          const height = Math.max(12, toNumber(partTemplate?.size?.height, 80));
          const x = centerX + toNumber(partTemplate?.center?.x, 0);
          const y = centerY + toNumber(partTemplate?.center?.y, 0);
          const fillColor = String(partTemplate?.fill || '#D7E4F6');

          const part =
            partTemplate?.shape === 'ellipse'
              ? new paper.Path.Ellipse({
                  center: new paper.Point(x, y),
                  size: [width, height],
                  fillColor,
                  strokeColor: 'black',
                })
              : new paper.Path.Rectangle({
                  point: [x - width / 2, y - height / 2],
                  size: [width, height],
                  fillColor,
                  strokeColor: 'black',
                });

          part.data = {
            dataId: partTemplate.id,
            defaultFillColor: fillColor,
          };

          const titleText = new paper.PointText({
            point: new paper.Point(
              part.bounds.center.x,
              part.bounds.bottom - 6,
            ),
            content: `${partTemplate.label}\n${partTemplate.sideTitle || ''}`,
            fillColor: 'black',
            justification: 'center',
            fontFamily: 'Arial',
            fontWeight: 'bold',
            fontSize: 4,
          });
          titleText.data = { dataId: partTemplate.id };

          const portText = new paper.PointText({
            point: [x, y - height / 2 + 6],
            content: '1',
            fillColor: 'red',
            justification: 'center',
            fontFamily: 'Arial',
            fontWeight: 'bold',
            fontSize: 6,
          });
          portText.data = { dataId: partTemplate.id };

          bodyPartsRef.current.set(partTemplate.id, {
            dataId: partTemplate.id,
            part,
            titleText,
            portText,
            template: partTemplate,
            portNumber: 1,
            ledColor: DEFAULT_LED_COLOR,
            leds: [],
            lines: [],
          });
        });

      loadCostumeIntoParts(costumeDocument.parts);

      const getCursorProjectPoint = (event) => {
        const rect = canvas.getBoundingClientRect();
        const point = new paper.Point(
          event.clientX - rect.left,
          event.clientY - rect.top,
        );
        return paper.view.viewToProject(point);
      };

      const resetPartHighlights = () => {
        bodyPartsRef.current.forEach((partInfo) => {
          partInfo.part.fillColor = partInfo.part.data.defaultFillColor;
        });
      };

      const resolvePartAtPoint = (projectPoint) => {
        const hitResult = paper.project.hitTest(projectPoint, {
          fill: true,
          stroke: true,
          segments: true,
          tolerance: 6,
        });
        const hitPartId = hitResult?.item?.data?.dataId;
        if (hitPartId && bodyPartsRef.current.has(hitPartId)) {
          return bodyPartsRef.current.get(hitPartId);
        }

        const reversedParts = Array.from(
          bodyPartsRef.current.values(),
        ).reverse();
        for (let index = 0; index < reversedParts.length; index += 1) {
          const partInfo = reversedParts[index];
          if (partInfo.part?.contains?.(projectPoint)) {
            return partInfo;
          }
        }

        return null;
      };

      const handleWheel = (event) => {
        event.preventDefault();

        if (event.shiftKey) {
          paper.view.center = paper.view.center.add(
            new paper.Point(event.deltaX, event.deltaY).multiply(0.1),
          );
        } else {
          const cursorPoint = getCursorProjectPoint(event);
          const currentZoom = paper.view.zoom;
          const zoomFactor = event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
          const nextZoom = clamp(currentZoom * zoomFactor, MIN_ZOOM, MAX_ZOOM);

          if (nextZoom !== currentZoom) {
            const zoomRatio = currentZoom / nextZoom;
            const centerToCursor = cursorPoint.subtract(paper.view.center);
            paper.view.center = cursorPoint.subtract(
              centerToCursor.multiply(zoomRatio),
            );
            paper.view.zoom = nextZoom;
          }
        }

        viewStateRef.current = {
          center: paper.view.center.clone(),
          zoom: paper.view.zoom,
        };
      };

      const handleContextMenu = (event) => {
        event.preventDefault();
        resetPartHighlights();

        const cursorPoint = getCursorProjectPoint(event);
        const selectedPart = resolvePartAtPoint(cursorPoint);
        if (!selectedPart) {
          setContextMenu((prev) => ({ ...prev, visible: false }));
          return;
        }

        selectedPart.part.fillColor = '#AA0000';
        setContextMenu({
          visible: true,
          position: { x: event.clientX, y: event.clientY },
          partId: selectedPart.dataId,
          portNumber: String(selectedPart.portNumber),
          ledsCount: String(selectedPart.leds.length),
          ledColor: normalizeHexColor(selectedPart.ledColor, DEFAULT_LED_COLOR),
        });
      };

      const handleMouseDown = (event) => {
        setContextMenu((prev) => ({ ...prev, visible: false }));
        if (event.button === 1) {
          event.preventDefault();
          panStateRef.current = {
            startX: event.clientX,
            startY: event.clientY,
            startCenter: paper.view.center.clone(),
          };
          canvas.style.cursor = 'grabbing';
          return;
        }

        if (event.button !== 0) {
          return;
        }

        const cursorPoint = getCursorProjectPoint(event);
        const hitResult = paper.project.hitTest(cursorPoint, { fill: true });
        if (!hitResult?.item?.data?.movable) {
          return;
        }

        activeLedRef.current = hitResult.item;
        dragOffsetRef.current = hitResult.item.position.subtract(cursorPoint);
        canvas.style.cursor = 'move';
      };

      const handleMouseMove = (event) => {
        if (panStateRef.current) {
          const deltaX =
            (event.clientX - panStateRef.current.startX) / paper.view.zoom;
          const deltaY =
            (event.clientY - panStateRef.current.startY) / paper.view.zoom;
          paper.view.center = panStateRef.current.startCenter.subtract(
            new paper.Point(deltaX, deltaY),
          );
          viewStateRef.current = {
            center: paper.view.center.clone(),
            zoom: paper.view.zoom,
          };
          return;
        }

        if (!activeLedRef.current || !dragOffsetRef.current) {
          return;
        }

        const cursorPoint = getCursorProjectPoint(event).add(
          dragOffsetRef.current,
        );
        const partInfo = bodyPartsRef.current.get(
          activeLedRef.current.data.dataId,
        );
        if (!partInfo) {
          return;
        }

        const boundedPoint = new paper.Point(
          clamp(
            cursorPoint.x,
            partInfo.part.bounds.left,
            partInfo.part.bounds.right,
          ),
          clamp(
            cursorPoint.y,
            partInfo.part.bounds.top,
            partInfo.part.bounds.bottom,
          ),
        );

        activeLedRef.current.position = boundedPoint;
        partInfo.lines.forEach((line) => {
          if (line.data.start === activeLedRef.current.data.index) {
            line.firstSegment.point = boundedPoint;
          }
          if (line.data.end === activeLedRef.current.data.index) {
            line.lastSegment.point = boundedPoint;
          }
        });
      };

      const handleMouseUp = () => {
        if (panStateRef.current) {
          panStateRef.current = null;
          canvas.style.cursor = 'default';
          return;
        }

        if (!activeLedRef.current) {
          return;
        }

        activeLedRef.current = null;
        dragOffsetRef.current = null;
        canvas.style.cursor = 'default';
        commitLedChanges();
      };

      const handleAuxClick = (event) => {
        if (event.button === 1) {
          event.preventDefault();
        }
      };

      canvas.addEventListener('wheel', handleWheel, { passive: false });
      canvas.addEventListener('contextmenu', handleContextMenu);
      canvas.addEventListener('mousedown', handleMouseDown);
      canvas.addEventListener('mousemove', handleMouseMove);
      canvas.addEventListener('mouseup', handleMouseUp);
      canvas.addEventListener('mouseleave', handleMouseUp);
      canvas.addEventListener('auxclick', handleAuxClick);

      detachEvents = () => {
        canvas.removeEventListener('wheel', handleWheel);
        canvas.removeEventListener('contextmenu', handleContextMenu);
        canvas.removeEventListener('mousedown', handleMouseDown);
        canvas.removeEventListener('mousemove', handleMouseMove);
        canvas.removeEventListener('mouseup', handleMouseUp);
        canvas.removeEventListener('mouseleave', handleMouseUp);
        canvas.removeEventListener('auxclick', handleAuxClick);
        panStateRef.current = null;
        viewStateRef.current = {
          center: paper.view.center.clone(),
          zoom: paper.view.zoom,
        };
      };
    };

    setupCanvas();

    return () => {
      mounted = false;
      detachEvents();
    };
  }, [
    commitLedChanges,
    costumeDocument.parts,
    loadCostumeIntoParts,
    templateParts,
  ]);

  const handleMenuSubmit = (event) => {
    event.preventDefault();
    const selectedPart = bodyPartsRef.current.get(contextMenu.partId);
    if (!selectedPart) {
      setContextMenu((prev) => ({ ...prev, visible: false }));
      return;
    }

    const ledCount = Math.max(
      0,
      Math.round(toNumber(contextMenu.ledsCount, 0)),
    );
    const portNumber = toPortNumber(contextMenu.portNumber);
    const ledColor = normalizeHexColor(contextMenu.ledColor, DEFAULT_LED_COLOR);
    const previousLedCount = selectedPart.leds.length;

    selectedPart.portNumber = portNumber;
    selectedPart.portText.content = String(selectedPart.portNumber);
    selectedPart.ledColor = ledColor;

    if (ledCount !== previousLedCount) {
      distributeLedsInPart(selectedPart, ledCount);
    } else {
      repaintPartLeds(selectedPart, ledColor);
    }

    commitLedChanges();
    bodyPartsRef.current.forEach((partInfo) => {
      partInfo.part.fillColor = partInfo.part.data.defaultFillColor;
    });
    setContextMenu((prev) => ({ ...prev, visible: false }));
  };

  return (
    <Stack spacing={3}>
      <Stack spacing={0.5}>
        <Text fontSize="sm" fontWeight="600" color="slate.700">
          Этап 1. Редактор шаблона костюма
        </Text>
        <Text fontSize="xs" color="slate.600">
          Выберите, какие части тела участвуют в костюме, задайте форму,
          размеры, позицию и цвет до настройки LED.
        </Text>
      </Stack>

      <SimpleGrid columns={{ base: 1, sm: 2, lg: 3, '2xl': 4 }} spacing={1.5}>
        {templateParts.map((part) => (
          <Box
            key={part.id}
            p={1.5}
            borderWidth="1px"
            borderRadius="8px"
            borderColor={
              part.enabled
                ? 'rgba(112, 131, 153, 0.38)'
                : 'rgba(148, 163, 184, 0.26)'
            }
            bg={part.enabled ? 'white' : 'rgba(245, 248, 252, 0.72)'}
          >
            <Stack spacing={1}>
              <HStack justifyContent="space-between" alignItems="center">
                <Checkbox
                  size="sm"
                  isChecked={part.enabled !== false}
                  onChange={(event) =>
                    updateTemplatePart(part.id, (current) => ({
                      ...current,
                      enabled: event.target.checked,
                    }))
                  }
                >
                  Активно
                </Checkbox>
                <Text fontSize="10px" color="slate.600">
                  {part.sideTitle || part.side || ''}
                </Text>
              </HStack>

              <Grid templateColumns="repeat(2, minmax(0, 1fr))" gap={1}>
                <GridItem>
                  <Input
                    size="xs"
                    h="24px"
                    placeholder="Название"
                    value={part.label}
                    onChange={(event) =>
                      updateTemplatePart(part.id, (current) => ({
                        ...current,
                        label: event.target.value,
                      }))
                    }
                  />
                </GridItem>
                <GridItem>
                  <Select
                    size="xs"
                    h="24px"
                    value={part.shape}
                    onChange={(event) =>
                      updateTemplatePart(part.id, (current) => ({
                        ...current,
                        shape:
                          event.target.value === 'ellipse' ? 'ellipse' : 'rect',
                      }))
                    }
                  >
                    <option value="rect">Прямоугольник</option>
                    <option value="ellipse">Овал</option>
                  </Select>
                </GridItem>
              </Grid>

              <Grid templateColumns="repeat(4, minmax(0, 1fr))" gap={1}>
                <GridItem>
                  <Input
                    size="xs"
                    h="24px"
                    type="number"
                    placeholder="X"
                    value={part.center?.x}
                    onChange={(event) =>
                      updateTemplatePart(part.id, (current) => ({
                        ...current,
                        center: {
                          ...current.center,
                          x: toNumber(
                            event.target.value,
                            current.center?.x || 0,
                          ),
                        },
                      }))
                    }
                  />
                </GridItem>
                <GridItem>
                  <Input
                    size="xs"
                    h="24px"
                    type="number"
                    placeholder="Y"
                    value={part.center?.y}
                    onChange={(event) =>
                      updateTemplatePart(part.id, (current) => ({
                        ...current,
                        center: {
                          ...current.center,
                          y: toNumber(
                            event.target.value,
                            current.center?.y || 0,
                          ),
                        },
                      }))
                    }
                  />
                </GridItem>
                <GridItem>
                  <Input
                    size="xs"
                    h="24px"
                    type="number"
                    placeholder="Ш"
                    value={part.size?.width}
                    onChange={(event) =>
                      updateTemplatePart(part.id, (current) => ({
                        ...current,
                        size: {
                          ...current.size,
                          width: Math.max(
                            12,
                            toNumber(
                              event.target.value,
                              current.size?.width || 40,
                            ),
                          ),
                        },
                      }))
                    }
                  />
                </GridItem>
                <GridItem>
                  <Input
                    size="xs"
                    h="24px"
                    type="number"
                    placeholder="В"
                    value={part.size?.height}
                    onChange={(event) =>
                      updateTemplatePart(part.id, (current) => ({
                        ...current,
                        size: {
                          ...current.size,
                          height: Math.max(
                            12,
                            toNumber(
                              event.target.value,
                              current.size?.height || 80,
                            ),
                          ),
                        },
                      }))
                    }
                  />
                </GridItem>
              </Grid>

              <HStack alignItems="center" spacing={1}>
                <Input
                  size="xs"
                  h="24px"
                  type="color"
                  value={normalizeHexColor(part.fill, '#D7E4F6')}
                  onChange={(event) =>
                    updateTemplatePart(part.id, (current) => ({
                      ...current,
                      fill: normalizeHexColor(event.target.value, part.fill),
                    }))
                  }
                  w="34px"
                  minW="34px"
                  p="2px"
                />
                <Input
                  size="xs"
                  h="24px"
                  maxW="92px"
                  placeholder="#RRGGBB"
                  value={String(part.fill || '').toUpperCase()}
                  onChange={(event) => {
                    const rawValue = String(event.target.value || '')
                      .trim()
                      .toUpperCase();
                    if (!isHexColor(rawValue)) {
                      return;
                    }
                    updateTemplatePart(part.id, (current) => ({
                      ...current,
                      fill: rawValue,
                    }));
                  }}
                />
                <Box
                  w="14px"
                  h="14px"
                  borderRadius="4px"
                  borderWidth="1px"
                  borderColor="rgba(120, 141, 165, 0.45)"
                  bg={normalizeHexColor(part.fill, '#D7E4F6')}
                />
                <Text fontSize="10px" color="slate.500">
                  HEX
                </Text>
              </HStack>
            </Stack>
          </Box>
        ))}
      </SimpleGrid>

      <Stack spacing={1}>
        <Text fontSize="sm" fontWeight="600" color="slate.700">
          Этап 2. Настройка светодиодов
        </Text>
        <Text fontSize="sm" color="slate.600">
          Колесо: масштаб, зажатое колесо (средняя кнопка) или Shift + колесо:
          перемещение. ПКМ по части тела открывает параметры порта, количества и
          цвета LED, затем можно вручную перетаскивать точки.
        </Text>
      </Stack>

      <canvas
        ref={canvasRef}
        id="costumeCanvas"
        width={1000}
        height={600}
        style={{
          margin: '0 auto',
          width: '100%',
          maxWidth: '1000px',
          height: '600px',
          display: 'block',
        }}
      />

      {contextMenu.visible && (
        <div
          style={{
            position: 'absolute',
            top: contextMenu.position.y,
            left: contextMenu.position.x,
            borderRadius: '12px',
            background: 'white',
            border: '1px solid rgba(120, 141, 165, 0.4)',
            padding: '10px 12px',
            boxShadow: '0 14px 26px -14px rgba(13, 31, 61, 0.6)',
            zIndex: 3,
          }}
        >
          <form onSubmit={handleMenuSubmit}>
            <Box display="flex" m={2}>
              <FormLabel m={0} minW="130px">
                Количество LED:
              </FormLabel>
              <Input
                type="number"
                variant="filled"
                value={contextMenu.ledsCount}
                onChange={(event) =>
                  setContextMenu((prev) => ({
                    ...prev,
                    ledsCount: event.target.value,
                  }))
                }
              />
            </Box>

            <Box display="flex">
              <FormLabel m={0} minW="130px">
                Номер порта:
              </FormLabel>
              <Input
                type="number"
                variant="filled"
                value={contextMenu.portNumber}
                onChange={(event) =>
                  setContextMenu((prev) => ({
                    ...prev,
                    portNumber: event.target.value,
                  }))
                }
              />
            </Box>
            <Box display="flex" alignItems="center" m={2} gap={2}>
              <FormLabel m={0} minW="130px">
                Цвет LED:
              </FormLabel>
              <Input
                type="color"
                value={normalizeHexColor(
                  contextMenu.ledColor,
                  DEFAULT_LED_COLOR,
                )}
                onChange={(event) =>
                  setContextMenu((prev) => ({
                    ...prev,
                    ledColor: normalizeHexColor(
                      event.target.value,
                      DEFAULT_LED_COLOR,
                    ),
                  }))
                }
                w="64px"
                p={1}
              />
              <Input
                maxW="120px"
                value={normalizeHexColor(
                  contextMenu.ledColor,
                  DEFAULT_LED_COLOR,
                )}
                placeholder="#FACC15"
                onChange={(event) =>
                  setContextMenu((prev) => ({
                    ...prev,
                    ledColor: String(event.target.value || '')
                      .trim()
                      .toUpperCase(),
                  }))
                }
              />
              <Box
                w="24px"
                h="24px"
                borderRadius="6px"
                borderWidth="1px"
                borderColor="rgba(120, 141, 165, 0.45)"
                bg={normalizeHexColor(contextMenu.ledColor, DEFAULT_LED_COLOR)}
              />
            </Box>
            <Button style={{ right: 0 }} m={2} type="submit">
              Применить
            </Button>
          </form>
        </div>
      )}
    </Stack>
  );
}

export default CostumeEditor;
