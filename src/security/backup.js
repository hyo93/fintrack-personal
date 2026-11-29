// Encrypted backup file. Format: SYSTEM_ARCHITECTURE §5.3.
import { PBKDF2_ITERATIONS, randomBytes, derivePassphraseKey, decryptBytes, sha256B64 } from './crypto.js';
import { toB64, fromB64 } from './encoding.js';
import { canonicalize, countRecords } from '../core/canonical.js';

export const BACKUP_FORMAT = 'fintrack-backup';
export const BACKUP_FORMAT_VERSION = 1;

export class BackupError extends Error {
  constructor(message) {
    super(message);
    this.name = 'BackupError';
  }
}

async function gzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

// The header (everything except the payload) is bound to the ciphertext as AAD,
// so editing any header field also makes decryption fail.
const headerAad = (header) => canonicalize(header);

// data: { storeName: [records] }
export async function createBackup(data, { passphrase, appVersion, schemaVersion, now = () => new Date(), iterations = PBKDF2_ITERATIONS }) {
  const inner = { stores: data, counts: countRecords(data), checksum: await sha256B64(canonicalize(data)) };
  const compressed = await gzip(new TextEncoder().encode(JSON.stringify(inner)));
  const salt = randomBytes(16);
  const key = await derivePassphraseKey(passphrase, salt, iterations);
  const iv = randomBytes(12);
  const header = {
    format: BACKUP_FORMAT,
    formatVersion: BACKUP_FORMAT_VERSION,
    appVersion,
    schemaVersion,
    createdAt: now().toISOString(),
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toB64(salt) },
    cipher: { name: 'AES-GCM', iv: toB64(iv) }
  };
  const { data: ct } = await encryptWithIv(key, iv, compressed, headerAad(header));
  return { ...header, payload: toB64(ct) };
}

async function encryptWithIv(key, iv, bytes, aad) {
  const data = new Uint8Array(await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) }, key, bytes));
  return { iv, data };
}

// Accepts the parsed JSON object or its text. Writes nothing; the caller decides what to do with the data.
export async function readBackup(file, passphrase) {
  let obj = file;
  if (typeof file === 'string') {
    try { obj = JSON.parse(file); } catch { throw new BackupError('This is not a FinTrack backup file.'); }
  }
  if (!obj || obj.format !== BACKUP_FORMAT || typeof obj.payload !== 'string' || !obj.kdf || !obj.cipher) {
    throw new BackupError('This is not a FinTrack backup file.');
  }
  if (obj.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new BackupError('This backup was made by a newer version of FinTrack. Update the app first.');
  }
  const { payload, ...header } = obj;
  let compressed;
  try {
    const key = await derivePassphraseKey(passphrase, fromB64(header.kdf.salt), header.kdf.iterations);
    compressed = await decryptBytes(key, fromB64(header.cipher.iv), fromB64(payload), headerAad(header));
  } catch {
    throw new BackupError('Wrong backup passphrase, or the file is damaged.');
  }
  let inner;
  try {
    inner = JSON.parse(new TextDecoder().decode(await gunzip(compressed)));
  } catch {
    throw new BackupError('Backup contents could not be read.');
  }
  const checksum = await sha256B64(canonicalize(inner.stores));
  if (checksum !== inner.checksum || canonicalize(countRecords(inner.stores)) !== canonicalize(inner.counts)) {
    throw new BackupError('Backup failed its integrity check. Nothing was restored.');
  }
  return { header, data: inner.stores, counts: inner.counts };
}

export function backupFilename(now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `fintrack-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}.fintrack.json`;
}
