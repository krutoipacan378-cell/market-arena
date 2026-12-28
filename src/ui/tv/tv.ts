import '../../styles/tv.css';
import type { FrameMsg, NewsItem } from '../../worker/protocol';
import { attr, h, icon, txt } from '../dom';
import { pct, tone } from '../format';
import type { Market } from '../market';
import { CREW, facts, type Facts, fromEvent, fromNews, fromWire, type Phrase, review, type Shot, type Speaker, type Story } from './script';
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

  private speak(p: Phrase): void {
    if (!this.saved.voice || !this.saved.on || !this.shown) return;
    const woman = p.who === 'anchor' || p.who === 'macro';
    if (!speak(p.text, { woman, pitch: woman ? 1.05 : 0.75, rate: 1.15 })) this.voice.title = 'На этом компьютере нет русского голоса';
  }

  private add(make: (f: Facts, turn: number) => Story): void {
    const f = facts(this.market);
    if (!f) return;
    const story = make(f, this.turn++);
    this.queue.push(story);
    this.queue.sort((a, b) => b.weight - a.weight);
    this.queue.length = Math.min(this.queue.length, QUEUE);
    // Срочное обрывает обзор, но не другую новость.
    if (this.story && story.weight > 1 && this.story.weight === 0) this.next();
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
    if (now >= this.freshAt) this.add(review);
  }

  private next(): void {
    this.story = this.queue.shift() ?? null;
    this.step = 0;
    if (!this.story) return;
    txt(this.head, this.story.title);
    attr(this.el, 'data-tone', this.story.tone);
    attr(this.el, 'data-urgent', this.story.weight === 3 ? '1' : null);
    this.say();
  }

  private say(): void {
    const p = this.story?.talk[this.step];
    if (!p) return;
    this.until = performance.now() + Math.min(LONG_MS, Math.max(SHORT_MS, (p.text.length / PACE) * 1000));
    const outside = p.shot === 'field';
    this.pic.inside.style.display = outside ? 'none' : '';
    this.pic.outside.style.display = outside ? '' : 'none';
    this.pic.el.setAttribute('viewBox', FRAMING[p.shot]);
    txt(this.who, `${CREW[p.who].name}, ${CREW[p.who].job}`);
    txt(this.words, p.text);
    for (const [id, x] of Object.entries(this.pic.people)) x.talk((id as Speaker) === p.who);
    this.speak(p);
  }

  private quiet(): void {
    for (const x of Object.values(this.pic.people)) x.talk(false);
  }
}
