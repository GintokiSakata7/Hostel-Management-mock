import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, AlertCircle, ShieldCheck, Clock, CheckCircle2, ArrowLeft } from 'lucide-react';
import { useToast } from './ToastContext';
import { setAuthSession } from '../utils/authSession';

interface ChangePasswordFormProps {
  onSuccess?: () => void;
}

export default function ChangePasswordForm({ onSuccess }: ChangePasswordFormProps) {
  const { showToast } = useToast();

  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otp, setOtp] = useState('');

  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

  const [step, setStep] = useState<'password' | 'otp'>('password');
  const [sendingOtp, setSendingOtp] = useState(false);
  const [otpSentTo, setOtpSentTo] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = setTimeout(() => setCooldownSec(c => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldownSec]);

  const passwordsEntered = newPassword.length > 0 && confirmPassword.length > 0;
  const passwordsMatch = passwordsEntered && newPassword.trim() === confirmPassword.trim();
  const passwordsMismatch = passwordsEntered && newPassword.trim() !== confirmPassword.trim();

  const requestOtp = async (): Promise<boolean> => {
    setSendingOtp(true);
    try {
      const res = await fetch('/api/admin/send-password-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setOtpSentTo(data.maskedEmail || 'your email');
        setCooldownSec(60);
        showToast(data.message || '6-digit OTP sent to your email!', 'success');
        return true;
      }
      setError(data.error || 'Failed to send Email OTP');
      return false;
    } catch (err: any) {
      setError('Failed to send OTP: ' + err.message);
      return false;
    } finally {
      setSendingOtp(false);
    }
  };

  const handleRequestPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!newPassword || newPassword.trim().length < 4) {
      setError('Password must be at least 4 characters.');
      return;
    }
    if (!confirmPassword) {
      setError('Please confirm your new password.');
      return;
    }
    if (newPassword.trim() !== confirmPassword.trim()) {
      setError('Passwords do not match.');
      return;
    }

    const ok = await requestOtp();
    if (ok) {
      setOtp('');
      setStep('otp');
    }
  };

  const handleConfirmWithOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!/^\d{6}$/.test(otp.trim())) {
      setError('Enter the 6-digit OTP sent to your email.');
      return;
    }

    setUpdating(true);
    try {
      const res = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          newPassword: newPassword.trim(),
          confirmPassword: confirmPassword.trim(),
          otp: otp.trim()
        })
      });

      const data = await res.json();
      if (res.ok && data.success) {
        if (data.token) {
          setAuthSession(data.token, 'Admin');
        }
        showToast('Password updated successfully!', 'success');
        setNewPassword('');
        setConfirmPassword('');
        setOtp('');
        setOtpSentTo(null);
        setCooldownSec(0);
        setStep('password');
        onSuccess?.();
      } else {
        setError(data.error || 'Failed to update password');
      }
    } catch (err: any) {
      setError('Error updating password: ' + err.message);
    } finally {
      setUpdating(false);
    }
  };

  const eyeBtnStyle: React.CSSProperties = {
    position: 'absolute',
    right: 10,
    top: '50%',
    transform: 'translateY(-50%)',
    background: 'none',
    border: 'none',
    color: 'var(--text-muted)',
    cursor: 'pointer',
    padding: 5,
    display: 'flex',
    alignItems: 'center'
  };

  return (
    <div>
      {error && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '10px 12px',
          borderRadius: 12,
          background: 'rgba(239, 68, 68, 0.1)',
          border: '1px solid rgba(239, 68, 68, 0.3)',
          color: 'var(--danger)',
          fontSize: '0.8rem',
          marginBottom: '1rem'
        }}>
          <AlertCircle size={15} style={{ flexShrink: 0 }} />
          <span>{error}</span>
        </div>
      )}

      {step === 'password' ? (
        <form onSubmit={handleRequestPasswordChange} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
          <div className="responsive-grid-2" style={{ gap: '0.85rem' }}>
            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                New Password
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showNew ? 'text' : 'password'}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="Min. 4 characters"
                  className="custom-input"
                  style={{ paddingRight: '42px', boxSizing: 'border-box' }}
                />
                <button
                  type="button"
                  onClick={() => setShowNew(!showNew)}
                  aria-label={showNew ? 'Hide password' : 'Show password'}
                  style={eyeBtnStyle}
                >
                  {showNew ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
                Confirm Password
              </label>
              <div style={{ position: 'relative' }}>
                <input
                  type={showConfirm ? 'text' : 'password'}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-type password"
                  className={`custom-input ${passwordsMismatch ? 'input-error' : ''}`}
                  style={{ paddingRight: '42px', boxSizing: 'border-box' }}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirm(!showConfirm)}
                  aria-label={showConfirm ? 'Hide password' : 'Show password'}
                  style={eyeBtnStyle}
                >
                  {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>
          </div>

          {(passwordsMatch || passwordsMismatch) && (
            <div style={{
              fontSize: '0.74rem',
              fontWeight: 600,
              marginTop: '-0.35rem',
              color: passwordsMatch ? 'var(--success)' : 'var(--danger)',
              display: 'flex',
              alignItems: 'center',
              gap: 5
            }}>
              {passwordsMatch ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
              <span>{passwordsMatch ? 'Passwords match' : 'Passwords do not match'}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={sendingOtp}
            className="primary-btn"
            style={{
              padding: '11px 18px',
              borderRadius: 12,
              fontSize: '0.88rem',
              fontWeight: 700,
              cursor: sendingOtp ? 'not-allowed' : 'pointer',
              justifyContent: 'center',
              width: '100%'
            }}
          >
            {sendingOtp ? <Clock size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
            <span>{sendingOtp ? 'Sending OTP…' : 'Change Password'}</span>
          </button>
        </form>
      ) : (
        <form onSubmit={handleConfirmWithOtp} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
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
            <span>Enter the 6-digit OTP sent to <strong>{otpSentTo}</strong>.</span>
          </div>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-muted)', margin: 0 }}>
                Email OTP
              </label>
              <button
                type="button"
                disabled={sendingOtp || cooldownSec > 0}
                onClick={() => { setError(null); requestOtp(); }}
                style={{
                  background: 'none',
                  border: 'none',
                  padding: 0,
                  color: cooldownSec > 0 ? 'var(--text-muted)' : 'var(--primary)',
                  fontSize: '0.74rem',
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

          <div style={{ display: 'flex', gap: '0.65rem' }}>
            <button
              type="button"
              className="secondary-btn"
              onClick={() => { setStep('password'); setOtp(''); setError(null); }}
              style={{ padding: '10px 14px' }}
            >
              <ArrowLeft size={15} /> Back
            </button>
            <button
              type="submit"
              disabled={updating}
              className="primary-btn"
              style={{ flex: 1, justifyContent: 'center', padding: '10px 16px' }}
            >
              {updating ? <Clock size={15} className="animate-spin" /> : <ShieldCheck size={16} />}
              <span>{updating ? 'Saving…' : 'Verify & Save'}</span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
