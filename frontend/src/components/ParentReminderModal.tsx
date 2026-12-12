import { useEffect, useState } from 'react';
import {
  Volume2, Copy, Check, Download, MessageSquare, Send, Clock, AlertCircle, User, Eye, EyeOff, Users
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
  const [showPreview, setShowPreview] = useState(false);
  const [sendingTarget, setSendingTarget] = useState<'parent' | 'student' | null>(null);
  const [sentResult, setSentResult] = useState<{ target: string; email: string } | null>(null);
  const [copied, setCopied] = useState(false);

  // Shown only if user clicks Send to Parent and parentEmail is not yet saved
  const [parentEmailInput, setParentEmailInput] = useState('');
  const [needsParentEmail, setNeedsParentEmail] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setShowPreview(false);
    setSentResult(null);
    setNeedsParentEmail(false);

    fetch(`/api/reminders/student/${studentId}/preview`)
      .then(async res => {
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.message || data.error || 'Failed to load reminder');
        }
        return data.preview;
      })
      .then(p => {
        if (!active) return;
        setPreview(p);
        setTeluguText(p.teluguText || '');
        setParentEmailInput(p.parentEmail || '');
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
      showToast('Telugu message copied!', 'success');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      showToast('Unable to copy automatically', 'error');
    }
  };

  const handleSend = async (target: 'parent' | 'student') => {
    if (!preview) return;
    const targetEmail = target === 'parent'
      ? (parentEmailInput.trim() || preview.parentEmail || '')
      : (preview.studentEmail || '');

    if (target === 'parent' && !targetEmail) {
      setNeedsParentEmail(true);
      showToast('Enter parent email address to send', 'info');
      return;
    }
    if (target === 'student' && !targetEmail) {
      showToast('Student email address is not set for this resident', 'error');
      return;
    }

    setSendingTarget(target);
    try {
      const res = await fetch(`/api/reminders/student/${studentId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target,
          customText: teluguText,
          recipientEmail: targetEmail,
          includeVoice: true
        })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setSentResult({ target: target === 'parent' ? 'Parent' : 'Student', email: targetEmail });
        setNeedsParentEmail(false);
        showToast(`Sent Telugu reminder & voice note to ${target === 'parent' ? 'Parent' : 'Student'} (${targetEmail})`, 'success');
        onSent?.(data.result);
      } else {
        showToast(data.message || data.error || 'Failed to send reminder', 'error');
      }
    } catch (err: any) {
      showToast('Error: ' + err.message, 'error');
    } finally {
      setSendingTarget(null);
    }
  };

  const waParentHref = (() => {
    if (!preview?.parentPhone) return null;
    const digits = String(preview.parentPhone).replace(/\D/g, '');
    if (digits.length < 10) return null;
    const normalized = digits.length === 10 ? `91${digits}` : digits;
    return `https://wa.me/${normalized}?text=${encodeURIComponent(teluguText.trim())}`;
  })();

  const handleOpenWhatsAppParent = async () => {
    if (!waParentHref) {
      showToast('Parent phone number is not set for this student', 'error');
      return;
    }

    const safeName = (preview?.studentName || 'Student').replace(/[^a-zA-Z0-9_-]/g, '_');
    const mp3FileName = `Fee_Reminder_Telugu_${safeName}.mp3`;

    // Fetch authenticated MP3 audio blob so we can share the direct audio file (no public link needed)
    if (preview?.voiceUrl) {
      try {
        const res = await fetch(preview.voiceUrl);
        if (res.ok) {
          const blob = await res.blob();
          const audioFile = new File([blob], mp3FileName, { type: 'audio/mpeg' });
          if (navigator.share && navigator.canShare?.({ files: [audioFile] })) {
            await navigator.share({
              title: `Fee Reminder - ${preview.studentName}`,
              text: teluguText.trim(),
              files: [audioFile]
            });
            showToast('Shared Telugu voice note & message!', 'success');
            return;
          }
          // Desktop fallback: open WhatsApp chat with Telugu text + download .mp3 file for direct attach
          window.open(waParentHref, '_blank', 'noopener,noreferrer');
          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = mp3FileName;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(blobUrl);
          showToast('WhatsApp opened with Telugu text & .mp3 voice file downloaded to attach!', 'success');
          return;
        }
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
      }
    }

    window.open(waParentHref, '_blank', 'noopener,noreferrer');
    showToast('WhatsApp opened with Telugu message!', 'success');
  };

  return (
    <Modal isOpen onClose={onClose} title={`Send Fee Reminder${studentName ? ` · ${studentName}` : ''}`}>
      {loading ? (
        <div style={{ padding: '2rem 1rem', textAlign: 'center', color: 'var(--text-muted)' }}>
          <Clock size={22} className="animate-spin" style={{ margin: '0 auto 10px', color: 'var(--primary)' }} />
          <div>Loading fee details…</div>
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
          {/* Compact Resident Due Summary */}
          <div style={{ background: 'var(--surface-2)', border: '1px solid var(--border-dim)', borderRadius: 12, padding: '0.9rem 1rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div>
              <div style={{ fontWeight: 700, fontSize: '0.96rem', color: 'var(--text-main)', display: 'flex', alignItems: 'center', gap: 6 }}>
                <User size={15} color="var(--primary)" />
                <span>{preview.studentName}</span>
                <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)', fontWeight: 500 }}>· Room {preview.roomName}</span>
              </div>
              <div style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginTop: 3 }}>
                {preview.pendingMonthsCount} month(s) pending{preview.parentPhone ? ` · Parent: ${preview.parentPhone}` : ''}
              </div>
            </div>
            <div style={{ fontSize: '1.15rem', fontWeight: 800, color: 'var(--warning)' }}>
              ₹{Number(preview.totalAmount || 0).toLocaleString('en-IN')}
            </div>
          </div>

          {/* Inline Parent Email Input (only shown if parentEmail isn't saved on profile) */}
          {needsParentEmail && (
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label style={{ fontSize: '0.76rem', color: 'var(--text-muted)', marginBottom: 4 }}>
                Parent Email Address (not saved on student profile)
              </label>
              <input
                type="email"
                autoFocus
                className="custom-input"
                value={parentEmailInput}
                onChange={e => setParentEmailInput(e.target.value)}
                placeholder="Enter parent email (e.g. parent@gmail.com)"
              />
            </div>
          )}

          {sentResult && (
            <div style={{ padding: '0.7rem 0.9rem', borderRadius: 10, background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.3)', color: '#4ade80', fontSize: '0.8rem', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Check size={15} />
              <span>Sent to {sentResult.target} ({sentResult.email}) with Telugu voice note (.mp3).</span>
            </div>
          )}

          {/* Primary Action Buttons: Send to Parent + Send to Student */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.65rem' }}>
            <button
              type="button"
              className="primary-btn"
              disabled={Boolean(sendingTarget)}
              onClick={() => handleSend('parent')}
              style={{ flexDirection: 'column', gap: 2, padding: '0.7rem 0.75rem', justifyContent: 'center' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', fontWeight: 700 }}>
                {sendingTarget === 'parent' ? <Clock size={14} className="animate-spin" /> : <Users size={14} />}
                <span>{sendingTarget === 'parent' ? 'Sending…' : 'Send to Parent'}</span>
              </span>
              <span style={{ fontSize: '0.68rem', opacity: 0.85, maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {parentEmailInput.trim() || preview.parentEmail || 'Enter parent email'}
              </span>
            </button>

            <button
              type="button"
              className="secondary-btn"
              disabled={Boolean(sendingTarget) || !preview.studentEmail}
              onClick={() => handleSend('student')}
              style={{ flexDirection: 'column', gap: 2, padding: '0.7rem 0.75rem', justifyContent: 'center', opacity: !preview.studentEmail ? 0.55 : 1 }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: '0.85rem', fontWeight: 700 }}>
                {sendingTarget === 'student' ? <Clock size={14} className="animate-spin" /> : <Send size={14} />}
                <span>{sendingTarget === 'student' ? 'Sending…' : 'Send to Student'}</span>
              </span>
              <span style={{ fontSize: '0.68rem', color: 'var(--text-muted)', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {preview.studentEmail || 'No student email'}
              </span>
            </button>
          </div>

          {/* Send Parent via WhatsApp (Opens WhatsApp with Telugu message + Voice Note link & MP3) */}
          <button
            type="button"
            disabled={!waParentHref}
            onClick={handleOpenWhatsAppParent}
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 8,
              padding: '0.72rem 1rem',
              borderRadius: 10,
              background: waParentHref ? 'rgba(34,197,94,0.14)' : 'rgba(128,128,128,0.08)',
              border: waParentHref ? '1px solid rgba(34,197,94,0.4)' : '1px solid var(--border-dim)',
              color: waParentHref ? '#22c55e' : 'var(--text-muted)',
              fontSize: '0.85rem',
              fontWeight: 700,
              cursor: waParentHref ? 'pointer' : 'not-allowed',
              opacity: waParentHref ? 1 : 0.6
            }}
          >
            <MessageSquare size={15} />
            <span>
              {waParentHref
                ? `Send Parent on WhatsApp (${preview.parentPhone})`
                : 'Send Parent on WhatsApp (No parent phone)'}
            </span>
          </button>

          {/* Preview Toggle Button */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
            <button
              type="button"
              onClick={() => setShowPreview(prev => !prev)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                padding: '6px 12px',
                borderRadius: 8,
                border: '1px solid var(--border-dim)',
                background: showPreview ? 'rgba(249,115,22,0.12)' : 'var(--surface-2)',
                color: showPreview ? 'var(--primary)' : 'var(--text-main)',
                fontSize: '0.78rem',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              {showPreview ? <EyeOff size={14} /> : <Eye size={14} />}
              <span>{showPreview ? 'Hide Preview' : 'Preview Message & Voice'}</span>
            </button>

            <button type="button" className="secondary-btn" onClick={onClose} style={{ padding: '6px 14px', fontSize: '0.8rem' }}>
              Close
            </button>
          </div>

          {/* Expanded Preview Section (Only visible after clicking Preview) */}
          {showPreview && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', paddingTop: '0.75rem', borderTop: '1px solid var(--border-dim)' }}>
              <div style={{ background: 'rgba(249,115,22,0.06)', border: '1px solid rgba(249,115,22,0.22)', borderRadius: 12, padding: '0.8rem 0.9rem', display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontWeight: 700, fontSize: '0.8rem', color: 'var(--text-main)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <Volume2 size={14} color="var(--primary)" /> Telugu Voice Note (.mp3)
                  </span>
                  <a
                    href={preview.voiceUrl}
                    download={`Fee_Reminder_Telugu_${(preview.studentName || 'Student').replace(/[^a-zA-Z0-9_-]/g, '_')}.mp3`}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: '0.72rem', color: 'var(--primary)', textDecoration: 'none', fontWeight: 600 }}
                  >
                    <Download size={12} /> Download
                  </a>
                </div>
                <audio controls preload="auto" src={preview.voiceUrl} style={{ width: '100%', height: 36 }} />
              </div>

              <div className="form-group" style={{ marginBottom: 0 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <label style={{ fontSize: '0.76rem', margin: 0, color: 'var(--text-muted)', fontWeight: 600 }}>
                    తెలుగు సందేశం (Telugu Message)
                  </label>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      onClick={handleCopyText}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px', borderRadius: 6, border: '1px solid var(--border-dim)', background: 'var(--surface-2)', color: 'var(--text-main)', fontSize: '0.72rem', fontWeight: 600, cursor: 'pointer' }}
                    >
                      {copied ? <Check size={12} color="var(--success)" /> : <Copy size={12} />}
                      {copied ? 'Copied' : 'Copy'}
                    </button>
                    {waParentHref && (
                      <a
                        href={waParentHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 9px', borderRadius: 6, border: '1px solid rgba(34,197,94,0.35)', background: 'rgba(34,197,94,0.1)', color: '#22c55e', fontSize: '0.72rem', fontWeight: 700, textDecoration: 'none' }}
                      >
                        <MessageSquare size={12} /> WhatsApp
                      </a>
                    )}
                  </div>
                </div>
                <textarea
                  className="custom-input"
                  rows={5}
                  value={teluguText}
                  onChange={e => setTeluguText(e.target.value)}
                  style={{ fontFamily: 'inherit', lineHeight: 1.5, resize: 'vertical' }}
                />
              </div>
            </div>
          )}
        </div>
      ) : null}
    </Modal>
  );
}
