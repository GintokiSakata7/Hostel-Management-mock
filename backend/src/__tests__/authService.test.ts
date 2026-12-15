import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword,
  verifyPassword,
  createSessionToken,
  verifySessionToken,
  extractTokenFromRequest,
  issueScopedOtp,
  verifyScopedOtp,
  issuePasswordChangeOtp,
  verifyPasswordChangeOtp,
  maskEmail,
  checkRateLimit,
  SESSION_COOKIE_NAME,
} from '../services/authService';

describe('password hashing & verification', () => {
  it('hashes with salted scrypt and verifies matching password only', () => {
    const hash1 = hashPassword('MySecretPass#1');
    const hash2 = hashPassword('MySecretPass#1');

    assert.ok(hash1.startsWith('scrypt$'));
    assert.notEqual(hash1, hash2); // unique random salt per hash
    assert.equal(verifyPassword('MySecretPass#1', hash1), true);
    assert.equal(verifyPassword('WrongPass', hash1), false);
    assert.equal(verifyPassword('', hash1), false);
    assert.equal(verifyPassword('anything', 'scrypt$badformat'), false);
  });

  it('supports legacy plaintext equality check safely', () => {
    assert.equal(verifyPassword('admin123', 'admin123'), true);
    assert.equal(verifyPassword('admin124', 'admin123'), false);
  });
});

describe('session tokens and request extraction', () => {
  it('creates verifiable signed tokens and rejects tampered or malformed tokens', () => {
    const token = createSessionToken('Murali Admin');
    const decoded = verifySessionToken(token);
    assert.ok(decoded);
    assert.equal(decoded.sub, 'admin');
    assert.equal(decoded.name, 'Murali Admin');
    assert.ok(decoded.exp > Date.now());

    const [encoded, sig] = token.split('.');
    assert.equal(verifySessionToken(`${encoded}.tampered${sig.slice(8)}`), null);
    assert.equal(verifySessionToken('not-a-valid-token'), null);
    assert.equal(verifySessionToken(null), null);
  });

  it('extracts token from Authorization Bearer header or session cookie', () => {
    assert.equal(
      extractTokenFromRequest({ headers: { authorization: 'Bearer abc.def' } }),
      'abc.def'
    );
    assert.equal(
      extractTokenFromRequest({
        headers: { cookie: `theme=dark; ${SESSION_COOKIE_NAME}=tok%2E123; other=val` },
      }),
      'tok.123'
    );
    assert.equal(extractTokenFromRequest({ headers: { cookie: 'other=123' } }), null);
  });
});

describe('scoped OTP verification & email masking', () => {
  it('verifies a valid OTP once, consumes it, and isolates scopes', () => {
    const scopeA = `test-scope-a-${Date.now()}`;
    const scopeB = `test-scope-b-${Date.now()}`;

    assert.equal(verifyScopedOtp(scopeA, '123456').valid, false);

    const { otp } = issueScopedOtp(scopeA, 'owner@example.com');
    assert.match(otp, /^\d{6}$/);

    // Wrong scope does not verify
    assert.equal(verifyScopedOtp(scopeB, otp).valid, false);

    // Valid scope succeeds and consumes OTP
    assert.equal(verifyScopedOtp(scopeA, otp).valid, true);
    assert.equal(verifyScopedOtp(scopeA, otp).valid, false);
  });

  it('rejects malformed OTPs and invalidates after 5 failed attempts', () => {
    const { otp } = issuePasswordChangeOtp('hostel@example.com');

    assert.equal(verifyPasswordChangeOtp('123').valid, false); // attempt 1
    for (let i = 0; i < 4; i++) {
      assert.equal(verifyPasswordChangeOtp('000000').valid, false);
    }
    // 6th attempt even with real OTP should now be locked out
    const afterLockout = verifyPasswordChangeOtp(otp);
    assert.equal(afterLockout.valid, false);
    assert.match(afterLockout.error || '', /Too many invalid OTP attempts/i);
  });

  it('masks email addresses and enforces per-key rate limits', () => {
    assert.equal(maskEmail('hostelvmr@gmail.com'), 'ho*******@gmail.com');
    assert.equal(maskEmail('ab@x.com'), 'ab**@x.com');

    const key = `rl-test-${Date.now()}`;
    assert.equal(checkRateLimit(key, 2, 10_000), true);
    assert.equal(checkRateLimit(key, 2, 10_000), true);
    assert.equal(checkRateLimit(key, 2, 10_000), false);
  });
});
