import { watchVersion } from './fresh';
import type { Achievement } from '../game/achievements';
import { Profile } from '../game/profile';
import { EVENTS } from '../sim/events/catalog';
import { SCENARIOS } from '../sim/events/scenarios';
import { LEVELS } from '../sim/mixes';
import { CAREER, roundSpec } from '../sim/rounds';
import { SimClient } from '../worker/client';
import type { FromWorker, FrameMsg, HistoryMeta, InitMsg, Level, Mode, NewsItem, Speed, ToWorker } from '../worker/protocol';
import { roundTitle } from './career/goals';
import { type CareerTab, openCareer } from './career/screen';
import { setControls } from '../render/controls';
import { PriceChart } from './chart/price-chart';
import { attr, h, key, txt } from './dom';
import { num } from './format';
import { loadDesk } from './desk/save';
import { DeskScreen } from './desk/screen';
import { type Hotkey, Hotkeys } from './hotkeys';
import { LabHost } from './lab-host';
import { Layout, type PanelSpec } from './layout';
import { Market } from './market';
import { EvolutionMode } from './modes/evolution';
import { GodMode, randomSeed } from './modes/god';
import type { GodStart, Host, ModeView } from './modes/mode';
import { PlayerMode } from './modes/player';
import { ReplayMode } from './modes/replay';
import { NewsDesk } from './news/desk';
import { type FeedHandle, openFeed } from './news/feed';
import { Book } from './panels/book';
import { BotCard } from './panels/bot-card';
import { Leaders } from './panels/leaders';
import { Stage } from './panels/stage';
import { Tape } from './panels/tape';
import { Topbar, type View } from './panels/topbar';
import { SceneHost } from './scene-host';
import { openDebrief } from './screens/debrief';
import { type Sheet, sheet } from './screens/dialog';
import { openKeys } from './screens/keys';
import { openLevels } from './screens/levels';
import { Menu } from './screens/menu';
import { loadHistory, openReplayPick } from './screens/replay-pick';
import { openReplayResult } from './screens/replay-result';
import { openSettings } from './screens/settings';
import { openTutorial } from './screens/tutorial';
import { Sound } from './sound';
import { type Settings, Store } from './store';
import { applyTheme } from './theme';
import { Tv } from './tv/tv';
import { TwinView } from './twin';

type Tab = 'chart' | 'book' | 'tape' | 'leaders' | 'detail';
type Start = Extract<ToWorker, { type: 'start' }>;

const TABS: readonly (readonly [Tab, string])[] = [
  ['chart', 'График'],
  ['book', 'Стакан'],
  ['tape', 'Сделки'],
  ['leaders', 'Лидеры'],
  ['detail', 'Ещё'],
];

/** Связывает рынок, панели, режимы и экраны. */
export class App implements Host {
  readonly market = new Market();
  private readonly store = new Store();
  private readonly profile = new Profile();
  private readonly sound = new Sound();
  private client = new SimClient();
  private readonly scene!: SceneHost;
  private readonly root: HTMLElement;
  private readonly topbar: Topbar;
  private readonly chart: PriceChart;
  private readonly book: Book;
  private readonly tape: Tape;
  private readonly leaders: Leaders;
  private readonly card: BotCard;
  private readonly stage: Stage;
  private readonly menu: Menu;
  private readonly layout: Layout;
  private readonly lab: LabHost;
  private readonly twin: TwinView;
  private readonly news: NewsDesk;
  private readonly tv: Tv;
  private readonly hotkeys = new Hotkeys();
  private readonly dockBox = h('div', { class: 'slot' });
  private readonly detailBox = h('div', { class: 'slot' });
  private feed: FeedHandle | null = null;
  /** Сколько новостей уже видели в ленте. */
  private newsRead = 0;
  private readonly tabs = new Map<Tab, HTMLButtonElement>();
  private readonly sideTabs: HTMLButtonElement[];
  private readonly loading = h('p', { class: 'loading', role: 'status', hidden: true }, 'Готовим рынок');
  private readonly fps = h('p', { class: 'fps num', 'aria-hidden': 'true', hidden: true }, '');
  private readonly visible = new WeakMap<HTMLElement, boolean>();
  private view: ModeView | null = null;
  private inMenu = true;
  private speed: Speed = 1;
  /** Скорость, к которой вернёт пробел. */
  private running: Speed = 1;
  /** Скорость до скрытия вкладки. */
  private parked: Speed | null = null;
  private lastStart: Start = { type: 'start', mode: 'god', seed: '1' };
  private history: HistoryMeta[] = [];
  private dirty = false;
  private fillsSeen = 0;
  private broken: Sheet | null = null;
  /** Рабочее место кванта: у него свой рынок и свой экран, арена под ним стоит. */
  private desk: DeskScreen | null = null;
  private ended = false;

  constructor(mount: HTMLElement) {
    applyTheme(this.store.settings.theme);
    setControls(this.store.settings);
    this.news = new NewsDesk(this.market, () => this.store.settings.calm, (n) => this.openNews(n));
    this.lab = new LabHost(this.market, (m) => this.send(m), () => this.store.settings, (id) => this.praise(this.profile.labTab(id)));
    this.topbar = new Topbar(this.market, {
      view: (v) => this.showView(v),
      news: () => this.openNews(null),
      menu: () => this.goMenu(),
      settings: () => this.settings(),
      speed: (v) => this.setSpeed(v),
    }, this.news.wire);
    const pick = (id: number): void => this.select(id);
    this.chart = new PriceChart(this.market);
    this.twin = new TwinView(this.market, this.chart);
    this.book = new Book(this.market);
    this.tape = new Tape(this.market, pick);
    this.leaders = new Leaders(this.market, pick);
    this.card = new BotCard(this.market, () => this.select(null));
    this.tv = new Tv(this.market, () => this.measure());
    watchVersion(() => this.inMenu && !document.querySelector('dialog[open]'), (text) => this.say(text));
    this.stage = new Stage(this.market, this.lab.el, this.news.toasts, this.tv.el);
    this.menu = new Menu(this.market, {
      desk: () => this.openDesk(),
      player: () => openLevels(this.store, (l) => this.play(l)),
      career: () => this.career(),
      god: () => this.enterGod(),
      evolution: () => this.launch({ type: 'start', mode: 'evolution', seed: randomSeed() }),
      replay: () => this.pickReplay(),
      tutorial: () => this.teach(),
      settings: () => this.settings(),
    });
    const sideTab = (t: 'tape' | 'leaders', label: string): HTMLButtonElement =>
      h('button', { type: 'button', 'data-testid': `side-${t}`, 'data-side': t, onclick: () => this.showSide(t) }, label);
    this.sideTabs = [sideTab('tape', 'Сделки'), sideTab('leaders', 'Лидеры')];
    const nav = h('nav', { class: 'tabs', 'aria-label': 'Панели' });
    for (const [t, label] of TABS) {
      const b = h('button', { type: 'button', 'data-testid': `tab-${t}`, onclick: () => this.showTab(t) }, label);
      this.tabs.set(t, b);
      nav.append(b);
    }
    const sideHead = h('div', { class: 'sidebox__tabs', role: 'group', 'aria-label': 'Сделки или лидеры' }, ...this.sideTabs);
    this.root = h(
      'div',
      { class: 'app', 'data-screen': 'menu', 'data-side': 'tape' },
      this.topbar.el,
      nav,
      this.card.el,
      this.menu.el,
      this.loading,
      this.fps,
      this.news.flash,
    );
    const ownHead = this.chart.el.querySelector<HTMLElement>('.plate-head');
    const panels: readonly PanelSpec[] = [
      { id: 'control', name: 'Управление', body: this.dockBox },
      { id: 'detail', name: 'Подробности', body: this.detailBox },
      { id: 'chart', name: 'График', body: this.twin.el, ...(ownHead ? { ownHead } : {}) },
      { id: 'book', name: 'Стакан', body: this.book.el },
      { id: 'flow', name: 'Сделки и лидеры', body: h('div', { class: 'slot' }, this.tape.el, this.leaders.el), head: sideHead },
    ];
    this.layout = new Layout(this.root, this.stage.el, panels, () => this.measure());
    mount.replaceChildren(this.root);
    this.scene = new SceneHost(mount, (id) => {
      if (!this.inMenu) this.select(id);
    });
    this.bindKeys();
    this.listen();
    this.showTab('chart');
    this.showSide('tape');
    const { quality, calm, sound, fps } = this.store.settings;
    document.documentElement.classList.toggle('calm', calm);
    this.fps.hidden = !fps;
    void this.scene.mount(quality, calm).then(() => this.expose());
    // Браузер разрешает звук только после первого касания.
    if (sound) window.addEventListener('pointerdown', () => this.sound.enable(this.store.settings.sound), { once: true });
    void loadHistory().then((list) => {
      this.history = list;
      this.menu.showReplay(list.length > 0);
    });
    this.wire();
    this.backdrop();
    requestAnimationFrame(this.loop);
  }

  // Связь с воркером

  private wire(): void {
    const c = this.client;
    c.on((m) => {
      if (c === this.client) this.receive(m);
    });
    this.expose();
  }

  private expose(): void {
    if (!import.meta.env.DEV) return;
    const { market, client, scene } = this;
    Object.assign(window, {
      __arena: {
        client,
        scene: scene.scene,
        get frame(): FrameMsg | null {
          return market.frame;
        },
      },
    });
  }

  send(m: ToWorker): void {
    this.client.send(m);
    if (m.type === 'event') {
      const id = EVENTS.find((e) => e.id === m.event.type)?.id;
      if (id) this.praise(this.profile.godEvent(id));
    }
  }

  private praise(got: readonly Achievement[]): void {
    this.stage.praise(got.map((a) => `«${a.name}»`));
  }

  say(text: string, tone: 'info' | 'bad' | 'good' = 'info'): void {
    this.stage.say(text, tone);
  }

  private receive(m: FromWorker): void {
    if (this.desk) return;
    switch (m.type) {
      case 'init':
        this.begin(m);
        break;
      case 'frame':
        this.frame(m);
        break;
      case 'roster':
        this.market.setRoster(m.roster);
        this.scene.begin(m.roster, this.market.fmt.scale);
        break;
      case 'notice':
        if (this.inMenu) break;
        this.stage.say(m.text, m.tone);
        this.view?.onNotice?.(m.text);
        break;
      case 'backtest':
        this.view?.onBacktest?.(m.result);
        break;
      case 'evolution':
        this.view?.onEvolution?.(m.state);
        break;
      case 'debrief':
        if (!this.inMenu) this.showDebrief(m.debrief);
        break;
      case 'replay-end':
        if (!this.inMenu) this.showReplayEnd(m.result);
        break;
      case 'error':
        this.fail(m.text);
        break;
    }
  }

  private showDebrief(d: Extract<FromWorker, { type: 'debrief' }>['debrief']): void {
    this.end();
    const { level = 'easy', round } = this.market.init ?? {};
    const spec = round === undefined ? undefined : roundSpec(round);
    const { fmt } = this.market;
    if (spec) {
      const outcome = this.profile.finishRound(d, null);
      const best = this.profile.best(spec.id);
      const step = CAREER.findIndex((r) => r.id === spec.id);
      const next = step >= 0 && this.profile.passed(spec.id) ? CAREER[step + 1] : undefined;
      const isNew = outcome.best && (best?.tries ?? 0) > 1;
      const record = isNew ? 'Твой лучший результат в этом раунде' : best && d.full && !outcome.best ? `Лучший результат в этом раунде ${fmt.money(best.result, { sign: true })}` : '';
      openDebrief(d, fmt, { title: roundTitle(spec), record, isNew, outcome }, {
        again: () => this.playRound(spec.id),
        ...(next ? { next: () => this.playRound(next.id) } : {}),
        career: () => {
          this.goMenu();
          this.career(spec.kind);
        },
        menu: () => this.goMenu(),
      });
      return;
    }
    const outcome = this.profile.finishRound(d, level);
    const old = this.store.best(level)?.pnl ?? null;
    const isNew = d.full && d.fillCount > 0 && this.store.record(level, Math.round(d.result), d.rank);
    const record = isNew
      ? old === null
        ? 'Первый результат уровня записан. Побей его'
        : 'Новый рекорд уровня'
      : !d.full
        ? 'Раунд закончен досрочно, в рекорды он не идёт'
        : old === null
          ? ''
          : `Рекорд уровня ${fmt.money(old, { sign: true })}`;
    openDebrief(d, fmt, { title: LEVELS[level].name, record, isNew, outcome }, {
      again: () => this.play(level),
      level: () => {
        this.goMenu();
        openLevels(this.store, (l) => this.play(l));
      },
      menu: () => this.goMenu(),
    });
  }

  private showReplayEnd(r: Extract<FromWorker, { type: 'replay-end' }>['result']): void {
    this.end();
    const meta = this.market.init?.history;
    const isNew = r.full && meta !== undefined && r.fillCount > 0 && this.store.recordReplay(meta.file, r.ret);
    const got = this.profile.replay(r.full, r.ret, r.holdRet).map((a) => a.name);
    openReplayResult(r, this.market.fmt, meta, isNew, got, {
      again: () => (meta ? this.startReplay(meta) : this.goMenu()),
      other: () => {
        this.goMenu();
        this.pickReplay();
      },
      menu: () => this.goMenu(),
    });
  }

  private begin(m: InitMsg): void {
    // Новое поколение эволюции: тот же запуск, просто рынок начался заново.
    const sameRun = m.mode === 'evolution' && this.view instanceof EvolutionMode;
    this.market.begin(m);
    this.fillsSeen = 0;
    this.ended = false;
    this.loading.hidden = true;
    this.scene.begin(m.roster, m.scale);
    this.twin.begin(m);
    attr(this.root, 'data-twin', this.twin.on ? '1' : null);
    this.newsRead = 0;
    for (const p of [this.topbar, this.chart, this.book, this.tape, this.leaders, this.stage, this.news, this.lab, this.menu, this.tv]) p.reset();
    this.closeCard();
    if (this.inMenu) {
      if (document.hidden) this.setSpeed(1);
      return;
    }
    if (sameRun) return;
    this.mountMode(m.mode);
    this.view?.begin();
    if (m.mode !== 'player') this.setSpeed(m.mode === 'evolution' ? 20 : 1);
  }

  private mountMode(mode: Mode): void {
    this.view?.dispose?.();
    this.stage.setOverlay(null);
    this.stage.setStrip(null);
    const v: ModeView = mode === 'player' ? new PlayerMode(this) : mode === 'god' ? new GodMode(this) : mode === 'evolution' ? new EvolutionMode() : new ReplayMode(this);
    this.view = v;
    this.dockBox.replaceChildren(v.dock);
    this.detailBox.replaceChildren(v.detail);
    this.hotkeys.set('Режим', v.keys ?? null);
    this.topbar.setBoard(v.board ?? null);
    this.showTv();
    if (v instanceof PlayerMode) this.stage.setOverlay(v.ready);
    if (v instanceof GodMode) this.stage.setStrip(v.strip.el);
    this.layout.rename('control', v.dockName);
    this.layout.rename('detail', v.detailName);
    this.layout.setMode(mode);
    const more = this.tabs.get('detail');
    if (more) txt(more, v.detailName);
    this.root.dataset.mode = mode;
    // В реплее чужих сделок нет: цены исторические.
    this.showSide(mode === 'replay' || mode === 'evolution' ? 'leaders' : 'tape');
    this.showTab(mode === 'evolution' ? 'detail' : 'chart');
  }

  private frame(f: FrameMsg): void {
    this.market.push(f);
    this.twin.push(f);
    if (this.lab.open) this.lab.frame(f);
    else this.scene.scene?.update(f);
    const sky = f.halted ? 'halted' : f.weather.kind;
    if (this.root.dataset.weather !== sky) this.root.dataset.weather = sky;
    if (!this.inMenu) {
      this.view?.onFrame?.(f);
      this.tv.frame(f);
      this.sound.frame(f);
      if (f.news.length > 0) this.onNews(f);
      const { fills } = this.market;
      if (fills.length > this.fillsSeen) {
        const fresh = fills.slice(this.fillsSeen);
        this.fillsSeen = fills.length;
        this.stage.showFills(fresh);
        this.view?.onFills?.(fresh);
        const side = fresh.at(-1)?.side;
        if (side) this.sound.fill(side);
      }
    }
    this.chart.invalidate();
    this.dirty = true;
  }

  private readonly loop = (): void => {
    requestAnimationFrame(this.loop);
    if (this.desk) return;
    if (this.dirty) {
      this.dirty = false;
      if (this.inMenu) {
        if (this.market.frame) this.menu.update(this.market.frame);
      } else this.paint();
    }
    if (!this.inMenu && this.shows(this.chart.el)) {
      this.chart.draw();
      this.twin.draw();
    }
  };

  /** Обновить видимые панели по последнему кадру. */
  private paint(): void {
    const f = this.market.frame;
    if (!f) return;
    this.topbar.update();
    this.view?.update(f);
    this.twin.update();
    this.news.hold(this.stage.asking || (this.tv.on && this.tv.visible));
    if (this.shows(this.book.el)) this.book.update();
    if (this.shows(this.tape.el)) this.tape.update();
    if (this.shows(this.leaders.el)) this.leaders.update();
    if (this.card.id >= 0) this.card.update();
  }

  private shows(el: HTMLElement): boolean {
    return this.visible.get(el) ?? true;
  }

  // Скорость

  setSpeed(v: Speed): void {
    if (this.ended && v !== 0) return;
    if (this.view instanceof PlayerMode) {
      if (v > 1) return;
      if (v > 0 && this.view.waiting) {
        this.view.start();
        return;
      }
    }
    this.speed = v;
    if (document.hidden) {
      this.parked = v;
      this.send({ type: 'speed', value: 0 });
    } else this.send({ type: 'speed', value: v });
    this.topbar.showSpeed(v);
    attr(this.root, 'data-paused', v === 0 ? '1' : null);
  }

  private end(): void {
    this.ended = true;
    this.speed = 0;
    this.send({ type: 'speed', value: 0 });
    this.topbar.showSpeed(0);
    this.sound.silence();
    this.closeCard();
    this.paint();
  }

  private togglePause(): void {
    if (this.speed > 0) {
      this.running = this.speed;
      this.setSpeed(0);
    } else this.setSpeed(this.running);
  }

  // Режимы

  private start(m: Start): void {
    this.lastStart = m;
    this.loading.hidden = this.inMenu;
    this.send(m);
  }

  private launch(m: Start): void {
    this.leaveMenu();
    this.start(m);
  }

  private leaveMenu(): void {
    if (this.inMenu) history.pushState({ game: true }, '');
    this.inMenu = false;
    this.ended = false;
    this.speed = 1;
    this.running = 1;
    this.view?.dispose?.();
    this.view = null;
    this.clearMode();
    this.root.dataset.screen = 'game';
    this.measure();
  }

  /** Работает ли сейчас именно рынок «Бога», а не остатки прошлого режима. */
  private get godReady(): boolean {
    const init = this.market.init;
    const last = this.lastStart;
    return !this.ended && last.mode === 'god' && !last.twin && !last.scenario && init?.mode === 'god' && init.seed === this.lastStart.seed;
  }

  /** Рынок за меню становится рынком режима «Бог» без перезапуска. */
  private enterGod(): void {
    const ready = this.godReady;
    this.leaveMenu();
    if (!ready) {
      this.start({ type: 'start', mode: 'god', seed: randomSeed() });
      return;
    }
    this.mountMode('god');
    this.view?.begin();
    this.setSpeed(1);
  }

  restart(seed: string, o: GodStart = {}): void {
    if (o.scenario && !SCENARIOS.some((x) => x.id === o.scenario?.id) && o.scenario.steps.length > 0) this.praise(this.profile.ownScenario());
    this.start({ type: 'start', mode: 'god', seed, ...(o.twin ? { twin: true } : {}), ...(o.scenario ? { scenario: o.scenario } : {}) });
  }

  private clearMode(): void {
    this.dockBox.replaceChildren();
    this.detailBox.replaceChildren();
    this.stage.setOverlay(null);
    this.stage.setStrip(null);
    this.topbar.setBoard(null);
    this.showTv();
    this.hotkeys.set('Режим', null);
  }

  private play(level: Level): void {
    this.launch({ type: 'start', mode: 'player', seed: randomSeed(), level });
  }

  /** Карьера, босс или испытание дня. У испытания рынок один на всех, у остальных каждый раз новый. */
  private playRound(id: string): void {
    this.launch({ type: 'start', mode: 'player', seed: roundSpec(id)?.seed ?? randomSeed(), level: 'normal', round: id });
  }

  private career(tab: CareerTab = 'career'): void {
    openCareer(this.profile, (id) => this.playRound(id), tab);
  }

  private pickReplay(): void {
    openReplayPick(this.history, this.store, (m) => this.startReplay(m));
  }

  private startReplay(m: HistoryMeta): void {
    this.launch({ type: 'start', mode: 'replay', seed: randomSeed(), url: new URL(`data/${m.file}`, document.baseURI).href });
  }

  private teach(): void {
    openTutorial({ play: () => this.play('easy'), closed: () => this.store.markTaught() });
  }

  // Деск

  private openDesk(): void {
    if (this.desk) return;
    history.pushState({ game: true }, '');
    this.send({ type: 'stop' });
    this.market.init = null;
    this.scene.pause();
    this.root.hidden = true;
    this.desk = new DeskScreen({ sound: this.sound, exit: () => this.closeDesk(), settings: () => this.settings() });
    this.root.after(this.desk.el);
    this.desk.start();
  }

  private closeDesk(): void {
    if (!this.desk) return;
    this.desk.dispose();
    this.desk = null;
    this.root.hidden = false;
    this.scene.resume();
    if ((history.state as { game?: boolean } | null)?.game) history.replaceState(null, '');
    this.backdrop();
    this.measure();
  }

  private goMenu(): void {
    // Кнопка «Меню» и «назад» в браузере ведут в одно место.
    this.toMenu();
    if ((history.state as { game?: boolean } | null)?.game) history.replaceState(null, '');
  }

  private toMenu(): void {
    if (this.inMenu) return;
    this.showView('arena');
    this.inMenu = true;
    this.view?.dispose?.();
    this.view = null;
    this.clearMode();
    this.stage.reset();
    this.news.reset();
    this.closeCard();
    this.root.dataset.screen = 'menu';
    delete this.root.dataset.mode;
    this.sound.silence();
    this.backdrop();
    this.measure();
  }

  /** Живой рынок за меню. */
  private backdrop(): void {
    const best = this.store.best('hard') ?? this.store.best('normal') ?? this.store.best('easy');
    const { days } = loadDesk();
    this.menu.showDesk(days.length, days.reduce((s, d) => s + d.pnl, 0));
    this.menu.showCareer(this.profile.careerDone, CAREER.length);
    this.menu.showRecord(best ? `Твой рекорд ${num(best.pnl / 100, 2, true)} $` : '');
    if (this.godReady) this.setSpeed(1);
    else this.start({ type: 'start', mode: 'god', seed: randomSeed() });
    this.ended = false;
    this.speed = 1;
  }

  private settings(): void {
    openSettings(this.store, () => this.scene.describe(), {
      change: (p) => this.restyle(p),
      keys: () => openKeys(this.desk ? this.desk.hotkeys : this.hotkeys),
      resetLayout: !this.inMenu && innerWidth >= 1024 ? () => this.layout.reset() : undefined,
    });
  }

  private restyle(p: Partial<Settings>): void {
    if (p.quality) this.scene.scene?.setQuality(p.quality);
    if (p.sound !== undefined) this.sound.enable(p.sound);
    setControls(this.store.settings);
    if (p.fps !== undefined) this.fps.hidden = !p.fps;
    if (p.calm !== undefined) {
      document.documentElement.classList.toggle('calm', p.calm);
      void this.scene.mount(this.store.settings.quality, p.calm).then(() => {
        if (this.lab.open || this.desk) this.scene.pause();
        this.expose();
      });
    }
    if (p.theme) {
      applyTheme(p.theme);
      this.scene.setTheme();
      this.chart.invalidate();
      this.twin.invalidate();
      this.view?.restyle?.();
      this.desk?.restyle();
      this.dirty = true;
    }
    this.lab.restyle({ ...(p.quality ? { quality: p.quality } : {}), ...(p.calm === undefined ? {} : { calm: p.calm }), theme: p.theme !== undefined });
  }

  // Арена или лаборатория

  /** Телевизор стоит в углу арены «Бога»: лабораторию он бы закрыл. */
  private showTv(): void {
    this.tv.show(this.view instanceof GodMode && !this.lab.open);
  }

  private showView(v: View): void {
    if (this.inMenu || (v === 'lab') === this.lab.open) return;
    this.root.dataset.view = v;
    this.topbar.showView(v);
    if (v === 'lab') {
      this.closeCard();
      this.scene.pause();
      this.lab.show();
    } else {
      this.lab.hide();
      this.scene.resume();
    }
    this.showTv();
    this.measure();
  }

  // Новости

  private onNews(f: FrameMsg): void {
    this.news.push(f.news);
    this.tv.news(f.news);
    for (const n of f.news) {
      this.stage.dropHeadline(n.headline);
      if (this.view instanceof GodMode) this.view.onNews(n.headline);
      if (n.importance === 3) this.sound.alert();
    }
    if (this.feed) {
      this.feed.refresh();
      this.newsRead = this.market.news.length;
    }
    this.topbar.showUnread(this.market.news.length - this.newsRead);
  }

  private openNews(focus: NewsItem | null): void {
    if (this.feed || this.market.real) return;
    this.newsRead = this.market.news.length;
    this.topbar.showUnread(0);
    this.feed = openFeed(this.market, focus, {
      closed: () => (this.feed = null),
      go: (n) => {
        // На телефоне лаборатория закрывает график, на большом экране они видны рядом.
        if (innerWidth < 1024) this.showView('arena');
        this.showTab('chart');
        this.layout.open('chart');
        this.chart.focusTime(n.time, n.id);
      },
    });
  }

  private fail(text: string): void {
    this.loading.hidden = true;
    if (this.broken) return;
    const s = sheet({ id: 'error', title: 'Рынок остановился', locked: true });
    this.broken = s;
    const retry = (fn: () => void) => (): void => {
      s.close();
      this.broken = null;
      this.client.send({ type: 'stop' });
      this.client = new SimClient();
      this.wire();
      fn();
    };
    s.body.append(h('p', null, 'В симуляции случилась ошибка. Рекорды и настройки на месте.'), h('p', { class: 'card__hint' }, text));
    s.el.append(
      h(
        'footer',
        { class: 'sheet__foot' },
        key('Перезапустить', { id: 'error-restart', kind: 'primary', onclick: retry(() => this.start(this.lastStart)) }),
        key('В меню', {
          id: 'error-menu',
          onclick: retry(() => {
            this.market.init = null;
            if (this.inMenu) this.backdrop();
            else this.goMenu();
          }),
        }),
      ),
    );
  }

  // Панели

  openBot(id: number): void {
    this.select(id);
  }

  private select(id: number | null): void {
    if (id === null || !this.market.names.has(id)) {
      this.closeCard();
      this.send({ type: 'select', id: null });
      return;
    }
    this.card.open(id);
    this.scene.scene?.setSelected(id);
    this.send({ type: 'select', id });
  }

  private closeCard(): void {
    this.card.close();
    this.scene.scene?.setSelected(null);
  }

  private showTab(t: Tab): void {
    this.root.dataset.tab = t;
    for (const [k, b] of this.tabs) attr(b, 'aria-pressed', String(k === t));
    this.measure();
    this.dirty = true;
    this.chart.invalidate();
  }

  private showSide(t: 'tape' | 'leaders'): void {
    this.root.dataset.side = t;
    for (const b of this.sideTabs) attr(b, 'aria-pressed', String(b.dataset.side === t));
    this.measure();
    this.dirty = true;
  }

  /** Что видно, сколько места осталось сцене и сколько карточек новостей в неё влезет. */
  private measure(): void {
    // Раскладка зовёт нас ещё до того, как собрана сцена.
    if (!this.scene || this.desk) return;
    for (const el of [this.chart.el, this.book.el, this.tape.el, this.leaders.el]) this.visible.set(el, el.offsetHeight > 0);
    const w = innerWidth;
    const H = innerHeight;
    if (!this.inMenu) {
      const r = this.stage.el.getBoundingClientRect();
      if (r.width === 0) return;
      if (!this.lab.open) this.scene.setInsets({ top: r.top, right: w - r.right, bottom: H - r.bottom, left: r.left + this.tv.shade });
      const css = this.root.style;
      css.setProperty('--stage-top', `${Math.round(r.top)}px`);
      css.setProperty('--stage-right', `${Math.round(w - r.right)}px`);
      css.setProperty('--stage-h', `${Math.round(r.height)}px`);
      this.news.setRoom(this.toastRoom(r.height));
      return;
    }
    const m = this.menu.column.getBoundingClientRect();
    const floor = this.menu.floor.getBoundingClientRect();
    // На телефоне цена стоит над сценой, на большом экране под ней.
    if (w >= 900) this.scene.setInsets({ top: 0, right: 0, bottom: Math.max(0, H - floor.top), left: m.right });
    else if (w > H) this.scene.setInsets({ top: floor.bottom, right: 0, bottom: 0, left: m.right });
    else this.scene.setInsets({ top: floor.bottom, right: 0, bottom: Math.max(0, H - m.top), left: 0 });
  }

  private toastRoom(height: number): number {
    if (innerWidth >= 1024) return Math.max(1, Math.min(this.lab.open ? 1 : 3, Math.floor((height - 110) / 78)));
    if (this.lab.open) return 0;
    // На низком экране сцены нет, карточка ложится на панель: только на график, где под ней нет кнопок и заявок.
    if (innerHeight <= 700) return this.root.dataset.tab === 'chart' ? 1 : 0;
    return Math.max(1, Math.min(2, Math.floor((height - 56) / 52)));
  }

  // Клавиши, вкладка браузера, размер окна

  private listen(): void {
    const watch = new ResizeObserver(() => this.measure());
    watch.observe(this.stage.el);
    watch.observe(this.menu.column);
    watch.observe(this.menu.floor);
    window.addEventListener('resize', () => this.measure());
    window.addEventListener('popstate', () => {
      for (const d of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) {
        d.close();
        d.remove();
      }
      if (this.desk) this.closeDesk();
      else this.toMenu();
    });
    document.addEventListener('visibilitychange', () => this.onVisibility());
    // После щелчка мышью кнопка не держит фокус, иначе Enter нажал бы её ещё раз.
    this.root.addEventListener('click', (e) => {
      if (e.detail > 0) (e.target as Element).closest('button')?.blur();
    });
    window.addEventListener('keydown', (e) => this.onKey(e));
    setInterval(() => {
      if (!this.fps.hidden) txt(this.fps, `${Math.round(this.scene.scene?.stats().fps ?? 0)} FPS`);
    }, 500);
  }

  private onVisibility(): void {
    if (this.desk) return;
    if (document.hidden) {
      if (this.parked !== null || this.speed === 0) return;
      this.parked = this.speed;
      this.send({ type: 'speed', value: 0 });
      this.sound.silence();
    } else if (this.parked !== null) {
      const v = this.parked;
      this.parked = null;
      if (!this.ended) this.send({ type: 'speed', value: v });
    }
  }

  /** Общие клавиши. Клавиши режима добавляет сам режим и перехватывает их первым. */
  private bindKeys(): void {
    const speed = (code: string, v: Speed): Hotkey => ({ codes: [code], keys: code.slice(-1), what: `Скорость x${v}`, run: () => this.setSpeed(v) });
    this.hotkeys.set('Игра', [
      { codes: ['Space'], keys: 'Пробел', what: 'Пауза и продолжение', run: () => this.togglePause() },
      speed('Digit1', 1),
      speed('Digit2', 5),
      speed('Digit3', 20),
      { codes: ['KeyN'], keys: 'N', what: 'Лента новостей', when: () => !this.market.real, run: () => this.openNews(null) },
      { codes: ['KeyL'], keys: 'L', what: '3D-лаборатория и обратно', run: () => this.showView(this.lab.open ? 'arena' : 'lab') },
      { codes: ['?', 'Slash'], keys: '?', what: 'Этот список', run: () => openKeys(this.hotkeys) },
    ]);
  }

  private onKey(e: KeyboardEvent): void {
    if (this.desk || this.inMenu || e.ctrlKey || e.metaKey || e.altKey || document.querySelector('dialog[open]')) return;
    const t = e.target;
    if (t instanceof HTMLInputElement && t.type !== 'range' && t.type !== 'checkbox') {
      if (e.code === 'Escape') t.blur();
      else if ((e.code === 'Enter' || e.code === 'NumpadEnter') && !t.form && t.type === 'text') {
        t.blur();
        this.hotkeys.handle(e);
      }
      return;
    }
    if (t instanceof HTMLSelectElement) return;
    // Кнопку в фокусе нажимает сам браузер.
    if ((t instanceof HTMLButtonElement || (t instanceof HTMLInputElement && t.type === 'checkbox')) && (e.code === 'Enter' || e.code === 'Space')) return;
    if (e.code === 'Escape' && this.card.id >= 0) {
      this.select(null);
      return;
    }
    if (this.hotkeys.handle(e)) e.preventDefault();
  }
}
