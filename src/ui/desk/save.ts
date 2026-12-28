import { WHALES } from '../../sim/desk/cast';
import type { Bonds } from '../../sim/desk/whales';

const KEY = 'market-arena:desk';

export interface DayResult {
  readonly date: string;
  /** Центы движка. */
  readonly pnl: number;
}
export interface DeskSave {
  readonly days: readonly DayResult[];
  readonly bonds: Bonds;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const count = (v: unknown, max: number): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0);

/** Прошлые дни и отношения с китами. Испорченная запись отбрасывается по частям. */
export function loadDesk(): DeskSave {
  let raw: unknown;
  try {
    raw = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    raw = null;
  }
  if (!isObj(raw)) return { days: [], bonds: {} };
  const days = (Array.isArray(raw.days) ? raw.days : []).flatMap((d: unknown) => (isObj(d) && typeof d.pnl === 'number' && Number.isFinite(d.pnl) ? [{ date: String(d.date ?? ''), pnl: d.pnl }] : []));
  const { bonds } = raw;
  const kept = isObj(bonds) ? WHALES.flatMap((w) => {
    const b = bonds[w.id];
    return isObj(b) ? [[w.id, { trust: typeof b.trust === 'number' && Number.isFinite(b.trust) ? count(b.trust, 100) : 50, kept: count(b.kept, 999), broken: count(b.broken, 999) }]] : [];
  }) : [];
  return { days: days.slice(-250), bonds: Object.fromEntries(kept) as Bonds };
}

export function saveDesk(s: DeskSave): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Без хранилища карьера живёт до закрытия вкладки.
  }
}
