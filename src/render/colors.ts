import { Color, SRGBColorSpace } from 'three';
import { INK } from '../ui/theme';

export type Rgb = readonly [number, number, number];

const probe = new Color();

/** Любая запись CSS-цвета → sRGB 0…1. Шейдеры пишут sRGB напрямую, поэтому без перевода в линейное. */
export function rgbOf(css: string, fallback: Rgb = [0.6, 0.6, 0.6]): Rgb {
  if (!/^(#[0-9a-f]{3,8}|rgb|hsl)/i.test(css)) return fallback;
  probe.setStyle(css, SRGBColorSpace);
  probe.getRGB(probe, SRGBColorSpace);
  return [probe.r, probe.g, probe.b];
}

const luma = (c: Rgb): number => c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11;
export const mixRgb = (a: Rgb, b: Rgb, k: number): Rgb => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
export const cssOf = (c: Rgb): string => `rgb(${c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)).join(',')})`;

/**
 * Цвет стратегии под текущую тему. На тёмной он чуть приглушён, на светлой затемнён
 * до такой плотности, чтобы точка и подпись читались на бумаге.
 */
export function tone(c: Rgb): Rgb {
  const y = luma(c);
  const grey: Rgb = [y, y, y];
  if (!INK.light) return mixRgb(c, grey, 0.2);
  const rich = mixRgb(grey, c, 1.25);
  const k = Math.min(1, 0.4 / Math.max(0.05, y));
  return [Math.max(0, rich[0] * k), Math.max(0, rich[1] * k), Math.max(0, rich[2] * k)];
}

/** Цвета сцены и лаборатории. Собираются заново при смене темы. */
export interface Palette {
  readonly light: boolean;
  readonly bg: Rgb;
  /** Линии и риски. */
  readonly ink: Rgb;
  readonly dim: Rgb;
  readonly up: Rgb;
  readonly down: Rgb;
  readonly you: Rgb;
  /** Стакан: покупатели (патина) и продавцы (медь). */
  readonly bid: Rgb;
  readonly ask: Rgb;
  /** Тлеющий цвет обвала. */
  readonly ember: Rgb;
}

export function palette(): Palette {
  const light = INK.light;
  const you = rgbOf(INK.you, [0.96, 0.77, 0.19]);
  return {
    light,
    bg: rgbOf(INK.ground, [0.05, 0.06, 0.07]),
    ink: light ? mixRgb(rgbOf(INK.text), [0.2, 0.18, 0.15], 0.3) : [0.86, 0.83, 0.76],
    dim: rgbOf(INK.text3),
    up: rgbOf(INK.up),
    down: rgbOf(INK.down),
    you,
    bid: light ? [0.21, 0.46, 0.39] : [0.45, 0.67, 0.59],
    ask: light ? [0.68, 0.36, 0.23] : [0.8, 0.55, 0.43],
    ember: light ? [0.76, 0.24, 0.12] : [0.9, 0.33, 0.17],
  };
}
