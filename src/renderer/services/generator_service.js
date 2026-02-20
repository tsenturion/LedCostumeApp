import { genUID, hasPath, LED_FRAME_MS, normalizePath } from '../../utils';
import {
  createEmptyCostumeDocument,
  normalizeCostumeDocument,
} from './costume_service';
import { EMPTY_PATTERN } from './pattern_service';
import { normalizeScenarioRow } from './scenario_service';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const createSeededRandom = (seedInput = 1) => {
  let seed = Math.abs(Math.floor(seedInput)) % 2147483647;
  if (seed === 0) {
    seed = 1;
  }

  return () => {
    seed = (seed * 48271) % 2147483647;
    return (seed - 1) / 2147483646;
  };
};

const randomInt = (min, max, randomFn) => {
  const minValue = Math.ceil(min);
  const maxValue = Math.floor(max);
  if (maxValue <= minValue) {
    return minValue;
  }
  return Math.floor(randomFn() * (maxValue - minValue + 1)) + minValue;
};

const shuffle = (items, randomFn) => {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(0, index, randomFn);
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
};

const hexToRgb = (hexColor) => {
  const normalizedColor = String(hexColor || '').trim();
  if (!/^#[0-9A-Fa-f]{6}$/.test(normalizedColor)) {
    return null;
  }

  return {
    r: parseInt(normalizedColor.slice(1, 3), 16),
    g: parseInt(normalizedColor.slice(3, 5), 16),
    b: parseInt(normalizedColor.slice(5, 7), 16),
  };
};

const rgbToHex = ({ r, g, b }) => {
  const toHexPart = (value) =>
    clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0');

  return `#${toHexPart(r)}${toHexPart(g)}${toHexPart(b)}`.toUpperCase();
};

const mixHex = (sourceColor, targetColor, ratio) => {
  const source = hexToRgb(sourceColor);
  const target = hexToRgb(targetColor);
  if (!source || !target) {
    return '#FFFFFF';
  }

  const alpha = clamp(ratio, 0, 1);
  return rgbToHex({
    r: source.r + (target.r - source.r) * alpha,
    g: source.g + (target.g - source.g) * alpha,
    b: source.b + (target.b - source.b) * alpha,
  });
};

const brightenHex = (hexColor, ratio) => mixHex(hexColor, '#FFFFFF', ratio);
const darkenHex = (hexColor, ratio) => mixHex(hexColor, '#000000', ratio);

const COSTUME_FILL_POOL = Object.freeze([
  '#FBD3E0',
  '#CCE8FF',
  '#FFE2B8',
  '#D7F5CC',
  '#DCD4FF',
  '#BFEFF2',
]);

const MUSIC_PALETTES = Object.freeze({
  calm: ['#7CC6FE', '#94A3B8', '#90F1B8', '#A7F3D0', '#93C5FD'],
  bright: ['#F97316', '#FACC15', '#22D3EE', '#10B981', '#38BDF8'],
  energetic: ['#FF4D6D', '#FF9F1C', '#00F5D4', '#F15BB5', '#00BBF9'],
  contrast: ['#FB7185', '#60A5FA', '#34D399', '#FBBF24', '#C084FC'],
});

const getPartBaseId = (partId) =>
  String(partId || '').replace(/_(front|back)$/i, '');

const getPartSide = (partId) => {
  const normalized = String(partId || '').toLowerCase();
  if (normalized.endsWith('_front')) {
    return 'front';
  }
  if (normalized.endsWith('_back')) {
    return 'back';
  }
  return 'custom';
};

const createRandomTemplateParts = (templateParts, randomFn) => {
  const baseConfigByPart = new Map();
  const sideShift = {
    front: -7,
    back: 7,
    custom: 0,
  };

  const nextTemplateParts = templateParts.map((part, index) => {
    const baseId = getPartBaseId(part.id);
    if (!baseConfigByPart.has(baseId)) {
      const fillColor = COSTUME_FILL_POOL[index % COSTUME_FILL_POOL.length];
      let shape = 'rect';
      if (baseId === 'head') {
        shape = randomFn() > 0.5 ? 'rect' : 'ellipse';
      } else if (randomFn() <= 0.2) {
        shape = 'ellipse';
      }

      baseConfigByPart.set(baseId, {
        widthScale: 0.85 + randomFn() * 0.35,
        heightScale: 0.85 + randomFn() * 0.35,
        yShift: randomInt(-20, 20, randomFn),
        xShift: randomInt(-12, 12, randomFn),
        shape,
        fillColor,
      });
    }

    const baseConfig = baseConfigByPart.get(baseId);
    const side = getPartSide(part.id);
    const width = clamp(
      Math.round(Number(part.size?.width || 40) * baseConfig.widthScale),
      16,
      280,
    );
    const height = clamp(
      Math.round(Number(part.size?.height || 80) * baseConfig.heightScale),
      16,
      340,
    );
    const centerX = Math.round(
      Number(part.center?.x || 0) +
        baseConfig.xShift +
        sideShift[side] +
        randomInt(-4, 4, randomFn),
    );
    const centerY = Math.round(
      Number(part.center?.y || 0) +
        baseConfig.yShift +
        randomInt(-4, 4, randomFn),
    );

    let sideBlend = 0.16;
    let fill = darkenHex(baseConfig.fillColor, sideBlend);
    if (side === 'front') {
      sideBlend = 0.1;
      fill = brightenHex(baseConfig.fillColor, sideBlend);
    } else if (side === 'back') {
      sideBlend = 0.22;
      fill = darkenHex(baseConfig.fillColor, sideBlend);
    }

    return {
      ...part,
      enabled: true,
      shape: baseConfig.shape,
      center: {
        x: centerX,
        y: centerY,
      },
      size: {
        width,
        height,
      },
      fill,
    };
  });

  return nextTemplateParts;
};

const generateRectPositions = (ledCount, width, height, randomFn) => {
  const aspect = width / Math.max(1, height);
  const columns = Math.max(1, Math.round(Math.sqrt(ledCount * aspect)));
  const rows = Math.max(1, Math.ceil(ledCount / columns));
  const stepX = width / (columns + 1);
  const stepY = height / (rows + 1);
  const jitterX = stepX * 0.23;
  const jitterY = stepY * 0.23;

  return Array.from({ length: ledCount }).map((_, index) => {
    const columnIndex = index % columns;
    const rowIndex = Math.floor(index / columns);
    return {
      x: clamp(
        (columnIndex + 1) * stepX + (randomFn() - 0.5) * jitterX,
        0,
        width,
      ),
      y: clamp(
        (rowIndex + 1) * stepY + (randomFn() - 0.5) * jitterY,
        0,
        height,
      ),
    };
  });
};

const generateEllipsePositions = (ledCount, width, height, randomFn) => {
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const radiusX = width * 0.42;
  const radiusY = height * 0.42;

  return Array.from({ length: ledCount }).map((_, index) => {
    const radial = Math.sqrt((index + 0.5) / ledCount);
    const angle = index * goldenAngle;
    const noiseX = (randomFn() - 0.5) * (width * 0.05);
    const noiseY = (randomFn() - 0.5) * (height * 0.05);
    return {
      x: clamp(
        width / 2 + Math.cos(angle) * radiusX * radial + noiseX,
        0,
        width,
      ),
      y: clamp(
        height / 2 + Math.sin(angle) * radiusY * radial + noiseY,
        0,
        height,
      ),
    };
  });
};

const estimateLedCount = (partTemplate, randomFn) => {
  const width = Number(partTemplate?.size?.width || 40);
  const height = Number(partTemplate?.size?.height || 80);
  const area = Math.max(1, width * height);
  const areaFactor = area / 560;
  const baseCount = Math.round(areaFactor * (1.1 + randomFn() * 0.8));
  const baseId = getPartBaseId(partTemplate.id);

  if (baseId === 'head') {
    return clamp(baseCount, 6, 24);
  }
  if (baseId === 'body') {
    return clamp(baseCount, 14, 48);
  }
  return clamp(baseCount, 8, 34);
};

const buildLedPortMap = (templateParts, randomFn) => {
  const baseIds = Array.from(
    new Set(templateParts.map((part) => getPartBaseId(part.id))),
  );
  const channels = shuffle([1, 2, 3, 4, 5], randomFn);
  const portMap = new Map();
  baseIds.forEach((baseId, index) => {
    portMap.set(baseId, channels[index % channels.length]);
  });
  return portMap;
};

export const generateRandomCostumeDocument = () => {
  const baseDocument = createEmptyCostumeDocument();
  const seed = Date.now() + randomInt(100, 9000, Math.random);
  const randomFn = createSeededRandom(seed);
  const nextTemplateParts = createRandomTemplateParts(
    baseDocument.template.parts || [],
    randomFn,
  );
  const portMap = buildLedPortMap(nextTemplateParts, randomFn);

  const renderedParts = nextTemplateParts.map((partTemplate) => {
    const ledCount = estimateLedCount(partTemplate, randomFn);
    const width = Number(partTemplate?.size?.width || 40);
    const height = Number(partTemplate?.size?.height || 80);
    const positions =
      partTemplate.shape === 'ellipse'
        ? generateEllipsePositions(ledCount, width, height, randomFn)
        : generateRectPositions(ledCount, width, height, randomFn);
    const baseColor = String(partTemplate.fill || '#D7E4F6');

    return {
      name: partTemplate.id,
      port_number: portMap.get(getPartBaseId(partTemplate.id)) || 1,
      leds_count: positions.length,
      leds_positions: positions,
      led_color: brightenHex(baseColor, 0.18),
    };
  });

  return normalizeCostumeDocument({
    version: 2,
    template: {
      parts: nextTemplateParts,
    },
    parts: renderedParts,
  });
};

const toUint8Array = (rawData) => {
  if (!rawData) {
    return null;
  }

  if (rawData instanceof Uint8Array) {
    return rawData;
  }

  if (rawData instanceof ArrayBuffer) {
    return new Uint8Array(rawData);
  }

  if (ArrayBuffer.isView(rawData)) {
    return new Uint8Array(
      rawData.buffer,
      rawData.byteOffset,
      rawData.byteLength,
    );
  }

  if (rawData?.type === 'Buffer' && Array.isArray(rawData.data)) {
    return Uint8Array.from(rawData.data);
  }

  if (Array.isArray(rawData)) {
    return Uint8Array.from(rawData);
  }

  return null;
};

const buildFallbackAnalysis = (durationMs, frameMs, seed) => {
  const randomFn = createSeededRandom(seed);
  let durationValue = 90 * 1000;
  if (Number.isFinite(Number(durationMs))) {
    durationValue = Number(durationMs);
  }
  const safeDuration = clamp(durationValue, frameMs * 24, 8 * 60 * 1000);
  const frameCount = Math.max(24, Math.round(safeDuration / frameMs));
  const frames = [];
  const peakIndexes = [];
  let previousEnergy = 0;

  for (let index = 0; index < frameCount; index += 1) {
    const baseWave = 0.45 + Math.sin(index * 0.34 + randomFn() * 0.3) * 0.22;
    let pulse = 0;
    if (index % 8 === 0) {
      pulse = 0.25;
    } else if (index % 8 === 4) {
      pulse = 0.13;
    }
    const energy = clamp(baseWave + pulse + randomFn() * 0.08, 0.05, 1);
    const flux = clamp(energy - previousEnergy, 0, 1);
    if (energy > 0.6 && flux > 0.08) {
      peakIndexes.push(index);
    }

    frames.push({
      index,
      start: index * frameMs,
      end: (index + 1) * frameMs,
      energy,
      flux,
    });
    previousEnergy = energy;
  }

  const meanEnergy =
    frames.reduce((sum, frame) => sum + frame.energy, 0) / frames.length;

  return {
    durationMs: frameCount * frameMs,
    frameMs,
    frames,
    meanEnergy,
    peakIndexes,
  };
};

const createAudioContextInstance = () => {
  if (typeof window === 'undefined') {
    return null;
  }

  const ContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!ContextConstructor) {
    return null;
  }

  try {
    return new ContextConstructor();
  } catch (error) {
    return null;
  }
};

const movingAverage = (values, index, radius) => {
  let sum = 0;
  let count = 0;
  const left = Math.max(0, index - radius);
  const right = Math.min(values.length - 1, index + radius);

  for (let current = left; current <= right; current += 1) {
    sum += values[current];
    count += 1;
  }

  return count > 0 ? sum / count : 0;
};

const analyzeMusicEnergy = async ({
  audioBinary,
  trackDurationMs,
  frameMs,
}) => {
  const audioBytes = toUint8Array(audioBinary);
  const seedBase = Math.round(Number(trackDurationMs) || 0) + 7919;
  if (!audioBytes || audioBytes.byteLength < 512) {
    return buildFallbackAnalysis(trackDurationMs, frameMs, seedBase);
  }

  const audioContext = createAudioContextInstance();
  if (!audioContext) {
    return buildFallbackAnalysis(trackDurationMs, frameMs, seedBase);
  }

  let decodedBuffer = null;
  try {
    const clonedBuffer = audioBytes.buffer.slice(
      audioBytes.byteOffset,
      audioBytes.byteOffset + audioBytes.byteLength,
    );
    decodedBuffer = await audioContext.decodeAudioData(clonedBuffer);
  } catch (error) {
    return buildFallbackAnalysis(trackDurationMs, frameMs, seedBase + 19);
  } finally {
    await audioContext.close().catch(() => null);
  }

  if (!decodedBuffer) {
    return buildFallbackAnalysis(trackDurationMs, frameMs, seedBase + 97);
  }

  const channelCount = Math.max(1, decodedBuffer.numberOfChannels);
  const channelData = Array.from({ length: channelCount }).map((_, channel) =>
    decodedBuffer.getChannelData(channel),
  );
  const frameSampleSize = Math.max(
    1,
    Math.floor((decodedBuffer.sampleRate * frameMs) / 1000),
  );
  const frameCount = Math.max(
    1,
    Math.ceil(decodedBuffer.length / frameSampleSize),
  );
  const rawEnergies = Array.from({ length: frameCount }).map(() => 0);

  for (let frameIndex = 0; frameIndex < frameCount; frameIndex += 1) {
    const startSample = frameIndex * frameSampleSize;
    const endSample = Math.min(
      decodedBuffer.length,
      startSample + frameSampleSize,
    );
    let squareSum = 0;
    let sampleCount = 0;

    for (let sample = startSample; sample < endSample; sample += 2) {
      let mixedValue = 0;
      for (let channel = 0; channel < channelCount; channel += 1) {
        mixedValue += channelData[channel][sample] || 0;
      }
      mixedValue /= channelCount;
      squareSum += mixedValue * mixedValue;
      sampleCount += 1;
    }

    rawEnergies[frameIndex] =
      sampleCount > 0 ? Math.sqrt(squareSum / sampleCount) : 0;
  }

  const maxEnergy = Math.max(...rawEnergies, 0.0001);
  const normalizedEnergy = rawEnergies.map((value) =>
    clamp(value / maxEnergy, 0, 1),
  );
  const smoothedEnergy = normalizedEnergy.map((_, index) =>
    movingAverage(normalizedEnergy, index, 1),
  );
  const meanEnergy =
    smoothedEnergy.reduce((sum, value) => sum + value, 0) /
    smoothedEnergy.length;

  const rawFlux = smoothedEnergy.map((value, index) =>
    index === 0 ? 0 : Math.max(0, value - smoothedEnergy[index - 1]),
  );
  const maxFlux = Math.max(...rawFlux, 0.0001);
  const normalizedFlux = rawFlux.map((value) => clamp(value / maxFlux, 0, 1));

  const peakThreshold = clamp(meanEnergy + 0.11, 0.2, 0.86);
  const peakIndexes = [];
  for (let index = 1; index < smoothedEnergy.length - 1; index += 1) {
    const current = smoothedEnergy[index];
    if (
      current >= smoothedEnergy[index - 1] &&
      current > smoothedEnergy[index + 1] &&
      current >= peakThreshold &&
      normalizedFlux[index] > 0.08
    ) {
      peakIndexes.push(index);
    }
  }

  if (
    peakIndexes.length < Math.max(6, Math.floor(smoothedEnergy.length / 30))
  ) {
    for (let index = 0; index < smoothedEnergy.length; index += 1) {
      if (index % 3 === 0 && smoothedEnergy[index] > meanEnergy * 0.85) {
        peakIndexes.push(index);
      }
    }
  }

  const durationMs = Math.max(
    frameMs,
    Math.round((decodedBuffer.length / decodedBuffer.sampleRate) * 1000),
  );

  const frames = smoothedEnergy.map((energy, index) => ({
    index,
    start: index * frameMs,
    end: (index + 1) * frameMs,
    energy,
    flux: normalizedFlux[index],
  }));

  return {
    durationMs,
    frameMs,
    frames,
    meanEnergy,
    peakIndexes: Array.from(new Set(peakIndexes))
      .filter((index) => index >= 0 && index < frames.length)
      .sort((left, right) => left - right),
  };
};

const getMusicPalette = (analysis, randomFn) => {
  const peakRate =
    analysis.frames.length > 0
      ? analysis.peakIndexes.length / analysis.frames.length
      : 0;
  if (analysis.meanEnergy > 0.5 || peakRate > 0.14) {
    return MUSIC_PALETTES.energetic;
  }

  if (analysis.meanEnergy < 0.25 && peakRate < 0.06) {
    return randomFn() > 0.45 ? MUSIC_PALETTES.calm : MUSIC_PALETTES.contrast;
  }

  return randomFn() > 0.5 ? MUSIC_PALETTES.bright : MUSIC_PALETTES.contrast;
};

const buildLedGroups = (availableLeds) => {
  const normalizedLeds = Array.from(
    new Set(
      (Array.isArray(availableLeds) ? availableLeds : [])
        .map((led) => String(led || '').trim())
        .filter(Boolean),
    ),
  );

  const groupedByPart = new Map();
  normalizedLeds.forEach((ledId) => {
    const match = /^(.*)_([0-9]+)$/.exec(ledId);
    const partId = match ? match[1] : ledId;
    if (!groupedByPart.has(partId)) {
      groupedByPart.set(partId, []);
    }
    groupedByPart.get(partId).push(ledId);
  });

  const groupedEntries = Array.from(groupedByPart.entries()).sort(
    (left, right) => right[1].length - left[1].length,
  );

  const maxGroups = 8;
  if (groupedEntries.length <= maxGroups) {
    return groupedEntries.map(([id, leds]) => ({ id, leds }));
  }

  const primaryGroups = groupedEntries
    .slice(0, maxGroups)
    .map(([id, leds]) => ({ id, leds: [...leds] }));
  groupedEntries.slice(maxGroups).forEach(([, leds], bucketIndex) => {
    leds.forEach((led, ledIndex) => {
      primaryGroups[(bucketIndex + ledIndex) % primaryGroups.length].leds.push(
        led,
      );
    });
  });

  return primaryGroups.map((group) => ({
    ...group,
    leds: Array.from(new Set(group.leds)),
  }));
};

const normalizeSegments = (segments, frameMs, durationMs) => {
  const sortedSegments = segments
    .map((segment) => ({
      start: clamp(
        Math.round(segment.start / frameMs) * frameMs,
        0,
        durationMs,
      ),
      end: clamp(Math.round(segment.end / frameMs) * frameMs, 0, durationMs),
      color: String(segment.color || '#FFFFFF').toUpperCase(),
    }))
    .filter((segment) => segment.end > segment.start)
    .sort((left, right) => left.start - right.start);

  const result = [];
  sortedSegments.forEach((segment) => {
    const lastSegment = result[result.length - 1];
    if (!lastSegment) {
      result.push(segment);
      return;
    }

    if (segment.start <= lastSegment.end) {
      if (segment.color === lastSegment.color) {
        lastSegment.end = Math.max(lastSegment.end, segment.end);
        return;
      }

      const adjustedStart = lastSegment.end;
      if (segment.end > adjustedStart) {
        result.push({
          ...segment,
          start: adjustedStart,
        });
      }
      return;
    }

    if (
      segment.color === lastSegment.color &&
      segment.start - lastSegment.end <= frameMs
    ) {
      lastSegment.end = segment.end;
      return;
    }

    result.push(segment);
  });

  return result.filter((segment) => segment.end - segment.start >= frameMs);
};

const buildRhythmIndexes = (analysis, groupIndex) => {
  const baseRhythm = analysis.peakIndexes.length
    ? analysis.peakIndexes
    : analysis.frames
        .map((_, index) => index)
        .filter((index) => index % 3 === 0);

  const stride = 1 + (groupIndex % 3);
  const offset = groupIndex % stride;
  const narrowedRhythm = baseRhythm.filter(
    (_frameIndex, index) => index % stride === offset,
  );

  if (narrowedRhythm.length >= 6) {
    return narrowedRhythm;
  }

  const fallback = [];
  const step = 2 + (groupIndex % 3);
  for (
    let frameIndex = offset;
    frameIndex < analysis.frames.length;
    frameIndex += step
  ) {
    fallback.push(frameIndex);
  }
  return fallback;
};

const getColorDistance = (leftColor, rightColor) => {
  const left = hexToRgb(leftColor);
  const right = hexToRgb(rightColor);
  if (!left || !right) {
    return 0;
  }

  return (
    Math.abs(left.r - right.r) +
    Math.abs(left.g - right.g) +
    Math.abs(left.b - right.b)
  );
};

const buildHighContrastPalette = (palette, randomFn) => {
  const sourcePalette =
    Array.isArray(palette) && palette.length > 0
      ? palette
      : ['#FF4D6D', '#00BBF9', '#6BCB77', '#FFD93D'];
  const accentTargets = ['#FFFFFF', '#00FFFF', '#FF00FF', '#FFFF00'];
  const expandedPalette = [];

  sourcePalette.forEach((baseColor, index) => {
    expandedPalette.push(brightenHex(baseColor, 0.22));
    expandedPalette.push(darkenHex(baseColor, 0.2));
    expandedPalette.push(
      mixHex(baseColor, accentTargets[index % accentTargets.length], 0.44),
    );
  });

  const uniquePalette = Array.from(
    new Set(
      expandedPalette
        .map((color) => String(color || '').toUpperCase())
        .filter((color) => /^#[0-9A-F]{6}$/.test(color)),
    ),
  );
  const shuffledPalette = shuffle(uniquePalette, randomFn);

  return shuffledPalette.length > 0 ? shuffledPalette : sourcePalette;
};

const pickDistinctColor = ({ palette, targetIndex, previousColor }) => {
  if (!Array.isArray(palette) || palette.length === 0) {
    return '#FFFFFF';
  }

  const normalizedTarget = Math.max(0, targetIndex) % palette.length;
  const fallbackColor = palette[normalizedTarget];
  if (!previousColor) {
    return fallbackColor;
  }

  for (let index = 0; index < palette.length; index += 1) {
    const colorCandidate = palette[(normalizedTarget + index) % palette.length];
    if (
      colorCandidate !== previousColor &&
      getColorDistance(colorCandidate, previousColor) >= 150
    ) {
      return colorCandidate;
    }
  }

  return fallbackColor;
};

const buildSequenceForGroup = ({
  analysis,
  group,
  groupIndex,
  palette,
  randomFn,
}) => {
  const rhythmFrames = buildRhythmIndexes(analysis, groupIndex).slice(0, 1200);
  const rhythmFrameSet = new Set(rhythmFrames);
  const contrastPalette = buildHighContrastPalette(palette, randomFn);
  const segments = [];
  const paletteOffset = randomInt(0, contrastPalette.length - 1, randomFn);
  let previousColor = '';

  analysis.frames.forEach((frame, frameIndex) => {
    if (!frame) {
      return;
    }

    const intensity = clamp(frame.energy * 1.35 + frame.flux * 0.65, 0, 1);
    const isRhythmFrame = rhythmFrameSet.has(frameIndex);
    const isStrongPulse =
      isRhythmFrame || frame.flux > 0.42 || intensity > 0.78;
    const dynamicThreshold = isStrongPulse
      ? 0.95
      : 0.5 + clamp(intensity * 0.5, 0, 0.45);
    if (randomFn() > dynamicThreshold) {
      return;
    }

    let holdFrames = 1;
    if (isStrongPulse || intensity > 0.55) {
      holdFrames = randomInt(1, 2, randomFn);
    }

    const { start } = frame;
    const end = Math.min(
      analysis.durationMs,
      start + holdFrames * analysis.frameMs,
    );
    const colorStride = isStrongPulse ? 3 : 1;
    const paletteIndex =
      (paletteOffset + frameIndex * colorStride + Math.round(frame.flux * 9)) %
      contrastPalette.length;
    const color = pickDistinctColor({
      palette: contrastPalette,
      targetIndex: paletteIndex,
      previousColor,
    });
    previousColor = color;

    segments.push({
      start,
      end,
      color,
    });
  });

  if (!segments.length) {
    const fallbackStep = 1 + (groupIndex % 2);
    for (
      let frameIndex = groupIndex % fallbackStep;
      frameIndex < analysis.frames.length;
      frameIndex += fallbackStep
    ) {
      const start = frameIndex * analysis.frameMs;
      const paletteIndex =
        (paletteOffset + frameIndex * 2 + groupIndex) % contrastPalette.length;
      segments.push({
        start,
        end: Math.min(analysis.durationMs, start + analysis.frameMs),
        color: pickDistinctColor({
          palette: contrastPalette,
          targetIndex: paletteIndex,
          previousColor,
        }),
      });
      previousColor = segments[segments.length - 1].color;
    }
  }

  const sequence = normalizeSegments(
    segments,
    analysis.frameMs,
    analysis.durationMs,
  );

  return {
    id: `seq-${genUID()}`,
    leds: group.leds,
    sequence,
  };
};

export const generateMusicMatchedPattern = async ({
  audioBinary,
  trackDurationMs,
  availableLeds,
}) => {
  const ledGroups = buildLedGroups(availableLeds);
  if (!ledGroups.length) {
    return {
      ...EMPTY_PATTERN,
      currentTime: 0,
      seqs: [],
    };
  }

  const analysis = await analyzeMusicEnergy({
    audioBinary,
    trackDurationMs,
    frameMs: LED_FRAME_MS,
  });
  const seed =
    Math.round(analysis.meanEnergy * 10000) +
    analysis.frames.length * 37 +
    ledGroups.length * 73;
  const randomFn = createSeededRandom(seed);
  const palette = getMusicPalette(analysis, randomFn);
  const seqs = ledGroups
    .map((group, groupIndex) =>
      buildSequenceForGroup({
        analysis,
        group,
        groupIndex,
        palette,
        randomFn,
      }),
    )
    .filter((seq) => Array.isArray(seq.sequence) && seq.sequence.length > 0);

  if (!seqs.length) {
    return {
      ...EMPTY_PATTERN,
      currentTime: 0,
      seqs: [
        {
          id: `seq-${genUID()}`,
          leds: ledGroups.flatMap((group) => group.leds),
          sequence: [
            {
              start: 0,
              end: clamp(Number(trackDurationMs) || 30000, LED_FRAME_MS, 30000),
              color: '#FFFFFF',
            },
          ],
        },
      ],
    };
  }

  return {
    ...EMPTY_PATTERN,
    currentTime: 0,
    seqs,
  };
};

const buildScenarioPause = (rowIndex, patternIndex, randomFn) => {
  const pauseVariants = [0, 0, 200, 400, 600, 800, 1000];
  const base = pauseVariants[(rowIndex + patternIndex) % pauseVariants.length];
  const jitter = randomInt(0, 2, randomFn) * 200;
  return base + jitter;
};

export const generateMusicMatchedScenario = ({ musicPath, patternCatalog }) => {
  if (!hasPath(musicPath)) {
    return {
      rows: [],
      usedPatternCount: 0,
      reason: 'music-required',
    };
  }

  const normalizedMusicPath = normalizePath(musicPath);
  const catalogEntries = Array.isArray(patternCatalog) ? patternCatalog : [];
  const compatiblePatterns = catalogEntries.filter(
    (entry) =>
      hasPath(entry?.filePath) &&
      hasPath(entry?.costumeFilename) &&
      normalizePath(entry.musicFilename) === normalizedMusicPath,
  );

  if (!compatiblePatterns.length) {
    return {
      rows: [],
      usedPatternCount: 0,
      reason: 'no-patterns-for-music',
    };
  }

  const patternsByCostume = new Map();
  compatiblePatterns.forEach((patternEntry) => {
    const costumePath = String(patternEntry.costumeFilename);
    if (!patternsByCostume.has(costumePath)) {
      patternsByCostume.set(costumePath, []);
    }
    patternsByCostume.get(costumePath).push(patternEntry);
  });

  const costumeBuckets = Array.from(patternsByCostume.entries()).map(
    ([costumePath, patterns]) => ({
      costumePath,
      patterns,
    }),
  );

  if (!costumeBuckets.length) {
    return {
      rows: [],
      usedPatternCount: 0,
      reason: 'no-costume-bindings',
    };
  }

  const seed =
    normalizedMusicPath.length * 149 + compatiblePatterns.length * 29;
  const randomFn = createSeededRandom(seed);
  const shuffledBuckets = shuffle(costumeBuckets, randomFn);
  const rowCount = clamp(
    Math.round(
      Math.sqrt(shuffledBuckets.length + compatiblePatterns.length / 5),
    ),
    1,
    Math.min(4, shuffledBuckets.length),
  );
  const selectedBuckets = shuffledBuckets.slice(0, rowCount);

  const rows = selectedBuckets.map((bucket, rowIndex) => {
    const shuffledPatterns = shuffle(bucket.patterns, randomFn);
    const patternsLimit = clamp(shuffledPatterns.length, 1, 5);
    const patternCount = randomInt(1, patternsLimit, randomFn);
    const selectedPatterns = shuffledPatterns.slice(0, patternCount);

    return normalizeScenarioRow({
      id: `scenario-row-${genUID()}`,
      costume: bucket.costumePath,
      patterns: selectedPatterns.map((patternEntry, patternIndex) => ({
        id: `scenario-pattern-${genUID()}`,
        name: patternEntry.filePath,
        pause_len: buildScenarioPause(rowIndex, patternIndex, randomFn),
      })),
    });
  });

  const usedPatternCount = rows.reduce(
    (sum, row) => sum + (Array.isArray(row.patterns) ? row.patterns.length : 0),
    0,
  );

  return {
    rows,
    usedPatternCount,
    reason: '',
  };
};
