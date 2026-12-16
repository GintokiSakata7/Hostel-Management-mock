import React, { useMemo, useState } from 'react';
import { Clock, Lock, Unlock, Users } from 'lucide-react';
import Modal from './Modal';
import { useToast } from './ToastContext';

interface RoomGroupSplitModalProps {
  room: any;
  monthlyFee: number;
  onClose: () => void;
  onSuccess: () => void;
}

/**
 * Configures exclusive room sharing (e.g. 4 residents in a 5-bed room locking the 5th bed
 * and splitting its monthly cost/expenses equally from an effective month).
 */
export default function RoomGroupSplitModal({
  room,
  monthlyFee,
  onClose,
  onSuccess
}: RoomGroupSplitModalProps) {
  const { showToast } = useToast();

  const monthOptions = useMemo(() => {
    const out: Array<{ value: string; label: string }> = [];
    const base = new Date();
    base.setDate(1);
    for (let i = -3; i <= 2; i++) {
      const d = new Date(base.getFullYear(), base.getMonth() + i, 1);
      const val = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      out.push({
        value: val,
        label: d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
      });
    }
    return out;
  }, []);

  const currentMonthStr = useMemo(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }, []);

  const occupiedCount = (room?.beds || []).filter((b: any) => b.status === 'occupied').length;
  const emptyCount = Math.max(0, (room?.beds || []).length - occupiedCount);
  const suggestedExtra = occupiedCount > 0 && emptyCount > 0
    ? Math.round((Number(monthlyFee) * emptyCount) / occupiedCount)
    : 0;

  const [extraFee, setExtraFee] = useState<number>(
    room?.isGroupSplit ? Number(room.extraFeePerResident || 0) : suggestedExtra
  );
  const [effectiveMonth, setEffectiveMonth] = useState<string>(
    room?.splitEffectiveMonth || currentMonthStr
  );
  const [saving, setSaving] = useState(false);

  const handleSaveSplit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch(`/api/rooms/${room.dbId}/group-split`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: true,
          extraFeePerResident: Math.max(0, Math.round(Number(extraFee) || 0)),
          splitEffectiveMonth: effectiveMonth
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(data.message || 'Room Group Split enabled!', 'success');
        onSuccess();
        onClose();
      } else {
        showToast(data.error || 'Failed to update Group Split', 'error');
      }
    } catch (err: any) {
      showToast('Error: ' + err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDisableSplit = async () => {
    setSaving(true);
    try {
      const res = await fetch(`/api/rooms/${room.dbId}/group-split`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: false })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        showToast(data.message || 'Group Split removed and reserved bed(s) unlocked', 'success');
        onSuccess();
        onClose();
      } else {
        showToast(data.error || 'Failed to unlock room', 'error');
      }
    } catch (err: any) {
      showToast('Error: ' + err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const cleanExtra = Math.max(0, Math.round(Number(extraFee) || 0));
  const totalPerResident = Number(monthlyFee) + cleanExtra;
  const effectiveLabel = monthOptions.find(m => m.value === effectiveMonth)?.label || effectiveMonth;

  return (
    <Modal isOpen onClose={onClose} title={`Room ${room.id} · Group Split & Lock Beds`} maxWidth="500px">
      <form onSubmit={handleSaveSplit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
          padding: '12px 14px',
          borderRadius: 12,
          background: 'var(--surface-3)',
          border: '1px solid var(--border-dim)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ width: 34, height: 34, borderRadius: 10, background: 'rgba(249,115,22,0.14)', color: 'var(--primary)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Users size={17} />
            </div>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.9rem' }}>
                {room.capacity}-Bed Room · {occupiedCount} Occupied · {emptyCount} Unused
              </div>
              <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>
                Locks {emptyCount} bed(s) as Reserved so no outsider is assigned
              </div>
            </div>
          </div>
        </div>

        {suggestedExtra > 0 && (
          <button
            type="button"
            onClick={() => setExtraFee(suggestedExtra)}
            style={{
              padding: '9px 12px',
              borderRadius: 10,
              border: '1px solid rgba(249,115,22,0.35)',
              background: 'rgba(249,115,22,0.08)',
              color: 'var(--primary)',
              fontSize: '0.8rem',
              fontWeight: 700,
              cursor: 'pointer',
              textAlign: 'left'
            }}
          >
            ⚡ Preset: Split {emptyCount} Bed Full Fee (₹{Number(monthlyFee).toLocaleString('en-IN')} × {emptyCount} ÷ {occupiedCount}) = +₹{suggestedExtra.toLocaleString('en-IN')}/mo each
          </button>
        )}

        <div className="responsive-grid-2" style={{ gap: '0.75rem' }}>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label style={{ fontSize: '0.76rem' }}>Extra Charge per Resident (₹/mo)</label>
            <input
              type="number"
              min={0}
              required
              className="custom-input"
              value={extraFee}
              onChange={(e) => setExtraFee(Math.max(0, Number(e.target.value) || 0))}
              placeholder={String(suggestedExtra)}
            />
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label style={{ fontSize: '0.76rem' }}>Effective From Month</label>
            <select
              className="custom-input custom-select"
              value={effectiveMonth}
              onChange={(e) => setEffectiveMonth(e.target.value)}
            >
              {monthOptions.map(m => (
                <option key={m.value} value={m.value}>{m.label}</option>
              ))}
            </select>
          </div>
        </div>

        <div style={{
          padding: '12px 14px',
          borderRadius: 12,
          background: 'rgba(56,189,248,0.08)',
          border: '1px solid rgba(56,189,248,0.25)',
          fontSize: '0.8rem',
          lineHeight: 1.55,
          color: 'var(--text-main)'
        }}>
          <div style={{ fontWeight: 700, color: '#38bdf8', marginBottom: 3 }}>Billing Preview</div>
          Each of the <strong>{occupiedCount} resident(s)</strong> will be billed{' '}
          <strong>₹{Number(monthlyFee).toLocaleString('en-IN')} + ₹{cleanExtra.toLocaleString('en-IN')} = ₹{totalPerResident.toLocaleString('en-IN')}/mo</strong>{' '}
          starting <strong>{effectiveLabel}</strong>. Past months stay unchanged, and <strong>{emptyCount} empty bed(s)</strong> stay <strong>Reserved</strong>.
        </div>

        <div style={{ display: 'flex', gap: '0.65rem', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
          {room?.isGroupSplit && (
            <button
              type="button"
              onClick={handleDisableSplit}
              disabled={saving}
              style={{
                marginRight: 'auto',
                padding: '10px 14px',
                borderRadius: 12,
                border: '1px solid rgba(239,68,68,0.35)',
                background: 'rgba(239,68,68,0.1)',
                color: '#ef4444',
                fontWeight: 700,
                fontSize: '0.82rem',
                cursor: saving ? 'not-allowed' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6
              }}
            >
              <Unlock size={14} /> Unlock Bed(s)
            </button>
          )}
          <button type="button" className="secondary-btn" onClick={onClose} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="primary-btn" disabled={saving || occupiedCount === 0 || emptyCount === 0}>
            {saving ? <Clock size={15} className="animate-spin" /> : <Lock size={15} />}
            <span>{saving ? 'Saving…' : room?.isGroupSplit ? 'Update Split' : 'Lock & Apply Split'}</span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
