import crypto from 'crypto';

const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const SESSION_COOKIE_NAME = 'majin_session';

let _ephemeralFallbackSecret: string | null = null;

function getSigningSecret(): string {
  let raw = process.env.AUTH_SECRET || process.env.MAIL_RELAY_SECRET || process.env.DATABASE_URL;
  if (!raw) {
    if (!_ephemeralFallbackSecret) {
      console.warn('[Auth Warning]: AUTH_SECRET is not set. Using an ephemeral runtime secret (sessions will reset on restart).');
      _ephemeralFallbackSecret = crypto.randomBytes(32).toString('hex');
    }
    raw = _ephemeralFallbackSecret;
  }
  return crypto.createHash('sha256').update(`auth:${raw}`).digest('hex');
}

/**
 * Hash an admin password with a random 16-byte salt using scrypt.
 */
export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

/**
 * Constant-time verification supporting scrypt hashes and legacy plaintext defaults.
 */
export function verifyPassword(input: string, stored: string): boolean {
  if (!input || !stored) return false;
  if (stored.startsWith('scrypt$')) {
    const parts = stored.split('$');
    if (parts.length !== 3) return false;
    const [, salt, hashHex] = parts;
    const derived = crypto.scryptSync(input, salt, 64);
    const expected = Buffer.from(hashHex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  }
  const a = Buffer.from(input, 'utf8');
  const b = Buffer.from(stored, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Create a signed HMAC-SHA256 admin session token.
 */
export function createSessionToken(adminName: string): string {
  const payload = {
    sub: 'admin',
    name: adminName || 'Admin',
    exp: Date.now() + TOKEN_TTL_MS
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

/**
 * Verify and decode a signed admin session token.
 */
export function verifySessionToken(token?: string | null): { sub: string; name: string; exp: number } | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getSigningSecret())
    .update(encoded)
    .digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (!parsed || typeof parsed.exp !== 'number' || Date.now() > parsed.exp) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractTokenFromRequest(req: { headers?: Record<string, any> }): string | null {
  const authHeader = req.headers?.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookieHeader = req.headers?.cookie;
  if (typeof cookieHeader === 'string' && cookieHeader.length > 0) {
    const cookies = cookieHeader.split(';');
    for (const part of cookies) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const key = part.slice(0, idx).trim();
      const val = part.slice(idx + 1).trim();
      if (key === SESSION_COOKIE_NAME && val) {
        return decodeURIComponent(val);
      }
    }
  }
  return null;
}

// ─── Scoped Email OTP Store (password change, building deletion, etc.) ───────
interface ScopedOtpEntry {
  hash: string;
  expiresAt: number;
  attempts: number;
  targetEmail: string;
}
const scopedOtpStore = new Map<string, ScopedOtpEntry>();

export function issueScopedOtp(scope: string, targetEmail: string): { otp: string; expiresAt: number } {
  const otp = String(crypto.randomInt(100000, 1000000));
  const hash = crypto.createHash('sha256').update(otp).digest('hex');
  const expiresAt = Date.now() + OTP_TTL_MS;
  scopedOtpStore.set(scope, { hash, expiresAt, attempts: 0, targetEmail });
  return { otp, expiresAt };
}

export function verifyScopedOtp(scope: string, otpInput: string): { valid: boolean; error?: string } {
  const entry = scopedOtpStore.get(scope);
  if (!entry) {
    return { valid: false, error: 'Please request an Email OTP first.' };
  }
  if (Date.now() > entry.expiresAt) {
    scopedOtpStore.delete(scope);
    return { valid: false, error: 'OTP has expired. Please request a new OTP.' };
  }
  if (entry.attempts >= 5) {
    scopedOtpStore.delete(scope);
    return { valid: false, error: 'Too many invalid OTP attempts. Please request a new OTP.' };
  }
  const cleanOtp = String(otpInput || '').trim();
  if (!/^\d{6}$/.test(cleanOtp)) {
    entry.attempts += 1;
    return { valid: false, error: 'Enter a valid 6-digit OTP.' };
  }
  const providedHash = crypto.createHash('sha256').update(cleanOtp).digest('hex');
  const a = Buffer.from(providedHash, 'hex');
  const b = Buffer.from(entry.hash, 'hex');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    entry.attempts += 1;
    return { valid: false, error: 'Incorrect Email OTP.' };
  }
  scopedOtpStore.delete(scope); // Consume OTP on success
  return { valid: true };
}

export function issuePasswordChangeOtp(targetEmail: string): { otp: string; expiresAt: number } {
  return issueScopedOtp('password-change', targetEmail);
}

export function verifyPasswordChangeOtp(otpInput: string): { valid: boolean; error?: string } {
  return verifyScopedOtp('password-change', otpInput);
}

export function maskEmail(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return email;
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}${'*'.repeat(Math.max(2, local.length - visible.length))}@${domain}`;
}

// ─── Simple In-Memory Rate Limiter ───────────────────────────────────────────
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(key);
  if (!entry || now > entry.resetAt) {
    rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) {
    return false;
  }
  entry.count += 1;
  return true;
}
