import React, { useCallback, useEffect, useRef, useState } from 'react';
import WaveSurfer from 'wavesurfer.js';
import { DataSet, Timeline } from 'vis-timeline/standalone';
import 'vis-timeline/styles/vis-timeline-graph2d.min.css';

import {
  Box,
  Button,
  Checkbox,
  Flex,
  FormControl,
  FormLabel,
  IconButton,
  Input,
  Text,
} from '@chakra-ui/react';
import { RepeatIcon } from '@chakra-ui/icons';

import { darkenColor, genUID, toMS } from '../../utils';

const VIS_STYLES = `
.vis-timeline.vis-bottom.vis-ltr {
  border-radius: 10px;
  box-shadow: 0 2px 10px rgba(0,0,0,0.35);
  background-color: #212833;
}
.vis-labelset .vis-label {
  color: #d7dde7;
  border-color: rgba(148, 163, 184, 0.28);
}
.vis-text {
  color: #d7dde7 !important;
}
.vis-item .vis-delete {
  right: -15px;
  width: 15px;
  height: 100%;
}
.vis-item .vis-delete:after,
.vis-item .vis-delete-rtl:after {
  content: "×";
  color: #f87171;
  font-family: Arial, sans-serif;
  font-size: 15px;
  font-weight: bold;
}
`;

const toMsSafe = (value) => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }

  if (value instanceof Date) {
    return value.getTime();
  }

  try {
    return toMS(value);
  } catch (_error) {
    return 0;
  }
};

const TIMELINE_MIN_WINDOW_MS = 200;
const TIMELINE_MAX_WINDOW_MS = 30 * 60 * 1000;
const SELECTED_LEDS_GROUP_ID = '__selected_leds_group__';

const clampWindow = (start, end, minBound, maxBound) => {
  let nextStart = start;
  let nextEnd = end;
  const minValue = Math.min(minBound, maxBound);
  const maxValue = Math.max(minBound, maxBound);
  const span = Math.max(1, nextEnd - nextStart);

  if (span >= maxValue - minValue) {
    return {
      start: minValue,
      end: maxValue,
    };
  }

  if (nextStart < minValue) {
    nextEnd += minValue - nextStart;
    nextStart = minValue;
  }

  if (nextEnd > maxValue) {
    nextStart -= nextEnd - maxValue;
    nextEnd = maxValue;
  }

  if (nextStart < minValue) {
    nextStart = minValue;
  }

  if (nextEnd > maxValue) {
    nextEnd = maxValue;
  }

  return {
    start: nextStart,
    end: nextEnd,
  };
};

function AudioTimeline({
  audioFile,
  initialItems = [],
  initialGroups = [],
  selection,
  onChangeSelection,
  pattern,
  updatePattern,
  updateCurrentTime,
  showAllGroups,
  onShowAllGroupsChange,
}) {
  const patternRef = useRef(pattern);
  const waveSurferRef = useRef(null);
  const timelineHostRef = useRef(null);
  const waveformHostRef = useRef(null);
  const timelineRef = useRef(null);
  const [timeline, setTimeline] = useState(null);
  const [items] = useState(() => new DataSet(initialItems));
  const [groups] = useState(() => new DataSet(initialGroups));
  const [showForm, setShowForm] = useState(false);
  const [markerDetails, setMarkerDetails] = useState({
    start: 0,
    end: 0,
    color: '#FFFFFF',
    itemId: null,
    item: null,
  });
  const zoomRef = useRef(20);
  const [isAllGroups, setAllGroups] = useState(
    typeof showAllGroups === 'boolean' ? showAllGroups : true,
  );
  const [trackDurationMs, setTrackDurationMs] = useState(10 * 60 * 1000);
  const waveReadyRef = useRef(false);
  const lastPushTimeRef = useRef(-1);
  const lastCenterMoveRef = useRef(-1);
  const lastCustomTimeRef = useRef(-1);
  const timelinePanStateRef = useRef(null);

  const onChangeItems = useCallback(
    (itemsDataset, changedItem) => {
      const basePattern =
        patternRef.current && Array.isArray(patternRef.current.seqs)
          ? patternRef.current
          : { seqs: [] };
      const nextPattern = {
        ...basePattern,
        seqs: [...basePattern.seqs],
      };

      const seqIndex = nextPattern.seqs.findIndex(
        (entry) => String(entry.id) === String(changedItem.group),
      );
      if (seqIndex < 0) {
        return;
      }

      const itemsArray = itemsDataset.get({ returnType: 'Array' });
      nextPattern.seqs[seqIndex] = {
        ...nextPattern.seqs[seqIndex],
        sequence: itemsArray
          .filter((entry) => String(entry.group) === String(changedItem.group))
          .sort((left, right) => toMsSafe(left.start) - toMsSafe(right.start))
          .map((entry) => ({
            start: toMsSafe(entry.start),
            end: toMsSafe(entry.end),
            color: entry.className,
          })),
      };

      updatePattern(nextPattern);
    },
    [updatePattern],
  );

  useEffect(() => {
    if (typeof showAllGroups === 'boolean') {
      setAllGroups(showAllGroups);
    }
  }, [showAllGroups]);

  useEffect(() => {
    const safePattern =
      pattern && Array.isArray(pattern.seqs) ? pattern : { seqs: [] };
    const selectedLeds = Array.isArray(selection) ? selection : [];

    if (!selectedLeds.length && !isAllGroups) {
      items.clear();
      groups.clear();
      timeline?.redraw();
      return;
    }

    const selectedSet = new Set(selectedLeds);
    const nextItems = [];

    items.clear();
    groups.clear();

    safePattern.seqs.forEach((seq) => {
      const leds = Array.isArray(seq.leds) ? seq.leds : [];
      const sequence = Array.isArray(seq.sequence) ? seq.sequence : [];
      const intersects = leds.some((ledId) => selectedSet.has(ledId));

      if (!isAllGroups && !intersects) {
        return;
      }

      const group = {
        id: seq.id,
        content: `SEQ_${seq.id}`,
        value: leds,
      };
      groups.add(group);

      sequence.forEach((entry, index) => {
        const start = toMsSafe(entry.start);
        const end = Math.max(start + 1, toMsSafe(entry.end));
        const color = String(entry.color || '#FFFFFF');

        nextItems.push({
          id: `${seq.id}-${index}`,
          content: '',
          start,
          end,
          className: color,
          group: group.id,
          style: `background-color: ${color}; border-color: ${darkenColor(color)};`,
        });
      });
    });

    if (selectedLeds.length > 0) {
      groups.add({
        id: SELECTED_LEDS_GROUP_ID,
        content: `LEDS_GROUP (${selectedLeds.length})`,
        value: selectedLeds,
      });
    }

    items.update(nextItems);
    timeline?.redraw();
  }, [selection, pattern, isAllGroups, groups, items, timeline]);

  useEffect(() => {
    patternRef.current = pattern;
  }, [pattern]);

  useEffect(() => {
    const host = waveformHostRef.current;
    if (!host) {
      return undefined;
    }

    waveReadyRef.current = false;
    const waveSurfer = WaveSurfer.create({
      container: host,
      height: 74,
      dragToSeek: true,
      waveColor: '#ff7f50',
      progressColor: '#ff4d4f',
      cursorColor: '#dbeafe',
      autoCenter: true,
      cursorWidth: 2,
      autoScroll: true,
      barWidth: 1,
      hideScrollbar: true,
      responsive: true,
      minPxPerSec: zoomRef.current,
    });

    waveSurferRef.current = waveSurfer;

    if (audioFile?.data) {
      const audioBlob = new Blob([audioFile.data], { type: 'audio/mpeg' });
      waveSurfer.loadBlob(audioBlob);
    }

    const onReady = () => {
      waveReadyRef.current = true;
      const duration = waveSurfer.getDuration();
      if (Number.isFinite(duration) && duration > 0) {
        setTrackDurationMs(duration * 1000);
      }
    };

    const handleKeyDown = (event) => {
      if (event.key !== ' ') {
        return;
      }
      event.preventDefault();
      setShowForm(false);
      if (waveReadyRef.current) {
        waveSurfer.playPause();
      }
    };

    const handleZoomScrollChange = (event) => {
      if (!event.altKey) {
        return;
      }

      event.preventDefault();

      if (!waveReadyRef.current || !waveSurferRef.current) {
        return;
      }

      const duration = waveSurferRef.current.getDuration();
      if (!Number.isFinite(duration) || duration <= 0) {
        return;
      }

      const currentZoom = Number(host.dataset.zoomValue || zoomRef.current);
      const nextZoom = Math.min(
        500,
        Math.max(0, currentZoom + event.deltaY * 0.01),
      );

      waveSurferRef.current.zoom(nextZoom);
      host.dataset.zoomValue = String(nextZoom);
      zoomRef.current = nextZoom;
    };

    waveSurfer.on('ready', onReady);
    document.addEventListener('keydown', handleKeyDown);
    host.addEventListener('wheel', handleZoomScrollChange, { passive: false });

    return () => {
      waveSurfer.un('ready', onReady);
      document.removeEventListener('keydown', handleKeyDown);
      host.removeEventListener('wheel', handleZoomScrollChange);
      waveReadyRef.current = false;
      waveSurfer.destroy();
      if (waveSurferRef.current === waveSurfer) {
        waveSurferRef.current = null;
      }
    };
  }, [audioFile?.data]);

  useEffect(() => {
    const host = timelineHostRef.current;
    if (!host) {
      return undefined;
    }

    const options = {
      editable: {
        add: false,
        updateTime: true,
        remove: true,
      },
      clickToUse: false,
      horizontalScroll: true,
      zoomKey: 'altKey',
      stack: false,
      stackSubgroups: false,
      zoomFriction: -4,
      zoomMin: 200,
      zoomMax: 30 * 60 * 1000,
      showCurrentTime: true,
      selectable: true,
      multiselect: false,
      autoResize: true,
      snap: (date) => date,
      onMove: (item, callback) => {
        callback(item);
        items.update(item);
        onChangeItems(items, item);
      },
      onRemove: (item, callback) => {
        callback(item);
        items.remove(item.id);
        onChangeItems(items, item);
      },
      onMoving: (item, callback) => {
        callback(item);
      },
      start: new Date(0),
      min: new Date(0),
      max: trackDurationMs,
      end: trackDurationMs,
      timeAxis: { scale: 'minute', step: 1 / 6 },
      format: {
        minorLabels: {
          second: 'mm:ss',
          minute: 'mm:ss',
          hour: 'mm:ss',
          weekday: 'mm:ss',
          day: 'mm:ss',
        },
        majorLabels: {
          second: 'mm:ss:SSS',
          minute: 'mm:ss:SSS',
          hour: 'mm:ss:SSS',
          weekday: 'mm:ss:SSS',
          day: 'mm:ss:SSS',
          week: 'mm:ss:SSS',
        },
      },
    };

    const newTimeline = new Timeline(host, items, groups, options);

    const updateTimeline = () => {
      if (!waveSurferRef.current || !waveReadyRef.current) {
        return;
      }

      const currentTimeMs = waveSurferRef.current.getCurrentTime() * 1000;
      if (Math.abs(currentTimeMs - lastCenterMoveRef.current) >= 300) {
        newTimeline.moveTo(currentTimeMs);
        lastCenterMoveRef.current = currentTimeMs;
      }
      if (Math.abs(currentTimeMs - lastCustomTimeRef.current) >= 60) {
        newTimeline.setCustomTime(currentTimeMs, 'currentTime');
        lastCustomTimeRef.current = currentTimeMs;
      }
      if (Math.abs(currentTimeMs - lastPushTimeRef.current) >= 100) {
        updateCurrentTime(currentTimeMs);
        lastPushTimeRef.current = currentTimeMs;
      }
    };

    const onSelectMarker = (props) => {
      if (props.items.length > 0) {
        const itemId = props.items[0];
        const item = items.get(itemId);

        setMarkerDetails({
          item: { ...item },
          itemId,
          start: toMsSafe(item.start),
          end: toMsSafe(item.end),
          color: item.className || '#FFFFFF',
        });
        setShowForm(true);

        const safePattern =
          patternRef.current && Array.isArray(patternRef.current.seqs)
            ? patternRef.current
            : { seqs: [] };
        const seqIndex = safePattern.seqs.findIndex(
          (entry) => String(entry.id) === String(item.group),
        );

        if (seqIndex >= 0) {
          onChangeSelection(safePattern.seqs[seqIndex].leds);
        }
      } else {
        setShowForm(false);
      }
    };

    const onTimeChange = (event) => {
      if (!waveSurferRef.current || !waveReadyRef.current) {
        return;
      }

      const nextTime = toMsSafe(event.time);
      waveSurferRef.current.setTime(nextTime / 1000);
      updateCurrentTime(nextTime);
      lastPushTimeRef.current = nextTime;
      lastCustomTimeRef.current = nextTime;
    };

    const waveSurfer = waveSurferRef.current;
    if (waveSurfer) {
      waveSurfer.on('audioprocess', updateTimeline);
      waveSurfer.on('seek', updateTimeline);
      waveSurfer.on('drag', updateTimeline);
      waveSurfer.on('timeupdate', updateTimeline);
      waveSurfer.on('click', updateTimeline);
    }

    newTimeline.on('select', onSelectMarker);
    newTimeline.on('timechange', onTimeChange);
    newTimeline.addCustomTime(0, 'currentTime');

    timelineRef.current = newTimeline;
    setTimeline(newTimeline);

    return () => {
      if (waveSurfer) {
        waveSurfer.un('audioprocess', updateTimeline);
        waveSurfer.un('seek', updateTimeline);
        waveSurfer.un('drag', updateTimeline);
        waveSurfer.un('timeupdate', updateTimeline);
        waveSurfer.un('click', updateTimeline);
      }

      newTimeline.off('select', onSelectMarker);
      newTimeline.off('timechange', onTimeChange);
      newTimeline.destroy();

      if (timelineRef.current === newTimeline) {
        timelineRef.current = null;
      }
      setTimeline(null);
    };
  }, [
    groups,
    items,
    onChangeItems,
    onChangeSelection,
    trackDurationMs,
    updateCurrentTime,
  ]);

  useEffect(() => {
    if (!timeline) {
      return undefined;
    }

    const onTimelineClick = (props) => {
      if ((props.event.metaKey || props.event.ctrlKey) && props.group != null) {
        const markerStartTime = toMsSafe(props.time);
        const markerEndTime = markerStartTime + 1000;
        const newGroupId = genUID();
        const selectedLeds = Array.isArray(selection) ? selection : [];
        const isSelectedLedsGroup =
          String(props.group) === SELECTED_LEDS_GROUP_ID;

        const item = {
          id: genUID(),
          content: '',
          start: markerStartTime,
          end: markerEndTime,
          group: isSelectedLedsGroup ? newGroupId : props.group,
          className: '#FFFFFF',
          style: `background-color: #FFFFFF; border-color: ${darkenColor('#FFFFFF')};`,
        };

        items.add(item);

        const safePattern =
          pattern && Array.isArray(pattern.seqs) ? pattern : { seqs: [] };
        const nextPattern = {
          ...safePattern,
          seqs: [...safePattern.seqs],
        };

        const seqIndex = nextPattern.seqs.findIndex(
          (entry) => String(entry.id) === String(props.group),
        );

        const patternItem = {
          start: markerStartTime,
          end: markerEndTime,
          color: item.className,
        };

        if (seqIndex >= 0) {
          nextPattern.seqs[seqIndex] = {
            ...nextPattern.seqs[seqIndex],
            sequence: [
              ...(Array.isArray(nextPattern.seqs[seqIndex].sequence)
                ? nextPattern.seqs[seqIndex].sequence
                : []),
              patternItem,
            ],
          };
        } else {
          nextPattern.seqs.push({
            sequence: [patternItem],
            leds: [...selectedLeds],
            id: newGroupId,
          });
        }

        updatePattern(nextPattern);
        return;
      }

      if (props.item == null && props.items == null) {
        setShowForm(false);
        const nextTime = toMsSafe(props.time);

        if (waveSurferRef.current && waveReadyRef.current) {
          waveSurferRef.current.setTime(nextTime / 1000);
        }

        timeline.setCustomTime(nextTime, 'currentTime');
        updateCurrentTime(nextTime);
        lastPushTimeRef.current = nextTime;
        lastCustomTimeRef.current = nextTime;
      }
    };

    timeline.on('click', onTimelineClick);

    return () => {
      timeline.off('click', onTimelineClick);
    };
  }, [items, pattern, selection, timeline, updateCurrentTime, updatePattern]);

  useEffect(() => {
    if (!timeline || !timelineHostRef.current) {
      return undefined;
    }

    const host = timelineHostRef.current;
    const maxBound = Math.max(trackDurationMs, TIMELINE_MIN_WINDOW_MS);

    const handleTimelineWheel = (event) => {
      event.preventDefault();

      const range = timeline.getWindow();
      const currentStart = toMsSafe(range.start);
      const currentEnd = toMsSafe(range.end);
      const currentSpan = Math.max(1, currentEnd - currentStart);
      const zoomScale = event.deltaY < 0 ? 0.82 : 1.22;
      const desiredSpan = Math.max(
        TIMELINE_MIN_WINDOW_MS,
        Math.min(TIMELINE_MAX_WINDOW_MS, currentSpan * zoomScale),
      );
      const hostRect = host.getBoundingClientRect();
      const hostWidth = Math.max(1, hostRect.width);
      const cursorRatio = Math.min(
        1,
        Math.max(0, (event.clientX - hostRect.left) / hostWidth),
      );
      const anchorTime = currentStart + currentSpan * cursorRatio;

      const nextStart = anchorTime - desiredSpan * cursorRatio;
      const nextEnd = nextStart + desiredSpan;
      const bounded = clampWindow(nextStart, nextEnd, 0, maxBound);
      timeline.setWindow(bounded.start, bounded.end, { animation: false });
    };

    const stopPan = () => {
      timelinePanStateRef.current = null;
      host.style.cursor = 'default';
    };

    const handleTimelineMouseDown = (event) => {
      if (event.button !== 1) {
        return;
      }

      event.preventDefault();
      const range = timeline.getWindow();
      timelinePanStateRef.current = {
        startX: event.clientX,
        start: toMsSafe(range.start),
        end: toMsSafe(range.end),
      };
      host.style.cursor = 'grabbing';
    };

    const handleTimelineMouseMove = (event) => {
      const panState = timelinePanStateRef.current;
      if (!panState) {
        return;
      }

      event.preventDefault();
      const hostRect = host.getBoundingClientRect();
      const hostWidth = Math.max(1, hostRect.width);
      const currentSpan = Math.max(1, panState.end - panState.start);
      const deltaX = event.clientX - panState.startX;
      const deltaMs = (-deltaX / hostWidth) * currentSpan;
      const bounded = clampWindow(
        panState.start + deltaMs,
        panState.end + deltaMs,
        0,
        maxBound,
      );
      timeline.setWindow(bounded.start, bounded.end, { animation: false });
    };

    const handleTimelineAuxClick = (event) => {
      if (event.button === 1) {
        event.preventDefault();
      }
    };

    host.addEventListener('wheel', handleTimelineWheel, { passive: false });
    host.addEventListener('mousedown', handleTimelineMouseDown);
    host.addEventListener('auxclick', handleTimelineAuxClick);
    window.addEventListener('mousemove', handleTimelineMouseMove, {
      passive: false,
    });
    window.addEventListener('mouseup', stopPan);

    return () => {
      stopPan();
      host.removeEventListener('wheel', handleTimelineWheel);
      host.removeEventListener('mousedown', handleTimelineMouseDown);
      host.removeEventListener('auxclick', handleTimelineAuxClick);
      window.removeEventListener('mousemove', handleTimelineMouseMove);
      window.removeEventListener('mouseup', stopPan);
    };
  }, [timeline, trackDurationMs]);

  useEffect(() => {
    if (!markerDetails?.itemId) {
      return;
    }

    items.update({
      id: markerDetails.itemId,
      start: toMsSafe(markerDetails.start),
      end: Math.max(
        toMsSafe(markerDetails.end),
        toMsSafe(markerDetails.start) + 1,
      ),
      className: markerDetails.color,
      style: `background-color: ${
        markerDetails.color
      }; border-color: ${darkenColor(markerDetails.color)};`,
    });

    if (markerDetails.hard && markerDetails.item) {
      onChangeItems(items, markerDetails.item);
      setMarkerDetails((prev) => ({
        ...prev,
        hard: false,
      }));
    }

    timeline?.redraw();
  }, [items, markerDetails, onChangeItems, timeline]);

  const hasAudioData = Boolean(audioFile?.data);

  return (
    <Box>
      <style>{VIS_STYLES}</style>
      <Box
        ref={waveformHostRef}
        style={{ width: '100%', margin: '10px 0', minHeight: '120px' }}
      />

      {!hasAudioData && (
        <Text fontSize="xs" color="slate.600" mb={2}>
          Аудио не загружено. Выберите файл музыки, чтобы редактировать паттерн
          по дорожке.
        </Text>
      )}

      {showForm && markerDetails?.itemId != null && (
        <Box
          padding="10px"
          bg="white"
          boxShadow="0 2px 10px rgba(0,0,0,0.1)"
          borderRadius="4px"
          maxWidth="640px"
          m="10px auto"
        >
          <Flex gap="4" flexWrap="wrap">
            <FormControl id="start-time" minW="160px">
              <FormLabel mb={1}>Старт (мс)</FormLabel>
              <Input
                type="number"
                step="1"
                value={toMsSafe(markerDetails.start)}
                onChange={(event) => {
                  setMarkerDetails({
                    ...markerDetails,
                    hard: true,
                    start: Number.parseInt(
                      String(event.target.value || '0'),
                      10,
                    ),
                  });
                }}
              />
            </FormControl>

            <FormControl id="end-time" minW="160px">
              <FormLabel mb={1}>Конец (мс)</FormLabel>
              <Input
                type="number"
                step="1"
                value={toMsSafe(markerDetails.end)}
                onChange={(event) => {
                  setMarkerDetails({
                    ...markerDetails,
                    hard: true,
                    end: Number.parseInt(String(event.target.value || '0'), 10),
                  });
                }}
              />
            </FormControl>

            <FormControl id="color-picker" minW="160px">
              <FormLabel mb={1}>Цвет</FormLabel>
              <Input
                type="color"
                value={markerDetails.color}
                onChange={(event) => {
                  setMarkerDetails({
                    ...markerDetails,
                    color: event.target.value,
                  });
                }}
              />
            </FormControl>

            {markerDetails.item?.className !== markerDetails.color && (
              <IconButton
                alignSelf="end"
                aria-label="Применить цвет"
                onClick={() => onChangeItems(items, markerDetails.item)}
                icon={<RepeatIcon />}
              />
            )}
          </Flex>
        </Box>
      )}

      <Flex alignItems="center" gap={3} mb={2}>
        <Checkbox
          size="sm"
          colorScheme="teal"
          isChecked={isAllGroups}
          onChange={(event) => {
            const nextValue = event.target.checked;
            setAllGroups(nextValue);
            onShowAllGroupsChange?.(nextValue);
            onChangeSelection(Array.isArray(selection) ? [...selection] : []);
          }}
        >
          Показывать все группы
        </Checkbox>
        <Button
          size="xs"
          variant="outline"
          onClick={() => {
            setAllGroups(true);
            onShowAllGroupsChange?.(true);
          }}
        >
          Показать все
        </Button>
        <Text fontSize="xs" color="slate.600">
          Колесико: масштаб таймлайна. Средняя кнопка: перемещение области.
        </Text>
      </Flex>

      <div
        ref={timelineHostRef}
        style={{ minHeight: '180px', height: 'auto' }}
      />
    </Box>
  );
}

export default AudioTimeline;
