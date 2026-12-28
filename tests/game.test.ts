import { describe, expect, it } from 'vitest';
import { strategy } from '../src/bots/registry';
import { ACHIEVEMENTS } from '../src/game/achievements';
import { Profile, today } from '../src/game/profile';
import type { Debrief } from '../src/sim/debrief';
import { EVENTS } from '../src/sim/events/catalog';
import { BOSS_ROUNDS, CAREER, dailyRound, roundSpec } from '../src/sim/rounds';
import type { FromWorker } from '../src/worker/protocol';
import { LiveSession } from '../src/worker/sessions';
import { DECENT, IDLE, NAIVE, play, STRONG } from './tools/play';

const shelf = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe('раунды', () => {
  it('10 ступеней карьеры, 5 боссов, у каждого свои условия', () => {
    expect(CAREER).toHaveLength(10);
    expect(BOSS_ROUNDS).toHaveLength(5);
    expect(new Set(CAREER.map((r) => JSON.stringify(r.goals))).size).toBe(10);
    for (const r of [...CAREER, ...BOSS_ROUNDS]) {
      expect(roundSpec(r.id)).toBe(r);
      expect(r.goals.length).toBeGreaterThan(0);
      if (r.boss) expect(strategy(r.boss.strategyId).name).toBe(r.name);
    }
    expect(roundSpec('career-99')).toBeUndefined();
  });

  it('испытание дня зависит только от даты', () => {
    expect(dailyRound('2026-12-24')).toEqual(dailyRound('2026-12-24'));
    const week = Array.from({ length: 14 }, (_, i) => JSON.stringify(dailyRound(`2027-01-${String(i + 1).padStart(2, '0')}`).events));
    expect(new Set(week).size).toBe(14);
    const id = 'daily-2026-12-24';
    expect(play(id, 'a', NAIVE).result).toBe(play(id, 'b', NAIVE).result);
    expect(today(new Date(2026, 0, 5))).toBe('2026-01-05');
  });

  it.each([...CAREER, ...BOSS_ROUNDS].map((r) => [r.id, r.name] as const))('%s «%s»: без игры не пройти, а с простой тактикой можно', (id) => {
    expect(play(id, 'p0', IDLE).round?.passed).toBe(false);
    let won: Debrief | null = null;
    for (let i = 0; i < 25 && !won; i++) {
      for (const p of [STRONG, DECENT, NAIVE]) {
        const d = play(id, `p${i}`, p);
        expect(d.round?.passed).toBe(d.round?.goals.every((g) => g.done));
        if (d.round?.passed) won ??= d;
      }
    }
    expect(won).not.toBeNull();
  });

  it('разбор: просадка, доля удачных сделок и повтор сходятся с кривой', () => {
    const d = play('career-7', 'r1', DECENT);
    let peak = 0;
    let dip = 0;
    for (const p of d.curve) {
      peak = Math.max(peak, p.pnl);
      dip = Math.max(dip, peak - p.pnl);
    }
    expect(d.drawdown).toBeGreaterThanOrEqual(dip - 0.001);
    expect(d.deals).toHaveLength(d.fillCount);
    expect(d.winShare).toBeCloseTo(d.deals.filter((x) => x.result > 0).length / d.fillCount, 9);
    expect(d.replay.bars.length).toBe(d.durationMs / 1000);
    expect(d.replay.events.map((e) => e.id)).toContain('crash');
    expect(d.endShares - d.startShares).toBe(d.deals.reduce((s, x) => s + (x.side === 'buy' ? x.qty : -x.qty), 0));
  });

  it('досрочный выход не засчитывается, условия видны по ходу раунда', () => {
    const out: FromWorker[] = [];
    const s = new LiveSession('player', 'e', 'normal', (m) => out.push(m), { round: 'career-1' });
    expect(s.init()).toMatchObject({ round: 'career-1', durationMs: 120_000 });
    for (let i = 0; i < 50; i++) s.step();
    expect(s.frame(1, true).goals).toHaveLength(1);
    s.handle({ type: 'finish' });
    const d = out.find((m) => m.type === 'debrief');
    expect(d?.type === 'debrief' && d.debrief.full).toBe(false);
    expect(d?.type === 'debrief' && d.debrief.round?.passed).toBe(false);
    expect(() => new LiveSession('player', 'e', 'normal', () => {}, { round: 'нет' })).toThrow();
  });
});

describe('профиль', () => {
  const base = play('career-1', 'p0', NAIVE);
  const make = (o: Partial<Debrief>): Debrief => ({ ...base, ...o });

  it('30 разных достижений, у нового игрока ни одного', () => {
    expect(ACHIEVEMENTS).toHaveLength(30);
    expect(new Set(ACHIEVEMENTS.map((a) => a.id)).size).toBe(30);
    expect(Object.keys(new Profile(shelf()).data.unlocked)).toHaveLength(0);
  });

  it('карьера открывается по порядку, прогресс переживает перезагрузку', () => {
    const box = shelf();
    const p = new Profile(box);
    expect(p.open('career-1')).toBe(true);
    expect(p.open('career-2')).toBe(false);
    expect(p.open('boss-crowd')).toBe(false);
    const round = { id: 'career-1', goals: [], passed: true };
    const r = p.finishRound(make({ round }), null);
    expect(r).toMatchObject({ best: true, firstPass: true });
    expect(r.unlocked.map((a) => a.id)).toContain('career-1');
    expect(p.finishRound(make({ round: { ...round, passed: false }, result: -5 }), null)).toMatchObject({ best: false, firstPass: false });
    const again = new Profile(box);
    expect(again.data).toEqual(p.data);
    expect(again.passed('career-1')).toBe(true);
    expect(again.open('career-2')).toBe(true);
    expect(again.open('boss-crowd')).toBe(true);
  });

  it('каждое достижение можно получить', () => {
    const p = new Profile(shelf());
    const got = new Set<string>();
    const add = (list: readonly { id: string }[]): void => list.forEach((a) => got.add(a.id));
    for (const e of EVENTS) add(p.godEvent(e.id));
    for (const t of ['book', 'city', 'galaxy', 'vol', 'map', 'flow']) add(p.labTab(t));
    add(p.ownScenario());
    add(p.replay(true, 0.1, 0.05));
    const top = { full: true, result: 60_000, fillCount: 200, uptime: 0.97, startShares: 400, endShares: 400, winShare: 0.8, rank: 1, drawdown: 100 };
    const { round: _, ...free } = make(top);
    add(p.finishRound(free, 'hard').unlocked);
    add(p.finishRound({ ...free, drawdown: 6000, replay: { ...free.replay, events: [{ t: 1, id: 'crash', until: 2 }] } }, 'easy').unlocked);
    for (const r of [...CAREER, ...BOSS_ROUNDS, ...['2026-01-01', '2026-01-02', '2026-01-03'].map(dailyRound)]) {
      add(p.finishRound(make({ ...top, round: { id: r.id, goals: [], passed: true } }), null).unlocked);
    }
    expect([...got].sort()).toEqual(ACHIEVEMENTS.map((a) => a.id).sort());
  });

  it('досрочный раунд и испорченное хранилище ничего не дают', () => {
    const p = new Profile(shelf({ 'market-arena:profile': '{"rounds":{"career-1":5,"x":{"result":1}},"unlocked":[],"events":["нет"],"played":-3}' }));
    expect(p.data).toMatchObject({ rounds: {}, played: 0, events: [] });
    expect(p.finishRound(make({ full: false }), 'easy').unlocked).toHaveLength(0);
    expect(p.data.played).toBe(0);
    expect(new Profile(shelf({ 'market-arena:profile': '{{' })).data.played).toBe(0);
  });
});
