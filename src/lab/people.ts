import { hueKey } from '../render/layout';
import { rgbOf, tone, type Rgb } from '../render/colors';
import type { Market } from '../ui/market';
import { look } from '../ui/theme';

export interface Group {
  readonly id: string;
  readonly name: string;
  readonly rgb: Rgb;
  /** Номера ботов в порядке roster. */
  readonly bots: readonly number[];
}

/** Боты рынка, разложенные по стратегиям. Порядок по оттенку, как на циферблате арены. */
export class People {
  ids: number[] = [];
  groups: Group[] = [];
  groupOf = new Uint16Array(0);
  readonly index = new Map<number, number>();
  private readonly kinds: string[] = [];

  constructor(private readonly market: Market) {
    this.refresh();
  }

  /** true, если состав сменился: новый рынок или боты поменяли стратегии. */
  refresh(): boolean {
    const roster = this.market.init?.roster ?? [];
    let same = roster.length === this.ids.length;
    for (let i = 0; same && i < roster.length; i++) {
      const id = roster[i]!.id;
      if (id !== this.ids[i] || this.market.strategyOf(id) !== this.kinds[i]) same = false;
    }
    if (same) return false;
    this.ids = roster.map((r) => r.id);
    this.kinds.length = 0;
    this.index.clear();
    const by = new Map<string, number[]>();
    this.ids.forEach((id, i) => {
      const s = this.market.strategyOf(id);
      this.kinds.push(s);
      this.index.set(id, i);
      const g = by.get(s);
      if (g) g.push(i);
      else by.set(s, [i]);
    });
    this.groups = [...by]
      .map(([id, bots]) => ({ id, name: look(id).name, rgb: rgbOf(look(id).color), bots }))
      .sort((a, b) => hueKey(a.rgb) - hueKey(b.rgb) || (a.id < b.id ? -1 : 1));
    this.groupOf = new Uint16Array(this.ids.length);
    this.groups.forEach((g, k) => g.bots.forEach((i) => (this.groupOf[i] = k)));
    return true;
  }

  color(group: number): Rgb {
    return tone(this.groups[group]?.rgb ?? [0.6, 0.6, 0.6]);
  }
}
