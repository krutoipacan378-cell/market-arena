import type { FrameMsg, LabData, LabStrategy } from '../worker/protocol';
import { BookHistory } from './compute';

/** Последнее, что рынок сообщил лаборатории. Переживает переключение вкладок. */
export class LabStore {
  readonly book = new BookHistory();
  pairs: LabData['pairs'] = [];
  ids: readonly string[] = [];
  flow: readonly number[] = [];
  strategies: readonly LabStrategy[] = [];
  /** Доходности стратегий по порядку, с открытия лаборатории: из них считаются корреляции. */
  readonly rets = new Map<string, number[]>();
  /** Сколько раз приходили данные с открытия. */
  packets = 0;
  /** Кадров рынка с открытия: по ним видно, что данных лаборатории не будет вовсе. */
  frames = 0;

  clear(): void {
    this.book.clear();
    this.pairs = [];
    this.ids = [];
    this.flow = [];
    this.strategies = [];
    this.rets.clear();
    this.packets = this.frames = 0;
  }

  push(f: FrameMsg): boolean {
    this.frames++;
    const l = f.lab;
    if (!l) return false;
    this.packets++;
    this.book.push(l.book);
    this.pairs = l.pairs;
    this.ids = l.ids;
    this.flow = l.flow;
    this.strategies = l.strategies;
    for (const s of l.strategies) {
      const h = this.rets.get(s.strategyId) ?? [];
      h.push(s.ret);
      if (h.length > 400) h.shift();
      this.rets.set(s.strategyId, h);
    }
    return true;
  }
}
