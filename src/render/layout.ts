import { strategy } from '../bots/registry';
import type { RosterItem } from '../worker/protocol';

/**
 * Геометрия циферблата. Что значит положение:
 *   расстояние от оси — доля акций (у оси всё в акциях, у края всё в деньгах);
 *   высота            — доходность счёта;
 *   сектор            — стратегия.
 */
export const R_IN = 2.5;
export const R_OUT = 9;
export const R_RIM = 9.55;
const H_MAX = 4.6;
const H_KNEE = 0.09;

export const shareToRadius = (share: number): number => R_OUT - share * (R_OUT - R_IN);

/** Доходность → высота. Около нуля почти линейно, дальше сжимается: +300 % не улетает за экран. */
export const returnToHeight = (ret: number): number =>
  Math.sign(ret) * H_MAX * (1 - Math.exp(-Math.abs(ret) / H_KNEE));

/** Та же формула для вершинного шейдера. */
export const HEIGHT_GLSL = /* glsl */ `
  float returnToHeight(float x) {
    return sign(x) * ${H_MAX.toFixed(3)} * (1.0 - exp(-abs(x) / ${H_KNEE.toFixed(3)}));
  }
`;

export const TAU = Math.PI * 2;

export interface Sector {
  readonly strategyId: string;
  readonly name: string;
  readonly count: number;
  readonly mid: number;
  readonly from: number;
  readonly to: number;
  readonly rgb: readonly [number, number, number];
}

export interface Layout {
  readonly sectors: readonly Sector[];
  /** Угол каждого бота в порядке roster. */
  readonly angle: Float32Array;
  /** Сдвиг по радиусу, чтобы соседи с одинаковой долей акций не слипались. */
  readonly spread: Float32Array;
  readonly sectorOf: Uint16Array;
  /** Индексы ботов по секторам. */
  readonly members: readonly (readonly number[])[];
  readonly playerAngle: number;
}

export function parseHex(hex: string): [number, number, number] {
  const v = Number.parseInt(hex.slice(1), 16);
  return Number.isNaN(v) ? [0.7, 0.7, 0.7] : [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}

export function hueKey([r, g, b]: readonly [number, number, number]): number {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d < 0.1) return 10; // серые — в конец круга
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h;
}

function describe(id: string): { name: string; color: string } {
  try {
    return strategy(id);
  } catch {
    return { name: id, color: '#9a9a94' };
  }
}

/** Сектора по кругу в порядке оттенка: соседние цвета переходят друг в друга, как на приборной шкале. */
export function buildLayout(roster: readonly RosterItem[], withPlayer: boolean): Layout {
  const groups = new Map<string, number[]>();
  roster.forEach((r, i) => {
    const g = groups.get(r.strategyId);
    if (g) g.push(i);
    else groups.set(r.strategyId, [i]);
  });
  const list = [...groups].map(([id, members]) => {
    const d = describe(id);
    const rgb = parseHex(d.color);
    return { id, members, name: d.name, rgb, hue: hueKey(rgb) };
  });
  list.sort((a, b) => a.hue - b.hue || (a.id < b.id ? -1 : 1));

  const angle = new Float32Array(roster.length);
  const spread = new Float32Array(roster.length);
  const sectorOf = new Uint16Array(roster.length);
  const playerWidth = withPlayer ? 0.3 : 0;
  const gap = list.length > 1 || withPlayer ? 0.028 : 0;
  // Добавка к размеру группы: даже группа из 2 ботов остаётся заметным сектором.
  const weight = (n: number): number => n + 4;
  const sum = list.reduce((s, g) => s + weight(g.members.length), 0) || 1;
  const free = TAU - playerWidth - gap * list.length;
  let at = playerWidth / 2 + gap / 2;
  const sectors = list.map((g, si): Sector => {
    const width = (free * weight(g.members.length)) / sum;
    const n = g.members.length;
    g.members.forEach((bot, i) => {
      angle[bot] = at + ((i + 0.5) / n) * width;
      spread[bot] = (((i + 1) * 0.618034) % 1) - 0.5;
      sectorOf[bot] = si;
    });
    const s: Sector = {
      strategyId: g.id,
      name: g.name,
      count: n,
      from: at,
      to: at + width,
      mid: at + width / 2,
      rgb: g.rgb,
    };
    at += width + gap;
    return s;
  });
  return { sectors, angle, spread, sectorOf, members: list.map((g) => g.members), playerAngle: 0 };
}
