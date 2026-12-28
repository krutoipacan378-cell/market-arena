import type { FrameMsg, RosterItem, Scale } from '../worker/protocol';
import type { Quality } from './store';

/** То, чем интерфейс пользуется в 3D-сцене. */
export interface SceneLike {
  setRoster(r: readonly RosterItem[]): void;
  setScale(s: Scale): void;
  update(f: FrameMsg): void;
  setSelected(id: number | null): void;
  onPick(cb: (id: number | null) => void): void;
  setInsets(i: { top: number; right: number; bottom: number; left: number }): void;
  setQuality(q: Quality): void;
  stats(): { fps: number; quality: string; drawCalls: number };
  start(): void;
  stop(): void;
  dispose(): void;
  /** Тема сменилась: цвета перечитываются из theme.ts. */
  setTheme?(): void;
}

type SceneCtor = new (canvas: HTMLCanvasElement, o?: { quality?: Quality; reducedMotion?: boolean }) => SceneLike;

// glob, а не import: если файла сцены нет, сборка и игра продолжают работать.
const loaders = import.meta.glob<{ ArenaScene?: SceneCtor }>('../render/scene.ts');

const QUALITY_NAME: Readonly<Record<string, string>> = { high: 'высокое', medium: 'среднее', low: 'низкое' };

/** Держит 3D-сцену и переживает её отсутствие или поломку. */
export class SceneHost {
  scene: SceneLike | null = null;
  failed = false;
  private canvas: HTMLCanvasElement | null = null;
  private roster: readonly RosterItem[] = [];
  private scale: Scale = { price: 100, qty: 1 };
  private insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private turn = 0;
  private paused = false;

  constructor(
    private readonly root: HTMLElement,
    private readonly onPick: (id: number | null) => void,
  ) {}

  async mount(quality: Quality, calm: boolean): Promise<void> {
    const mine = ++this.turn;
    this.scene?.dispose();
    this.scene = null;
    this.canvas?.remove();
    const canvas = document.createElement('canvas');
    canvas.className = 'scene';
    canvas.setAttribute('aria-hidden', 'true');
    this.canvas = canvas;
    this.root.prepend(canvas);
    try {
      const load = loaders['../render/scene.ts'];
      const Ctor = load ? (await load()).ArenaScene : undefined;
      if (mine !== this.turn) return;
      if (!Ctor) throw new Error('Сцена не найдена');
      const scene = new Ctor(canvas, { quality, reducedMotion: calm });
      scene.setScale(this.scale);
      if (this.roster.length > 0) scene.setRoster(this.roster);
      scene.setInsets(this.insets);
      scene.onPick(this.onPick);
      if (!this.paused) scene.start();
      this.scene = scene;
      this.failed = false;
    } catch (e) {
      // Без WebGL игра остаётся полностью рабочей: все данные есть в панелях.
      console.warn('3D-сцена недоступна:', e);
      canvas.remove();
      this.failed = true;
    }
    document.documentElement.classList.toggle('no-scene', this.failed);
  }

  /** Арена не видна (открыта лаборатория): кадры не рисуются. */
  pause(): void {
    this.paused = true;
    this.scene?.stop();
  }

  resume(): void {
    this.paused = false;
    this.scene?.start();
  }

  setTheme(): void {
    this.scene?.setTheme?.();
  }

  /** Тот же рынок, другие стратегии: частицы перелетают в новые секторы. */
  setRoster(roster: readonly RosterItem[]): void {
    this.roster = roster;
    this.scene?.setRoster(roster);
  }

  begin(roster: readonly RosterItem[], scale: Scale): void {
    this.roster = roster;
    this.scale = scale;
    this.scene?.setScale(scale);
    this.scene?.setRoster(roster);
  }

  setInsets(i: { top: number; right: number; bottom: number; left: number }): void {
    this.insets = i;
    this.scene?.setInsets(i);
  }

  describe(): string {
    if (this.failed) return '3D-сцена выключена: браузер её не поддерживает. Игре это не мешает.';
    const s = this.scene?.stats();
    if (!s) return '3D-сцена загружается';
    return `Сейчас ${Math.round(s.fps)} FPS, качество ${QUALITY_NAME[s.quality] ?? s.quality}`;
  }
}
