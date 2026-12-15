import React, { useEffect, useState } from 'react';
import { Lock, Eye, EyeOff, ShieldCheck, KeyRound, AlertCircle, ArrowRight, Sun, Moon, Mail, ArrowLeft, CheckCircle2, Clock } from 'lucide-react';
import { useSettings } from './SettingsContext';
import { setAuthSession } from '../utils/authSession';

interface AdminLockScreenProps {
  onUnlock: () => void;
  isLightMode?: boolean;
  onToggleTheme?: () => void;
}

export default function AdminLockScreen({ onUnlock, isLightMode, onToggleTheme }: AdminLockScreenProps) {
  const { settings } = useSettings();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(false);

  // Forgot-password recovery states
  const [view, setView] = useState<'login' | 'forgot-send' | 'forgot-reset'>('login');
  const [sendingOtp, setSendingOtp] = useState(false);
  const [maskedEmail, setMaskedEmail] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [otp, setOtp] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [resetting, setResetting] = useState(false);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = setTimeout(() => setCooldownSec(c => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldownSec]);

  const hostelName = settings?.hostelName || 'Majin Hostel';

  const handleSuccessfulAuth = (token: string, adminName = 'Admin') => {
    setAuthSession(token, adminName);
    onUnlock();
  };

  const handleUnlock = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!password.trim()) {
      setError('Please enter your admin password.');
      triggerShake();
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/admin/verify-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: password.trim() })
      });

      const data = await res.json();
      if (res.ok && data.success && data.token) {
        handleSuccessfulAuth(data.token, data.adminName || 'Admin');
      } else {
        setError(data.error || 'Incorrect admin password. Please try again.');
        triggerShake();
      }
    } catch (err: any) {
      setError('Connection error: ' + err.message);
      triggerShake();
    } finally {
      setLoading(false);
    }
  };

  const triggerShake = () => {
    setShake(true);
    setTimeout(() => setShake(false), 500);
  };

  const requestRecoveryOtp = async (): Promise<boolean> => {
    setSendingOtp(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/forgot-password/send-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setMaskedEmail(data.maskedEmail || 'your hostel email');
        setCooldownSec(60);
        return true;
      }
      setError(data.error || 'Failed to send recovery OTP');
      triggerShake();
      return false;
    } catch (err: any) {
      setError('Connection error: ' + err.message);
      triggerShake();
      return false;
    } finally {
      setSendingOtp(false);
    }
  };

  const handleSendRecoveryOtp = async () => {
    const ok = await requestRecoveryOtp();
    if (ok) {
      setOtp('');
      setNewPassword('');
      setConfirmPassword('');
      setView('forgot-reset');
    }
  };

  const handleResetWithOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(otp.trim())) {
      setError('Enter the 6-digit OTP sent to your email.');
      triggerShake();
      return;
    }
    if (!newPassword.trim() || newPassword.trim().length < 4) {
      setError('New password must be at least 4 characters.');
      triggerShake();
      return;
    }
    if (newPassword.trim() !== confirmPassword.trim()) {
      setError('Passwords do not match.');
      triggerShake();
      return;
    }

    setResetting(true);
    try {
      const res = await fetch('/api/admin/forgot-password/reset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          otp: otp.trim(),
          newPassword: newPassword.trim(),
          confirmPassword: confirmPassword.trim()
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success && data.token) {
        handleSuccessfulAuth(data.token, data.adminName || 'Admin');
      } else {
        setError(data.error || 'Failed to reset password');
        triggerShake();
      }
    } catch (err: any) {
      setError('Connection error: ' + err.message);
      triggerShake();
    } finally {
      setResetting(false);
    }
  };

  return (
    <div style={{
      position: 'fixed',
      inset: 0,
      zIndex: 99999,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      background: 'var(--bg-dark)',
      padding: '1.25rem',
      fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif"
    }}>
      {/* Theme Toggle Button */}
      {onToggleTheme && (
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label="Toggle theme"
          title={isLightMode ? 'Switch to Dark Theme' : 'Switch to Light Theme'}
          className="icon-btn"
          style={{
            position: 'fixed',
            top: '1.25rem',
            right: '1.25rem',
            background: 'var(--modal-bg)',
            border: '1px solid var(--border-light)',
            color: 'var(--text-main)',
            boxShadow: '0 4px 14px rgba(0, 0, 0, 0.08)'
          }}
        >
          {isLightMode ? <Moon size={18} /> : <Sun size={18} />}
        </button>
      )}

      {/* Main Lock Card */}
      <div style={{
        position: 'relative',
        width: '100%',
        maxWidth: 420,
        background: 'var(--modal-bg)',
        border: '1px solid var(--border-light)',
        borderRadius: 24,
        padding: '2.5rem 2rem',
        boxShadow: 'var(--modal-shadow)',
        animation: shake ? 'shake 0.45s ease-in-out' : 'fadeIn 0.4s ease-out',
        textAlign: 'center'
      }}>
        {/* Avatar Badge */}
        <div style={{
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          position: 'relative',
          marginBottom: '1.25rem'
        }}>
          <div style={{
            width: 72,
            height: 72,
            borderRadius: 22,
            background: 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)',
            color: '#ffffff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '2.2rem',
            fontWeight: 800,
            boxShadow: '0 8px 24px rgba(249, 115, 22, 0.3)'
          }}>
            A
          </div>
          <div style={{
            position: 'absolute',
            bottom: -4,
            right: -4,
            background: 'var(--modal-bg)',
            border: '2px solid var(--primary)',
            borderRadius: '50%',
            width: 24,
            height: 24,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'var(--primary)'
          }}>
            <Lock size={12} />
          </div>
        </div>

        {/* Header Titles */}
        <h1 style={{
          margin: '0 0 6px 0',
          fontSize: '1.5rem',
          fontWeight: 800,
          color: 'var(--text-main)',
          letterSpacing: '-0.02em'
        }}>
          {hostelName}
        </h1>
        <p style={{
          margin: '0 0 1.75rem 0',
          fontSize: '0.85rem',
          color: 'var(--text-muted)',
          lineHeight: 1.4
        }}>
          Administrator Security Gate · Enter password to unlock portal
        </p>

        {/* Error Alert */}
        {error && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '10px 14px',
            borderRadius: 12,
            background: 'rgba(239, 68, 68, 0.12)',
            border: '1px solid rgba(239, 68, 68, 0.3)',
            color: 'var(--danger)',
            fontSize: '0.82rem',
            marginBottom: '1.25rem',
            textAlign: 'left'
          }}>
            <AlertCircle size={16} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        {/* Password Form / Recovery Flow */}
        {view === 'login' ? (
          <>
            <form onSubmit={handleUnlock} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div style={{ position: 'relative' }}>
                <div style={{
                  position: 'absolute',
                  left: 14,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--text-muted)',
                  display: 'flex',
                  alignItems: 'center'
                }}>
                  <KeyRound size={18} />
                </div>

                <input
                  type={showPassword ? 'text' : 'password'}
                  autoFocus
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter admin password…"
                  style={{
                    width: '100%',
                    padding: '14px 44px 14px 44px',
                    borderRadius: 14,
                    background: 'var(--surface-input)',
                    border: error ? '1.5px solid var(--danger)' : '1px solid var(--border-light)',
                    color: 'var(--text-main)',
                    fontSize: '0.95rem',
                    outline: 'none',
                    boxSizing: 'border-box',
                    transition: 'border-color 0.2s, box-shadow 0.2s'
                  }}
                  onFocus={(e) => {
                    if (!error) e.target.style.borderColor = 'var(--primary)';
                    e.target.style.boxShadow = '0 0 0 3px rgba(249,115,22,0.18)';
                  }}
                  onBlur={(e) => {
                    if (!error) e.target.style.borderColor = 'var(--border-light)';
                    e.target.style.boxShadow = 'none';
                  }}
                />

                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  title={showPassword ? "Hide password" : "Show password"}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                  style={{
                    position: 'absolute',
                    right: 12,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    color: 'var(--text-muted)',
                    cursor: 'pointer',
                    padding: 6,
                    display: 'flex',
                    alignItems: 'center',
                    zIndex: 2
                  }}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="primary-btn"
                style={{
                  width: '100%',
                  padding: '14px',
                  borderRadius: 14,
                  fontSize: '0.95rem',
                  fontWeight: 700,
                  cursor: loading ? 'not-allowed' : 'pointer',
                  justifyContent: 'center'
                }}
              >
                {loading ? (
                  <span>Verifying credentials…</span>
                ) : (
                  <>
                    <ShieldCheck size={18} />
                    <span>Unlock Portal</span>
                    <ArrowRight size={16} />
                  </>
                )}
              </button>
            </form>

            <div style={{ marginTop: '1.15rem' }}>
              <button
                type="button"
                onClick={() => { setError(null); setView('forgot-send'); }}
                style={{
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-muted)',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  textDecoration: 'underline',
                  textUnderlineOffset: 3
                }}
              >
                Forgot password? Reset via Email OTP
              </button>
            </div>
          </>
        ) : view === 'forgot-send' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', textAlign: 'left' }}>
            <div style={{
              padding: '12px 14px',
              borderRadius: 12,
              background: 'var(--surface-input)',
              border: '1px solid var(--border-light)',
              fontSize: '0.82rem',
              color: 'var(--text-muted)',
              lineHeight: 1.5
            }}>
              We will email a 6-digit recovery OTP to your configured <strong>Hostel / Admin Email</strong> so you can set a new password.
            </div>
            <div style={{ display: 'flex', gap: '0.65rem' }}>
              <button
                type="button"
                className="secondary-btn"
                disabled={sendingOtp}
                onClick={() => { setError(null); setView('login'); }}
                style={{ padding: '12px 14px' }}
              >
                <ArrowLeft size={15} /> Back
              </button>
              <button
                type="button"
                className="primary-btn"
                disabled={sendingOtp}
                onClick={handleSendRecoveryOtp}
                style={{ flex: 1, justifyContent: 'center', padding: '12px 16px' }}
              >
                {sendingOtp ? <Clock size={16} className="animate-spin" /> : <Mail size={16} />}
                <span>{sendingOtp ? 'Sending OTP…' : 'Send Recovery OTP'}</span>
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleResetWithOtp} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', textAlign: 'left' }}>
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '9px 12px',
              borderRadius: 10,
              background: 'rgba(34, 197, 94, 0.1)',
              border: '1px solid rgba(34, 197, 94, 0.25)',
              color: 'var(--success)',
              fontSize: '0.78rem'
            }}>
              <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
              <span>OTP sent to <strong>{maskedEmail}</strong>.</span>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 5 }}>
                <label style={{ fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)' }}>6-Digit Email OTP</label>
                <button
                  type="button"
                  disabled={sendingOtp || cooldownSec > 0}
                  onClick={requestRecoveryOtp}
                  style={{
                    background: 'none',
                    border: 'none',
                    padding: 0,
                    color: cooldownSec > 0 ? 'var(--text-muted)' : 'var(--primary)',
                    fontSize: '0.72rem',
                    fontWeight: 700,
                    cursor: sendingOtp || cooldownSec > 0 ? 'not-allowed' : 'pointer'
                  }}
                >
                  {sendingOtp ? 'Sending…' : cooldownSec > 0 ? `Resend in ${cooldownSec}s` : 'Resend OTP'}
                </button>
              </div>
              <input
                type="text"
                inputMode="numeric"
                autoFocus
                maxLength={6}
                value={otp}
                onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Enter 6-digit OTP"
                className="custom-input"
                style={{
                  letterSpacing: otp.length > 0 ? '0.3em' : 'normal',
                  fontWeight: otp.length > 0 ? 800 : 500,
                  textAlign: otp.length > 0 ? 'center' : 'left'
                }}
              />
            </div>

            <div style={{ position: 'relative' }}>
              <input
                type={showNew ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (min. 4 chars)"
                className="custom-input"
                style={{ paddingRight: '42px', boxSizing: 'border-box' }}
              />
              <button
                type="button"
                onClick={() => setShowNew(!showNew)}
                aria-label={showNew ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                  padding: 5
                }}
              >
                {showNew ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>

            <input
              type={showNew ? 'text' : 'password'}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Confirm new password"
              className="custom-input"
              style={{ boxSizing: 'border-box' }}
            />

            <div style={{ display: 'flex', gap: '0.65rem', marginTop: 2 }}>
              <button
                type="button"
                className="secondary-btn"
                disabled={resetting}
                onClick={() => { setError(null); setView('login'); }}
                style={{ padding: '11px 14px' }}
              >
                <ArrowLeft size={15} /> Back
              </button>
              <button
                type="submit"
                disabled={resetting}
                className="primary-btn"
                style={{ flex: 1, justifyContent: 'center', padding: '11px 16px' }}
              >
                {resetting ? <Clock size={15} className="animate-spin" /> : <ShieldCheck size={16} />}
                <span>{resetting ? 'Resetting…' : 'Reset & Unlock'}</span>
              </button>
            </div>
          </form>
        )}
      </div>

      <style>{`
        @keyframes shake {
          0%, 100% { transform: translateX(0); }
          20%, 60% { transform: translateX(-8px); }
          40%, 80% { transform: translateX(8px); }
        }
      `}</style>
    </div>
  );
}
