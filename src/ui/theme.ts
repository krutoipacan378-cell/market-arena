import { EXTRA_STRATEGIES, STRATEGIES } from '../bots/registry';

export type ThemeId = 'street' | 'graphite' | 'midnight' | 'terminal' | 'paper';
export const THEMES: readonly { readonly id: ThemeId; readonly name: string; readonly light: boolean }[] = [
  { id: 'street', name: 'Уолл-стрит', light: false },
  { id: 'graphite', name: 'Графит', light: false },
  { id: 'midnight', name: 'Полночь', light: false },
  { id: 'terminal', name: 'Терминал', light: false },
  { id: 'paper', name: 'Бумага', light: true },
];

/**
 * Цвета для canvas и 3D. Источник один: CSS-переменные темы в styles/tokens.css.
 * Объект меняется при смене темы, поэтому читать его надо в момент рисования, а не запоминать.
 */
export const INK = {
  ground: '#0d0f12',
  plate: '#121518',
  line: '#252a30',
  grid: 'rgba(236,231,221,0.07)',
  /** Полупрозрачные линии поверх графика: перекрестие, последняя цена. */
  hair: 'rgba(236,231,221,0.4)',
  text: '#ece7dd',
  text2: '#b3aea3',
  text3: '#928e85',
  up: '#3fb59b',
  down: '#ef6a57',
  you: '#f4c531',
  /** Текст поверх цвета you. */
  onYou: '#17130a',
  light: false,
};

const VARS: Readonly<Record<string, string>> = {
  ground: '--ground',
  plate: '--plate',
  line: '--line',
  grid: '--grid',
  hair: '--hair',
  text: '--text',
  text2: '--text-2',
  text3: '--text-3',
  up: '--up',
  down: '--down',
  you: '--you',
  onYou: '--on-you',
};

/** Включить тему и перечитать цвета. Вызывающий сам просит холсты перерисоваться. */
export function applyTheme(id: ThemeId): void {
  document.documentElement.dataset.theme = id;
  const css = getComputedStyle(document.documentElement);
  for (const [k, v] of Object.entries(VARS)) {
    const value = css.getPropertyValue(v).trim();
    if (value) (INK as unknown as Record<string, string>)[k] = value;
  }
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', INK.plate);
  INK.light = THEMES.find((t) => t.id === id)?.light ?? false;
  const you = looks.get('player');
  if (you) looks.set('player', { ...you, color: INK.you });
}

export const FONT = "Onest, 'Segoe UI', Roboto, system-ui, sans-serif";
export const font = (px: number, weight = 400): string => `${weight} ${px}px ${FONT}`;

export interface Look {
  readonly name: string;
  readonly color: string;
  readonly description: string;
}
const looks = new Map<string, Look>([...STRATEGIES, ...EXTRA_STRATEGIES].map((s) => [s.id, s]));
looks.set('player', { name: 'Ты', color: INK.you, description: 'Это ты.' });

export const look = (id: string): Look => looks.get(id) ?? { name: id, color: INK.text3, description: '' };
