import type { Debrief } from '../../src/sim/debrief';
import type { FromWorker, Level } from '../../src/worker/protocol';
import { LiveSession } from '../../src/worker/sessions';

/** Простые «игроки» для проверки, что раунды проходимы, но не сами собой. */
export interface Policy {
  readonly name: string;
  readonly off: number;
  readonly size: number;
  /** Сдвиг цен в тиках на 100 лишних акций. */
  readonly skew: number;
  /** Сколько секунд пережидать новость. */
  readonly hide: number;
  /** Реакция человека, с. */
  readonly every: number;
  /** Насколько раздвигать цены, когда рынок трясёт: доля недавнего размаха. */
  readonly wide?: number;
  /** Сдвиг цен вслед за движением последних секунд. */
  readonly lean?: number;
}

export const IDLE: Policy = { name: 'ничего не делает', off: 0, size: 0, skew: 0, hide: 0, every: 1 };
/** Ставит узко и только следует за рынком. */
export const NAIVE: Policy = { name: 'новичок', off: 6, size: 20, skew: 0, hide: 0, every: 4 };
export const DECENT: Policy = { name: 'внимательный', off: 12, size: 30, skew: 3, hide: 5, every: 2, wide: 0.8 };
export const STRONG: Policy = { name: 'сильный', off: 6, size: 60, skew: 2, hide: 5, every: 2, wide: 1.5, lean: 0.5 };

let lastNews = -1e9;

export function play(round: string | null, seed: string, p: Policy, level: Level = 'normal'): Debrief {
  let d: Debrief | null = null;
  const s = new LiveSession('player', seed, level, (m: FromWorker) => m.type === 'debrief' && (d = m.debrief), round ? { round } : {});
  let sec = 0;
  const mids: number[] = [];
  while (!s.finished) {
    if (p.size > 0) {
      const f = s.frame(1, false);
      const me = f.player;
      const mid = ((f.bid ?? f.last) + (f.ask ?? f.last)) / 2;
      mids.push(mid);
      const w = mids.slice(-9);
      const swing = Math.max(...w) - Math.min(...w);
      const drift = mid - (w[0] ?? mid);
      const n = lastNews;
      for (const x of f.news) lastNews = x.time;
      if (me && sec % p.every === 0) {
        const left = f.timeLeftMs ?? 0;
        if (p.hide > 0 && f.now - n < p.hide * 1000) s.handle({ type: 'quote-cancel' });
        else if (p.skew > 0 && left < 4000 && me.shares !== me.startShares) s.handle({ type: 'flatten' });
        else {
          const off = Math.max(p.off, swing * (p.wide ?? 0));
          const c = mid + drift * (p.lean ?? 0) - ((me.shares - me.startShares) / 100) * p.skew;
          s.handle({ type: 'quote', bid: Math.round(c - off), ask: Math.round(c + off), size: p.size });
        }
      }
    }
    for (let i = 0; i < 10 && !s.finished; i++) s.step();
    sec++;
  }
  lastNews = -1e9;
  if (!d) throw new Error('нет разбора');
  return d;
}
