// Уровни качества графики. На телефонах по умолчанию «низкий», на планшетах «средний».
// Выбор сохраняется в localStorage ('if_quality'): auto | low | medium | high.

// основной ввод — палец и нет наведения: телефоны и планшеты (ноутбук с сенсорным экраном сюда не попадает).
// Принудительно: ?touch=1 / ?touch=0 в адресе.
const forced = typeof location !== 'undefined' ? new URLSearchParams(location.search).get('touch') : null;
export const IS_TOUCH =
  forced != null
    ? forced === '1'
    : typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches && !!window.matchMedia?.('(hover: none)').matches;

// сразу помечаем страницу — от этого зависят компактный интерфейс и экран «поверните телефон»
if (IS_TOUCH && typeof document !== 'undefined') document.body.classList.add('touch');

const PRESETS = {
  low: { name: 'Низкая', pixelRatio: 1, antialias: false, shadows: false, shadowMap: 0, grass: 0, bushes: 0.4, flowers: 0.3, seaSegments: 160, particles: 0.45 },
  medium: { name: 'Средняя', pixelRatio: 1.5, antialias: true, shadows: true, shadowMap: 1024, grass: 0.4, bushes: 0.7, flowers: 0.6, seaSegments: 250, particles: 0.7 },
  high: { name: 'Высокая', pixelRatio: 2, antialias: true, shadows: true, shadowMap: 2048, grass: 1, bushes: 1, flowers: 1, seaSegments: 400, particles: 1 },
};

export function autoQuality() {
  if (!IS_TOUCH) return 'high';
  const short = Math.min(screen.width, screen.height);
  return short < 700 ? 'low' : 'medium'; // телефон / планшет
}

export function qualitySetting() {
  return localStorage.getItem('if_quality') || 'auto';
}

export function setQualitySetting(v) {
  localStorage.setItem('if_quality', v);
}

/** Действующий пресет с полем id. */
export function currentQuality() {
  const s = qualitySetting();
  const id = PRESETS[s] ? s : autoQuality();
  return { id, ...PRESETS[id] };
}

export const QUALITY_OPTIONS = [
  ['auto', 'Авто'],
  ['low', PRESETS.low.name],
  ['medium', PRESETS.medium.name],
  ['high', PRESETS.high.name],
];
