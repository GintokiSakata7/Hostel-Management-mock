import { useState, useEffect, useCallback } from 'react';
import {
  TrendingUp, TrendingDown, Clock, CheckCircle2, XCircle, IndianRupee, Calendar, Search, Printer, Banknote, Smartphone, Send, MessageSquare, PhoneCall, FileText, Mail
} from 'lucide-react';
import Modal from '../components/Modal';
import ParentReminderModal from '../components/ParentReminderModal';
import { useToast } from '../components/ToastContext';
import { useSettings } from '../components/SettingsContext';
import { useBuilding } from '../components/BuildingContext';

const MONTHS = Array.from({ length: 12 }, (_, i) => {
  const d = new Date();
  d.setMonth(d.getMonth() - i);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return { value: `${y}-${m}`, label: d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) };
});

function PaymentModal({ student, selectedMonth, onClose, onSuccess }: {
  student: any; selectedMonth: string; onClose: () => void; onSuccess: () => void;
}) {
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

  const [form, setForm] = useState({
    amount: initialAmount,
    method: 'Cash',
    upiProvider: 'PhonePe',
    transactionRef: '',
    date: new Date().toISOString().split('T')[0]
  });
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
      const studentId = student.studentId || student.dbId || student.id;
      const res = await fetch('/api/fees/pay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          studentId,
          month: payMonth,
          amount: form.amount,
          method: form.method,
          upiProvider: form.method === 'UPI' ? form.upiProvider : null,
          transactionRef: form.method === 'UPI' ? form.transactionRef : null,
          date: form.date
        })
      });
      if (res.status === 409) {
        const err = await res.json();
        showToast(err.error, 'error');
      } else if (res.ok) {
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
      } else {
        const err = await res.json();
        showToast(err.error || 'Payment failed', 'error');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Record Fee Payment">
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
        {/* Student info strip */}
        <div style={{ background: 'rgba(249,115,22,0.08)', border: '1px solid rgba(249,115,22,0.2)', borderRadius: 12, padding: '12px 16px' }}>
          <div style={{ fontWeight: 700, fontSize: '1rem' }}>{student.name}</div>
          <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>{student.course}{student.branch ? ` · ${student.branch}` : ''} · {student.room}</div>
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

        <div className="form-group">
          <label>Amount (₹)</label>
          <input type="number" required className="custom-input" value={form.amount}
            onChange={e => setForm({ ...form, amount: Number(e.target.value) })} />
        </div>

        <div className="form-group">
          <label>Payment Method</label>
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            {(['Cash', 'UPI', ...(heldAdvance > 0 ? ['Advance'] : [])] as string[]).map(m => (
              <button key={m} type="button"
                onClick={() => {
                  if (m === 'Advance') {
                    setForm(prev => ({ ...prev, method: 'Advance', amount: Math.min(Number(prev.amount) || initialAmount, heldAdvance) }));
                  } else {
                    setForm(prev => ({ ...prev, method: m }));
                  }
                }}
                style={{
                  flex: 1, minWidth: 96, padding: '10px', borderRadius: 10, border: '2px solid',
                  borderColor: form.method === m ? (m === 'Advance' ? 'var(--success)' : 'var(--primary)') : 'var(--border-dim)',
                  background: form.method === m ? (m === 'Advance' ? 'var(--success)' : 'var(--primary)') : 'transparent',
                  color: form.method === m ? '#ffffff' : 'var(--text-muted)',
                  fontWeight: 700, cursor: 'pointer', fontSize: '0.86rem',
                  transition: 'all 0.2s', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px'
                }}>
                {m === 'Cash' ? <><Banknote size={16} /> Cash</> : m === 'UPI' ? <><Smartphone size={16} /> UPI</> : <>🏦 Advance (₹{heldAdvance.toLocaleString('en-IN')})</>}
              </button>
            ))}
          </div>
          {form.method === 'Advance' && heldAdvance > 0 && (
            <div style={{ marginTop: 8, padding: '8px 12px', borderRadius: 8, background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.28)', fontSize: '0.78rem', color: 'var(--success)', fontWeight: 600 }}>
              Adjusts ₹{Math.min(Number(form.amount) || 0, heldAdvance).toLocaleString('en-IN')} from Advance Held · Remaining Advance: ₹{Math.max(0, heldAdvance - (Number(form.amount) || 0)).toLocaleString('en-IN')}
            </div>
          )}
        </div>

        {form.method === 'UPI' && (
          <>
            <div className="form-group">
              <label>UPI Provider</label>
              <select className="custom-input" value={form.upiProvider}
                onChange={e => setForm({ ...form, upiProvider: e.target.value })}>
                <option>PhonePe</option>
                <option>Google Pay</option>
                <option>Paytm</option>
                <option>Other UPI</option>
              </select>
            </div>
            <div className="form-group">
              <label>UPI Transaction / Reference ID</label>
              <input className="custom-input" value={form.transactionRef}
                onChange={e => setForm({ ...form, transactionRef: e.target.value })}
                placeholder="e.g. 4231896XXXX" />
            </div>
          </>
        )}

        <div className="form-group">
          <label>Payment Date</label>
          <input type="date" required className="custom-input" value={form.date}
            onChange={e => setForm({ ...form, date: e.target.value })} />
        </div>

        <div style={{ background: 'rgba(56,189,248,0.08)', border: '1px solid rgba(56,189,248,0.25)', borderRadius: 10, padding: '10px 14px', fontSize: '0.8rem', color: '#38bdf8', display: 'flex', alignItems: 'center', gap: '8px' }}>
          <Mail size={16} style={{ flexShrink: 0 }} />
          <span>A detailed tax invoice breakdown & PDF receipt will be automatically sent to the email address on file.</span>
        </div>

        <div style={{ display: 'flex', gap: '1rem', marginTop: '0.5rem' }}>
          <button type="button" className="custom-select" style={{ flex: 1 }} onClick={onClose}>Cancel</button>
          <button type="submit" className="primary-btn" style={{ flex: 1, justifyContent: 'center', gap: '6px' }} disabled={saving}>
            {saving ? 'Saving…' : <><CheckCircle2 size={16} /> Confirm Payment</>}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function escapeReceiptHtml(val: unknown): string {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatReceiptDate(rawDate?: string | null): string {
  const datePart = (rawDate ? String(rawDate).split('T')[0] : '') || new Date().toISOString().split('T')[0];
  const parts = datePart.split('-');
  if (parts.length === 3) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return datePart;
}

function getVoucherDetails(record: any) {
  const amountNum = Number(record.amount) || 0;
  const periodLabel = record.periodLabel || record.monthLabel || '';
  const cycleRange = record.cycleRangeLabel || record.cycleLabel || '';
  const towardsDisplay =
    periodLabel && cycleRange && !periodLabel.includes(cycleRange)
      ? `${periodLabel} (${cycleRange})`
      : periodLabel || cycleRange || '';

  const addressDisplay = record.address ? String(record.address).trim() : '';
  const roomDisplay = `${record.room || ''}${record.bedNumber ? ` (Bed ${record.bedNumber})` : ''}`.trim();

  const isAdvanceMethod = record.method === 'Advance';
  const advanceCredit = Number(record.advanceCredit) || 0;
  const securityDeposit = Number(record.securityDeposit) || 0;
  const remainingBalance =
    record.remainingBalance !== undefined && record.remainingBalance !== null
      ? Number(record.remainingBalance)
      : record.totalPendingAmount !== undefined && record.totalPendingAmount !== null
      ? Number(record.totalPendingAmount)
      : null;

  let advRsDisplay = '';
  let advTowardsDisplay = '';
  if (isAdvanceMethod) {
    advRsDisplay = amountNum > 0 ? amountNum.toLocaleString('en-IN') : '';
    advTowardsDisplay = 'Adjusted from Advance Held';
  } else if (advanceCredit > 0) {
    advRsDisplay = advanceCredit.toLocaleString('en-IN');
    advTowardsDisplay = 'Rent Credit / Advance Balance';
  }

  const method = record.method || 'Cash';
  const isCash = method === 'Cash';
  const isUpi = method === 'UPI';
  const isTransfer = method === 'Transfer' || method === 'Bank Transfer';
  const upiNote = isUpi
    ? [record.upiProvider, record.transactionRef ? `Ref: ${record.transactionRef}` : ''].filter(Boolean).join(' · ')
    : '';
  const coveredMonths: any[] = Array.isArray(record.coveredMonths) ? record.coveredMonths : [];

  const paymentModeText =
    isUpi && record.upiProvider
      ? `${method} (${record.upiProvider})`
      : isAdvanceMethod
      ? 'Advance Held Adjustment'
      : method;
  const courseRollText = [
    record.course ? `${record.course}${record.branch && record.branch !== 'General' ? ` · ${record.branch}` : ''}` : '',
    record.rollNumber ? `Roll: ${record.rollNumber}` : ''
  ].filter(Boolean).join(' · ');
  const balanceText =
    remainingBalance === null
      ? '—'
      : remainingBalance > 0
      ? `₹${remainingBalance.toLocaleString('en-IN')} Outstanding`
      : '₹0 (Fully Settled)';
  const balanceColor = remainingBalance !== null && remainingBalance > 0 ? '#dc2626' : '#15803d';
  const advanceOnFileText = [
    securityDeposit > 0 ? `Security Deposit Held: ₹${securityDeposit.toLocaleString('en-IN')}` : '',
    advanceCredit > 0 ? `Rent Overpayment Credit: ₹${advanceCredit.toLocaleString('en-IN')}` : ''
  ].filter(Boolean).join(' · ');

  return {
    amountNum,
    periodLabel,
    cycleRange,
    towardsDisplay,
    addressDisplay,
    roomDisplay,
    advRsDisplay,
    advTowardsDisplay,
    securityDeposit,
    advanceCredit,
    remainingBalance,
    method,
    isCash,
    isUpi,
    isTransfer,
    isAdvanceMethod,
    upiNote,
    coveredMonths,
    paymentModeText,
    courseRollText,
    balanceText,
    balanceColor,
    advanceOnFileText
  };
}

export function PrintReceiptModal({ record, onClose }: { record: any; onClose: () => void }) {
  const [alignMode, setAlignMode] = useState(false);
  const [showDetailsStrip, setShowDetailsStrip] = useState(true);
  const [coords, setCoords] = useState({
    sno: { top: 26.9, left: 12.0, size: 2.7 },
    date: { top: 25.3, left: 80.1, size: 3.6 },
    paidStamp: { top: 87.0, left: 76.9, size: 3.2 },
    name: { top: 32.7, left: 31.1, size: 4.0 },
    address: { top: 40.2, left: 12.0, size: 2.1 },
    candCell: { top: 52.4, left: 18.0, size: 2.2 },
    parCell: { top: 51.9, left: 64.1, size: 2.6 },
    advRs: { top: 58.5, left: 15.0, size: 2.5 },
    advTowards: { top: 58.5, left: 51.0, size: 2.0 },
    feesRs: { top: 64.0, left: 14.0, size: 3.3 },
    feesTowards: { top: 64.6, left: 51.0, size: 2.1 },
    checkCash: { top: 70.6, left: 23.3, size: 3.7 },
    checkUpi: { top: 70.6, left: 38.3, size: 3.8 },
    checkTransfer: { top: 70.6, left: 73.5, size: 3.6 },
    amountBox: { top: 79.5, left: 10.0, size: 4.0 },
    room: { top: 79.5, left: 42.0, size: 3.1 }
  });

  const [activeField, setActiveField] = useState<keyof typeof coords>('feesTowards');

  const updateCoord = (axis: 'top' | 'left' | 'size', value: number) => {
    setCoords(prev => ({ ...prev, [activeField]: { ...prev[activeField], [axis]: value } }));
  };

  const details = getVoucherDetails(record);
  const formattedDate = formatReceiptDate(record.paymentDate || record.date);
  const dynamicTowardsSize =
    details.towardsDisplay.length > 44
      ? Math.min(coords.feesTowards.size, 1.55)
      : details.towardsDisplay.length > 32
      ? Math.min(coords.feesTowards.size, 1.8)
      : details.towardsDisplay.length > 22
      ? Math.min(coords.feesTowards.size, 2.05)
      : coords.feesTowards.size;
  const dynamicRoomSize = details.roomDisplay.length > 14 ? Math.min(coords.room.size, 2.45) : coords.room.size;

  const handlePrint = () => {
    const win = window.open('', '_blank');
    if (!win) return;

    const coveredChipsHtml =
      details.coveredMonths.length > 0
        ? `<div class="strip-chips">${details.coveredMonths
            .map(
              (m: any) =>
                `<span class="chip">${escapeReceiptHtml(m.monthLabel)} (${escapeReceiptHtml(m.cycleLabel)}): <strong>₹${Number(
                  m.amountApplied || 0
                ).toLocaleString('en-IN')}</strong>${m.isPartial ? ' <em>[Partial]</em>' : ''}</span>`
            )
            .join('')}</div>`
        : '';

    const detailsStripHtml = showDetailsStrip
      ? `
      <div class="invoice-strip">
        <div class="strip-head">
          <span>BILLING PERIOD &amp; INVOICE SUMMARY</span>
          <span class="strip-badge" style="color:${details.balanceColor};border-color:${details.balanceColor};">
            ${details.remainingBalance !== null && details.remainingBalance > 0 ? `BALANCE DUE: ₹${details.remainingBalance.toLocaleString('en-IN')}` : 'PAID · VERIFIED'}
          </span>
        </div>
        <div class="strip-grid">
          <div class="strip-cell">
            <div class="strip-label">Period of Payment</div>
            <div class="strip-value">${escapeReceiptHtml(details.towardsDisplay || 'Monthly Hostel Fee')}</div>
          </div>
          <div class="strip-cell">
            <div class="strip-label">Payment Mode &amp; Ref</div>
            <div class="strip-value">${escapeReceiptHtml(details.paymentModeText)}${record.transactionRef ? ` · Ref: ${escapeReceiptHtml(record.transactionRef)}` : ''}</div>
          </div>
          <div class="strip-cell">
            <div class="strip-label">Course / Roll No.</div>
            <div class="strip-value">${escapeReceiptHtml(details.courseRollText || 'Hostel Resident')}</div>
          </div>
          <div class="strip-cell">
            <div class="strip-label">Remaining Balance</div>
            <div class="strip-value" style="color:${details.balanceColor};">${escapeReceiptHtml(details.balanceText)}</div>
          </div>
          ${
            details.advanceOnFileText
              ? `<div class="strip-cell strip-wide">
                  <div class="strip-label">Advance / Deposit on File</div>
                  <div class="strip-value">${escapeReceiptHtml(details.advanceOnFileText)}</div>
                </div>`
              : ''
          }
        </div>
        ${coveredChipsHtml}
      </div>`
      : '';

    win.document.write(`
      <html><head><title>Print Receipt - ${escapeReceiptHtml(record.receiptNo || 'VMR')}</title>
      <style>
        * { box-sizing: border-box; }
        body { margin: 0; padding: 12px; font-family: 'Arial', sans-serif; display: flex; flex-direction: column; justify-content: center; align-items: center; min-height: 100vh; background: #fff; }
        .print-sheet { width: 100%; max-width: 800px; margin: 0 auto; }
        .receipt-container { position: relative; width: 100%; user-select: none; -webkit-user-select: none; pointer-events: none; container-type: inline-size; }
        .receipt-container img.bg { width: 100%; height: auto; display: block; }
        .overlay-text { position: absolute; color: #00257a; font-weight: bold; font-family: 'Bodoni MT', serif; opacity: 0.78; filter: blur(0.35px); mix-blend-mode: multiply; }
        .sno { top: ${coords.sno.top}%; left: ${coords.sno.left}%; font-size: ${coords.sno.size}cqw; color: #e51e25; }
        .date { top: ${coords.date.top}%; left: ${coords.date.left}%; font-size: ${coords.date.size}cqw; }
        .name { top: ${coords.name.top}%; left: ${coords.name.left}%; font-size: ${coords.name.size}cqw; color: #000; }
        .address { top: ${coords.address.top}%; left: ${coords.address.left}%; font-size: ${coords.address.size}cqw; color: #000; width: 84%; line-height: 1.72; }
        .candCell { top: ${coords.candCell.top}%; left: ${coords.candCell.left}%; font-size: ${coords.candCell.size}cqw; color: #000; }
        .parCell { top: ${coords.parCell.top}%; left: ${coords.parCell.left}%; font-size: ${coords.parCell.size}cqw; color: #000; }
        .advRs { top: ${coords.advRs.top}%; left: ${coords.advRs.left}%; font-size: ${coords.advRs.size}cqw; color: #000; }
        .advTowards { top: ${coords.advTowards.top}%; left: ${coords.advTowards.left}%; font-size: ${coords.advTowards.size}cqw; color: #000; width: 45%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .fees-rs { top: ${coords.feesRs.top}%; left: ${coords.feesRs.left}%; font-size: ${coords.feesRs.size}cqw; color: #000; }
        .fees-towards { top: ${coords.feesTowards.top}%; left: ${coords.feesTowards.left}%; font-size: ${dynamicTowardsSize}cqw; color: #000; width: 45.5%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .check-cash { top: ${coords.checkCash.top}%; left: ${coords.checkCash.left}%; font-size: ${coords.checkCash.size}cqw; }
        .check-upi { top: ${coords.checkUpi.top}%; left: ${coords.checkUpi.left}%; font-size: ${coords.checkUpi.size}cqw; }
        .check-transfer { top: ${coords.checkTransfer.top}%; left: ${coords.checkTransfer.left}%; font-size: ${coords.checkTransfer.size}cqw; }
        .mode-note { top: 74.8%; left: 38.0%; font-size: 1.35cqw; font-family: Arial, sans-serif; color: #00257a; opacity: 0.9; filter: none; }
        .adv-note { top: 74.8%; left: 23.3%; font-size: 1.35cqw; font-family: Arial, sans-serif; color: #047857; opacity: 0.9; filter: none; }
        .amount-box { top: ${coords.amountBox.top}%; left: ${coords.amountBox.left}%; font-size: ${coords.amountBox.size}cqw; color: #000; width: 16%; text-align: center; }
        .room-no { top: ${coords.room.top}%; left: ${coords.room.left}%; font-size: ${dynamicRoomSize}cqw; color: #000; }
        .paidStamp { position: absolute; top: ${coords.paidStamp.top}%; left: ${coords.paidStamp.left}%; font-size: ${coords.paidStamp.size}cqw; color: rgba(220, 20, 60, 0.7); border: 0.4cqw solid rgba(220, 20, 60, 0.7); border-radius: 0.5cqw; font-family: 'Arial Black', sans-serif; font-weight: 900; text-transform: uppercase; transform: rotate(-15deg); padding: 0.5cqw 1.5cqw; letter-spacing: 0.2cqw; filter: blur(0.6px); mix-blend-mode: multiply; }
        .invoice-strip { margin-top: 8px; border: 2px solid #0095da; border-radius: 6px; background: #f8fbff; padding: 10px 14px; font-family: Arial, sans-serif; color: #0f172a; }
        .strip-head { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #bae6fd; padding-bottom: 6px; margin-bottom: 8px; font-size: 11px; font-weight: 800; color: #0055a5; letter-spacing: 0.5px; }
        .strip-badge { font-size: 10px; font-weight: 800; padding: 2px 8px; border: 1px solid; border-radius: 12px; background: #fff; }
        .strip-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px 16px; font-size: 11.5px; }
        .strip-wide { grid-column: 1 / -1; }
        .strip-label { font-size: 10px; text-transform: uppercase; color: #475569; font-weight: 700; letter-spacing: 0.3px; }
        .strip-value { font-weight: 700; color: #0f172a; margin-top: 1px; }
        .strip-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; padding-top: 7px; border-top: 1px dashed #bae6fd; }
        .chip { font-size: 10.5px; background: #e0f2fe; color: #075985; padding: 3px 8px; border-radius: 4px; border: 1px solid #bae6fd; }
        @media print {
          body { padding: 0; min-height: auto; }
          .invoice-strip { break-inside: avoid; }
        }
      </style></head><body>
      <div class="print-sheet">
        <div class="receipt-container">
          <img class="bg" src="${window.location.origin}/receipt-template.jpg" onload="window.print()" />
          <div class="overlay-text sno">${escapeReceiptHtml(record.receiptNo || '-----')}</div>
          <div class="overlay-text date">${escapeReceiptHtml(formattedDate)}</div>
          <div class="overlay-text name">${escapeReceiptHtml(record.name)}</div>
          <div class="overlay-text address">${escapeReceiptHtml(details.addressDisplay)}</div>
          <div class="overlay-text candCell">${escapeReceiptHtml(record.phone || '')}</div>
          <div class="overlay-text parCell">${escapeReceiptHtml(record.parentPhone || '')}</div>
          <div class="overlay-text advRs">${escapeReceiptHtml(details.advRsDisplay)}</div>
          <div class="overlay-text advTowards">${escapeReceiptHtml(details.advTowardsDisplay)}</div>
          <div class="overlay-text fees-rs">${escapeReceiptHtml(record.amount)}</div>
          <div class="overlay-text fees-towards">${escapeReceiptHtml(details.towardsDisplay)}</div>
          ${details.isCash ? '<div class="overlay-text check-cash">✔</div>' : ''}
          ${details.isUpi ? '<div class="overlay-text check-upi">✔</div>' : ''}
          ${details.isTransfer ? '<div class="overlay-text check-transfer">✔</div>' : ''}
          ${details.upiNote ? `<div class="overlay-text mode-note">${escapeReceiptHtml(details.upiNote)}</div>` : ''}
          ${details.isAdvanceMethod ? '<div class="overlay-text adv-note">✔ Adjusted from Security Advance</div>' : ''}
          <div class="overlay-text amount-box">${escapeReceiptHtml(record.amount)}</div>
          <div class="overlay-text room-no">${escapeReceiptHtml(details.roomDisplay)}</div>
          <div class="paidStamp">PAID</div>
        </div>
        ${detailsStripHtml}
      </div></body></html>
    `);
    win.document.close();
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 3000, padding: '1rem' }}
      onClick={onClose}>
      <div style={{ width: '100%', maxWidth: '900px', maxHeight: '95vh', display: 'flex', flexDirection: 'column', background: '#000', borderRadius: '12px', overflow: 'hidden' }} onClick={e => e.stopPropagation()}>
        
        {/* Scrollable Receipt Area */}
        <div style={{ padding: '20px', display: 'flex', flexDirection: 'column', alignItems: 'center', overflowY: 'auto', background: '#fff', flex: 1 }}>
          
          {alignMode && (
            <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', background: '#f8f9fa', padding: '16px', border: '1px solid #ccc', borderRadius: '8px', width: '100%', maxWidth: '800px', marginBottom: '20px', boxShadow: '0 2px 8px rgba(0,0,0,0.1)' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', width: '100%' }}>
                <strong style={{ color: '#0055a5' }}>Alignment Mode Active</strong>
                <p style={{ margin: 0, fontSize: '0.85rem', color: '#666' }}>Tweak the sliders to perfectly align any missing fields, or resize the text. When done, copy the coordinates at the bottom!</p>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <label style={{ fontSize: '0.8rem', fontWeight: 'bold' }}>Select Field:</label>
                <select value={activeField} onChange={e => setActiveField(e.target.value as any)} style={{ padding: '6px', borderRadius: '4px', border: '1px solid #aaa' }}>
                  {Object.keys(coords).map(k => <option key={k} value={k}>{k}</option>)}
                </select>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1, minWidth: '150px' }}>
                <label style={{ fontSize: '0.8rem', fontWeight: 'bold' }}>Top (%): {coords[activeField].top.toFixed(1)}%</label>
                <input type="range" min="0" max="100" step="0.1" value={coords[activeField].top} onChange={e => updateCoord('top', parseFloat(e.target.value))} />
              </div>
              
              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1, minWidth: '150px' }}>
                <label style={{ fontSize: '0.8rem', fontWeight: 'bold' }}>Left (%): {coords[activeField].left.toFixed(1)}%</label>
                <input type="range" min="0" max="100" step="0.1" value={coords[activeField].left} onChange={e => updateCoord('left', parseFloat(e.target.value))} />
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', flex: 1, minWidth: '150px' }}>
                <label style={{ fontSize: '0.8rem', fontWeight: 'bold' }}>Size (vw): {coords[activeField].size.toFixed(1)}</label>
                <input type="range" min="0.5" max="4" step="0.1" value={coords[activeField].size} onChange={e => updateCoord('size', parseFloat(e.target.value))} />
              </div>
            </div>
          )}

          <div style={{ width: '100%', maxWidth: '800px', display: 'flex', flexDirection: 'column', gap: '0.75rem', userSelect: 'none', WebkitUserSelect: 'none', pointerEvents: 'none' }} onClick={e => e.stopPropagation()}>
            <div style={{ position: 'relative', width: '100%', margin: '0 auto', overflow: 'hidden', fontFamily: '"Bodoni MT", serif', containerType: 'inline-size' }}>
              <img src="/receipt-template.jpg" alt="Receipt Background" style={{ width: '100%', display: 'block' }} />

              <div style={{ position: 'absolute', inset: 0, opacity: 0.78, filter: 'blur(0.35px)', mixBlendMode: 'multiply' }}>
                <div style={{ position: 'absolute', top: `${coords.sno.top}%`, left: `${coords.sno.left}%`, color: '#e51e25', fontWeight: 'bold', fontSize: `${coords.sno.size}cqw`, ...(activeField === 'sno' && alignMode ? {boxShadow: '0 0 0 4px yellow'} : {}) }}>
                  {record.receiptNo || '-----'}
                </div>
                <div style={{ position: 'absolute', top: `${coords.date.top}%`, left: `${coords.date.left}%`, color: '#00257a', fontWeight: 'bold', fontSize: `${coords.date.size}cqw`, ...(activeField === 'date' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>
                  {formattedDate}
                </div>
                
                <div style={{ position: 'absolute', top: `${coords.name.top}%`, left: `${coords.name.left}%`, color: '#000', fontWeight: 'bold', fontSize: `${coords.name.size}cqw`, ...(activeField === 'name' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>
                  {record.name}
                </div>

                <div style={{ position: 'absolute', top: `${coords.address.top}%`, left: `${coords.address.left}%`, color: '#000', fontWeight: 'bold', fontSize: `${coords.address.size}cqw`, width: '84%', lineHeight: 1.72, ...(activeField === 'address' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>
                  {details.addressDisplay || (alignMode ? '[Address Placeholder]' : '')}
                </div>
                <div style={{ position: 'absolute', top: `${coords.candCell.top}%`, left: `${coords.candCell.left}%`, color: '#000', fontWeight: 'bold', fontSize: `${coords.candCell.size}cqw`, ...(activeField === 'candCell' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>
                  {record.phone || (alignMode ? '[Candidate Cell]' : '')}
                </div>
                <div style={{ position: 'absolute', top: `${coords.parCell.top}%`, left: `${coords.parCell.left}%`, color: '#000', fontWeight: 'bold', fontSize: `${coords.parCell.size}cqw`, ...(activeField === 'parCell' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>
                  {record.parentPhone || (alignMode ? '[Parents Cell]' : '')}
                </div>
                
                {(details.advRsDisplay || alignMode) && (
                  <div style={{ position: 'absolute', top: `${coords.advRs.top}%`, left: `${coords.advRs.left}%`, color: '#000', fontWeight: 'bold', fontSize: `${coords.advRs.size}cqw`, ...(activeField === 'advRs' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>
                    {details.advRsDisplay || '[Adv Rs]'}
                  </div>
                )}
                {(details.advTowardsDisplay || alignMode) && (
                  <div style={{ position: 'absolute', top: `${coords.advTowards.top}%`, left: `${coords.advTowards.left}%`, color: '#000', fontWeight: 'bold', fontSize: `${coords.advTowards.size}cqw`, width: '45%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...(activeField === 'advTowards' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>
                    {details.advTowardsDisplay || '[Adv Towards]'}
                  </div>
                )}

                <div style={{ position: 'absolute', top: `${coords.feesRs.top}%`, left: `${coords.feesRs.left}%`, color: '#000', fontWeight: 'bold', fontSize: `${coords.feesRs.size}cqw`, ...(activeField === 'feesRs' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>
                  {record.amount}
                </div>
                <div style={{ position: 'absolute', top: `${coords.feesTowards.top}%`, left: `${coords.feesTowards.left}%`, color: '#000', fontWeight: 'bold', fontSize: `${dynamicTowardsSize}cqw`, width: '45.5%', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...(activeField === 'feesTowards' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>
                  {details.towardsDisplay}
                </div>

                {(details.isCash || alignMode) && <div style={{ position: 'absolute', top: `${coords.checkCash.top}%`, left: `${coords.checkCash.left}%`, color: '#00257a', fontWeight: '900', fontSize: `${coords.checkCash.size}cqw`, ...(activeField === 'checkCash' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>✔</div>}
                {(details.isUpi || alignMode) && <div style={{ position: 'absolute', top: `${coords.checkUpi.top}%`, left: `${coords.checkUpi.left}%`, color: '#00257a', fontWeight: '900', fontSize: `${coords.checkUpi.size}cqw`, ...(activeField === 'checkUpi' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>✔</div>}
                {(details.isTransfer || alignMode) && <div style={{ position: 'absolute', top: `${coords.checkTransfer.top}%`, left: `${coords.checkTransfer.left}%`, color: '#00257a', fontWeight: '900', fontSize: `${coords.checkTransfer.size}cqw`, ...(activeField === 'checkTransfer' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>✔</div>}
                {details.upiNote && (
                  <div style={{ position: 'absolute', top: '74.8%', left: '38.0%', color: '#00257a', fontFamily: 'Arial, sans-serif', fontWeight: 700, fontSize: '1.35cqw', filter: 'none' }}>
                    {details.upiNote}
                  </div>
                )}
                {details.isAdvanceMethod && (
                  <div style={{ position: 'absolute', top: '74.8%', left: '23.3%', color: '#047857', fontFamily: 'Arial, sans-serif', fontWeight: 700, fontSize: '1.35cqw', filter: 'none' }}>
                    ✔ Adjusted from Security Advance
                  </div>
                )}
    
                <div style={{ position: 'absolute', top: `${coords.amountBox.top}%`, left: `${coords.amountBox.left}%`, color: '#000', fontWeight: 'bold', fontSize: `${coords.amountBox.size}cqw`, width: '16%', textAlign: 'center', ...(activeField === 'amountBox' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>
                  {record.amount}
                </div>
                <div style={{ position: 'absolute', top: `${coords.room.top}%`, left: `${coords.room.left}%`, color: '#000', fontWeight: 'bold', fontSize: `${dynamicRoomSize}cqw`, ...(activeField === 'room' && alignMode ? {background: 'rgba(255,255,0,0.5)'} : {}) }}>
                  {details.roomDisplay}
                </div>

                <div style={{ position: 'absolute', top: `${coords.paidStamp.top}%`, left: `${coords.paidStamp.left}%`, color: 'rgba(220, 20, 60, 0.7)', border: '0.4cqw solid rgba(220, 20, 60, 0.7)', borderRadius: '0.5cqw', fontFamily: '"Arial Black", sans-serif', fontWeight: 900, textTransform: 'uppercase', transform: 'rotate(-15deg)', padding: '0.5cqw 1.5cqw', letterSpacing: '0.2cqw', filter: 'blur(0.6px)', mixBlendMode: 'multiply', fontSize: `${coords.paidStamp.size}cqw`, ...(activeField === 'paidStamp' && alignMode ? {boxShadow: '0 0 0 4px yellow'} : {}) }}>
                  PAID
                </div>
              </div>
            </div>

            {showDetailsStrip && (
              <div style={{ border: '2px solid #0095da', borderRadius: 6, background: '#f8fbff', padding: '10px 14px', fontFamily: 'Arial, sans-serif', color: '#0f172a' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid #bae6fd', paddingBottom: 6, marginBottom: 8, fontSize: '0.72rem', fontWeight: 800, color: '#0055a5', letterSpacing: '0.4px' }}>
                  <span>BILLING PERIOD &amp; INVOICE SUMMARY</span>
                  <span style={{
                    fontSize: '0.68rem',
                    fontWeight: 800,
                    padding: '2px 8px',
                    borderRadius: 12,
                    background: '#fff',
                    border: `1px solid ${details.balanceColor}`,
                    color: details.balanceColor
                  }}>
                    {details.remainingBalance !== null && details.remainingBalance > 0
                      ? `BALANCE DUE: ₹${details.remainingBalance.toLocaleString('en-IN')}`
                      : 'PAID · VERIFIED'}
                  </span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '8px 16px', fontSize: '0.78rem' }}>
                  <div>
                    <div style={{ fontSize: '0.66rem', textTransform: 'uppercase', color: '#475569', fontWeight: 700 }}>Period of Payment</div>
                    <div style={{ fontWeight: 700, marginTop: 1 }}>{details.towardsDisplay || 'Monthly Hostel Fee'}</div>
                  </div>
                  <div>
                    <div style={{ fontSize: '0.66rem', textTransform: 'uppercase', color: '#475569', fontWeight: 700 }}>Payment Mode &amp; Ref</div>
                    <div style={{ fontWeight: 700, marginTop: 1 }}>
                      {details.paymentModeText}
                      {record.transactionRef ? ` · Ref: ${record.transactionRef}` : ''}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: '0.66rem', textTransform: 'uppercase', color: '#475569', fontWeight: 700 }}>Course / Roll No.</div>
                    <div style={{ fontWeight: 700, marginTop: 1 }}>
                      {details.courseRollText || 'Hostel Resident'}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: '0.66rem', textTransform: 'uppercase', color: '#475569', fontWeight: 700 }}>Remaining Balance</div>
                    <div style={{ fontWeight: 700, marginTop: 1, color: details.balanceColor }}>
                      {details.balanceText}
                    </div>
                  </div>
                  {details.advanceOnFileText && (
                    <div style={{ gridColumn: '1 / -1' }}>
                      <div style={{ fontSize: '0.66rem', textTransform: 'uppercase', color: '#475569', fontWeight: 700 }}>Advance / Deposit on File</div>
                      <div style={{ fontWeight: 700, marginTop: 1 }}>{details.advanceOnFileText}</div>
                    </div>
                  )}
                </div>
                {details.coveredMonths.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8, paddingTop: 7, borderTop: '1px dashed #bae6fd' }}>
                    {details.coveredMonths.map((m: any, idx: number) => (
                      <span key={`${m.month}-${idx}`} style={{ fontSize: '0.7rem', background: '#e0f2fe', color: '#075985', padding: '3px 8px', borderRadius: 4, border: '1px solid #bae6fd' }}>
                        {m.monthLabel} ({m.cycleLabel}): <strong>₹{Number(m.amountApplied || 0).toLocaleString('en-IN')}</strong>
                        {m.isPartial ? ' [Partial]' : ''}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )}
            
            {alignMode && (
              <div style={{ background: '#111', color: '#fff', padding: '16px', borderRadius: '8px', width: '100%', fontSize: '0.85rem' }}>
                <strong style={{ color: '#4ade80' }}>Updated Coordinates Array:</strong><br/><br/>
                <code style={{ whiteSpace: 'pre-wrap', color: '#a3a3a3' }}>
                  {JSON.stringify(coords, null, 2)}
                </code>
              </div>
            )}
          </div>
        </div>

        {/* Dark Modal Footer */}
        <div style={{ padding: '16px 24px', background: '#111', borderTop: '1px solid rgba(255,255,255,0.1)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button 
              onClick={() => setAlignMode(!alignMode)}
              style={{ background: 'transparent', color: '#a3a3a3', border: '1px solid rgba(255,255,255,0.1)', padding: '8px 14px', borderRadius: '8px', cursor: 'pointer', fontSize: '0.82rem' }}
            >
              {alignMode ? 'Disable Alignment Mode' : 'Tune Alignment'}
            </button>
            <button
              onClick={() => setShowDetailsStrip(!showDetailsStrip)}
              style={{
                background: showDetailsStrip ? 'rgba(56,189,248,0.12)' : 'transparent',
                color: showDetailsStrip ? '#38bdf8' : '#a3a3a3',
                border: `1px solid ${showDetailsStrip ? 'rgba(56,189,248,0.35)' : 'rgba(255,255,255,0.1)'}`,
                padding: '8px 14px',
                borderRadius: '8px',
                cursor: 'pointer',
                fontSize: '0.82rem',
                fontWeight: 600
              }}
            >
              {showDetailsStrip ? '✓ Period & Details Strip' : '+ Period & Details Strip'}
            </button>
          </div>
          
          <div style={{ display: 'flex', gap: '12px' }}>
            <button 
              onClick={onClose} 
              style={{ background: '#000', color: '#fff', border: '1px solid rgba(255,255,255,0.15)', padding: '10px 24px', borderRadius: '12px', cursor: 'pointer', fontWeight: '500', fontSize: '0.95rem', transition: 'all 0.2s' }}
              onMouseOver={(e) => e.currentTarget.style.background = '#1a1a1a'}
              onMouseOut={(e) => e.currentTarget.style.background = '#000'}
            >
              Close
            </button>
            <button 
              onClick={handlePrint} 
              style={{ background: 'var(--primary)', color: '#fff', border: 'none', padding: '10px 24px', borderRadius: '12px', cursor: 'pointer', fontWeight: 'bold', fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: '8px', transition: 'all 0.2s', boxShadow: '0 4px 12px rgba(249, 115, 22, 0.3)' }}
              onMouseOver={(e) => e.currentTarget.style.opacity = '0.9'}
              onMouseOut={(e) => e.currentTarget.style.opacity = '1'}
            >
              <Printer size={18} /> Print Receipt
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Fees() {
  const { showToast } = useToast();
  const { settings } = useSettings();
  const monthlyFee = settings?.monthlyFee || 6000;
  const [selectedMonth, setSelectedMonth] = useState(MONTHS[0].value);
  const [monthlyStatus, setMonthlyStatus] = useState<any[]>([]);
  const [transactions, setTransactions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [feeFilter, setFeeFilter] = useState<'all' | 'Paid' | 'Pending'>('all');
  const [payingStudent, setPayingStudent] = useState<any>(null);
  const [viewingReceipt, setViewingReceipt] = useState<any>(null);
  const [triggeringReminders, setTriggeringReminders] = useState(false);
  const [reminderStudent, setReminderStudent] = useState<{ id: string; name: string } | null>(null);
  const [reminderModalData, setReminderModalData] = useState<any>(null);
  const [serialSearch, setSerialSearch] = useState('');

  const [isMobile, setIsMobile] = useState(window.innerWidth <= 768);
  const [mobileTab, setMobileTab] = useState<'status' | 'transactions'>('status');
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  const handleSendIndividualReminder = (student: any) => {
    const studentId = student.studentId || student.dbId || student.id;
    if (!studentId) return;
    setReminderStudent({ id: studentId, name: student.name });
  };

  const handleSendReminders = async () => {
    setTriggeringReminders(true);
    try {
      const res = await fetch('/api/reminders/trigger', { method: 'POST' });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(`Reminders sent successfully! (${data.data.totalPendingCount} pending students notified)`, 'success');
        setReminderModalData(data.data);
      } else {
        showToast(data.error || 'Failed to dispatch fee reminders', 'error');
      }
    } catch (err: any) {
      showToast(`Error: ${err.message}`, 'error');
    } finally {
      setTriggeringReminders(false);
    }
  };

  const [emailingFeeId, setEmailingFeeId] = useState<string | null>(null);

  const handleEmailReceipt = async (feeId: string, studentName: string) => {
    setEmailingFeeId(feeId);
    try {
      const res = await fetch(`/api/fees/${feeId}/email-receipt`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({})
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(`Invoice & receipt sent to ${data.to}!`, 'success');
      } else {
        showToast(data.error || 'Failed to email receipt', 'error');
      }
    } catch (err: any) {
      showToast('Error emailing receipt: ' + err.message, 'error');
    } finally {
      setEmailingFeeId(null);
    }
  };

  const { selectedBuildingId } = useBuilding();

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, txRes] = await Promise.all([
        fetch(`/api/fees/monthly-status?month=${selectedMonth}&buildingId=${selectedBuildingId}`),
        fetch(`/api/fees/transactions?month=${selectedMonth}&buildingId=${selectedBuildingId}`)
      ]);
      if (statusRes.ok) setMonthlyStatus(await statusRes.json());
      if (txRes.ok) setTransactions(await txRes.json());
    } catch (e) {
      showToast('Failed to load fee data', 'error');
    } finally {
      setLoading(false);
    }
  }, [selectedMonth, selectedBuildingId]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const filtered = monthlyStatus.filter(s => {
    const matchSearch = s.name.toLowerCase().includes(search.toLowerCase()) || s.room.toLowerCase().includes(search.toLowerCase());
    const matchFee = feeFilter === 'all' || s.feeStatus === feeFilter;
    return matchSearch && matchFee;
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

  const paidCount = monthlyStatus.filter(s => s.feeStatus === 'Paid').length;
  const pendingCount = monthlyStatus.filter(s => s.feeStatus === 'Pending').length;
  const enrolledCount = monthlyStatus.filter(s => s.feeStatus !== 'Not Enrolled').length;
  const collectionRate = enrolledCount > 0 ? `${Math.round(paidCount / enrolledCount * 100)}%` : '—';

  // Fee statistics — transactions are already filtered by selectedMonth from API
  const thisMonthRevenue = transactions.reduce((s: number, t: any) => s + t.amount, 0);
  const totalCollected = thisMonthRevenue;
  const totalRevenue = thisMonthRevenue;
  const thisMonthTx = transactions; // Already month-scoped

  const methodBreakdown = thisMonthTx.reduce((acc: any, t: any) => {
    acc[t.method] = (acc[t.method] || 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  const monthTx = serialSearch.trim()
    ? transactions.filter((t: any) => t.receiptNo && t.receiptNo.toLowerCase().includes(serialSearch.toLowerCase()))
    : transactions.slice(0, 50);

  return (
    <div className="animate-fade-in">
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.5rem' }}>
        <div>
          <h1 className="page-title" style={{ margin: '0 0 4px 0' }}>Fees Management</h1>
          <p style={{ margin: 0, color: 'var(--text-muted)', fontSize: '0.875rem' }}>Monthly fee tracking · ₹{monthlyFee.toLocaleString()}/student</p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <button 
            className="primary-btn" 
            disabled={triggeringReminders}
            onClick={handleSendReminders}
            style={{ gap: '8px' }}>
            {triggeringReminders ? <Clock size={16} className="animate-spin" /> : <Send size={16} />}
            {triggeringReminders ? 'Sending Reminders…' : isMobile ? 'Send Reminders' : 'Send Parent Reminders (Telugu + Voice)'}
          </button>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'var(--surface-input)', border: '1px solid var(--border-light)', borderRadius: 10, padding: '8px 12px' }}>
            <Calendar size={16} color="var(--primary)" />
            <select className="custom-select" style={{ background: 'transparent', border: 'none', padding: 0, height: 'auto', color: 'var(--text-main)' }}
              value={selectedMonth} onChange={e => setSelectedMonth(e.target.value)}>
              {MONTHS.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
            </select>
          </div>
        </div>
      </div>

      {/* Fee Reminder Results Modal */}
      {reminderModalData && (
        <Modal isOpen onClose={() => setReminderModalData(null)} title="Manual Parent Fee Reminders Report">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ background: 'rgba(249,115,22,0.08)', border: '1px solid rgba(249,115,22,0.2)', borderRadius: 12, padding: '12px 16px' }}>
              <div style={{ fontWeight: 700, fontSize: '1rem', color: 'var(--primary)' }}>📢 Parent Fee Reminders ({reminderModalData.monthLabel})</div>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginTop: 4 }}>
                {reminderModalData.summaryMessage}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '360px', overflowY: 'auto' }}>
              {reminderModalData.results.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '1rem', color: 'var(--text-muted)' }}>No pending students found. All student fees are up to date!</div>
              ) : reminderModalData.results.map((r: any) => (
                <div key={r.studentId} style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border-dim)', borderRadius: 10, padding: '12px 14px', fontSize: '0.82rem' }}>
                  <div style={{ fontWeight: 700, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.9rem' }}>👤 {r.studentName} {r.roomName ? `· ${r.roomName}` : ''}</span>
                    <span style={{ color: 'var(--warning)', fontWeight: 800 }}>₹{Number(r.totalAmount || monthlyFee).toLocaleString('en-IN')}</span>
                  </div>
                  
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginTop: 4, color: 'var(--text-muted)', fontSize: '0.75rem' }}>
                    <span>👨‍👩‍👧 Parent: {r.parentPhone || 'N/A'}</span>
                    <span>•</span>
                    <span style={{ color: r.pendingMonthsCount > 1 ? '#f87171' : 'var(--text-muted)' }}>
                      Backlog: <strong>{r.pendingMonthsCount || 1} Month(s)</strong> {r.pendingMonthsList ? `(${r.pendingMonthsList.join(', ')})` : ''}
                    </span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginTop: 8, fontSize: '0.75rem', paddingTop: 6, borderTop: '1px solid rgba(255,255,255,0.05)' }}>
                    <span style={{ color: '#38bdf8', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Mail size={12} /> Email{r.voiceAttached ? ' + Telugu MP3' : ''}: <strong style={{ color: r.emailStatus === 'FAILED' ? '#ef4444' : r.emailStatus === 'SKIPPED' ? 'var(--warning)' : '#4ade80' }}>{r.emailStatus || 'SENT'}</strong>
                      {r.emailRecipient ? ` (${r.emailRecipient})` : ''}
                    </span>
                    {r.whatsappParentUrl && (
                      <a
                        href={r.whatsappParentUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ color: '#22c55e', fontWeight: 700, textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 4 }}
                      >
                        <MessageSquare size={12} /> WhatsApp Parent
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>

            <div style={{ textAlign: 'right', marginTop: '0.5rem' }}>
              <button className="primary-btn" onClick={() => setReminderModalData(null)}>Close</button>
            </div>
          </div>
        </Modal>
      )}

      {reminderStudent && (
        <ParentReminderModal
          studentId={reminderStudent.id}
          studentName={reminderStudent.name}
          onClose={() => setReminderStudent(null)}
        />
      )}

      {/* Stats row */}
      <div className="responsive-grid-3" style={{ marginBottom: '1.5rem' }}>
        {[
          { icon: CheckCircle2, label: 'Paid', value: paidCount, sub: `₹${totalCollected.toLocaleString()}`, color: 'var(--success)', bg: 'rgba(34,197,94,0.1)' },
          { icon: XCircle, label: 'Pending', value: pendingCount, sub: `₹${(pendingCount * monthlyFee).toLocaleString()} due`, color: 'var(--warning)', bg: 'rgba(234,179,8,0.1)' },
          { icon: TrendingUp, label: 'Collection Rate', value: collectionRate, sub: `${MONTHS.find(m => m.value === selectedMonth)?.label}`, color: 'var(--primary)', bg: 'rgba(249,115,22,0.1)' },
        ].map(({ icon: Icon, label, value, sub, color, bg }) => (
          <div key={label} className="glass-panel" style={{ padding: '1.25rem', display: 'flex', alignItems: 'center', gap: '1rem' }}>
            <div style={{ background: bg, padding: '14px', borderRadius: 14, color, flexShrink: 0 }}>
              <Icon size={28} />
            </div>
            <div>
              <div style={{ fontSize: '1.6rem', fontWeight: 800, color, lineHeight: 1 }}>{value}</div>
              <div style={{ fontWeight: 600, fontSize: '0.85rem', marginTop: 2 }}>{label}</div>
              <div style={{ color: 'var(--text-muted)', fontSize: '0.75rem', marginTop: 2 }}>{sub}</div>
            </div>
          </div>
        ))}
      </div>

      <div className="responsive-grid-1-1" style={{ alignItems: 'start' }}>
        
        {/* Mobile Tabs */}
        {isMobile && (
          <div style={{ display: 'flex', gap: '8px', marginBottom: '1rem', background: 'var(--surface-input)', border: '1px solid var(--border-dim)', padding: '5px', borderRadius: 12 }}>
            <button onClick={() => setMobileTab('status')} style={{ flex: 1, padding: '10px', borderRadius: 8, border: 'none', background: mobileTab === 'status' ? 'var(--primary)' : 'transparent', color: mobileTab === 'status' ? '#fff' : 'var(--text-muted)', fontWeight: 600, fontSize: '0.85rem' }}>Student Status</button>
            <button onClick={() => setMobileTab('transactions')} style={{ flex: 1, padding: '10px', borderRadius: 8, border: 'none', background: mobileTab === 'transactions' ? 'var(--primary)' : 'transparent', color: mobileTab === 'transactions' ? '#fff' : 'var(--text-muted)', fontWeight: 600, fontSize: '0.85rem' }}>Recent Txns</button>
          </div>
        )}

        {/* Left: Student fee status table */}
        {(!isMobile || mobileTab === 'status') && (
        <div className="glass-panel" style={{
          padding: isMobile ? '1.1rem' : '1.35rem',
          position: isMobile ? 'relative' : 'sticky',
          top: isMobile ? undefined : '0px',
          alignSelf: 'start',
          minWidth: 0
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', gap: '8px' }}>
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>Student Fee Status — {MONTHS.find(m => m.value === selectedMonth)?.label}</h3>
            {isMobile && (
              <button className="icon-btn-small" style={{ width: 'auto', padding: '0 10px', gap: 5, fontSize: '0.78rem', fontWeight: 600 }} onClick={() => setShowMobileFilters(true)}>
                <Search size={14} /> Filters
              </button>
            )}
          </div>

          {/* Filters (Desktop) */}
          {!isMobile && (
          <div style={{ display: 'flex', gap: '0.6rem', marginBottom: '1rem' }}>
            <div className="search-bar" style={{ flex: 1, minWidth: 0 }}>
              <Search size={14} color="var(--text-muted)" />
              <input placeholder="Search student or room…" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            {(['all', 'Paid', 'Pending'] as const).map(f => (
              <button key={f} onClick={() => setFeeFilter(f)}
                style={{ padding: '6px 14px', borderRadius: 10, border: '1px solid', fontSize: '0.8rem', fontWeight: 600, cursor: 'pointer', transition: 'all 0.2s', flexShrink: 0,
                  borderColor: feeFilter === f ? 'var(--primary)' : 'var(--border-dim)',
                  background: feeFilter === f ? 'rgba(249,115,22,0.14)' : 'var(--surface-input)',
                  color: feeFilter === f ? 'var(--primary)' : 'var(--text-muted)' }}>
                {f === 'all' ? 'All' : f}
              </button>
            ))}
          </div>
          )}

          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: isMobile ? '540px' : 'calc(100dvh - 280px)', overflowY: 'auto', paddingRight: '4px' }}>
            {loading ? (
              <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>Loading…</div>
            ) : filtered.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '2rem', color: 'var(--text-muted)' }}>No students found.</div>
            ) : filtered.map(s => {
              const notifyLabel = s.whatsappStatus === 'SENT_EMAIL'
                ? 'Email Sent'
                : s.whatsappStatus === 'READ'
                ? 'WA Read'
                : s.whatsappStatus === 'DELIVERED'
                ? 'WA Delivered'
                : s.whatsappStatus === 'SENT'
                ? 'WA Sent'
                : s.whatsappStatus;

              return (
              <div key={s.studentId} className="fee-row-item" style={{
                flexDirection: 'column',
                alignItems: 'stretch',
                gap: '10px',
                animation: 'slideInUp 0.3s ease-out'
              }}>
                {/* Row Top: Identity + Primary Status/Action */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: '1 1 180px', minWidth: 0 }}>
                    <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--surface-2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, color: 'var(--text-main)', flexShrink: 0, fontSize: '0.88rem' }}>
                      {s.name.charAt(0).toUpperCase()}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--text-main)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {s.name}
                      </div>
                      <div style={{ color: 'var(--text-muted)', fontSize: '0.74rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {[s.course, s.branch && s.branch !== 'General' ? s.branch : null, s.room && s.room !== 'Unallocated' ? `Room ${s.room}` : 'Unallocated'].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                  </div>

                  {/* Right Status + Action Cluster */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                    {s.feeStatus === 'Paid' ? (
                      <span style={{
                        fontSize: '0.7rem', fontWeight: 700, padding: '4px 10px', borderRadius: 20,
                        background: 'rgba(34,197,94,0.14)',
                        color: 'var(--success)',
                        border: '1px solid rgba(34,197,94,0.3)',
                        display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap'
                      }}>
                        <CheckCircle2 size={12} /> Paid
                      </span>
                    ) : s.feeStatus === 'Not Enrolled' ? (
                      <span style={{
                        fontSize: '0.7rem', fontWeight: 600, padding: '4px 10px', borderRadius: 20,
                        background: 'var(--surface-2)',
                        color: 'var(--text-muted)',
                        border: '1px solid var(--border-dim)',
                        whiteSpace: 'nowrap'
                      }}>
                        Joined {s.joiningMonthLabel || 'Later'}
                      </span>
                    ) : s.feeStatus === 'Upcoming' ? (
                      <span style={{
                        fontSize: '0.7rem', fontWeight: 600, padding: '4px 10px', borderRadius: 20,
                        background: 'var(--surface-2)',
                        color: 'var(--text-muted)',
                        border: '1px solid var(--border-dim)',
                        display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap'
                      }}>
                        <Clock size={12} /> Due {s.dueDayLabel || '10th'}
                      </span>
                    ) : (
                      <span style={{
                        fontSize: '0.7rem', fontWeight: 700, padding: '4px 10px', borderRadius: 20,
                        background: 'rgba(234,179,8,0.12)',
                        color: 'var(--warning)',
                        border: '1px solid rgba(234,179,8,0.24)',
                        display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap'
                      }}>
                        <Clock size={12} /> Overdue
                      </span>
                    )}

                    {s.feeStatus === 'Pending' && (
                      <button
                        className="icon-btn-small"
                        title={`Send Telugu Fee Reminder to ${s.name}'s parent`}
                        onClick={() => handleSendIndividualReminder(s)}
                      >
                        <Send size={13} />
                      </button>
                    )}

                    {s.feeStatus === 'Paid' ? (
                      s.feeRecordId ? (
                        <>
                          <a
                            href={`/api/fees/receipt/${s.feeRecordId}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="icon-btn-small"
                            title="Download Official PDF Receipt"
                            style={{ textDecoration: 'none' }}
                          >
                            <FileText size={14} />
                          </a>
                          <button
                            className="icon-btn-small"
                            title={`Email Detailed Invoice & PDF Receipt to ${s.name}`}
                            disabled={emailingFeeId === s.feeRecordId}
                            onClick={() => handleEmailReceipt(s.feeRecordId, s.name)}
                          >
                            {emailingFeeId === s.feeRecordId ? <Clock size={14} className="animate-spin" /> : <Mail size={14} />}
                          </button>
                          <button className="icon-btn-small" title="Print Receipt Template" onClick={() => setViewingReceipt(s)}>
                            <Printer size={14} />
                          </button>
                        </>
                      ) : (
                        <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', padding: '3px 9px', borderRadius: 20, background: 'var(--surface-2)', border: '1px solid var(--border-dim)', whiteSpace: 'nowrap' }}>
                          {s.paidViaAdvance ? 'Advance Settled' : 'Settled (Prior)'}
                        </span>
                      )
                    ) : s.feeStatus === 'Not Enrolled' ? null : (
                      <button className="primary-btn" style={{ padding: '5px 12px', fontSize: '0.76rem', minHeight: 32, borderRadius: 10, boxShadow: 'none' }}
                        onClick={() => setPayingStudent(s)}>
                        <IndianRupee size={12} /> Pay
                      </button>
                    )}
                  </div>
                </div>

                {/* Row Bottom Tags (Only shown when relevant tags exist) */}
                {(s.dueDayLabel || s.pendingMonthsCount > 1 || (s.advanceCredit || 0) > 0 || (s.securityDeposit || 0) > 0 || (s.feeStatus === 'Paid' && s.whatsappStatus)) && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', paddingTop: '6px', borderTop: '1px solid var(--border-dim)' }}>
                    {s.dueDayLabel && (
                      <span style={{ background: 'var(--surface-2)', color: 'var(--text-muted)', padding: '2px 8px', borderRadius: 6, fontSize: '0.69rem', fontWeight: 600 }}>
                        Due: {s.dueDayLabel}
                      </span>
                    )}
                    {s.pendingMonthsCount > 1 && (
                      <span style={{ background: 'rgba(239,68,68,0.12)', color: 'var(--danger)', padding: '2px 8px', borderRadius: 6, fontSize: '0.69rem', fontWeight: 700 }}>
                        {s.pendingMonthsCount} Mos Overdue (₹{s.totalPendingAmount?.toLocaleString('en-IN')})
                      </span>
                    )}
                    {(s.advanceCredit || 0) > 0 && (
                      <span style={{ background: 'rgba(52,211,153,0.1)', color: 'var(--success)', padding: '2px 8px', borderRadius: 6, fontSize: '0.69rem', fontWeight: 600 }}>
                        Rent Credit: ₹{Number(s.advanceCredit).toLocaleString('en-IN')}
                      </span>
                    )}
                    {(s.securityDeposit || 0) > 0 && (
                      <span style={{ background: 'rgba(52,211,153,0.1)', color: 'var(--success)', padding: '2px 8px', borderRadius: 6, fontSize: '0.69rem', fontWeight: 600 }}>
                        Advance Held: ₹{Number(s.securityDeposit).toLocaleString('en-IN')}
                      </span>
                    )}
                    {s.feeStatus === 'Paid' && notifyLabel && (
                      <span style={{
                        fontSize: '0.69rem', fontWeight: 600, padding: '2px 8px', borderRadius: 6,
                        background: 'var(--surface-2)',
                        color: 'var(--text-muted)'
                      }}>
                        {notifyLabel}
                      </span>
                    )}
                  </div>
                )}
              </div>
              );
            })}
          </div>
        </div>
        )}


        {/* Right: Chart + Monthly transactions */}
        {(!isMobile || mobileTab === 'transactions') && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem', minWidth: 0 }}>
          {/* Fee statistics panel */}
          <div className="glass-panel" style={{ padding: isMobile ? '1.1rem' : '1.35rem', minWidth: 0 }}>
            <h3 style={{ marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '1.05rem', fontWeight: 700 }}>
              <TrendingUp size={18} color="var(--primary)" /> Fee Statistics
            </h3>
            <div className="responsive-grid-2" style={{ gap: '0.875rem', marginBottom: '1rem' }}>
              {[
                { label: 'This Month', value: `₹${thisMonthRevenue.toLocaleString()}`, color: 'var(--success)', icon: IndianRupee, sub: `${thisMonthTx.length} payments` },
                { label: 'Paid / Pending', value: `${paidCount} / ${pendingCount}`, color: paidCount >= pendingCount ? 'var(--success)' : 'var(--warning)', icon: paidCount >= pendingCount ? TrendingUp : TrendingDown, sub: `₹${totalCollected.toLocaleString()} collected` },
                { label: 'Total Revenue', value: `₹${totalRevenue.toLocaleString()}`, color: 'var(--primary)', icon: IndianRupee, sub: `${transactions.length} transactions` },
                { label: 'Avg Per Student', value: transactions.length > 0 ? `₹${Math.round(totalRevenue / transactions.length).toLocaleString()}` : '—', color: 'var(--accent)', icon: IndianRupee, sub: 'per payment' },
              ].map(({ label, value, color, icon: Icon, sub }) => (
                <div key={label} style={{ background: 'var(--surface-3)', borderRadius: 12, padding: '0.875rem', border: '1px solid var(--border-dim)' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: 4 }}>
                    <Icon size={13} color={color} />
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{label}</span>
                  </div>
                  <div style={{ fontSize: '1.15rem', fontWeight: 800, color }}>{value}</div>
                  <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginTop: 2 }}>{sub}</div>
                </div>
              ))}
            </div>
            {/* Payment method breakdown */}
            <div style={{ borderTop: '1px solid var(--border-dim)', paddingTop: '0.875rem' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: '0.625rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: 1 }}>Payment Methods (This Month)</div>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                {Object.entries(methodBreakdown).length === 0
                  ? <div style={{ color: 'var(--text-muted)', fontSize: '0.8rem' }}>No data yet</div>
                  : Object.entries(methodBreakdown).map(([method, count]: [string, any]) => (
                    <div key={method} style={{ background: 'var(--surface-3)', border: '1px solid var(--border-dim)', borderRadius: 8, padding: '4px 10px', fontSize: '0.76rem', fontWeight: 600, color: 'var(--text-main)' }}>
                      {method}: {count}
                    </div>
                  ))
                }
              </div>
            </div>
          </div>

          {/* This month's transaction list */}
          <div className="glass-panel" style={{ padding: isMobile ? '1.1rem' : '1.35rem', flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
            <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 700 }}>Recent Transactions</h3>
          </div>
          {/* Serial number search */}
          <div className="search-bar" style={{ marginBottom: '1rem' }}>
            <Search size={14} color="var(--text-muted)" />
            <input
              placeholder="Search by S.No (e.g. 2609-001)…"
              value={serialSearch}
              onChange={e => setSerialSearch(e.target.value)}
            />
            {serialSearch && (
              <button onClick={() => setSerialSearch('')} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: '0 4px' }}>✕</button>
            )}
          </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', maxHeight: '520px', overflowY: 'auto', paddingRight: '4px' }}>
              {monthTx.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem', textAlign: 'center', padding: '1rem' }}>
                  {serialSearch ? `No receipt found for "${serialSearch}"` : 'No transactions found.'}
                </div>
              ) : monthTx.map(tx => (
                <div key={tx.id} className="fee-row-item" style={{
                  flexWrap: 'wrap',
                  borderColor: serialSearch && tx.receiptNo?.toLowerCase().includes(serialSearch.toLowerCase()) ? 'var(--primary)' : undefined,
                  animation: 'slideInUp 0.3s ease-out'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flex: '1 1 160px', minWidth: 0 }}>
                    <div style={{ width: 36, height: 36, borderRadius: 10, background: 'var(--surface-2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, color: 'var(--text-main)', flexShrink: 0, fontSize: '0.88rem' }}>
                      {tx.student.charAt(0).toUpperCase()}
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--text-main)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {tx.student}
                      </div>
                      <div style={{ color: 'var(--text-muted)', fontSize: '0.74rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {tx.monthLabel} · {tx.date}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexShrink: 0, marginLeft: 'auto' }}>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 700, color: 'var(--success)', fontSize: '0.94rem' }}>₹{Number(tx.amount).toLocaleString('en-IN')}</div>
                      {tx.receiptNo && <div style={{ color: 'var(--text-muted)', fontSize: '0.69rem', fontWeight: 600 }}>S.No: {tx.receiptNo}</div>}
                    </div>
                    <div style={{ display: 'flex', gap: '6px' }}>
                      <a
                        href={`/api/fees/receipt/${tx.id}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="icon-btn-small"
                        title="Download PDF Receipt (From PostgreSQL)"
                        style={{ textDecoration: 'none' }}
                      >
                        <FileText size={14} />
                      </a>
                      <button
                        className="icon-btn-small"
                        title={`Email Detailed Invoice & PDF Receipt to ${tx.student}`}
                        disabled={emailingFeeId === tx.id}
                        onClick={() => handleEmailReceipt(tx.id, tx.student)}
                      >
                        {emailingFeeId === tx.id ? <Clock size={14} className="animate-spin" /> : <Mail size={14} />}
                      </button>
                      <button className="icon-btn-small" title="Print Receipt Template" onClick={() => setViewingReceipt({ ...tx, name: tx.student, room: tx.room, paymentDate: tx.date })}>
                        <Printer size={14} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
        )}
      </div>

      {/* Mobile Filters Bottom Sheet */}
      {isMobile && showMobileFilters && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.65)', backdropFilter: 'blur(6px)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 2000 }}
          onClick={() => setShowMobileFilters(false)}>
          <div className="bottom-sheet" onClick={e => e.stopPropagation()}>
            <div className="bottom-sheet-handle" />
            <h3 style={{ margin: '0 0 1rem 0' }}>Filters</h3>
            <div className="search-bar" style={{ marginBottom: '1rem', width: '100%' }}>
              <Search size={14} color="var(--text-muted)" />
              <input placeholder="Search student or room…" value={search} onChange={e => setSearch(e.target.value)} />
            </div>
            <label style={{ fontSize: '0.8rem', color: 'var(--text-muted)', marginBottom: '8px', display: 'block' }}>Fee Status</label>
            <div style={{ display: 'flex', gap: '8px', marginBottom: '1.5rem' }}>
              {(['all', 'Paid', 'Pending'] as const).map(f => (
                <button key={f} onClick={() => { setFeeFilter(f); setShowMobileFilters(false); }}
                  style={{ flex: 1, padding: '10px', borderRadius: 8, border: '1px solid', fontSize: '0.9rem', cursor: 'pointer',
                    borderColor: feeFilter === f ? 'var(--primary)' : 'var(--border-dim)',
                    background: feeFilter === f ? 'rgba(249,115,22,0.1)' : 'transparent',
                    color: feeFilter === f ? 'var(--primary)' : 'var(--text-muted)' }}>
                  {f === 'all' ? 'All' : f}
                </button>
              ))}
            </div>
            <button className="primary-btn" style={{ width: '100%', justifyContent: 'center', padding: '12px' }} onClick={() => setShowMobileFilters(false)}>Apply Filters</button>
          </div>
        </div>
      )}

      {payingStudent && (
        <PaymentModal student={payingStudent} selectedMonth={selectedMonth}
          onClose={() => setPayingStudent(null)} onSuccess={fetchData} />
      )}
      {viewingReceipt && <PrintReceiptModal record={viewingReceipt} onClose={() => setViewingReceipt(null)} />}
    </div>
  );
}
