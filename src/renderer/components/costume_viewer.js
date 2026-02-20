import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { toMS } from '../../utils';
import {
  DEFAULT_LED_COLOR,
  normalizeCostumeDocument,
} from '../services/costume_service';

const LED_RADIUS = 3;
const GRID_SIZE = 1400;
const DRAG_THRESHOLD = 4;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 8;
const ZOOM_STEP = 1.08;
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

const normalizeLedColor = (value) => {
  const candidate = String(value || '').trim();
  if (!HEX_COLOR_RE.test(candidate)) {
    return DEFAULT_LED_COLOR;
  }
  return candidate.toUpperCase();
};

const buildActiveLedColorMap = (pattern, currentTime) => {
  const colorMap = new Map();
  const seqs = Array.isArray(pattern?.seqs) ? pattern.seqs : [];

  seqs.forEach((seq) => {
    if (!Array.isArray(seq?.leds) || seq.leds.length === 0) {
      return;
    }

    let activeColor = '';
    const sequence = Array.isArray(seq?.sequence) ? seq.sequence : [];
    for (let index = 0; index < sequence.length; index += 1) {
      const segment = sequence[index];
      const start = toMS(segment.start);
      const end = toMS(segment.end);
      if (currentTime >= start && currentTime <= end) {
        activeColor = String(segment.color || '').trim();
        break;
      }
    }

    if (!activeColor) {
      return;
    }

    seq.leds.forEach((ledId) => {
      colorMap.set(String(ledId), activeColor);
    });
  });

  return colorMap;
};

const getLedColor = (
  activeLedColorMap,
  ledId,
  selectedSet,
  defaultLedColor,
) => {
  const activeColor = activeLedColorMap.get(String(ledId));
  if (activeColor) {
    return activeColor;
  }

  return selectedSet.has(ledId) ? '#2563eb' : defaultLedColor;
};

function CostumeViewer({
  costume,
  selection,
  onChangeSelection,
  pattern,
  currentTime,
}) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const paperRef = useRef(null);
  const viewStateRef = useRef({ center: null, zoom: null });
  const ledItemsRef = useRef([]);
  const dragStateRef = useRef(null);
  const panStateRef = useRef(null);
  const suppressClickRef = useRef(false);
  const selectionRef = useRef([]);
  const selectionRafRef = useRef(null);
  const pendingSelectionBoxRef = useRef(null);

  const [selectionBox, setSelectionBox] = useState(null);

  const scheduleSelectionBoxUpdate = useCallback((nextSelectionBox) => {
    pendingSelectionBoxRef.current = nextSelectionBox;
    if (selectionRafRef.current !== null) {
      return;
    }

    selectionRafRef.current = window.requestAnimationFrame(() => {
      selectionRafRef.current = null;
      setSelectionBox(pendingSelectionBoxRef.current);
    });
  }, []);

  const selectedSet = useMemo(
    () => new Set(Array.isArray(selection) ? selection : []),
    [selection],
  );
  const activeLedColorMap = useMemo(
    () => buildActiveLedColorMap(pattern, currentTime),
    [pattern, currentTime],
  );
  const costumeDocument = useMemo(
    () => normalizeCostumeDocument(costume),
    [costume],
  );
  const renderedParts = useMemo(
    () => costumeDocument.parts || [],
    [costumeDocument.parts],
  );
  const templateParts = useMemo(
    () =>
      (costumeDocument.template?.parts || []).filter(
        (part) => part.enabled !== false,
      ),
    [costumeDocument.template?.parts],
  );

  useEffect(() => {
    selectionRef.current = Array.isArray(selection) ? selection : [];
  }, [selection]);

  const containerElement = containerRef.current;
  const canvasElement = canvasRef.current;
  const overlayOffset =
    containerElement && canvasElement
      ? (() => {
          const containerRect = containerElement.getBoundingClientRect();
          const canvasRect = canvasElement.getBoundingClientRect();
          return {
            left:
              canvasRect.left -
              containerRect.left +
              containerElement.scrollLeft,
            top:
              canvasRect.top - containerRect.top + containerElement.scrollTop,
          };
        })()
      : { left: 0, top: 0 };

  useEffect(() => {
    let mounted = true;
    let detachEvents = () => {};

    const renderCanvas = async () => {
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
      const savedCenter = viewStateRef.current.center;
      const savedZoom = viewStateRef.current.zoom;

      paper.project.clear();
      ledItemsRef.current = [];

      if (savedCenter && savedZoom) {
        paper.view.center = savedCenter;
        paper.view.zoom = savedZoom;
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

      const bodyPartBounds = new Map();
      templateParts.forEach((templatePart) => {
        const width = Math.max(12, Number(templatePart?.size?.width || 12));
        const height = Math.max(12, Number(templatePart?.size?.height || 12));
        const x = centerX + Number(templatePart?.center?.x || 0);
        const y = centerY + Number(templatePart?.center?.y || 0);
        const fillColor = String(templatePart?.fill || '#5f5f5f');

        const shape =
          templatePart?.shape === 'ellipse'
            ? new paper.Path.Ellipse({
                center: new paper.Point(x, y),
                size: [width, height],
                fillColor,
                strokeColor: '#0f0f0f',
                strokeWidth: 1,
              })
            : new paper.Path.Rectangle({
                point: new paper.Point(x - width / 2, y - height / 2),
                size: [width, height],
                fillColor,
                strokeColor: '#0f0f0f',
                strokeWidth: 1,
              });

        shape.data = { bodyPartId: templatePart.id };
        bodyPartBounds.set(templatePart.id, shape.bounds);
      });

      renderedParts.forEach((partData) => {
        const bounds = bodyPartBounds.get(partData.name);
        if (!bounds) {
          return;
        }
        const defaultLedColor = normalizeLedColor(
          partData?.led_color || partData?.ledColor,
        );

        (partData.leds_positions || []).forEach((position, index) => {
          const ledId = `${partData.name}_${index}`;
          const ledPath = new paper.Path.Circle({
            center: new paper.Point(
              bounds.left + position.x,
              bounds.top + position.y,
            ),
            radius: LED_RADIUS,
            fillColor: defaultLedColor,
            strokeColor: '#0f0f0f',
            strokeWidth: 0.2,
          });
          ledPath.data = { ledId };
          ledItemsRef.current.push({
            ledId,
            path: ledPath,
            defaultLedColor,
          });
        });
      });

      const getCursorProjectPoint = (event) => {
        const rect = canvas.getBoundingClientRect();
        const point = new paper.Point(
          event.clientX - rect.left,
          event.clientY - rect.top,
        );
        return paper.view.viewToProject(point);
      };

      const getCanvasLocalPoint = (event) => {
        const rect = canvas.getBoundingClientRect();
        return {
          x: event.clientX - rect.left,
          y: event.clientY - rect.top,
        };
      };

      const handleWheel = (event) => {
        event.preventDefault();

        if (event.shiftKey) {
          const deltaPoint = new paper.Point(
            event.deltaX,
            event.deltaY,
          ).multiply(0.1);
          paper.view.center = paper.view.center.add(deltaPoint);
        } else {
          const cursorPoint = getCursorProjectPoint(event);
          const currentZoom = paper.view.zoom;
          const zoomFactor = event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
          const nextZoom = Math.max(
            MIN_ZOOM,
            Math.min(MAX_ZOOM, currentZoom * zoomFactor),
          );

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

      const handleMouseDown = (event) => {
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

        const startPoint = getCanvasLocalPoint(event);
        dragStateRef.current = {
          startPoint,
          currentPoint: startPoint,
          dragging: false,
          additive: event.metaKey || event.ctrlKey,
        };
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
          scheduleSelectionBoxUpdate(null);
          return;
        }

        if (!dragStateRef.current) {
          return;
        }

        const currentPoint = getCanvasLocalPoint(event);
        const dragState = dragStateRef.current;
        dragState.currentPoint = currentPoint;

        const deltaX = Math.abs(currentPoint.x - dragState.startPoint.x);
        const deltaY = Math.abs(currentPoint.y - dragState.startPoint.y);
        const isDragging = deltaX >= DRAG_THRESHOLD || deltaY >= DRAG_THRESHOLD;
        dragState.dragging = isDragging;

        if (!isDragging) {
          scheduleSelectionBoxUpdate(null);
          return;
        }

        scheduleSelectionBoxUpdate({
          left: Math.min(dragState.startPoint.x, currentPoint.x),
          top: Math.min(dragState.startPoint.y, currentPoint.y),
          width: Math.abs(currentPoint.x - dragState.startPoint.x),
          height: Math.abs(currentPoint.y - dragState.startPoint.y),
        });
      };

      const handleMouseUp = () => {
        if (panStateRef.current) {
          panStateRef.current = null;
          canvas.style.cursor = 'default';
          return;
        }

        const dragState = dragStateRef.current;
        if (!dragState) {
          return;
        }

        if (dragState.dragging) {
          const boxLeft = Math.min(
            dragState.startPoint.x,
            dragState.currentPoint.x,
          );
          const boxTop = Math.min(
            dragState.startPoint.y,
            dragState.currentPoint.y,
          );
          const boxRight = Math.max(
            dragState.startPoint.x,
            dragState.currentPoint.x,
          );
          const boxBottom = Math.max(
            dragState.startPoint.y,
            dragState.currentPoint.y,
          );

          const selectedByBox = ledItemsRef.current
            .filter((ledItem) => {
              const viewPoint = paper.view.projectToView(ledItem.path.position);
              return (
                viewPoint.x >= boxLeft &&
                viewPoint.x <= boxRight &&
                viewPoint.y >= boxTop &&
                viewPoint.y <= boxBottom
              );
            })
            .map((ledItem) => ledItem.ledId);

          if (selectedByBox.length > 0) {
            const baseSelection = dragState.additive
              ? Array.from(
                  new Set([...(selectionRef.current || []), ...selectedByBox]),
                )
              : selectedByBox;
            onChangeSelection(baseSelection);
          } else if (!dragState.additive) {
            onChangeSelection([]);
          }

          suppressClickRef.current = true;
          setTimeout(() => {
            suppressClickRef.current = false;
          }, 0);
        }

        scheduleSelectionBoxUpdate(null);
        dragStateRef.current = null;
      };

      const handleClick = (event) => {
        if (suppressClickRef.current) {
          return;
        }

        const cursorPoint = getCursorProjectPoint(event);
        const hitResult = paper.project.hitTest(cursorPoint, { fill: true });
        const ledId = hitResult?.item?.data?.ledId;
        if (!ledId) {
          return;
        }

        const currentSelection = Array.isArray(selectionRef.current)
          ? [...selectionRef.current]
          : [];
        const isMultiSelect = event.metaKey || event.ctrlKey;

        if (isMultiSelect) {
          if (currentSelection.includes(ledId)) {
            onChangeSelection(currentSelection.filter((id) => id !== ledId));
          } else {
            onChangeSelection([...currentSelection, ledId]);
          }
          return;
        }

        if (currentSelection.length === 1 && currentSelection[0] === ledId) {
          onChangeSelection([]);
          return;
        }

        onChangeSelection([ledId]);
      };

      const handleAuxClick = (event) => {
        if (event.button === 1) {
          event.preventDefault();
        }
      };

      canvas.addEventListener('wheel', handleWheel, { passive: false });
      canvas.addEventListener('mousedown', handleMouseDown);
      canvas.addEventListener('mousemove', handleMouseMove);
      canvas.addEventListener('mouseup', handleMouseUp);
      canvas.addEventListener('mouseleave', handleMouseUp);
      canvas.addEventListener('click', handleClick);
      canvas.addEventListener('auxclick', handleAuxClick);

      detachEvents = () => {
        canvas.removeEventListener('wheel', handleWheel);
        canvas.removeEventListener('mousedown', handleMouseDown);
        canvas.removeEventListener('mousemove', handleMouseMove);
        canvas.removeEventListener('mouseup', handleMouseUp);
        canvas.removeEventListener('mouseleave', handleMouseUp);
        canvas.removeEventListener('click', handleClick);
        canvas.removeEventListener('auxclick', handleAuxClick);
        if (selectionRafRef.current !== null) {
          window.cancelAnimationFrame(selectionRafRef.current);
          selectionRafRef.current = null;
        }
        pendingSelectionBoxRef.current = null;
        setSelectionBox(null);
        dragStateRef.current = null;
        panStateRef.current = null;
        viewStateRef.current = {
          center: paper.view.center.clone(),
          zoom: paper.view.zoom,
        };
      };
    };

    renderCanvas();

    return () => {
      mounted = false;
      if (selectionRafRef.current !== null) {
        window.cancelAnimationFrame(selectionRafRef.current);
        selectionRafRef.current = null;
      }
      pendingSelectionBoxRef.current = null;
      detachEvents();
    };
  }, [
    onChangeSelection,
    renderedParts,
    scheduleSelectionBoxUpdate,
    templateParts,
  ]);

  useEffect(() => {
    const paper = paperRef.current;
    if (!paper || !Array.isArray(ledItemsRef.current)) {
      return;
    }

    ledItemsRef.current.forEach((ledItem) => {
      const nextColor = getLedColor(
        activeLedColorMap,
        ledItem.ledId,
        selectedSet,
        ledItem.defaultLedColor || DEFAULT_LED_COLOR,
      );
      ledItem.path.fillColor = nextColor;
    });

    paper.view.update();
  }, [activeLedColorMap, selectedSet]);

  return (
    <div
      ref={containerRef}
      className="costumeViewerCanvasHolder"
      style={{
        display: 'flex',
        position: 'relative',
        width: '100%',
        overflowX: 'auto',
      }}
    >
      <canvas
        ref={canvasRef}
        id="costumeCanvas"
        width={600}
        height={400}
        style={{
          margin: '0 auto',
          width: '100%',
          maxWidth: '600px',
          height: '400px',
        }}
      />
      {selectionBox && (
        <div
          style={{
            position: 'absolute',
            left: overlayOffset.left + selectionBox.left,
            top: overlayOffset.top + selectionBox.top,
            width: selectionBox.width,
            height: selectionBox.height,
            border: '1px dashed #90cdf4',
            backgroundColor: 'rgba(144, 205, 244, 0.2)',
            pointerEvents: 'none',
          }}
        />
      )}
    </div>
  );
}

export default CostumeViewer;
