const BODY_PART_ALIAS = {
  head: 'head',
  body: 'body',
  torso: 'body',
  left_hand: 'left_hand',
  left_arm: 'left_hand',
  right_hand: 'right_hand',
  right_arm: 'right_hand',
  left_leg: 'left_leg',
  right_leg: 'right_leg',
};

const SIDE_CONFIG = Object.freeze({
  front: {
    key: 'front',
    suffix: '_front',
    offsetX: -120,
    title: 'лицевая',
  },
  back: {
    key: 'back',
    suffix: '_back',
    offsetX: 120,
    title: 'задняя',
  },
});

export const DEFAULT_BODY_PART_SCHEME = Object.freeze([
  {
    key: 'head',
    center: { x: 0, y: -175 },
    size: { width: 52, height: 52 },
    fill: '#ffd1dc',
    label: 'Голова',
    shape: 'rect',
  },
  {
    key: 'body',
    center: { x: 0, y: -30 },
    size: { width: 112, height: 180 },
    fill: '#ffcccc',
    label: 'Туловище',
    shape: 'rect',
  },
  {
    key: 'left_hand',
    center: { x: -90, y: -22 },
    size: { width: 30, height: 165 },
    fill: '#ffebcc',
    label: 'Левая рука',
    shape: 'rect',
  },
  {
    key: 'right_hand',
    center: { x: 90, y: -22 },
    size: { width: 30, height: 165 },
    fill: '#ffebcc',
    label: 'Правая рука',
    shape: 'rect',
  },
  {
    key: 'left_leg',
    center: { x: -28, y: 175 },
    size: { width: 36, height: 170 },
    fill: '#ccebff',
    label: 'Левая нога',
    shape: 'rect',
  },
  {
    key: 'right_leg',
    center: { x: 28, y: 175 },
    size: { width: 36, height: 170 },
    fill: '#ccebff',
    label: 'Правая нога',
    shape: 'rect',
  },
]);

export const EMPTY_COSTUME_FILE = {
  opened: false,
  data: null,
  filename: null,
  saved: true,
};

export const DEFAULT_LED_COLOR = '#FACC15';

const toFiniteNumber = (value, fallback) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const clampSize = (value) => Math.max(12, toFiniteNumber(value, 12));

const normalizePartName = (rawName) => {
  const normalized = String(rawName || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');

  return BODY_PART_ALIAS[normalized] || '';
};

const normalizeTemplateId = (rawId, fallbackId = 'custom_part') => {
  const normalized = String(rawId || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');

  return normalized || fallbackId;
};

const normalizeColor = (rawColor, fallbackColor) => {
  const color = String(rawColor || '').trim();
  if (/^#[0-9a-f]{6}$/i.test(color)) {
    return color.toUpperCase();
  }
  return fallbackColor;
};

const normalizeLedPositions = (positions) =>
  Array.isArray(positions)
    ? positions
        .map((position) => ({
          x: toFiniteNumber(position?.x, 0),
          y: toFiniteNumber(position?.y, 0),
        }))
        .filter(
          (position) =>
            Number.isFinite(position.x) && Number.isFinite(position.y),
        )
    : [];

const normalizeRenderedPart = (rawPart) => {
  const name = normalizeTemplateId(rawPart?.name || rawPart?.id);
  if (!name) {
    return null;
  }

  const ledPositions = normalizeLedPositions(rawPart?.leds_positions);
  const portNumber = Math.max(
    1,
    Math.round(toFiniteNumber(rawPart?.port_number, 1)),
  );

  return {
    name,
    port_number: portNumber,
    leds_count: ledPositions.length,
    leds_positions: ledPositions,
    led_color: normalizeColor(
      rawPart?.led_color ?? rawPart?.ledColor,
      DEFAULT_LED_COLOR,
    ),
  };
};

const normalizeLegacyBodyParts = (rawBodyParts) => {
  if (!Array.isArray(rawBodyParts)) {
    return [];
  }

  const normalizedParts = [];
  rawBodyParts.forEach((bodyPart) => {
    const baseName = normalizePartName(bodyPart?.name);
    if (!baseName) {
      return;
    }

    const portNumber = Math.max(
      1,
      Math.round(toFiniteNumber(bodyPart?.port_number, 1)),
    );
    const frontPositions = normalizeLedPositions(
      bodyPart?.front_led_strip?.led_positions,
    );
    const backPositions = normalizeLedPositions(
      bodyPart?.back_led_strip?.led_positions,
    );

    normalizedParts.push({
      name: `${baseName}_front`,
      port_number: portNumber,
      leds_count: frontPositions.length,
      leds_positions: frontPositions,
      led_color: DEFAULT_LED_COLOR,
    });
    normalizedParts.push({
      name: `${baseName}_back`,
      port_number: portNumber,
      leds_count: backPositions.length,
      leds_positions: backPositions,
      led_color: DEFAULT_LED_COLOR,
    });
  });

  return normalizedParts;
};

export const normalizeCostumeData = (rawCostume) => {
  if (Array.isArray(rawCostume)) {
    return rawCostume.map(normalizeRenderedPart).filter(Boolean);
  }

  if (Array.isArray(rawCostume?.parts)) {
    return rawCostume.parts.map(normalizeRenderedPart).filter(Boolean);
  }

  if (Array.isArray(rawCostume?.body_parts)) {
    return normalizeLegacyBodyParts(rawCostume.body_parts);
  }

  if (Array.isArray(rawCostume?.template?.parts)) {
    return [];
  }

  return null;
};

const createDefaultTemplateParts = () =>
  Object.values(SIDE_CONFIG).flatMap((side) =>
    DEFAULT_BODY_PART_SCHEME.map((scheme) => ({
      id: `${scheme.key}${side.suffix}`,
      label: `${scheme.label}`,
      side: side.key,
      sideTitle: side.title,
      enabled: true,
      shape: scheme.shape === 'ellipse' ? 'ellipse' : 'rect',
      center: {
        x: scheme.center.x + side.offsetX,
        y: scheme.center.y,
      },
      size: {
        width: scheme.size.width,
        height: scheme.size.height,
      },
      fill: normalizeColor(scheme.fill, '#D7E4F6'),
    })),
  );

const getFallbackCustomPart = (partId, index) => {
  const isFront = partId.endsWith('_front');
  const isBack = partId.endsWith('_back');

  let side = 'custom';
  let sideTitle = 'пользовательская';
  let x = 0;

  if (isFront) {
    side = 'front';
    sideTitle = 'лицевая';
    x = -150;
  } else if (isBack) {
    side = 'back';
    sideTitle = 'задняя';
    x = 150;
  }

  return {
    id: partId,
    label: partId.replace(/_/g, ' '),
    side,
    sideTitle,
    enabled: true,
    shape: 'rect',
    center: {
      x,
      y: -160 + (index % 10) * 36,
    },
    size: {
      width: 44,
      height: 86,
    },
    fill: '#D7E4F6',
  };
};

const normalizeTemplatePart = (rawPart, index) => {
  const id = normalizeTemplateId(
    rawPart?.id || rawPart?.name,
    `custom_part_${index + 1}`,
  );
  const side = String(rawPart?.side || '').toLowerCase();
  const defaultFallback = getFallbackCustomPart(id, index);

  return {
    id,
    label: String(rawPart?.label || defaultFallback.label),
    side:
      side === SIDE_CONFIG.front.key || side === SIDE_CONFIG.back.key
        ? side
        : defaultFallback.side,
    sideTitle: String(rawPart?.sideTitle || defaultFallback.sideTitle),
    enabled: rawPart?.enabled !== false,
    shape: rawPart?.shape === 'ellipse' ? 'ellipse' : 'rect',
    center: {
      x: toFiniteNumber(
        rawPart?.center?.x ?? rawPart?.x,
        defaultFallback.center.x,
      ),
      y: toFiniteNumber(
        rawPart?.center?.y ?? rawPart?.y,
        defaultFallback.center.y,
      ),
    },
    size: {
      width: clampSize(
        rawPart?.size?.width ?? rawPart?.width ?? defaultFallback.size.width,
      ),
      height: clampSize(
        rawPart?.size?.height ?? rawPart?.height ?? defaultFallback.size.height,
      ),
    },
    fill: normalizeColor(rawPart?.fill, defaultFallback.fill),
  };
};

const normalizeTemplateParts = (rawCostume, renderedParts) => {
  const renderedPartNames = new Set(
    (Array.isArray(renderedParts) ? renderedParts : [])
      .map((part) => normalizeTemplateId(part?.name))
      .filter(Boolean),
  );

  let sourceTemplate = null;
  if (Array.isArray(rawCostume?.template?.parts)) {
    sourceTemplate = rawCostume.template.parts;
  } else if (Array.isArray(rawCostume?.templateParts)) {
    sourceTemplate = rawCostume.templateParts;
  }

  if (Array.isArray(sourceTemplate) && sourceTemplate.length > 0) {
    const normalizedTemplate = sourceTemplate
      .map((part, index) => normalizeTemplatePart(part, index))
      .filter(
        (part, index, array) =>
          array.findIndex((item) => item.id === part.id) === index,
      );

    renderedPartNames.forEach((partName) => {
      if (!normalizedTemplate.some((part) => part.id === partName)) {
        normalizedTemplate.push(
          getFallbackCustomPart(partName, normalizedTemplate.length),
        );
      }
    });

    return normalizedTemplate;
  }

  const defaultParts = createDefaultTemplateParts();
  const hasRenderedParts = renderedPartNames.size > 0;

  const templateWithEnabledFlags = defaultParts.map((part) => ({
    ...part,
    enabled: hasRenderedParts ? renderedPartNames.has(part.id) : true,
  }));

  renderedPartNames.forEach((partName) => {
    if (!templateWithEnabledFlags.some((part) => part.id === partName)) {
      templateWithEnabledFlags.push(
        getFallbackCustomPart(partName, templateWithEnabledFlags.length),
      );
    }
  });

  return templateWithEnabledFlags;
};

const mergeTemplateAndParts = (templateParts, renderedParts) => {
  const partMap = new Map(
    (Array.isArray(renderedParts) ? renderedParts : []).map((part) => [
      normalizeTemplateId(part.name),
      normalizeRenderedPart(part),
    ]),
  );

  const enabledPartIds = new Set(
    templateParts
      .filter((part) => part.enabled !== false)
      .map((part) => part.id),
  );

  const normalizedParts = [];
  enabledPartIds.forEach((partId) => {
    const existingPart = partMap.get(partId);
    if (existingPart) {
      normalizedParts.push(existingPart);
      return;
    }

    normalizedParts.push({
      name: partId,
      port_number: 1,
      leds_count: 0,
      leds_positions: [],
      led_color: DEFAULT_LED_COLOR,
    });
  });

  return normalizedParts;
};

export const normalizeCostumeDocument = (rawCostume) => {
  const normalizedPartsRaw = normalizeCostumeData(rawCostume);
  const renderedParts = Array.isArray(normalizedPartsRaw)
    ? normalizedPartsRaw
    : [];
  const templateParts = normalizeTemplateParts(rawCostume || {}, renderedParts);
  const normalizedParts = mergeTemplateAndParts(templateParts, renderedParts);

  return {
    version: 2,
    template: {
      parts: templateParts,
    },
    parts: normalizedParts,
  };
};

export const createEmptyCostumeDocument = () =>
  normalizeCostumeDocument({
    template: {
      parts: createDefaultTemplateParts(),
    },
    parts: [],
  });

export const buildCostumePayload = (costumeDocument) => {
  const normalized = normalizeCostumeDocument(costumeDocument);
  return {
    version: 2,
    template: normalized.template,
    parts: normalized.parts,
  };
};

export const isCostumePayload = (rawCostume) =>
  Array.isArray(rawCostume) ||
  Array.isArray(rawCostume?.parts) ||
  Array.isArray(rawCostume?.body_parts) ||
  Array.isArray(rawCostume?.template?.parts);
