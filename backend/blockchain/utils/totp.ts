import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PERIOD_MS = 30_000;

// 160 random bits fit exactly in 32 Base32 characters without padding.
function encodeSecret(bytes: Buffer) {
  let bits = 0;
  let pending = 0;
  let encoded = '';
  for (const byte of bytes) {
    pending = (pending << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      encoded += BASE32.charAt((pending >>> bits) & 31);
    }
  }
  return encoded;
}

export function newFactor() {
  const secret = randomBytes(20);
  const recovery = randomBytes(16).toString('hex');
  return { secret: secret.toString('hex'), recovery };
}

export function authenticatorUri(secret: string, account: string) {
  const key = encodeSecret(Buffer.from(secret, 'hex'));
  return `otpauth://totp/ZakatChain:${encodeURIComponent(account)}?issuer=ZakatChain&secret=${key}&digits=6&period=30&algorithm=SHA1`;
}

// RFC 6238 with the six digits supported by standard authenticator apps.
export function totpAtStep(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', Buffer.from(secret, 'hex')).update(counter).digest();
  const offset = mac.readUInt8(mac.length - 1) & 15;
  const truncated = mac.readUInt32BE(offset) & 0x7fffffff;
  return (truncated % 1_000_000).toString().padStart(6, '0');
}

export function verifyTotp(secret: string, code: string, lastStep: number, now = Date.now()) {
  if (!/^\d{6}$/.test(code)) return null;
  const step = Math.floor(now / PERIOD_MS);
  for (const candidate of [step, step - 1, step + 1]) {
    if (candidate <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(code), Buffer.from(totpAtStep(secret, candidate)))) return candidate;
  }
  return null;
}
