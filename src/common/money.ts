import { AppError } from './errors.js';

const MONEY_DECIMAL_REGEX = /^(0|[1-9]\d*)(\.\d{1,2})?$/;
const MAX_SAFE_CENTS = BigInt(Number.MAX_SAFE_INTEGER);

/**
 * Strictly parses a positive USD decimal string into integer cents using BigInt.
 * Rejects zero, negative values, whitespace, signs, commas, exponents, and >2 decimals.
 */
export function parseDollarsToCents(input: string): number {
  if (typeof input !== 'string' || !MONEY_DECIMAL_REGEX.test(input)) {
    throw new AppError(
      'INVALID_INPUT',
      'Amount must be a positive decimal string with up to two decimal places (e.g., "100" or "100.50").',
    );
  }

  const parts = input.split('.');
  const wholePart = parts[0] ?? '0';
  const fracPart = (parts[1] ?? '').padEnd(2, '0');

  const cents = BigInt(wholePart) * 100n + BigInt(fracPart);
  if (cents <= 0n) {
    throw new AppError('INVALID_INPUT', 'Amount must be greater than zero.');
  }
  if (cents > MAX_SAFE_CENTS) {
    throw new AppError('INVALID_INPUT', 'Amount exceeds maximum supported value.');
  }

  return Number(cents);
}

/**
 * Formats integer cents (safe integer, >= 0) as a fixed 2-decimal USD string using BigInt.
 */
export function formatCentsToDollars(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new AppError('INTERNAL_ERROR', 'Invalid integer cents value encountered.');
  }
  const value = BigInt(cents);
  const whole = value / 100n;
  const frac = value % 100n;
  return `${whole.toString()}.${frac.toString().padStart(2, '0')}`;
}
