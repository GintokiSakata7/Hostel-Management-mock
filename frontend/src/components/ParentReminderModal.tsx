import { useEffect, useState } from 'react';
import {
  Mail, Volume2, Copy, Check, Download, MessageSquare, Share2, Send, Clock, AlertCircle, User
} from 'lucide-react';
import Modal from './Modal';
import { useToast } from './ToastContext';

interface ParentReminderModalProps {
  studentId: string;
  studentName?: string;
  onClose: () => void;
  onSent?: (result: any) => void;
}

export default function ParentReminderModal({
  studentId,
  studentName,
  onClose,
  onSent
}: ParentReminderModalProps) {
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<any>(null);
  const [teluguText, setTeluguText] = useState('');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [includeVoice, setIncludeVoice] = useState(true);
  const [sending, setSending] = useState(false);
  const [sentResult, setSentResult] = useState<any>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetch(`/api/reminders/student/${studentId}/preview`)
      .then(async res => {
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.message || data.error || 'Failed to load reminder preview');
        }
        return data.preview;
      })
      .then(p => {
        if (!active) return;
        setPreview(p);
        setTeluguText(p.teluguText || '');
        setRecipientEmail(p.preferredEmail || '');
        setLoading(false);
      })
      .catch(err => {
        if (!active) return;
        setError(err.message);
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [studentId]);

  const handleCopyText = async () => {
    try {
      await navigator.clipboard.writeText(teluguText);
      setCopied(true);
      showToast('Telugu reminder text copied!', 'success');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast('Unable to copy automatically — select & copy the text', 'error');
    }
  };

  const handleSendEmail = async () => {
    if (!recipientEmail.trim()) {
      showToast('Please enter a parent or student email address', 'error');
      return;
    }
    setSending(true);
    try {
      const res = await fetch(`/api/reminders/student/${studentId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customText: teluguText,
          recipientEmail: recipientEmail.trim(),
          includeVoice
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setSentResult(data.result);
        showToast(data.message || 'Telugu reminder & voice note emailed!', 'success');
        onSent?.(data.result);
      } else {
        showToast(data.message || data.error || 'Failed to send reminder email', 'error');
      }
    } catch (err: any) {
      showToast('Email error: ' + err.message, 'error');
    } finally {
      setSending(false);
    }
  };

  const buildWhatsAppHref = (phone?: string | null) => {
    if (!phone) return null;
    const digits = String(phone).replace(/\D/g, '');
    if (digits.length < 10) return null;
    const normalized = digits.length === 10 ? `91${digits}` : digits;
    return `https://wa.me/${normalized}?text=${encodeURIComponent(teluguText)}`;
  };

  const handleShareVoice = async () => {
    if (!preview?.voiceUrl) return;
    try {
      const res = await fetch(preview.voiceUrl);
      const blob = await res.blob();
      const safeName = (preview.studentName || 'Student').replace(/[^a-zA-Z0-9_-]/g, '_');
      const file = new File([blob], `Fee_Reminder_Telugu_${safeName}.mp3`, { type: 'audio/mpeg' });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: `Fee Reminder - ${preview.studentName}`,
          text: teluguText,
          files: [file]
        });
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = file.name;
        a.click();
        URL.revokeObjectURL(a.href);
        showToast('Downloaded MP3 voice note — attach it in WhatsApp after opening chat!', 'info');
      }
    } catch (err: any) {
      showToast('Voice share error: ' + err.message, 'error');
    }
  };

  const waParentHref = buildWhatsAppHref(preview?.parentPhone);
  const waStudentHref = buildWhatsAppHref(preview?.studentPhone);

  return (
    <Modal isOpen onClose={onClose} title={`Send Fee Reminder${studentName ? ` · ${studentName}` : ''}`}>
      {loading ? (
        <div style={{ padding: '2.5rem 1rem', textAlign: 'center', color: 'var(--text-muted)' }}>
          <Clock size={22} className="animate-spin" style={{ margin: '0 auto 10px', color: 'var(--primary)' }} />
          <div>Preparing Telugu reminder &amp; voice note…</div>
        </div>
      ) : error ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start', padding: '1rem', borderRadius: 12, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.28)', color: 'var(--text-main)', fontSize: '0.86rem' }}>
            <AlertCircle size={18} color="var(--danger)" style={{ flexShrink: 0, marginTop: 2 }} />
            <span>{error}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <button type="button" className="primary-btn" onClick={onClose}>Close</button>
          </div>
        </div>
      ) : preview ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          {/* Due Summary Card */}
          <div style={{ background: 'var(--surface-2)', border: '1px solid var(--border-dim)', borderRadius: 12, padding: '0.9rem 1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.96rem', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <User size={15} color="var(--primary)" />
                <span>{preview.studentName}</span>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 500 }}>· Room {preview.roomName}</span>
              </div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: 3 }}>
                Parent: <strong>{preview.parentName || 'Guardian'}</strong> ({preview.parentPhone || 'No phone'}) · {preview.pendingMonthsCount} month(s) pending
              </div>
            </div>
            <div style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--warning)' }}>
              ₹{Number(preview.totalAmount || 0).toLocaleString('en-IN')}
            </div>
          </div>

          {/* Email Target (Primary in Prod) */}
          <div className="form-group" style={{ marginBottom: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <label style={{ fontSize: '0.78rem', margin: 0, color: 'var(--text-muted)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                <Mail size={13} color="var(--primary)" /> Recipient Email ({preview.emailTargetType === 'parent' ? 'Parent Email' : preview.emailTargetType === 'student' ? 'Student Email Fallback' : 'Enter Email'})
              </label>
            </div>
            <input
              type="email"
              className="custom-input"
              value={recipientEmail}
              onChange={e => setRecipientEmail(e.target.value)}
              placeholder="parent@example.com"
            />
          </div>

          {/* Telugu Voice Note Preview */}
          <div style={{ background: 'rgba(249,115,22,0.06)', border: '1px solid rgba(249,115,22,0.22)', borderRadius: 12, padding: '0.85rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
              <div style={{ fontWeight: 700, fontSize: '0.82rem', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <Volume2 size={15} color="var(--primary)" />
                <span>Simple Telugu Voice Note (.mp3)</span>
              </div>
              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.75rem', color: 'var(--text-muted)', cursor: 'pointer', margin: 0 }}>
                <input
                  type="checkbox"
                  checked={includeVoice}
                  onChange={e => setIncludeVoice(e.target.checked)}
                />
                Attach .mp3 to Email
              </label>
            </div>
            <audio
              controls
              preload="metadata"
              src={preview.voiceUrl}
              style={{ width: '100%', height: 36 }}
            />
            <div style={{ fontSize: '0.73rem', color: 'var(--text-muted)', lineHeight: 1.45 }}>
              “{preview.spokenTeluguScript}”
            </div>
          </div>

          {/* Editable Telugu Text */}
          <div className="form-group" style={{ marginBottom: 0 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <label style={{ fontSize: '0.78rem', margin: 0, color: 'var(--text-muted)', fontWeight: 600 }}>
                తెలుగు సందేశం (Telugu Message)
              </label>
              <button
                type="button"
                onClick={handleCopyText}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px', borderRadius: 6, border: '1px solid var(--border-dim)', background: 'var(--surface-2)', color: 'var(--text-main)', fontSize: '0.72rem', fontWeight: 600, cursor: 'pointer' }}
              >
                {copied ? <Check size={12} color="var(--success)" /> : <Copy size={12} />}
                {copied ? 'Copied' : 'Copy Telugu'}
              </button>
            </div>
            <textarea
              className="custom-input"
              rows={6}
              value={teluguText}
              onChange={e => setTeluguText(e.target.value)}
              style={{ fontFamily: 'inherit', lineHeight: 1.5, resize: 'vertical' }}
            />
          </div>

          {sentResult && (
            <div style={{ padding: '0.7rem 0.9rem', borderRadius: 10, background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.3)', color: '#4ade80', fontSize: '0.8rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Check size={15} />
              <span>
                Email sent to {sentResult.emailRecipient}
                {sentResult.voiceAttached ? ' with Telugu voice note (.mp3) attached.' : '.'}
              </span>
            </div>
          )}

          {/* Action Buttons: Email Primary + Manual WhatsApp/Voice Share for Later */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', paddingTop: '0.35rem', borderTop: '1px solid var(--border-dim)' }}>
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                className="primary-btn"
                disabled={sending}
                onClick={handleSendEmail}
                style={{ flex: 1, minWidth: 200, justifyContent: 'center' }}
              >
                {sending ? <Clock size={15} className="animate-spin" /> : <Send size={15} />}
                <span>{sending ? 'Sending Email…' : 'Send Email (Telugu + Voice)'}</span>
              </button>

              {waParentHref && (
                <a
                  href={waParentHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 6,
                    padding: '0.6rem 1rem',
                    borderRadius: 10,
                    background: 'rgba(34,197,94,0.12)',
                    border: '1px solid rgba(34,197,94,0.35)',
                    color: '#22c55e',
                    fontSize: '0.82rem',
                    fontWeight: 700,
                    textDecoration: 'none'
                  }}
                >
                  <MessageSquare size={15} /> WhatsApp Parent
                </a>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
              <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                <a
                  href={preview.voiceUrl}
                  download={`Fee_Reminder_Telugu_${(preview.studentName || 'Student').replace(/[^a-zA-Z0-9_-]/g, '_')}.mp3`}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.75rem', color: 'var(--text-muted)', textDecoration: 'none', padding: '4px 9px', borderRadius: 7, border: '1px solid var(--border-dim)', background: 'var(--surface-2)' }}
                >
                  <Download size={12} /> Download .mp3
                </a>
                <button
                  type="button"
                  onClick={handleShareVoice}
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.75rem', color: 'var(--text-muted)', padding: '4px 9px', borderRadius: 7, border: '1px solid var(--border-dim)', background: 'var(--surface-2)', cursor: 'pointer' }}
                >
                  <Share2 size={12} /> Share Voice File
                </button>
                {waStudentHref && (
                  <a
                    href={waStudentHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.75rem', color: 'var(--text-muted)', textDecoration: 'none', padding: '4px 9px', borderRadius: 7, border: '1px solid var(--border-dim)', background: 'var(--surface-2)' }}
                  >
                    <MessageSquare size={12} /> WhatsApp Student
                  </a>
                )}
              </div>
              <button type="button" className="secondary-btn" onClick={onClose} style={{ padding: '5px 14px', fontSize: '0.8rem' }}>
                Close
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </Modal>
  );
}
