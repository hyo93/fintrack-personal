// First-run setup and unlock screens (UI_SPECIFICATION §3.1).
import { h, mount, icon, field, busy } from '../../components/dom.js';
import { confirmDialog } from '../../components/feedback.js';
import { passphraseStrength, generateRecoveryKey } from '../../security/crypto.js';
import { createVault, unlock, changePassphrase } from '../../security/vault.js';
import { previewRestore, applyRestore } from '../backup/service.js';

function frame(root, title, subtitle, ...body) {
  mount(root, h('main', { class: 'lock' },
    h('div', { class: 'lock-card' },
      h('div', { class: 'lock-head' },
        h('div', { class: 'brand-mark' }, icon('forecast')),
        h('h1', { text: title }),
        subtitle && h('p', { class: 'muted', text: subtitle })),
      h('div', { class: 'card stack' }, ...body))));
  const first = root.querySelector('input, button');
  if (first) first.focus();
}

function setError(f, msg) {
  f.hint.textContent = msg;
  f.hint.className = msg ? 'field-hint error' : 'field-hint';
}

// Two passphrase fields with a live strength hint. Calls onSubmit(value).
function passphraseForm({ submitLabel, onSubmit, intro }) {
  const p1 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
  const p2 = h('input', { class: 'input', type: 'password', autocomplete: 'new-password' });
  const f1 = field({ label: 'Passphrase', input: p1, hint: 'At least 12 characters, or 4+ words.' });
  const f2 = field({ label: 'Repeat passphrase', input: p2 });
  p1.addEventListener('input', () => {
    const s = passphraseStrength(p1.value);
    f1.hint.textContent = p1.value ? s.label : 'At least 12 characters, or 4+ words.';
    f1.hint.className = `field-hint ${p1.value ? (s.ok ? 'ok' : 'error') : ''}`;
  });
  const btn = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: submitLabel });
  const form = h('form', { class: 'stack', novalidate: true }, intro, f1.el, f2.el, btn);
  form.addEventListener('submit', busy(btn, async (e) => {
    e.preventDefault();
    if (!passphraseStrength(p1.value).ok) return setError(f1, 'At least 12 characters, or 4+ words.');
    if (p1.value !== p2.value) return setError(f2, 'Passphrases do not match.');
    setError(f2, '');
    await onSubmit(p1.value, btn);
  }));
  return form;
}

// onVaultCreated(key) must start the session and return ctx; onDone() opens the app.
export function renderSetup(root, { meta, onVaultCreated, onDone }) {
  let passphrase = '';

  const welcome = () => frame(root, 'FinTrack', 'Private, offline personal finance.',
    h('ul', { class: 'stack-sm small' },
      h('li', { text: 'Your data stays on this device, encrypted with your passphrase.' }),
      h('li', { text: 'Nothing is sent anywhere unless you turn on sync, which stores only encrypted data in your own private GitHub repo.' }),
      h('li', { text: 'Move data between devices with encrypted backup files.' })),
    h('button', { class: 'btn btn-primary btn-block', type: 'button', text: 'Set up FinTrack', onClick: () => choosePassphrase() }),
    h('button', { class: 'btn btn-secondary btn-block', type: 'button', text: 'Restore from a backup', onClick: () => restoreScreen() }));

  // Restore on a new device: the backup file and its passphrase are all it takes.
  // That passphrase becomes this device's passphrase too, so there's only one to remember.
  const restoreScreen = () => {
    const file = h('input', { class: 'input', type: 'file', accept: '.json,application/json' });
    const pass = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
    const ff = field({ label: 'Backup file', input: file });
    const fp = field({ label: 'Passphrase', input: pass, hint: 'The one you used for this backup. You’ll unlock the app with it too.' });
    const btn = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: 'Restore' });
    const form = h('form', { class: 'stack', novalidate: true }, ff.el, fp.el, btn);
    form.addEventListener('submit', busy(btn, async (e) => {
      e.preventDefault();
      if (!file.files[0]) return setError(ff, 'Choose your .fintrack.json backup file.');
      setError(ff, '');
      btn.textContent = 'Restoring…';
      let result;
      try {
        result = await previewRestore(await file.files[0].text(), pass.value);
      } catch (err) {
        btn.textContent = 'Restore';
        return setError(fp, err.message);
      }
      const key = await createVault(meta, pass.value, generateRecoveryKey());
      const ctx = await onVaultCreated(key, pass.value);
      if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
      await applyRestore(ctx, result);
      onDone();
    }));
    frame(root, 'Restore from a backup', null, form,
      h('button', { class: 'btn btn-text', type: 'button', text: 'Back', onClick: welcome }));
  };

  const choosePassphrase = () => frame(root, 'Create your passphrase', 'Step 1 of 2',
    passphraseForm({
      submitLabel: 'Continue',
      intro: h('div', { class: 'alert alert-warning' }, icon('alert'),
        h('p', { class: 'grow', text: 'There is no "forgot password" reset. If you lose both this passphrase and your recovery key, your data cannot be recovered by anyone.' })),
      onSubmit: (value) => { passphrase = value; showRecovery(generateRecoveryKey()); }
    }));

  const showRecovery = (recovery) => {
    const last4 = recovery.code.slice(-4);
    const confirm = h('input', { type: 'checkbox' });
    const typed = h('input', { class: 'input mono', autocomplete: 'off', maxlength: 4, autocapitalize: 'characters' });
    const ft = field({ label: 'Type the last 4 characters', input: typed });
    const btn = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: 'Create encrypted vault' });
    const form = h('form', { class: 'stack', novalidate: true },
      h('p', { class: 'small', text: 'This recovery key unlocks your data if you forget your passphrase. Write it on paper and keep it somewhere safe. It is shown only once.' }),
      h('div', { class: 'recovery-code', text: recovery.code.replace(/-/g, ' ') }),
      h('button', {
        class: 'btn btn-secondary', type: 'button', text: 'Copy',
        onClick: async (e) => {
          try { await navigator.clipboard.writeText(recovery.code); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Copy failed: write it down'; }
        }
      }),
      h('label', { class: 'check' }, confirm, h('span', { text: 'I have written down my recovery key and stored it safely.' })),
      ft.el, btn);
    form.addEventListener('submit', busy(btn, async (e) => {
      e.preventDefault();
      if (!confirm.checked) return setError(ft, 'Tick the box once the key is written down.');
      if (typed.value.trim().toUpperCase() !== last4) return setError(ft, 'That doesn\'t match the end of your key.');
      btn.textContent = 'Encrypting…';
      const key = await createVault(meta, passphrase, recovery);
      await onVaultCreated(key, passphrase);
      passphrase = '';
      if (navigator.storage?.persist) navigator.storage.persist().catch(() => {});
      onDone();
    }));
    frame(root, 'Save your recovery key', 'Step 2 of 2', form);
  };

  welcome();
}

export function renderUnlock(root, { meta, onUnlocked, onWipe }) {
  const passwordScreen = () => {
    const pass = h('input', { class: 'input', type: 'password', autocomplete: 'current-password' });
    const f = field({ label: 'Passphrase', input: pass });
    const btn = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: 'Unlock' });
    const form = h('form', { class: 'stack', novalidate: true }, f.el, btn);
    form.addEventListener('submit', busy(btn, async (e) => {
      e.preventDefault();
      btn.textContent = 'Unlocking…';
      try {
        const key = await unlock(meta, { type: 'passphrase', value: pass.value });
        await onUnlocked(key, pass.value);
      } catch (err) {
        btn.textContent = 'Unlock';
        pass.select();
        setError(f, waitText(err));
      }
    }));
    frame(root, 'Unlock FinTrack', null, form,
      h('button', { class: 'btn btn-text', type: 'button', text: 'Forgot passphrase? Use recovery key', onClick: recoveryScreen }),
      h('button', { class: 'btn btn-text small muted', type: 'button', text: 'Delete all data on this device', onClick: wipe }));
  };

  const recoveryScreen = () => {
    const code = h('input', { class: 'input mono', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', placeholder: 'XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX' });
    const f = field({ label: 'Recovery key', input: code });
    const btn = h('button', { class: 'btn btn-primary btn-block', type: 'submit', text: 'Continue' });
    const form = h('form', { class: 'stack', novalidate: true }, f.el, btn);
    form.addEventListener('submit', busy(btn, async (e) => {
      e.preventDefault();
      try {
        await unlock(meta, { type: 'recovery', value: code.value });
        newPassphraseScreen(code.value);
      } catch (err) {
        setError(f, err.waitMs ? waitText(err) : 'That recovery key is not correct.');
      }
    }));
    frame(root, 'Use recovery key', 'Then choose a new passphrase.', form,
      h('button', { class: 'btn btn-text', type: 'button', text: 'Back', onClick: passwordScreen }));
  };

  const newPassphraseScreen = (recoveryCode) => frame(root, 'Choose a new passphrase', 'Your recovery key stays the same.',
    passphraseForm({
      submitLabel: 'Save and unlock',
      onSubmit: async (value, btn) => {
        btn.textContent = 'Encrypting…';
        const key = await changePassphrase(meta, { type: 'recovery', value: recoveryCode }, value);
        await onUnlocked(key, value);
      }
    }));

  const wipe = async () => {
    const ok = await confirmDialog({
      title: 'Delete all data on this device?',
      body: 'This permanently erases every record stored in this browser. Only do this if you have a backup or want to start over.',
      confirmLabel: 'Delete everything', danger: true, requireText: 'DELETE'
    });
    if (ok) await onWipe();
  };

  passwordScreen();
}

function waitText(err) {
  if (err.waitMs) return `${err.message} Wait ${Math.ceil(err.waitMs / 1000)} seconds.`;
  return err.message || 'Could not unlock.';
}
