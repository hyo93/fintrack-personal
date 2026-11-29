// Account types (DATABASE_SCHEMA §3.5). mode: how the value is computed (ACCOUNTING_RULES §5.1).

export const ACCOUNT_TYPES = {
  cash: { label: 'Cash', class: 'asset', liquid: true, group: 'cash', mode: 'ledger' },
  bank: { label: 'Bank account', class: 'asset', liquid: true, group: 'cash', mode: 'ledger' },
  ewallet: { label: 'E-wallet', class: 'asset', liquid: true, group: 'ewallet', mode: 'ledger' },
  fixed_deposit: { label: 'Fixed deposit', class: 'asset', liquid: false, group: 'cash', mode: 'ledger' },
  brokerage: { label: 'Brokerage / investment', class: 'asset', liquid: false, group: 'invest', mode: 'holdings' },
  crypto_wallet: { label: 'Crypto wallet', class: 'asset', liquid: false, group: 'invest', mode: 'holdings', hidden: true }, // a Bitcoin ETF is a normal US holding
  epf: { label: 'EPF / KWSP', class: 'asset', liquid: false, group: 'retirement', mode: 'valuation' },
  epf_flexible: { label: 'EPF Akaun Fleksibel', class: 'asset', liquid: false, group: 'retirement', mode: 'valuation' },
  property: { label: 'Property', class: 'asset', liquid: false, group: 'property', mode: 'valuation' },
  other_asset: { label: 'Other asset (car, gold…)', class: 'asset', liquid: false, group: 'other', mode: 'valuation' },
  credit_card: { label: 'Credit card', class: 'liability', liquid: false, group: 'card', mode: 'ledger' },
  housing_loan: { label: 'Housing loan', class: 'liability', liquid: false, group: 'loan', mode: 'ledger', loan: true },
  car_loan: { label: 'Car loan', class: 'liability', liquid: false, group: 'loan', mode: 'ledger', loan: true },
  personal_loan: { label: 'Personal / education loan', class: 'liability', liquid: false, group: 'loan', mode: 'ledger', loan: true },
  other_liability: { label: 'Other debt (instalment plan…)', class: 'liability', liquid: false, group: 'loan', mode: 'ledger', loan: true },
  // System account (one per currency) holding earned-but-unpaid contract income (AR-6.2). Never picked by hand.
  receivable: { label: 'Owed to you', class: 'asset', liquid: false, group: 'receivable', mode: 'ledger', system: true }
};

export const USER_ACCOUNT_TYPES = Object.fromEntries(Object.entries(ACCOUNT_TYPES).filter(([, d]) => !d.system && !d.hidden));
export const isSystemAccount = (account) => Boolean(ACCOUNT_TYPES[account?.type]?.system);

export const ACCOUNT_GROUPS = [
  ['cash', 'Cash & bank'],
  ['ewallet', 'E-wallets'],
  ['invest', 'Investments'],
  ['retirement', 'Retirement'],
  ['property', 'Property'],
  ['other', 'Other assets'],
  ['card', 'Credit cards'],
  ['loan', 'Loans']
];

export const isLoan = (account) => Boolean(ACCOUNT_TYPES[account?.type]?.loan);

export const groupOf = (account) => ACCOUNT_TYPES[account.type]?.group || 'cash';
