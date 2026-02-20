export function darkenColor(color) {
  if (!color) {
    return '#FFFFFF';
  }
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);

  const darkenedR = Math.floor(r / 2)
    .toString(16)
    .padStart(2, '0');
  const darkenedG = Math.floor(g / 2)
    .toString(16)
    .padStart(2, '0');
  const darkenedB = Math.floor(b / 2)
    .toString(16)
    .padStart(2, '0');

  return `#${darkenedR}${darkenedG}${darkenedB}`;
}

export function toMS(data) {
  if (typeof data === 'number') {
    return data;
  }

  return data.getTime();
}

export function genUID() {
  return Math.ceil(Math.random() * (1000000 - 10000) + 10000);
}

export const LED_FRAME_MS = 200;
export const LED_FPS = 5;

export const APP_DATA_FOLDERS = Object.freeze({
  music: 'data/music',
  patterns: 'data/patterns',
  costumes: 'data/costumes',
  scenarios: 'data/scenarios',
  archives: 'data/archives',
  deviceOutbox: 'data/device_outbox',
});

export function normalizePath(path) {
  if (typeof path !== 'string') {
    return '';
  }

  return path.replace(/\\/g, '/').toLowerCase().trim();
}

export function hasPath(path) {
  return typeof path === 'string' && path.trim().length > 0;
}
