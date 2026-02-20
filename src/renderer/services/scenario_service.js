import { genUID, hasPath, normalizePath, toMS } from '../../utils';
import { getPatternMusicPath } from './pattern_service';

export const createPatternRef = () => ({
  id: `scenario-pattern-${genUID()}`,
  name: '',
  pause_len: 0,
});

export const createScenarioRow = () => ({
  id: `scenario-row-${genUID()}`,
  costume: '',
  patterns: [createPatternRef()],
});

export const normalizePatternRef = (pattern) => ({
  id: pattern?.id || `scenario-pattern-${genUID()}`,
  name: pattern?.name || '',
  pause_len: Number.isFinite(Number(pattern?.pause_len))
    ? Number(pattern.pause_len)
    : 0,
});

export const normalizeScenarioRow = (row) => ({
  id: row?.id || `scenario-row-${genUID()}`,
  costume: row?.costume || '',
  patterns:
    Array.isArray(row?.patterns) && row.patterns.length > 0
      ? row.patterns.map(normalizePatternRef)
      : [createPatternRef()],
});

const looksLikeAbsolutePath = (pathValue) => {
  if (!hasPath(pathValue)) {
    return false;
  }

  return (
    /^[a-z]:[\\/]/i.test(pathValue) ||
    /^\\\\/.test(pathValue) ||
    /^\//.test(pathValue)
  );
};

const joinPathParts = (basePath, childPath) => {
  if (!hasPath(basePath)) {
    return childPath;
  }

  const normalizedBase = String(basePath).replace(/[\\/]+$/, '');
  const normalizedChild = String(childPath).replace(/^[\\/]+/, '');
  return `${normalizedBase}/${normalizedChild}`;
};

const resolveScenarioAssetPath = (assetPath, baseFolder) => {
  if (!hasPath(assetPath)) {
    return '';
  }

  if (
    looksLikeAbsolutePath(assetPath) ||
    /^(?:\.?[\\/])?data[\\/]/i.test(String(assetPath))
  ) {
    return String(assetPath);
  }

  return hasPath(baseFolder)
    ? joinPathParts(baseFolder, assetPath)
    : String(assetPath);
};

const normalizeLegacyScenarioData = (data, patternCatalog) => {
  if (!Array.isArray(data?.scenario) || data.scenario.length === 0) {
    return [createScenarioRow()];
  }

  const patternToCostume = new Map();
  const patternFilenameToCostume = new Map();
  (patternCatalog || []).forEach((patternEntry) => {
    const normalizedPatternPath = normalizePath(patternEntry.filePath);
    patternToCostume.set(
      normalizedPatternPath,
      patternEntry.costumeFilename || '',
    );
    const filename = normalizedPatternPath.split('/').pop();
    if (filename && !patternFilenameToCostume.has(filename)) {
      patternFilenameToCostume.set(
        filename,
        patternEntry.costumeFilename || '',
      );
    }
  });

  const rowsByCostume = new Map();
  data.scenario.forEach((entry) => {
    const resolvedPatternPath = resolveScenarioAssetPath(
      entry?.pattern_name,
      data?.pattern_folder,
    );
    const normalizedPatternPath = normalizePath(resolvedPatternPath);
    const patternFilename = normalizedPatternPath.split('/').pop();
    const pauseSeconds = Number(entry?.pause_duration || 0);
    const pauseMilliseconds = Number.isFinite(pauseSeconds)
      ? Math.max(0, Math.round(pauseSeconds * 1000))
      : 0;
    const costumePath =
      patternToCostume.get(normalizedPatternPath) ||
      (patternFilenameToCostume.get(patternFilename) ?? '') ||
      '';

    const rowKey = costumePath || '__no_costume__';
    const nextPattern = normalizePatternRef({
      name: resolvedPatternPath,
      pause_len: pauseMilliseconds,
    });

    const existingRow = rowsByCostume.get(rowKey);
    if (!existingRow) {
      rowsByCostume.set(rowKey, {
        id: `scenario-row-${genUID()}`,
        costume: costumePath,
        patterns: [nextPattern],
      });
      return;
    }

    existingRow.patterns.push(nextPattern);
  });

  const rows = Array.from(rowsByCostume.values()).map(normalizeScenarioRow);
  return rows.length > 0 ? rows : [createScenarioRow()];
};

export const normalizeScenarioData = (data, patternCatalog) => {
  if (Array.isArray(data)) {
    return data.length > 0
      ? data.map(normalizeScenarioRow)
      : [createScenarioRow()];
  }

  if (data && Array.isArray(data.rows)) {
    return data.rows.length > 0
      ? data.rows.map(normalizeScenarioRow)
      : [createScenarioRow()];
  }

  if (data && Array.isArray(data.scenario)) {
    return normalizeLegacyScenarioData(data, patternCatalog);
  }

  return [createScenarioRow()];
};

const mergePatternChunks = (patternChunks) => {
  const merged = patternChunks.filter(Boolean).reduce(
    (acc, chunk) => {
      if (!chunk?.pattern) {
        return acc;
      }

      const shiftedSeqs = (chunk.pattern.seqs || []).map((seq) => ({
        ...seq,
        id: seq.id || `pattern-seq-${genUID()}`,
        leds: Array.isArray(seq.leds) ? seq.leds : [],
        sequence: (seq.sequence || []).map((segment) => ({
          start: toMS(segment.start) + acc.offset,
          end: toMS(segment.end) + acc.offset,
          color: segment.color || '#FFFFFF',
        })),
      }));

      return {
        offset: acc.offset + chunk.durationMs,
        seqs: [...acc.seqs, ...shiftedSeqs],
      };
    },
    { offset: 0, seqs: [] },
  );

  return {
    bigPattern: {
      seqs: merged.seqs,
      currentTime: 0,
    },
    totalDuration: merged.offset,
  };
};

export const buildCombinedPattern = async ({
  patternRefs,
  loadPatternByPath,
  getTrackDuration,
}) => {
  const patternChunks = await Promise.all(
    (patternRefs || []).map(async (patternRef) => {
      if (!patternRef || !hasPath(patternRef.name)) {
        return null;
      }

      const loadedPatternPayload = await loadPatternByPath(patternRef.name);
      if (!loadedPatternPayload?.pattern) {
        return null;
      }

      const musicPath = getPatternMusicPath(loadedPatternPayload);
      let patternDuration = 0;
      if (hasPath(musicPath)) {
        try {
          patternDuration = await getTrackDuration(musicPath);
        } catch (error) {
          patternDuration = 0;
        }
      }

      const pauseMilliseconds =
        Number.parseInt(String(patternRef.pause_len || 0), 10) || 0;

      return {
        pattern: loadedPatternPayload.pattern,
        durationMs: patternDuration + pauseMilliseconds,
      };
    }),
  );

  return mergePatternChunks(patternChunks);
};

export const buildScenarioAudioSegments = async ({
  patternRefs,
  loadPatternByPath,
  getTrackDuration,
}) => {
  const normalizedPatternRefs = Array.isArray(patternRefs) ? patternRefs : [];
  const audioChunks = await Promise.all(
    normalizedPatternRefs.map(async (patternRef) => {
      const pauseMs =
        Number.parseInt(String(patternRef?.pause_len || 0), 10) || 0;
      if (!patternRef || !hasPath(patternRef.name)) {
        return {
          musicPath: '',
          trackDurationMs: 0,
          pauseMs,
        };
      }

      const loadedPatternPayload = await loadPatternByPath(patternRef.name);
      if (!loadedPatternPayload) {
        return {
          musicPath: '',
          trackDurationMs: 0,
          pauseMs,
        };
      }

      const musicPath = getPatternMusicPath(loadedPatternPayload);
      let trackDurationMs = 0;
      if (hasPath(musicPath)) {
        try {
          trackDurationMs = await getTrackDuration(musicPath);
        } catch (error) {
          trackDurationMs = 0;
        }
      }

      return {
        musicPath,
        trackDurationMs,
        pauseMs,
      };
    }),
  );

  let offsetMs = 0;
  const segments = [];
  audioChunks.forEach((chunk) => {
    if (hasPath(chunk.musicPath) && chunk.trackDurationMs > 0) {
      segments.push({
        musicPath: chunk.musicPath,
        startMs: offsetMs,
        endMs: offsetMs + chunk.trackDurationMs,
        durationMs: chunk.trackDurationMs,
      });
    }

    offsetMs += chunk.trackDurationMs + chunk.pauseMs;
  });

  return {
    segments,
    totalDuration: offsetMs,
  };
};
