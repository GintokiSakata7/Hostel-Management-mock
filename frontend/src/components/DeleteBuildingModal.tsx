import React, { useEffect, useState } from 'react';
import { AlertCircle, AlertTriangle, ArrowLeft, CheckCircle2, Clock, ShieldCheck, Trash2 } from 'lucide-react';
import Modal from './Modal';
import { useToast } from './ToastContext';

interface DeleteBuildingTarget {
  id: string;
  name: string;
  roomCount?: number;
  bedCount?: number;
  occupiedCount?: number;
}

interface DeleteBuildingModalProps {
  building: DeleteBuildingTarget | null;
  onClose: () => void;
  onDeleted: () => void;
  zIndex?: number;
}

/**
 * Two-step confirmation + Email OTP verification modal for permanently deleting a building.
 */
export default function DeleteBuildingModal({
  building,
  onClose,
  onDeleted,
  zIndex = 3200
}: DeleteBuildingModalProps) {
  const { showToast } = useToast();
  const [step, setStep] = useState<'confirm' | 'otp'>('confirm');
  const [sendingOtp, setSendingOtp] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [otp, setOtp] = useState('');
  const [maskedEmail, setMaskedEmail] = useState<string | null>(null);
  const [cooldownSec, setCooldownSec] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setStep('confirm');
    setOtp('');
    setMaskedEmail(null);
    setCooldownSec(0);
    setError(null);
  }, [building?.id]);

  useEffect(() => {
    if (cooldownSec <= 0) return;
    const t = setTimeout(() => setCooldownSec(c => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [cooldownSec]);

  if (!building) return null;

  const occupied = building.occupiedCount ?? 0;
  const rooms = building.roomCount ?? 0;
  const beds = building.bedCount ?? 0;

  const requestDeleteOtp = async (): Promise<boolean> => {
    if (occupied > 0) {
      setError(`Cannot delete "${building.name}" while ${occupied} bed(s) are occupied. Vacate or transfer residents first.`);
      return false;
    }
    setSendingOtp(true);
    setError(null);
    try {
      const res = await fetch(`/api/buildings/${building.id}/send-delete-otp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' }
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setMaskedEmail(data.maskedEmail || 'your admin email');
        setCooldownSec(60);
        showToast(data.message || '6-digit verification OTP sent!', 'success');
        return true;
      }
      setError(data.error || 'Failed to send verification OTP');
      return false;
    } catch (err: any) {
      setError('Failed to send OTP: ' + err.message);
      return false;
    } finally {
      setSendingOtp(false);
    }
  };

  const handleProceedToOtp = async () => {
    const ok = await requestDeleteOtp();
    if (ok) {
      setOtp('');
      setStep('otp');
    }
  };

  const handleVerifyAndDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(otp.trim())) {
      setError('Enter the 6-digit OTP sent to your email.');
      return;
    }

    setDeleting(true);
    try {
      const res = await fetch(`/api/buildings/${building.id}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ otp: otp.trim() })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(data.message || `Building "${building.name}" deleted`, 'success');
        onDeleted();
      } else {
        setError(data.error || 'Failed to delete building');
      }
    } catch (err: any) {
      setError('Error deleting building: ' + err.message);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal
      isOpen={Boolean(building)}
      onClose={onClose}
      title={step === 'confirm' ? 'Confirm Delete Building' : 'Verify Email OTP'}
      maxWidth="460px"
      alignTopOnMobile={step === 'otp'}
      zIndex={zIndex}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        {error && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '10px 12px',
              borderRadius: 12,
              background: 'rgba(239, 68, 68, 0.1)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              color: 'var(--danger)',
              fontSize: '0.82rem'
            }}
          >
            <AlertCircle size={15} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}

        {step === 'confirm' ? (
          <>
            <div
              style={{
                display: 'flex',
                alignItems: 'flex-start',
                gap: 12,
                padding: '14px',
                borderRadius: 14,
                background: 'rgba(239, 68, 68, 0.08)',
                border: '1px solid rgba(239, 68, 68, 0.25)'
              }}
            >
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 10,
                  background: 'rgba(239, 68, 68, 0.14)',
                  color: '#ef4444',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <AlertTriangle size={19} />
              </div>
              <div style={{ fontSize: '0.86rem', color: 'var(--text-main)', lineHeight: 1.55 }}>
                Permanently delete <strong>{building.name}</strong> along with{' '}
                <strong>{rooms} room(s)</strong> and <strong>{beds} empty bed(s)</strong>?
                <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: 6 }}>
                  After confirming, a 6-digit verification OTP will be emailed to your Hostel Email before deletion completes.
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end', marginTop: 4 }}>
              <button
                type="button"
                className="secondary-btn"
                onClick={onClose}
                disabled={sendingOtp}
                style={{ padding: '10px 16px' }}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleProceedToOtp}
                disabled={sendingOtp}
                style={{
                  padding: '10px 18px',
                  borderRadius: 12,
                  border: 'none',
                  background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                  color: '#fff',
                  fontWeight: 700,
                  fontSize: '0.85rem',
                  cursor: sendingOtp ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  opacity: sendingOtp ? 0.7 : 1
                }}
              >
                {sendingOtp ? <Clock size={15} className="animate-spin" /> : <Trash2 size={15} />}
                <span>{sendingOtp ? 'Sending OTP…' : 'Confirm & Send OTP'}</span>
              </button>
            </div>
          </>
        ) : (
          <form onSubmit={handleVerifyAndDelete} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                padding: '9px 12px',
                borderRadius: 10,
                background: 'rgba(34, 197, 94, 0.1)',
                border: '1px solid rgba(34, 197, 94, 0.25)',
                color: 'var(--success)',
                fontSize: '0.8rem'
              }}
            >
              <CheckCircle2 size={15} style={{ flexShrink: 0 }} />
              <span>
                Enter the 6-digit OTP sent to <strong>{maskedEmail}</strong> to delete <strong>{building.name}</strong>.
              </span>
            </div>

            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <label style={{ fontSize: '0.78rem', fontWeight: 600, color: 'var(--text-muted)', margin: 0 }}>
                  Email Verification OTP
                </label>
                <button
                  type="button"
                  disabled={sendingOtp || cooldownSec > 0}
                  onClick={() => requestDeleteOtp()}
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
                disabled={deleting}
                onClick={() => {
                  setStep('confirm');
                  setOtp('');
                  setError(null);
                }}
                style={{ padding: '10px 14px' }}
              >
                <ArrowLeft size={15} /> Back
              </button>
              <button
                type="submit"
                disabled={deleting}
                style={{
                  flex: 1,
                  justifyContent: 'center',
                  padding: '10px 16px',
                  borderRadius: 12,
                  border: 'none',
                  background: 'linear-gradient(135deg, #ef4444 0%, #dc2626 100%)',
                  color: '#fff',
                  fontWeight: 700,
                  fontSize: '0.85rem',
                  cursor: deleting ? 'not-allowed' : 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  opacity: deleting ? 0.7 : 1
                }}
              >
                {deleting ? <Clock size={15} className="animate-spin" /> : <ShieldCheck size={16} />}
                <span>{deleting ? 'Deleting…' : 'Verify & Delete Building'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}
