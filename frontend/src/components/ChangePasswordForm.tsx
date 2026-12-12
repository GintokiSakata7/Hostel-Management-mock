import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, AlertCircle, ShieldCheck, Mail, Clock, CheckCircle2 } from 'lucide-react';
import { useToast } from './ToastContext';
import { setAuthSession } from '../utils/authSession';

interface ChangePasswordFormProps {
  onSuccess?: () => void;
}

export default function ChangePasswordForm({ onSuccess }: ChangePasswordFormProps) {
  const { showToast } = useToast();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [otp, setOtp] = useState('');

  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);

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

  const handleSendOtp = async () => {
    if (cooldownSec > 0) return;
    setError(null);
    setSendingOtp(true);
    try {
      const res = await fetch('/api/admin/send-password-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setOtpSentTo(data.maskedEmail || 'admin email');
        setCooldownSec(60);
        showToast(data.message || '6-digit verification OTP sent to your email!', 'success');
      } else {
        setError(data.error || 'Failed to send Email OTP');
      }
    } catch (err: any) {
      setError('Failed to send OTP: ' + err.message);
    } finally {
      setSendingOtp(false);
    }
  };

  const handleUpdatePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!currentPassword) {
      setError('Please enter your current password.');
      return;
    }
    if (!newPassword || newPassword.trim().length < 4) {
      setError('New password must be at least 4 characters.');
      return;
    }
    if (!confirmPassword) {
      setError('Please confirm your new password.');
      return;
    }
    if (newPassword.trim() !== confirmPassword.trim()) {
      setError('New password and confirm password do not match.');
      return;
    }
    if (!/^\d{6}$/.test(otp.trim())) {
      setError('Please request and enter the 6-digit Email OTP.');
      return;
    }

    setUpdating(true);
    try {
      const res = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currentPassword,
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
        showToast('Admin password updated successfully!', 'success');
        setCurrentPassword('');
        setNewPassword('');
        setConfirmPassword('');
        setOtp('');
        setOtpSentTo(null);
        setCooldownSec(0);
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
          fontWeight: 500,
          marginBottom: '1rem'
        }}>
          <AlertCircle size={15} style={{ flexShrink: 0 }} />
          <span>{error}</span>
        </div>
      )}

      {otpSentTo && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '10px 12px',
          borderRadius: 12,
          background: 'rgba(34, 197, 94, 0.1)',
          border: '1px solid rgba(34, 197, 94, 0.28)',
          color: 'var(--success)',
          fontSize: '0.8rem',
          marginBottom: '1rem'
        }}>
          <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
          <span>OTP sent to <strong>{otpSentTo}</strong> (valid for 10 minutes).</span>
        </div>
      )}

      <form onSubmit={handleUpdatePassword} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div>
          <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6 }}>
            Current Password
          </label>
          <div style={{ position: 'relative' }}>
            <input
              type={showCurrent ? 'text' : 'password'}
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Enter current password"
              className="custom-input"
              style={{ paddingRight: '42px', boxSizing: 'border-box' }}
            />
            <button
              type="button"
              onClick={() => setShowCurrent(!showCurrent)}
              aria-label={showCurrent ? 'Hide password' : 'Show password'}
              style={eyeBtnStyle}
            >
              {showCurrent ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>

        <div className="responsive-grid-2" style={{ gap: '0.9rem' }}>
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
              Confirm New Password
            </label>
            <div style={{ position: 'relative' }}>
              <input
                type={showConfirm ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm password"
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
            marginTop: '-0.45rem',
            color: passwordsMatch ? 'var(--success)' : 'var(--danger)',
            display: 'flex',
            alignItems: 'center',
            gap: 5
          }}>
            {passwordsMatch ? <CheckCircle2 size={13} /> : <AlertCircle size={13} />}
            <span>{passwordsMatch ? 'Passwords match' : 'Passwords do not match'}</span>
          </div>
        )}

        {/* Email OTP Verification Row */}
        <div style={{
          background: 'var(--surface-3)',
          border: '1px solid var(--border-dim)',
          borderRadius: 14,
          padding: '0.9rem 1rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '0.6rem'
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <label style={{ fontSize: '0.78rem', fontWeight: 700, color: 'var(--text-main)', margin: 0 }}>
              Email Verification OTP
            </label>
            <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
              6-digit code · 10 min expiry
            </span>
          </div>
          <div style={{ display: 'flex', gap: '0.65rem', alignItems: 'stretch', flexWrap: 'wrap' }}>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="Enter 6-digit OTP"
              className="custom-input"
              style={{
                flex: 1,
                minWidth: 150,
                letterSpacing: otp.length > 0 ? '0.28em' : 'normal',
                fontWeight: otp.length > 0 ? 800 : 500,
                textAlign: otp.length > 0 ? 'center' : 'left'
              }}
            />
            <button
              type="button"
              onClick={handleSendOtp}
              disabled={sendingOtp || cooldownSec > 0}
              style={{
                whiteSpace: 'nowrap',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                padding: '0 16px',
                minHeight: 42,
                borderRadius: 12,
                border: '1px solid rgba(249, 115, 22, 0.42)',
                background: 'rgba(249, 115, 22, 0.12)',
                color: 'var(--primary)',
                fontSize: '0.82rem',
                fontWeight: 700,
                cursor: sendingOtp || cooldownSec > 0 ? 'not-allowed' : 'pointer',
                opacity: sendingOtp || cooldownSec > 0 ? 0.6 : 1,
                transition: 'all 0.2s'
              }}
            >
              {sendingOtp ? <Clock size={14} className="animate-spin" /> : <Mail size={14} />}
              <span>
                {sendingOtp
                  ? 'Sending…'
                  : cooldownSec > 0
                    ? `Resend (${cooldownSec}s)`
                    : otpSentTo
                      ? 'Resend OTP'
                      : 'Send Email OTP'}
              </span>
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={updating}
          className="primary-btn"
          style={{
            marginTop: '0.2rem',
            padding: '12px 18px',
            borderRadius: 12,
            fontSize: '0.9rem',
            fontWeight: 700,
            cursor: updating ? 'not-allowed' : 'pointer',
            justifyContent: 'center',
            width: '100%'
          }}
        >
          {updating ? 'Updating password…' : (
            <>
              <ShieldCheck size={17} />
              <span>Update Admin Password</span>
            </>
          )}
        </button>
      </form>
    </div>
  );
}
