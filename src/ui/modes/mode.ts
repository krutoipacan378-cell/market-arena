import type { Backtest, EvolutionState, FrameMsg, PlayerFill, Scenario, Speed, ToWorker } from '../../worker/protocol';
import type { Hotkey } from '../hotkeys';
import type { Market } from '../market';

/** Как запустить рынок «Бога»: с копией без событий и со сценарием. */
export interface GodStart {
  readonly twin?: boolean;
  readonly scenario?: Scenario;
}

/** Что режим может просить у приложения. */
export interface Host {
  readonly market: Market;
  send(m: ToWorker): void;
  say(text: string, tone?: 'info' | 'bad' | 'good'): void;
  setSpeed(v: Speed): void;
  /** Открыть карточку бота со счётом и сделками. */
  openBot(id: number): void;
  /** Перезапустить рынок режима «Бог» с этим seed. */
  restart(seed: string, o?: GodStart): void;
}

/** Панель режима: dock — управление под рукой, detail — подробности. */
export interface ModeView {
  readonly dock: HTMLElement;
  /** Название панели управления. */
  readonly dockName: string;
  readonly detail: HTMLElement;
  /** Название вкладки с подробностями на телефоне. */
  readonly detailName: string;
  /** Свои горячие клавиши режима: попадают и в работу, и в список клавиш. */
  readonly keys?: readonly Hotkey[];
  begin(): void;
  update(f: FrameMsg): void;
  /** Каждый кадр рынка без пропусков: здесь то, что приходит один раз, например письма. */
  onFrame?(f: FrameMsg): void;
  /** Полоса режима под шапкой. */
  readonly board?: HTMLElement;
  onNotice?(text: string): void;
  onBacktest?(r: Backtest): void;
  onEvolution?(s: EvolutionState): void;
  onFills?(fills: readonly PlayerFill[]): void;
  /** Сменилась тема: перерисовать свои холсты. */
  restyle?(): void;
  dispose?(): void;
}
