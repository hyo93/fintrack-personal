import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAmount, formatAmount, toInputString, convert, divRoundHalfEven, MoneyError } from '../../src/core/money.js';

test('parse decimal strings to minor units (TC-21)', () => {
  assert.equal(parseAmount('0.10') + parseAmount('0.20'), 30);
  assert.equal(parseAmount('12.5'), 1250);
  assert.equal(parseAmount('1,234.56'), 123456);
  assert.equal(parseAmount('RM 99'), 9900);
  assert.equal(parseAmount('.5'), 50);
  assert.equal(parseAmount('-3.21'), -321);
  assert.equal(parseAmount(''), null);
  assert.equal(parseAmount('abc'), null);
  assert.equal(parseAmount('0.00012345', 8), 12345);
  assert.throws(() => parseAmount('1.234'), MoneyError);
});

test('format with grouping, real minus and exponent', () => {
  assert.equal(formatAmount(123456), 'RM 1,234.56');
  assert.equal(formatAmount(-5), '−RM 0.05');
  assert.equal(formatAmount(100, { symbol: 'US$' }), 'US$ 1.00');
  assert.equal(formatAmount(150000000, { exponent: 8, symbol: '₿' }), '₿ 1.50000000');
  assert.equal(formatAmount(500, { sign: 'always' }), '+RM 5.00');
  assert.equal(toInputString(123450), '1234.50');
  assert.equal(toInputString(5), '0.05');
});

test('banker\'s rounding', () => {
  assert.equal(divRoundHalfEven(5n, 2n), 2n);
  assert.equal(divRoundHalfEven(7n, 2n), 4n);
  assert.equal(divRoundHalfEven(-5n, 2n), -2n);
  assert.equal(divRoundHalfEven(-7n, 2n), -4n);
  assert.equal(divRoundHalfEven(10n, 3n), 3n);
});

test('FX conversion without floats', () => {
  assert.equal(convert(1000, '4.4650'), 4465);      // USD 10.00 -> RM 44.65
  assert.equal(convert(1, '4.465'), 4);              // 4.465 sen -> 4 (half-even)
  assert.equal(convert(150000000, '400000', 8, 2), 60000000); // 1.5 BTC @ RM400k
  assert.throws(() => convert(100, 'abc'));
});
