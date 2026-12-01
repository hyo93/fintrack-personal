// Two devices syncing through a fake GitHub contents API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { freshVault, FAST } from '../helpers.js';
import { saveAccount, saveTransaction, deleteTransaction } from '../../src/modules/finance.js';
import { saveSyncConfig, syncNow, SYNC_ID } from '../../src/modules/sync/service.js';

function fakeGitHub({ token = 'tok' } = {}) {
  const files = new Map();
  let n = 0;
  const reply = (status, body) => ({ status, ok: status < 300, json: async () => body, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
  const fetchImpl = async (url, opts = {}) => {
    if (opts.headers.Authorization !== `Bearer ${token}`) return reply(401, {});
    const path = url.split('/contents/')[1];
    if (!path) return reply(200, { name: 'repo' });
    const f = files.get(path);
    if ((opts.method || 'GET') === 'GET') return f ? reply(200, { sha: f.sha, size: f.content.length, content: Buffer.from(f.content).toString('base64') }) : reply(404, {});
    const body = JSON.parse(opts.body);
    if ((f && body.sha !== f.sha) || (!f && body.sha)) return reply(409, {});
    files.set(path, { sha: `s${++n}`, content: Buffer.from(body.content, 'base64').toString() });
    return reply(201, {});
  };
  return { files, fetchImpl };
}

async function device(gh) {
  const v = await freshVault();
  const ctx = { repo: v.repo, meta: v.meta, db: v.db, appVersion: 'test', sessionPassphrase: v.passphrase };
  await saveSyncConfig(v.repo, { token: 'tok', repoName: 'me/fintrack-backups' });
  ctx.sync = () => syncNow(ctx, { fetchImpl: gh.fetchImpl, iterations: FAST });
  return ctx;
}

test('sync: phone uploads, computer receives; edits and deletes flow both ways; token stays local', async () => {
  const gh = fakeGitHub();
  const phone = await device(gh);
  const bank = await saveAccount(phone.repo, { name: 'Maybank', type: 'bank', currency: 'MYR', openingMinor: 500_000, openingDate: '2026-11-01' });
  const tx = await saveTransaction(phone.repo, { type: 'expense', date: '2026-11-10', accountId: bank.id, lines: [{ categoryId: 'cat-groceries', amountMinor: 1_000 }], clientRequestId: 'a' });
  assert.deepEqual(await phone.sync(), { pulled: 0, pushed: true });
  assert.ok(!gh.files.values().next().value.content.includes('tok'));

  const pc = await device(gh);
  const r = await pc.sync();
  assert.ok(r.pulled > 0);
  assert.equal(pc.repo.get('accounts', bank.id).name, 'Maybank');
  assert.ok(pc.repo.get('transactions', tx.id));
  assert.equal(pc.repo.get('settings', SYNC_ID).token, 'tok');

  // Computer adds one, phone deletes one, both sync.
  await new Promise((res) => setTimeout(res, 5));
  const pcTx = await saveTransaction(pc.repo, { type: 'expense', date: '2026-11-12', accountId: bank.id, lines: [{ categoryId: 'cat-groceries', amountMinor: 2_000 }], clientRequestId: 'b' });
  await pc.sync();
  await deleteTransaction(phone.repo, tx.id);
  await phone.sync();
  await pc.sync();
  assert.ok(phone.repo.get('transactions', pcTx.id));
  assert.equal(pc.repo.get('transactions', tx.id).deleted, true);
  assert.equal((await pc.sync()).pushed, false); // nothing new: no upload
  // Periodic check: unchanged file is skipped; a new phone entry is picked up.
  const quick = () => syncNow(pc, { fetchImpl: gh.fetchImpl, iterations: FAST, ifChanged: true });
  assert.deepEqual(await quick(), { pulled: 0, pushed: false });
  const late = await saveTransaction(phone.repo, { type: 'expense', date: '2026-11-13', accountId: bank.id, lines: [{ categoryId: 'cat-groceries', amountMinor: 3_000 }], clientRequestId: 'c' });
  await phone.sync();
  assert.ok((await quick()).pulled > 0);
  assert.ok(pc.repo.get('transactions', late.id));
});

test('sync: bad token and different passphrase give clear errors', async () => {
  const gh = fakeGitHub();
  const phone = await device(gh);
  await phone.sync();
  const pc = await device(gh);
  pc.sessionPassphrase = 'a totally different passphrase';
  await assert.rejects(pc.sync(), /different passphrase/);
  const bad = await device(fakeGitHub({ token: 'other' }));
  await assert.rejects(bad.sync(), /token/);
});
