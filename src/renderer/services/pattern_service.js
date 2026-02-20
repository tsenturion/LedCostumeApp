import { hasPath } from '../../utils';

export const EMPTY_PATTERN = {
  seqs: [],
  currentTime: 0,
};

export const normalizeHexColor = (rawColor) => {
  if (typeof rawColor !== 'string') {
    return null;
  }

  const normalized = rawColor.replace('#', '').trim();
  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    return null;
  }

  return `#${normalized.toUpperCase()}`;
};

export const parseSequenceStringToSegments = (
  sequenceString,
  frameMs = 200,
) => {
  if (typeof sequenceString !== 'string') {
    return [];
  }

  const tokens = sequenceString.split(',');
  const segments = [];
  let activeColor = null;

  tokens.forEach((token, index) => {
    const tokenColor = normalizeHexColor(token);
    if (tokenColor) {
      activeColor = tokenColor;
    }

    if (!activeColor) {
      return;
    }

    const start = index * frameMs;
    const end = start + frameMs;
    const previousSegment = segments[segments.length - 1];

    if (
      previousSegment &&
      previousSegment.color === activeColor &&
      previousSegment.end === start
    ) {
      previousSegment.end = end;
      return;
    }

    segments.push({
      start,
      end,
      color: activeColor,
    });
  });

  return segments;
};

export const parseLegacyPattern = (payload, frameMs = 200) => {
  const ledSequences = payload?.musicTrack?.ledSequences;
  const ledsConfig = payload?.musicTrack?.leds;
  if (!ledSequences || typeof ledSequences !== 'object') {
    return null;
  }

  const sequenceToLeds = {};
  if (ledsConfig && typeof ledsConfig === 'object') {
    Object.entries(ledsConfig).forEach(([ledName, ledSettings]) => {
      const sequenceName = ledSettings?.sequence;
      if (typeof sequenceName !== 'string' || !sequenceName.trim()) {
        return;
      }

      if (!sequenceToLeds[sequenceName]) {
        sequenceToLeds[sequenceName] = [];
      }
      sequenceToLeds[sequenceName].push(ledName);
    });
  }

  const seqs = Object.entries(ledSequences).map(
    ([sequenceName, sequenceString]) => ({
      id: sequenceName,
      leds: sequenceToLeds[sequenceName] || [],
      sequence: parseSequenceStringToSegments(sequenceString, frameMs),
    }),
  );

  return {
    seqs,
    currentTime: 0,
  };
};

export const ensurePatternPayload = (payload) => {
  if (!payload || typeof payload !== 'object') {
    return payload;
  }

  if (payload.pattern) {
    return payload;
  }

  const parsedLegacyPattern = parseLegacyPattern(payload);
  if (!parsedLegacyPattern) {
    return payload;
  }

  return {
    ...payload,
    pattern: parsedLegacyPattern,
  };
};

export const getPatternMusicPath = (patternPayload) => {
  const candidate =
    patternPayload?.music?.filename || patternPayload?.musicTrack?.audioFile;
  return hasPath(candidate) ? candidate : '';
};

export const getPatternCostumePath = (patternPayload) => {
  const candidate = patternPayload?.costume?.filename;
  return hasPath(candidate) ? candidate : '';
};
