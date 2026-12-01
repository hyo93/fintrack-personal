import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshVault, FAST } from '../helpers.js';
import { unlock, changePassphrase, vaultExists, UnlockError, resetRecoveryKey } from '../../src/security/vault.js';
import { encryptJson, decryptJson, passphraseStrength, generateRecoveryKey, parseRecoveryKey } from '../../src/security/crypto.js';

test('correct passphrase unlocks and decrypts existing data (SEC-07)', async () => {
  const { meta, key, passphrase } = await freshVault();
  assert.equal(await vaultExists(meta), true);
  const box = await encryptJson(key, { amountMinor: 1234 }, 'accounts|a1');
  const key2 = await unlock(meta, { type: 'passphrase', value: passphrase });
  assert.deepEqual(await decryptJson(key2, box, 'accounts|a1'), { amountMinor: 1234 });
});

test('wrong passphrase is rejected', async () => {
  const { meta } = await freshVault();
  await assert.rejects(unlock(meta, { type: 'passphrase', value: 'wrong wrong wrong wrong' }), UnlockError);
});

test('throttles after 5 wrong attempts, then allows again after the wait', async () => {
  const { meta, passphrase } = await freshVault();
  let t = 1_000_000;
  const now = () => t;
  for (let i = 0; i < 5; i++) {
    await assert.rejects(unlock(meta, { type: 'passphrase', value: 'nope' }, { now }));
  }
  // Even the right passphrase is refused while locked out.
  await assert.rejects(unlock(meta, { type: 'passphrase', value: passphrase }, { now }), (e) => e.waitMs === 30_000);
  t += 30_001;
  await unlock(meta, { type: 'passphrase', value: passphrase }, { now });
});

test('recovery key unlocks; passphrase change keeps data readable (SEC-07)', async () => {
  const { meta, key, recovery } = await freshVault();
  const box = await encryptJson(key, { note: 'baby fund' }, 'goals|g1');
  const viaRecovery = await unlock(meta, { type: 'recovery', value: recovery.code.toLowerCase() });
  assert.deepEqual(await decryptJson(viaRecovery, box, 'goals|g1'), { note: 'baby fund' });

  await changePassphrase(meta, { type: 'recovery', value: recovery.code }, 'a brand new passphrase here', { iterations: FAST });
  const viaNew = await unlock(meta, { type: 'passphrase', value: 'a brand new passphrase here' });
  assert.deepEqual(await decryptJson(viaNew, box, 'goals|g1'), { note: 'baby fund' });
  await assert.rejects(unlock(meta, { type: 'passphrase', value: 'correct horse battery staple' }));
  // Recovery key still works after the change.
  await unlock(meta, { type: 'recovery', value: recovery.code });
});

test('unlocked key is not extractable', async () => {
  const { meta, passphrase } = await freshVault();
  const key = await unlock(meta, { type: 'passphrase', value: passphrase });
  assert.equal(key.extractable, false);
  await assert.rejects(globalThis.crypto.subtle.exportKey('raw', key));
});

test('ciphertext cannot be moved to another record (AAD)', async () => {
  const { key } = await freshVault();
  const box = await encryptJson(key, { amountMinor: 500 }, 'transactions|t1');
  await assert.rejects(decryptJson(key, box, 'transactions|t2'));
});

test('recovery key format round-trips and rejects wrong length', () => {
  const r = generateRecoveryKey();
  assert.match(r.code, /^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/);
  assert.deepEqual(parseRecoveryKey(r.code), r.bytes);
  assert.throws(() => parseRecoveryKey('ABCD-EFGH'));
});

test('passphrase strength rule', () => {
  assert.equal(passphraseStrength('short').ok, false);
  assert.equal(passphraseStrength('twelve chars').ok, true);
  assert.equal(passphraseStrength('red fox ran far').ok, true);
});

test('new recovery key replaces the old one; data stays readable', async () => {
  const { meta, key, passphrase, recovery } = await freshVault();
  const box = await encryptJson(key, { note: 'kept' }, 'goals|g1');
  const fresh = generateRecoveryKey();
  await resetRecoveryKey(meta, { type: 'passphrase', value: passphrase }, fresh);
  const viaNew = await unlock(meta, { type: 'recovery', value: fresh.code });
  assert.deepEqual(await decryptJson(viaNew, box, 'goals|g1'), { note: 'kept' });
  await assert.rejects(unlock(meta, { type: 'recovery', value: recovery.code }));
  await unlock(meta, { type: 'passphrase', value: passphrase });
  await assert.rejects(resetRecoveryKey(meta, { type: 'passphrase', value: 'not it at all here' }, generateRecoveryKey()));
});
