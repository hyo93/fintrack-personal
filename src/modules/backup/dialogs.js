// Backup / restore UI flows, shared by Settings and first-run setup.
import { h, field, busy } from '../../components/dom.js';
import { modal, confirmDialog, toast } from '../../components/feedback.js';
import { passphraseStrength } from '../../security/crypto.js';
import { formatDateTime } from '../../core/format.js';
import { exportBackup, previewRestore, applyRestore } from './service.js';

export async function exportFlow(ctx) {
  const passphrase = await modal({
    title: 'Export encrypted backup',
    build(close) {
      const p1 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
      const p2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
      const f1 = field({ label: 'Backup passphrase', input: p1, hint: 'Can be the same as your app passphrase.' });
      const f2 = field({ label: 'Repeat passphrase', input: p2 });
      const ok = h('button', { class: 'btn btn-primary', type: 'submit', text: 'Export' });
      const form = h('form', { class: 'stack', novalidate: true },
        h('p', { class: 'small muted', text: 'You will need this passphrase to restore. Without it the file cannot be opened by anyone, including you.' }),
        f1.el, f2.el,
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-secondary', type: 'button', text: 'Cancel', onClick: () => close(null) }), ok));
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const s = passphraseStrength(p1.value);
        if (!s.ok) { f1.hint.textContent = s.label; f1.hint.className = 'field-hint error'; return; }
        if (p1.value !== p2.value) { f2.hint.textContent = 'Passphrases do not match.'; f2.hint.className = 'field-hint error'; return; }
        close(p1.value);
      });
      return form;
    }
  });
  if (!passphrase) return false;
  const t = toast('Encrypting backup…', { timeout: 0 });
  try {
    const name = await exportBackup(ctx, passphrase);
    toast(`Saved ${name}. Keep it somewhere safe, such as your private backup repo.`, { timeout: 8000 });
    return true;
  } catch (e) {
    toast(`Backup failed: ${e.message}`, { type: 'error' });
    return false;
  } finally {
    t.remove();
  }
}

// Asks for a file + passphrase, shows what's inside, then confirms replacement.
export async function restoreFlow(ctx, { firstRun = false } = {}) {
  const result = await modal({
    title: 'Restore from backup',
    build(close) {
      const file = h('input', { class: 'input', type: 'file', accept: '.json,application/json' });
      const pass = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
      const ff = field({ label: 'Backup file', input: file });
      const fp = field({ label: 'Backup passphrase', input: pass });
      const ok = h('button', { class: 'btn btn-primary', type: 'submit', text: 'Open backup' });
      const form = h('form', { class: 'stack', novalidate: true }, ff.el, fp.el,
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-secondary', type: 'button', text: 'Cancel', onClick: () => close(null) }), ok));
      form.addEventListener('submit', busy(ok, async (e) => {
        e.preventDefault();
        fp.hint.textContent = '';
        if (!file.files[0]) { ff.hint.textContent = 'Choose a .fintrack.json file.'; ff.hint.className = 'field-hint error'; return; }
        ok.textContent = 'Decrypting…';
        try {
          close(await previewRestore(await file.files[0].text(), pass.value));
        } catch (err) {
          fp.hint.textContent = err.message;
          fp.hint.className = 'field-hint error';
          ok.textContent = 'Open backup';
        }
      }));
      return form;
    }
  });
  if (!result) return false;

  const total = Object.values(result.counts).reduce((a, b) => a + b, 0);
  const ok = await confirmDialog({
    title: firstRun ? 'Restore this backup?' : 'Replace all data on this device?',
    body: [
      h('dl', { class: 'kv' },
        h('dt', { text: 'Backup created' }), h('dd', { text: formatDateTime(result.header.createdAt) }),
        h('dt', { text: 'App version' }), h('dd', { text: result.header.appVersion }),
        h('dt', { text: 'Records' }), h('dd', { text: total.toLocaleString('en-MY') })),
      firstRun ? 'The backup will be loaded onto this device.'
        : 'Everything currently on this device will be replaced. A local snapshot is taken first, so you can undo this from Settings → Data.'
    ],
    confirmLabel: firstRun ? 'Restore' : 'Replace my data',
    danger: !firstRun
  });
  if (!ok) return false;
  try {
    await applyRestore(ctx, result);
    toast(`Restored ${total.toLocaleString('en-MY')} records.`);
    return true;
  } catch (e) {
    toast(`Restore failed: ${e.message}. Your data was not changed.`, { type: 'error', timeout: 10000 });
    return false;
  }
}
