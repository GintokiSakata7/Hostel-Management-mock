import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { KeyRound, Settings, Lock, X } from 'lucide-react';
import { useSettings } from './SettingsContext';
import ChangePasswordForm from './ChangePasswordForm';

interface AdminSecurityModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLock: () => void;
}

export default function AdminSecurityModal({ isOpen, onClose, onLock }: AdminSecurityModalProps) {
  const navigate = useNavigate();
  const { settings } = useSettings();

  if (!isOpen) return null;

  const modalContent = (
    <div style={{
      position: 'fixed',
      inset: 0,
      zIndex: 99999,
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '1.25rem',
      background: 'rgba(0, 0, 0, 0.72)',
      backdropFilter: 'blur(10px)',
      WebkitBackdropFilter: 'blur(10px)',
      animation: 'modalBackdropIn 0.25s ease-out'
    }}>
      <div style={{ position: 'absolute', inset: 0 }} onClick={onClose} />

      <div style={{
        position: 'relative',
        width: '100%',
        maxWidth: 480,
        background: 'var(--modal-bg)',
        backdropFilter: 'blur(30px)',
        WebkitBackdropFilter: 'blur(30px)',
        border: '1px solid var(--border-light)',
        borderRadius: 24,
        padding: '1.75rem',
        boxShadow: 'var(--modal-shadow)',
        color: 'var(--text-main)',
        animation: 'scaleIn 0.25s cubic-bezier(0.34, 1.56, 0.64, 1)',
        maxHeight: '90vh',
        overflowY: 'auto'
      }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '1.25rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
            <div style={{
              width: 52,
              height: 52,
              borderRadius: 16,
              background: 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontSize: '1.6rem',
              fontWeight: 800,
              color: '#ffffff',
              boxShadow: '0 6px 18px rgba(249, 115, 22, 0.35)',
              flexShrink: 0
            }}>
              A
            </div>
            <div>
              <div style={{ fontWeight: 800, fontSize: '1.15rem', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <span>Administrator</span>
                <span style={{
                  fontSize: '0.65rem',
                  padding: '2px 8px',
                  borderRadius: 10,
                  background: 'rgba(34, 197, 94, 0.15)',
                  color: 'var(--success)',
                  border: '1px solid rgba(34, 197, 94, 0.3)',
                  fontWeight: 700
                }}>
                  Active Session
                </span>
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginTop: 2 }}>
                {settings?.hostelName || 'VMR Hostel'} · Super Admin
              </div>
            </div>
          </div>

          <button onClick={onClose} className="icon-btn-small">
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '1.5rem' }}>
          <button
            onClick={() => {
              navigate('/settings');
              onClose();
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              padding: '12px 14px',
              borderRadius: 14,
              background: 'var(--surface-3)',
              border: '1px solid var(--border-light)',
              color: 'var(--text-main)',
              fontSize: '0.85rem',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            <Settings size={16} color="var(--primary)" />
            <span>Settings Panel</span>
          </button>

          <button
            onClick={() => {
              onClose();
              onLock();
            }}
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              padding: '12px 14px',
              borderRadius: 14,
              background: 'rgba(239, 68, 68, 0.12)',
              border: '1px solid rgba(239, 68, 68, 0.3)',
              color: 'var(--danger)',
              fontSize: '0.85rem',
              fontWeight: 700,
              cursor: 'pointer'
            }}
          >
            <Lock size={16} />
            <span>Lock Portal</span>
          </button>
        </div>

        <div style={{
          background: 'var(--surface-3)',
          border: '1px solid var(--border-dim)',
          borderRadius: 18,
          padding: '1.25rem'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: '1rem' }}>
            <KeyRound size={18} color="var(--primary)" />
            <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: 'var(--text-main)' }}>
              Change Admin Password (Email OTP)
            </h3>
          </div>

          <ChangePasswordForm onSuccess={onClose} />
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
