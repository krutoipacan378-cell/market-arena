import { describe, expect, it } from 'vitest';
import { cash, dollars, short, units, usd } from '../src/core/money';

const plain = (s: string): string => s.replaceAll('\u00a0', ' ');

describe('крупные деньги', () => {
  it('пишет коротко и не округляет до «1000 тыс.»', () => {
    const cases: [number, string][] = [[0, '0'], [999, '999'], [1000, '1 тыс.'], [999_600, '1 млн'], [213_428_000, '213 млн'], [45_600_000, '45,6 млн'], [1_250_000, '1,25 млн'], [999_600_000, '1 млрд'], [-2_000_000, '−2 млн']];
    for (const [v, s] of cases) expect(plain(short(v))).toBe(s);
    expect(plain(cash(5e6, true))).toBe('+5 млн $');
  });

  it('в «Боге» стартовая казна 250 млн, перевод туда и обратно точный', () => {
    expect(plain(usd(25_000_000))).toBe('250 млн $');
    expect(units(dollars(1_234_567))).toBe(1_234_567);
  });
});
