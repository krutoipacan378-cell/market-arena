import { ASSET } from '../../sim/news-wire';
import { BOOK, DAY_MS } from '../../sim/desk/quant-desk';
import type { ModelId } from '../../sim/desk/signals';
import { SimClient } from '../../worker/client';
import type { DeskCommand, DeskReport, FromWorker, FrameMsg, NewsItem, Speed } from '../../worker/protocol';
import { PriceChart } from '../chart/price-chart';
import { attr, h, icon, key, txt } from '../dom';
import { arrow, clock, pct, tone } from '../format';
import { type Hotkey, Hotkeys } from '../hotkeys';
import { Market } from '../market';
import { type FeedHandle, openFeed } from '../news/feed';
import { type Sheet, sheet } from '../screens/dialog';
import { openKeys } from '../screens/keys';
import type { Sound } from '../sound';
import { Chat } from './chat';
import { Lab, Robots } from './models';
import { Deals, ledgerTable, PnlCurve } from './pnl';
import { openBrief, openLeave, openReport } from './report';
import { type DeskSave, loadDesk, saveDesk } from './save';
import { Ticket } from './ticket';
import { big } from './units';

type Tab = 'robots' | 'models' | 'test' | 'pnl' | 'deals';
const TABS: readonly (readonly [Tab, string])[] = [
  ['robots', 'Роботы'],
  ['models', 'Модели'],
  ['test', 'Проверка на истории'],
  ['pnl', 'Прибыль'],
  ['deals', 'Сделки'],
];
/** Телефон: один экран за раз. */
type Page = 'chat' | 'chart' | 'book' | 'quant';
const PAGES: readonly (readonly [Page, string])[] = [
  ['chat', 'Чат'],
  ['chart', 'График'],
  ['book', 'Сделка'],
  ['quant', 'Модели'],
];
const SPEEDS: readonly Speed[] = [0, 1, 5];

export interface DeskHost {
  readonly sound: Sound;
  /** Вернуться в меню. */
  exit(): void;
  settings(): void;
}

/** Рабочее место кванта: чат с китами, график, модели и билет на сделку. */
export class DeskScreen {
  readonly el: HTMLElement;
  private readonly market = new Market();
  private client = new SimClient();
  readonly hotkeys = new Hotkeys();
  private readonly chart: PriceChart;
  private readonly chat: Chat;
  private readonly ticket: Ticket;
  private readonly robots: Robots;
  private readonly lab: Lab;
  private readonly curve = new PnlCurve(DAY_MS);
  private readonly ledger = ledgerTable();
  private readonly deals: Deals;
  private readonly day = h('span', { class: 'dtop__day' }, ' ');
  private readonly price = h('b', { class: 'dtop__price', 'data-testid': 'desk-price' }, ' ');
  private readonly change = h('span', null, ' ');
  private readonly pnl = h('b', { 'data-testid': 'desk-pnl' }, ' ');
  private readonly risk = h('b', { 'data-testid': 'desk-risk' }, ' ');
  private readonly left = h('b', { 'data-testid': 'desk-left' }, ' ');
  private readonly speeds = new Map<Speed, HTMLButtonElement>();
  private readonly tabs = new Map<Tab, { btn: HTMLButtonElement; body: HTMLElement }>();
  private readonly pages = new Map<Page, HTMLButtonElement>();
  private readonly mail = h('span', { class: 'chat__count num', hidden: true }, '');
  private readonly wire = h('button', { type: 'button', class: 'dwire', 'data-testid': 'desk-news' }, h('span', { class: 'dwire__text' }, 'Новостей пока нет'));
  private readonly toast = h('p', { class: 'dtoast', role: 'status', hidden: true }, '');
  private readonly loading = h('p', { class: 'loading', role: 'status' }, 'Открываем торги');
  private feed: FeedHandle | null = null;
  private save: DeskSave = loadDesk();
  private tab: Tab = 'robots';
  private speed: Speed = 0;
  private running: Speed = 1;
  private parked: Speed | null = null;
  private ended = false;
  private dirty = false;
  private closed = false;
  private fillsSeen = 0;
  private toastTimer = 0;
  private broken: Sheet | null = null;
  private readonly off = new AbortController();
  private readonly watch: ResizeObserver;

  constructor(private readonly host: DeskHost) {
    const send = (c: DeskCommand): void => this.command(c);
    this.chart = new PriceChart(this.market);
    this.chat = new Chat(send, () => {
      this.host.sound.alert();
      // На ответ киту 30 секунд рынка: на ускорении их не хватит, чтобы прочитать.
      if (this.speed > 1) {
        this.setSpeed(1);
        this.say('Кит ждёт цену, скорость снова ×1', false);
      }
    });
    this.ticket = new Ticket(send, BOOK.limit);
    this.lab = new Lab((spec) => send({ k: 'backtest', spec }), (id) => send({ k: 'alpha', weights: { [id]: 0.3 } }));
    this.robots = new Robots(
      send,
      (id: ModelId) => {
        this.showTab('test');
        this.lab.open(id);
      },
      () => this.showTab('models'),
    );
    this.deals = new Deals(this.market);
    const metric = (name: string, v: HTMLElement, hint = ''): HTMLElement => h('div', { class: 'metric', ...(hint ? { title: hint } : {}) }, h('span', null, name), v);
    const speed = h('div', { class: 'speed', role: 'group', 'aria-label': 'Скорость' });
    for (const v of SPEEDS) {
      const b = h('button', { type: 'button', 'data-testid': `speed-${v}`, 'aria-label': v === 0 ? 'Пауза' : `Скорость ${v}`, onclick: () => this.setSpeed(v) }, v === 0 ? icon('pause') : `×${v}`);
      this.speeds.set(v, b);
      speed.append(b);
    }
    const tool = (name: 'gear' | 'close', id: string, label: string, run: () => void): HTMLElement => h('button', { type: 'button', class: 'top__settings', 'aria-label': label, title: label, 'data-testid': id, onclick: run }, icon(name));
    const top = h(
      'header',
      { class: 'dtop num' },
      h('div', { class: 'dtop__firm' }, h('b', null, 'Харроу и Вэйн'), this.day),
      h('div', { class: 'dtop__quote' }, h('span', { class: 'dtop__name' }, ASSET.ticker), this.price, this.change),
      metric('Прибыль за день', this.pnl),
      metric('Риск за минуту', this.risk, 'Сколько можно потерять за минуту в худшем случае из ста'),
      metric('До закрытия', this.left),
      h('span', { class: 'badge dtop__badge', 'data-testid': 'badge' }, 'Симуляция'),
      speed,
      tool('gear', 'desk-settings', 'Настройки', () => host.settings()),
      tool('close', 'desk-exit', 'Закончить день', () => this.leave()),
    );
    this.wire.addEventListener('click', () => this.openNews(this.market.news.at(-1) ?? null));

    const panes: Readonly<Record<Tab, HTMLElement>> = {
      robots: this.robots.el,
      models: this.robots.table,
      test: this.lab.el,
      pnl: h('div', { class: 'dpnl' }, this.curve.el, h('div', { class: 'scroll' }, this.ledger.el)),
      deals: this.deals.el,
    };
    const tabbar = h('div', { class: 'dtabs', role: 'tablist', 'aria-label': 'Инструменты кванта' });
    const quant = h('section', { class: 'quant', 'aria-label': 'Инструменты кванта' }, tabbar);
    for (const [t, name] of TABS) {
      const btn = h('button', { type: 'button', role: 'tab', id: `dtab-${t}`, 'aria-controls': `dpane-${t}`, 'data-testid': `dtab-${t}`, onclick: () => this.showTab(t) }, name);
      const body = h('div', { class: 'quant__pane', role: 'tabpanel', id: `dpane-${t}`, 'aria-labelledby': `dtab-${t}` }, panes[t]);
      this.tabs.set(t, { btn, body });
      tabbar.append(btn);
      quant.append(body);
    }
    tabbar.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const i = TABS.findIndex(([t]) => t === this.tab) + (e.key === 'ArrowRight' ? 1 : -1);
      const next = TABS[(i + TABS.length) % TABS.length];
      if (!next) return;
      this.showTab(next[0]);
      this.tabs.get(next[0])?.btn.focus();
    });
    const nav = h('nav', { class: 'dnav', 'aria-label': 'Экран' });
    for (const [p, name] of PAGES) {
      const b = h('button', { type: 'button', 'data-testid': `page-${p}`, onclick: () => this.showPage(p) }, name, p === 'chat' ? this.mail : null);
      this.pages.set(p, b);
      nav.append(b);
    }
    this.el = h('div', { class: 'desk', 'data-page': 'chat', 'data-testid': 'desk' }, top, this.chat.el, h('div', { class: 'dchart' }, this.wire, this.chart.el), quant, this.ticket.el, nav, this.toast, this.loading);
    this.showTab('robots');
    this.showPage('chat');
    this.bindKeys();
    const { signal } = this.off;
    window.addEventListener('keydown', (e) => this.onKey(e), { signal });
    document.addEventListener('visibilitychange', () => this.onVisibility(), { signal });
    // После щелчка мышью кнопка не держит фокус, иначе пробел нажал бы её ещё раз.
    this.el.addEventListener('click', (e) => {
      if (e.detail > 0) (e.target as Element).closest<HTMLElement>('button, input[type=checkbox]')?.blur();
    });
    this.watch = new ResizeObserver(() => {
      this.dirty = true;
      this.chart.invalidate();
    });
    this.watch.observe(this.chart.el);
    this.watch.observe(quant);
    this.listen();
    requestAnimationFrame(this.loop);
  }

  // День

  private listen(): void {
    const c = this.client;
    c.on((m) => {
      if (c === this.client && !this.closed) this.receive(m);
    });
  }

  start(): void {
    this.save = loadDesk();
    this.loading.hidden = false;
    this.ended = false;
    this.speed = 0;
    this.client.send({ type: 'start', mode: 'desk', seed: Math.random().toString(36).slice(2, 10), bonds: this.save.bonds });
  }

  private receive(m: FromWorker): void {
    if (m.type === 'init') {
      this.market.begin(m);
      this.chart.reset();
      this.robots.reset();
      this.chat.reset(m.t0);
      this.fillsSeen = 0;
      this.curve.points = [{ t: 0, pnl: 0, price: 0, pos: 0 }];
      this.loading.hidden = true;
      txt(this.day, `День ${this.save.days.length + 1}`);
      this.showNews(null);
      this.setSpeed(0);
      if (this.save.days.length === 0) openBrief(() => this.setSpeed(1));
      else this.setSpeed(1);
    } else if (m.type === 'frame') this.frame(m);
    else if (m.type === 'notice') this.say(m.text, m.tone === 'bad');
    else if (m.type === 'backtest') this.lab.show(m.result);
    else if (m.type === 'desk-end') this.finish(m.report);
    else if (m.type === 'error') this.fail(m.text);
  }

  private command(c: DeskCommand): void {
    if (this.ended) return;
    // Приказ на паузе снимает её: иначе кажется, что кнопка не сработала.
    if (this.speed === 0 && c.k !== 'backtest' && c.k !== 'maker' && c.k !== 'alpha') this.setSpeed(this.running);
    this.client.send({ type: 'desk', cmd: c });
  }

  private frame(f: FrameMsg): void {
    this.market.push(f);
    if (f.chat && f.chat.length > 0) this.chat.push(f.chat);
    this.host.sound.frame(f);
    if (f.news.length > 0) {
      this.showNews(f.news.at(-1) ?? null);
      if (f.news.some((n) => n.importance === 3)) this.host.sound.alert();
      this.feed?.refresh();
    }
    const { fills } = this.market;
    if (fills.length > this.fillsSeen) {
      this.fillsSeen = fills.length;
      const side = fills.at(-1)?.side;
      if (side) this.host.sound.fill(side);
    }
    const t = this.market.elapsed;
    const d = f.desk;
    const last = this.curve.points.at(-1);
    if (d && f.player && last && t - last.t >= 1000) this.curve.points.push({ t, pnl: f.player.result, price: f.last, pos: d.position });
    this.chart.invalidate();
    this.dirty = true;
  }

  private readonly loop = (): void => {
    if (this.closed) return;
    requestAnimationFrame(this.loop);
    if (this.dirty) {
      this.dirty = false;
      this.paint();
    }
    if (this.chart.el.offsetHeight > 0) this.chart.draw();
  };

  private paint(): void {
    const f = this.market.frame;
    const d = f?.desk;
    if (!f || !d || !f.player) return;
    const { fmt, startPrice } = this.market;
    txt(this.price, fmt.price(f.last));
    const move = startPrice > 0 ? f.last / startPrice - 1 : 0;
    const shown = Math.abs(move) < 0.00005 ? 0 : move;
    txt(this.change, `${arrow(shown)} ${pct(shown)}`);
    attr(this.change, 'data-tone', tone(shown));
    const { result } = f.player;
    txt(this.pnl, big(result, true));
    attr(this.pnl, 'data-tone', tone(Math.round(result)));
    txt(this.risk, big(d.risk));
    txt(this.left, clock(f.timeLeftMs ?? 0));
    this.chat.update(f);
    const n = this.chat.waiting;
    txt(this.mail, n > 9 ? '9+' : String(n));
    if (this.mail.hidden !== (n === 0)) this.mail.hidden = n === 0;
    attr(this.pages.get('chat') as Element, 'data-calling', d.rfq || d.pending ? '1' : null);
    if (this.ticket.el.offsetHeight > 0) this.ticket.update(f);
    if (this.tabs.get(this.tab)?.body.offsetHeight) this.paintTab();
  }

  private paintTab(): void {
    const d = this.market.frame?.desk;
    if (!d) return;
    if (this.tab === 'robots' || this.tab === 'models') this.robots.update(d);
    else if (this.tab === 'pnl') {
      this.curve.draw();
      this.ledger.update(d.ledgers);
    } else if (this.tab === 'deals') this.deals.update();
  }

  private finish(r: DeskReport): void {
    this.ended = true;
    this.setSpeed(0);
    this.host.sound.silence();
    this.feed?.close();
    for (const d of document.querySelectorAll<HTMLDialogElement>('dialog.sheet[open]')) d.querySelector<HTMLButtonElement>('.card__close')?.click();
    this.save = { days: [...this.save.days, { date: new Date().toISOString().slice(0, 10), pnl: Math.round(r.pnl) }], bonds: r.bonds };
    saveDesk(this.save);
    openReport(r, this.save.days, { next: () => this.start(), menu: () => this.host.exit() });
  }

  private leave(): void {
    if (this.ended || !this.market.init) {
      this.host.exit();
      return;
    }
    const was = this.speed;
    this.setSpeed(0);
    openLeave({ finish: () => this.client.send({ type: 'finish' }), quit: () => this.host.exit(), stay: () => this.setSpeed(was) });
  }

  private fail(text: string): void {
    this.loading.hidden = true;
    if (this.broken) return;
    const s = sheet({ id: 'error', title: 'Торги остановились', locked: true });
    this.broken = s;
    const go = (fn: () => void) => (): void => {
      s.close();
      this.broken = null;
      fn();
    };
    s.body.append(h('p', null, 'В симуляции случилась ошибка. Прошлые дни сохранены, этот день не записан.'), h('p', { class: 'card__hint' }, text));
    s.el.append(
      h(
        'footer',
        { class: 'sheet__foot' },
        key('Начать день заново', {
          id: 'error-restart',
          kind: 'primary',
          onclick: go(() => {
            this.client.dispose();
            this.client = new SimClient();
            this.listen();
            this.start();
          }),
        }),
        key('В меню', { id: 'error-menu', onclick: go(() => this.host.exit()) }),
      ),
    );
  }

  // Скорость

  setSpeed(v: Speed): void {
    if (this.ended && v !== 0) return;
    this.speed = v;
    if (v > 0) this.running = v;
    if (document.hidden) {
      this.parked = v;
      this.client.send({ type: 'speed', value: 0 });
    } else this.client.send({ type: 'speed', value: v });
    for (const [k, b] of this.speeds) attr(b, 'aria-pressed', String(k === v));
    attr(this.el, 'data-paused', v === 0 ? '1' : null);
    if (v === 0) this.host.sound.silence();
  }

  private onVisibility(): void {
    if (document.hidden) {
      if (this.speed === 0) return;
      this.parked = this.speed;
      this.client.send({ type: 'speed', value: 0 });
      this.host.sound.silence();
    } else if (this.parked !== null) {
      this.client.send({ type: 'speed', value: this.ended ? 0 : this.parked });
      this.parked = null;
    }
  }

  // Вкладки, новости, сообщения

  private showTab(t: Tab): void {
    const fresh = t === 'test' && this.tab !== 'test';
    this.tab = t;
    for (const [k, x] of this.tabs) {
      attr(x.btn, 'aria-selected', String(k === t));
      attr(x.btn, 'tabindex', k === t ? '0' : '-1');
      x.body.hidden = k !== t;
    }
    this.tabs.get(t)?.btn.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (fresh) this.lab.open(null);
    this.dirty = true;
  }

  private showPage(p: Page): void {
    this.el.dataset.page = p;
    for (const [k, b] of this.pages) attr(b, 'aria-current', k === p ? 'true' : null);
    this.dirty = true;
    this.chart.invalidate();
  }

  private showNews(n: NewsItem | null): void {
    const t0 = this.market.init?.t0 ?? 0;
    this.wire.disabled = n === null;
    attr(this.wire, 'data-hot', n?.importance === 3 ? '1' : null);
    txt(this.wire.firstElementChild as Element, n ? `${clock(n.time - t0)}  ${n.headline}` : 'Новостей пока нет');
  }

  private openNews(focus: NewsItem | null): void {
    if (this.feed || this.market.news.length === 0) return;
    this.feed = openFeed(this.market, focus, {
      closed: () => (this.feed = null),
      go: (n) => {
        this.showPage('chart');
        this.chart.focusTime(n.time, n.id);
      },
    });
  }

  private say(text: string, bad: boolean): void {
    txt(this.toast, text);
    attr(this.toast, 'data-bad', bad ? '1' : null);
    this.toast.hidden = false;
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => (this.toast.hidden = true), 3200);
  }

  /** Сменилась тема. */
  restyle(): void {
    this.chart.invalidate();
    this.lab.draw();
    this.dirty = true;
  }

  // Клавиши

  private bindKeys(): void {
    const speed = (code: string, v: Speed): Hotkey => ({ codes: [code], keys: code.slice(-1), what: `Скорость ×${v}`, run: () => this.setSpeed(v) });
    this.hotkeys.set('Деск', [
      { codes: ['KeyB'], keys: 'B', what: 'Купить по рынку выбранный объём', run: () => this.ticket.market('buy') },
      { codes: ['KeyS'], keys: 'S', what: 'Продать по рынку выбранный объём', run: () => this.ticket.market('sell') },
      { codes: ['KeyF'], keys: 'F', what: 'Закрыть всё и остановить роботов', run: () => this.command({ k: 'flatten', how: 'now' }) },
      { codes: ['Escape'], keys: 'Esc', what: 'Снять заявки и остановить роботов', run: () => this.command({ k: 'cancel' }) },
      { codes: ['KeyM'], keys: 'M', what: 'Маркет-мейкер: включить или выключить', run: () => this.command({ k: 'maker', set: { on: !this.market.frame?.desk?.maker.on } }) },
      { codes: ['KeyA'], keys: 'A', what: 'Альфа-робот: включить или выключить', run: () => this.command({ k: 'alpha', on: !this.market.frame?.desk?.alpha.on }) },
      { codes: ['Space'], keys: 'Пробел', what: 'Пауза и продолжение', run: () => this.setSpeed(this.speed > 0 ? 0 : this.running) },
      speed('Digit1', 1),
      { ...speed('Digit2', 5), keys: '2' },
      { codes: ['KeyN'], keys: 'N', what: 'Лента новостей', run: () => this.openNews(null) },
      { codes: ['?', 'Slash'], keys: '?', what: 'Этот список', run: () => openKeys(this.hotkeys) },
    ]);
  }

  private onKey(e: KeyboardEvent): void {
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    const t = e.target;
    if (t instanceof HTMLInputElement && t.type !== 'range' && t.type !== 'checkbox') {
      if (e.code === 'Escape') t.blur();
      return;
    }
    if (t instanceof HTMLSelectElement) return;
    if ((t instanceof HTMLButtonElement || (t instanceof HTMLInputElement && t.type === 'checkbox')) && (e.code === 'Enter' || e.code === 'Space')) return;
    if (this.hotkeys.handle(e)) e.preventDefault();
  }

  dispose(): void {
    if (this.closed) return;
    this.closed = true;
    this.off.abort();
    this.watch.disconnect();
    clearTimeout(this.toastTimer);
    this.feed?.close();
    this.client.dispose();
    this.ticket.dispose();
    this.chart.dispose();
    this.lab.dispose();
    this.curve.dispose();
    this.host.sound.silence();
    this.el.remove();
  }
}
