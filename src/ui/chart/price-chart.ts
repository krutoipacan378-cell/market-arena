import '../../styles/chart.css';
import { attr, h, key, txt } from '../dom';
import { num, pct, short, tone } from '../format';
import type { Market } from '../market';
import { font, INK } from '../theme';
import type { Group } from './candles';
import { Surface } from './canvas';
import { type Drawing, Drawings, type Grip, TOOLS, toBar, toKey, type Tool } from './drawings';
import { type Drag, gestures } from './gestures';
import { Calc, Vwap } from './indicators';
import { MarkCard } from './mark-card';
import { LANE, type Mark, Marks } from './marks';
import { candles, digits, digitsWidth, legend, overlays, type Pane, priceAxis, type Span, subPane } from './paint';
import { loadPrefs, type Prefs, savePrefs } from './prefs';
import { barAt, barSec, duration, intervalsOf, secOf, stamp, tick } from './time';
import { Toolbar } from './toolbar';
import { type Range, timeSlot, timeStep, View } from './view';

const TIME_H = 20;
/** Меньше этой высоты свечи не сжимаются: лишние осцилляторы уходят на полный экран. */
const CANDLES_MIN = 100;
const LINES = ['sma', 'ema', 'vwap', 'boll'] as const;
type Zone = 'plot' | 'pane' | 'price' | 'time';

/** График цены: свечи, индикаторы, рисунки, метки новостей, событий и сделок игрока. */
export class PriceChart {
  readonly el: HTMLElement;
  readonly prefs: Prefs;
  private readonly surface: Surface;
  private readonly canvas: HTMLCanvasElement;
  private readonly bar: Toolbar;
  private readonly card: MarkCard;
  private readonly marks = new Marks();
  private readonly shapes: Drawings;
  private readonly view: View;
  /** Парный график: пока он есть, у обоих одно окно, вид, индикаторы и рисунки. */
  private mate: PriceChart | null = null;
  private readonly now: HTMLButtonElement;
  private readonly hint = h('span', { class: 'chart__hint' }, ' ');
  private readonly undo: HTMLButtonElement;
  private readonly erase: HTMLButtonElement;
  private readonly tip: HTMLElement;
  private readonly o: Record<'time' | 'open' | 'high' | 'low' | 'close' | 'change' | 'volume', HTMLElement>;
  private vwap = new Vwap();
  private calc = new Calc(1, this.vwap);
  private per = 1;
  private init: unknown = null;
  private panes: readonly Pane[] = [];
  private plotH = 0;
  private tight = false;
  private volume = true;
  /** Осцилляторы, которым не хватило высоты. */
  private cut: ('rsi' | 'macd')[] = [];
  private axisW = 0;
  private pointer: { x: number; y: number } | null = null;
  private tool: Tool | null = null;
  private dragging = false;
  /** Инерция после броска пальцем, px/мс. */
  private glide = 0;
  private glideAt = 0;
  /** Бар, который надо поставить в середину при следующем рисовании. */
  private centre: number | null = null;
  private focus: { ms: number; news: number | undefined } | null = null;
  private dirty = true;

  /** lead — график, за которым этот идёт во всём: своих кнопок у него нет, только подпись title. */
  constructor(
    private readonly market: Market,
    private readonly lead: PriceChart | null = null,
    title = '',
  ) {
    this.prefs = lead?.prefs ?? loadPrefs();
    this.view = lead?.view ?? new View();
    this.shapes = lead?.shapes ?? new Drawings();
    const id = (name: string): string => (lead ? `${name}-copy` : name);
    this.canvas = h('canvas', {
      class: 'chart__canvas',
      tabindex: 0,
      role: 'application',
      'aria-label':
        'График цены. Стрелки двигают перекрестие, плюс и минус меняют масштаб, Home и End ведут в начало и к текущей цене, Enter открывает метку.',
      'data-testid': id('chart-canvas'),
    });
    this.bar = new Toolbar(this.toolbarHost());
    this.card = new MarkCard(market, () => this.invalidate());
    this.now = key('К текущей цене', { id: id('chart-now'), kind: 'plain', onclick: () => this.toNow() });
    this.now.classList.add('chart__now');
    this.now.hidden = true;
    this.undo = h('button', { type: 'button', class: 'cbtn', 'data-testid': 'draw-cancel', onclick: () => this.pickTool(null) }, 'Отмена');
    this.erase = h('button', { type: 'button', class: 'cbtn', 'data-testid': 'draw-delete', onclick: () => this.removeSelected() }, 'Удалить');
    this.tip = h('div', { class: 'chart__tip', role: 'status', hidden: true }, this.hint, this.undo, this.erase);
    const cell = (): HTMLElement => h('b', null, ' ');
    this.o = { time: h('span', { class: 'cohlc__time' }, ' '), open: cell(), high: cell(), low: cell(), close: cell(), change: cell(), volume: cell() };
    const pair = (name: string, short: string, v: HTMLElement): HTMLElement =>
      h('span', null, h('i', { class: 'cohlc__long' }, name), h('i', { class: 'cohlc__short', 'aria-hidden': 'true' }, short), v);
    this.o.change.className = 'cohlc__change';
    this.el = h(
      'section',
      { class: 'chart', 'aria-label': 'График цены', 'data-testid': id('chart') },
      lead ? h('header', { class: 'plate-head chart__title' }, title) : this.bar.el,
      h(
        'div',
        { class: 'cohlc num', 'data-testid': id('chart-ohlc') },
        this.o.time,
        pair('Откр', 'О', this.o.open),
        pair('Макс', 'В', this.o.high),
        pair('Мин', 'Н', this.o.low),
        pair('Закр', 'З', this.o.close),
        this.o.change,
        pair('Объём', 'Об', this.o.volume),
      ),
      h('div', { class: 'chart__field' }, this.canvas, this.tip, this.now),
      this.card.el,
    );
    this.surface = new Surface(this.canvas, () => {
      // Панель спрятали, пока график был на весь экран: он не должен остаться висеть.
      if (this.full && this.canvas.clientWidth === 0) this.setFull(false);
      this.invalidate();
    });
    this.bind();
    this.el.addEventListener('keydown', (e) => this.onKey(e));
    // За шапку панель перетаскивают по экрану, но не когда график развёрнут.
    this.el.addEventListener(
      'pointerdown',
      (e) => {
        if (this.full && this.bar.el.contains(e.target as Node)) e.stopPropagation();
      },
      true,
    );
    this.reset();
  }

  /** Новый рынок: свой набор интервалов, край справа, рисунков нет. */
  reset(): void {
    const set = intervalsOf(this.market);
    this.init = this.market.init;
    this.per = set[this.market.real ? 0 : 1]?.bars ?? 1;
    this.vwap = new Vwap();
    this.calc = new Calc(this.per, this.vwap);
    this.bar.setIntervals(set, this.per);
    this.bar.showPrefs();
    this.pointer = null;
    this.centre = this.focus = null;
    this.glide = this.axisW = 0;
    this.shapes.clear();
    this.card.close();
    this.view.reset();
    this.mate?.setBars(this.per);
    this.pickTool(null);
  }

  invalidate(): void {
    this.dirty = true;
    if (this.mate) this.mate.dirty = true;
  }

  /** Связать ведомый график с ведущим или отпустить ведущего. */
  link(on: boolean): void {
    if (!this.lead) return;
    this.mate = on ? this.lead : null;
    this.lead.mate = on ? this : null;
    if (on) this.setBars(this.lead.per);
    this.invalidate();
  }

  dispose(): void {
    this.setFull(false);
    this.surface.dispose();
  }

  /**
   * Показать момент рыночного времени и открыть карточку метки: этой новости или ближайшей.
   * В реплее ms — unix-время в миллисекундах.
   */
  focusTime(ms: number, newsId?: number): void {
    // Размеры и свечи известны только при рисовании: график мог быть скрыт.
    this.focus = { ms, news: newsId };
    this.invalidate();
  }

  private toolbarHost(): ConstructorParameters<typeof Toolbar>[0] {
    return {
      prefs: this.prefs,
      setInterval: (n) => this.setPer(n),
      applyPrefs: () => {
        savePrefs(this.prefs);
        this.calc.forget();
        this.mate?.calc.forget();
        this.view.refit();
        this.bar.showPrefs();
        this.invalidate();
      },
      pickTool: (t) => this.pickTool(t),
      clearDrawings: () => {
        this.shapes.clear();
        this.pickTool(null);
      },
      toggleFull: () => this.setFull(!this.full),
    };
  }

  private setPer(per: number): void {
    if (per === this.per) return;
    // Идём за ценой — остаёмся у края. Листаем историю — в середине остаётся то же время.
    if (this.view.pad === null) this.centre = toBar(this.view.key(this.view.w / 2), this.per);
    else this.view.toNow();
    this.setBars(per);
    this.mate?.setBars(per);
    this.view.refit();
    this.glide = 0;
    this.invalidate();
  }

  private setBars(per: number): void {
    this.per = per;
    this.calc = new Calc(per, this.vwap);
    this.bar.showInterval(per);
  }

  private toNow(): void {
    this.glide = 0;
    this.view.toNow();
    this.invalidate();
  }

  // Весь экран

  private get full(): boolean {
    return this.el.classList.contains('chart--full');
  }

  /** Верхний слой браузера: трансформации и обрезка у предков на него не действуют. */
  private setFull(on: boolean): void {
    if (on === this.full) return;
    const { el } = this;
    el.classList.toggle('chart--full', on);
    if (on && 'showPopover' in el) {
      el.popover = 'manual';
      el.showPopover();
    } else if (!on && el.popover) {
      if (el.matches(':popover-open')) el.hidePopover();
      el.popover = null;
    }
    // Карточка, открытая раньше, оказалась бы под графиком.
    const { items, at } = this.card.state();
    if (items.length > 0) {
      this.card.close();
      this.card.open(items, at);
    }
    this.bar.showFull(on);
    if (on) {
      document.addEventListener('keydown', this.onOutsideKey, true);
      this.canvas.focus({ preventScroll: true });
    } else document.removeEventListener('keydown', this.onOutsideKey, true);
    this.invalidate();
  }

  /** Esc закрывает полный экран, даже если фокус не на графике. */
  private readonly onOutsideKey = (e: KeyboardEvent): void => {
    if (e.code !== 'Escape' || this.el.contains(e.target as Node) || document.querySelector('dialog[open]')) return;
    e.stopPropagation();
    e.preventDefault();
    this.escape();
  };

  // Рисунки

  private pickTool(t: Tool | null): void {
    this.tool = t;
    this.shapes.draft = null;
    this.shapes.selected = null;
    if (t) {
      this.card.close();
      this.canvas.focus({ preventScroll: true });
    }
    this.showTip();
  }

  private removeSelected(): void {
    const { selected } = this.shapes;
    if (!selected) return;
    this.shapes.remove(selected);
    this.canvas.focus({ preventScroll: true });
    this.showTip();
  }

  private showTip(): void {
    const { draft, selected, items } = this.shapes;
    const name = (t: Tool): string => TOOLS.find((q) => q.id === t)?.name ?? '';
    this.tip.hidden = !this.tool && !selected;
    this.undo.hidden = !this.tool;
    this.erase.hidden = this.tool !== null;
    if (this.tool) txt(this.hint, `${name(this.tool)}: ${this.tool === 'level' ? 'отметь цену' : draft ? 'вторая точка' : 'первая точка'}`);
    else if (selected) txt(this.hint, name(selected.tool));
    this.bar.showDrawing(this.tool !== null, items.length > 0);
    this.invalidate();
  }

  /** Точка рынка под курсором. По времени липнет к середине свечи. */
  private spot(x: number, y: number): { b: number; p: number } {
    const v = this.view;
    const yy = Math.max(v.top, Math.min(v.bot, y));
    return { b: toBar(Math.round(v.key(Math.min(x, v.w))), this.per), p: v.price(yy) };
  }

  private startDraft(tool: Tool, x: number, y: number): void {
    const a = this.spot(x, y);
    this.shapes.draft = { tool, a, z: { ...a } };
    this.showTip();
  }

  private commit(): void {
    this.shapes.commit();
    this.tool = null;
    this.showTip();
  }

  // Мышь, пальцы, клавиши

  private zone(x: number, y: number): Zone {
    if (y >= this.plotH) return 'time';
    if (x >= this.view.w) return 'price';
    return y > this.view.bot && this.panes.some((p) => y >= p.top) ? 'pane' : 'plot';
  }

  private get lastPrice(): number {
    return this.market.frame?.last ?? this.market.bars.at(-1)?.close ?? 0;
  }

  private settle(): void {
    this.dragging = false;
    this.view.settle(this.lastPrice);
    this.invalidate();
  }

  private bind(): void {
    gestures(this.canvas, {
      drag: (x, y, touch) => this.startDrag(x, y, touch),
      hover: (at) => {
        this.pointer = at;
        if (this.mate) this.mate.pointer = at;
        const { draft } = this.shapes;
        if (at && draft && !this.dragging) Object.assign(draft.z, this.spot(at.x, at.y));
        if (at) this.showCursor(at.x, at.y);
        this.invalidate();
      },
      holdable: (x, y) => this.tool === null && this.zone(x, y) !== 'price' && this.zone(x, y) !== 'time',
      tap: (x, y, touch) => this.tap(x, y, touch),
      double: (x, y) => {
        const z = this.zone(x, y);
        if (z === 'price') this.view.resetPrice();
        else this.view.reset();
        this.pointer = null;
        this.invalidate();
      },
      zoom: (factor, x, y, dx) => this.zoom(factor, x, y, dx),
      zoomEnd: () => this.settle(),
    });
    this.canvas.addEventListener('blur', () => {
      this.pointer = null;
      if (this.mate) this.mate.pointer = null;
      this.invalidate();
    });
  }

  private zoom(factor: number, x: number, y: number, dx = 0): void {
    this.glide = 0;
    const v = this.view;
    if (dx !== 0) v.panTo(v.end - dx / v.step);
    if (factor !== 1) {
      const px = Math.min(x, v.w);
      const inPlot = this.zone(x, y) === 'plot' && y >= v.top && y <= v.bot;
      v.zoom(factor, px);
      const s = this.span();
      if (inPlot && s) v.refitAround(this.fitOf(s), y);
    }
    this.invalidate();
  }

  private startDrag(x: number, y: number, touch: boolean): Drag {
    this.glide = 0;
    const v = this.view;
    const zone = this.zone(x, y);
    const end = (): void => this.settle();
    if (this.tool) {
      const { tool } = this;
      let live = false;
      return {
        move: (_dx, _dy, mx, my) => {
          this.dragging = true;
          if (!live && !this.shapes.draft) this.startDraft(tool, x, y);
          live = true;
          const d = this.shapes.draft;
          if (d) Object.assign(tool === 'level' ? d.a : d.z, this.spot(mx, my));
          this.invalidate();
        },
        end: () => {
          this.dragging = false;
          if (live) this.commit();
        },
      };
    }
    if (zone === 'price') {
      const from = { ...v.range };
      return {
        move: (_dx, dy) => {
          v.scalePrice(from, Math.exp(dy * 0.006));
          this.invalidate();
        },
        end,
      };
    }
    if (zone === 'time') {
      const { step } = v;
      const grab = Math.max(20, v.w - x);
      return {
        move: (dx) => {
          v.zoom((step * grab) / Math.max(20, grab - dx) / v.step, v.w);
          this.invalidate();
        },
        end,
      };
    }
    const hit = this.shapes.hit(x, y, v, this.per, touch);
    // Пальцем двигается только уже выбранный рисунок, иначе он мешал бы листать.
    if (hit && (!touch || hit.d === this.shapes.selected)) return this.moveShape(hit.d, hit.grip, y);

    const from = v.end;
    let range: Range | null = v.autoPrice ? null : { ...v.range };
    let skip = 0;
    return {
      move: (dx, dy) => {
        this.dragging = true;
        this.canvas.style.cursor = 'grabbing';
        v.panTo(from - dx / v.step);
        // Чуть наклонное движение не должно сбивать шкалу цены.
        if (!range && zone === 'plot' && Math.abs(dy) > 14 && Math.abs(dy) > Math.abs(dx) * 0.6) {
          range = { ...v.range };
          skip = dy;
        }
        if (range) v.shiftPrice(range, dy - skip);
        this.invalidate();
      },
      end: (vx) => {
        this.canvas.style.cursor = '';
        const calm = document.documentElement.classList.contains('calm') || matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (touch && Math.abs(vx) > 0.25 && !calm) {
          this.dragging = true;
          this.glide = vx;
          this.glideAt = performance.now();
          this.invalidate();
        } else if (this.dragging) this.settle();
      },
    };
  }

  private moveShape(d: Drawing, grip: Grip, y: number): Drag {
    const v = this.view;
    const a = { ...d.a };
    const z = { ...d.z };
    this.shapes.selected = d;
    this.showTip();
    return {
      move: (dx, dy, mx, my) => {
        if (grip !== 'body') Object.assign(d[grip], this.spot(mx, my));
        else {
          const db = Math.round(dx / v.step) * this.per;
          const dp = v.price(y + dy) - v.price(y);
          Object.assign(d.a, { b: a.b + db, p: a.p + dp });
          Object.assign(d.z, { b: z.b + db, p: z.p + dp });
        }
        this.invalidate();
      },
      end: () => undefined,
    };
  }

  private tap(x: number, y: number, touch: boolean): boolean {
    const zone = this.zone(x, y);
    if (this.tool) {
      if (zone !== 'plot') return true;
      const { draft } = this.shapes;
      if (!draft) this.startDraft(this.tool, x, y);
      else Object.assign(draft.z, this.spot(x, y));
      if (draft || this.tool === 'level') this.commit();
      return true;
    }
    if (zone !== 'plot') return false;
    const mark = this.marks.hit(x, y, touch);
    if (mark) {
      this.openMark(mark);
      return true;
    }
    const hit = this.shapes.hit(x, y, this.view, this.per, touch);
    if (hit || this.shapes.selected) {
      this.shapes.selected = hit?.d ?? null;
      this.showTip();
      return hit !== null;
    }
    this.card.close();
    if (touch) this.pointer = null;
    this.invalidate();
    return false;
  }

  private openMark(mark: Mark, at?: number): void {
    // Из нескольких сразу видна самая важная, остальные листаются.
    this.card.open(mark.items, at ?? Math.max(0, mark.items.indexOf(mark.lead)));
  }

  private showCursor(x: number, y: number): void {
    if (this.dragging) return;
    const z = this.zone(x, y);
    const over = !this.tool && z === 'plot' && (this.marks.hit(x, y, false) ?? this.shapes.hit(x, y, this.view, this.per, false));
    const c = z === 'price' ? 'ns-resize' : z === 'time' ? 'ew-resize' : over ? 'pointer' : '';
    if (this.canvas.style.cursor !== c) this.canvas.style.cursor = c;
  }

  /** Esc отменяет последнее открытое. false — отменять нечего. */
  private escape(): boolean {
    if (this.tool || this.shapes.selected) this.pickTool(null);
    else if (this.card.item) this.card.close();
    else if (this.full) this.setFull(false);
    else if (this.pointer) this.pointer = null;
    else return false;
    this.invalidate();
    return true;
  }

  private onKey(e: KeyboardEvent): void {
    // Поле периода и открытое меню живут сами; игра эти клавиши видеть не должна.
    if (e.target instanceof HTMLInputElement || this.el.querySelector('.cpop:popover-open')) {
      e.stopPropagation();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || !this.handleKey(e)) return;
    e.preventDefault();
    e.stopPropagation();
  }

  private handleKey(e: KeyboardEvent): boolean {
    const v = this.view;
    if (e.code === 'Escape') return this.escape();
    if (e.code === 'Delete' || e.code === 'Backspace') {
      if (!this.shapes.selected) return false;
      this.removeSelected();
      return true;
    }
    if (e.target !== this.canvas) return false;
    const x = this.pointer?.x ?? v.x(Math.min(v.last, Math.floor(v.end)));
    const y = this.pointer?.y ?? (v.top + v.bot) / 2;
    const zoomBy = e.key === '+' || e.key === '=' ? 1.25 : e.key === '-' || e.key === '−' ? 0.8 : 0;
    if (zoomBy > 0) {
      this.zoom(zoomBy, x, y);
      this.settle();
      return true;
    }
    switch (e.code) {
      case 'ArrowLeft':
      case 'ArrowRight': {
        const d = (e.code === 'ArrowLeft' ? -1 : 1) * (e.shiftKey ? 10 : 1);
        const k = Math.max(v.first, Math.min(v.last, Math.round(v.key(x)) + (this.pointer ? d : 0)));
        if (v.x(k) < v.step || v.x(k) > v.w - v.step / 2) {
          v.panTo(v.end + d);
          this.settle();
        }
        this.pointer = { x: v.x(k), y };
        break;
      }
      case 'ArrowUp':
      case 'ArrowDown':
        this.pointer = { x, y: Math.max(v.top, Math.min(v.bot, y + (e.code === 'ArrowUp' ? -8 : 8))) };
        break;
      case 'Home':
        v.panTo(v.first + v.w / v.step - 1);
        this.settle();
        break;
      case 'End':
        this.toNow();
        break;
      case 'Enter': {
        const found = this.pointer && this.marks.find(undefined, toBar(Math.round(v.key(x)), this.per), this.per * Math.max(1, 10 / v.step));
        if (!found) return false;
        this.openMark(found.mark, found.at);
        this.card.el.focus();
        break;
      }
      default:
        return false;
    }
    this.invalidate();
    return true;
  }

  // Рисование

  private span(): Span | null {
    const v = this.view;
    const { groups } = this.calc.series;
    const from = Math.max(0, Math.floor(v.key(0)) - v.first);
    const to = Math.min(groups.length - 1, Math.ceil(v.key(v.w)) - v.first);
    return from <= to ? { from, to } : null;
  }

  /** Цены, которые должны поместиться на экран. У пары шкала общая: иначе обвал и рябь выглядели бы одинаково. */
  private fitOf(s: Span): Range {
    const a = this.ownFit(s);
    if (!this.mate || this.mate.calc.series.groups.length === 0) return a;
    const b = this.mate.ownFit(s);
    return Number.isFinite(b.lo) ? { lo: Math.min(a.lo, b.lo), hi: Math.max(a.hi, b.hi) } : a;
  }

  private ownFit(s: Span): Range {
    const { groups } = this.calc.series;
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = s.from; i <= s.to; i++) {
      const g = groups[i];
      if (!g) continue;
      if (g.low < lo) lo = g.low;
      if (g.high > hi) hi = g.high;
    }
    const span = Math.max(hi - lo, hi * 0.0012);
    if (this.prefs.on.boll) {
      const [, up = [], low = []] = this.calc.bollinger(this.prefs.n.boll);
      let [a, b] = [lo, hi];
      for (let i = s.from; i <= s.to; i++) {
        if ((low[i] ?? NaN) < a) a = low[i] ?? a;
        if ((up[i] ?? NaN) > b) b = up[i] ?? b;
      }
      lo = Math.max(a, lo - span * 0.6);
      hi = Math.min(b, hi + span * 0.6);
    }
    // Заявки игрока видны, если они не слишком далеко от цены.
    if (this.view.pad !== null) {
      for (const o of this.market.frame?.player?.orders ?? []) {
        if (o.price < lo && lo - o.price < span) lo = o.price;
        if (o.price > hi && o.price - hi < span) hi = o.price;
      }
    }
    const pad = Math.max((hi - lo) * 0.08, hi * 0.0003);
    return { lo: lo - pad, hi: hi + pad };
  }

  private layout(w: number, H: number, axisW: number): void {
    const v = this.view;
    const { on } = this.prefs;
    this.plotH = H - TIME_H;
    v.top = this.market.real ? 6 : LANE + 2;
    // В тесном поле названия линий получают свою строку, а свечам всегда остаётся место.
    this.tight = this.plotH < 260;
    if (this.tight && LINES.some((id) => on[id])) v.top += 16;
    const ids = (['rsi', 'macd'] as const).filter((id) => on[id]);
    this.cut = ids.splice(Math.max(0, Math.min(ids.length, Math.floor((this.plotH - v.top - CANDLES_MIN) / 38))));
    const each = ids.length > 0 ? Math.floor(Math.min(110, Math.max(38, this.plotH * 0.24), (this.plotH * 0.52) / ids.length)) : 0;
    this.panes = ids.map((id, i) => ({ id, top: this.plotH - each * (ids.length - i), bot: this.plotH - each * (ids.length - i - 1) }));
    // На совсем низком поле столбики объёма отнимали бы место у свечей.
    this.volume = on.volume && this.plotH >= 100;
    const field = this.plotH - each * ids.length;
    v.bot = Math.round(field - (this.volume ? Math.min(100, field * 0.17) + 6 : 6));
    const { groups } = this.calc.series;
    v.place(w - axisW, groups[0]?.key ?? 0, groups.at(-1)?.key ?? 0, groups.length);
  }

  draw(): void {
    if (this.glide !== 0) this.slide();
    // Пока пара развёрнута на весь экран, окно мерят по ней.
    if (!this.dirty || this.mate?.full) return;
    const m = this.market;
    if (m.init !== this.init) this.reset();
    if (!this.surface.begin()) return;
    this.dirty = false;
    const { ctx, w, h: H } = this.surface;
    const { calc, view: v, prefs } = this;
    const current = m.real ? null : (m.frame?.current ?? null);
    calc.sync(m.bars, current);
    const { groups } = calc.series;
    const last = groups.at(-1);
    if (!last) return;
    const { fmt } = m;
    const price = this.lastPrice;

    ctx.textBaseline = 'middle';
    ctx.font = font(12, 600);
    // Ось только расширяется: от её ширины зависит место каждой свечи.
    const axisW = (this.axisW = Math.max(this.axisW, this.mate?.axisW ?? 0, Math.ceil(digitsWidth(ctx, fmt.price(price * 1.1))) + 16));
    this.layout(w, H, axisW);
    this.jump();
    const s = this.span();
    if (!s) return;
    if (v.autoPrice) v.fit(this.fitOf(s));
    else if (v.pad !== null && v.chase && !this.dragging) v.follow(price);

    const lastY = Math.max(v.top + 4, Math.min(v.bot - 4, v.y(price)));
    const levels = this.shapes.items.filter((d) => d.tool === 'level');
    priceAxis(ctx, v, fmt, [lastY, ...levels.map((d) => v.y(d.a.p))]);
    this.timeAxis(s);
    const volBot = this.panes[0]?.top ?? this.plotH;
    candles(ctx, calc, prefs.kind, v, s, volBot, this.volume ? volBot - v.bot - 6 : 0);

    const p = this.pointer;
    const k = p && p.x <= v.w ? Math.round(v.key(p.x)) : null;
    const at = Math.max(0, Math.min(groups.length - 1, (k ?? last.key) - v.first));
    const names = overlays(ctx, calc, prefs, v, s, at, fmt);
    for (const pane of this.panes) subPane(ctx, pane, calc, prefs, v, s, at, fmt);

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, v.w, v.bot + 4);
    ctx.clip();
    this.shapes.draw(ctx, v, this.per, fmt, (n) => duration(n * this.per * barSec(m)));
    this.marks.update(m.news, m.events, m.fills, this.per, v.step);
    this.marks.draw(ctx, v, calc.series, v.bot, this.card.item);
    ctx.restore();

    this.orderLines(lastY, axisW);
    for (const d of levels) this.tag(v.y(d.a.p), fmt.price(Math.round(d.a.p)), axisW, INK.line, INK.text);
    if (lastY === v.y(price)) this.hair(lastY);
    this.tag(lastY, fmt.price(price), axisW, INK.text, INK.ground);
    if (this.cut.length > 0) names.push({ name: `${this.cut.map((id) => id.toUpperCase()).join(', ')} на весь экран`, ink: INK.text3, text: '' });
    if (names.length > 0) legend(ctx, this.tight ? names.map((n) => ({ ...n, text: '' })) : names, this.tight ? v.top - 8 : v.top + 8, v.w);
    if (p && k !== null) this.crosshair(p, k, axisW);
    this.showCandle(groups[at] ?? last);

    this.now.hidden = !v.away && price >= v.range.lo && price <= v.range.hi;
    if (this.now.hidden === false) this.now.style.right = `${axisW + 8}px`;
    const { item } = this.card;
    if (item) {
      this.card.update();
      this.card.place(v.x(toKey(this.card.bar, this.per)), this.canvas.getBoundingClientRect(), LANE + 6, this.el.getBoundingClientRect().top);
    }
  }

  private slide(): void {
    const t = performance.now();
    const dt = Math.min(50, t - this.glideAt);
    this.glideAt = t;
    const v = this.view;
    const before = v.end;
    v.panTo(v.end - (this.glide * dt) / v.step);
    this.glide *= Math.exp(-dt / 220);
    if (Math.abs(this.glide) < 0.03 || (dt > 0 && v.end === before)) {
      this.glide = 0;
      this.settle();
    }
    this.invalidate();
  }

  /** Отложенные перемещения: к новости или к тому же времени на другом интервале. */
  private jump(): void {
    const { focus, view: v } = this;
    if (focus) {
      this.focus = null;
      const bar = barAt(this.market, focus.ms);
      this.pointer = null;
      this.shapes.selected = null;
      this.showTip();
      v.resetPrice();
      v.centre(toKey(bar + 0.5, this.per));
      this.settle();
      this.marks.update(this.market.news, this.market.events, this.market.fills, this.per, v.step);
      const found = this.marks.find(focus.news, bar, this.per * Math.max(1, 18 / v.step));
      if (found) this.openMark(found.mark, found.at);
      else this.card.close();
    } else if (this.centre !== null) {
      v.centre(toKey(this.centre, this.per));
      this.settle();
    }
    this.centre = null;
  }

  private timeAxis(s: Span): void {
    const { ctx } = this.surface;
    const { market: m, view: v, plotH } = this;
    const { groups } = this.calc.series;
    ctx.strokeStyle = INK.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, plotH + 0.5);
    ctx.lineTo(v.w, plotH + 0.5);
    ctx.stroke();
    ctx.fillStyle = INK.text3;
    ctx.font = font(12);
    ctx.textAlign = 'center';
    const step = timeStep((84 / v.step) * this.per * barSec(m));
    const sec = (g: Group | undefined): number => secOf(m, g?.first ?? 0);
    let prev = sec(groups[Math.max(0, s.from - 1)]);
    let shown = prev;
    let free = 0;
    ctx.strokeStyle = INK.grid;
    ctx.beginPath();
    for (let i = s.from; i <= s.to; i++) {
      const t = sec(groups[i]);
      const cross = timeSlot(t, step) !== timeSlot(prev, step);
      prev = t;
      if (!cross) continue;
      const x = v.x(groups[i]?.key ?? 0);
      const xx = Math.round(x) + 0.5;
      ctx.moveTo(xx, v.top);
      ctx.lineTo(xx, plotH);
      if (x < 26 || x > v.w - 26 || x < free) continue;
      ctx.fillText(tick(m, t, step, shown), x, plotH + TIME_H / 2 + 1);
      shown = t;
      free = x + 60;
    }
    ctx.stroke();
  }

  private hair(y: number, dash = false): void {
    const { ctx } = this.surface;
    ctx.strokeStyle = INK.hair;
    ctx.lineWidth = 1;
    if (dash) ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, Math.round(y) + 0.5);
    ctx.lineTo(this.view.w, Math.round(y) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  private tag(y: number, text: string, axisW: number, bg: string, ink: string): void {
    const v = this.view;
    if (y < v.top - 6 || y > v.bot + 6) return;
    const { ctx } = this.surface;
    const cy = Math.round(y);
    ctx.fillStyle = bg;
    ctx.fillRect(v.w + 1, cy - 9, axisW - 1, 18);
    ctx.fillStyle = ink;
    ctx.font = font(12, 600);
    digits(ctx, text, v.w + 8, cy + 1);
  }

  private orderLines(lastY: number, axisW: number): void {
    const { ctx } = this.surface;
    const v = this.view;
    for (const o of this.market.frame?.player?.orders ?? []) {
      const y = Math.round(v.y(o.price)) + 0.5;
      if (y < v.top - 2 || y > v.bot + 2) continue;
      const buy = o.side === 'buy';
      ctx.strokeStyle = INK.you;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(v.w, y);
      ctx.stroke();
      ctx.setLineDash([]);
      const label = `${buy ? 'Твоя покупка' : 'Твоя продажа'} ${this.market.fmt.qty(o.remaining)}`;
      ctx.font = font(11);
      const ly = buy ? y + 9 : y - 9;
      ctx.fillStyle = INK.plate;
      ctx.fillRect(4, ly - 7, ctx.measureText(label).width + 10, 14);
      ctx.fillStyle = INK.text;
      ctx.textAlign = 'left';
      ctx.fillText(label, 9, ly + 0.5);
      // Метки не накрывают друг друга: заявка уступает место последней цене.
      const ty = Math.abs(y - lastY) < 19 ? lastY + (buy ? 19 : -19) : y;
      this.tag(ty, this.market.fmt.price(o.price), axisW, INK.you, INK.onYou);
    }
  }

  private crosshair(p: { x: number; y: number }, k: number, axisW: number): void {
    const { ctx } = this.surface;
    const { view: v, plotH, market: m } = this;
    const cx = Math.round(v.x(k)) + 0.5;
    ctx.strokeStyle = INK.hair;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, plotH);
    ctx.stroke();
    ctx.setLineDash([]);
    if (p.y >= v.top && p.y < plotH) this.hair(p.y, true);
    if (p.y >= v.top && p.y <= v.bot) this.tag(p.y, m.fmt.price(Math.round(v.price(p.y))), axisW, INK.line, INK.text);
    const text = stamp(m, Math.round(toBar(k - 0.5, this.per)));
    ctx.font = font(12, 600);
    const w = ctx.measureText(text).width + 14;
    const x = Math.max(w / 2, Math.min(v.w - w / 2, cx));
    ctx.fillStyle = INK.line;
    ctx.fillRect(x - w / 2, plotH + 1, w, TIME_H - 2);
    ctx.fillStyle = INK.text;
    ctx.textAlign = 'center';
    ctx.fillText(text, x, plotH + TIME_H / 2 + 1);
  }

  private showCandle(g: Group): void {
    const { market: m, o } = this;
    const { fmt } = m;
    const d = g.open > 0 ? g.close / g.open - 1 : 0;
    txt(o.time, stamp(m, g.first));
    txt(o.open, fmt.price(g.open));
    txt(o.high, fmt.price(g.high));
    txt(o.low, fmt.price(g.low));
    txt(o.close, fmt.price(g.close));
    txt(o.change, pct(d));
    attr(o.change, 'data-tone', tone(Math.round(d * 1e4)));
    const units = g.volume / fmt.scale.qty;
    txt(o.volume, units >= 1e6 ? short(units) : units >= 1e4 ? `${num(units / 1000, units >= 1e5 ? 0 : 1)}\u00a0тыс` : num(units, Math.min(fmt.qtyDigits, units < 100 ? 2 : 0)));
  }
}
