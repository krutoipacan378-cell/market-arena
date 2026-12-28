import type { FromWorker, Incoming, Outgoing, ToWorker } from './protocol';

/** Связь с симуляцией. Интерфейс не трогает рынок напрямую. */
export class SimClient {
  private readonly worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
  /** Номер запуска: растёт на каждый start и stop. */
  private run = 0;
  private readonly listeners = new Set<(m: FromWorker) => void>();

  constructor() {
    this.worker.onmessage = (e: MessageEvent<Incoming>) => {
      if (e.data.run !== this.run) return;
      for (const fn of this.listeners) fn(e.data.msg);
    };
    this.worker.onerror = (e) => {
      for (const fn of this.listeners) fn({ type: 'error', text: e.message || 'Симуляция остановилась' });
    };
  }

  on(fn: (m: FromWorker) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  send(m: ToWorker): void {
    if (m.type === 'start' || m.type === 'stop') this.run++;
    const out: Outgoing = { run: this.run, msg: m };
    this.worker.postMessage(out);
  }

  /** Остановить симуляцию насовсем. */
  dispose(): void {
    this.listeners.clear();
    this.worker.terminate();
  }
}
