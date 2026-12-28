import '../styles/lab.css';
import { Color, Group, LinearSRGBColorSpace, Matrix4, type Object3D, Raycaster, Scene, Vector2, WebGLRenderer } from 'three';
import { QualityGovernor, TIERS } from '../render/quality';
import { h, icon, txt } from '../ui/dom';
import type { Market } from '../ui/market';
import type { FrameMsg, ToWorker } from '../worker/protocol';
import { LabStore } from './data';
import type { Context, Diagram, DiagramId, Info, Ray } from './diagram';
import { BookLandscape } from './diagrams/book';
import { CapitalCity } from './diagrams/city';
import { MoneyFlow } from './diagrams/flow';
import { TradeGalaxy } from './diagrams/galaxy';
import { StrategyMap } from './diagrams/map';
import { VolSurface } from './diagrams/vol';
import { Bin, retheme, shared, type Shared } from './kit';
import { LabelLayer } from './labels';
import { Orbit } from './orbit';
import { QUANT_MODELS } from './quant/models';
import { FormulaSurface } from './quant/surface';

type Quality = 'auto' | 'high' | 'medium' | 'low';
type Swatch = readonly [kind: 'bid' | 'ask' | 'ink' | 'you' | 'heat' | 'dot' | 'glow' | 'rubble' | 'line', text: string];

interface Spec {
  readonly id: DiagramId;
  readonly name: string;
  readonly about: string;
  readonly legend: readonly Swatch[];
  /** Нужны сделки и заявки ботов: в реплее их нет. */
  readonly live: boolean;
  /** Чего именно нет в реальной истории. */
  readonly missing?: string;
  /** Формула модели: стоит над поверхностью. */
  readonly formula?: string;
  make(c: Context): Diagram;
}

const SPECS: readonly Spec[] = [
  {
    id: 'book',
    name: 'Ландшафт стакана',
    about: 'Горы это заявки: чем выше гора, тем больше акций хотят купить или продать по этой цене. Цена идёт между горами покупателей и продавцов, а высокая стена может её остановить.',
    legend: [
      ['bid', 'заявки на покупку'],
      ['ask', 'заявки на продажу'],
      ['line', 'цена рынка'],
    ],
    live: true,
    missing: 'В истории биржи сохранились только цены и объёмы. Какие заявки тогда стояли в стакане, никто не записал.',
    make: (c) => new BookLandscape(c),
  },
  {
    id: 'city',
    name: 'Город капиталов',
    about: 'Каждое здание это бот, а район это стратегия. Чем богаче бот, тем выше дом; дом банкрота рушится.',
    legend: [
      ['glow', 'яркие окна: чем их больше, тем больше у бота акций'],
      ['you', 'твоё здание'],
      ['rubble', 'руины банкрота'],
    ],
    live: false,
    make: (c) => new CapitalCity(c),
  },
  {
    id: 'galaxy',
    name: 'Галактика сделок',
    about: 'Звёзды это боты, созвездия это стратегии. Чем толще нить между двумя звёздами, тем больше денег прошло между ними за последнюю минуту.',
    legend: [
      ['dot', 'размер звезды: капитал бота'],
      ['line', 'толщина нити: деньги за минуту'],
      ['you', 'ты'],
    ],
    live: true,
    missing: 'В истории биржи не записано, кто с кем торговал: участники сделок остались неизвестны.',
    make: (c) => new TradeGalaxy(c),
  },
  {
    id: 'vol',
    name: 'Поверхность волатильности',
    about: 'Чем выше поверхность, тем сильнее прыгает цена. Каждый ряд меряет её своим шагом; если ближние ряды выше дальних, цена дёргается, но никуда не уходит.',
    legend: [
      ['heat', 'от спокойной цены к бурной'],
      ['line', 'ряд, где размах измерен'],
    ],
    live: false,
    make: (c) => new VolSurface(c),
  },
  {
    id: 'map',
    name: 'Карта стратегий',
    about: 'Выше те, кто заработал больше, правее те, кто рискует сильнее. Лучшее место слева вверху: доход есть, а нервов мало.',
    legend: [
      ['dot', 'размер шара: сколько ботов в стратегии'],
      ['line', 'след: откуда стратегия пришла'],
      ['ink', 'сетка: ни прибыли, ни убытка'],
    ],
    live: false,
    make: (c) => new StrategyMap(c),
  },
  {
    id: 'flow',
    name: 'Поток денег',
    about: 'Строка платит, столбец получает. Чем выше столбик, тем больше денег одна стратегия отдала другой за акции в последнюю минуту.',
    legend: [
      ['heat', 'от мелочи к большим деньгам, шкала сжата'],
    ],
    live: true,
    missing: 'В истории биржи не записано, кто кому платил: участники сделок остались неизвестны.',
    make: (c) => new MoneyFlow(c),
  },
];

const MODELS: readonly Spec[] = QUANT_MODELS.map((m) => ({
  id: m.id,
  name: m.name,
  about: m.about,
  formula: m.formula,
  legend: [],
  live: m.live !== undefined,
  ...(m.live === undefined ? {} : { missing: m.live }),
  make: (c) => new FormulaSurface(c, m),
}));
const ALL: readonly Spec[] = [...SPECS, ...MODELS];

/** 3D-лаборатория: диаграммы живого рынка и поверхности квант-моделей. Одновременно существует только одна. */
export class Lab {
  readonly el: HTMLElement;
  private readonly tabs = new Map<DiagramId, HTMLButtonElement>();
  private readonly about = h('p', { class: 'lab__about', id: 'lab-about', 'data-testid': 'lab-about' });
  private readonly legend = h('ul', { class: 'lab__legend', 'data-testid': 'lab-legend' });
  private readonly stage: HTMLElement;
  private readonly note = h('p', { class: 'lab__note', role: 'status', hidden: true, 'data-testid': 'lab-note' });
  private readonly formulaText = h('p', { class: 'lab__formula' });
  private readonly numbers = h('dl', { class: 'lab__params num', 'data-testid': 'lab-params' });
  private readonly formula = h('div', { class: 'lab__math', hidden: true, 'data-testid': 'lab-formula' }, this.formulaText, this.numbers);
  private readonly blank = h('div', { class: 'lab__blank', role: 'status', hidden: true, 'data-testid': 'lab-blank' });
  private readonly tipBox = h('div', { class: 'lab__tip num', hidden: true, 'data-testid': 'lab-tip' });
  private readonly card = h('aside', { class: 'lab__card num', hidden: true, 'aria-label': 'Подробности', 'data-testid': 'lab-card' });
  private readonly resetKey: HTMLButtonElement;
  private readonly labels = new LabelLayer();
  private readonly store = new LabStore();
  private readonly sizer: ResizeObserver;

  private current: DiagramId = 'book';
  private quality: Quality = 'auto';
  private calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  private governor: QualityGovernor;

  private renderer: WebGLRenderer | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private orbit: Orbit | null = null;
  private scene: Scene | null = null;
  private s: Shared | null = null;
  private bin: Bin | null = null;
  private context: Context | null = null;
  private diagram: Diagram | null = null;
  private visible = false;

  private raf = 0;
  private lastT = 0;
  private settle = 0;
  private statusAt = 0;
  private hoverKey: string | null = null;
  private pinned: string | null = null;
  private mouse: { x: number; y: number } | null = null;
  private stale = false;
  private readonly vp = new Matrix4();
  private readonly caster = new Raycaster();
  private readonly ndc = new Vector2();
  private drawn = 0;

  constructor(
    private readonly market: Market,
    private readonly send: (m: ToWorker) => void,
  ) {
    const weak = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 8) <= 4;
    this.governor = new QualityGovernor('auto', weak ? 2 : 1);
    const list = h('div', { class: 'lab__tabs', role: 'tablist', 'aria-label': 'Диаграммы', 'aria-orientation': 'vertical', onkeydown: (e: KeyboardEvent) => this.arrows(e) });
    for (const s of ALL) {
      if (s === MODELS[0]) list.append(h('p', { class: 'lab__group', role: 'presentation' }, 'Модели квантов'));
      if (s === SPECS[0]) list.append(h('p', { class: 'lab__group', role: 'presentation' }, 'Рынок живьём'));
      const b = h('button', { type: 'button', role: 'tab', class: 'lab__tab', id: `lab-tab-${s.id}`, 'aria-controls': 'lab-stage', 'data-testid': `lab-tab-${s.id}`, onclick: () => this.open(s.id) }, s.name);
      this.tabs.set(s.id, b);
      list.append(b);
    }
    this.resetKey = h('button', { type: 'button', class: 'lab__reset', 'data-testid': 'lab-reset', onclick: () => this.orbit?.reset() }, 'Сбросить вид');
    const touch = matchMedia('(pointer: coarse)').matches;
    const hint = touch
      ? 'Крути пальцем, приближай щипком. Двойное касание возвращает вид.'
      : 'Крути мышью, приближай колесом, сдвигай правой кнопкой. Двойной клик возвращает вид.';
    this.stage = h('div', { class: 'lab__stage', id: 'lab-stage', role: 'tabpanel', 'aria-describedby': 'lab-about', 'data-testid': 'lab-stage' }, this.labels.el, h('div', { class: 'lab__top' }, this.formula, this.note), this.blank, this.resetKey, this.tipBox, this.card);
    this.el = h(
      'section',
      { class: 'lab', 'aria-label': '3D-лаборатория', 'data-testid': 'lab' },
      h('div', { class: 'lab__box' }, h('div', { class: 'lab__rail' }, list, this.about, this.legend, h('p', { class: 'lab__hint' }, hint)), this.stage),
    );
    this.sizer = new ResizeObserver(() => this.resize());
    this.describe();
  }

  // ---------- жизнь ----------

  show(): void {
    if (this.visible) return;
    this.visible = true;
    this.store.clear();
    this.send({ type: 'lab', on: true });
    try {
      this.build();
    } catch (e) {
      console.warn('3D-лаборатория недоступна:', e);
      this.release();
      this.say(null, 'Браузер не смог включить 3D. Остальная игра работает как обычно.');
      return;
    }
    this.sizer.observe(this.stage);
    this.mount();
    this.lastT = 0;
    this.raf = requestAnimationFrame(this.loop);
  }

  hide(): void {
    if (!this.visible) return;
    this.visible = false;
    this.send({ type: 'lab', on: false });
    cancelAnimationFrame(this.raf);
    this.raf = 0;
    this.sizer.disconnect();
    this.release();
    this.store.clear();
  }

  dispose(): void {
    this.hide();
    this.el.remove();
  }

  /** Новый рынок: всё прежнее забыть. */
  reset(): void {
    this.store.clear();
    if (!this.visible) return;
    // Воркер начал новый рынок и о лаборатории не помнит.
    this.send({ type: 'lab', on: true });
    if (this.renderer) this.mount();
  }

  private build(): void {
    const canvas = document.createElement('canvas');
    canvas.className = 'lab__canvas';
    canvas.tabIndex = 0;
    canvas.dataset.testid = 'lab-canvas';
    this.stage.prepend(canvas);
    this.canvas = canvas;
    this.renderer = new WebGLRenderer({ canvas, antialias: this.quality !== 'low', alpha: false, stencil: false, powerPreference: 'high-performance' });
    this.scene = new Scene();
    this.s = shared();
    // Шейдеры пишут готовый sRGB: фон тоже должен попасть на экран без пересчёта.
    this.renderer.outputColorSpace = LinearSRGBColorSpace;
    this.paintGround();
    this.orbit = new Orbit(canvas, {
      tap: (x, y, touch) => this.tap(x, y, touch),
      hover: (x, y) => {
        this.mouse = { x, y };
        this.stale = true;
      },
      leave: () => {
        this.mouse = null;
        this.stale = true;
      },
      reset: () => this.orbit?.reset(),
    });
    this.orbit.calm = this.calm;
    this.resize();
  }

  /** Полностью отдаёт видеопамять и сам контекст: браузер держит их ограниченное число. */
  private release(): void {
    this.unmount();
    this.orbit?.dispose();
    this.renderer?.dispose();
    this.renderer?.forceContextLoss();
    this.canvas?.remove();
    this.orbit = null;
    this.renderer = null;
    this.canvas = null;
    this.scene = null;
    this.s = null;
  }

  private mount(): void {
    const { scene, s, orbit } = this;
    if (!scene || !s || !orbit) return;
    this.unmount();
    const spec = this.spec;
    const absent = spec.live && this.market.real;
    this.describe();
    this.canvas?.setAttribute('aria-label', `${spec.name}. ${spec.about}`);
    if (absent) {
      this.say(null, spec.missing ?? '', true);
      return;
    }
    const root = new Group();
    scene.add(root);
    const bin = (this.bin = new Bin());
    s.u.uGrow.value = this.calm ? 1 : 0;
    this.context = {
      market: this.market,
      store: this.store,
      s,
      bin,
      labels: this.labels,
      add: (o: Object3D) => root.add(o),
      narrow: () => (this.orbit?.width ?? 999) < 520,
      calm: this.calm,
      front: 1,
      right: 1,
    };
    this.diagram = spec.make(this.context);
    orbit.setView(this.diagram.view, true);
    this.resize();
    this.settle = 1;
    this.report();
  }

  private unmount(): void {
    this.diagram = null;
    this.context = null;
    this.bin?.dispose();
    this.bin = null;
    this.scene?.clear();
    this.labels.clear();
    this.pinned = this.hoverKey = null;
    this.tipBox.hidden = this.card.hidden = true;
    this.say(null, null);
    // Программы шейдеров и списки отрисовки держатся за старые объекты.
    this.renderer?.renderLists.dispose();
    this.renderer?.clear();
    this.settle = 1;
  }

  // ---------- вкладки и тексты ----------

  private get spec(): Spec {
    return ALL.find((s) => s.id === this.current) as Spec;
  }

  open(id: DiagramId): void {
    if (id === this.current && this.diagram) return;
    this.current = id;
    if (this.renderer) this.mount();
    else this.describe();
  }

  private arrows(e: KeyboardEvent): void {
    const step = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0;
    if (step === 0) return;
    e.preventDefault();
    e.stopPropagation();
    const at = ALL.findIndex((s) => s.id === this.current);
    const next = ALL[(at + step + ALL.length) % ALL.length] as Spec;
    this.open(next.id);
    this.tabs.get(next.id)?.focus();
  }

  private describe(): void {
    const spec = this.spec;
    for (const [id, b] of this.tabs) {
      const on = id === spec.id;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    this.stage.setAttribute('aria-labelledby', `lab-tab-${spec.id}`);
    txt(this.about, spec.about);
    this.formula.hidden = spec.formula === undefined;
    txt(this.formulaText, spec.formula ?? '');
    this.figures();
    this.legend.replaceChildren(
      ...spec.legend
        .filter(([kind]) => kind !== 'you' || this.market.frame?.player !== undefined)
        .map(([kind, text]) => h('li', null, h('i', { class: `lab__swatch lab__swatch--${kind}` }), text)),
    );
    this.legendYou = this.market.frame?.player !== undefined;
    if (!this.visible) return;
    // Высота списка зависит от длины пояснения, поэтому прокручиваем после текста.
    const b = this.tabs.get(spec.id) as HTMLElement;
    const box = b.parentElement as HTMLElement;
    const left = b.offsetLeft - (box.clientWidth - b.offsetWidth) / 2;
    const top = Math.max(b.offsetTop + b.offsetHeight + 36 - box.clientHeight, Math.min(box.scrollTop, b.offsetTop - 36));
    box.scrollTo({ left, top, behavior: this.calm ? 'auto' : 'smooth' });
  }
  private legendYou = false;

  /** Живые числа под формулой. */
  private figures(): void {
    const list = this.diagram?.params?.() ?? [];
    if (this.numbers.childElementCount !== list.length) this.numbers.replaceChildren(...list.map(() => h('div', null, h('dt', null, ''), h('dd', null, ''))));
    list.forEach(([name, value], i) => {
      const row = this.numbers.children[i]!;
      txt(row.firstElementChild!, name);
      txt(row.lastElementChild!, value);
    });
  }

  private say(note: string | null, blank: string | null, replay = false): void {
    this.note.hidden = note === null;
    if (note !== null) txt(this.note, note);
    this.blank.hidden = blank === null;
    if (blank !== null) {
      this.blank.replaceChildren(
        h('p', { class: 'lab__blank-title' }, replay ? 'Для реальной истории этой диаграммы нет' : this.spec.name),
        h('p', null, blank),
        ...(replay ? [h('p', null, 'Попробуй «Карту стратегий», «Город капиталов» или «Поверхность волатильности», «Конус» или «Прогноз GARCH»: они считаются по твоему реплею.')] : []),
      );
    }
    this.labels.el.hidden = blank !== null;
    if (this.canvas) this.canvas.style.visibility = blank !== null ? 'hidden' : '';
    this.resetKey.hidden = blank !== null;
  }

  /** Сообщает, чего ещё не хватает. */
  private report(): void {
    const d = this.diagram;
    if (!d) return;
    this.figures();
    const st = d.status();
    const paused = this.market.frame?.speed === 0;
    const late = this.store.packets === 0 && this.store.frames > 40;
    if (!st) this.say(null, null);
    else {
      const text = paused && this.store.packets === 0 ? 'Рынок на паузе. Запусти его, и данные появятся.' : late && st.blank ? 'Рынок пока не прислал данные для этой диаграммы.' : st.text;
      if (st.blank) this.say(null, text);
      else this.say(text, null);
    }
  }

  // ---------- данные ----------

  frame(f: FrameMsg): void {
    if (!this.visible) return;
    const rich = this.store.push(f);
    this.diagram?.data(f, rich);
    if ((f.player !== undefined) !== this.legendYou) this.describe();
    const now = performance.now();
    if (now - this.statusAt > 250) {
      this.statusAt = now;
      this.report();
      if (this.pinned) this.fillCard(this.pinned);
    }
    this.stale = true;
  }

  // ---------- настройки ----------

  setQuality(q: Quality): void {
    const soft = this.quality === 'low';
    this.quality = q;
    this.governor.set(q);
    // Сглаживание задаётся при создании контекста.
    if (this.renderer && soft !== (q === 'low')) {
      this.release();
      this.build();
      this.mount();
    } else this.resize();
  }

  setCalm(on: boolean): void {
    this.calm = on;
    if (this.orbit) this.orbit.calm = on;
    if (this.context) this.context.calm = on;
  }

  themeChanged(): void {
    if (!this.s) return;
    retheme(this.s);
    this.paintGround();
    this.diagram?.themeChanged();
    if (this.pinned) this.fillCard(this.pinned);
    this.settle = 1;
  }

  private paintGround(): void {
    const bg = this.s?.u.uBg.value;
    if (bg) this.renderer?.setClearColor(new Color().setRGB(bg.x, bg.y, bg.z, LinearSRGBColorSpace), 1);
  }

  private resize(): void {
    const { renderer, orbit, s } = this;
    if (!renderer || !orbit || !s) return;
    const w = Math.max(1, this.stage.clientWidth);
    const hgt = Math.max(1, this.stage.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, TIERS[this.governor.tier]!.maxDpr));
    renderer.setSize(w, hgt, false);
    orbit.resize(w, hgt);
    s.u.uView.value.set(w, hgt);
    this.settle = 1;
  }

  // ---------- указатель ----------

  private ray(clientX: number, clientY: number): Ray | null {
    const { canvas, orbit } = this;
    if (!canvas || !orbit) return null;
    const r = canvas.getBoundingClientRect();
    const x = clientX - r.left;
    const y = clientY - r.top;
    this.ndc.set((x / r.width) * 2 - 1, 1 - (y / r.height) * 2);
    this.caster.setFromCamera(this.ndc, orbit.camera);
    return { o: this.caster.ray.origin, d: this.caster.ray.direction, x, y, camera: orbit.camera, w: r.width, h: r.height };
  }

  private tap(x: number, y: number, touch: boolean): void {
    const r = this.ray(x, y);
    const key = r && this.diagram ? this.diagram.pick(r) : null;
    this.pin(key === this.pinned ? null : key);
    if (touch) {
      this.mouse = null;
      this.stale = true;
    }
  }

  private pin(key: string | null): void {
    this.pinned = key;
    if (key === null) this.card.hidden = true;
    else this.fillCard(key);
    this.diagram?.highlight(this.hoverKey, key);
  }

  private hover(): void {
    this.stale = false;
    const d = this.diagram;
    if (!d) return;
    const m = this.mouse;
    const r = m && !this.orbit?.dragging ? this.ray(m.x, m.y) : null;
    const key = r ? d.pick(r) : null;
    if (key !== this.hoverKey) {
      this.hoverKey = key;
      d.highlight(key, this.pinned);
      if (this.canvas) this.canvas.style.cursor = key ? 'pointer' : 'grab';
    }
    const info = key ? d.tip(key) : null;
    this.tipBox.hidden = !info;
    if (!info || !r) return;
    write(this.tipBox, info);
    const w = this.tipBox.offsetWidth;
    const hgt = this.tipBox.offsetHeight;
    const x = r.x + 16 + w > r.w - 6 ? r.x - 16 - w : r.x + 16;
    const y = Math.min(r.h - hgt - 6, Math.max(6, r.y - hgt / 2));
    this.tipBox.style.transform = `translate(${Math.round(Math.max(6, x))}px,${Math.round(y)}px)`;
  }

  private fillCard(key: string): void {
    const info = this.diagram?.detail(key) ?? this.diagram?.tip(key);
    if (!info) {
      this.pin(null);
      return;
    }
    if (this.card.childElementCount === 0) {
      this.card.append(h('div', { class: 'lab__info' }), h('button', { type: 'button', class: 'lab__close', 'aria-label': 'Закрыть подробности', 'data-testid': 'lab-card-close', onclick: () => this.pin(null) }, icon('close')));
    }
    this.card.hidden = false;
    write(this.card.firstElementChild as HTMLElement, info);
  }

  // ---------- кадр ----------

  private readonly loop = (t: number): void => {
    this.raf = requestAnimationFrame(this.loop);
    const { renderer, orbit, scene, s } = this;
    if (!renderer || !orbit || !scene || !s) return;
    const raw = this.lastT === 0 ? 1 / 60 : (t - this.lastT) / 1000;
    this.lastT = t;
    if (this.governor.sample(raw)) this.resize();
    const dt = Math.min(0.05, raw);
    if (!this.diagram || !this.blank.hidden) {
      if (this.diagram) this.diagram.tick(dt);
      return;
    }
    if (s.u.uGrow.value < 1) {
      s.u.uGrow.value = Math.min(1, s.u.uGrow.value + dt / 0.9);
      this.settle = Math.max(this.settle, 0.1);
    }
    const moved = orbit.update(dt);
    const c0 = this.context;
    if (moved && c0 && (c0.front !== orbit.front || c0.right !== orbit.right)) {
      c0.front = orbit.front;
      c0.right = orbit.right;
      this.diagram.turned?.();
    }
    const changed = this.diagram.tick(dt);
    if (this.stale || moved) this.hover();
    // Ничего не изменилось — кадр не рисуем: в покое лаборатория почти не тратит батарею.
    if (moved || changed) this.settle = Math.max(this.settle, 0.25);
    if (this.settle <= 0 && !this.labels.dirty) return;
    this.settle -= dt;
    const c = orbit.camera;
    this.vp.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse);
    this.labels.update(this.vp, orbit.width, orbit.height, dt);
    renderer.render(scene, c);
    this.drawn++;
  };

  /** Для проверок: память GPU, число отрисовок, FPS. */
  stats(): { fps: number; drawn: number; calls: number; geometries: number; textures: number; programs: number; diagram: DiagramId | null } {
    const i = this.renderer?.info;
    return {
      fps: Math.round(this.governor.fps * 10) / 10,
      drawn: this.drawn,
      calls: i?.render.calls ?? 0,
      geometries: i?.memory.geometries ?? 0,
      textures: i?.memory.textures ?? 0,
      programs: i?.programs?.length ?? 0,
      diagram: this.diagram ? this.current : null,
    };
  }
}

/** Заголовок, пояснение и таблица «имя — значение». Обновляет только то, что изменилось. */
function write(box: HTMLElement, info: Info): void {
  const sig = `${info.key}|${info.rows.length}|${info.text ?? ''}`;
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    box.replaceChildren(
      h('p', { class: 'lab__title' }, info.color ? h('i', { class: 'lab__swatch lab__swatch--dot' }) : null, h('span', null, info.title)),
      ...(info.text ? [h('p', { class: 'lab__text' }, info.text)] : []),
      h('dl', null, ...info.rows.map(([k, v]) => h('div', null, h('dt', null, k), h('dd', null, v)))),
    );
  }
  const dot = box.querySelector<HTMLElement>('.lab__swatch');
  if (dot && info.color) dot.style.background = info.color;
  txt(box.querySelector('.lab__title span') as Element, info.title);
  const dts = box.querySelectorAll('dt');
  const dds = box.querySelectorAll('dd');
  info.rows.forEach(([k, v], i) => {
    if (dts[i]) txt(dts[i], k);
    if (dds[i]) txt(dds[i], v);
  });
}
export type { DiagramId };
