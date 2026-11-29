// Web Crypto primitives. See SYSTEM_ARCHITECTURE §5.
import { toB64, fromB64, toBase32, fromBase32 } from './encoding.js';

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const PBKDF2_ITERATIONS = 600_000;
const RECOVERY_BYTES = 20; // 160 bits -> 32 base32 characters

export function randomBytes(n) {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

async function pbkdf2(passphrase, salt, iterations, algorithm, usages) {
  const base = await subtle.importKey('raw', enc.encode(passphrase.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, algorithm, false, usages);
}

// Key-encryption key from the passphrase, used only to wrap/unwrap the DEK.
export function deriveKek(passphrase, salt, iterations = PBKDF2_ITERATIONS) {
  return pbkdf2(passphrase, salt, iterations, { name: 'AES-KW', length: 256 }, ['wrapKey', 'unwrapKey']);
}

// Key-encryption key from the recovery key. It is already high-entropy, so HKDF is enough.
export async function deriveRecoveryKek(recoveryBytes, salt) {
  const base = await subtle.importKey('raw', recoveryBytes, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: enc.encode('fintrack-recovery-v1') },
    base, { name: 'AES-KW', length: 256 }, false, ['wrapKey', 'unwrapKey']
  );
}

// AES-GCM key straight from a passphrase (backup files).
export function derivePassphraseKey(passphrase, salt, iterations = PBKDF2_ITERATIONS) {
  return pbkdf2(passphrase, salt, iterations, { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']);
}

// Extractable only so it can be wrapped; normal use unwraps it as non-extractable.
export function generateDek() {
  return subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
}

export async function wrapDek(dek, kek) {
  return toB64(await subtle.wrapKey('raw', dek, kek, 'AES-KW'));
}

// Throws if the KEK is wrong (AES-KW has a built-in integrity check).
export function unwrapDek(wrappedB64, kek, extractable = false) {
  return subtle.unwrapKey('raw', fromB64(wrappedB64), kek, 'AES-KW', { name: 'AES-GCM' }, extractable, ['encrypt', 'decrypt']);
}

export async function encryptBytes(key, bytes, aad) {
  const iv = randomBytes(12);
  const params = { name: 'AES-GCM', iv };
  if (aad != null) params.additionalData = enc.encode(aad);
  const data = new Uint8Array(await subtle.encrypt(params, key, bytes));
  return { iv, data };
}

// Throws on wrong key, wrong AAD or any modified byte.
export async function decryptBytes(key, iv, data, aad) {
  const params = { name: 'AES-GCM', iv };
  if (aad != null) params.additionalData = enc.encode(aad);
  return new Uint8Array(await subtle.decrypt(params, key, data));
}

export function encryptJson(key, obj, aad) {
  return encryptBytes(key, enc.encode(JSON.stringify(obj)), aad);
}

export async function decryptJson(key, { iv, data }, aad) {
  return JSON.parse(dec.decode(await decryptBytes(key, iv, data, aad)));
}

export async function sha256B64(str) {
  return toB64(await subtle.digest('SHA-256', enc.encode(str)));
}

export function generateRecoveryKey() {
  const bytes = randomBytes(RECOVERY_BYTES);
  const code = toBase32(bytes).match(/.{4}/g).join('-');
  return { bytes, code };
}

export function parseRecoveryKey(code) {
  const bytes = fromBase32(code);
  if (bytes.length !== RECOVERY_BYTES) throw new Error('Recovery key must be 32 characters');
  return bytes;
}

// PRD/UI §3.1: at least 12 characters, or a passphrase of 4+ words.
export function passphraseStrength(p) {
  const words = p.trim().split(/\s+/).filter((w) => w.length >= 3);
  if (p.length >= 12 || words.length >= 4) {
    const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^\w\s]/].filter((r) => r.test(p)).length;
    const strong = p.length >= 16 || words.length >= 5 || classes >= 3;
    return { ok: true, label: strong ? 'Strong' : 'OK' };
  }
  return { ok: false, label: 'Use at least 12 characters, or 4+ words' };
}
