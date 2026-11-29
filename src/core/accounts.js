// Account types (DATABASE_SCHEMA §3.5). Phase 03 enables the cash-like types and credit cards;
// valuation/holdings accounts and loans arrive in Phase 04.

export const ACCOUNT_TYPES = {
  cash: { label: 'Cash', class: 'asset', liquid: true, group: 'cash' },
  bank: { label: 'Bank account', class: 'asset', liquid: true, group: 'cash' },
  ewallet: { label: 'E-wallet', class: 'asset', liquid: true, group: 'ewallet' },
  fixed_deposit: { label: 'Fixed deposit', class: 'asset', liquid: false, group: 'cash' },
  brokerage: { label: 'Brokerage (cash)', class: 'asset', liquid: false, group: 'invest' },
  credit_card: { label: 'Credit card', class: 'liability', liquid: false, group: 'card' }
};

export const ACCOUNT_GROUPS = [
  ['cash', 'Cash & bank'],
  ['ewallet', 'E-wallets'],
  ['invest', 'Investments'],
  ['card', 'Credit cards']
];

export const groupOf = (account) => ACCOUNT_TYPES[account.type]?.group || 'cash';
