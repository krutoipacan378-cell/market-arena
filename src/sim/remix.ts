import { isFund } from '../bots/quant-watch';
import type { BotDesk, BotSpec } from './bot-desk';
import { buildPopulation, type Mix } from './population';

/** Ползунки долей: боты меняют стратегию, их счета и число ботов остаются прежними. */
export class Remix {
  private readonly origin = new Map<number, { spec: BotSpec; name: string }>();
  private readonly named = new Map<string, number>();
  private turn = 0;
  /** Стратегии именных счетов: они уже занимают свои места в долях. */
  private readonly kept: string[] = [];

  constructor(
    private readonly desk: BotDesk,
    private readonly seed: string,
    /** Счета, за которыми стоят люди из переписки: их не трогаем. */
    named: ReadonlySet<number> = new Set(),
  ) {
    for (const s of desk.slots) {
      if (s.def.id === 'newbie' || isFund(s.def.id)) continue;
      this.named.set(s.def.id, (this.named.get(s.def.id) ?? 0) + 1);
      if (named.has(s.id)) this.kept.push(s.def.id);
      else this.origin.set(s.id, { spec: { strategyId: s.def.id, params: s.params }, name: s.name });
    }
  }

  /** Сколько ботов сменили стратегию. */
  apply(mix: Mix): number {
    const slots = this.desk.slots.filter((s) => this.origin.has(s.id));
    if (!Object.values(mix).some((v) => v > 0)) return 0;
    const wanted = buildPopulation(mix, `${this.seed}:mix:${this.turn++}`, slots.length + this.kept.length);
    for (const id of this.kept) {
      const i = wanted.findIndex((w) => w.strategyId === id);
      wanted.splice(i < 0 ? wanted.length - 1 : i, 1);
    }
    const need = new Map<string, BotSpec[]>();
    for (const w of wanted) need.set(w.strategyId, [...(need.get(w.strategyId) ?? []), w]);
    // Кто уже на своём месте, тот остаётся; первыми места занимают «родные» боты стратегии.
    const native = (id: number, strategyId: string): boolean => this.origin.get(id)?.spec.strategyId === strategyId;
    const moving: number[] = [];
    for (const s of [...slots].sort((a, b) => Number(native(b.id, b.def.id)) - Number(native(a.id, a.def.id)) || a.id - b.id)) {
      if (!need.get(s.def.id)?.pop()) moving.push(s.id);
    }
    const rest: number[] = [];
    for (const id of moving) {
      const home = this.origin.get(id);
      if (home && need.get(home.spec.strategyId)?.pop()) this.desk.convert(id, home.spec, home.name);
      else rest.push(id);
    }
    const open = [...need.values()].flat();
    rest.forEach((id, i) => {
      const spec = open[i];
      if (!spec) return;
      const n = (this.named.get(spec.strategyId) ?? 0) + 1;
      this.named.set(spec.strategyId, n);
      this.desk.convert(id, spec, `${this.desk.nameOf(spec.strategyId)} ${n}`);
    });
    return moving.length;
  }
}
