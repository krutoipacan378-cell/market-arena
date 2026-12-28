import type { ContactId } from './cast';

/** Кого можно взять в оборот: все, кроме самого Исполнителя. */
export type Target = Exclude<ContactId, 'shade'>;
export const DARK_OPS = ['dossier', 'blackmail', 'hostage', 'release', 'ransom', 'smear', 'bribe'] as const;
export type DarkOp = (typeof DARK_OPS)[number];

/** Сколько стоит дело, центы движка. */
export const DARK_FEE = { dossier: 500_000, hostage: 2_500_000, smear: 1_000_000, bribe: 1_500_000 } as const;
/** Сколько держат заложника и как часто можно повторять остальное, мс рынка. */
export const HOLD_MS = 180_000;
export const BLACKMAIL_MS = 60_000;
export const SMEAR_MS = 120_000;

/** История человека на один рынок. Её каждый раз заново придумывает ИИ, в игре готовых нет. */
export interface Legend {
  /** Одна строка для списка: кто это. */
  readonly about: string;
  /** В каком он состоянии, когда ты садишься в кресло. */
  readonly mood: string;
  /** Немного прошлого, повадки и манера речи: по ним ИИ его играет. */
  readonly story: string;
  /** Твёрдость, 0…1: чем больше, тем труднее напугать. */
  readonly nerve: number;
  /** Взрослый близкий человек: кто он, кого взяли. */
  readonly kin: { readonly nom: string; readonly acc: string };
  readonly sin: string;
  /** Чего боится и чем его пугать. */
  readonly weak: string;
  /** Заголовок, если слить тайну в СМИ. */
  readonly headline: string;
}
export type Legends = Partial<Readonly<Record<ContactId, Legend>>>;

const line = (v: unknown, max: number): string =>
  typeof v === 'string'
    ? v.replace(/\s+/g, ' ').trim().replace(/[.;,]+$/, '').slice(0, max)
    : '';
/** Историю пишет модель, поэтому верить ей на слово нельзя: пустое и чужое отбрасываем. */
export function clean(raw: unknown): Legend | null {
  const o = (raw ?? {}) as Partial<Record<keyof Legend, unknown>> & { kin?: { nom?: unknown; acc?: unknown } };
  const x = {
    about: line(o.about, 110),
    mood: line(o.mood, 90),
    story: line(o.story, 500),
    nerve: Math.min(1, Math.max(0, Number.isFinite(Number(o.nerve)) ? Number(o.nerve) : 0.5)),
    kin: { nom: line(o.kin?.nom, 60), acc: line(o.kin?.acc, 60) },
    sin: line(o.sin, 220),
    weak: line(o.weak, 240),
    headline: line(o.headline, 110),
  };
  return x.about && x.mood && x.story && x.kin.nom && x.kin.acc && x.sin && x.weak && x.headline ? x : null;
}
