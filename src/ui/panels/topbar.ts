import type { Mode, Speed, Weather } from '../../worker/protocol';
import { ASSET } from '../../sim/news-wire';
import { attr, h, icon, txt } from '../dom';
import { arrow, clock, dayTime, day, pct, tone } from '../format';
import type { Market } from '../market';

export const MODE_NAME: Readonly<Record<Mode, string>> = {
  desk: 'Деск',
  player: 'Игрок',
  god: 'Бог',
  evolution: 'Эволюция',
  replay: 'Реплей',
};
const SPEEDS: readonly Speed[] = [0, 1, 5, 20];

export type View = 'arena' | 'lab';
export const WEATHER: Readonly<Record<Weather['kind'], string>> = { calm: 'Спокойно', tense: 'Напряжение', storm: 'Буря', euphoria: 'Эйфория' };

export interface TopbarActions {
  view(v: View): void;
  news(): void;
  menu(): void;
  settings(): void;
  speed(v: Speed): void;
}

/** Верхняя строка: где мы, что это за рынок, цена, время, скорость, погода и строка новостей. */
export class Topbar {
  readonly el: HTMLElement;
  private readonly mode = h('strong', { class: 'top__mode' }, ' ');
  readonly badge = h('span', { class: 'badge', 'data-testid': 'data-badge' }, 'Симуляция');
  private readonly asset = h('span', { class: 'top__asset' }, ' ');
  private readonly dir = h('i', { class: 'top__dir', 'aria-hidden': 'true' }, '▬');
  private readonly price = h('b', { class: 'top__last', 'data-testid': 'last-price' }, '0,00');
  private readonly changeText = h('span', null, ' ');
  private readonly change = h('span', { class: 'top__change', 'data-testid': 'price-change' }, this.changeText, h('small', null, ' со старта'));
  private readonly timeLabel = h('span', { class: 'top__timelabel' }, 'Время');
  private readonly time = h('b', { class: 'top__time', 'data-testid': 'clock' }, '0:00');
  private readonly speeds = new Map<Speed, HTMLButtonElement>();
  private readonly views = new Map<View, HTMLButtonElement>();
  private readonly unread = h('span', { class: 'top__count num', hidden: true }, '');
  private readonly newsKey: HTMLButtonElement;
  private readonly weatherText = h('b', { 'data-testid': 'weather' }, WEATHER.calm);
  private readonly weather = h('p', { class: 'weather', title: 'Погода рынка: считается по размаху и направлению цены' }, h('i', { 'aria-hidden': 'true' }), h('span', { class: 'weather__label' }, 'Погода'), this.weatherText);
  private prev = 0;
  private board: HTMLElement | null = null;

  constructor(
    private readonly market: Market,
    act: TopbarActions,
    wire: HTMLElement,
  ) {
    const group = h('div', { class: 'speed', role: 'group', 'aria-label': 'Скорость рынка' });
    for (const v of SPEEDS) {
      const b = h(
        'button',
        {
          type: 'button',
          'data-testid': `speed-${v}`,
          'aria-pressed': 'false',
          'aria-label': v === 0 ? 'Пауза' : `Скорость x${v}`,
          title: v === 0 ? 'Пауза, пробел' : `Скорость x${v}, клавиша ${SPEEDS.indexOf(v)}`,
          onclick: () => act.speed(v),
        },
        v === 0 ? icon('pause') : `x${v}`,
      );
      this.speeds.set(v, b);
      group.append(b);
    }
    const views = h('div', { class: 'seg top__views', role: 'group', 'aria-label': 'Что показать' });
    for (const [v, label, short] of [
      ['arena', 'Арена', 'Арена'],
      ['lab', '3D-лаборатория', '3D'],
    ] as const) {
      const b = h(
        'button',
        { type: 'button', 'data-testid': `btn-${v}`, 'aria-pressed': String(v === 'arena'), 'aria-label': label, onclick: () => act.view(v) },
        h('span', { class: 'top__long' }, label),
        h('span', { class: 'top__short' }, short),
      );
      this.views.set(v, b);
      views.append(b);
    }
    this.newsKey = h(
      'button',
      { type: 'button', class: 'top__settings top__news', 'data-testid': 'btn-news', 'aria-label': 'Лента новостей', title: 'Лента новостей, клавиша N', onclick: () => act.news() },
      icon('news'),
      this.unread,
    );
    const row = h(
      'div',
      { class: 'top__row' },
      h(
        'button',
        { type: 'button', class: 'top__menu', 'data-testid': 'btn-menu', 'aria-label': 'Выйти в меню', onclick: () => act.menu() },
        icon('back'),
        h('span', null, 'Меню'),
      ),
      h('div', { class: 'top__where' }, this.mode, this.badge),
      views,
      h(
        'div',
        { class: 'top__price num' },
        this.asset,
        h('span', { class: 'top__quote' }, this.dir, this.price),
        this.change,
      ),
      h('div', { class: 'top__clock num' }, this.timeLabel, this.time),
      group,
      this.newsKey,
      h(
        'button',
        {
          type: 'button',
          class: 'top__settings',
          'data-testid': 'btn-settings',
          'aria-label': 'Настройки',
          title: 'Настройки',
          onclick: () => act.settings(),
        },
        icon('gear'),
      ),
    );
    this.el = h('header', { class: 'top', 'data-testid': 'topbar' }, row, h('div', { class: 'top__strip' }, this.weather, wire));
  }

  /** Полоса режима под шапкой, например казна босса. */
  setBoard(el: HTMLElement | null): void {
    this.board?.remove();
    this.board = el;
    if (el) this.el.append(el);
  }

  reset(): void {
    const i = this.market.init;
    if (!i) return;
    txt(this.mode, MODE_NAME[i.mode]);
    txt(this.badge, i.real ? 'Реальная история' : 'Симуляция');
    this.badge.classList.toggle('badge--real', i.real);
    txt(this.asset, i.history ? i.history.coin : `${ASSET.ticker} ${ASSET.name}`);
    txt(this.timeLabel, i.mode === 'player' ? 'Осталось' : i.real ? 'Дата, UTC' : 'Время');
    for (const v of [5, 20] as const) {
      const b = this.speeds.get(v);
      if (b) b.hidden = i.mode === 'player';
    }
    this.prev = 0;
    this.newsKey.hidden = i.real;
    this.showUnread(0);
  }

  update(): void {
    const { frame: f, fmt, init } = this.market;
    if (!f || !init) return;
    txt(this.price, fmt.price(f.last));
    if (this.prev !== 0 && f.last !== this.prev) {
      txt(this.dir, arrow(f.last - this.prev));
      attr(this.dir, 'data-tone', tone(f.last - this.prev));
    }
    this.prev = f.last;
    txt(this.weatherText, f.halted ? 'Торги остановлены' : WEATHER[f.weather.kind]);
    const d = this.market.startPrice > 0 ? f.last / this.market.startPrice - 1 : 0;
    const shown = Math.abs(d) < 0.00005 ? 0 : d;
    txt(this.changeText, pct(shown));
    attr(this.change, 'data-tone', tone(shown));
    if (f.timeLeftMs !== undefined) {
      txt(this.time, clock(Math.ceil(f.timeLeftMs / 1000) * 1000));
      attr(this.time, 'data-low', f.timeLeftMs < 30_000 ? '1' : null);
    } else {
      const t = this.market.times.at(-1);
      txt(this.time, t === undefined ? clock(this.market.elapsed) : init.history?.interval === '1d' ? day(t) : dayTime(t));
      attr(this.time, 'data-low', null);
    }
  }

  showView(v: View): void {
    for (const [k, b] of this.views) attr(b, 'aria-pressed', String(k === v));
  }

  /** Сколько новостей вышло с последнего открытия ленты. */
  showUnread(n: number): void {
    this.unread.hidden = n === 0;
    txt(this.unread, n > 99 ? '99+' : String(n));
    attr(this.newsKey, 'aria-label', n === 0 ? 'Лента новостей' : `Лента новостей, новых: ${n}`);
  }

  showSpeed(v: Speed): void {
    for (const [k, b] of this.speeds) attr(b, 'aria-pressed', String(k === v));
  }
}
