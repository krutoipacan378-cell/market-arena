import type { NewsItem } from '../bots/types';
import type { Rng } from '../core/rng';
import type { PressItem, PressStock, Wording } from './news/press';
import { NAMES, type NewsTemplate, SOURCES, TEMPLATES } from './news/templates';

export const ASSET = { name: 'Аврора', ticker: 'AVR' } as const;

export type Draft = Omit<NewsItem, 'id' | 'time' | 'about'>;

/** Отложенное сообщение цепочки: опровержение, подтверждение или сводка о том, что стало с ценой. */
interface Pending {
  readonly at: number;
  readonly about: number;
  readonly draft: Draft | null;
  /** Сводка: пишется по настоящей цене, поэтому текст появится только в момент выхода. */
  readonly echo?: { readonly price: number; readonly dir: 1 | -1 };
}

/** Доля слухов, которые окажутся ложью. Боты и игрок узнают правду только из опровержения. */
const FAKE = 0.6;
const RECENT = 40;
/** Сила новости по важности: её выбирает рынок, а не ИИ. */
const SIZE: Readonly<Record<1 | 2 | 3, readonly [number, number]>> = { 1: [0.15, 0.4], 2: [0.35, 0.65], 3: [0.55, 0.9] };
const adopt = (p: PressItem): NewsTemplate => ({ ...p, id: p.text, size: SIZE[p.importance] });

/** Редакция: выбирает новости и ведёт цепочки «слух → паника → опровержение → отскок». */
export class NewsDesk {
  private readonly recent: string[] = [];
  private readonly pending: Pending[] = [];

  /** Новости от ИИ. null: ИИ нет, редакция работает по своим шаблонам. */
  private press: PressItem[] | null = null;

  constructor(
    private readonly rng: Rng,
    private readonly words: Wording,
  ) {}

  /** on: дальше пишет ИИ. Пока он не прислал ничего нового, лента молчит, а не достаёт старое. */
  staff(on: boolean, items: readonly PressItem[]): void {
    this.press = on ? [...(this.press ?? []), ...items] : null;
  }

  get stock(): Omit<PressStock, 'missing'> {
    const p = this.press ?? [];
    return { wire: p.length, good: p.filter((x) => x.dir > 0).length, bad: p.filter((x) => x.dir < 0).length };
  }

  private pick(filter: (t: NewsTemplate) => boolean): NewsTemplate {
    const fit = TEMPLATES.filter(filter);
    const fresh = fit.filter((t) => !this.recent.includes(t.id));
    const t = this.rng.pick(fresh.length > 0 ? fresh : fit);
    this.recent.push(t.id);
    if (this.recent.length > RECENT) this.recent.shift();
    return t;
  }

  private filler(): (s: string) => string {
    const { rng } = this;
    const words: Record<string, string> = { n: String(rng.int(3, 38)) };
    for (const [k, list] of Object.entries(NAMES)) words[k] = rng.pick(list);
    return (s) => s.replace(/\{(\w)\}/g, (_, k: string) => words[k] ?? '').replace(/^./, (c) => c.toUpperCase());
  }

  /** Обычная новость. Каждая пятая — слух, за которым последует развязка. */
  next(): NewsTemplate | null {
    if (this.press) {
      const x = this.press.shift();
      return x ? adopt(x) : null;
    }
    return this.pick(this.rng.chance(0.22) ? (t) => t.rumor !== undefined : (t) => t.rumor === undefined);
  }

  /** Новость нужного направления: rumor выбирает между слухами и фактами. */
  choose(dir: 1 | -1, rumor = false): NewsTemplate {
    const i = this.press?.findIndex((x) => x.dir === dir && (x.rumor !== undefined) === rumor) ?? -1;
    const own = i >= 0 ? this.press?.splice(i, 1)[0] : undefined;
    // Кнопку нажали чаще, чем ИИ успевает писать: событие важнее слов, берём запасной текст.
    if (own) return adopt(own);
    return this.pick((t) => t.dir === dir && (t.rumor !== undefined) === rumor && t.importance > 1);
  }

  /**
   * Готовит текст. size задаёт силу вместо случайной. Для слуха follow ставит развязку в очередь:
   * её вызывают с id уже вышедшей новости.
   */
  write(t: NewsTemplate, size?: number): { draft: Draft; follow: (id: number, now: number, price: number, fake?: boolean) => void } {
    const { rng } = this;
    const fill = this.filler();
    const source = t.source ?? rng.pick(SOURCES[t.category]);
    const force = size ?? rng.range(t.size[0], t.size[1]);
    const draft: Draft = {
      sentiment: t.dir * force,
      headline: fill(t.text),
      category: t.category,
      kind: t.rumor ? 'rumor' : 'fact',
      source,
      importance: t.importance,
    };
    return {
      draft,
      follow: (id, now, price, forced) => {
        if (!t.rumor) return;
        const fake = forced ?? rng.chance(FAKE);
        const end = now + rng.range(20_000, 45_000);
        this.pending.push({ at: now + rng.range(8000, 13_000), about: id, draft: null, echo: { price, dir: t.dir } });
        this.pending.push({
          at: end,
          about: id,
          draft: {
            sentiment: fake ? -t.dir * force * 0.95 : t.dir * force * 0.5,
            headline: fill(fake ? t.rumor.denial : t.rumor.confirm),
            category: 'rumor',
            kind: fake ? 'denial' : 'confirm',
            source: rng.pick(SOURCES.market),
            importance: t.importance,
          },
        });
      },
    };
  }

  /** Что пора опубликовать. price — нынешняя цена: сводка сообщает только то, что случилось на самом деле. */
  due(now: number, price: number): { draft: Draft; about: number }[] {
    const out: { draft: Draft; about: number }[] = [];
    for (let i = 0; i < this.pending.length; ) {
      const p = this.pending[i] as Pending;
      if (p.at > now) {
        i++;
        continue;
      }
      this.pending.splice(i, 1);
      if (p.draft) out.push({ draft: p.draft, about: p.about });
      else if (p.echo) {
        const move = price / p.echo.price - 1;
        if (move * p.echo.dir < 0.003) continue;
        const pct = (Math.abs(move) * 100).toFixed(1).replace('.', ',');
        out.push({
          about: p.about,
          draft: {
            sentiment: p.echo.dir * 0.3,
            headline: this.words.say(p.echo.dir < 0 ? 'Слух пугает рынок: Аврора подешевела на {n} %' : 'Слух разогрел рынок: Аврора подорожала на {n} %', { n: pct }),
            category: 'market',
            kind: 'fact',
            source: this.rng.pick(SOURCES.market),
            importance: 2,
          },
        });
      }
    }
    return out;
  }
}
