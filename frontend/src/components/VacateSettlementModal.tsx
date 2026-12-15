import React, { useEffect, useState } from 'react';
import {
  AlertCircle, CheckCircle2, Clock, Download, IndianRupee, LogOut, Receipt
} from 'lucide-react';
import Modal from './Modal';
import { useToast } from './ToastContext';
import { downloadProtectedFile } from '../utils/authSession';

interface VacateSettlementModalProps {
  student: any;
  onClose: () => void;
  onCompleted: () => void;
}

/**
 * Guided resident checkout & final financial settlement modal:
 * calculates pending rent up to exit date, adjusts Advance Held & Rent Credit,
 * records optional damage deductions / final collection / refund payout,
 * and allows downloading the official No-Dues Settlement PDF.
 */
export default function VacateSettlementModal({
  student,
  onClose,
  onCompleted
}: VacateSettlementModalProps) {
  const { showToast } = useToast();
  const studentId = student?.dbId || student?.id;

  const [exitDate, setExitDate] = useState<string>(
    student?.noticeVacateDate || new Date().toISOString().split('T')[0]
  );
  const [vacateReason, setVacateReason] = useState<string>(
    student?.noticeReason || ''
  );
  const [damageDeduction, setDamageDeduction] = useState<number>(0);
  const [deductionNotes, setDeductionNotes] = useState<string>('');
  const [applyAdvanceToDues, setApplyAdvanceToDues] = useState<boolean>(true);
  const [collectFinalPayment, setCollectFinalPayment] = useState<boolean>(true);
  const [issueRefund, setIssueRefund] = useState<boolean>(true);
  const [recordRefundInFinance, setRecordRefundInFinance] = useState<boolean>(true);
  const [settlementMethod, setSettlementMethod] = useState<'Cash' | 'UPI'>('Cash');
  const [transactionRef, setTransactionRef] = useState<string>('');

  const [loadingPreview, setLoadingPreview] = useState<boolean>(true);
  const [preview, setPreview] = useState<any>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [completedSummary, setCompletedSummary] = useState<any>(null);

  useEffect(() => {
    if (!studentId) return;
    let active = true;
    setLoadingPreview(true);
    fetch(`/api/students/${studentId}/exit-settlement-preview?exitDate=${encodeURIComponent(exitDate)}`)
      .then(r => r.json())
      .then(data => {
        if (!active) return;
        if (data.success && data.preview) {
          setPreview(data.preview);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingPreview(false);
      });
    return () => {
      active = false;
    };
  }, [studentId, exitDate]);

  const pendingDue = preview ? Number(preview.pendingDue || 0) : Number(student?.totalPendingAmount || 0);
  const advanceHeld = preview ? Number(preview.advanceHeld || 0) : Number(student?.securityDeposit || 0);
  const rentCredit = preview ? Number(preview.rentCredit || 0) : Number(student?.advanceCredit || 0);
  const deduction = Math.max(0, Math.round(Number(damageDeduction) || 0));

  const effectiveAdvance = applyAdvanceToDues ? advanceHeld : 0;
  const totalCredits = effectiveAdvance + rentCredit;
  const totalCharges = pendingDue + deduction;
  const netBalance = totalCredits - totalCharges; // +ve = refund due to student, -ve = balance owed by student

  const handleConfirmVacate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentId) return;
    setSubmitting(true);
    try {
      const res = await fetch(`/api/students/${studentId}/vacate`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          vacateDate: exitDate,
          vacateReason: vacateReason.trim() || 'Vacated Hostel',
          damageDeduction: deduction,
          deductionNotes: deductionNotes.trim(),
          applyAdvanceToDues,
          collectFinalPayment: netBalance < 0 ? collectFinalPayment : false,
          issueRefund: netBalance > 0 ? issueRefund : false,
          settlementMethod,
          transactionRef: transactionRef.trim(),
          recordRefundInFinance: netBalance > 0 && issueRefund ? recordRefundInFinance : false
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setCompletedSummary(data.summary || { exitDate, remainingDueAfter: 0, refundedAmount: 0 });
        showToast(`${student.name} vacated & bed released!`, 'success');
        onCompleted();
      } else {
        showToast(data.error || 'Failed to complete vacate settlement', 'error');
      }
    } catch (err: any) {
      showToast('Checkout error: ' + err.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDownloadPdf = async () => {
    const safeName = String(student?.name || 'Resident').replace(/[^a-zA-Z0-9_-]/g, '_');
    try {
      await downloadProtectedFile(
        `/api/students/${studentId}/exit-settlement-pdf`,
        `No_Dues_Settlement_${safeName}.pdf`
      );
      showToast('Settlement PDF downloaded!', 'success');
    } catch (err: any) {
      showToast(err.message || 'Failed to download PDF', 'error');
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={completedSummary ? 'Checkout Complete · No-Dues Settlement' : `Checkout & Settle · ${student?.name}`}
      maxWidth="560px"
    >
      {completedSummary ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            padding: '14px',
            borderRadius: 14,
            background: 'rgba(34,197,94,0.1)',
            border: '1px solid rgba(34,197,94,0.3)'
          }}>
            <CheckCircle2 size={24} color="var(--success)" style={{ flexShrink: 0 }} />
            <div>
              <div style={{ fontWeight: 800, fontSize: '0.95rem', color: 'var(--text-main)' }}>
                {student?.name} has been vacated cleanly
              </div>
              <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)', marginTop: 2 }}>
                Bed released · Billing frozen on {completedSummary.exitDate} · Settlement #{completedSummary.settlementNo}
              </div>
            </div>
          </div>

          <div className="responsive-grid-2" style={{ gap: '0.75rem' }}>
            <div style={{ background: 'var(--surface-3)', border: '1px solid var(--border-dim)', borderRadius: 12, padding: '12px' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Refund Issued</div>
              <div style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--success)', marginTop: 2 }}>
                ₹{Number(completedSummary.refundedAmount || 0).toLocaleString('en-IN')}
              </div>
            </div>
            <div style={{ background: 'var(--surface-3)', border: '1px solid var(--border-dim)', borderRadius: 12, padding: '12px' }}>
              <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>Remaining Balance</div>
              <div style={{ fontSize: '1.15rem', fontWeight: 800, color: (completedSummary.remainingDueAfter || 0) > 0 ? 'var(--danger)' : 'var(--success)', marginTop: 2 }}>
                ₹{Number(completedSummary.remainingDueAfter || 0).toLocaleString('en-IN')}
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
            <button type="button" className="secondary-btn" onClick={onClose}>
              Close
            </button>
            <button type="button" className="primary-btn" onClick={handleDownloadPdf}>
              <Download size={15} /> Download Settlement PDF
            </button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleConfirmVacate} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {/* Resident Info Banner */}
          <div style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            flexWrap: 'wrap',
            gap: 8,
            padding: '10px 14px',
            borderRadius: 12,
            background: 'var(--surface-3)',
            border: '1px solid var(--border-dim)'
          }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>{student?.name}</div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)' }}>
                {preview?.roomName || student?.room || 'Unallocated'}
                {student?.dateOfJoiningFormatted ? ` · Joined ${student.dateOfJoiningFormatted}` : ''}
              </div>
            </div>
            {loadingPreview && (
              <span style={{ fontSize: '0.74rem', color: 'var(--text-muted)', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                <Clock size={13} className="animate-spin" /> Syncing dues…
              </span>
            )}
          </div>

          {/* 3-Card Financial Snapshot */}
          <div className="responsive-grid-3" style={{ gap: '0.65rem' }}>
            <div style={{ background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.22)', borderRadius: 12, padding: '10px 12px' }}>
              <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', fontWeight: 600 }}>Pending Dues</div>
              <div style={{ fontSize: '1.05rem', fontWeight: 800, color: pendingDue > 0 ? '#f87171' : 'var(--success)', marginTop: 2 }}>
                ₹{pendingDue.toLocaleString('en-IN')}
              </div>
            </div>
            <div style={{ background: 'rgba(34,197,94,0.08)', border: '1px solid rgba(34,197,94,0.22)', borderRadius: 12, padding: '10px 12px' }}>
              <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', fontWeight: 600 }}>Advance Held</div>
              <div style={{ fontSize: '1.05rem', fontWeight: 800, color: 'var(--success)', marginTop: 2 }}>
                ₹{advanceHeld.toLocaleString('en-IN')}
              </div>
            </div>
            <div style={{ background: 'rgba(56,189,248,0.08)', border: '1px solid rgba(56,189,248,0.22)', borderRadius: 12, padding: '10px 12px' }}>
              <div style={{ fontSize: '0.68rem', color: 'var(--text-muted)', fontWeight: 600 }}>Rent Credit</div>
              <div style={{ fontSize: '1.05rem', fontWeight: 800, color: '#38bdf8', marginTop: 2 }}>
                ₹{rentCredit.toLocaleString('en-IN')}
              </div>
            </div>
          </div>

          {/* Exit Date & Reason */}
          <div className="responsive-grid-2" style={{ gap: '0.75rem' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label style={{ fontSize: '0.76rem' }}>Checkout / Exit Date</label>
              <input
                type="date"
                required
                className="custom-input"
                value={exitDate}
                onChange={(e) => setExitDate(e.target.value)}
              />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label style={{ fontSize: '0.76rem' }}>Exit Reason</label>
              <input
                className="custom-input"
                value={vacateReason}
                onChange={(e) => setVacateReason(e.target.value)}
                placeholder="e.g. Course completed / Relocated"
              />
            </div>
          </div>

          {/* Deductions / Damages */}
          <div className="responsive-grid-2" style={{ gap: '0.75rem' }}>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label style={{ fontSize: '0.76rem' }}>Damage / Extra Deduction (₹)</label>
              <input
                type="number"
                min={0}
                className="custom-input"
                value={damageDeduction || ''}
                onChange={(e) => setDamageDeduction(Math.max(0, Number(e.target.value) || 0))}
                placeholder="0"
              />
            </div>
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label style={{ fontSize: '0.76rem' }}>Deduction Notes (Optional)</label>
              <input
                className="custom-input"
                value={deductionNotes}
                onChange={(e) => setDeductionNotes(e.target.value)}
                placeholder="e.g. Key replacement / Cleaning"
              />
            </div>
          </div>

          {advanceHeld > 0 && (
            <label style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '9px 12px',
              borderRadius: 10,
              background: 'var(--surface-3)',
              border: '1px solid var(--border-dim)',
              fontSize: '0.8rem',
              cursor: 'pointer'
            }}>
              <input
                type="checkbox"
                checked={applyAdvanceToDues}
                onChange={(e) => setApplyAdvanceToDues(e.target.checked)}
                style={{ width: 16, height: 16, accentColor: 'var(--primary)' }}
              />
              <span>Auto-adjust Advance Held (₹{advanceHeld.toLocaleString('en-IN')}) against dues & deductions</span>
            </label>
          )}

          {/* Final Net Settlement Banner */}
          <div style={{
            padding: '12px 14px',
            borderRadius: 12,
            background: netBalance > 0 ? 'rgba(34,197,94,0.1)' : netBalance < 0 ? 'rgba(249,115,22,0.1)' : 'rgba(34,197,94,0.08)',
            border: `1px solid ${netBalance > 0 ? 'rgba(34,197,94,0.32)' : netBalance < 0 ? 'rgba(249,115,22,0.35)' : 'rgba(34,197,94,0.28)'}`
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <span style={{ fontSize: '0.8rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                {netBalance >= 0 ? <Receipt size={15} color="var(--success)" /> : <AlertCircle size={15} color="var(--primary)" />}
                <span>
                  {netBalance > 0
                    ? 'Net Refund Payable to Resident'
                    : netBalance < 0
                      ? 'Remaining Balance to Collect'
                      : 'Net Checkout Settlement'}
                </span>
              </span>
              <span style={{ fontSize: '1.15rem', fontWeight: 800, color: netBalance > 0 ? 'var(--success)' : netBalance < 0 ? 'var(--primary)' : 'var(--success)' }}>
                ₹{Math.abs(netBalance).toLocaleString('en-IN')}
              </span>
            </div>

            {netBalance > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.78rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={issueRefund}
                    onChange={(e) => setIssueRefund(e.target.checked)}
                    style={{ width: 15, height: 15, accentColor: 'var(--success)' }}
                  />
                  <span>Mark ₹{netBalance.toLocaleString('en-IN')} refund paid now (resets Advance Held to ₹0)</span>
                </label>
                {issueRefund && (
                  <>
                    <div className="responsive-grid-2" style={{ gap: '0.65rem' }}>
                      <select
                        className="custom-input"
                        value={settlementMethod}
                        onChange={(e) => setSettlementMethod(e.target.value === 'UPI' ? 'UPI' : 'Cash')}
                      >
                        <option value="Cash">Refund via Cash</option>
                        <option value="UPI">Refund via UPI</option>
                      </select>
                      <input
                        className="custom-input"
                        value={transactionRef}
                        onChange={(e) => setTransactionRef(e.target.value)}
                        placeholder={settlementMethod === 'UPI' ? 'UPI Ref ID (optional)' : 'Notes / Voucher No'}
                      />
                    </div>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.76rem', color: 'var(--text-muted)', cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={recordRefundInFinance}
                        onChange={(e) => setRecordRefundInFinance(e.target.checked)}
                        style={{ width: 15, height: 15, accentColor: 'var(--primary)' }}
                      />
                      <span>Log ₹{netBalance.toLocaleString('en-IN')} refund payout in Finance Expenses</span>
                    </label>
                  </>
                )}
              </div>
            )}

            {netBalance < 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: '0.78rem', cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={collectFinalPayment}
                    onChange={(e) => setCollectFinalPayment(e.target.checked)}
                    style={{ width: 15, height: 15, accentColor: 'var(--primary)' }}
                  />
                  <span>Collect final ₹{Math.abs(netBalance).toLocaleString('en-IN')} payment now (No-Dues Exit)</span>
                </label>
                {collectFinalPayment && (
                  <div className="responsive-grid-2" style={{ gap: '0.65rem' }}>
                    <select
                      className="custom-input"
                      value={settlementMethod}
                      onChange={(e) => setSettlementMethod(e.target.value === 'UPI' ? 'UPI' : 'Cash')}
                    >
                      <option value="Cash">Collect via Cash</option>
                      <option value="UPI">Collect via UPI</option>
                    </select>
                    <input
                      className="custom-input"
                      value={transactionRef}
                      onChange={(e) => setTransactionRef(e.target.value)}
                      placeholder={settlementMethod === 'UPI' ? 'UPI Ref ID (optional)' : 'Receipt Note (optional)'}
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Submit Buttons */}
          <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
            <button type="button" className="secondary-btn" onClick={onClose} disabled={submitting}>
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              style={{
                padding: '10px 18px',
                borderRadius: 12,
                border: 'none',
                background: 'linear-gradient(135deg, #f97316 0%, #ea580c 100%)',
                color: '#fff',
                fontWeight: 700,
                fontSize: '0.85rem',
                cursor: submitting ? 'not-allowed' : 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                opacity: submitting ? 0.7 : 1
              }}
            >
              {submitting ? <Clock size={15} className="animate-spin" /> : <LogOut size={15} />}
              <span>{submitting ? 'Settling…' : 'Complete Checkout & Vacate'}</span>
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
