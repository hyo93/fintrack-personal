// Data v2 (Phase 04): brokerage and crypto accounts are valued by holdings, and
// every account records its valuation mode from its type.
import { ACCOUNT_TYPES } from '../../core/accounts.js';

export default {
  version: 2,
  description: 'Set valuationMode from account type',
  up(data) {
    data.accounts = data.accounts.map((a) => {
      const mode = ACCOUNT_TYPES[a.type]?.mode;
      return mode && a.valuationMode !== mode ? { ...a, valuationMode: mode } : a;
    });
    return data;
  }
};
