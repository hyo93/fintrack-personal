// Default records created by migration 001 (DATABASE_SCHEMA §3.2, §3.3, §3.6).

export const DEFAULT_SETTINGS = {
  id: 'settings',
  baseCurrency: 'MYR',
  locale: 'en-MY',
  timezone: 'Asia/Kuala_Lumpur',
  autoLockMinutes: 10,
  plaintextDates: true,
  backupReminderDays: 14,
  monthStartDay: 1,
  forecast: {
    conservativePayDelayMonths: 1,
    conservativeVariableUpliftPct: 10,
    conservativeFxHaircutPct: 0,
    optimisticIncludeExpected: true,
    optimisticUseProbability: true,
    essentialCategoryIds: []
  },
  duplicateWindowDays: 3
};

export const CURRENCIES = [
  ['MYR', 'Malaysian Ringgit', 'RM', 2],
  ['USD', 'US Dollar', 'US$', 2],
  ['SGD', 'Singapore Dollar', 'S$', 2],
  ['EUR', 'Euro', '€', 2],
  ['GBP', 'British Pound', '£', 2],
  ['AUD', 'Australian Dollar', 'A$', 2],
  ['BTC', 'Bitcoin', '₿', 8],
  ['ETH', 'Ether', 'Ξ', 8]
].map(([code, name, symbol, exponent]) => ({ id: code, code, name, symbol, exponent }));

// [name, kind, operating, flags]
const SYSTEM = [
  ['Opening Balance Equity', 'system', false],
  ['Realised Investment Gain/Loss', 'system', false],
  ['Unrealised Revaluation', 'system', false],
  ['FX Gain/Loss', 'system', false],
  ['Balance Adjustment', 'system', false],
  ['Loan Interest', 'expense', true, { fixed: true, essential: true }],
  ['Investment Fees', 'expense', true],
  ['Dividends', 'income', true, { passive: true }]
];

const INCOME = ['Offshore Contract Income', 'Salary', 'Allowances', 'Interest', 'Rental', 'Other Income'];

// [name, essential, fixed]
const EXPENSE = [
  ['Housing', true, true], ['Utilities', true, true], ['Groceries', true, false],
  ['Food & Dining', false, false], ['Transport', true, false], ['Insurance', true, true],
  ['Medical', true, false], ['Baby & Children', true, false], ['Education', true, true],
  ['Family Support', true, true], ['Personal', false, false], ['Entertainment', false, false],
  ['Travel', false, false], ['Gifts & Donations', false, false], ['Fees & Charges', false, false],
  ['Bad Debt', false, false], ['Other', false, false]
];

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function defaultCategories() {
  const cat = (name, kind, operating, extra = {}) => ({
    id: `cat-${slug(name)}`, name, kind, parentId: null, operating,
    essential: false, fixed: false, system: false, archived: false, ...extra
  });
  return [
    ...SYSTEM.map(([n, k, op, f]) => cat(n, k, op, { ...f, system: true })),
    ...INCOME.map((n) => cat(n, 'income', true)),
    ...EXPENSE.map(([n, essential, fixed]) => cat(n, 'expense', true, { essential, fixed }))
  ];
}
