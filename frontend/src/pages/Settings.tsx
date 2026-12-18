import { useState, useEffect } from 'react';
import {
  Settings, Building2, IndianRupee, Database,
  Save, Download, FileText,
  User, MapPin, Calendar, Phone, Mail, Wallet,
  Check, X, AlertCircle, Clock, Info,
  HardDrive, Trash2, RefreshCw, Shield, KeyRound, Lock, CheckCircle2
} from 'lucide-react';
import Modal from '../components/Modal';
import ChangePasswordForm from '../components/ChangePasswordForm';
import { useToast } from '../components/ToastContext';
import { useSettings } from '../components/SettingsContext';
import { clearAuthSession, downloadExportReport, type ExportResource } from '../utils/authSession';

const API = '';

const MONTHS = Array.from({ length: 24 }, (_, i) => {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 12 + i);
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0');
  return { value: `${y}-${m}`, label: d.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) };
});

const TABS = [
  { id: 'profile', label: 'Hostel Profile', icon: Building2 },
  { id: 'fees', label: 'Fee Settings', icon: IndianRupee },
  { id: 'security', label: 'Security', icon: Shield },
  { id: 'data', label: 'Data & Backup', icon: Database },
];

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' ? window.innerWidth <= 860 : false
  );
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 860);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  return isMobile;
}

function SectionCard({ title, icon: Icon, children }: { title: string; icon: any; children: React.ReactNode }) {
  const isMobile = useIsMobile();
  return (
    <div style={{ background: 'var(--surface-2)', border: '1px solid var(--border-dim)', borderRadius: 16, padding: isMobile ? '1.15rem 0.85rem' : '1.5rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '1.25rem', paddingBottom: '0.875rem', borderBottom: '1px solid var(--border-dim)' }}>
        <div style={{ width: 32, height: 32, borderRadius: 8, background: 'rgba(249,115,22,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon size={16} color="var(--primary)" />
        </div>
        <span style={{ fontWeight: 700, fontSize: '0.95rem' }}>{title}</span>
      </div>
      {children}
    </div>
  );
}

function SettingField({ label, icon: Icon, children }: { label: string; icon: any; children: React.ReactNode }) {
  return (
    <div className="form-group" style={{ marginBottom: 0 }}>
      <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem' }}>
        <Icon size={13} style={{ opacity: 0.6 }} /> {label}
      </label>
      {children}
    </div>
  );
}

// ─── PROFILE TAB ─────────────────────────────────────────────────────────────
function ProfileTab({ settings, onSave }: { settings: any; onSave: (s: any) => void }) {
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);
  useEffect(() => setForm(settings), [settings]);
  const f = (k: string, v: string) => setForm((p: any) => ({ ...p, [k]: v }));

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <SectionCard title="Hostel Information" icon={Building2}>
        <div className="settings-grid">
          <SettingField label="Hostel Name" icon={Building2}>
            <input className="custom-input" value={form.hostelName || ''} onChange={e => f('hostelName', e.target.value)} placeholder="VMR Hostel" />
          </SettingField>
          <SettingField label="Admin Name" icon={User}>
            <input className="custom-input" value={form.adminName || ''} onChange={e => f('adminName', e.target.value)} placeholder="Admin" />
          </SettingField>
          <SettingField label="Hostel Phone" icon={Phone}>
            <input className="custom-input" value={form.hostelPhone || ''} onChange={e => f('hostelPhone', e.target.value)} placeholder="+91 98765 43210" />
          </SettingField>
          <SettingField label="Hostel / OTP Email" icon={Mail}>
            <input className="custom-input" type="email" value={form.hostelEmail || ''} onChange={e => f('hostelEmail', e.target.value)} placeholder="hostelvmr@gmail.com" />
          </SettingField>
          <SettingField label="Official UPI ID (for Receipts & Reminders)" icon={Wallet}>
            <input className="custom-input" value={form.upiId || ''} onChange={e => f('upiId', e.target.value)} placeholder="hostel@okicici" />
          </SettingField>
          <SettingField label="UPI Account / Payee Name" icon={User}>
            <input className="custom-input" value={form.upiName || ''} onChange={e => f('upiName', e.target.value)} placeholder="VMR Hostel" />
          </SettingField>
        </div>
        <div style={{ marginTop: '1rem' }}>
          <SettingField label="Address" icon={MapPin}>
            <textarea className="custom-input" rows={3} value={form.hostelAddress || ''} onChange={e => f('hostelAddress', e.target.value)} placeholder="Street, City, State, Pincode" style={{ resize: 'vertical', fontFamily: 'inherit' }} />
          </SettingField>
        </div>
      </SectionCard>

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button className="primary-btn" style={{ minWidth: 140, justifyContent: 'center' }}
          onClick={async () => { setSaving(true); await onSave(form); setSaving(false); }} disabled={saving}>
          <Save size={16} /> {saving ? 'Saving…' : 'Save Changes'}
        </button>
      </div>
    </div>
  );
}

// ─── FEE TAB ─────────────────────────────────────────────────────────────────
function FeeTab({ settings, onSave }: { settings: any; onSave: (s: any) => void }) {
  const { showToast } = useToast();
  const isMobile = useIsMobile();
  const [form, setForm] = useState(settings);
  const [saving, setSaving] = useState(false);
  const [togglingCron, setTogglingCron] = useState(false);

  // Fee Effective Schedule States
  const [showEffectiveModal, setShowEffectiveModal] = useState(false);
  const [pendingEffectiveMonth, setPendingEffectiveMonth] = useState(settings?.feeEffectiveMonth || '2026-05');
  const [pendingPriorFee, setPendingPriorFee] = useState<number>(
    settings?.previousMonthlyFee !== undefined && settings?.previousMonthlyFee !== null
      ? Number(settings.previousMonthlyFee)
      : 5500
  );

  useEffect(() => {
    setForm(settings);
    if (settings?.feeEffectiveMonth) {
      setPendingEffectiveMonth(settings.feeEffectiveMonth);
    }
    if (settings?.previousMonthlyFee !== undefined && settings?.previousMonthlyFee !== null) {
      setPendingPriorFee(Number(settings.previousMonthlyFee));
    }
  }, [settings]);

  const f = (k: string, v: any) => setForm((p: any) => ({ ...p, [k]: v }));

  const executeSave = async (dataToSave: any) => {
    setSaving(true);
    try {
      await onSave(dataToSave);
    } finally {
      setSaving(false);
    }
  };

  const handleInitiateSave = () => {
    const originalFee = Number(settings?.monthlyFee || 0);
    const newFee = Number(form.monthlyFee || 0);
    // If the monthly fee amount was modified, prompt for the effective starting month and prior fee
    if (originalFee > 0 && newFee > 0 && originalFee !== newFee) {
      const savedPrior = settings?.previousMonthlyFee !== undefined && settings?.previousMonthlyFee !== null
        ? Number(settings.previousMonthlyFee)
        : 5500;
      const editedPrior = form.previousMonthlyFee !== undefined && form.previousMonthlyFee !== null
        ? Number(form.previousMonthlyFee)
        : savedPrior;
      setPendingPriorFee(editedPrior !== savedPrior ? editedPrior : originalFee);
      setShowEffectiveModal(true);
    } else {
      executeSave(form);
    }
  };

  const handleConfirmEffectiveFee = async () => {
    setShowEffectiveModal(false);
    const priorFee = !isNaN(Number(pendingPriorFee)) && Number(pendingPriorFee) >= 0
      ? Number(pendingPriorFee)
      : (Number(settings?.previousMonthlyFee) || 5500);
    const updated = {
      ...form,
      previousMonthlyFee: priorFee,
      feeEffectiveMonth: pendingEffectiveMonth
    };
    setForm(updated);
    await executeSave(updated);
  };

  const effectiveLabel = MONTHS.find(m => m.value === (form.feeEffectiveMonth || pendingEffectiveMonth))?.label || (form.feeEffectiveMonth || 'May 2026');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <SectionCard title="Monthly Fee Structure & Historical Policy" icon={IndianRupee}>
        <div className="settings-grid">
          <SettingField label="Monthly Fee (₹)" icon={IndianRupee}>
            <input className="custom-input" type="number" value={form.monthlyFee || ''} onChange={e => f('monthlyFee', Number(e.target.value))} placeholder="6000" />
          </SettingField>
          <SettingField label="Security Deposit (₹)" icon={IndianRupee}>
            <input className="custom-input" type="number" value={form.securityDeposit || ''} onChange={e => f('securityDeposit', Number(e.target.value))} placeholder="5000" />
          </SettingField>
          <SettingField label="Fee Effective From Month" icon={Calendar}>
            <select
              className="custom-input custom-select"
              value={form.feeEffectiveMonth || pendingEffectiveMonth}
              onChange={e => {
                f('feeEffectiveMonth', e.target.value);
                setPendingEffectiveMonth(e.target.value);
              }}
            >
              {MONTHS.map(m => (
                <option key={m.value} value={m.value}>{m.label}</option>
              ))}
            </select>
          </SettingField>
          <SettingField label="Prior Historical Fee (₹)" icon={Clock}>
            <input
              className="custom-input"
              type="number"
              value={form.previousMonthlyFee ?? 5500}
              onChange={e => f('previousMonthlyFee', Number(e.target.value))}
              placeholder="5500"
            />
          </SettingField>
        </div>

        {/* Historical Billing Preservation Notice */}
        <div className="info-callout-banner">
          <div className="callout-title">
            <Info size={15} /> Effective-Date Fee Policy Active
          </div>
          <div>
            Billing cycles prior to <strong>{effectiveLabel}</strong> are locked at <strong>₹{Number(form.previousMonthlyFee ?? 5500).toLocaleString('en-IN')}/mo</strong>. Cycles starting from <strong>{effectiveLabel}</strong> onwards use <strong>₹{Number(form.monthlyFee || 6000).toLocaleString('en-IN')}/mo</strong>.
            For residents with dues spanning both periods, total outstanding dues are accurately compounded (e.g. ₹{Number(form.previousMonthlyFee ?? 5500).toLocaleString('en-IN')} + ₹{Number(form.monthlyFee || 6000).toLocaleString('en-IN')} = ₹{(Number(form.previousMonthlyFee ?? 5500) + Number(form.monthlyFee || 6000)).toLocaleString('en-IN')}) across all dashboards and invoices.
          </div>
        </div>

        <div style={{ marginTop: '1.25rem', padding: '1rem', background: 'rgba(249,115,22,0.06)', borderRadius: 12, border: '1px solid rgba(249,115,22,0.15)' }}>
          <div style={{ fontWeight: 700, marginBottom: '0.75rem', color: 'var(--primary)', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.85rem' }}>
            <IndianRupee size={14} /> Fee Preview (Starting {effectiveLabel})
          </div>
          <div className="responsive-grid-3" style={{ gap: '0.75rem', fontSize: '0.82rem' }}>
            {[
              { label: 'Monthly', value: `₹${Number(form.monthlyFee || 0).toLocaleString()}` },
              { label: '3-Month Advance', value: `₹${(Number(form.monthlyFee || 0) * 3).toLocaleString()}` },
              { label: 'Annual Total', value: `₹${(Number(form.monthlyFee || 0) * 12).toLocaleString()}` },
            ].map(({ label, value }) => (
              <div key={label} className="preview-fee-card">
                <div style={{ color: 'var(--text-muted)', fontSize: '0.7rem' }}>{label}</div>
                <div style={{ fontWeight: 800, fontSize: '1.05rem', color: 'var(--primary)', marginTop: 4 }}>{value}</div>
              </div>
            ))}
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Automated Student Cron & Manual Parent Reminders" icon={Clock}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: '1rem',
            flexWrap: 'wrap',
            padding: '0.9rem 1rem',
            marginBottom: '1rem',
            borderRadius: 12,
            border: `1px solid ${form.dailyCronEnabled !== false ? 'rgba(34,197,94,0.3)' : 'var(--border-dim)'}`,
            background: form.dailyCronEnabled !== false ? 'rgba(34,197,94,0.06)' : 'var(--surface-3)'
          }}
        >
          <div style={{ minWidth: 0, flex: '1 1 220px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text-main)' }}>
                Daily Student Email Cron
              </span>
              <span
                style={{
                  fontSize: '0.68rem',
                  fontWeight: 800,
                  padding: '2px 8px',
                  borderRadius: 20,
                  background: form.dailyCronEnabled !== false ? 'rgba(34,197,94,0.15)' : 'rgba(234,179,8,0.15)',
                  color: form.dailyCronEnabled !== false ? 'var(--success)' : 'var(--warning)',
                  border: `1px solid ${form.dailyCronEnabled !== false ? 'rgba(34,197,94,0.3)' : 'rgba(234,179,8,0.3)'}`
                }}
              >
                {form.dailyCronEnabled !== false
                  ? `ON · ${form.reminderTime || '19:00'} IST`
                  : `OFF · Owner List ${form.reminderTime || '19:00'} IST`}
              </span>
            </div>
            <div style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: 3 }}>
              {form.dailyCronEnabled !== false
                ? 'Automatically sends daily overdue emails to students and the due list to the owner.'
                : 'Student reminder emails are paused, but the owner still receives the daily list of due students.'}
            </div>
          </div>
          <button
            type="button"
            disabled={togglingCron}
            aria-pressed={form.dailyCronEnabled !== false}
            onClick={async () => {
              const nextEnabled = form.dailyCronEnabled === false;
              setTogglingCron(true);
              f('dailyCronEnabled', nextEnabled);
              try {
                await onSave({ dailyCronEnabled: nextEnabled });
              } finally {
                setTogglingCron(false);
              }
            }}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 14px',
              borderRadius: 999,
              border: '1px solid',
              borderColor: form.dailyCronEnabled !== false ? 'rgba(34,197,94,0.45)' : 'var(--border-light)',
              background: form.dailyCronEnabled !== false ? 'var(--success)' : 'var(--surface-2)',
              color: form.dailyCronEnabled !== false ? '#ffffff' : 'var(--text-muted)',
              fontWeight: 700,
              fontSize: '0.8rem',
              cursor: togglingCron ? 'wait' : 'pointer',
              transition: 'all 0.2s',
              flexShrink: 0
            }}
          >
            <span
              style={{
                width: 10,
                height: 10,
                borderRadius: '50%',
                background: form.dailyCronEnabled !== false ? '#ffffff' : 'var(--text-muted)',
                opacity: form.dailyCronEnabled !== false ? 1 : 0.6
              }}
            />
            {togglingCron ? 'Updating…' : form.dailyCronEnabled !== false ? 'Cron ON (Turn Off)' : 'Cron OFF (Turn On)'}
          </button>
        </div>

        <div className="settings-grid" style={{ alignItems: 'end', marginBottom: '0.85rem' }}>
          <SettingField label="Daily Owner Due-List & Student Cron Time (IST)" icon={Clock}>
            <input
              className="custom-input"
              type="time"
              value={form.reminderTime || '19:00'}
              onChange={e => f('reminderTime', e.target.value)}
            />
          </SettingField>
        </div>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem', margin: 0, lineHeight: 1.6 }}>
          Daily cron always emails the full <strong>Due List</strong> to the owner&apos;s configured <strong>Hostel Email</strong> at the scheduled time, even when student reminders are turned OFF. Overdue <strong>student</strong> emails are sent only while the cron toggle is ON, and <strong>parent reminders</strong> (Telugu text + MP3 voice note + WhatsApp) stay <strong>manual-only</strong> via the <strong>Remind</strong> button in <strong>Students</strong> or <strong>Fees Management</strong>.
        </p>
      </SectionCard>

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button className="primary-btn" style={{ minWidth: 140, justifyContent: 'center' }}
          onClick={handleInitiateSave} disabled={saving}>
          <Save size={16} /> {saving ? 'Saving…' : 'Save Changes'}
        </button>
      </div>

      {/* Confirmation Modal: Select Effective Month for Fee Change */}
      {showEffectiveModal && (
        <Modal isOpen onClose={() => setShowEffectiveModal(false)} title="Update Fee: Select Effective Month">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            <div style={{ background: 'rgba(249,115,22,0.08)', border: '1px solid rgba(249,115,22,0.25)', borderRadius: 12, padding: '1rem' }}>
              <div style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: 6 }}>Fee Change Detected</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '1.2rem', fontWeight: 800 }}>
                <span style={{ color: 'var(--text-muted)', textDecoration: 'line-through' }}>₹{(settings?.monthlyFee || 6000).toLocaleString('en-IN')}</span>
                <span style={{ color: 'var(--primary)' }}>➔ ₹{Number(form.monthlyFee).toLocaleString('en-IN')} / month</span>
              </div>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 6, display: 'block' }}>
                From which month should this new rate take effect?
              </label>
              <select
                className="custom-input custom-select"
                value={pendingEffectiveMonth}
                onChange={e => setPendingEffectiveMonth(e.target.value)}
                style={{ fontSize: '0.95rem', padding: '10px 12px' }}
              >
                {MONTHS.map(m => (
                  <option key={m.value} value={m.value}>{m.label}</option>
                ))}
              </select>
            </div>

            <div className="form-group" style={{ marginBottom: 0 }}>
              <label style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 6, display: 'block' }}>
                Prior historical fee before this month (₹)
              </label>
              <input
                className="custom-input"
                type="number"
                value={pendingPriorFee}
                onChange={e => setPendingPriorFee(Number(e.target.value))}
                placeholder="5500"
                style={{ fontSize: '0.95rem', padding: '10px 12px' }}
              />
            </div>

            {/* Breakdown of Historical Rules */}
            <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid var(--border-dim)', borderRadius: 10, padding: '0.85rem 1rem', fontSize: '0.82rem', lineHeight: 1.6 }}>
              <div style={{ fontWeight: 700, marginBottom: 6, color: '#fff' }}>How Dues & Arrears Will Be Calculated:</div>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 6 }}>
                <span style={{ color: 'var(--warning)', fontWeight: 700 }}>• Previous Months:</span>
                <span>Cycles before <strong>{MONTHS.find(m => m.value === pendingEffectiveMonth)?.label || pendingEffectiveMonth}</strong> remain at <strong>₹{(Number(pendingPriorFee) || 0).toLocaleString('en-IN')}</strong>.</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginBottom: 6 }}>
                <span style={{ color: 'var(--success)', fontWeight: 700 }}>• Effective From:</span>
                <span>Cycles starting <strong>{MONTHS.find(m => m.value === pendingEffectiveMonth)?.label || pendingEffectiveMonth}</strong> onwards are charged at <strong>₹{Number(form.monthlyFee).toLocaleString('en-IN')}</strong>.</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                <span style={{ color: 'var(--primary)', fontWeight: 700 }}>• 2-Month Due Example:</span>
                <span>A student with 1 old month + 1 new month overdue will show exactly <strong>₹{(Number(pendingPriorFee) || 0).toLocaleString('en-IN')} + ₹{Number(form.monthlyFee).toLocaleString('en-IN')} = ₹{((Number(pendingPriorFee) || 0) + Number(form.monthlyFee)).toLocaleString('en-IN')}</strong> due.</span>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '0.5rem' }}>
              <button
                type="button"
                className="ghost-btn"
                onClick={() => setShowEffectiveModal(false)}
                style={{ padding: '8px 16px', borderRadius: 8, border: '1px solid var(--border-dim)', background: 'transparent', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-btn"
                onClick={handleConfirmEffectiveFee}
                style={{ padding: '8px 20px', borderRadius: 8, cursor: 'pointer', fontWeight: 700 }}
              >
                <Save size={15} /> Confirm & Apply Fee Schedule
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── DATA TAB ─────────────────────────────────────────────────────────────────
function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

type BucketId = 'students' | 'aadhar' | 'receipts' | 'deactivated' | 'all';

const BUCKET_CLEAR_ENDPOINTS: Record<BucketId, string> = {
  students: '/api/buckets/students/clear',
  aadhar: '/api/buckets/aadhar/clear',
  receipts: '/api/buckets/receipts/clear',
  deactivated: '/api/buckets/deactivated/clear',
  all: '/api/buckets/all/clear'
};

function DataTab() {
  const { showToast } = useToast();
  const [stats, setStats] = useState<any>(null);
  const [bucketStats, setBucketStats] = useState<any>(null);
  const [loadingBuckets, setLoadingBuckets] = useState(true);
  const [clearingBucket, setClearingBucket] = useState<BucketId | null>(null);
  const [confirmBucket, setConfirmBucket] = useState<{ id: BucketId; label: string; desc: string } | null>(null);

  const loadBucketStats = async () => {
    setLoadingBuckets(true);
    try {
      const res = await fetch(`${API}/api/buckets/stats`);
      if (res.ok) {
        setBucketStats(await res.json());
      }
    } catch (err) {
      console.error('Failed to load bucket stats:', err);
    } finally {
      setLoadingBuckets(false);
    }
  };

  useEffect(() => {
    fetch(`${API}/api/stats`).then(r => r.json()).then(setStats);
    loadBucketStats();
  }, []);

  const handleClearBucket = async (bucketId: BucketId) => {
    const endpoint = BUCKET_CLEAR_ENDPOINTS[bucketId];
    if (!endpoint) return;
    setClearingBucket(bucketId);
    setConfirmBucket(null);
    try {
      const res = await fetch(endpoint, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(`Cleared ${data.deletedCount} file(s) (${formatBytes(data.freedBytes)} freed)`, 'success');
        await loadBucketStats();
      } else {
        showToast(data.error || 'Failed to clear bucket', 'error');
      }
    } catch (err: any) {
      showToast('Clear error: ' + err.message, 'error');
    } finally {
      setClearingBucket(null);
    }
  };

  const bucketItems: Array<{
    id: BucketId;
    title: string;
    subtitle: string;
    count: number;
    bytes: number;
    confirmDesc: string;
    color: string;
  }> = [
    {
      id: 'students',
      title: 'Students Bucket',
      subtitle: 'Profile photos & student ID card uploads',
      count: bucketStats?.buckets?.students?.count ?? 0,
      bytes: bucketStats?.buckets?.students?.sizeBytes ?? 0,
      confirmDesc: 'Delete all student profile photos and student ID card files stored in the Neon "students" bucket? Student profile records stay intact.',
      color: 'var(--primary)'
    },
    {
      id: 'aadhar',
      title: 'Aadhaar Bucket',
      subtitle: 'Resident Aadhaar card documents',
      count: bucketStats?.buckets?.aadhar?.count ?? 0,
      bytes: bucketStats?.buckets?.aadhar?.sizeBytes ?? 0,
      confirmDesc: 'Delete all Aadhaar card files stored in the Neon "aadhar" bucket? Student records stay intact.',
      color: '#38bdf8'
    },
    {
      id: 'receipts',
      title: 'Receipts Bucket',
      subtitle: 'Cached PDF fee receipts (regenerates on demand)',
      count: bucketStats?.buckets?.receipts?.count ?? 0,
      bytes: bucketStats?.buckets?.receipts?.sizeBytes ?? 0,
      confirmDesc: 'Clear cached receipt PDFs from PostgreSQL? Fee payment records stay safe and PDFs regenerate automatically if viewed again.',
      color: 'var(--success)'
    },
    {
      id: 'deactivated',
      title: 'Deactivated / Orphaned',
      subtitle: 'Files from deactivated students or stale uploads',
      count: bucketStats?.buckets?.deactivated?.count ?? 0,
      bytes: bucketStats?.buckets?.deactivated?.sizeBytes ?? 0,
      confirmDesc: 'Clean up uploaded files belonging to deactivated students and stale unlinked uploads? Active residents are untouched.',
      color: 'var(--warning)'
    }
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
      <SectionCard title="Neon PostgreSQL Storage Buckets" icon={HardDrive}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '1.25rem' }}>
          <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem', margin: 0, lineHeight: 1.5 }}>
            All uploaded images, Aadhaar documents, and PDF receipts are persisted in Neon PostgreSQL buckets. Clear individual buckets anytime to reclaim database storage without deleting student or payment records.
          </p>
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
            <button
              type="button"
              className="secondary-btn"
              onClick={loadBucketStats}
              disabled={loadingBuckets}
              style={{ padding: '0.45rem 0.75rem', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <RefreshCw size={13} className={loadingBuckets ? 'animate-spin' : ''} /> Refresh
            </button>
            <button
              type="button"
              onClick={() => setConfirmBucket({
                id: 'all',
                label: 'All Storage Buckets',
                desc: 'Clear ALL binary files from the "students", "aadhar", and "receipts" buckets in Neon PostgreSQL? All student profiles, fee records, and complaints remain untouched.'
              })}
              disabled={Boolean(clearingBucket) || (bucketStats?.totalFiles ?? 0) === 0}
              style={{
                padding: '0.45rem 0.85rem',
                fontSize: '0.78rem',
                fontWeight: 700,
                borderRadius: 10,
                border: '1px solid rgba(239,68,68,0.35)',
                background: 'rgba(239,68,68,0.1)',
                color: 'var(--danger)',
                cursor: (clearingBucket || (bucketStats?.totalFiles ?? 0) === 0) ? 'not-allowed' : 'pointer',
                opacity: (clearingBucket || (bucketStats?.totalFiles ?? 0) === 0) ? 0.55 : 1,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6
              }}
            >
              <Trash2 size={13} /> Clear All ({formatBytes(bucketStats?.totalBytes ?? 0)})
            </button>
          </div>
        </div>

        <div className="responsive-grid-2" style={{ gap: '0.875rem' }}>
          {bucketItems.map(b => (
            <div key={b.id} style={{ border: '1px solid var(--border-dim)', borderRadius: 14, padding: '1rem 1.15rem', background: 'var(--surface-3)', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.9rem', color: 'var(--text-main)' }}>{b.title}</div>
                  <div style={{ fontSize: '0.74rem', color: 'var(--text-muted)', marginTop: 2 }}>{b.subtitle}</div>
                </div>
                <span style={{ fontSize: '0.74rem', fontWeight: 800, color: b.color, background: 'rgba(128,128,128,0.1)', padding: '3px 9px', borderRadius: 999, whiteSpace: 'nowrap' }}>
                  {formatBytes(b.bytes)}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto', paddingTop: '0.35rem', borderTop: '1px solid var(--border-dim)' }}>
                <span style={{ fontSize: '0.76rem', color: 'var(--text-muted)', fontWeight: 600 }}>
                  {loadingBuckets ? 'Counting…' : `${b.count} file${b.count === 1 ? '' : 's'}`}
                </span>
                <button
                  type="button"
                  disabled={Boolean(clearingBucket) || b.count === 0}
                  onClick={() => setConfirmBucket({ id: b.id, label: b.title, desc: b.confirmDesc })}
                  style={{
                    padding: '5px 11px',
                    borderRadius: 8,
                    fontSize: '0.74rem',
                    fontWeight: 700,
                    border: '1px solid rgba(239,68,68,0.3)',
                    background: 'rgba(239,68,68,0.08)',
                    color: 'var(--danger)',
                    cursor: (clearingBucket || b.count === 0) ? 'not-allowed' : 'pointer',
                    opacity: (clearingBucket || b.count === 0) ? 0.45 : 1,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 5
                  }}
                >
                  <Trash2 size={12} /> {clearingBucket === b.id ? 'Clearing…' : 'Clear'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </SectionCard>

      <SectionCard title="Export Data" icon={Download}>
        <p style={{ color: 'var(--text-muted)', fontSize: '0.82rem', marginBottom: '1.25rem', lineHeight: 1.6 }}>
          Download a complete backup of your hostel records as Excel-compatible CSV spreadsheets or JSON files.
        </p>
        <div className="responsive-grid-2" style={{ gap: '1rem' }}>
          {(
            [
              { label: 'Export Students', desc: 'All student profiles, room allocations, and contact details', icon: User, resource: 'students' as ExportResource, csvFile: 'vmr-students.csv', jsonFile: 'vmr-students.json' },
              { label: 'Export Fee Records', desc: 'All payment transactions, receipt numbers, and payment modes', icon: FileText, resource: 'fees' as ExportResource, csvFile: 'vmr-fees.csv', jsonFile: 'vmr-fees.json' },
              { label: 'Export Pending Dues', desc: 'Active residents with unpaid months and outstanding balances', icon: AlertCircle, resource: 'dues' as ExportResource, csvFile: 'vmr-pending-dues.csv', jsonFile: 'vmr-pending-dues.json' },
              { label: 'Export Expenses', desc: 'All recorded hostel expenses by category, vendor, and building', icon: Wallet, resource: 'expenses' as ExportResource, csvFile: 'vmr-expenses.csv', jsonFile: 'vmr-expenses.json' },
            ]
          ).map(({ label, desc, icon: Icon, resource, csvFile, jsonFile }) => (
            <div key={label} style={{ border: '1px solid var(--border-dim)', borderRadius: 14, padding: '1.25rem', background: 'var(--surface-3)', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: 700 }}>
                <Icon size={18} color="var(--primary)" />
                {label}
              </div>
              <p style={{ color: 'var(--text-muted)', fontSize: '0.78rem', flex: 1, margin: 0 }}>{desc}</p>
              <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.5rem' }}>
                <button
                  type="button"
                  className="primary-btn"
                  style={{ flex: 1, justifyContent: 'center', padding: '0.55rem 0.75rem', fontSize: '0.78rem' }}
                  onClick={async () => {
                    try {
                      await downloadExportReport(resource, 'csv', csvFile);
                      showToast(`Downloaded ${csvFile}`, 'success');
                    } catch (err: any) {
                      showToast(err.message || 'Export failed', 'error');
                    }
                  }}
                >
                  <Download size={14} /> CSV (Excel)
                </button>
                <button
                  type="button"
                  className="secondary-btn"
                  style={{ justifyContent: 'center', padding: '0.55rem 0.75rem', fontSize: '0.78rem' }}
                  onClick={async () => {
                    try {
                      await downloadExportReport(resource, 'json', jsonFile);
                      showToast(`Downloaded ${jsonFile}`, 'success');
                    } catch (err: any) {
                      showToast(err.message || 'Export failed', 'error');
                    }
                  }}
                >
                  JSON
                </button>
              </div>
            </div>
          ))}
        </div>
      </SectionCard>

      <SectionCard title="Database Summary" icon={Database}>
        {stats ? (
          <div className="room-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: '0.875rem' }}>
            {[
              { label: 'Total Students', value: stats.totalStudents, color: 'var(--primary)' },
              { label: 'Total Rooms', value: stats.totalRooms, color: 'var(--accent)' },
              { label: 'Occupied Beds', value: stats.occupiedBeds, color: 'var(--warning)' },
              { label: 'Available Beds', value: stats.availableBeds, color: 'var(--success)' },
              { label: 'Fees Pending', value: stats.pendingFees, color: 'var(--danger)' },
              { label: 'Monthly Revenue', value: `₹${Number(stats.monthlyCollection || 0).toLocaleString()}`, color: 'var(--success)' },
            ].map(({ label, value, color }) => (
              <div key={label} style={{ background: 'var(--surface-3)', border: '1px solid var(--border-dim)', borderRadius: 10, padding: '0.875rem', textAlign: 'center' }}>
                <div style={{ fontSize: '0.7rem', color: 'var(--text-muted)', marginBottom: 4 }}>{label}</div>
                <div style={{ fontSize: '1.2rem', fontWeight: 800, color }}>{value}</div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ color: 'var(--text-muted)', fontSize: '0.85rem' }}>Loading…</div>
        )}
      </SectionCard>

      {confirmBucket && (
        <Modal isOpen={true} onClose={() => setConfirmBucket(null)} title={`Clear ${confirmBucket.label}`}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-start', background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.25)', borderRadius: 12, padding: '0.875rem', fontSize: '0.84rem', color: 'var(--text-main)', lineHeight: 1.5 }}>
              <AlertCircle size={18} color="var(--danger)" style={{ flexShrink: 0, marginTop: 2 }} />
              <span>{confirmBucket.desc}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
              <button type="button" className="secondary-btn" onClick={() => setConfirmBucket(null)}>Cancel</button>
              <button
                type="button"
                onClick={() => handleClearBucket(confirmBucket.id)}
                style={{ padding: '0.55rem 1rem', borderRadius: 10, border: 'none', background: 'var(--danger)', color: '#fff', fontWeight: 700, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Trash2 size={14} /> Confirm Clear
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

// ─── MAIN ─────────────────────────────────────────────────────────────────────
export default function SettingsPage() {
  const { showToast } = useToast();
  const { settings, refreshSettings } = useSettings();
  const [activeTab, setActiveTab] = useState('profile');

  const saveSettings = async (updated: any) => {
    const res = await fetch(`${API}/api/settings`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated)
    });
    if (res.ok) { 
      await refreshSettings();
      showToast('Settings saved!', 'success'); 
    }
    else showToast('Failed to save', 'error');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', minHeight: 0 }}>
      <div style={{ marginBottom: '1.5rem', flexShrink: 0 }}>
        <h1 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 800, display: 'flex', alignItems: 'center', gap: '10px' }}>
          <Settings size={22} color="var(--primary)" /> Settings
        </h1>
        <p style={{ margin: '4px 0 0', color: 'var(--text-muted)', fontSize: '0.875rem' }}>
          Manage hostel profile, fees, floor plan, and data exports
        </p>
      </div>

      <div className="app-nav-tabs">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            onClick={() => setActiveTab(id)}
            className={`app-tab-btn ${activeTab === id ? 'active' : ''}`}
          >
            <Icon size={15} />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div style={{ flex: 1, minHeight: 0, paddingRight: '4px' }}>
        {settings === null ? (
          <div style={{ textAlign: 'center', padding: '3rem', color: 'var(--text-muted)' }}>Loading settings…</div>
        ) : (
          <>
            {activeTab === 'profile' && <ProfileTab settings={settings} onSave={saveSettings} />}
            {activeTab === 'fees' && <FeeTab settings={settings} onSave={saveSettings} />}
            {activeTab === 'security' && (
              <div className="responsive-grid-3-2" style={{ alignItems: 'start' }}>
                <SectionCard title="Change Admin Password" icon={KeyRound}>
                  <ChangePasswordForm />
                </SectionCard>

                <SectionCard title="Session & Security" icon={Shield}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                    <div style={{ background: 'var(--surface-3)', border: '1px solid var(--border-dim)', borderRadius: 12, padding: '0.85rem 1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                      <div>
                        <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)', marginBottom: 2 }}>Hostel / OTP Email</div>
                        <div style={{ fontSize: '0.84rem', fontWeight: 700, color: 'var(--text-main)' }}>
                          {settings.hostelEmail || settings.effectiveSenderEmail || 'Configured Mailer'}
                        </div>
                      </div>
                      <CheckCircle2 size={16} color="var(--success)" style={{ flexShrink: 0 }} />
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        fetch('/api/admin/logout', { method: 'POST' }).catch(() => {});
                        clearAuthSession();
                        window.dispatchEvent(new Event('majin-auth-expired'));
                      }}
                      style={{
                        width: '100%',
                        padding: '0.72rem 1rem',
                        borderRadius: 12,
                        border: '1px solid rgba(239,68,68,0.35)',
                        background: 'rgba(239,68,68,0.1)',
                        color: 'var(--danger)',
                        fontWeight: 700,
                        fontSize: '0.85rem',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: 8
                      }}
                    >
                      <Lock size={15} /> Lock Portal
                    </button>
                  </div>
                </SectionCard>
              </div>
            )}
            {activeTab === 'data' && <DataTab />}
          </>
        )}
      </div>
    </div>
  );
}
