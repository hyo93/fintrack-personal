// Data v3 (PERSONALIZATION.md §5, D2): spending types on expense categories, the owner's categories,
// reserve settings. Adds and annotates only; nothing is removed or renamed.

export const SPENDING_TYPES = {
  fixed: 'Fixed commitments',
  essential: 'Essential variable',
  family: 'Family support',
  discretionary: 'Discretionary',
  oneoff: 'One-off'
};

// Existing default categories → spending type.
const TYPE_OF = {
  'cat-insurance': 'fixed', 'cat-utilities': 'fixed', 'cat-housing': 'fixed', 'cat-loan-interest': 'fixed',
  'cat-groceries': 'essential', 'cat-transport': 'essential', 'cat-medical': 'essential', 'cat-baby-children': 'essential', 'cat-education': 'essential',
  'cat-family-support': 'family',
  'cat-food-dining': 'discretionary', 'cat-personal': 'discretionary', 'cat-entertainment': 'discretionary', 'cat-travel': 'discretionary',
  'cat-gifts-donations': 'discretionary', 'cat-other': 'discretionary', 'cat-investment-fees': 'discretionary',
  'cat-fees-charges': 'oneoff', 'cat-bad-debt': 'oneoff'
};

// New categories for the owner's situation.
const NEW = [
  ['cat-phone-internet', 'Phone & Internet', 'fixed'],
  ['cat-subscriptions', 'Subscriptions', 'fixed'],
  ['cat-household', 'Household', 'essential'],
  ['cat-pregnancy-baby-care', 'Pregnancy & Baby Care', 'essential'],
  ['cat-parents', 'Parents', 'family'],
  ['cat-household-support', 'Household Support', 'family'],
  ['cat-shopping', 'Shopping', 'discretionary'],
  ['cat-property-maintenance', 'Property Maintenance', 'oneoff'],
  ['cat-assessment-quit-rent', 'Assessment & Quit Rent', 'oneoff'],
  ['cat-car-maintenance', 'Car Maintenance & Road Tax', 'oneoff'],
  ['cat-delivery-hospital', 'Delivery & Hospital', 'oneoff'],
  ['cat-baby-equipment', 'Baby Equipment', 'oneoff'],
  ['cat-offshore-allowances', 'Offshore Allowances', null]
];

// Filled in automatically by FinTrack, so kept out of pickers.
const HIDDEN = ['cat-loan-interest', 'cat-bad-debt'];

export const flagsFor = (type) => ({ essential: ['fixed', 'essential', 'family'].includes(type), fixed: type === 'fixed' });

export default {
  version: 3,
  description: 'Spending types, personal categories, reserve settings',
  up(data, { now }) {
    const ts = now().toISOString();
    data.categories = data.categories.map((c) => {
      if (c.kind !== 'expense' || c.spendingType) return HIDDEN.includes(c.id) ? { ...c, hidden: true } : c;
      // Untouched defaults use the mapping; anything the user created or edited keeps its own flags.
      const edited = !TYPE_OF[c.id] || (c.version || 1) > 1;
      const type = edited ? (c.fixed ? 'fixed' : c.essential ? 'essential' : 'discretionary') : TYPE_OF[c.id];
      return { ...c, spendingType: type, ...flagsFor(type), ...(HIDDEN.includes(c.id) ? { hidden: true } : {}) };
    });
    const have = new Set(data.categories.map((c) => c.id));
    for (const [id, name, type] of NEW) {
      if (have.has(id)) continue;
      data.categories.push({
        id, name, kind: type ? 'expense' : 'income', parentId: null, operating: true, system: false, archived: false,
        ...(type ? { spendingType: type, ...flagsFor(type) } : { essential: false, fixed: false }),
        createdAt: ts, updatedAt: ts, version: 1, deleted: false
      });
    }
    data.settings = data.settings.map((s) => (s.id === 'settings' && !s.reserve ? { ...s, reserve: { minMonths: 3, targetMonths: 6 } } : s));
    return data;
  }
};
