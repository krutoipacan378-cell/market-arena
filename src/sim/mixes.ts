import type { Mix } from './population';
import type { Level } from '../worker/protocol';

/** Обычный рынок: доли стратегий на 300 ботов. */
export const LIVE_MIX: Mix = {
  maker: 18,
  grid: 14,
  scalper: 6,
  momentum: 24,
  breakout: 14,
  trend: 14,
  herd: 28,
  reversion: 26,
  contrarian: 14,
  value: 16,
  accumulator: 12,
  rebalancer: 12,
  whale: 5,
  news: 10,
  sniper: 5,
  bookreader: 10,
  tape: 8,
  panic: 18,
  martingale: 10,
  noise: 36,
};

export interface LevelSpec {
  readonly name: string;
  readonly hint: string;
  readonly mix: Mix;
  readonly newsEveryMs: number;
  /** Задержка автоследования. */
  readonly followMs: number;
  /** Вероятность обвала посреди раунда. */
  readonly crashChance: number;
  readonly cash: number;
  readonly shares: number;
}

export const LEVELS: Readonly<Record<Level, LevelSpec>> = {
  easy: {
    name: 'Спокойный рынок',
    hint: 'Много случайных трейдеров, новостей почти нет, снайперов нет.',
    mix: { ...LIVE_MIX, noise: 70, sniper: 0, maker: 12, scalper: 2, momentum: 14, herd: 14, news: 3, panic: 10 },
    newsEveryMs: 170_000,
    followMs: 1000,
    crashChance: 0,
    cash: 4_000_000,
    shares: 400,
  },
  normal: {
    name: 'Обычный рынок',
    hint: 'Новости выходят регулярно, рядом работают другие маркет-мейкеры и снайперы.',
    mix: { ...LIVE_MIX, noise: 44, maker: 14 },
    newsEveryMs: 60_000,
    followMs: 2000,
    crashChance: 0.15,
    cash: 4_000_000,
    shares: 400,
  },
  hard: {
    name: 'Шторм',
    hint: 'Снайперы бьют по устаревшим ценам, новости одна за другой, возможен обвал.',
    mix: { ...LIVE_MIX, sniper: 14, news: 20, panic: 28, herd: 36, maker: 18, noise: 30 },
    newsEveryMs: 28_000,
    followMs: 4000,
    crashChance: 0.6,
    cash: 4_000_000,
    shares: 400,
  },
};
