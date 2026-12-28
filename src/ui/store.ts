import type { Level } from '../worker/protocol';
import { type ThemeId, THEMES } from './theme';

export type Quality = 'auto' | 'high' | 'medium' | 'low';

export interface Settings {
  theme: ThemeId;
  quality: Quality;
  sound: boolean;
  calm: boolean;
  fps: boolean;
  /** Тянешь вправо — камера едет вправо, а модель влево. */
  flipTurn: boolean;
  flipWheel: boolean;
}

export interface Best {
  /** Прибыль в центах. */
  readonly pnl: number;
  readonly rank: number;
  readonly date: string;
}

const KEY = 'market-arena:v1';

interface Saved {
  settings: Settings;
  best: Partial<Record<Level, Best>>;
  replay: Record<string, number>;
  taught: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Настройки и рекорды. Если хранилище недоступно или испорчено, работаем в памяти. */
export class Store {
  private readonly data: Saved;

  constructor() {
    this.data = {
      settings: {
        theme: 'street',
        quality: 'auto',
        sound: false,
        calm: matchMedia('(prefers-reduced-motion: reduce)').matches,
        fps: false,
        flipTurn: false,
        flipWheel: false,
      },
      best: {},
      replay: {},
      taught: false,
    };
    this.load();
  }

  private load(): void {
    let raw: unknown;
    try {
      raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    } catch {
      return;
    }
    if (!isObj(raw)) return;
    if (isObj(raw.settings)) {
      const s = raw.settings;
      const q = (['auto', 'high', 'medium', 'low'] as const).find((x) => x === s.quality);
      if (q) this.data.settings.quality = q;
      const t = THEMES.find((x) => x.id === s.theme);
      // До версии 2 «Графит» стоял сам собой, а не по выбору игрока.
      if (t && (raw.v === 2 || t.id !== 'graphite')) this.data.settings.theme = t.id;
      for (const k of ['sound', 'calm', 'fps', 'flipTurn', 'flipWheel'] as const) {
        const v = s[k];
        if (typeof v === 'boolean') this.data.settings[k] = v;
      }
    }
    if (isObj(raw.best)) {
      for (const l of ['easy', 'normal', 'hard'] as const) {
        const b = raw.best[l];
        if (isObj(b) && Number.isFinite(b.pnl) && Number.isFinite(b.rank)) {
          this.data.best[l] = { pnl: Number(b.pnl), rank: Number(b.rank), date: String(b.date ?? '') };
        }
      }
    }
    if (isObj(raw.replay)) {
      for (const [k, v] of Object.entries(raw.replay)) if (Number.isFinite(v)) this.data.replay[k] = Number(v);
    }
    this.data.taught = raw.taught === true;
  }

  private save(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify({ ...this.data, v: 2 }));
    } catch {
      // Приватный режим или нет места: игра продолжает работать без сохранения.
    }
  }

  get settings(): Readonly<Settings> {
    return this.data.settings;
  }

  set(patch: Partial<Settings>): void {
    Object.assign(this.data.settings, patch);
    this.save();
  }

  best(level: Level): Best | undefined {
    return this.data.best[level];
  }

  /** Записать результат раунда. Возвращает true, если это новый рекорд. */
  record(level: Level, pnl: number, rank: number): boolean {
    const old = this.data.best[level];
    if (old && old.pnl >= pnl) return false;
    this.data.best[level] = { pnl, rank, date: new Date().toISOString().slice(0, 10) };
    this.save();
    return true;
  }

  replayBest(file: string): number | undefined {
    return this.data.replay[file];
  }

  recordReplay(file: string, ret: number): boolean {
    const old = this.data.replay[file];
    if (old !== undefined && old >= ret) return false;
    this.data.replay[file] = ret;
    this.save();
    return true;
  }

  get taught(): boolean {
    return this.data.taught;
  }

  markTaught(): void {
    this.data.taught = true;
    this.save();
  }
}
