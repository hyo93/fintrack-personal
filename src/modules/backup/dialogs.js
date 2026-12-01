// Backup / restore UI flows, shared by Settings and first-run setup.
import { h, field, busy } from '../../components/dom.js';
import { modal, confirmDialog, toast } from '../../components/feedback.js';
import { unlock } from '../../security/vault.js';
import { formatDateTime } from '../../core/format.js';
import { exportBackup, previewRestore, applyRestore } from './service.js';

export async function exportFlow(ctx) {
  // Backups use the app passphrase, so there's only one to remember (owner request, 2026-12-01).
  // While unlocked it's already known, so exporting is one tap.
  const passphrase = ctx.sessionPassphrase || await modal({
    title: 'Export encrypted backup',
    build(close) {
      const p1 = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
      const f1 = field({ label: 'Your passphrase', input: p1, hint: 'The one you unlock the app with. You’ll use it to restore too.' });
      const ok = h('button', { class: 'btn btn-primary', type: 'submit', text: 'Export' });
      const form = h('form', { class: 'stack', novalidate: true }, f1.el,
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-secondary', type: 'button', text: 'Cancel', onClick: () => close(null) }), ok));
      form.addEventListener('submit', busy(ok, async (e) => {
        e.preventDefault();
        try {
          await unlock(ctx.meta, { type: 'passphrase', value: p1.value });
          close(p1.value);
        } catch (err) {
          f1.hint.textContent = err.waitMs ? `${err.message} Wait ${Math.ceil(err.waitMs / 1000)} seconds.` : 'That isn’t your app passphrase.';
          f1.hint.className = 'field-hint error';
        }
      }));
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
      // The app passphrase is tried first; the field only appears for a backup made with a different one.
      const file = h('input', { class: 'input', type: 'file', accept: '.json,application/json' });
      const pass = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
      const ff = field({ label: 'Backup file', input: file });
      const fp = field({ label: 'Passphrase', input: pass, hint: 'The one used for this backup.' });
      if (ctx.sessionPassphrase) fp.el.hidden = true;
      const ok = h('button', { class: 'btn btn-primary', type: 'submit', text: 'Open backup' });
      const form = h('form', { class: 'stack', novalidate: true }, ff.el, fp.el,
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-secondary', type: 'button', text: 'Cancel', onClick: () => close(null) }), ok));
      form.addEventListener('submit', busy(ok, async (e) => {
        e.preventDefault();
        fp.hint.textContent = '';
        if (!file.files[0]) { ff.hint.textContent = 'Choose a .fintrack.json file.'; ff.hint.className = 'field-hint error'; return; }
        ok.textContent = 'Decrypting…';
        const text = await file.files[0].text();
        try {
          close(await previewRestore(text, fp.el.hidden ? ctx.sessionPassphrase : pass.value));
        } catch (err) {
          if (fp.el.hidden && /passphrase/i.test(err.message)) {
            fp.el.hidden = false;
            fp.hint.textContent = 'This backup was made with a different passphrase. Type that one.';
            fp.hint.className = 'field-hint';
            ok.textContent = 'Open backup';
            pass.focus();
            return;
          }
          fp.el.hidden = false;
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
