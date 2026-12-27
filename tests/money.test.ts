import { describe, expect, it } from 'vitest';
import { AppError } from '../src/common/errors.js';
import { formatCentsToDollars, parseDollarsToCents } from '../src/common/money.js';

describe('Money handling and exact cent arithmetic', () => {
  it('[FR-001] converts valid decimal strings to exact integer cents', () => {
    expect(parseDollarsToCents('100')).toBe(10000);
    expect(parseDollarsToCents('100.50')).toBe(10050);
    expect(parseDollarsToCents('100.5')).toBe(10050);
    expect(parseDollarsToCents('0.99')).toBe(99);
    expect(parseDollarsToCents('0.01')).toBe(1);
    expect(parseDollarsToCents('12345678.99')).toBe(1234567899);
  });

  it('[FR-001] avoids floating-point rounding drift on classic decimal traps', () => {
    expect(parseDollarsToCents('0.10') + parseDollarsToCents('0.20')).toBe(30);
    expect(formatCentsToDollars(parseDollarsToCents('19.99') + parseDollarsToCents('0.01'))).toBe('20.00');
    expect(parseDollarsToCents('1.15') * 3).toBe(345);
  });

  it('[FR-001] rejects zero, negative, malformed, whitespace, and >2 decimal inputs', () => {
    const invalidInputs = [
      '0',
      '0.0',
      '0.00',
      '-10.00',
      '-0.01',
      '100.999',
      '100.001',
      'abc',
      '',
      ' 100.00',
      '100.00 ',
      '+100.00',
      '1,000.00',
      '1e2',
      '01.50',
      '.50',
      '100.',
    ];

    for (const bad of invalidInputs) {
      expect(() => parseDollarsToCents(bad), `expected "${bad}" to be rejected`).toThrowError(AppError);
      try {
        parseDollarsToCents(bad);
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).code).toBe('INVALID_INPUT');
      }
    }
  });

  it('[FR-001] rejects amounts exceeding MAX_SAFE_INTEGER cents', () => {
    expect(() => parseDollarsToCents('9999999999999999.99')).toThrowError(AppError);
  });

  it('[BR-008] formats integer cents back to exact two-decimal USD strings', () => {
    expect(formatCentsToDollars(0)).toBe('0.00');
    expect(formatCentsToDollars(5)).toBe('0.05');
    expect(formatCentsToDollars(99)).toBe('0.99');
    expect(formatCentsToDollars(10000)).toBe('100.00');
    expect(formatCentsToDollars(10050)).toBe('100.50');
  });

  it('[FR-001] rejects negative or non-integer cents when formatting', () => {
    expect(() => formatCentsToDollars(-1)).toThrowError(AppError);
    expect(() => formatCentsToDollars(10.5)).toThrowError(AppError);
    expect(() => formatCentsToDollars(Number.NaN)).toThrowError(AppError);
  });
});
