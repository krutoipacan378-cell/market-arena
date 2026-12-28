import { attr, h, icon } from './dom';

/** Панели, которые можно двигать. Сцена стоит только в средней колонке и забирает свободное место. */
export type PanelId = 'control' | 'detail' | 'book' | 'flow' | 'chart';
type Item = PanelId | 'stage';
type Col = 'left' | 'mid' | 'right';

type Cols = Record<Col, Item[]>;

interface Saved {
  cols: Cols;
  /** У «Бога» своя расстановка: справа под стаканом переписка. */
  god: Cols;
  /** Ширина крайних колонок, px. */
  width: Record<string, number>;
  /** Высота панелей, px. Нет записи — размер по умолчанию. */
  height: Record<string, number>;
  closed: PanelId[];
}

export interface PanelSpec {
  readonly id: PanelId;
  readonly name: string;
  readonly body: HTMLElement;
  /** Что стоит в заголовке вместо названия, например вкладки. */
  readonly head?: HTMLElement;
  /** Готовый заголовок внутри body: ручка и кнопка «свернуть» встанут в него. */
  readonly ownHead?: HTMLElement;
}

const KEY = 'market-arena:layout:v1';
const COLS: readonly Col[] = ['left', 'mid', 'right'];
const COL_NAME: Readonly<Record<Col, string>> = { left: 'Влево', mid: 'В середину', right: 'Вправо' };
const START: Readonly<Record<Col, readonly Item[]>> = { left: ['control', 'detail'], mid: ['stage', 'chart'], right: ['book', 'flow'] };
const START_GOD: typeof START = { left: ['control', 'flow'], mid: ['stage', 'chart'], right: ['book', 'detail'] };
const ALL: readonly Item[] = ['stage', 'control', 'detail', 'chart', 'book', 'flow'];
/** Кто в колонке тянется на всё свободное место: первый открытый из списка. */
const FILL: readonly Item[] = ['stage', 'detail', 'flow', 'chart', 'book', 'control'];
const NATURAL: Readonly<Record<Item, string>> = { stage: '1px', control: 'auto', detail: '240px', chart: 'var(--chart)', book: 'auto', flow: '260px' };
/** В «Боге» стакан ниже: место нужнее переписке. */
const BOOK_GOD = 'clamp(150px, 27vh, 320px)';
const MIN_H = 76;
const WIDTH: Readonly<Record<'left' | 'right', readonly [number, number]>> = { left: [250, 520], right: [230, 460] };
const MIN_MID = 380;
/** Содержимое этих панелей в каждом режиме своё, поэтому и высота запоминается отдельно. */
const BY_MODE: ReadonlySet<Item> = new Set(['control', 'detail']);
const copy = (c: typeof START): Cols => ({ left: [...c.left], mid: [...c.mid], right: [...c.right] });

const fresh = (): Saved => ({
  cols: copy(START),
  god: copy(START_GOD),
  width: {},
  height: {},
  closed: [],
});

const numbers = (v: unknown): Record<string, number> => {
  const out: Record<string, number> = {};
  if (typeof v === 'object' && v !== null) for (const [k, n] of Object.entries(v)) if (typeof n === 'number' && n > 0 && n < 5000) out[k] = n;
  return out;
};

/** Старая запись: лишнее выбросить, чего нет, поставить на обычное место. */
function tidy(raw: Partial<Cols>, start: typeof START): Cols {
  const seen = new Set<Item>();
  const cols: Cols = { left: [], mid: [], right: [] };
  for (const c of COLS) {
    for (const id of raw[c] ?? []) {
      if (!ALL.includes(id) || seen.has(id) || (id === 'stage' && c !== 'mid')) continue;
      seen.add(id);
      cols[c].push(id);
    }
  }
  for (const c of COLS) for (const id of start[c]) if (!seen.has(id)) cols[c].push(id);
  return cols;
}

function load(): Saved {
  const s = fresh();
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null;
    if (!raw?.cols) return s;
    s.cols = tidy(raw.cols, START);
    if (raw.god) s.god = tidy(raw.god, START_GOD);
    s.width = numbers(raw.width);
    s.height = numbers(raw.height);
    s.closed = (raw.closed ?? []).filter((id) => ALL.includes(id));
  } catch {
    return fresh();
  }
  return s;
}

/**
 * Раскладка: три колонки, в каждой панели стоят друг под другом и не накладываются.
 * На телефоне колонки «прозрачные» (display: contents) и ничего здесь не действует.
 */
export class Layout {
  readonly cols: Readonly<Record<Col, HTMLElement>>;
  private saved = load();
  private mode = '';
  private readonly items = new Map<Item, HTMLElement>();
  private readonly names = new Map<Item, string>();
  private readonly titles = new Map<PanelId, HTMLElement>();
  private readonly folds = new Map<PanelId, HTMLButtonElement>();
  private readonly grips = new Map<PanelId, HTMLButtonElement>();
  private readonly mark = h('div', { class: 'dropmark', hidden: true, 'aria-hidden': 'true' });
  private readonly ghost = h('div', { class: 'dragghost', hidden: true, 'aria-hidden': 'true' });
  private readonly menu = h('div', { class: 'panelmenu', role: 'menu', popover: 'auto', 'data-testid': 'panel-menu' });
  private readonly wide = matchMedia('(min-width: 1024px)');

  constructor(
    private readonly root: HTMLElement,
    stage: HTMLElement,
    panels: readonly PanelSpec[],
    private readonly onChange: () => void,
  ) {
    const col = (c: Col): HTMLElement => h('div', { class: `col col--${c}`, 'data-col': c });
    this.cols = { left: col('left'), mid: col('mid'), right: col('right') };
    this.items.set('stage', stage);
    this.names.set('stage', 'Арена');
    for (const p of panels) this.items.set(p.id, this.wrap(p));
    root.append(this.cols.left, this.cols.mid, this.cols.right, this.mark, this.ghost, this.menu);
    this.render();
    window.addEventListener('resize', () => this.apply());
  }

  // Панель и её заголовок

  private wrap(p: PanelSpec): HTMLElement {
    this.names.set(p.id, p.name);
    const grip = h('button', { type: 'button', class: 'panel__grip', 'data-testid': `grip-${p.id}`, 'aria-haspopup': 'menu' }, icon('grip'));
    const fold = h('button', { type: 'button', class: 'panel__fold', 'data-testid': `fold-${p.id}`, onclick: () => this.fold(p.id) }, icon('down'));
    const title = h('h2', { class: 'panel__title' }, p.name);
    this.grips.set(p.id, grip);
    this.folds.set(p.id, fold);
    this.titles.set(p.id, title);
    this.label(p.id);
    let head = p.ownHead;
    let el: HTMLElement;
    if (head) {
      head.prepend(grip);
      head.append(fold);
      head.classList.add('panel__own');
      el = h('section', { class: 'panel', 'data-panel': p.id, 'aria-label': p.name }, h('div', { class: 'panel__body' }, p.body));
    } else {
      head = h('header', { class: 'panel__head' }, grip, p.head ?? title, fold);
      el = h('section', { class: 'panel', 'data-panel': p.id }, head, h('div', { class: 'panel__body' }, p.body));
    }
    head.addEventListener('pointerdown', (e) => this.grab(p.id, e));
    grip.addEventListener('click', () => this.openMenu(p.id));
    grip.addEventListener('keydown', (e) => this.onGripKey(p.id, e));
    return el;
  }

  private label(id: PanelId): void {
    const name = this.names.get(id) ?? id;
    const closed = this.saved.closed.includes(id);
    this.grips.get(id)?.setAttribute('aria-label', `Передвинуть панель «${name}»: перетащи или нажми стрелку`);
    this.grips.get(id)?.setAttribute('title', 'Перетащи панель на новое место');
    const fold = this.folds.get(id);
    if (!fold) return;
    attr(fold, 'aria-expanded', String(!closed));
    attr(fold, 'aria-label', `${closed ? 'Развернуть' : 'Свернуть'} панель «${name}»`);
    attr(fold, 'title', closed ? 'Развернуть' : 'Свернуть');
  }

  rename(id: PanelId, name: string): void {
    this.names.set(id, name);
    const t = this.titles.get(id);
    if (t) t.textContent = name;
    this.label(id);
  }

  setMode(mode: string): void {
    const same = (mode === 'god') === (this.mode === 'god');
    this.mode = mode;
    if (same) this.apply();
    else this.render();
  }

  // Состояние

  private save(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.saved));
    } catch {
      // Без хранилища раскладка живёт до закрытия вкладки.
    }
  }

  reset(): void {
    this.saved = fresh();
    try {
      localStorage.removeItem(KEY);
    } catch {
      // Хранилища нет: сбрасывать нечего.
    }
    for (const id of this.folds.keys()) this.label(id);
    this.render();
  }

  private get place(): Cols {
    return this.mode === 'god' ? this.saved.god : this.saved.cols;
  }

  private colOf(id: Item): Col {
    return COLS.find((c) => this.place[c].includes(id)) ?? 'mid';
  }

  private fold(id: PanelId): void {
    const { closed } = this.saved;
    this.saved.closed = closed.includes(id) ? closed.filter((x) => x !== id) : [...closed, id];
    this.label(id);
    this.save();
    this.render();
    this.folds.get(id)?.focus({ preventScroll: true });
  }

  /** Развернуть панель, если она свёрнута. */
  open(id: PanelId): void {
    if (this.saved.closed.includes(id)) this.fold(id);
  }

  private move(id: PanelId, col: Col, at: number): void {
    const cols = this.place;
    for (const c of COLS) cols[c] = cols[c].filter((x) => x !== id);
    cols[col].splice(Math.max(0, Math.min(at, cols[col].length)), 0, id);
    this.save();
    this.render();
    this.grips.get(id)?.focus({ preventScroll: true });
  }

  private step(id: PanelId, d: 'up' | 'down' | Col): void {
    const c = this.colOf(id);
    const at = this.place[c].indexOf(id);
    if (d === 'up') {
      if (at > 0) this.move(id, c, at - 1);
    } else if (d === 'down') {
      if (at < this.place[c].length - 1) this.move(id, c, at + 1);
    } else if (d !== c) this.move(id, d, this.place[d].length);
  }

  // Отрисовка

  private sizeKey(id: Item): string {
    if (this.mode === 'god') return `${id}:god`;
    return BY_MODE.has(id) ? `${id}:${this.mode}` : id;
  }

  private widthKey(side: 'left' | 'right'): string {
    if (this.mode === 'god') return `${side}:god`;
    return side === 'left' && this.mode === 'evolution' ? 'left:evolution' : side;
  }

  private isClosed(id: Item): boolean {
    return id !== 'stage' && this.saved.closed.includes(id);
  }

  private filler(c: Col): Item | undefined {
    const open = this.place[c].filter((id) => !this.isClosed(id));
    return FILL.find((id) => open.includes(id));
  }

  private render(): void {
    for (const c of COLS) {
      const kids: HTMLElement[] = [];
      const list = this.place[c];
      list.forEach((id, i) => {
        const el = this.items.get(id);
        if (!el) return;
        kids.push(el);
        const next = list[i + 1];
        if (next && !this.isClosed(id) && !this.isClosed(next)) kids.push(this.rowSplit(id, next, c));
      });
      if (c !== 'mid' && list.length > 0) kids.push(this.colSplit(c));
      this.cols[c].replaceChildren(...kids);
    }
    this.apply();
  }

  /** Размеры без перестройки: зовётся при каждом движении разделителя. */
  private apply(): void {
    for (const c of COLS) {
      const fill = this.filler(c);
      for (const id of this.place[c]) {
        const el = this.items.get(id);
        if (!el) continue;
        const closed = this.isClosed(id);
        const px = this.saved.height[this.sizeKey(id)];
        attr(el, 'data-closed', closed ? '1' : null);
        attr(el, 'data-sized', !closed && (id === fill || px !== undefined) ? '1' : null);
        el.style.flex = closed ? '0 0 auto' : id === fill ? '1 1 0' : `0 1 ${px === undefined ? (id === 'book' && this.mode === 'god' ? BOOK_GOD : NATURAL[id]) : `${px}px`}`;
      }
    }
    for (const side of ['left', 'right'] as const) {
      const w = this.saved.width[this.widthKey(side)];
      if (this.place[side].length === 0) this.root.style.setProperty(`--${side}`, '0px');
      else if (w === undefined) this.root.style.removeProperty(`--${side}`);
      else this.root.style.setProperty(`--${side}`, `${w}px`);
    }
    this.onChange();
  }

  // Разделители

  private split(o: { vertical: boolean; label: string; id: string; start(): (d: number) => number; undo(): void }): HTMLElement {
    const el = h('div', {
      class: `split split--${o.vertical ? 'v' : 'h'}`,
      role: 'separator',
      tabindex: 0,
      'aria-orientation': o.vertical ? 'vertical' : 'horizontal',
      'aria-label': o.label,
      'data-testid': o.id,
      title: 'Потяни, чтобы изменить размер. Двойной щелчок возвращает обычный',
    });
    const show = (v: number): void => attr(el, 'aria-valuenow', String(Math.round(v)));
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.focus({ preventScroll: true });
      el.setPointerCapture(e.pointerId);
      const from = o.vertical ? e.clientX : e.clientY;
      const set = o.start();
      attr(this.root, 'data-resize', o.vertical ? 'v' : 'h');
      const move = (m: PointerEvent): void => show(set((o.vertical ? m.clientX : m.clientY) - from));
      const end = (): void => {
        el.removeEventListener('pointermove', move);
        attr(this.root, 'data-resize', null);
        this.save();
      };
      el.addEventListener('pointermove', move);
      el.addEventListener('lostpointercapture', end, { once: true });
    });
    el.addEventListener('keydown', (e) => {
      const less = o.vertical ? 'ArrowLeft' : 'ArrowUp';
      const more = o.vertical ? 'ArrowRight' : 'ArrowDown';
      if (e.code === 'Escape') el.blur();
      if (e.code !== less && e.code !== more) return;
      e.preventDefault();
      e.stopPropagation();
      show(o.start()((e.code === more ? 1 : -1) * (e.shiftKey ? 48 : 16)));
      this.save();
    });
    el.addEventListener('dblclick', () => {
      o.undo();
      this.save();
      this.apply();
    });
    return el;
  }

  private rowSplit(a: Item, b: Item, c: Col): HTMLElement {
    const height = (id: Item): number => this.items.get(id)?.getBoundingClientRect().height ?? 0;
    return this.split({
      vertical: false,
      id: `split-${a}-${b}`,
      label: `Граница между «${this.names.get(a) ?? ''}» и «${this.names.get(b) ?? ''}»`,
      start: () => {
        const ha = height(a);
        const hb = height(b);
        const fill = this.filler(c);
        return (d) => {
          const v = Math.max(Math.min(0, MIN_H - ha), Math.min(Math.max(0, hb - MIN_H), d));
          if (a !== fill) this.saved.height[this.sizeKey(a)] = Math.round(ha + v);
          if (b !== fill) this.saved.height[this.sizeKey(b)] = Math.round(hb - v);
          this.apply();
          return ha + v;
        };
      },
      undo: () => {
        delete this.saved.height[this.sizeKey(a)];
        delete this.saved.height[this.sizeKey(b)];
      },
    });
  }

  private colSplit(side: 'left' | 'right'): HTMLElement {
    return this.split({
      vertical: true,
      id: `split-${side}`,
      label: side === 'left' ? 'Ширина левой колонки' : 'Ширина правой колонки',
      start: () => {
        const w0 = this.cols[side].getBoundingClientRect().width;
        const room = w0 + this.cols.mid.getBoundingClientRect().width - MIN_MID;
        const [lo, hi] = WIDTH[side];
        return (d) => {
          const w = Math.round(Math.max(lo, Math.min(hi, room, w0 + (side === 'left' ? d : -d))));
          this.saved.width[this.widthKey(side)] = w;
          this.apply();
          return w;
        };
      },
      undo: () => delete this.saved.width[this.widthKey(side)],
    });
  }

  // Перестановка

  private onGripKey(id: PanelId, e: KeyboardEvent): void {
    const d = ({ ArrowUp: 'up', ArrowDown: 'down' } as const)[e.code as 'ArrowUp' | 'ArrowDown'];
    const side = e.code === 'ArrowLeft' ? -1 : e.code === 'ArrowRight' ? 1 : 0;
    if (!d && side === 0) return;
    e.preventDefault();
    e.stopPropagation();
    if (d) this.step(id, d);
    else {
      const to = COLS[COLS.indexOf(this.colOf(id)) + side];
      if (to) this.step(id, to);
    }
  }

  /** Без перетаскивания: нажатие на ручку открывает список ходов. */
  private openMenu(id: PanelId): void {
    const grip = this.grips.get(id);
    if (!grip || !this.wide.matches) return;
    const c = this.colOf(id);
    const list = this.place[c];
    const at = list.indexOf(id);
    const item = (label: string, on: boolean, run: () => void): HTMLElement | null =>
      on
        ? h('button', { type: 'button', role: 'menuitem', onclick: () => (this.menu.hidePopover(), run()) }, label)
        : null;
    this.menu.replaceChildren(
      ...[
        item('Выше', at > 0, () => this.step(id, 'up')),
        item('Ниже', at < list.length - 1, () => this.step(id, 'down')),
        ...COLS.map((to) => item(COL_NAME[to], to !== c, () => this.step(id, to))),
        item(this.isClosed(id) ? 'Развернуть' : 'Свернуть', true, () => this.fold(id)),
      ].filter((x) => x !== null),
    );
    const r = grip.getBoundingClientRect();
    this.menu.showPopover();
    const m = this.menu.getBoundingClientRect();
    this.menu.style.left = `${Math.min(r.left, innerWidth - m.width - 8)}px`;
    this.menu.style.top = `${Math.min(r.bottom + 4, innerHeight - m.height - 8)}px`;
    this.menu.querySelector('button')?.focus();
  }

  private grab(id: PanelId, e: PointerEvent): void {
    if (e.button !== 0 || !this.wide.matches) return;
    const t = e.target as Element;
    const onGrip = t.closest('.panel__grip') !== null;
    if (!onGrip && (e.pointerType !== 'mouse' || t.closest('button, input, select, a, [role="separator"], .seg'))) return;
    const { clientX: x0, clientY: y0 } = e;
    let to: { col: Col; at: number } | null = null;
    let active = false;
    const move = (m: PointerEvent): void => {
      if (!active) {
        if (Math.hypot(m.clientX - x0, m.clientY - y0) < 6) return;
        active = true;
        attr(this.root, 'data-drag', id);
        this.ghost.textContent = this.names.get(id) ?? id;
        this.ghost.hidden = false;
      }
      this.ghost.style.translate = `${m.clientX + 12}px ${m.clientY + 10}px`;
      to = this.locate(id, m.clientX, m.clientY);
    };
    const stop = (): void => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', drop);
      window.removeEventListener('pointercancel', stop);
      window.removeEventListener('keydown', esc, true);
      attr(this.root, 'data-drag', null);
      this.mark.hidden = true;
      this.ghost.hidden = true;
      if (!active) return;
      // Щелчок, который браузер пришлёт сразу после отпускания, не должен открыть список.
      const swallow = (c: Event): void => c.stopPropagation();
      window.addEventListener('click', swallow, true);
      setTimeout(() => window.removeEventListener('click', swallow, true), 0);
    };
    const drop = (): void => {
      stop();
      if (active && to) this.move(id, to.col, to.at);
    };
    const esc = (k: KeyboardEvent): void => {
      if (k.code !== 'Escape') return;
      k.stopPropagation();
      stop();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', drop);
    window.addEventListener('pointercancel', stop);
    window.addEventListener('keydown', esc, true);
  }

  /** Куда встанет панель, если отпустить её здесь. Заодно показывает черту. */
  private locate(id: PanelId, x: number, y: number): { col: Col; at: number } {
    const box = (c: Col): DOMRect => this.cols[c].getBoundingClientRect();
    const mid = box('mid');
    // У пустой колонки нет ширины: её место — край экрана.
    const col: Col = x < Math.max(mid.left, 72) ? 'left' : x > Math.min(mid.right, innerWidth - 72) ? 'right' : 'mid';
    const rects = this.place[col].filter((p) => p !== id).map((p) => this.items.get(p)?.getBoundingClientRect());
    let at = 0;
    for (const r of rects) if (r && y > r.top + r.height / 2) at++;
    const home = box(col);
    const last = rects[at - 1];
    const w = home.width > 40 ? home.width : 72;
    Object.assign(this.mark.style, {
      left: `${col === 'right' && home.width <= 40 ? innerWidth - w : home.left}px`,
      width: `${w}px`,
      top: `${(last ? last.bottom : mid.top) - (at > 0 && at === rects.length ? 4 : 2)}px`,
    });
    this.mark.hidden = false;
    return { col, at };
  }
}
