import type { Debrief } from '../sim/debrief';
import { EVENTS } from '../sim/events/catalog';
import { BOSS_ROUNDS, CAREER } from '../sim/rounds';
import type { EventId, Level } from '../worker/protocol';
import { type Achievement, ACHIEVEMENTS } from './achievements';

const KEY = 'market-arena:profile';

export interface RoundBest {
  /** Прибыль от игры, центы. */
  readonly result: number;
  readonly passed: boolean;
  readonly tries: number;
}

export interface Saved {
  /** Особые раунды: career-1, boss-whale, daily-2026-12-24. */
  rounds: Record<string, RoundBest>;
  /** id достижения → дата. */
  unlocked: Record<string, string>;
  played: number;
  /** Прибыльных раундов подряд. */
  streak: number;
  events: EventId[];
  lab: string[];
  ownScenario: boolean;
  beatHold: boolean;
}

export interface RoundOutcome {
  readonly unlocked: readonly Achievement[];
  /** Лучший результат этого особого раунда. */
  readonly best: boolean;
  /** Условия выполнены впервые. */
  readonly firstPass: boolean;
}

type Shelf = Pick<Storage, 'getItem' | 'setItem'>;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string'))] : []);
const count = (v: unknown): number => (Number.isSafeInteger(v) && Number(v) > 0 ? Number(v) : 0);
const isRound = (id: string): boolean => /^daily-\d{4}-\d{2}-\d{2}$/.test(id) || [...CAREER, ...BOSS_ROUNDS].some((r) => r.id === id);

/** Местная дата вида 2026-12-24: от неё зависит испытание дня. */
export function today(d = new Date()): string {
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** Карьера, достижения и рекорды особых раундов. Испорченное хранилище не ломает игру. */
export class Profile {
  readonly data: Saved = { rounds: {}, unlocked: {}, played: 0, streak: 0, events: [], lab: [], ownScenario: false, beatHold: false };

  constructor(private readonly shelf: Shelf | null = typeof localStorage === 'undefined' ? null : localStorage) {
    let raw: unknown;
    try {
      raw = JSON.parse(this.shelf?.getItem(KEY) ?? 'null');
    } catch {
      return;
    }
    if (!isObj(raw)) return;
    const d = this.data;
    if (isObj(raw.rounds)) {
      for (const [id, r] of Object.entries(raw.rounds)) {
        if (isRound(id) && isObj(r) && Number.isFinite(r.result)) d.rounds[id] = { result: Number(r.result), passed: r.passed === true, tries: Math.max(1, count(r.tries)) };
      }
    }
    if (isObj(raw.unlocked)) for (const a of ACHIEVEMENTS) if (typeof raw.unlocked[a.id] === 'string') d.unlocked[a.id] = String(raw.unlocked[a.id]);
    d.played = count(raw.played);
    d.streak = count(raw.streak);
    d.events = EVENTS.map((e) => e.id).filter((id) => strings(raw.events).includes(id));
    d.lab = strings(raw.lab);
    d.ownScenario = raw.ownScenario === true;
    d.beatHold = raw.beatHold === true;
  }

  private save(): void {
    try {
      this.shelf?.setItem(KEY, JSON.stringify(this.data));
    } catch {
      // Нет места или приватный режим: прогресс живёт до закрытия вкладки.
    }
  }

  /** Открыть то, что заслужено, и сохранить. */
  private settle(debrief: Debrief | null, level: Level | null): Achievement[] {
    const fresh = ACHIEVEMENTS.filter((a) => !(a.id in this.data.unlocked) && a.test({ d: debrief, level, saved: this.data }));
    for (const a of fresh) this.data.unlocked[a.id] = today();
    this.save();
    return fresh;
  }

  /** Раунд закончен. level — для свободной игры, у особых раундов id внутри разбора. */
  finishRound(d: Debrief, level: Level | null): RoundOutcome {
    const { data } = this;
    let best = false;
    let firstPass = false;
    if (d.full) {
      data.played++;
      data.streak = d.result > 0 && d.fillCount > 0 ? data.streak + 1 : 0;
      if (d.round) {
        const old = data.rounds[d.round.id];
        best = !old || d.result > old.result;
        firstPass = d.round.passed && !old?.passed;
        data.rounds[d.round.id] = {
          result: best ? d.result : (old?.result ?? d.result),
          passed: d.round.passed || (old?.passed ?? false),
          tries: (old?.tries ?? 0) + 1,
        };
      }
    }
    return { unlocked: this.settle(d, d.round ? null : level), best, firstPass };
  }

  godEvent(id: EventId): readonly Achievement[] {
    if (this.data.events.includes(id)) return [];
    this.data.events.push(id);
    return this.settle(null, null);
  }

  /** Запущен сценарий, собранный игроком. */
  ownScenario(): readonly Achievement[] {
    this.data.ownScenario = true;
    return this.settle(null, null);
  }

  labTab(id: string): readonly Achievement[] {
    if (this.data.lab.includes(id)) return [];
    this.data.lab.push(id);
    return this.settle(null, null);
  }

  replay(full: boolean, ret: number, holdRet: number): readonly Achievement[] {
    if (!full || ret <= holdRet) return [];
    this.data.beatHold = true;
    return this.settle(null, null);
  }

  passed(id: string): boolean {
    return this.data.rounds[id]?.passed ?? false;
  }

  best(id: string): RoundBest | undefined {
    return this.data.rounds[id];
  }

  /** Открыт ли раунд. Карьера идёт по порядку, боссы — по одному за две ступени карьеры. */
  open(id: string): boolean {
    const step = CAREER.findIndex((r) => r.id === id);
    if (step >= 0) return step === 0 || this.passed((CAREER[step - 1] as (typeof CAREER)[number]).id);
    const boss = BOSS_ROUNDS.findIndex((r) => r.id === id);
    return boss < 0 || this.careerDone >= bossNeeds(boss);
  }

  get careerDone(): number {
    return CAREER.filter((r) => this.passed(r.id)).length;
  }

  has(id: string): boolean {
    return id in this.data.unlocked;
  }
}

/** Сколько ступеней карьеры нужно пройти до босса с этим номером. */
export const bossNeeds = (index: number): number => 1 + index * 2;
