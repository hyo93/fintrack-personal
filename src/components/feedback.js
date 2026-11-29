// Toasts and modal dialogs.
import { h } from './dom.js';

export function toast(message, { type = 'info', action, timeout = 5000 } = {}) {
  const host = document.getElementById('toasts');
  // One message at a time: a stack of old toasts only hides the page.
  for (const old of host.querySelectorAll('.toast:not([data-sticky])')) old.remove();
  const el = h('div', { class: `toast toast-${type}`, role: type === 'error' ? 'alert' : 'status' },
    h('span', { text: message }),
    action && h('button', { class: 'btn btn-text', type: 'button', text: action.label, onClick: () => { action.fn(); el.remove(); } })
  );
  if (!timeout) el.dataset.sticky = ''; // e.g. "update available" stays until acted on
  host.append(el);
  if (timeout) setTimeout(() => el.remove(), timeout);
  return el;
}

// Generic modal built on <dialog>. `build(close)` returns the body content.
// Resolves with whatever is passed to close(); Esc resolves null.
export function modal({ title, build }) {
  return new Promise((resolve) => {
    let result = null;
    const dlg = h('dialog', { class: 'modal', 'aria-labelledby': 'modal-title' });
    const close = (value = null) => { result = value; dlg.close(); };
    dlg.append(h('h2', { id: 'modal-title', text: title }), build(close));
    dlg.addEventListener('close', () => { dlg.remove(); resolve(result); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

// Confirm dialog. With `requireText`, the user must type it to enable the button.
export function confirmDialog({ title, body, confirmLabel = 'Confirm', danger = false, requireText }) {
  return modal({
    title,
    build(close) {
      const ok = h('button', { class: `btn ${danger ? 'btn-danger' : 'btn-primary'}`, type: 'submit', text: confirmLabel, disabled: Boolean(requireText) });
      const input = requireText && h('input', { class: 'input', autocomplete: 'off', 'aria-label': `Type ${requireText} to confirm` });
      if (input) input.addEventListener('input', () => { ok.disabled = input.value.trim() !== requireText; });
      const form = h('form', { method: 'dialog', class: 'stack' },
        ...[body].flat().map((p) => (typeof p === 'string' ? h('p', { text: p }) : p)),
        requireText && h('p', { class: 'muted' }, 'Type ', h('strong', { text: requireText }), ' to confirm.'),
        input,
        h('div', { class: 'modal-actions' },
          h('button', { class: 'btn btn-secondary', type: 'button', text: 'Cancel', onClick: () => close(false) }),
          ok)
      );
      form.addEventListener('submit', (e) => { e.preventDefault(); close(true); });
      return form;
    }
  });
}
