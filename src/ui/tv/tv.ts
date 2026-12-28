import '../../styles/tv.css';
import type { FrameMsg, NewsItem } from '../../worker/protocol';
import { AiError } from '../ai/client';
import { ai } from '../ai/config';
import { direct } from '../ai/director';
import { attr, h, icon, txt } from '../dom';
import { pct, tone } from '../format';
import type { Market } from '../market';
import { CREW, facts, type Facts, fromEvent, fromNews, fromWire, live, type Phrase, review, type Shot, type Speaker, type Story } from './script';
import { canSpeak, hush, speak } from '../voice';
import { studio, WALL } from './studio';

const KEY = 'market-arena:tv';
/** Знаков в секунду, с которыми читают вслух, и границы одной реплики. */
const PACE = 16;
const SHORT_MS = 2600;
const LONG_MS = 11_000;
const QUEUE = 3;
/** Пауза между сюжетами, когда новостей нет. */
const IDLE_MS = 7000;
/** Как часто можно просить у ИИ продолжение эфира: обычно и когда случилось важное. */
const CALM_MS = 60_000;
const HOT_MS = 15_000;
const MEMORY = 10;
/** Наезды камеры: какая часть студии видна. */
const FRAMING: Readonly<Record<Shot, string>> = { wide: '0 0 320 180', anchor: '6 42 176 99', panel: '158 52 160 90', field: '0 0 320 180' };

interface Saved {
  on: boolean;
  voice: boolean;
}
function load(): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null;
    return { on: v?.on !== false, voice: v?.voice === true };
  } catch {
    return { on: true, voice: false };
  }
}

/** Телевизор в углу сцены: ведущая, репортёр и аналитики рассказывают о том, что на самом деле случилось на рынке. */
export class Tv {
  readonly el: HTMLElement;
  private readonly saved = load();
  private readonly pic = studio();
  private readonly live = h('span', { class: 'tv__live' }, 'Прямой эфир');
  private readonly head = h('b', { 'data-testid': 'tv-title' }, ' ');
  private readonly who = h('span', { class: 'tv__who' }, ' ');
  private readonly words = h('p', { class: 'tv__words', 'data-testid': 'tv-words' }, ' ');
  private readonly tape = h('p', { class: 'tv__tape num' }, ' ');
  private readonly power: HTMLButtonElement;
  private readonly voice: HTMLButtonElement;
  private queue: Story[] = [];
  private story: Story | null = null;
  private step = 0;
  private until = 0;
  private turn = 0;
  private freshAt = 0;
  private drawnAt = 0;
  private shown = false;
  /** Эфир пишет ИИ: о чём ещё не рассказали, что уже прозвучало и идёт ли запрос. */
  private fresh: string[] = [];
  private said: string[] = [];
  private hot = false;
  private desk: AbortController | null = null;
  private askAt = 0;
  private misses = 0;

  constructor(
    private readonly market: Market,
    /** Включили или выключили: карточки новостей нужны, только когда телевизора нет. */
    private readonly onSwitch: () => void,
  ) {
    this.power = h('button', { type: 'button', class: 'tv__key', 'data-testid': 'tv-power', onclick: () => this.toggle() }, icon('down'));
    this.voice = h('button', { type: 'button', class: 'tv__key tv__voice', 'data-testid': 'tv-voice', onclick: () => this.sayAloud() }, 'Голос');
    this.voice.hidden = !canSpeak();
    this.el = h(
      'section',
      { class: 'tv', 'aria-label': 'Телеканал «Аркадия 24»', 'data-testid': 'tv' },
      h('header', { class: 'tv__top' }, h('span', { class: 'tv__logo' }, 'Аркадия 24'), this.live, this.voice, this.power),
      h('div', { class: 'tv__screen' }, this.pic.el, h('div', { class: 'tv__band' }, this.head, this.who)),
      this.words,
      this.tape,
    );
    this.look();
    this.el.hidden = true;
    ai.watch(() => this.reset());
    window.setInterval(() => this.tick(), 200);
  }

  get on(): boolean {
    return this.saved.on;
  }

  get visible(): boolean {
    return this.shown && innerWidth >= 1024;
  }

  /** На сколько телевизор сдвигает арену вправо, px. */
  get shade(): number {
    return this.visible && this.on ? this.el.offsetWidth / 2 : 0;
  }

  /** Новый рынок: новый эфир. */
  reset(): void {
    this.queue = [];
    this.story = null;
    this.until = 0;
    this.turn = 0;
    this.desk?.abort();
    this.desk = null;
    this.fresh = [];
    this.said = [];
    this.hot = false;
    this.askAt = 0;
    this.misses = 0;
    this.hush();
    txt(this.head, 'Эфир начинается');
    txt(this.words, ' ');
    txt(this.who, ' ');
  }

  show(on: boolean): void {
    this.shown = on;
    this.el.hidden = !on;
    if (!on) this.hush();
  }

  private save(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.saved));
    } catch {
      // Без хранилища выбор живёт до закрытия вкладки.
    }
    this.look();
  }

  private look(): void {
    const { on, voice } = this.saved;
    attr(this.el, 'data-off', on ? null : '1');
    attr(this.power, 'aria-expanded', String(on));
    attr(this.power, 'aria-label', on ? 'Свернуть телевизор' : 'Включить телевизор');
    attr(this.voice, 'aria-pressed', String(voice));
    this.voice.title = voice ? 'Выключить голос' : 'Читать новости вслух голосом этого компьютера';
  }

  private toggle(): void {
    this.saved.on = !this.saved.on;
    this.save();
    if (!this.saved.on) this.hush();
    this.onSwitch();
  }

  private sayAloud(): void {
    this.saved.voice = !this.saved.voice;
    this.save();
    if (!this.saved.voice) this.hush();
  }

  private hush(): void {
    hush(false);
  }

  private speak(p: Phrase, text: string): void {
    if (!this.saved.voice || !this.saved.on || !this.shown) return;
    const woman = p.who === 'anchor' || p.who === 'macro';
    if (!speak(text, { woman, pitch: woman ? 1.05 : 0.75, rate: 1.15 })) this.voice.title = 'На этом компьютере нет русского голоса';
  }

  private add(make: (f: Facts, turn: number) => Story): void {
    const f = facts(this.market);
    if (!f) return;
    let story = make(f, this.turn++);
    if (ai.config) {
      // Заголовок ведущая читает сразу, а разговор в студии пишет ИИ.
      if (story.weight === 0) return;
      const lead = story.talk[0];
      this.fresh.push(lead ? lead.text : story.title);
      this.fresh = this.fresh.slice(-6);
      if (!lead) return;
      if (story.weight > 1) {
        this.hot = true;
        // Написанное до этой новости уже устарело.
        this.queue = this.queue.filter((x) => x.weight > 0);
      }
      story = { ...story, talk: [lead] };
    }
    this.queue.push(story);
    this.queue.sort((a, b) => b.weight - a.weight);
    this.queue.length = Math.min(this.queue.length, QUEUE);
    // Срочное обрывает обзор, но не другую новость.
    if (this.story && story.weight > 1 && this.story.weight === 0) this.next();
  }

  /** Попросить у ИИ следующие сюжеты, пока не кончились прошлые. */
  private async order(): Promise<void> {
    const c = ai.config;
    const f = facts(this.market);
    const now = performance.now();
    if (!c || !f || this.desk || now < this.askAt) return;
    const desk = new AbortController();
    this.desk = desk;
    const { fresh } = this;
    this.fresh = [];
    this.hot = false;
    try {
      const show = await direct(c, this.market, f, fresh, this.said, desk.signal);
      if (desk.signal.aborted) return;
      // Пока ИИ писал, случилось важное: он сочинял про вчерашний день.
      if (!this.hot) this.queue.push(...show);
      this.misses = 0;
    } catch (e) {
      if (desk.signal.aborted) return;
      this.misses++;
      this.fresh = [...fresh, ...this.fresh].slice(-6);
      if (!this.story) {
        txt(this.head, 'Студия ждёт сценарий');
        txt(this.who, ' ');
        txt(this.words, e instanceof AiError ? e.message : 'ИИ не ответил.');
      }
    }
    this.desk = null;
    this.askAt = now + CALM_MS * 2 ** Math.min(4, this.misses);
  }

  news(list: readonly NewsItem[]): void {
    for (const n of list) this.add((f, t) => fromNews(n, f, t));
  }

  frame(f: FrameMsg): void {
    if (!this.shown) return;
    // Новость о событии расскажет о нём сама.
    if (f.news.length === 0) for (const e of f.started) this.add((x, t) => fromEvent(e, x, t));
    for (const m of f.mail ?? []) if (m.with === 'wire') this.add((x, t) => fromWire(m.text, x, t));
    if (!this.on) return;
    const now = performance.now();
    if (now - this.drawnAt < 500) return;
    this.drawnAt = now;
    this.wall();
    const rain = f.weather.kind === 'storm' ? '' : 'none';
    if (this.pic.rain.style.display !== rain) this.pic.rain.style.display = rain;
    attr(this.el, 'data-weather', f.weather.kind);
    const x = facts(this.market);
    if (!x) return;
    txt(this.tape, `AVR ${this.market.fmt.price(f.last)}  ${pct(x.day, 2)} со старта  ${x.leader ? `лидер ${x.leader.firm}` : ''}`);
    attr(this.tape, 'data-tone', tone(Math.round(x.day * 1e4)));
  }

  /** Линия на экране студии: последние две минуты настоящей цены. */
  private wall(): void {
    const bars = this.market.bars.slice(-120);
    if (bars.length < 2) return;
    let lo = Infinity;
    let hi = -Infinity;
    for (const b of bars) {
      lo = Math.min(lo, b.close);
      hi = Math.max(hi, b.close);
    }
    const k = (WALL.h - 14) / Math.max(1, hi - lo);
    const pts = bars.map((b, i) => `${(WALL.x + (WALL.w * i) / (bars.length - 1)).toFixed(1)},${(WALL.y + WALL.h - 7 - (b.close - lo) * k).toFixed(1)}`).join(' ');
    const color = (bars.at(-1)?.close ?? 0) >= (bars[0]?.close ?? 0) ? 'var(--up)' : 'var(--down)';
    this.pic.line.setAttribute('points', pts);
    this.pic.line.style.stroke = color;
    this.pic.area.setAttribute('points', `${WALL.x},${WALL.y + WALL.h} ${pts} ${WALL.x + WALL.w},${WALL.y + WALL.h}`);
    this.pic.area.style.fill = color;
  }

  private tick(): void {
    if (!this.on || !this.shown || document.hidden || !this.market.frame) return;
    const now = performance.now();
    if (this.market.frame.speed === 0) {
      // Рынок на паузе: реплика договаривается, новых не начинаем.
      if (now >= this.until) this.quiet();
      return;
    }
    if (ai.config) {
      if (this.hot && this.misses === 0) this.askAt = Math.min(this.askAt, now + HOT_MS);
      if (this.queue.length === 0) void this.order();
    }
    if (now < this.until) return;
    if (this.story && this.step + 1 < this.story.talk.length) {
      this.step++;
      this.say();
      return;
    }
    if (this.queue.length > 0) {
      this.next();
      return;
    }
    if (this.story) {
      this.story = null;
      this.quiet();
      this.freshAt = now + IDLE_MS;
    }
    if (now >= this.freshAt && !ai.config) this.add(review);
  }

  private next(): void {
    this.story = this.queue.shift() ?? null;
    this.step = 0;
    if (!this.story) return;
    const f = facts(this.market);
    txt(this.head, (f && live(this.story.title, f)) ?? this.story.title);
    attr(this.el, 'data-tone', this.story.tone);
    attr(this.el, 'data-urgent', this.story.weight === 3 ? '1' : null);
    this.say();
  }

  private say(): void {
    const p = this.story?.talk[this.step];
    if (!p) return;
    const f = facts(this.market);
    // Цифры в реплике подставляются в ту секунду, когда она звучит.
    const text = (f && live(p.text, f)) ?? p.text;
    this.said = [...this.said, `${CREW[p.who].name}: ${text}`].slice(-MEMORY);
    this.until = performance.now() + Math.min(LONG_MS, Math.max(SHORT_MS, (text.length / PACE) * 1000));
    const outside = p.shot === 'field';
    this.pic.inside.style.display = outside ? 'none' : '';
    this.pic.outside.style.display = outside ? '' : 'none';
    this.pic.el.setAttribute('viewBox', FRAMING[p.shot]);
    txt(this.who, `${CREW[p.who].name}, ${CREW[p.who].job}`);
    txt(this.words, text);
    for (const [id, x] of Object.entries(this.pic.people)) x.talk((id as Speaker) === p.who);
    this.speak(p, text);
  }

  private quiet(): void {
    for (const x of Object.values(this.pic.people)) x.talk(false);
  }
}
