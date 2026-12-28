import type { FrameMsg, Weather } from '../worker/protocol';

type Sky = Weather['kind'];

interface Layer {
  readonly gain: GainNode;
  /** Громкость слоя при полной силе погоды. */
  readonly loud: number;
}

/**
 * Тихие клики сделок, гул обвала и фон погоды. Всё синтезируется, файлов нет.
 * У каждой погоды свой слой; смена погоды плавно переводит громкость с одного на другой.
 */
export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private hum: GainNode | null = null;
  private readonly sky = new Map<Sky, Layer>();
  private lastTick = 0;
  private on = false;

  enable(on: boolean): void {
    this.on = on;
    if (on) this.build();
    if (this.ctx) {
      if (on) void this.ctx.resume();
      else void this.ctx.suspend();
    }
  }

  private build(): void {
    if (this.ctx) return;
    try {
      const ctx = new AudioContext();
      const master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
      this.ctx = ctx;
      this.master = master;
      this.hum = this.drone([41, 43.5, 82], 'sawtooth', 130);
      // Спокойно: ровная квинта. Напряжение: трение соседних нот. Эйфория: светлый аккорд.
      this.sky.set('calm', { gain: this.drone([98, 147], 'sine', 400), loud: 0.028 });
      this.sky.set('tense', { gain: this.drone([110, 116.5], 'triangle', 320), loud: 0.034 });
      this.sky.set('euphoria', { gain: this.drone([196, 247, 294], 'sine', 900), loud: 0.022 });
      this.sky.set('storm', { gain: this.wind(), loud: 0.11 });
    } catch {
      this.ctx = null;
    }
  }

  private layer(): GainNode {
    const { ctx, master } = this;
    if (!ctx || !master) throw new Error('Нет звука');
    const g = ctx.createGain();
    g.gain.value = 0;
    g.connect(master);
    return g;
  }

  private drone(notes: readonly number[], type: OscillatorType, cut: number): GainNode {
    const out = this.layer();
    const ctx = out.context;
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = cut;
    for (const f of notes) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.connect(low);
      o.start();
    }
    low.connect(out);
    return out;
  }

  /** Ветер бури: шум через медленно гуляющий фильтр. */
  private wind(): GainNode {
    const out = this.layer();
    const ctx = out.context;
    const buf = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 260;
    band.Q.value = 0.8;
    const drift = ctx.createOscillator();
    drift.frequency.value = 0.13;
    const depth = ctx.createGain();
    depth.gain.value = 130;
    drift.connect(depth).connect(band.frequency);
    noise.connect(band).connect(out);
    noise.start();
    drift.start();
    return out;
  }

  private ping(freq: number, gain: number, length: number, delay = 0): void {
    const { ctx, master } = this;
    if (!ctx || !master || !this.on || ctx.state !== 'running') return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    o.connect(g).connect(master);
    o.start(t);
    o.stop(t + length + 0.02);
  }

  frame(f: FrameMsg): void {
    const { ctx, hum } = this;
    if (!ctx || !hum || !this.on) return;
    const live = f.speed > 0;
    hum.gain.setTargetAtTime(live ? f.stress * 0.16 : 0, ctx.currentTime, 0.4);
    for (const [kind, l] of this.sky) {
      const v = live && kind === f.weather.kind ? l.loud * (0.5 + f.weather.level / 2) : 0;
      l.gain.gain.setTargetAtTime(v, ctx.currentTime, 1.2);
    }
    const t = f.trades.at(-1);
    const now = performance.now();
    if (!t || now - this.lastTick < 130) return;
    this.lastTick = now;
    this.ping(t.taker === 'buy' ? 1250 : 820, Math.min(0.05, 0.012 + t.qty / 8000), 0.035);
  }

  silence(): void {
    if (!this.ctx) return;
    for (const g of [this.hum, ...[...this.sky.values()].map((l) => l.gain)]) g?.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1);
  }

  /** Исполнилась заявка игрока. */
  fill(side: 'buy' | 'sell'): void {
    this.ping(side === 'buy' ? 520 : 660, 0.12, 0.09);
    this.ping(side === 'buy' ? 660 : 880, 0.1, 0.12, 0.07);
  }

  /** Срочная новость: два коротких тона. */
  alert(): void {
    this.ping(740, 0.07, 0.16);
    this.ping(988, 0.06, 0.22, 0.12);
  }
}
