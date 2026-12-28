import { LINES, type Press } from '../../sim/news/press';
import { SOURCES } from '../../sim/news/templates';
import type { FrameMsg, ToWorker } from '../../worker/protocol';
import type { Market } from '../market';
import { talk } from './client';
import { ai } from './config';
import { situation } from './prompt';

const EMPTY: Press = { wire: [], spare: [], lines: {} };
const WIRE = 8;
/** Меньше этого в запасе, пора просить новые. */
const LOW = 3;
/** Не чаще: на быстром рынке новости уходят быстро, а лимит ключа один на всех. */
const REST_MS = 60_000;

const line = { type: 'string' };
const story = {
  type: 'object',
  properties: { text: line, dir: { type: 'integer', enum: [1, -1] }, category: { type: 'string', enum: Object.keys(SOURCES) }, importance: { type: 'integer', enum: [1, 2, 3] }, source: line, denial: line, confirm: line },
  required: ['text', 'dir', 'category', 'importance', 'source', 'denial', 'confirm'],
  additionalProperties: false,
};
const SCHEMA = {
  type: 'object',
  properties: {
    wire: { type: 'array', items: story },
    good: { type: 'array', items: story },
    bad: { type: 'array', items: story },
    lines: { type: 'array', items: { type: 'object', properties: { id: { type: 'integer' }, text: line }, required: ['id', 'text'], additionalProperties: false } },
  },
  required: ['wire', 'good', 'bad', 'lines'],
  additionalProperties: false,
};

const SYSTEM = `Ты редакция новостей в игре про вымышленную биржу. Страна Аркадия, главная акция: компания «Аврора». Торговые боты читают твои заголовки и покупают или продают.

Пиши по-русски, как настоящая деловая пресса: коротко, конкретно, с деталями. Сам придумай, чем живёт Аврора, кто ею управляет и кто с ней воюет, и веди эту историю от новости к новости: сюжеты должны продолжаться. Не повторяй уже вышедшее. Всё выдумано: никаких настоящих людей, компаний, стран и брендов. Без сексуального насилия и без детей.

Поля новости:
- text: заголовок до 110 знаков, без точки в конце. Не называй цену акции и не говори, что она сделала: этого ты не знаешь.
- dir: 1, если новость хороша для Авроры, -1, если плоха. Должно быть ясно из самого заголовка.
- category: ${Object.keys(SOURCES).join(', ')}. absurd это смешная нелепица, rumor это непроверенный слух.
- importance: 1 мелкая, 2 заметная, 3 срочная. Срочных мало.
- source: вымышленное издание, канал или ведомство, до 40 знаков.
- denial и confirm: только для rumor. Чем кончится слух, если он ложь и если он правда. В остальных новостях пустые строки.

Списки:
- wire: лента, ${WIRE} новостей разных рубрик, хороших и плохих примерно поровну, один-два слуха.
- good: 2 сильные хорошие новости. bad: 2 сильные плохие. Без слухов.
- lines: перескажи своими словами каждую строку из задания, id тот же. Смысл и направление сохрани точно, метки в фигурных скобках оставь как есть.`;

/** Разобрать ответ. Годность каждой новости проверяет рынок. */
export function readPress(raw: string): Press | null {
  try {
    const o = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)) as Record<string, unknown>;
    const list = (v: unknown, dir?: 1 | -1): unknown[] =>
      (Array.isArray(v) ? v : []).map((x: Record<string, unknown> | null) => ({ ...x, ...(dir ? { dir } : {}), rumor: x?.category === 'rumor' ? { denial: x.denial, confirm: x.confirm } : undefined }));
    const lines = Object.fromEntries((Array.isArray(o.lines) ? o.lines : []).map((x: { id?: unknown; text?: unknown } | null) => [Number(x?.id), x?.text]));
    return { wire: list(o.wire), spare: [...list(o.good, 1), ...list(o.bad, -1)], lines } as unknown as Press;
  } catch {
    return null;
  }
}

/** Редакция: держит на рынке запас новостей, написанных ИИ. */
export class Newsroom {
  private stop = new AbortController();
  private busy = false;
  private nextAt = 0;
  private misses = 0;
  private on = false;
  private readonly unwatch: () => void;

  constructor(
    private readonly market: Market,
    private readonly send: (m: ToWorker) => void,
  ) {
    this.unwatch = ai.watch(() => this.tune());
  }

  begin(): void {
    this.stop.abort();
    this.stop = new AbortController();
    this.busy = false;
    this.nextAt = 0;
    this.misses = 0;
    this.on = false;
    this.tune();
  }

  private tune(): void {
    const on = ai.config !== null;
    this.nextAt = 0;
    if (on === this.on || !this.market.init) return;
    this.on = on;
    this.send({ type: 'press', on, press: EMPTY });
  }

  frame(f: FrameMsg): void {
    const p = f.press;
    if (!this.on || !p || this.busy || performance.now() < this.nextAt) return;
    if (p.wire >= LOW && p.good > 0 && p.bad > 0 && p.missing.length < 8) return;
    void this.write(p.missing);
  }

  private async write(missing: readonly number[]): Promise<void> {
    const c = ai.config;
    if (!c) return;
    const { signal } = this.stop;
    this.busy = true;
    try {
      const past = this.market.news.slice(-15).map((n) => `- ${n.headline}`);
      const user = [...situation(this.market), '', 'УЖЕ ВЫШЛО', ...(past.length > 0 ? past : ['Пока ничего.']), '', 'СТРОКИ ДЛЯ lines', ...missing.map((i) => `${i}: ${LINES[i]}`)].join('\n');
      const press = readPress(await talk(c, { system: SYSTEM, user, schema: SCHEMA, max: 16_000, timeout: 120_000, light: true, idle: true }, signal));
      if (signal.aborted) return;
      if (press) this.send({ type: 'press', on: true, press });
      this.misses = press ? 0 : this.misses + 1;
    } catch {
      if (signal.aborted) return;
      this.misses++;
    }
    this.busy = false;
    this.nextAt = performance.now() + REST_MS * 2 ** Math.min(4, this.misses);
  }

  dispose(): void {
    this.unwatch();
    this.stop.abort();
  }
}
