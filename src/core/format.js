// Display formatting (UI_SPECIFICATION §4, PRD NFR-10). Pure.

const TZ = 'Asia/Kuala_Lumpur';

export function formatDateTime(iso, locale = 'en-MY') {
  if (!iso) return '—';
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: TZ }).format(new Date(iso));
}

export function formatBytes(n) {
  if (n == null) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(i ? 1 : 0)} ${units[i]}`;
}

export function daysBetween(fromIso, to = new Date()) {
  return Math.floor((to - new Date(fromIso)) / 86_400_000);
}
