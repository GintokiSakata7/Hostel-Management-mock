import React, { useState } from 'react';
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
  const [updating, setUpdating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSendOtp = async () => {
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

  return (
    <div>
      {error && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '8px 12px',
          borderRadius: 10,
          background: 'rgba(239, 68, 68, 0.12)',
          border: '1px solid rgba(239, 68, 68, 0.3)',
          color: 'var(--danger)',
          fontSize: '0.8rem',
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
          padding: '8px 12px',
          borderRadius: 10,
          background: 'rgba(34, 197, 94, 0.1)',
          border: '1px solid rgba(34, 197, 94, 0.28)',
          color: 'var(--success)',
          fontSize: '0.78rem',
          marginBottom: '1rem'
        }}>
          <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
          <span>OTP sent to <strong>{otpSentTo}</strong> (valid for 10 minutes).</span>
        </div>
      )}

      <form onSubmit={handleUpdatePassword} style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
        <div>
          <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
            Current Password
          </label>
          <div style={{ position: 'relative' }}>
            <input
              type={showCurrent ? 'text' : 'password'}
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Enter current password…"
              className="custom-input"
              style={{ paddingRight: '40px' }}
            />
            <button
              type="button"
              onClick={() => setShowCurrent(!showCurrent)}
              aria-label={showCurrent ? 'Hide password' : 'Show password'}
              style={{
                position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)',
                background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 4, display: 'flex'
              }}
            >
              {showCurrent ? <EyeOff size={16} /> : <Eye size={16} />}
            </button>
          </div>
        </div>

        <div className="responsive-grid-2" style={{ gap: '0.85rem' }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
              New Password
            </label>
            <div style={{ position: 'relative' }}>
              <input
                type={showNew ? 'text' : 'password'}
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="Min. 4 characters…"
                className="custom-input"
                style={{ paddingRight: '40px' }}
              />
              <button
                type="button"
                onClick={() => setShowNew(!showNew)}
                aria-label={showNew ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)',
                  background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 4, display: 'flex'
                }}
              >
                {showNew ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div>
            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
              Confirm New Password
            </label>
            <div style={{ position: 'relative' }}>
              <input
                type={showConfirm ? 'text' : 'password'}
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-type new password…"
                className="custom-input"
                style={{ paddingRight: '40px' }}
              />
              <button
                type="button"
                onClick={() => setShowConfirm(!showConfirm)}
                aria-label={showConfirm ? 'Hide password' : 'Show password'}
                style={{
                  position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)',
                  background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 4, display: 'flex'
                }}
              >
                {showConfirm ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>
        </div>

        {/* Email OTP Verification Row */}
        <div>
          <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4 }}>
            Email Verification OTP (6-digit code)
          </label>
          <div style={{ display: 'flex', gap: '0.6rem', alignItems: 'stretch', flexWrap: 'wrap' }}>
            <input
              type="text"
              inputMode="numeric"
              maxLength={6}
              required
              value={otp}
              onChange={(e) => setOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="Enter 6-digit OTP"
              className="custom-input"
              style={{ flex: 1, minWidth: 140, letterSpacing: '0.18em', fontWeight: 700 }}
            />
            <button
              type="button"
              onClick={handleSendOtp}
              disabled={sendingOtp}
              className="secondary-btn"
              style={{ whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0 14px', fontSize: '0.8rem', fontWeight: 700 }}
            >
              {sendingOtp ? <Clock size={14} className="animate-spin" /> : <Mail size={14} color="var(--primary)" />}
              <span>{sendingOtp ? 'Sending OTP…' : otpSentTo ? 'Resend OTP' : 'Send Email OTP'}</span>
            </button>
          </div>
        </div>

        <button
          type="submit"
          disabled={updating}
          className="primary-btn"
          style={{
            marginTop: '0.35rem',
            padding: '11px',
            borderRadius: 12,
            fontSize: '0.88rem',
            fontWeight: 700,
            cursor: updating ? 'not-allowed' : 'pointer',
            justifyContent: 'center'
          }}
        >
          {updating ? 'Updating password…' : (
            <>
              <ShieldCheck size={16} />
              <span>Update Admin Password</span>
            </>
          )}
        </button>
      </form>
    </div>
  );
}
