import type { StrategyDef } from '../types';

/**
 * Соперники режима «Игрок». Правила у них те же, что у всех ботов: видят только публичный
 * рынок и свой счёт, торгуют обычными заявками, капитал у каждого свой.
 */

const bossWhale: StrategyDef = {
  id: 'boss-whale',
  name: 'Кит',
  color: '#5fa8c8',
  description: 'Тихо набирает огромный пакет, разгоняет цену покупками и распродаёт на пике.',
  params: {
    phase: { label: 'Длина волны, с', min: 20, max: 90, def: 42 },
    slice: { label: 'Кусок заявки, доля капитала', min: 0.002, max: 0.03, def: 0.009 },
    push: { label: 'Сила рывка, доля капитала', min: 0.002, max: 0.04, def: 0.012 },
  },
  capital: 5,
  startExposure: 0.5,
  thinkMs: [700, 1300],
  panicProne: 0,
  create(p, rng) {
    const from = rng.range(0, 1);
    return {
      think(ctx) {
        const { market: m, me } = ctx;
        ctx.cancelAll();
        const wave = (m.now / 1000 / (p.phase as number) + from) % 2;
        const up = wave < 1;
        const late = wave % 1 > 0.62;
        const q = ctx.size(p.slice as number);
        const bid = m.bestBid ?? m.last;
        const ask = m.bestAsk ?? m.last;
        const dir = up ? 1 : -1;
        // Первую часть волны стоит в очереди и не пугает рынок, в конце бьёт по стакану.
        if (dir > 0 && me.exposure < 0.8) {
          for (let i = 0; i < 4; i++) ctx.buyLimit(bid - i * 4, q * (1 + i), { postOnly: true });
          if (late) ctx.buyMarket(ctx.size(p.push as number));
        }
        if (dir < 0 && me.exposure > 0.2) {
          for (let i = 0; i < 4; i++) ctx.sellLimit(ask + i * 4, q * (1 + i), { postOnly: true });
          if (late) ctx.sellMarket(ctx.size(p.push as number));
        }
      },
    };
  },
};

const bossScalper: StrategyDef = {
  id: 'boss-scalper',
  name: 'Скальпер',
  color: '#e0b34f',
  description: 'Стоит вплотную к рынку, перехватывает мелкие сделки и убегает при первом движении.',
  params: {
    edge: { label: 'Минимальный запас до середины, б.п.', min: 1, max: 12, def: 5 },
    size: { label: 'Объём, доля капитала', min: 0.005, max: 0.08, def: 0.03 },
    flee: { label: 'Движение, от которого уходит, б.п.', min: 5, max: 60, def: 24 },
  },
  capital: 1,
  startExposure: 0.5,
  thinkMs: [200, 500],
  panicProne: 0,
  create(p) {
    let hideUntil = 0;
    return {
      think(ctx) {
        const { market: m, me } = ctx;
        ctx.cancelAll();
        const n = m.news.at(-1);
        if (Math.abs(m.ret(2)) * 10_000 > (p.flee as number) || (n && m.now - n.time < 4000)) hideUntil = m.now + 3000;
        if (m.now < hideUntil) return;
        const off = m.mid * ((p.edge as number) / 10_000) + m.mid * m.vol(10) * 0.6;
        const lean = (me.exposure - 0.5) * off * 5;
        const q = ctx.size(p.size as number);
        const bid = Math.min(Math.floor(m.mid - off - lean), (m.bestBid ?? m.last) + 1);
        const ask = Math.max(Math.ceil(m.mid + off - lean), (m.bestAsk ?? m.last) - 1);
        ctx.buyLimit(bid, q, { postOnly: true });
        ctx.sellLimit(ask, q, { postOnly: true });
      },
    };
  },
};

const bossManipulator: StrategyDef = {
  id: 'boss-manipulator',
  name: 'Манипулятор',
  color: '#b58be0',
  description: 'Ставит в стакан огромные ложные стены, а торгует в другую сторону. Стену снимает, не дав её задеть.',
  params: {
    turn: { label: 'Смена стороны, с', min: 8, max: 50, def: 20 },
    wall: { label: 'Стена, доля капитала', min: 0.05, max: 0.45, def: 0.28 },
    gap: { label: 'Отступ стены, б.п.', min: 8, max: 60, def: 22 },
    size: { label: 'Настоящая сделка, доля капитала', min: 0.005, max: 0.06, def: 0.014 },
  },
  capital: 2.5,
  startExposure: 0.5,
  thinkMs: [250, 600],
  panicProne: 0,
  create(p) {
    return {
      think(ctx) {
        const { market: m, me } = ctx;
        ctx.cancelAll();
        // Пугает покупателями и продаёт им, потом наоборот.
        let bull = Math.floor(m.now / 1000 / (p.turn as number)) % 2 === 0;
        if (me.exposure < 0.25) bull = false;
        if (me.exposure > 0.75) bull = true;
        const gap = m.mid * ((p.gap as number) / 10_000);
        const wall = ctx.size(p.wall as number) / 3;
        const q = ctx.size(p.size as number);
        for (let i = 0; i < 3; i++) {
          if (bull) ctx.buyLimit(m.mid - gap - i * 3, wall, { postOnly: true });
          else ctx.sellLimit(m.mid + gap + i * 3, wall, { postOnly: true });
        }
        const rich = m.mid / m.ema(20) - 1;
        const off = m.mid * (0.0006 + m.vol(20) * 0.8);
        if (bull) ctx.sellLimit(m.mid + off * (rich > 0 ? 0.7 : 1.4), q, { postOnly: true });
        else ctx.buyLimit(m.mid - off * (rich < 0 ? 0.7 : 1.4), q, { postOnly: true });
      },
    };
  },
};

const bossCrowd: StrategyDef = {
  id: 'boss-crowd',
  name: 'Толпа',
  color: '#e07f5f',
  description: 'Тридцать ботов действуют как один: вместе покупают, вместе бегут. Каждый слаб, все вместе двигают рынок.',
  params: {
    look: { label: 'По какому движению бежит, с', min: 4, max: 30, def: 12, int: true },
    size: { label: 'Сделка, доля капитала', min: 0.02, max: 0.3, def: 0.1 },
    tired: { label: 'Бежит в одну сторону, с', min: 6, max: 40, def: 16 },
  },
  capital: 1,
  startExposure: 0.5,
  thinkMs: [900, 2200],
  panicProne: 0.6,
  create(p) {
    return {
      think(ctx) {
        const { market: m, me } = ctx;
        ctx.cancelAll();
        // Решение зависит только от общих данных, поэтому у всех оно одинаковое.
        const cycle = Math.floor(m.now / 1000 / (p.tired as number)) % 3;
        const n = m.news.at(-1);
        const news = n && m.now - n.time < 12_000 && Math.abs(n.sentiment) > 0.3 ? Math.sign(n.sentiment) : 0;
        const move = m.ret(p.look as number) / m.vol(60);
        const dir = news !== 0 ? news : cycle === 2 ? 0 : Math.abs(move) > 2 ? Math.sign(move) : 0;
        const q = ctx.size(p.size as number);
        if (dir > 0 && me.exposure < 0.9) ctx.buyMarket(q);
        else if (dir < 0 && me.exposure > 0.1) ctx.sellMarket(q);
        else if (me.exposure > 0.6) ctx.sellLimit(m.bestAsk ?? m.last, q, { postOnly: true });
        else if (me.exposure < 0.4) ctx.buyLimit(m.bestBid ?? m.last, q, { postOnly: true });
      },
    };
  },
};

const bossAlgo: StrategyDef = {
  id: 'boss-algo',
  name: 'Алгоритм',
  color: '#6fd0b0',
  description: 'Считает справедливую цену по стакану, потоку сделок и движению. Не устаёт, не боится, снимает заявки за мгновение.',
  params: {
    width: { label: 'Половина спреда, б.п.', min: 3, max: 25, def: 9 },
    size: { label: 'Объём, доля капитала', min: 0.005, max: 0.08, def: 0.03 },
    skew: { label: 'Сдвиг из-за запаса', min: 0.5, max: 6, def: 2.5 },
    signal: { label: 'Доверие к прогнозу', min: 0, max: 2, def: 0.8 },
  },
  capital: 1,
  startExposure: 0.5,
  thinkMs: [200, 400],
  panicProne: 0,
  create(p) {
    return {
      think(ctx) {
        const { market: m, me } = ctx;
        ctx.cancelAll();
        const vol = m.vol(15);
        const n = m.news.at(-1);
        const age = n ? m.now - n.time : Infinity;
        const news = n && age < 6000 ? n.sentiment * (n.kind === 'rumor' ? 0.5 : 1) : 0;
        const signal = (m.imbalance(5) * 0.5 + m.flow(4) * 0.8 + news * 3) * vol * (p.signal as number);
        const width = (p.width as number) / 10_000 + vol * 0.9;
        const fair = m.mid * (1 + signal - (me.exposure - 0.5) * (p.skew as number) * width);
        const q = ctx.size(p.size as number);
        if (Math.abs(news) > 0.4 && age < 2500) {
          if (news > 0 && me.exposure < 0.7) ctx.buyMarket(q);
          if (news < 0 && me.exposure > 0.3) ctx.sellMarket(q);
          return;
        }
        for (const k of [1, 1.9]) {
          ctx.buyLimit(fair * (1 - width * k), q, { postOnly: true });
          ctx.sellLimit(fair * (1 + width * k), q, { postOnly: true });
        }
      },
    };
  },
};

export const BOSSES: readonly StrategyDef[] = [bossWhale, bossScalper, bossManipulator, bossCrowd, bossAlgo];
