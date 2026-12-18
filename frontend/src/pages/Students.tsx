import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search, UserPlus, Edit2, Trash2, X, IndianRupee, Calendar, Printer,
  User, Users, BedDouble, Phone, Mail, Shield, ChevronDown, ChevronUp, Clock, Send, MessageSquare, PhoneCall,
  Upload, FileText, Camera, CheckCircle, Eye, ExternalLink, UserMinus, RotateCcw, UserCheck, Archive, Download, UserX
} from 'lucide-react';
import Modal from '../components/Modal';
import ConfirmModal from '../components/ConfirmModal';
import ParentReminderModal from '../components/ParentReminderModal';
import VacateSettlementModal from '../components/VacateSettlementModal';
import RoomBedPickerPanel from '../components/RoomBedPickerPanel';
import { useToast } from '../components/ToastContext';
import { PrintReceiptModal } from './Fees';
import { downloadExitSettlementPdf } from '../utils/authSession';

import { useSettings } from '../components/SettingsContext';
import { useBuilding } from '../components/BuildingContext';

const MONTHS = Array.from({ length: 12 }, (_, i) => {
  const d = new Date();
  d.setMonth(d.getMonth() - i);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return { value: `${y}-${m}`, label: d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) };
});

const COURSES = ['B.Tech', 'Diploma', 'Masters', 'JOB', 'Others'];

const EMPTY_FORM = {
  name: '',
  phone: '',
  parentPhone: '',
  parentEmail: '',
  email: '',
  course: 'B.Tech',
  aadharCardUrl: '',
  studentIdCardUrl: '',
  photoUrl: '',
  branch: 'General',
  year: '1st Year',
  state: 'Hyderabad',
  dateOfJoining: '',
  feeStatus: 'Pending',
  status: 'Active'
};


function PaymentModal({ student, selectedMonth, onClose, onSuccess }: { student: any; selectedMonth: string; onClose: () => void; onSuccess: () => void }) {
  const { showToast } = useToast();
  const { settings } = useSettings();
  const monthlyFee = settings?.monthlyFee || 6000;

  // Build pending months list: existing arrears first (FIFO), then selected month
  const pendingMonths: { value: string; label: string; cycleLabel?: string; amount?: number }[] = [];

  // Add oldest arrears first (if student has them)
  if (student.pendingMonths && student.pendingMonths.length > 0) {
    student.pendingMonths.forEach((p: any) => {
      if (!pendingMonths.some(m => m.value === p.month)) {
        pendingMonths.push({
          value: p.month,
          label: p.monthLabel || p.month,
          cycleLabel: p.cycleLabel,
          amount: p.amount !== undefined ? Number(p.amount) : undefined
        });
      }
    });
  }
  // Also add selectedMonth if not already in list
  if (!pendingMonths.some(m => m.value === selectedMonth)) {
    const ml = MONTHS.find(m => m.value === selectedMonth)?.label || selectedMonth;
    pendingMonths.push({
      value: selectedMonth,
      label: ml,
      amount: student.amount !== undefined ? Number(student.amount) : monthlyFee
    });
  }

  // Default to oldest unpaid cycle (FIFO)
  const defaultMonth = pendingMonths[0]?.value || selectedMonth;
  const [payMonth, setPayMonth] = useState(defaultMonth);
  const selectedEntry = pendingMonths.find(m => m.value === payMonth) || pendingMonths[0];
  const monthLabel = selectedEntry?.label || payMonth;
  const cycleAmount = selectedEntry?.amount !== undefined ? selectedEntry.amount : monthlyFee;

  const totalPending = student.totalPendingAmount !== undefined
    ? Number(student.totalPendingAmount)
    : (student.pendingMonthsCount ? Number(student.pendingMonthsCount) * monthlyFee : monthlyFee);
  const initialAmount = totalPending > 0 ? totalPending : (Number(student.amount) || monthlyFee);
  const heldAdvance = Number(student.securityDeposit) || 0;

  const [form, setForm] = useState({ amount: initialAmount, method: 'Cash', upiProvider: 'PhonePe', transactionRef: '', date: new Date().toISOString().split('T')[0] });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const freshPending = student.totalPendingAmount !== undefined
      ? Number(student.totalPendingAmount)
      : (student.pendingMonthsCount ? Number(student.pendingMonthsCount) * monthlyFee : monthlyFee);
    setForm(p => ({ ...p, amount: freshPending > 0 ? freshPending : (Number(student.amount) || monthlyFee) }));
  }, [student, monthlyFee]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (form.method === 'Advance' && Number(form.amount) > heldAdvance) {
      showToast(`Amount ₹${Number(form.amount).toLocaleString('en-IN')} exceeds Advance Held (₹${heldAdvance.toLocaleString('en-IN')})`, 'error');
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/fees/pay', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ studentId: student.dbId, month: payMonth, amount: form.amount, method: form.method, upiProvider: form.method === 'UPI' ? form.upiProvider : null, transactionRef: form.method === 'UPI' ? form.transactionRef : null, date: form.date })
      });
      if (res.status === 409) { const err = await res.json(); showToast(err.error, 'error'); }
      else if (res.ok) {
        const data = await res.json().catch(() => ({}));
        const remaining = data.totalRemainingDue !== undefined ? data.totalRemainingDue : null;
        const balNote = remaining !== null && remaining > 0
          ? ` Remaining outstanding balance: ₹${remaining.toLocaleString('en-IN')}.`
          : ' All outstanding dues are settled!';
        if (data.emailStatus === 'FAILED') {
          showToast(`Payment of ₹${Number(form.amount).toLocaleString('en-IN')} recorded for ${monthLabel}!${balNote} (Notice: Email delivery failed: ${data.emailError || 'Service timeout'})`, 'warning');
        } else {
          showToast(`Payment of ₹${Number(form.amount).toLocaleString('en-IN')} recorded for ${monthLabel}!${balNote} Invoice & receipt emailed.`, 'success');
        }
        onSuccess();
        onClose();
      }
      else { showToast('Payment failed', 'error'); }
    } finally { setSaving(false); }
  };

  return (
    <Modal isOpen onClose={onClose} title="Record Fee Payment">
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div style={{ background: 'rgba(249,115,22,0.08)', border: '1px solid rgba(249,115,22,0.2)', borderRadius: 10, padding: '10px 14px' }}>
          <div style={{ fontWeight: 700 }}>{student.name}</div>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>{student.room}</div>
        </div>

        {/* Total Outstanding Balance strip */}
        <div style={{
          background: totalPending > 0 ? 'rgba(239,68,68,0.08)' : 'rgba(34,197,94,0.08)',
          border: `1px solid ${totalPending > 0 ? 'rgba(239,68,68,0.25)' : 'rgba(34,197,94,0.25)'}`,
          borderRadius: 10,
          padding: '10px 14px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '8px'
        }}>
          <div>
            <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)' }}>Total Outstanding Dues</div>
            <div style={{ fontSize: '1.15rem', fontWeight: 800, color: totalPending > 0 ? '#f87171' : 'var(--success)' }}>
              ₹{totalPending.toLocaleString('en-IN')}
            </div>
          </div>
          {totalPending > 0 && (
            <div style={{ display: 'flex', gap: '6px' }}>
              <button
                type="button"
                onClick={() => setForm(f => ({ ...f, amount: totalPending }))}
                style={{ fontSize: '0.72rem', padding: '5px 10px', borderRadius: 6, border: '1px solid rgba(249,115,22,0.4)', background: 'rgba(249,115,22,0.15)', color: 'var(--primary)', cursor: 'pointer', fontWeight: 700 }}>
                Pay Full (₹{totalPending.toLocaleString('en-IN')})
              </button>
              {totalPending !== cycleAmount && (
                <button
                  type="button"
                  onClick={() => setForm(f => ({ ...f, amount: cycleAmount }))}
                  style={{ fontSize: '0.72rem', padding: '5px 10px', borderRadius: 6, border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)', color: 'var(--text-muted)', cursor: 'pointer', fontWeight: 600 }}>
                  Pay Cycle (₹{cycleAmount.toLocaleString('en-IN')})
                </button>
              )}
            </div>
          )}
        </div>

        {/* FIFO Cycle selector — shows arrears first */}
        <div className="form-group">
          <label>Billing Cycle to Settle</label>
          {pendingMonths.length > 1 && (
            <div style={{ background: 'rgba(239,68,68,0.07)', border: '1px solid rgba(239,68,68,0.2)', borderRadius: 8, padding: '7px 10px', fontSize: '0.76rem', color: '#f87171', marginBottom: 6 }}>
              ⚠️ Resident has {pendingMonths.length} cycle(s) pending. Oldest is auto-selected.
            </div>
          )}
          <select
            className="custom-input"
            value={payMonth}
            onChange={e => {
              const newMonth = e.target.value;
              setPayMonth(newMonth);
              const newEntry = pendingMonths.find(m => m.value === newMonth);
              const newCycleAmt = newEntry?.amount !== undefined ? newEntry.amount : monthlyFee;
              if (form.amount === cycleAmount) {
                setForm(f => ({ ...f, amount: newCycleAmt }));
              }
            }}
          >
            {pendingMonths.map((m, i) => {
              const amt = m.amount !== undefined ? m.amount : monthlyFee;
              return (
                <option key={m.value} value={m.value}>
                  {i === 0 && pendingMonths.length > 1 ? '⚡ ' : ''}{m.label}{m.cycleLabel ? ` (${m.cycleLabel})` : ''} · ₹{amt.toLocaleString('en-IN')}
                </option>
              );
            })}
          </select>
        </div>

        <div className="form-group"><label>Amount (₹)</label>
          <input type="number" required className="custom-input" value={form.amount} onChange={e => setForm({ ...form, amount: Number(e.target.value) })} /></div>
        <div className="form-group"><label>Payment Method</label>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            {(['Cash', 'UPI', ...(heldAdvance > 0 ? ['Advance'] : [])] as string[]).map(m => (
              <button key={m} type="button" onClick={() => {
                if (m === 'Advance') {
                  setForm(prev => ({ ...prev, method: 'Advance', amount: Math.min(Number(prev.amount) || initialAmount, heldAdvance) }));
                } else {
                  setForm(prev => ({ ...prev, method: m }));
                }
              }}
                style={{ flex: 1, minWidth: 96, padding: '10px', borderRadius: 10, border: '2px solid', borderColor: form.method === m ? (m === 'Advance' ? 'var(--success)' : 'var(--primary)') : 'var(--border-dim)', background: form.method === m ? (m === 'Advance' ? 'var(--success)' : 'var(--primary)') : 'transparent', color: form.method === m ? '#ffffff' : 'var(--text-muted)', fontWeight: 700, cursor: 'pointer', transition: 'all 0.2s', fontSize: '0.84rem' }}>
                {m === 'Cash' ? '💵 Cash' : m === 'UPI' ? '📱 UPI' : `🏦 Advance (₹${heldAdvance.toLocaleString('en-IN')})`}
              </button>
            ))}
          </div>
          {form.method === 'Advance' && heldAdvance > 0 && (
            <div style={{ marginTop: 8, padding: '8px 12px', borderRadius: 8, background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.28)', fontSize: '0.76rem', color: 'var(--success)', fontWeight: 600 }}>
              Adjusts ₹{Math.min(Number(form.amount) || 0, heldAdvance).toLocaleString('en-IN')} from Advance Held · Remaining Advance: ₹{Math.max(0, heldAdvance - (Number(form.amount) || 0)).toLocaleString('en-IN')}
            </div>
          )}
        </div>
        {form.method === 'UPI' && (<>
          <div className="form-group"><label>UPI Provider</label>
            <select className="custom-input" value={form.upiProvider} onChange={e => setForm({ ...form, upiProvider: e.target.value })}>
              <option>PhonePe</option><option>Google Pay</option><option>Paytm</option><option>Other UPI</option>
            </select></div>
          <div className="form-group"><label>Transaction / Reference ID</label>
            <input className="custom-input" value={form.transactionRef} onChange={e => setForm({ ...form, transactionRef: e.target.value })} placeholder="e.g. 4231896XXXX" /></div>
        </>)}
        <div className="form-group"><label>Payment Date</label>
          <input type="date" required className="custom-input" value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></div>

        <div style={{ background: 'rgba(56,189,248,0.08)', border: '1px solid rgba(56,189,248,0.25)', borderRadius: 10, padding: '10px 14px', fontSize: '0.8rem', color: '#38bdf8', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Mail size={16} style={{ flexShrink: 0 }} />
          <span>A detailed tax invoice breakdown & PDF receipt will be automatically sent to the email address on file.</span>
        </div>

        <div style={{ display: 'flex', gap: '1rem' }}>
          <button type="button" className="custom-select" style={{ flex: 1 }} onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-btn" style={{ flex: 1, justifyContent: 'center' }} disabled={saving}>{saving ? 'Saving…' : '✓ Confirm'}</button>
        </div>
      </form>
    </Modal>
  );
}

export function DocumentPreviewModal({ url, onClose }: { url: string | null; onClose: () => void }) {
  if (!url) return null;
  return (
    <Modal isOpen onClose={onClose} title="Document Inspector" zIndex={2700}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        <div style={{ width: '100%', minHeight: 280, maxHeight: '70vh', overflowY: 'auto', background: 'rgba(0,0,0,0.4)', borderRadius: 14, padding: '12px', display: 'flex', justifyContent: 'center', alignItems: 'center', border: '1px solid var(--border-dim)' }}>
          {url.toLowerCase().endsWith('.pdf') || url.startsWith('data:application/pdf') ? (
            <iframe
              src={url}
              title="Document Preview"
              style={{ width: '100%', height: '65vh', border: 'none', borderRadius: 8, background: '#fff' }}
            />
          ) : (
            <img
              src={url}
              alt="Document Attachment Preview"
              style={{ maxWidth: '100%', maxHeight: '65vh', objectFit: 'contain', borderRadius: 8, boxShadow: '0 8px 24px rgba(0,0,0,0.5)' }}
            />
          )}
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            style={{ fontSize: '0.8rem', color: 'var(--primary)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '5px', fontWeight: 600 }}
          >
            <ExternalLink size={14} /> Open in new tab
          </a>
          <button className="primary-btn" onClick={onClose} style={{ padding: '6px 20px', fontSize: '0.85rem' }}>
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function StudentDetailCard({
  student,
  selectedMonth,
  onClose,
  onRefresh,
  isMobile,
  onSendReminder,
  onPreviewDoc,
  onCheckout,
  onEdit,
  onDeallocate
}: {
  student: any;
  selectedMonth: string;
  onClose: () => void;
  onRefresh: () => void;
  isMobile: boolean;
  onSendReminder?: (student: any) => void;
  onPreviewDoc: (url: string) => void;
  onCheckout?: (student: any) => void;
  onEdit?: (student: any) => void;
  onDeallocate?: (student: any) => void;
}) {
  const [activeTab, setActiveTab] = useState<'overview' | 'docs' | 'notice' | 'history'>('overview');
  const { showToast } = useToast();
  const { settings } = useSettings();
  const monthlyFee = settings?.monthlyFee || 6000;
  const [showPayment, setShowPayment] = useState(false);
  const [receiptTargetFee, setReceiptTargetFee] = useState<any>(null);

  const [noticeForm, setNoticeForm] = useState({
    isOnNotice: student.isOnNotice || false,
    noticeVacateDate: student.noticeVacateDate || '',
    noticeReason: student.noticeReason || ''
  });
  const [updatingNotice, setUpdatingNotice] = useState(false);

  const handleUpdateNoticeStatus = async () => {
    setUpdatingNotice(true);
    try {
      const res = await fetch(`/api/students/${student.dbId}/notice`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(noticeForm)
      });
      if (res.ok) {
        showToast('Notice period status updated successfully!', 'success');
        onRefresh();
      } else {
        showToast('Failed to update notice status', 'error');
      }
    } catch (e: any) {
      showToast('Update error: ' + e.message, 'error');
    } finally {
      setUpdatingNotice(false);
    }
  };

  const monthLabel = MONTHS.find(m => m.value === selectedMonth)?.label || selectedMonth;
  const feeRecord = student.fees?.find((f: any) => f.month === selectedMonth);
  const isPaidThisMonth = !!feeRecord;

  return (
    <>
      <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.75)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: isMobile ? 'flex-end' : 'center', justifyContent: 'center', zIndex: 2000, overflowY: 'auto', WebkitOverflowScrolling: 'touch', padding: isMobile ? 0 : '1rem' }}
        onClick={onClose}>
        <div className={isMobile ? 'bottom-sheet' : 'glass-heavy'} style={isMobile ? { maxHeight: '88dvh', overflowY: 'auto', overscrollBehavior: 'contain', touchAction: 'pan-y', WebkitOverflowScrolling: 'touch', padding: '18px 16px 24px' } : { width: '100%', maxWidth: 620, maxHeight: 'calc(100dvh - 3rem)', overflowY: 'auto', overscrollBehavior: 'contain', touchAction: 'pan-y', WebkitOverflowScrolling: 'touch', padding: '1.75rem', position: 'relative', borderRadius: 24, margin: '1rem', border: '1px solid var(--border-light)', boxShadow: '0 20px 50px rgba(0,0,0,0.6)' }}
          onClick={e => e.stopPropagation()}>
          {isMobile && <div className="bottom-sheet-handle" />}

          {/* Close Button */}
          <button className="icon-btn-small" onClick={onClose} style={{ position: 'absolute', top: 16, right: 16, background: 'rgba(255,255,255,0.08)', borderRadius: '50%' }}><X size={18} /></button>

          {/* Profile Header */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', marginBottom: '1.25rem', paddingRight: '2rem' }}>
            <div style={{ position: 'relative' }}>
              {student.photoUrl ? (
                <img
                  src={student.photoUrl}
                  alt={student.name}
                  onClick={() => onPreviewDoc(student.photoUrl)}
                  title="Click to inspect photo"
                  style={{ width: 76, height: 76, borderRadius: 22, objectFit: 'cover', border: '2px solid var(--primary)', boxShadow: '0 8px 24px rgba(249,115,22,0.35)', flexShrink: 0, cursor: 'pointer' }}
                />
              ) : (
                <div style={{ width: 76, height: 76, borderRadius: 22, background: 'linear-gradient(135deg, #f97316 0%, #ec4899 100%)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '2.2rem', fontWeight: 800, color: '#fff', boxShadow: '0 8px 24px rgba(249,115,22,0.35)', flexShrink: 0 }}>
                  {student.name.charAt(0).toUpperCase()}
                </div>
              )}
              {student.isOnNotice && (
                <span title="Student on Notice Period" style={{ position: 'absolute', bottom: -4, right: -4, background: '#ef4444', color: '#fff', fontSize: '0.65rem', fontWeight: 800, padding: '2px 6px', borderRadius: 8, border: '2px solid #000' }}>
                  NOTICE
                </span>
              )}
            </div>

            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <h2 style={{ margin: 0, fontSize: '1.45rem', fontWeight: 800, letterSpacing: '-0.02em', color: 'var(--text-main)' }}>{student.name}</h2>
                <span className="status-badge badge-available" style={{ fontSize: '0.72rem', padding: '2px 8px' }}>{student.status}</span>
              </div>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem', marginTop: 3 }}>
                {student.course}
              </div>
              <div style={{ display: 'flex', gap: '8px', marginTop: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                {student.room !== 'Unallocated' ? (
                  <span className="room-badge" style={{ background: 'rgba(34,197,94,0.15)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.3)', padding: '3px 10px', borderRadius: 8, fontSize: '0.78rem', fontWeight: 700 }}>
                    🏠 Room {student.room}{student.bedNumber ? ` · Bed ${student.bedNumber}` : ''}
                  </span>
                ) : (
                  <span style={{ background: 'rgba(239,68,68,0.15)', color: '#f87171', border: '1px solid rgba(239,68,68,0.3)', padding: '3px 10px', borderRadius: 8, fontSize: '0.78rem', fontWeight: 600 }}>
                    Unallocated
                  </span>
                )}
                {student.phone && (
                  <a href={`tel:${student.phone}`} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: 'rgba(255,255,255,0.06)', color: 'var(--text-muted)', padding: '3px 10px', borderRadius: 8, fontSize: '0.78rem', textDecoration: 'none', fontWeight: 500 }}>
                    <Phone size={12} /> Call
                  </a>
                )}
                {onEdit && (
                  <button
                    type="button"
                    onClick={() => onEdit(student)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: 'rgba(249,115,22,0.12)', color: 'var(--primary)', border: '1px solid rgba(249,115,22,0.32)', padding: '3px 10px', borderRadius: 8, fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}
                  >
                    <Edit2 size={12} /> Edit Details
                  </button>
                )}
                {onDeallocate && (
                  <button
                    type="button"
                    onClick={() => onDeallocate(student)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', background: 'rgba(239,68,68,0.1)', color: '#f87171', border: '1px solid rgba(239,68,68,0.28)', padding: '3px 10px', borderRadius: 8, fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}
                  >
                    <UserX size={12} /> Deallocate Bed
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Monthly Fee Banner Widget */}
          {(() => {
            const isNotEnrolled = student.feeStatus === 'Not Enrolled' || student.isBeforeJoining;
            const isUpcoming = student.feeStatus === 'Upcoming';

            if (isNotEnrolled) {
              return (
                <div style={{
                  borderRadius: 16,
                  padding: '1.1rem 1.25rem',
                  background: 'rgba(255,255,255,0.03)',
                  border: '1px solid rgba(255,255,255,0.08)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '1.25rem'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{
                      width: 44,
                      height: 44,
                      borderRadius: 12,
                      background: 'rgba(255,255,255,0.05)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: 'var(--text-muted)'
                    }}>
                      <Calendar size={22} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: '0.95rem', color: 'var(--text-main)', letterSpacing: '0.01em' }}>
                        Not Enrolled in {monthLabel}
                      </div>
                      <div style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                        Admitted on {student.dateOfJoiningFormatted || student.joiningMonthLabel || 'a later date'}
                      </div>
                    </div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', background: 'rgba(255,255,255,0.06)', padding: '4px 10px', borderRadius: 8 }}>
                      No dues for this month
                    </span>
                  </div>
                </div>
              );
            }

            if (isUpcoming) {
              return (
                <div style={{
                  borderRadius: 16,
                  padding: '1.1rem 1.25rem',
                  background: 'linear-gradient(135deg, rgba(56,189,248,0.15) 0%, rgba(59,130,246,0.05) 100%)',
                  border: '1px solid rgba(56,189,248,0.3)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  marginBottom: '1.25rem',
                  boxShadow: '0 4px 20px rgba(56,189,248,0.1)'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{
                      width: 44,
                      height: 44,
                      borderRadius: 12,
                      background: 'rgba(56,189,248,0.2)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#38bdf8'
                    }}>
                      <Clock size={22} />
                    </div>
                    <div>
                      <div style={{ fontWeight: 800, fontSize: '0.95rem', color: '#38bdf8', letterSpacing: '0.01em' }}>
                        🗓️ Current Cycle (Upcoming)
                      </div>
                      <div style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                        Due on {student.nextDueDate || `${student.dueDayLabel || '10th'} of month`}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                    <div style={{ textAlign: 'right', marginRight: 4 }}>
                      <div style={{ fontWeight: 800, fontSize: '1.25rem', color: 'var(--text-main)' }}>₹{monthlyFee.toLocaleString()}</div>
                      <div style={{ fontSize: '0.7rem', color: '#38bdf8' }}>Due {student.dueDayLabel || '10th'}</div>
                    </div>
                    <button className="primary-btn" style={{ padding: '7px 16px', fontSize: '0.82rem', gap: '6px' }} onClick={() => setShowPayment(true)}>
                      <IndianRupee size={14} /> Pay Early
                    </button>
                  </div>
                </div>
              );
            }

            return (
              <div style={{
                borderRadius: 16,
                padding: '1.1rem 1.25rem',
                background: isPaidThisMonth
                  ? 'linear-gradient(135deg, rgba(34,197,94,0.15) 0%, rgba(16,185,129,0.05) 100%)'
                  : 'linear-gradient(135deg, rgba(249,115,22,0.18) 0%, rgba(234,179,8,0.08) 100%)',
                border: `1px solid ${isPaidThisMonth ? 'rgba(34,197,94,0.35)' : 'rgba(249,115,22,0.4)'}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: '1.25rem',
                boxShadow: isPaidThisMonth ? '0 4px 20px rgba(34,197,94,0.1)' : '0 4px 20px rgba(249,115,22,0.15)'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div style={{
                    width: 44,
                    height: 44,
                    borderRadius: 12,
                    background: isPaidThisMonth ? 'rgba(34,197,94,0.2)' : 'rgba(249,115,22,0.2)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    color: isPaidThisMonth ? '#4ade80' : '#fb923c'
                  }}>
                    <IndianRupee size={22} />
                  </div>
                  <div>
                    <div style={{ fontWeight: 800, fontSize: '0.95rem', color: isPaidThisMonth ? '#4ade80' : '#fb923c', letterSpacing: '0.01em' }}>
                      {isPaidThisMonth ? '✓ Fee Paid' : '⚡ Fee Pending'}
                    </div>
                    <div style={{ color: 'var(--text-muted)', fontSize: '0.78rem' }}>
                      For {monthLabel}{(student.securityDeposit || 0) > 0 ? ` · Advance Held: ₹${Number(student.securityDeposit).toLocaleString('en-IN')}` : ''}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
                  <div style={{ textAlign: 'right', marginRight: 4 }}>
                    <div style={{ fontWeight: 800, fontSize: '1.25rem', color: 'var(--text-main)' }}>
                      ₹{(isPaidThisMonth ? (feeRecord?.amount || 0) : (student.totalPendingAmount || monthlyFee)).toLocaleString()}
                    </div>
                    <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>Due {student.dueDayLabel || '10th'}</div>
                  </div>

                  {isPaidThisMonth ? (
                    feeRecord ? (
                      <button className="primary-btn" title="Print Receipt" onClick={() => setReceiptTargetFee(feeRecord)} style={{ background: 'rgba(34,197,94,0.2)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.4)', padding: '7px 12px', fontSize: '0.82rem', gap: '6px' }}>
                        <Printer size={15} /> Receipt
                      </button>
                    ) : (
                      <span style={{ fontSize: '0.75rem', fontWeight: 700, padding: '6px 12px', borderRadius: 10, background: 'rgba(34,197,94,0.15)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.3)' }}>
                        {student.paidViaAdvance ? 'Advance Applied' : 'Settled (Prior)'}
                      </span>
                    )
                  ) : (
                    <div style={{ display: 'flex', gap: '6px' }}>
                      {onSendReminder && (
                        <button className="icon-btn-small" title="Send Fee Reminder (Voice & Text)" onClick={() => onSendReminder(student)} style={{ background: 'rgba(249,115,22,0.2)', color: 'var(--primary)', border: '1px solid rgba(249,115,22,0.4)', width: 36, height: 36 }}>
                          <Send size={15} />
                        </button>
                      )}
                      <button className="primary-btn" style={{ padding: '7px 16px', fontSize: '0.82rem', gap: '6px' }} onClick={() => setShowPayment(true)}>
                        <IndianRupee size={14} /> Pay Now
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Navigation Tabs Bar */}
          <div className="app-nav-tabs" style={{ marginBottom: '1.25rem' }}>
            {[
              { id: 'overview', label: 'Overview', icon: User },
              { id: 'docs', label: isMobile ? 'Docs' : 'Documents & Family', icon: Shield },
              { id: 'notice', label: isMobile ? 'Notice' : 'Notice Period', icon: Clock, badge: student.isOnNotice ? 'Active' : undefined },
              { id: 'history', label: 'Payments', icon: Calendar, count: student.fees?.length || 0 },
            ].map(tab => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id as any)}
                  className={`app-tab-btn ${isActive ? 'active' : ''}`}
                  style={{ flex: isMobile ? '0 0 auto' : 1 }}
                >
                  <Icon size={14} />
                  <span>{tab.label}</span>
                  {tab.badge && (
                    <span style={{ background: '#ef4444', color: '#fff', fontSize: '0.62rem', fontWeight: 800, padding: '1px 5px', borderRadius: 6 }}>
                      {tab.badge}
                    </span>
                  )}
                  {tab.count !== undefined && tab.count > 0 && (
                    <span style={{ background: isActive ? 'rgba(255,255,255,0.25)' : 'rgba(128,128,128,0.18)', color: isActive ? '#fff' : 'var(--text-muted)', fontSize: '0.65rem', padding: '1px 6px', borderRadius: 10 }}>
                      {tab.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* TAB CONTENT 1: OVERVIEW */}
          {activeTab === 'overview' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              <div className="responsive-grid-2" style={{ gap: '0.75rem' }}>
                {[
                  { icon: Phone, label: 'Student Mobile (No)', value: student.phone || '—', color: '#f97316', bg: 'rgba(249,115,22,0.12)' },
                  { icon: Phone, label: 'Parent Mobile (Parent No)', value: student.parentPhone || '—', color: '#10b981', bg: 'rgba(16,185,129,0.12)' },
                  { icon: Mail, label: 'Email Address', value: student.email || '—', color: '#3b82f6', bg: 'rgba(59,130,246,0.12)' },
                  { icon: BedDouble, label: 'Room Allotted', value: student.room, color: '#10b981', bg: 'rgba(16,185,129,0.12)' },
                  { icon: Calendar, label: 'Academic / Course', value: student.course || 'B.Tech', color: '#a855f7', bg: 'rgba(168,85,247,0.12)' },
                  { icon: Clock, label: 'Monthly Due Day', value: student.dueDayLabel ? `${student.dueDayLabel} of month` : '10th of month', color: '#eab308', bg: 'rgba(234,179,8,0.12)' },
                ].map(({ icon: Icon, label, value, color, bg }) => (
                  <div key={label} style={{ background: 'rgba(255,255,255,0.03)', borderRadius: 14, padding: '12px 14px', border: '1px solid rgba(255,255,255,0.06)', display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div style={{ width: 36, height: 36, borderRadius: 10, background: bg, color: color, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <Icon size={18} />
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ color: 'var(--text-muted)', fontSize: '0.72rem', fontWeight: 500, marginBottom: 2 }}>{label}</div>
                      <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-main)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{value}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB CONTENT 2: DOCUMENTS & FAMILY */}
          {activeTab === 'docs' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
              {/* Optional Identity Documents (Aadhaar & Student ID Card) */}
              {[
                { key: 'aadharCardUrl', title: 'Aadhaar Card Attachment', attachedTitle: 'Attached Aadhaar Document', emptyText: 'No Aadhaar document uploaded (optional).' },
                { key: 'studentIdCardUrl', title: 'Student ID Card Attachment', attachedTitle: 'Attached Student ID Card', emptyText: 'No Student ID Card uploaded (optional).' }
              ].map(doc => {
                const docUrl = student[doc.key];
                return (
                  <div key={doc.key} style={{ background: 'rgba(128,128,128,0.04)', borderRadius: 16, padding: '16px', border: '1px solid var(--border-dim)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                      <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <Shield size={18} color="var(--primary)" />
                        <span>{doc.title}</span>
                      </div>
                    </div>

                    {docUrl ? (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'rgba(249,115,22,0.08)', border: '1px solid rgba(249,115,22,0.25)', borderRadius: 12, padding: '12px 16px', gap: 10 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                          <div style={{ width: 38, height: 38, borderRadius: 10, background: 'rgba(249,115,22,0.2)', color: 'var(--primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                            <FileText size={20} />
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-main)' }}>{doc.attachedTitle}</div>
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Click to view or inspect image/PDF</div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onPreviewDoc(docUrl)}
                          style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 14px', background: 'var(--primary)', color: '#fff', border: 'none', borderRadius: 10, fontSize: '0.8rem', fontWeight: 700, cursor: 'pointer', flexShrink: 0 }}
                        >
                          <Eye size={15} /> Preview
                        </button>
                      </div>
                    ) : (
                      <div style={{ fontSize: '0.82rem', color: 'var(--text-muted)', fontStyle: 'italic', padding: '10px 0', textAlign: 'center', background: 'rgba(128,128,128,0.06)', borderRadius: 10 }}>
                        {doc.emptyText}
                      </div>
                    )}
                  </div>
                );
              })}

              {/* Family Contact */}
              <div style={{ background: 'rgba(255,255,255,0.03)', borderRadius: 16, padding: '16px', border: '1px solid rgba(255,255,255,0.08)' }}>
                <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)', marginBottom: '12px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <User size={18} color="#3b82f6" />
                  <span>Parent Contact Information</span>
                </div>
                <div className="responsive-grid-2" style={{ gap: '0.75rem' }}>
                  <div className="student-detail-box" style={{ padding: '10px 12px' }}>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Parent Phone (Parent No)</div>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-main)', marginTop: 2, display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {student.parentPhone ? (
                        <a href={`tel:${student.parentPhone}`} style={{ color: '#60a5fa', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <Phone size={13} /> {student.parentPhone}
                        </a>
                      ) : '—'}
                    </div>
                  </div>
                  <div className="student-detail-box" style={{ padding: '10px 12px' }}>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Parent Email</div>
                    <div style={{ fontWeight: 700, fontSize: '0.84rem', color: 'var(--text-main)', marginTop: 2, wordBreak: 'break-word' }}>
                      {student.parentEmail ? (
                        <a href={`mailto:${student.parentEmail}`} style={{ color: '#60a5fa', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <Mail size={13} /> {student.parentEmail}
                        </a>
                      ) : '—'}
                    </div>
                  </div>
                  <div className="student-detail-box" style={{ padding: '10px 12px' }}>
                    <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Student Phone (No)</div>
                    <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-main)', marginTop: 2 }}>
                      {student.phone ? (
                        <a href={`tel:${student.phone}`} style={{ color: '#4ade80', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <Phone size={13} /> {student.phone}
                        </a>
                      ) : '—'}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB CONTENT 3: NOTICE PERIOD */}
          {activeTab === 'notice' && (
            <div style={{ background: noticeForm.isOnNotice ? 'rgba(239,68,68,0.08)' : 'rgba(255,255,255,0.03)', borderRadius: 16, padding: '16px', border: `1px solid ${noticeForm.isOnNotice ? 'rgba(239,68,68,0.35)' : 'rgba(255,255,255,0.08)'}` }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                <div style={{ fontWeight: 700, fontSize: '0.92rem', color: noticeForm.isOnNotice ? '#ef4444' : '#fff', display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <Clock size={18} color={noticeForm.isOnNotice ? '#ef4444' : 'var(--primary)'} />
                  <span>Notice Period & Departure Status</span>
                </div>
                {noticeForm.isOnNotice ? (
                  <span style={{ fontSize: '0.75rem', color: '#ef4444', fontWeight: 800, background: 'rgba(239,68,68,0.18)', padding: '3px 10px', borderRadius: 8, border: '1px solid rgba(239,68,68,0.3)' }}>
                    ⚠️ Vacating Hostel
                  </span>
                ) : (
                  <span style={{ fontSize: '0.75rem', color: '#4ade80', fontWeight: 600, background: 'rgba(34,197,94,0.12)', padding: '3px 10px', borderRadius: 8 }}>
                    Active Resident
                  </span>
                )}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {/* Advance Held Settlement Summary (for 1-month vacate notice or manual adjustment) */}
                {((student.securityDeposit || 0) > 0 || (student.totalPendingAmount || 0) > 0) && (() => {
                  const held = Number(student.securityDeposit) || 0;
                  const due = Number(student.totalPendingAmount) || 0;
                  const net = held - due;
                  return (
                    <div style={{
                      background: 'rgba(34,197,94,0.08)',
                      border: '1px solid rgba(34,197,94,0.28)',
                      borderRadius: 12,
                      padding: '12px 14px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      flexWrap: 'wrap',
                      gap: '10px'
                    }}>
                      <div style={{ fontSize: '0.8rem', lineHeight: 1.5 }}>
                        <div style={{ fontWeight: 700, color: 'var(--text-main)' }}>Advance & Vacate Settlement</div>
                        <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                          Advance Held: <strong style={{ color: 'var(--success)' }}>₹{held.toLocaleString('en-IN')}</strong> · Pending Due: <strong style={{ color: due > 0 ? 'var(--danger)' : 'var(--success)' }}>₹{due.toLocaleString('en-IN')}</strong>
                        </div>
                        <div style={{ fontSize: '0.74rem', fontWeight: 700, marginTop: 2, color: net >= 0 ? 'var(--success)' : 'var(--primary)' }}>
                          {net > 0
                            ? `Net Refund to Student on Vacate: ₹${net.toLocaleString('en-IN')}`
                            : net < 0
                              ? `Collect ₹${Math.abs(net).toLocaleString('en-IN')} remaining after applying Advance`
                              : 'Advance exactly settles pending dues (₹0 balance)'}
                        </div>
                      </div>
                      {held > 0 && due > 0 && (
                        <button
                          type="button"
                          onClick={() => setShowPayment(true)}
                          className="primary-btn"
                          style={{ padding: '7px 12px', fontSize: '0.76rem', minHeight: 0, background: 'var(--success)', color: '#ffffff', boxShadow: 'none' }}
                        >
                          Use Advance Toward Due
                        </button>
                      )}
                    </div>
                  );
                })()}

                <label className="student-detail-box" style={{ display: 'flex', alignItems: 'center', gap: '10px', cursor: 'pointer', fontSize: '0.88rem', fontWeight: 600, padding: '12px' }}>
                  <input
                    type="checkbox"
                    checked={noticeForm.isOnNotice}
                    onChange={e => setNoticeForm({ ...noticeForm, isOnNotice: e.target.checked })}
                    style={{ width: 18, height: 18, accentColor: 'var(--primary)', cursor: 'pointer' }}
                  />
                  <span>Student has submitted Notice / Plans to Vacate Hostel</span>
                </label>

                {noticeForm.isOnNotice && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginTop: 4 }}>
                    <div className="responsive-grid-2" style={{ gap: '10px' }}>
                      <div>
                        <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block', marginBottom: 4, fontWeight: 500 }}>Expected Vacating Date</label>
                        <input
                          type="date"
                          className="custom-input"
                          style={{ padding: '8px 12px', fontSize: '0.85rem' }}
                          value={noticeForm.noticeVacateDate}
                          onChange={e => setNoticeForm({ ...noticeForm, noticeVacateDate: e.target.value })}
                        />
                      </div>
                      <div>
                        <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block', marginBottom: 4, fontWeight: 500 }}>Quick Shortcut Preset</label>
                        <button
                          type="button"
                          className="custom-select"
                          style={{ width: '100%', padding: '8px', fontSize: '0.8rem', color: 'var(--primary)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                          onClick={() => {
                            const nextM = new Date();
                            nextM.setMonth(nextM.getMonth() + 1);
                            const lastDay = new Date(nextM.getFullYear(), nextM.getMonth() + 1, 0).getDate();
                            nextM.setDate(lastDay);
                            setNoticeForm({ ...noticeForm, noticeVacateDate: nextM.toISOString().split('T')[0] });
                          }}
                        >
                          🗓️ End of Next Month
                        </button>
                      </div>
                    </div>
                    <div>
                      <label style={{ fontSize: '0.75rem', color: 'var(--text-muted)', display: 'block', marginBottom: 4, fontWeight: 500 }}>Vacating Reason / Notes</label>
                      <input
                        className="custom-input"
                        style={{ padding: '8px 12px', fontSize: '0.85rem' }}
                        value={noticeForm.noticeReason}
                        onChange={e => setNoticeForm({ ...noticeForm, noticeReason: e.target.value })}
                        placeholder="e.g. Course completed / Relocating next month"
                      />
                    </div>
                  </div>
                )}

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap', marginTop: 6 }}>
                  {student.status !== 'Vacated' && onCheckout && (
                    <button
                      type="button"
                      className="secondary-btn"
                      onClick={() => onCheckout(student)}
                      style={{ padding: '8px 16px', fontSize: '0.84rem', color: '#f97316', borderColor: 'rgba(249,115,22,0.35)' }}
                    >
                      <UserMinus size={14} /> Checkout &amp; Final Settle
                    </button>
                  )}
                  <button
                    type="button"
                    className="primary-btn"
                    disabled={updatingNotice}
                    onClick={handleUpdateNoticeStatus}
                    style={{ padding: '8px 20px', fontSize: '0.85rem' }}
                  >
                    {updatingNotice ? 'Saving Changes…' : '✓ Save Notice Status'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB CONTENT 4: PAYMENT HISTORY */}
          {activeTab === 'history' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {(student.fees || []).length === 0 ? (
                <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: '0.85rem', padding: '2rem', background: 'rgba(128,128,128,0.06)', borderRadius: 14 }}>
                  No payment records found for this student yet.
                </div>
              ) : (
                (student.fees || []).map((f: any) => (
                  <div key={f.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '12px 14px', background: 'rgba(255,255,255,0.03)', borderRadius: 12, border: '1px solid rgba(34,197,94,0.2)', gap: '10px' }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)' }}>
                        {f.periodLabel || f.monthLabel}
                        {f.cycleRangeLabel ? <span style={{ fontWeight: 500, fontSize: '0.76rem', color: 'var(--text-muted)' }}> · {f.cycleRangeLabel}</span> : null}
                      </div>
                      <div style={{ color: 'var(--text-muted)', fontSize: '0.74rem', marginTop: 2 }}>
                        {f.date} · {f.method}{f.upiProvider ? ` (${f.upiProvider})` : ''}{f.receiptNo ? ` · S.No: ${f.receiptNo}` : ''}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right', display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0 }}>
                      <div>
                        <div style={{ fontWeight: 800, fontSize: '0.95rem', color: '#4ade80' }}>₹{Number(f.amount).toLocaleString()}</div>
                        <span style={{ fontSize: '0.68rem', color: '#4ade80', fontWeight: 600 }}>✓ Paid</span>
                      </div>
                      <button className="icon-btn-small" title="Print Payment Voucher" onClick={() => setReceiptTargetFee(f)}>
                        <Printer size={14} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {showPayment && <PaymentModal student={student} selectedMonth={selectedMonth} onClose={() => setShowPayment(false)} onSuccess={() => { setShowPayment(false); onRefresh(); }} />}
      {receiptTargetFee && (
        <PrintReceiptModal
          record={{
            ...receiptTargetFee,
            name: student.name,
            course: student.course,
            branch: student.branch,
            rollNumber: student.rollNumber,
            room: student.room,
            bedNumber: student.bedNumber,
            phone: student.phone,
            parentPhone: student.parentPhone,
            address: student.address,
            paymentDate: receiptTargetFee.date,
            remainingBalance: student.totalPendingAmount,
            advanceCredit: student.advanceCredit,
            securityDeposit: student.securityDeposit
          }}
          onClose={() => setReceiptTargetFee(null)}
        />
      )}
    </>
  );
}

// ─── Admission Form ───────────────────────────────────────────────────────────
const F = ({ label, col, hint, error, children }: { label: string; col?: boolean; hint?: string; error?: string; children: React.ReactNode }) => (
  <div className="form-group" style={col ? { gridColumn: '1/-1' } : {}}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
      <label style={{ fontSize: '0.8rem', margin: 0, color: error ? '#ef4444' : 'var(--text-muted)', fontWeight: error ? 600 : 500 }}>{label}</label>
      {hint && !error && <span style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>{hint}</span>}
    </div>
    {children}
    {error && (
      <div style={{ color: '#ef4444', fontSize: '0.73rem', marginTop: 4, display: 'flex', alignItems: 'center', gap: '4px', animation: 'fadeIn 0.2s ease-out' }}>
        <span style={{ fontSize: '0.8rem' }}>⚠️</span> <span>{error}</span>
      </div>
    )}
  </div>
);

export function AdmissionForm({ student, onClose, onSave, isMobile, onPreviewDoc, onOpenRoomsPage }: { student: any; onClose: () => void; onSave: () => void; isMobile: boolean; onPreviewDoc: (url: string) => void; onOpenRoomsPage: () => void }) {
  const { showToast } = useToast();
  const { settings } = useSettings();
  const monthlyFee = Number(settings?.monthlyFee) || 6000;
  const previousMonthlyFee = settings?.previousMonthlyFee !== undefined && settings?.previousMonthlyFee !== null
    ? Number(settings.previousMonthlyFee)
    : 5500;
  const feeEffectiveMonth = settings?.feeEffectiveMonth || '2026-05';

  const todayStr = new Date().toISOString().split('T')[0];
  const [createdStudentForRoom, setCreatedStudentForRoom] = useState<{ id: string; name: string } | null>(null);

  const [form, setForm] = useState(
    student
      ? {
        ...EMPTY_FORM,
        ...student,
        dateOfJoining: student.dateOfJoining ? student.dateOfJoining.split('T')[0] : todayStr
      }
      : { ...EMPTY_FORM, dateOfJoining: todayStr }
  );
  const [touched, setTouched] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [uploadingDocs, setUploadingDocs] = useState<Record<string, boolean>>({});

  // Simple 2-step setup: (1) Fee Due Till Today (3 choices) + (2) Advance Held (always available combo)
  type DueChoice = 'cleared' | 'months_due' | 'custom_due';
  const [feeChoice, setFeeChoice] = useState<DueChoice>('months_due');
  const [customDueAmount, setCustomDueAmount] = useState<string>('');
  const [advanceHeldInput, setAdvanceHeldInput] = useState<string>(
    student?.securityDeposit ? String(student.securityDeposit) : ''
  );

  const isPastJoiningDate = Boolean(form.dateOfJoining && form.dateOfJoining < todayStr);

  // Auto-select safe default: Paid (₹0) for old residents, This Month Due for today's new admissions
  useEffect(() => {
    if (student) return;
    if (isPastJoiningDate) {
      setFeeChoice('cleared');
    } else {
      setFeeChoice('months_due');
    }
  }, [isPastJoiningDate, student]);

  // Compute plain-English live billing preview
  const preview = (() => {
    const joinStr = form.dateOfJoining || todayStr;
    const [jy, jm, jd] = joinStr.split('-').map(Number);
    const joinDate = (!isNaN(jy) && !isNaN(jm) && !isNaN(jd)) ? new Date(jy, jm - 1, jd) : new Date();
    const joinDay = joinDate.getDate() || 1;
    const joinMonthStr = `${joinDate.getFullYear()}-${String(joinDate.getMonth() + 1).padStart(2, '0')}`;

    const now = new Date();
    const refStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const refMonthStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    const addM = (ms: string, delta: number) => {
      const [y, m] = ms.split('-').map(Number);
      const t = y * 12 + (m - 1) + delta;
      return `${Math.floor(t / 12)}-${String(((t % 12) + 12) % 12 + 1).padStart(2, '0')}`;
    };
    const clampD = (y: number, m0: number, target: number) => {
      const maxD = new Date(y, m0 + 1, 0).getDate();
      return new Date(y, m0, Math.min(target, maxD));
    };
    const fmtDate = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    const rateFor = (ms: string) => (feeEffectiveMonth && ms < feeEffectiveMonth ? previousMonthlyFee : monthlyFee);

    const refDue = clampD(now.getFullYear(), now.getMonth(), joinDay);
    let latestDueMonth: string | null = refDue <= refStart ? refMonthStr : addM(refMonthStr, -1);
    if (refStart < new Date(joinDate.getFullYear(), joinDate.getMonth(), joinDay) || latestDueMonth < joinMonthStr) {
      latestDueMonth = null;
    }

    const nextUpcomingMonth = latestDueMonth ? addM(latestDueMonth, 1) : joinMonthStr;
    const [ny, nm] = nextUpcomingMonth.split('-').map(Number);
    const nextDueDateLabel = fmtDate(clampD(ny, nm - 1, joinDay));
    const nextMonthFee = rateFor(nextUpcomingMonth);
    const currentDueFee = latestDueMonth ? rateFor(latestDueMonth) : nextMonthFee;

    const vOrd = joinDay % 100;
    const sOrd = ['th', 'st', 'nd', 'rd'];
    const dueOrdSuffix = sOrd[(vOrd - 20) % 10] || sOrd[vOrd] || sOrd[0];

    const parsedDue = feeChoice === 'custom_due'
      ? Math.max(0, Math.round(Number(customDueAmount) || 0))
      : feeChoice === 'months_due' && latestDueMonth
        ? currentDueFee
        : 0;
    const parsedAdvance = Math.max(0, Math.round(Number(advanceHeldInput) || 0));

    return {
      joinDay,
      dueDayLabel: `${joinDay}${dueOrdSuffix}`,
      latestDueMonth,
      currentDueFee,
      nextDueDateLabel,
      nextMonthFee,
      parsedDue,
      parsedAdvance
    };
  })();

  const validateSingleField = (key: string, val: any): string => {
    const v = (val || '').toString().trim();
    switch (key) {
      case 'name':
        if (!v) return 'Full name is required';
        if (v.length < 2) return 'Full name must be at least 2 characters';
        return '';
      case 'phone':
        if (!v) return 'Phone number is required';
        if (!/^[6-9]\d{9}$/.test(v)) return 'Must be a valid 10-digit mobile number';
        return '';
      case 'parentPhone':
        if (!v) return 'Parent phone number is required';
        if (!/^[6-9]\d{9}$/.test(v)) return 'Must be a valid 10-digit mobile number';
        return '';
      case 'email':
        if (!v) return 'Email address is required';
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return 'Must be a valid email address';
        return '';
      case 'course':
        if (!v) return 'Academic course is required';
        return '';
      case 'dateOfJoining':
        if (!v) return 'Date of joining is required';
        return '';
      default:
        return '';
    }
  };

  const getFieldError = (key: string): string => {
    if (!touched[key]) return '';
    return validateSingleField(key, form[key]);
  };

  const handleFieldBlur = (key: string) => {
    setTouched(prev => ({ ...prev, [key]: true }));
  };

  const f = (key: string, val: any) => {
    setForm((prev: any) => ({
      ...prev,
      [key]: val
    }));
    setTouched(prev => ({ ...prev, [key]: true }));
  };

  const handleFileUpload = async (
    fieldKey: 'photoUrl' | 'aadharCardUrl' | 'studentIdCardUrl',
    docLabel: string,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 12 * 1024 * 1024) {
      showToast('File size must be under 12MB', 'error');
      return;
    }

    const bucket = fieldKey === 'aadharCardUrl' ? 'aadhar' : 'students';
    const docType = fieldKey === 'aadharCardUrl' ? 'aadhar' : fieldKey === 'photoUrl' ? 'photo' : 'student_id';

    setUploadingDocs(prev => ({ ...prev, [fieldKey]: true }));
    try {
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const base64Data = reader.result as string;
          const res = await fetch('/api/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fileName: file.name,
              fileData: base64Data,
              bucket,
              docType,
              studentId: student?.dbId || student?.id || undefined
            })
          });
          if (res.ok) {
            const data = await res.json();
            f(fieldKey, data.url);
            showToast(`${docLabel} stored in Neon "${bucket}" bucket!`, 'success');
          } else {
            const errData = await res.json().catch(() => ({}));
            showToast(errData.error || 'Failed to upload file to Neon bucket', 'error');
          }
        } catch (err: any) {
          showToast('Upload error: ' + err.message, 'error');
        } finally {
          setUploadingDocs(prev => ({ ...prev, [fieldKey]: false }));
        }
      };
      reader.readAsDataURL(file);
    } catch (err: any) {
      showToast('Upload error: ' + err.message, 'error');
      setUploadingDocs(prev => ({ ...prev, [fieldKey]: false }));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const requiredKeys = ['name', 'phone', 'parentPhone', 'email', 'course', 'dateOfJoining'];
    const newTouched: Record<string, boolean> = {};
    let hasError = false;

    requiredKeys.forEach(k => {
      newTouched[k] = true;
      const err = validateSingleField(k, form[k]);
      if (err) hasError = true;
    });

    setTouched(newTouched);

    if (hasError) {
      showToast('Please fill all required fields correctly', 'error');
      return;
    }

    if (!student && feeChoice === 'custom_due' && preview.parsedDue <= 0) {
      showToast('Please enter or tap the exact pending ₹ amount due (> ₹0)', 'error');
      return;
    }

    setSaving(true);
    try {
      const url = student ? `/api/students/${student.dbId || student.id}` : '/api/students';
      const payload: any = {
        ...form,
        branch: form.branch || 'General',
        year: form.year || '1st Year',
        state: form.state || 'Hyderabad',
        dateOfJoining: form.dateOfJoining || todayStr,
        securityDeposit: preview.parsedAdvance
      };
      if (!student) {
        payload.feeStatusPreset = feeChoice;
        if (feeChoice === 'months_due') {
          payload.unpaidMonthsCount = 1;
        } else if (feeChoice === 'custom_due') {
          payload.openingAmount = preview.parsedDue;
        }
      }
      const res = await fetch(url, {
        method: student ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const created = await res.json().catch(() => ({}));
        onSave();
        if (!student && created?.id) {
          showToast('Student added! Now assign a room & bed.', 'success');
          setCreatedStudentForRoom({ id: created.id, name: created.name || form.name });
        } else {
          showToast('Student updated successfully!', 'success');
          onClose();
        }
      } else {
        const err = await res.json();
        showToast(err.error || 'Failed to save student', 'error');
      }
    } catch (err: any) {
      showToast('Error: ' + err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        width: '100vw',
        height: '100dvh',
        background: 'rgba(0,0,0,0.7)',
        backdropFilter: 'blur(8px)',
        WebkitBackdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: isMobile ? 'flex-end' : 'center',
        justifyContent: 'center',
        zIndex: 2500,
        overflowY: 'auto',
        WebkitOverflowScrolling: 'touch',
        padding: isMobile ? 0 : '1rem',
        animation: 'fadeIn 0.2s ease'
      }}
      onClick={onClose}
    >
      <div
        className={isMobile ? 'bottom-sheet' : 'glass-panel'}
        style={
          isMobile
            ? {
              padding: '18px 16px 24px',
              width: '100%',
              maxHeight: '88dvh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              overscrollBehavior: 'contain',
              touchAction: 'pan-y'
            }
            : {
              width: '100%',
              maxWidth: '560px',
              maxHeight: 'calc(100dvh - 3rem)',
              padding: '1.75rem',
              position: 'relative',
              border: '1px solid var(--border-light)',
              boxShadow: 'var(--modal-shadow)',
              background: 'var(--modal-bg)',
              backdropFilter: 'blur(20px)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              overscrollBehavior: 'contain',
              touchAction: 'pan-y'
            }
        }
        onClick={e => e.stopPropagation()}
      >
        {isMobile && <div className="bottom-sheet-handle" />}

        {/* Modal Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexShrink: 0 }}>
          <div>
            <h2 style={{ margin: 0, fontSize: isMobile ? '1.15rem' : '1.3rem', fontWeight: 800, color: 'var(--text-main)' }}>
              {createdStudentForRoom
                ? `Allocate Room · ${createdStudentForRoom.name}`
                : student
                  ? 'Edit Student'
                  : 'Add New Student'}
            </h2>
            {!student && (
              <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: 2 }}>
                {createdStudentForRoom ? 'Step 2 of 2 · Assign a vacant bed (optional)' : 'Step 1 of 2 · Resident details & initial fee ledger'}
              </div>
            )}
          </div>
          <button className="icon-btn-small" onClick={onClose} aria-label="Close modal">
            <X size={18} />
          </button>
        </div>

        {/* Step 2: Inline Room & Bed Allocation Panel */}
        {createdStudentForRoom ? (
          <div style={{ overflowY: 'auto', WebkitOverflowScrolling: 'touch', flex: 1, minHeight: 0 }}>
            <RoomBedPickerPanel
              student={createdStudentForRoom}
              showSuccessBanner
              onAllocated={() => {
                onSave();
                onClose();
              }}
              onClose={onClose}
              onOpenRoomsPage={() => {
                onClose();
                onOpenRoomsPage();
              }}
            />
          </div>
        ) : (
          /* Scrollable Form Body */
          <form
            onSubmit={handleSubmit}
            noValidate
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '1rem',
              overflowY: 'auto',
              WebkitOverflowScrolling: 'touch',
              touchAction: 'pan-y',
              overscrollBehavior: 'contain',
              flex: 1,
              minHeight: 0,
              paddingRight: '4px'
            }}
          >
            {/* Full Name */}
            <F label="Full Name *" error={getFieldError('name')}>
              <input
                required
                className={`custom-input ${getFieldError('name') ? 'input-error' : ''}`}
                value={form.name}
                onChange={e => f('name', e.target.value)}
                onBlur={() => handleFieldBlur('name')}
                placeholder="Student's full name"
                autoFocus={!isMobile}
              />
            </F>

            {/* Student Phone & Parent Phone */}
            <div className="responsive-grid-2" style={{ gap: '0.85rem' }}>
              <F label="Phone Number (No) *" error={getFieldError('phone')} hint="10-digit mobile">
                <input
                  required
                  type="tel"
                  className={`custom-input ${getFieldError('phone') ? 'input-error' : ''}`}
                  value={form.phone}
                  onChange={e => f('phone', e.target.value.replace(/\D/g, '').slice(0, 10))}
                  onBlur={() => handleFieldBlur('phone')}
                  placeholder="Student 10-digit mobile"
                  maxLength={10}
                />
              </F>

              <F label="Parent Phone (Parent No) *" error={getFieldError('parentPhone')} hint="10-digit mobile">
                <input
                  required
                  type="tel"
                  className={`custom-input ${getFieldError('parentPhone') ? 'input-error' : ''}`}
                  value={form.parentPhone}
                  onChange={e => f('parentPhone', e.target.value.replace(/\D/g, '').slice(0, 10))}
                  onBlur={() => handleFieldBlur('parentPhone')}
                  placeholder="Parent 10-digit mobile"
                  maxLength={10}
                />
              </F>
            </div>

            {/* Email Address, Parent Email & Academic / Course */}
            <div className="responsive-grid-2" style={{ gap: '0.85rem' }}>
              <F label="Student Email *" error={getFieldError('email')}>
                <input
                  required
                  type="email"
                  className={`custom-input ${getFieldError('email') ? 'input-error' : ''}`}
                  value={form.email}
                  onChange={e => f('email', e.target.value)}
                  onBlur={() => handleFieldBlur('email')}
                  placeholder="student@domain.com"
                />
              </F>

              <F label="Academic / Course *" error={getFieldError('course')}>
                <select
                  required
                  className="custom-input"
                  value={form.course}
                  onChange={e => f('course', e.target.value)}
                >
                  {form.course && !COURSES.includes(form.course) && (
                    <option value={form.course}>{form.course}</option>
                  )}
                  {COURSES.map(c => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </F>

              <F label="Joining Date *" error={getFieldError('dateOfJoining')}>
                <input
                  required
                  type="date"
                  className={`custom-input ${getFieldError('dateOfJoining') ? 'input-error' : ''}`}
                  value={form.dateOfJoining}
                  onChange={e => f('dateOfJoining', e.target.value)}
                  onBlur={() => handleFieldBlur('dateOfJoining')}
                />
                {!getFieldError('dateOfJoining') && (
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 4 }}>
                    Monthly bill day: <strong>{preview.dueDayLabel}</strong>
                  </div>
                )}
              </F>
            </div>

            {/* Unified 2-Step Fee & Advance Setup (Always visible — works for New, Old & Any Combo) */}
            {student ? (
              <div style={{
                background: 'rgba(128,128,128,0.06)',
                border: '1px solid var(--border-light)',
                borderRadius: 14,
                padding: '14px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px'
              }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-main)' }}>Advance Held (₹)</div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Held until 1-month vacate notice, or adjustable anytime from Pay.</div>
                </div>
                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                  {[0, 2000, 5000, 10000].map(amt => {
                    const active = preview.parsedAdvance === amt;
                    return (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setAdvanceHeldInput(amt === 0 ? '' : String(amt))}
                        style={{
                          padding: '6px 11px',
                          borderRadius: 8,
                          fontSize: '0.76rem',
                          fontWeight: 700,
                          cursor: 'pointer',
                          border: active ? '1.5px solid var(--success)' : '1px solid var(--border-dim)',
                          background: active ? 'var(--success)' : 'rgba(128,128,128,0.08)',
                          color: active ? '#ffffff' : 'var(--text-main)'
                        }}
                      >
                        {amt === 0 ? 'None (₹0)' : `₹${amt.toLocaleString('en-IN')}`}
                      </button>
                    );
                  })}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--success)' }}>₹</span>
                  <input
                    type="number"
                    min={0}
                    className="custom-input"
                    value={advanceHeldInput}
                    onChange={e => setAdvanceHeldInput(e.target.value)}
                    placeholder="Enter advance amount (e.g. 5000)"
                    style={{ flex: 1 }}
                  />
                </div>
              </div>
            ) : (
              <div style={{
                background: 'rgba(128,128,128,0.06)',
                border: '1px solid var(--border-light)',
                borderRadius: 14,
                padding: '14px',
                display: 'flex',
                flexDirection: 'column',
                gap: '12px'
              }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)' }}>
                    1. Fee Due Till Today
                  </div>
                  <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginTop: 2 }}>
                    {isPastJoiningDate
                      ? 'Old resident: defaults to Paid (₹0) so settled past months are not charged.'
                      : 'Choose starting rent status — tap Paid (₹0) if already collected today.'}
                  </div>
                </div>

                {/* Step 1: 3 High-Contrast Simple Buttons */}
                <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : 'repeat(3, 1fr)', gap: '8px' }}>
                  {[
                    { id: 'cleared' as const, title: '✓ Paid (₹0)', sub: 'No fee due now' },
                    { id: 'months_due' as const, title: 'This Month Due', sub: `₹${preview.currentDueFee.toLocaleString('en-IN')}` },
                    { id: 'custom_due' as const, title: 'Other Amount (₹)', sub: '2k / 5k / 10k / custom' },
                  ].map(opt => {
                    const active = feeChoice === opt.id;
                    const disabled = opt.id === 'months_due' && !preview.latestDueMonth;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={disabled}
                        onClick={() => setFeeChoice(opt.id)}
                        style={{
                          padding: '10px 12px',
                          borderRadius: 10,
                          border: active ? '2px solid var(--primary)' : '1px solid var(--border-dim)',
                          background: active ? 'var(--primary)' : 'rgba(128,128,128,0.08)',
                          color: disabled ? 'var(--text-muted)' : (active ? '#ffffff' : 'var(--text-main)'),
                          opacity: disabled ? 0.45 : 1,
                          cursor: disabled ? 'not-allowed' : 'pointer',
                          textAlign: 'left',
                          transition: 'all 0.15s'
                        }}
                      >
                        <div style={{ fontSize: '0.8rem', fontWeight: 800 }}>{opt.title}</div>
                        <div style={{ fontSize: '0.69rem', color: active ? 'rgba(255,255,255,0.92)' : 'var(--text-muted)', marginTop: 2 }}>{opt.sub}</div>
                      </button>
                    );
                  })}
                </div>

                {/* Quick Chips + Manual Input for Other Due Amount */}
                {feeChoice === 'custom_due' && (
                  <div style={{ background: 'rgba(128,128,128,0.06)', border: '1px solid var(--border-dim)', padding: '10px 12px', borderRadius: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: '0.75rem', fontWeight: 700, color: 'var(--text-main)' }}>
                      Enter or tap pending due amount (₹):
                    </div>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      {[2000, 5000, 10000].map(amt => {
                        const chipActive = preview.parsedDue === amt;
                        return (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => setCustomDueAmount(String(amt))}
                            style={{
                              padding: '5px 11px',
                              borderRadius: 8,
                              fontSize: '0.75rem',
                              fontWeight: 700,
                              cursor: 'pointer',
                              border: chipActive ? '1.5px solid var(--primary)' : '1px solid var(--border-dim)',
                              background: chipActive ? 'var(--primary)' : 'rgba(128,128,128,0.08)',
                              color: chipActive ? '#ffffff' : 'var(--text-main)'
                            }}
                          >
                            ₹{amt.toLocaleString('en-IN')}
                          </button>
                        );
                      })}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--primary)' }}>₹</span>
                      <input
                        type="number"
                        min={1}
                        className="custom-input"
                        value={customDueAmount}
                        onChange={e => setCustomDueAmount(e.target.value)}
                        placeholder="Type exact ₹ due (e.g. 3500)"
                        style={{ flex: 1 }}
                      />
                    </div>
                  </div>
                )}

                {/* Step 2: Independent Advance Held Combo (Always visible with Paid / Due / Custom) */}
                <div style={{ borderTop: '1px dashed var(--border-dim)', paddingTop: '10px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.86rem', color: 'var(--text-main)' }}>
                      2. Advance Paid / Held (₹) <span style={{ fontWeight: 500, fontSize: '0.72rem', color: 'var(--text-muted)' }}>(Optional)</span>
                    </div>
                    <div style={{ fontSize: '0.71rem', color: 'var(--text-muted)', marginTop: 1 }}>
                      Normally held until 1-month vacate notice — works with Paid, Due, or Custom.
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                    {[0, 2000, 5000, 10000].map(amt => {
                      const chipActive = preview.parsedAdvance === amt;
                      return (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setAdvanceHeldInput(amt === 0 ? '' : String(amt))}
                          style={{
                            padding: '5px 11px',
                            borderRadius: 8,
                            fontSize: '0.75rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                            border: chipActive ? '1.5px solid var(--success)' : '1px solid var(--border-dim)',
                            background: chipActive ? 'var(--success)' : 'rgba(128,128,128,0.08)',
                            color: chipActive ? '#ffffff' : 'var(--text-main)'
                          }}
                        >
                          {amt === 0 ? 'None (₹0)' : `₹${amt.toLocaleString('en-IN')}`}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: '1rem', fontWeight: 800, color: 'var(--success)' }}>₹</span>
                    <input
                      type="number"
                      min={0}
                      className="custom-input"
                      value={advanceHeldInput}
                      onChange={e => setAdvanceHeldInput(e.target.value)}
                      placeholder="Or type any advance amount (e.g. 5000)"
                      style={{ flex: 1 }}
                    />
                  </div>
                </div>

                {/* Clean Theme-Adaptive Summary Strip */}
                <div style={{
                  background: 'rgba(128,128,128,0.08)',
                  borderRadius: 10,
                  padding: '9px 12px',
                  fontSize: '0.76rem',
                  lineHeight: 1.55,
                  color: 'var(--text-main)',
                  borderLeft: `3px solid ${preview.parsedDue > 0 ? 'var(--primary)' : 'var(--success)'}`
                }}>
                  <div>
                    <strong>Due Now:</strong>{' '}
                    <span style={{ fontWeight: 800, color: preview.parsedDue > 0 ? 'var(--primary)' : 'var(--success)' }}>
                      ₹{preview.parsedDue.toLocaleString('en-IN')}
                    </span>
                    {' · '}
                    <strong>Advance Held:</strong>{' '}
                    <span style={{ fontWeight: 800, color: 'var(--success)' }}>
                      ₹{preview.parsedAdvance.toLocaleString('en-IN')}
                    </span>
                  </div>
                  <div style={{ color: 'var(--text-muted)', fontSize: '0.72rem' }}>
                    Next monthly fee (₹{preview.nextMonthFee.toLocaleString('en-IN')}) starts on <strong>{preview.nextDueDateLabel}</strong>
                  </div>
                </div>
              </div>
            )}

            {/* Optional Profile Photo & Identity Document Uploads (Neon Postgres Buckets) */}
            <div className="responsive-grid-2" style={{ gap: '0.85rem' }}>
              {[
                {
                  key: 'photoUrl' as const,
                  fieldLabel: 'Student Photo (Optional)',
                  attachedLabel: 'Student Photo Attached',
                  emptyLabel: 'Upload Student Photo',
                  toastLabel: 'Student photo'
                },
                {
                  key: 'aadharCardUrl' as const,
                  fieldLabel: 'Aadhaar Card Photo (Optional)',
                  attachedLabel: 'Aadhaar Photo Attached',
                  emptyLabel: 'Upload Aadhaar Photo',
                  toastLabel: 'Aadhaar photo'
                },
                {
                  key: 'studentIdCardUrl' as const,
                  fieldLabel: 'Student ID Card Photo (Optional)',
                  attachedLabel: 'Student ID Card Attached',
                  emptyLabel: 'Upload Student ID Card',
                  toastLabel: 'Student ID card'
                }
              ].map(doc => {
                const docUrl = form[doc.key];
                const isUploading = Boolean(uploadingDocs[doc.key]);
                return (
                  <F key={doc.key} label={doc.fieldLabel}>
                    <div style={{
                      background: 'rgba(128,128,128,0.04)',
                      border: '1px dashed var(--border-light)',
                      borderRadius: 14,
                      padding: '12px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px'
                    }}>
                      {docUrl ? (
                        <div style={{ position: 'relative', flexShrink: 0 }}>
                          {docUrl.toLowerCase().endsWith('.pdf') || docUrl.startsWith('data:application/pdf') ? (
                            <div
                              onClick={() => onPreviewDoc(docUrl)}
                              title="Click to inspect PDF"
                              style={{
                                width: 56,
                                height: 56,
                                borderRadius: 10,
                                border: '2px solid var(--primary)',
                                background: 'rgba(249,115,22,0.12)',
                                color: 'var(--primary)',
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: 2,
                                cursor: 'pointer',
                                fontSize: '0.62rem',
                                fontWeight: 800
                              }}
                            >
                              <FileText size={20} />
                              <span>PDF</span>
                            </div>
                          ) : (
                            <img
                              src={docUrl}
                              alt={`${doc.toastLabel} preview`}
                              onClick={() => onPreviewDoc(docUrl)}
                              title="Click to inspect photo"
                              style={{
                                width: 56,
                                height: 56,
                                borderRadius: 10,
                                objectFit: 'cover',
                                border: '2px solid var(--primary)',
                                cursor: 'pointer'
                              }}
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => f(doc.key, '')}
                            style={{
                              position: 'absolute',
                              top: -6,
                              right: -6,
                              background: 'var(--danger)',
                              color: '#fff',
                              border: 'none',
                              borderRadius: '50%',
                              width: 20,
                              height: 20,
                              cursor: 'pointer',
                              fontSize: 12,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center'
                            }}
                            title={`Remove ${doc.toastLabel}`}
                          >
                            ✕
                          </button>
                        </div>
                      ) : (
                        <div style={{
                          width: 46,
                          height: 46,
                          borderRadius: 12,
                          background: 'rgba(249,115,22,0.12)',
                          border: '1px solid rgba(249,115,22,0.3)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          color: 'var(--primary)',
                          flexShrink: 0
                        }}>
                          <Camera size={22} />
                        </div>
                      )}

                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: '0.82rem', color: 'var(--text-main)', marginBottom: 2 }}>
                          {docUrl ? doc.attachedLabel : doc.emptyLabel}
                        </div>
                        <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', marginBottom: 8 }}>
                          JPG, PNG, WebP or PDF (under 12MB)
                        </div>
                        <label style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '5px 12px',
                          background: 'rgba(249,115,22,0.15)',
                          border: '1px solid rgba(249,115,22,0.4)',
                          borderRadius: 8,
                          color: 'var(--primary)',
                          fontSize: '0.74rem',
                          fontWeight: 700,
                          cursor: 'pointer'
                        }}>
                          <Upload size={13} />
                          <span>{isUploading ? 'Uploading…' : docUrl ? 'Change File' : 'Select Photo File'}</span>
                          <input
                            type="file"
                            accept="image/*,application/pdf"
                            onChange={e => handleFileUpload(doc.key, doc.toastLabel, e)}
                            style={{ display: 'none' }}
                            disabled={isUploading}
                          />
                        </label>
                      </div>
                    </div>
                  </F>
                );
              })}
            </div>

            {/* Action Buttons */}
            <div style={{ display: 'flex', gap: '0.75rem', marginTop: '0.5rem', flexShrink: 0 }}>
              <button
                type="button"
                className="ghost-btn"
                style={{ flex: 1, minHeight: 42, justifyContent: 'center' }}
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="primary-btn"
                style={{ flex: 1.5, minHeight: 42, justifyContent: 'center' }}
                disabled={saving || Object.values(uploadingDocs).some(Boolean)}
              >
                {saving ? 'Saving…' : student ? '✓ Update Student' : 'Next: Allocate Room →'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

// ─── Main Students Component ──────────────────────────────────────────────────
export default function Students() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { settings } = useSettings();
  const { selectedBuildingId } = useBuilding();
  const monthlyFee = settings?.monthlyFee || 5500;
  const [students, setStudents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedMonth, setSelectedMonth] = useState(MONTHS[0].value);

  const [searchTerm, setSearchTerm] = useState('');
  const [courseFilter, setCourseFilter] = useState('all');
  const [feeFilter, setFeeFilter] = useState<'all' | 'Paid' | 'Pending' | 'Enrolled'>('all');

  const [showForm, setShowForm] = useState(false);
  const [editingStudent, setEditingStudent] = useState<any>(null);
  const [allocatingStudent, setAllocatingStudent] = useState<{ id: string; name: string } | null>(null);
  const [viewingStudent, setViewingStudent] = useState<any>(null);
  const [payingStudent, setPayingStudent] = useState<any>(null);
  const [reminderStudent, setReminderStudent] = useState<{ id: string; name: string } | null>(null);
  const [previewDocUrl, setPreviewDocUrl] = useState<string | null>(null);

  const [residentTab, setResidentTab] = useState<'active' | 'vacated'>('active');

  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const fetchStudents = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/students?month=${selectedMonth}&buildingId=${selectedBuildingId}`);
      if (res.ok) setStudents(await res.json());
    } catch (e) { showToast('Failed to fetch students', 'error'); }
    finally { setLoading(false); }
  }, [selectedMonth, selectedBuildingId]);

  useEffect(() => { fetchStudents(); }, [fetchStudents]);

  const handleSendIndividualReminder = (student: any) => {
    const studentId = student.dbId || student.id;
    if (!studentId) return;
    setReminderStudent({ id: studentId, name: student.name });
  };

  const [vacatingStudent, setVacatingStudent] = useState<any>(null);
  const [confirmState, setConfirmState] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText: string;
    variant: 'danger' | 'warning' | 'info';
    onConfirm: () => void;
  } | null>(null);

  const handleVacateStudent = (student: any) => {
    setVacatingStudent(student);
  };

  const handleDownloadSettlementPdf = async (student: any) => {
    const safeName = String(student.name || 'Resident').replace(/[^a-zA-Z0-9_-]/g, '_');
    try {
      await downloadExitSettlementPdf(
        String(student.dbId),
        `No_Dues_Settlement_${safeName}.pdf`
      );
      showToast('Settlement PDF downloaded!', 'success');
    } catch (e: any) {
      showToast(e.message || 'Failed to download settlement PDF', 'error');
    }
  };

  const handleReadmitStudent = (student: any) => {
    setConfirmState({
      isOpen: true,
      title: 'Re-admit Resident',
      message: `Re-admit ${student.name} back to Active Residents list?`,
      confirmText: 'Re-admit Student',
      variant: 'info',
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/students/${student.dbId}/readmit`, { method: 'PUT' });
          if (res.ok) {
            showToast(`${student.name} restored to Active Residents`, 'success');
            fetchStudents();
          } else {
            showToast('Failed to re-admit student', 'error');
          }
        } catch (e: any) {
          showToast('Re-admit error: ' + e.message, 'error');
        }
      }
    });
  };

  const handleDeactivateStudent = (student: any) => {
    setConfirmState({
      isOpen: true,
      title: 'Deactivate & Archive Student',
      message: `Deactivate ${student.name}? They will be removed from the resident list and unallocated from any room, while all fee records, receipts, complaints, and documents remain safely preserved in the database with a deactivation timestamp.`,
      confirmText: 'Deactivate Student',
      variant: 'danger',
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await fetch(`/api/students/${student.dbId}`, { method: 'DELETE' });
          if (res.ok) {
            showToast(`${student.name} deactivated (DB records & receipts preserved)`, 'success');
            fetchStudents();
          } else {
            showToast('Deactivation failed', 'error');
          }
        } catch (e: any) {
          showToast('Deactivation error: ' + e.message, 'error');
        }
      }
    });
  };

  const activeStudents = students.filter(s => s.status !== 'Vacated');
  const activeCount = activeStudents.length;
  const vacatedCount = students.filter(s => s.status === 'Vacated').length;

  const enrolledInMonthStudents = activeStudents.filter(s => s.feeStatus !== 'Not Enrolled');
  const enrolledCount = enrolledInMonthStudents.length;
  const notEnrolledCount = activeStudents.filter(s => s.feeStatus === 'Not Enrolled').length;

  const paidCount = enrolledInMonthStudents.filter(s => (s.totalPendingAmount || 0) === 0 && s.feeStatus !== 'Upcoming').length;
  const pendingCount = enrolledInMonthStudents.filter(s => s.feeStatus === 'Pending' || (s.totalPendingAmount || 0) > 0).length;

  const selectedMonthObj = MONTHS.find(m => m.value === selectedMonth);
  const selectedMonthLabel = selectedMonthObj?.label || selectedMonth;

  const filtered = students.filter(s => {
    const isVacated = s.status === 'Vacated';
    if (residentTab === 'active' && isVacated) return false;
    if (residentTab === 'vacated' && !isVacated) return false;

    const matchSearch = s.name.toLowerCase().includes(searchTerm.toLowerCase()) || (s.room || '').toLowerCase().includes(searchTerm.toLowerCase());
    const matchCourse = courseFilter === 'all' || s.course.toLowerCase().includes(courseFilter.toLowerCase());
    const matchFee = feeFilter === 'all'
      ? true
      : feeFilter === 'Enrolled'
        ? s.feeStatus !== 'Not Enrolled'
        : s.feeStatus === feeFilter;
    return matchSearch && matchCourse && matchFee;
  }).sort((a, b) => {
    if (a.feeStatus !== b.feeStatus) {
      return a.feeStatus === 'Pending' ? -1 : 1;
    }
    const countA = a.pendingMonthsCount || 0;
    const countB = b.pendingMonthsCount || 0;
    if (countB !== countA) {
      return countB - countA;
    }
    return a.name.localeCompare(b.name);
  });

  return (
    <div className="animate-fade-in">
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: isMobile ? 'flex-start' : 'center', flexDirection: isMobile ? 'column' : 'row', gap: '1rem', marginBottom: '1.25rem' }}>
        <div>
          <h1 className="page-title" style={{ margin: '0 0 4px 0', fontSize: isMobile ? '1.35rem' : '1.6rem' }}>Resident Management</h1>
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.82rem' }}>
            {activeCount} Active Residents · {enrolledCount} Enrolled in {selectedMonthLabel}{notEnrolledCount > 0 ? ` (${notEnrolledCount} joined later)` : ''} · {vacatedCount} Vacated · Monthly fee ₹{monthlyFee.toLocaleString('en-IN')}
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', width: isMobile ? '100%' : 'auto', justifyContent: isMobile ? 'space-between' : 'flex-end', flexWrap: 'wrap' }}>
          {/* Month selector */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'var(--surface-input)', border: '1px solid var(--border-light)', borderRadius: 10, padding: '8px 12px', flex: isMobile ? 1 : 'none' }}>
            <Calendar size={14} color="var(--primary)" />
            <select className="custom-select" style={{ background: 'transparent', border: 'none', padding: 0, color: 'var(--text-main)', fontSize: '0.82rem', width: '100%', cursor: 'pointer' }}
              value={selectedMonth} onChange={e => setSelectedMonth(e.target.value)}>
              {MONTHS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </div>
          <button className="primary-btn" style={{ minHeight: 38, padding: '8px 16px' }} onClick={() => { setEditingStudent(null); setShowForm(true); }}>
            <UserPlus size={15} /> Add Student
          </button>
        </div>
      </div>

      {/* Stats Cards: 2x2 Interactive KPI Grid on Mobile, Flex Chips on Desktop */}
      {isMobile ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '0.65rem', marginBottom: '1.25rem' }}>
          {[
            { label: 'Active Residents', value: activeCount, color: 'var(--primary)', tab: 'active', filter: 'all', icon: Users, sub: `${enrolledCount} enrolled in ${selectedMonthLabel}` },
            { label: 'Pending Dues', value: pendingCount, color: 'var(--warning)', tab: 'active', filter: 'Pending', icon: Clock, sub: 'Needs follow-up' },
            { label: 'Fee Paid', value: paidCount, color: 'var(--success)', tab: 'active', filter: 'Paid', icon: CheckCircle, sub: `Cleared for ${selectedMonthLabel}` },
            { label: 'Former / Vacated', value: vacatedCount, color: '#ef4444', tab: 'vacated', filter: 'all', icon: Archive, sub: 'Left hostel' },
          ].map(({ label, value, color, tab, filter, icon: Icon, sub }) => (
            <div
              key={label}
              onClick={() => {
                setResidentTab(tab as any);
                setFeeFilter(filter as any);
              }}
              style={{
                background: (residentTab === tab && (feeFilter === filter || (filter === 'all' && feeFilter === 'all')))
                  ? 'rgba(249,115,22,0.1)'
                  : 'var(--surface-2)',
                border: (residentTab === tab && (feeFilter === filter || (filter === 'all' && feeFilter === 'all')))
                  ? '1px solid var(--primary)'
                  : '1px solid var(--border-dim)',
                borderRadius: 14,
                padding: '10px 12px',
                cursor: 'pointer',
                transition: 'all 0.2s ease',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <span style={{ color: 'var(--text-muted)', fontSize: '0.72rem', fontWeight: 600 }}>{label}</span>
                <Icon size={13} color={color} />
              </div>
              <div style={{ fontSize: '1.35rem', fontWeight: 800, color, lineHeight: 1.1 }}>{value}</div>
              <div style={{ fontSize: '0.66rem', color: 'var(--text-muted)', marginTop: 3 }}>{sub}</div>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
          {[
            { label: 'Active Residents', value: activeCount, color: 'var(--primary)' },
            { label: `Enrolled (${selectedMonthLabel})`, value: enrolledCount, color: 'var(--text-main)' },
            { label: 'Fee Paid', value: paidCount, color: 'var(--success)' },
            { label: 'Fee Pending', value: pendingCount, color: 'var(--warning)' },
            ...(notEnrolledCount > 0 ? [{ label: 'Joined Later', value: notEnrolledCount, color: 'var(--text-muted)' }] : []),
            { label: 'Vacated / Left', value: vacatedCount, color: 'var(--danger)' },
          ].map(({ label, value, color }) => (
            <div key={label} style={{ background: 'var(--surface-2)', border: '1px solid var(--border-dim)', borderRadius: 12, padding: '8px 16px', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ color, fontWeight: 700, fontSize: '1.1rem' }}>{value}</span>
              <span style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>{label}</span>
            </div>
          ))}
        </div>
      )}

      {/* Main Panel */}
      <div className="glass-panel" style={{ padding: isMobile ? '1rem 0.85rem' : '1.5rem' }}>

        {/* Tab Switcher: Active Residents vs Vacated Residents */}
        <div style={{
          display: 'flex',
          background: 'var(--surface-input)',
          borderRadius: 12,
          padding: 3,
          border: '1px solid var(--border-dim)',
          marginBottom: '1rem',
          width: isMobile ? '100%' : 'fit-content'
        }}>
          <button
            type="button"
            onClick={() => setResidentTab('active')}
            style={{
              flex: isMobile ? 1 : 'none',
              padding: '7px 16px',
              borderRadius: 9,
              border: 'none',
              background: residentTab === 'active' ? 'var(--primary)' : 'transparent',
              color: residentTab === 'active' ? '#fff' : 'var(--text-muted)',
              fontWeight: 700,
              fontSize: '0.82rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              transition: 'all 0.15s ease'
            }}
          >
            <UserCheck size={14} /> Active Residents ({activeCount})
          </button>
          <button
            type="button"
            onClick={() => setResidentTab('vacated')}
            style={{
              flex: isMobile ? 1 : 'none',
              padding: '7px 16px',
              borderRadius: 9,
              border: 'none',
              background: residentTab === 'vacated' ? '#ef4444' : 'transparent',
              color: residentTab === 'vacated' ? '#fff' : 'var(--text-muted)',
              fontWeight: 700,
              fontSize: '0.82rem',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '6px',
              transition: 'all 0.15s ease'
            }}
          >
            <Archive size={14} /> Vacated ({vacatedCount})
          </button>
        </div>

        {/* Search & Quick Filters */}
        <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: '0.75rem', marginBottom: '1.25rem', alignItems: isMobile ? 'stretch' : 'center' }}>
          <div className="search-bar" style={{ width: isMobile ? '100%' : 260 }}>
            <Search size={15} color="var(--text-muted)" />
            <input placeholder="Search resident or room…" value={searchTerm} onChange={e => setSearchTerm(e.target.value)} />
            {searchTerm && (
              <button onClick={() => setSearchTerm('')} style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: 0 }}>
                <X size={14} />
              </button>
            )}
          </div>

          <div style={{
            display: 'flex',
            gap: '6px',
            alignItems: 'center',
            overflowX: 'auto',
            paddingBottom: isMobile ? 2 : 0,
            WebkitOverflowScrolling: 'touch',
            scrollbarWidth: 'none'
          }}>
            <select className="custom-select" style={{ minWidth: 125, fontSize: '0.78rem', padding: '6px 10px' }} value={courseFilter} onChange={e => setCourseFilter(e.target.value)}>
              <option value="all">All Courses</option>
              {COURSES.map(c => <option key={c} value={c.toLowerCase()}>{c}</option>)}
            </select>

            {(['all', 'Enrolled', 'Paid', 'Pending'] as const).map(f => (
              <button
                key={f}
                onClick={() => setFeeFilter(f)}
                style={{
                  padding: '6px 12px',
                  borderRadius: 8,
                  border: '1px solid',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                  transition: 'all 0.15s',
                  borderColor: feeFilter === f ? 'var(--primary)' : 'var(--border-dim)',
                  background: feeFilter === f ? 'rgba(249,115,22,0.15)' : 'rgba(255,255,255,0.03)',
                  color: feeFilter === f ? 'var(--primary)' : 'var(--text-muted)'
                }}
              >
                {f === 'all' ? 'All Residents' : f === 'Enrolled' ? '✓ Enrolled Only' : f === 'Paid' ? '✓ Paid Only' : '⚡ Due Only'}
              </button>
            ))}
          </div>
        </div>

        <div className="table-container hide-on-mobile">
          <div className="table-responsive">
            <table className="custom-table" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Student</th>
                  <th>Course · Branch</th>
                  <th>Room / Status</th>
                  <th>Fee Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={5} style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>Loading…</td></tr>
                ) : filtered.length === 0 ? (
                  <tr><td colSpan={5} style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>No {residentTab === 'vacated' ? 'vacated' : 'active'} students found</td></tr>
                ) : filtered.map(student => (
                  <tr key={student.dbId} style={{ animation: 'slideInUp 0.3s ease-out' }}>
                    <td data-label="Student">
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        {student.photoUrl ? (
                          <img src={student.photoUrl} alt={student.name} className="avatar-small" style={{ objectFit: 'cover' }} />
                        ) : (
                          <div className="avatar-small">{student.name.charAt(0)}</div>
                        )}
                        <button className="student-name-btn" onClick={() => setViewingStudent(student)}>{student.name}</button>

                        {/* Individual Reminder Trigger Button - FOR OVERDUE / ARREARS RESIDENTS */}
                        {residentTab === 'active' && Boolean(student.feeStatus === 'Pending' || ((student.pendingMonthsCount ?? 0) > 0)) && (
                          <button
                            type="button"
                            className="reminder-tag-btn"
                            title={`Send Telugu Fee Reminder to ${student.name}'s parent`}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSendIndividualReminder(student);
                            }}
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '3px 8px',
                              borderRadius: '6px',
                              background: 'rgba(249,115,22,0.1)',
                              border: '1px solid rgba(249,115,22,0.3)',
                              color: 'var(--primary)',
                              fontSize: '0.72rem',
                              fontWeight: 600,
                              cursor: 'pointer',
                              transition: 'all 0.2s',
                              marginLeft: 2,
                              flexShrink: 0
                            }}
                            onMouseOver={(e) => e.currentTarget.style.background = 'rgba(249,115,22,0.22)'}
                            onMouseOut={(e) => e.currentTarget.style.background = 'rgba(249,115,22,0.1)'}
                          >
                            <Send size={11} />
                            <span>Remind</span>
                          </button>
                        )}

                        {/* Notice Period Badge */}
                        {student.isOnNotice && (
                          <span
                            title={`Vacating Hostel on ${student.noticeVacateDate ? new Date(student.noticeVacateDate).toLocaleDateString('en-IN') : 'Next Month'}${student.noticeReason ? `: ${student.noticeReason}` : ''}`}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '3px 8px', borderRadius: '6px', background: 'rgba(239,68,68,0.15)', border: '1px solid rgba(239,68,68,0.3)', color: '#ef4444', fontSize: '0.72rem', fontWeight: 600 }}
                          >
                            <Clock size={11} /> Notice ({student.noticeVacateDate ? new Date(student.noticeVacateDate).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' }) : 'Next Month'})
                          </span>
                        )}
                      </div>
                    </td>
                    <td data-label="Course · Branch">
                      <div style={{ fontWeight: 500, fontSize: '0.875rem' }}>{student.course}</div>
                      <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem' }}>{student.branch || '—'} · {student.year} Year</div>
                    </td>
                    <td data-label="Room / Status">
                      {student.room !== 'Unallocated' ? (
                        <div style={{ fontWeight: 500 }}>{student.room}</div>
                      ) : residentTab === 'active' ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAllocatingStudent({ id: student.dbId, name: student.name });
                          }}
                          title="Click to allocate room & bed"
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '3px 8px',
                            borderRadius: '6px',
                            background: 'rgba(249, 115, 22, 0.12)',
                            border: '1px dashed rgba(249, 115, 22, 0.45)',
                            color: 'var(--primary)',
                            fontSize: '0.73rem',
                            fontWeight: 700,
                            cursor: 'pointer'
                          }}
                        >
                          <BedDouble size={12} /> Assign Room
                        </button>
                      ) : (
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '2px 8px',
                          borderRadius: '6px',
                          background: 'rgba(239, 68, 68, 0.12)',
                          border: '1px solid rgba(239, 68, 68, 0.3)',
                          color: '#ef4444',
                          fontSize: '0.74rem',
                          fontWeight: 700
                        }}>
                          Unallocated
                        </span>
                      )}
                      {student.status === 'Vacated' && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 2 }}>
                          <span style={{ fontSize: '0.7rem', color: '#ef4444', fontWeight: 600 }}>
                            Vacated {student.vacatedAt ? `· ${student.vacatedAt}` : '/ Left'}
                          </span>
                          {student.exitSettlement && (
                            <span style={{ fontSize: '0.67rem', color: (student.exitSettlement.remainingDueAfter || 0) > 0 ? '#f87171' : '#4ade80', fontWeight: 600 }}>
                              {student.exitSettlement.refundedAmount > 0
                                ? `Refunded ₹${Number(student.exitSettlement.refundedAmount).toLocaleString('en-IN')}`
                                : (student.exitSettlement.remainingDueAfter || 0) > 0
                                  ? `₹${Number(student.exitSettlement.remainingDueAfter).toLocaleString('en-IN')} Unsettled`
                                  : 'No-Dues Settled'}
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td data-label="Fee Status">
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '3px' }}>
                        {(student.totalPendingAmount || 0) > 0 ? (
                          <>
                            <span className="status-badge badge-pending">
                              ₹{student.totalPendingAmount.toLocaleString('en-IN')} Due
                            </span>
                            {(student.pendingMonthsCount || 0) > 1 && (
                              <span style={{ fontSize: '0.68rem', fontWeight: 700, color: '#f87171', background: 'rgba(239,68,68,0.12)', border: '1px solid rgba(239,68,68,0.25)', padding: '2px 6px', borderRadius: 4, width: 'fit-content' }}>
                                ⚡ {student.pendingMonthsCount} Mos Overdue
                              </span>
                            )}
                          </>
                        ) : student.feeStatus === 'Not Enrolled' ? (
                          <span className="status-badge">
                            Joined {student.joiningMonthLabel || 'Later'}
                          </span>
                        ) : student.feeStatus === 'Upcoming' ? (
                          <span className="status-badge" style={{ background: 'rgba(56,189,248,0.12)', color: '#38bdf8', border: '1px solid rgba(56,189,248,0.3)' }}>
                            Due {student.dueDayLabel || '10th'}
                          </span>
                        ) : (
                          <span className="status-badge badge-paid">
                            Paid
                          </span>
                        )}
                        {(student.securityDeposit || 0) > 0 && (
                          <span style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--success)', background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.28)', padding: '2px 6px', borderRadius: 4, width: 'fit-content' }}>
                            Advance Held: ₹{Number(student.securityDeposit).toLocaleString('en-IN')}
                          </span>
                        )}
                        {(student.advanceCredit || 0) > 0 && (
                          <span style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--success)', background: 'rgba(34,197,94,0.12)', border: '1px solid rgba(34,197,94,0.28)', padding: '2px 6px', borderRadius: 4, width: 'fit-content' }}>
                            Rent Credit: ₹{Number(student.advanceCredit).toLocaleString('en-IN')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td data-label="Actions">
                      <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                        {/* View Details Eye Icon Button */}
                        <button
                          className="icon-btn-small"
                          title={`View Full Details for ${student.name}`}
                          onClick={() => setViewingStudent(student)}
                          style={{ color: 'var(--primary)' }}
                        >
                          <Eye size={16} />
                        </button>

                        {/* ACTIONS FOR ACTIVE RESIDENTS */}
                        {residentTab === 'active' && (
                          <>
                            {Boolean(student.feeStatus === 'Pending' || ((student.pendingMonthsCount ?? 0) > 0)) && (
                              <button
                                className="icon-btn-small"
                                title={`Send Telugu Fee Reminder to ${student.name}'s parent`}
                                onClick={() => handleSendIndividualReminder(student)}
                                style={{ color: 'var(--primary)' }}
                              >
                                <Send size={15} />
                              </button>
                            )}
                            <button className="icon-btn-small" title="Edit" onClick={() => { setEditingStudent(student); setShowForm(true); }}><Edit2 size={16} /></button>
                            <button
                              className="icon-btn-small delete"
                              title={`Remove / Vacate ${student.name} from Hostel`}
                              onClick={() => handleVacateStudent(student)}
                              style={{ color: '#ef4444' }}
                            >
                              <UserMinus size={16} />
                            </button>
                          </>
                        )}

                        {/* ACTIONS FOR VACATED RESIDENTS */}
                        {residentTab === 'vacated' && (
                          <>
                            <button
                              className="icon-btn-small"
                              title={`Download Checkout Settlement PDF for ${student.name}`}
                              onClick={() => handleDownloadSettlementPdf(student)}
                              style={{ color: '#38bdf8' }}
                            >
                              <Download size={15} />
                            </button>
                            <button
                              className="icon-btn-small"
                              title={`Re-admit ${student.name} to Active Residents`}
                              onClick={() => handleReadmitStudent(student)}
                              style={{ color: '#4ade80' }}
                            >
                              <RotateCcw size={16} />
                            </button>
                            <button
                              className="icon-btn-small delete"
                              title={`Deactivate ${student.name} (records preserved in DB)`}
                              onClick={() => handleDeactivateStudent(student)}
                              style={{ color: '#ef4444' }}
                            >
                              <Trash2 size={16} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Dedicated Mobile Resident Card Architecture */}
        {isMobile && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {loading ? (
              <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-muted)' }}>
                <div style={{ width: 36, height: 36, border: '3px solid rgba(249,115,22,0.2)', borderTopColor: 'var(--primary)', borderRadius: '50%', animation: 'spin 0.8s linear infinite', margin: '0 auto 12px' }} />
                Loading residents list…
              </div>
            ) : filtered.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '3rem 1rem', color: 'var(--text-muted)', background: 'rgba(255,255,255,0.02)', borderRadius: 16, border: '1px solid var(--border-dim)' }}>
                <User size={36} style={{ opacity: 0.2, margin: '0 auto 8px' }} />
                <div style={{ fontWeight: 600, fontSize: '0.9rem' }}>No {residentTab === 'vacated' ? 'vacated' : 'active'} residents found</div>
                <div style={{ fontSize: '0.75rem', marginTop: 4 }}>Try adjusting your search or fee filters</div>
              </div>
            ) : filtered.map(student => (
              <div
                key={student.dbId}
                className="glass-panel"
                style={{
                  padding: '14px',
                  borderRadius: 16,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '12px',
                  border: (student.feeStatus === 'Pending' && residentTab === 'active')
                    ? '1px solid rgba(249,115,22,0.35)'
                    : '1px solid var(--border-dim)',
                  background: (student.feeStatus === 'Pending' && residentTab === 'active')
                    ? 'linear-gradient(180deg, rgba(249,115,22,0.05) 0%, rgba(255,255,255,0.01) 100%)'
                    : 'rgba(255,255,255,0.02)',
                  transition: 'all 0.2s ease'
                }}
              >
                {/* Top Row: Avatar + Name + Fee Badge */}
                <div
                  style={{ display: 'flex', alignItems: 'flex-start', gap: '12px', cursor: 'pointer' }}
                  onClick={() => setViewingStudent(student)}
                >
                  <div style={{ position: 'relative', flexShrink: 0 }}>
                    {student.photoUrl ? (
                      <img
                        src={student.photoUrl}
                        alt={student.name}
                        style={{ width: 48, height: 48, borderRadius: 14, objectFit: 'cover', border: '1.5px solid var(--border-dim)' }}
                      />
                    ) : (
                      <div style={{
                        width: 48, height: 48, borderRadius: 14,
                        background: 'var(--surface-3)',
                        border: '1.5px solid var(--border-light)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        fontWeight: 800, fontSize: '1.2rem', color: 'var(--text-main)'
                      }}>
                        {student.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    {student.room !== 'Unallocated' && (
                      <span style={{
                        position: 'absolute', bottom: -3, right: -3,
                        width: 12, height: 12, borderRadius: '50%',
                        background: student.feeStatus === 'Paid' ? 'var(--success)' : 'var(--warning)',
                        border: '2px solid var(--surface-2)'
                      }} />
                    )}
                  </div>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '6px' }}>
                      <div style={{ fontWeight: 800, fontSize: '0.98rem', color: 'var(--text-main)', letterSpacing: -0.2 }}>
                        {student.name}
                      </div>
                      {residentTab === 'active' ? (
                        (student.totalPendingAmount || 0) > 0 ? (
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 2 }}>
                            <span className="status-badge badge-pending" style={{ fontSize: '0.68rem', padding: '3px 8px', flexShrink: 0 }}>
                              ₹{student.totalPendingAmount.toLocaleString('en-IN')} Due
                            </span>
                            {(student.pendingMonthsCount || 0) > 1 && (
                              <span style={{ fontSize: '0.65rem', padding: '2px 6px', borderRadius: 6, background: 'rgba(239,68,68,0.15)', color: '#f87171', fontWeight: 700 }}>
                                ⚡ {student.pendingMonthsCount} Mos Overdue
                              </span>
                            )}
                          </div>
                        ) : student.feeStatus === 'Not Enrolled' ? (
                          <span style={{ fontSize: '0.68rem', padding: '3px 8px', borderRadius: 8, background: 'rgba(255,255,255,0.06)', color: 'var(--text-muted)', border: '1px solid rgba(255,255,255,0.1)', fontWeight: 600, flexShrink: 0 }}>
                            Joined {student.joiningMonthLabel || 'Later'}
                          </span>
                        ) : student.feeStatus === 'Upcoming' ? (
                          <span style={{ fontSize: '0.68rem', padding: '3px 8px', borderRadius: 8, background: 'rgba(56,189,248,0.12)', color: '#38bdf8', border: '1px solid rgba(56,189,248,0.25)', fontWeight: 700, flexShrink: 0 }}>
                            🗓️ Due {student.dueDayLabel || '10th'}
                          </span>
                        ) : (
                          <span className="status-badge badge-paid" style={{ fontSize: '0.68rem', padding: '3px 8px', flexShrink: 0 }}>
                            ✓ Paid
                          </span>
                        )
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 3, flexShrink: 0 }}>
                          <span style={{ fontSize: '0.68rem', padding: '3px 8px', borderRadius: 8, background: 'rgba(239,68,68,0.15)', color: '#ef4444', fontWeight: 700 }}>
                            Vacated{student.vacatedAt ? ` · ${student.vacatedAt}` : ''}
                          </span>
                          {student.exitSettlement && (
                            <span style={{ fontSize: '0.66rem', color: (student.exitSettlement.remainingDueAfter || 0) > 0 ? '#f87171' : '#4ade80', fontWeight: 700 }}>
                              {student.exitSettlement.refundedAmount > 0
                                ? `Refunded ₹${Number(student.exitSettlement.refundedAmount).toLocaleString('en-IN')}`
                                : (student.exitSettlement.remainingDueAfter || 0) > 0
                                  ? `₹${Number(student.exitSettlement.remainingDueAfter).toLocaleString('en-IN')} Due`
                                  : 'No-Dues Settled'}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: 4, flexWrap: 'wrap' }}>
                      {student.room !== 'Unallocated' ? (
                        <span style={{
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          color: 'var(--primary)',
                          background: 'rgba(249,115,22,0.12)',
                          padding: '2px 8px',
                          borderRadius: 6
                        }}>
                          🏠 Room {student.room}
                        </span>
                      ) : residentTab === 'active' ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setAllocatingStudent({ id: student.dbId, name: student.name });
                          }}
                          style={{
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            color: 'var(--primary)',
                            background: 'rgba(249,115,22,0.12)',
                            border: '1px dashed rgba(249,115,22,0.45)',
                            padding: '2px 8px',
                            borderRadius: 6,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4
                          }}
                        >
                          <BedDouble size={11} /> Assign Room
                        </button>
                      ) : (
                        <span style={{
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          color: 'var(--danger)',
                          background: 'rgba(239,68,68,0.12)',
                          padding: '2px 8px',
                          borderRadius: 6
                        }}>
                          🏠 Unallocated
                        </span>
                      )}

                      <span style={{ fontSize: '0.73rem', color: 'var(--text-muted)' }}>
                        {student.course}{student.branch ? ` · ${student.branch}` : ''}
                      </span>

                      {(student.securityDeposit || 0) > 0 && (
                        <span style={{
                          fontSize: '0.68rem',
                          fontWeight: 700,
                          color: 'var(--success)',
                          background: 'rgba(34,197,94,0.12)',
                          border: '1px solid rgba(34,197,94,0.28)',
                          padding: '2px 7px',
                          borderRadius: 6
                        }}>
                          Advance Held: ₹{Number(student.securityDeposit).toLocaleString('en-IN')}
                        </span>
                      )}

                      {(student.advanceCredit || 0) > 0 && (
                        <span style={{
                          fontSize: '0.68rem',
                          fontWeight: 700,
                          color: 'var(--success)',
                          background: 'rgba(34,197,94,0.12)',
                          border: '1px solid rgba(34,197,94,0.28)',
                          padding: '2px 7px',
                          borderRadius: 6
                        }}>
                          Rent Credit: ₹{Number(student.advanceCredit).toLocaleString('en-IN')}
                        </span>
                      )}

                      {student.isOnNotice && (
                        <span style={{
                          fontSize: '0.68rem',
                          fontWeight: 700,
                          color: '#ef4444',
                          background: 'rgba(239,68,68,0.15)',
                          border: '1px solid rgba(239,68,68,0.3)',
                          borderRadius: 6,
                          padding: '2px 6px'
                        }}>
                          ⚠️ Notice
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Due Banner with 1-Tap Remind (Shown whenever fees are overdue or have arrears) */}
                {residentTab === 'active' && Boolean(student.feeStatus === 'Pending' || ((student.pendingMonthsCount ?? 0) > 0)) && (
                  <div style={{
                    background: 'rgba(249,115,22,0.1)',
                    border: '1px solid rgba(249,115,22,0.25)',
                    borderRadius: 10,
                    padding: '8px 12px',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', color: 'var(--primary)' }}>
                      <IndianRupee size={14} />
                      <span>Due: <strong>₹{(student.totalPendingAmount || monthlyFee).toLocaleString('en-IN')}</strong></span>
                      {student.pendingMonthsCount > 1 && (
                        <span style={{ fontSize: '0.7rem', color: '#f87171', fontWeight: 700 }}>
                          ({student.pendingMonthsCount} mos)
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSendIndividualReminder(student);
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '4px 10px',
                        borderRadius: 6,
                        background: 'var(--primary)',
                        border: 'none',
                        color: '#fff',
                        fontSize: '0.72rem',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      <Send size={11} />
                      <span>Remind</span>
                    </button>
                  </div>
                )}

                {/* Info strip when student was not enrolled in selected month */}
                {residentTab === 'active' && student.feeStatus === 'Not Enrolled' && (
                  <div style={{
                    background: 'rgba(255,255,255,0.02)',
                    border: '1px solid rgba(255,255,255,0.06)',
                    borderRadius: 10,
                    padding: '6px 10px',
                    fontSize: '0.72rem',
                    color: 'var(--text-muted)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: 6
                  }}>
                    <span>ℹ️ Not enrolled in {MONTHS.find(m => m.value === selectedMonth)?.label || selectedMonth} · Joined {student.dateOfJoiningFormatted || student.joiningMonthLabel}</span>
                  </div>
                )}

                {/* Info strip when student's fee cycle is current / upcoming */}
                {residentTab === 'active' && student.feeStatus === 'Upcoming' && (
                  <div style={{
                    background: 'rgba(56,189,248,0.06)',
                    border: '1px solid rgba(56,189,248,0.2)',
                    borderRadius: 10,
                    padding: '6px 10px',
                    fontSize: '0.72rem',
                    color: '#38bdf8',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center'
                  }}>
                    <span>🗓️ Next Cycle Due: <strong>{student.nextDueDate || student.dueDayLabel}</strong></span>
                    <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)' }}>Cycle {student.dueDayLabel || '10th'} to {student.dueDayLabel || '10th'}</span>
                  </div>
                )}

                {/* Action Footer */}
                <div style={{
                  display: 'flex',
                  gap: '8px',
                  alignItems: 'center',
                  paddingTop: '6px',
                  borderTop: '1px solid rgba(255,255,255,0.05)'
                }}>
                  <button
                    onClick={() => setViewingStudent(student)}
                    style={{
                      flex: 1,
                      minHeight: 36,
                      borderRadius: 8,
                      background: 'rgba(255,255,255,0.04)',
                      border: '1px solid var(--border-dim)',
                      color: 'var(--text-main)',
                      fontSize: '0.76rem',
                      fontWeight: 700,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      gap: 5,
                      cursor: 'pointer'
                    }}
                  >
                    <Eye size={13} color="var(--primary)" /> Profile
                  </button>

                  {student.phone && (
                    <a
                      href={`tel:${student.phone}`}
                      onClick={(e) => e.stopPropagation()}
                      style={{
                        minHeight: 36,
                        padding: '0 12px',
                        borderRadius: 8,
                        background: 'rgba(34,197,94,0.1)',
                        border: '1px solid rgba(34,197,94,0.3)',
                        color: '#4ade80',
                        fontSize: '0.76rem',
                        fontWeight: 700,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 4,
                        textDecoration: 'none'
                      }}
                    >
                      <Phone size={13} /> Call
                    </a>
                  )}

                  {residentTab === 'active' ? (
                    <>
                      <button
                        onClick={(e) => { e.stopPropagation(); setEditingStudent(student); setShowForm(true); }}
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 8,
                          background: 'rgba(255,255,255,0.04)',
                          border: '1px solid var(--border-dim)',
                          color: 'var(--text-muted)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer'
                        }}
                        title="Edit Resident"
                      >
                        <Edit2 size={14} />
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); handleVacateStudent(student); }}
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 8,
                          background: 'rgba(239,68,68,0.1)',
                          border: '1px solid rgba(239,68,68,0.3)',
                          color: 'var(--danger)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer'
                        }}
                        title="Vacate Resident"
                      >
                        <UserMinus size={14} />
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={(e) => { e.stopPropagation(); handleDownloadSettlementPdf(student); }}
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 8,
                          background: 'rgba(56,189,248,0.1)',
                          border: '1px solid rgba(56,189,248,0.3)',
                          color: '#38bdf8',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer'
                        }}
                        title="Settlement PDF"
                      >
                        <Download size={14} />
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); handleReadmitStudent(student); }}
                        style={{
                          flex: 1,
                          minHeight: 36,
                          borderRadius: 8,
                          background: 'rgba(34,197,94,0.12)',
                          border: '1px solid rgba(34,197,94,0.3)',
                          color: '#4ade80',
                          fontSize: '0.76rem',
                          fontWeight: 700,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: 4,
                          cursor: 'pointer'
                        }}
                      >
                        <RotateCcw size={13} /> Re-admit
                      </button>
                      <button
                        onClick={(e) => { e.stopPropagation(); handleDeactivateStudent(student); }}
                        style={{
                          width: 36,
                          height: 36,
                          borderRadius: 8,
                          background: 'rgba(239,68,68,0.1)',
                          border: '1px solid rgba(239,68,68,0.3)',
                          color: 'var(--danger)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          cursor: 'pointer'
                        }}
                        title="Deactivate Student"
                      >
                        <Trash2 size={14} />
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Mobile FAB */}
      {isMobile && !showForm && !viewingStudent && !payingStudent && (
        <button className="floating-mobile-btn" onClick={() => setShowForm(true)}>
          <UserPlus size={18} /> Add Student
        </button>
      )}

      {/* Parent Telugu Fee Reminder Modal (Email Telugu + Voice MP3 + Manual WhatsApp) */}
      {reminderStudent && (
        <ParentReminderModal
          studentId={reminderStudent.id}
          studentName={reminderStudent.name}
          onClose={() => setReminderStudent(null)}
        />
      )}

      {/* Modals */}
      {viewingStudent && (
        <StudentDetailCard
          key={viewingStudent.dbId || viewingStudent.id}
          student={viewingStudent}
          selectedMonth={selectedMonth}
          isMobile={isMobile}
          onClose={() => setViewingStudent(null)}
          onRefresh={() => { fetchStudents(); setViewingStudent(null); }}
          onSendReminder={handleSendIndividualReminder}
          onPreviewDoc={(url) => setPreviewDocUrl(url)}
          onCheckout={(s) => { setViewingStudent(null); setVacatingStudent(s); }}
          onEdit={(s) => { setViewingStudent(null); setEditingStudent(s); setShowForm(true); }}
        />
      )}
      {vacatingStudent && (
        <VacateSettlementModal
          student={vacatingStudent}
          onClose={() => setVacatingStudent(null)}
          onCompleted={fetchStudents}
        />
      )}
      {showForm && (
        <AdmissionForm
          student={editingStudent}
          isMobile={isMobile}
          onClose={() => { setShowForm(false); setEditingStudent(null); }}
          onSave={fetchStudents}
          onPreviewDoc={(url) => setPreviewDocUrl(url)}
          onOpenRoomsPage={() => navigate('/rooms')}
        />
      )}
      {allocatingStudent && (
        <Modal
          isOpen
          onClose={() => setAllocatingStudent(null)}
          title={`Allocate Room · ${allocatingStudent.name}`}
          maxWidth="560px"
        >
          <RoomBedPickerPanel
            student={allocatingStudent}
            onAllocated={() => {
              setAllocatingStudent(null);
              fetchStudents();
            }}
            onClose={() => setAllocatingStudent(null)}
            onOpenRoomsPage={() => {
              setAllocatingStudent(null);
              navigate('/rooms');
            }}
          />
        </Modal>
      )}
      {payingStudent && (
        <PaymentModal student={payingStudent} selectedMonth={selectedMonth}
          onClose={() => setPayingStudent(null)}
          onSuccess={() => { fetchStudents(); setPayingStudent(null); }} />
      )}

      {/* In-App Document Inspection Modal */}
      <DocumentPreviewModal url={previewDocUrl} onClose={() => setPreviewDocUrl(null)} />

      {/* Glassmorphism Confirmation Alert Modal */}
      {confirmState && (
        <ConfirmModal
          isOpen={confirmState.isOpen}
          title={confirmState.title}
          message={confirmState.message}
          confirmText={confirmState.confirmText}
          variant={confirmState.variant}
          onClose={() => setConfirmState(null)}
          onConfirm={confirmState.onConfirm}
        />
      )}
    </div>
  );
}
