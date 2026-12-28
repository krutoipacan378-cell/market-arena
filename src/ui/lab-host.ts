import type { FrameMsg, ToWorker } from '../worker/protocol';
import { attr, h, txt } from './dom';
import type { Market } from './market';
import type { Quality } from './store';

/** То, чем интерфейс пользуется в 3D-лаборатории. */
interface LabLike {
  readonly el: HTMLElement;
  show(): void;
  hide(): void;
  frame(f: FrameMsg): void;
  reset(): void;
  setQuality(q: Quality): void;
  setCalm(on: boolean): void;
  themeChanged(): void;
  dispose(): void;
}
type LabCtor = new (market: Market, send: (m: ToWorker) => void) => LabLike;

const loaders = import.meta.glob<{ Lab?: LabCtor }>('../lab/lab.ts');

/** 3D-лаборатория: загружается при первом открытии, закрытая ничего не считает и не рисует. */
export class LabHost {
  readonly el: HTMLElement;
  open = false;
  private lab: LabLike | null = null;
  private loading = false;
  private readonly note = h('p', { class: 'labbox__note', role: 'status' }, '');

  constructor(
    private readonly market: Market,
    private readonly send: (m: ToWorker) => void,
    private readonly look: () => { quality: Quality; calm: boolean },
    private readonly seen: (diagram: string) => void,
  ) {
    this.el = h('div', { class: 'labbox', hidden: true, 'data-testid': 'lab-host' }, this.note);
  }

  show(): void {
    if (this.open) return;
    this.open = true;
    this.el.hidden = false;
    if (this.lab) {
      this.lab.show();
      this.report();
    }
    else void this.load();
  }

  hide(): void {
    if (!this.open) return;
    this.open = false;
    this.el.hidden = true;
    this.lab?.hide();
  }

  private async load(): Promise<void> {
    if (this.loading) return;
    this.loading = true;
    txt(this.note, 'Открываем лабораторию');
    try {
      const Ctor = (await loaders['../lab/lab.ts']?.())?.Lab;
      if (!Ctor) throw new Error('Лаборатория не найдена');
      const lab = new Ctor(this.market, this.send);
      const { quality, calm } = this.look();
      lab.setQuality(quality);
      lab.setCalm(calm);
      this.lab = lab;
      this.el.replaceChildren(lab.el);
      new MutationObserver(() => this.report()).observe(lab.el, { subtree: true, attributeFilter: ['aria-selected'] });
      // Пока грузилось, лабораторию могли закрыть.
      if (this.open) lab.show();
      else lab.hide();
      this.report();
    } catch (e) {
      console.warn('3D-лаборатория недоступна:', e);
      txt(this.note, 'Лаборатория не открылась: этому браузеру не хватает 3D-графики. Остальная игра работает.');
      attr(this.note, 'data-tone', 'down');
    }
    this.loading = false;
  }

  private report(): void {
    const id = this.el.querySelector('[role="tab"][aria-selected="true"]')?.id;
    if (this.open && id) this.seen(id.replace('lab-tab-', ''));
  }

  frame(f: FrameMsg): void {
    if (this.open) this.lab?.frame(f);
  }

  /** Новый рынок. */
  reset(): void {
    this.lab?.reset();
  }

  restyle(p: { quality?: Quality; calm?: boolean; theme?: boolean }): void {
    if (p.quality) this.lab?.setQuality(p.quality);
    if (p.calm !== undefined) this.lab?.setCalm(p.calm);
    if (p.theme) this.lab?.themeChanged();
  }
}
