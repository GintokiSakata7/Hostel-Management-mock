import { PrismaClient } from '@prisma/client';
import { calculateStudentDueStatus, formatMonthLabel, toMonthString } from './billingHelper';
import { sendFeeReminderEmail, sendEmail } from './emailService';
import { readSettings, saveSettings } from './settingsService';
import {
  buildTeluguReminderContent,
  buildWhatsAppLink,
  generateTeluguVoiceNoteBuffer
} from './teluguReminderService';

const prisma = new PrismaClient();

let currentScheduledTime = '19:00';

/**
 * Generates the personalized Telugu reminder text, spoken Telugu script, WhatsApp deep links,
 * and email recipient preview for a single overdue student without dispatching yet.
 */
export async function getStudentReminderPreview(studentId: string): Promise<{
  success: boolean;
  message?: string;
  preview?: any;
}> {
  const student = await prisma.student.findUnique({
    where: { id: studentId },
    include: {
      beds: { include: { room: { include: { building: true } } } },
      fees: true
    }
  });

  if (!student) {
    return { success: false, message: 'Student not found' };
  }

  const settings = readSettings();
  const hostelName = settings.hostelName || 'VMR Hostel';
  const standardFee = settings.monthlyFee || 5500;
  const dueStatus = calculateStudentDueStatus(student, standardFee, new Date());

  if (dueStatus.pendingMonthsCount === 0) {
    return {
      success: false,
      message: `${dueStatus.studentName} has no pending dues! Next cycle fee is due on ${dueStatus.nextDueDate || dueStatus.dueDayLabel}.`
    };
  }

  const monthsList = dueStatus.pendingMonths.map(p => `${p.monthLabel} (₹${p.amount.toLocaleString('en-IN')})`);
  const totalAmt = dueStatus.totalPendingAmount;
  const { teluguText, spokenTeluguScript } = buildTeluguReminderContent({
    studentId: student.id,
    studentName: dueStatus.studentName,
    parentName: student.parentName,
    roomName: dueStatus.roomName,
    pendingMonthsCount: dueStatus.pendingMonthsCount,
    pendingMonthsList: monthsList,
    totalAmount: totalAmt,
    dueDayLabel: dueStatus.dueDayLabel,
    hostelName,
    upiId: settings.upiId
  });

  const parentEmail = (student as any).parentEmail?.trim() || null;
  const studentEmail = student.email?.trim() || null;
  const preferredEmail = parentEmail || studentEmail || process.env.EMAIL_FALLBACK_RECIPIENT || null;

  return {
    success: true,
    preview: {
      studentId: student.id,
      studentName: dueStatus.studentName,
      parentName: student.parentName || null,
      parentPhone: student.parentPhone || null,
      parentEmail,
      studentPhone: student.phone || null,
      studentEmail,
      preferredEmail,
      emailTargetType: parentEmail ? 'parent' : studentEmail ? 'student' : 'fallback',
      roomName: dueStatus.roomName,
      pendingMonthsCount: dueStatus.pendingMonthsCount,
      pendingMonthsList: monthsList,
      totalAmount: totalAmt,
      dueDayLabel: dueStatus.dueDayLabel,
      nextDueDate: dueStatus.nextDueDate,
      teluguText,
      spokenTeluguScript,
      voiceUrl: `/api/reminders/student/${student.id}/voice?t=${Date.now()}`,
      whatsappParentUrl: buildWhatsAppLink(student.parentPhone, teluguText),
      whatsappStudentUrl: buildWhatsAppLink(student.phone, teluguText)
    }
  };
}

/**
 * Generates (and returns) the Telugu MP3 voice note buffer for an overdue student.
 */
export async function generateStudentTeluguVoiceNote(studentId: string): Promise<{
  success: boolean;
  message?: string;
  buffer?: Buffer;
  fileName?: string;
  spokenTeluguScript?: string;
}> {
  const previewRes = await getStudentReminderPreview(studentId);
  if (!previewRes.success || !previewRes.preview) {
    return { success: false, message: previewRes.message || 'Unable to generate voice note' };
  }
  const { spokenTeluguScript, studentName, totalAmount } = previewRes.preview;
  const cacheKey = `${studentId}:${Math.round(Number(totalAmount) || 0)}:${spokenTeluguScript}`;
  const buffer = await generateTeluguVoiceNoteBuffer(spokenTeluguScript, cacheKey);
  const safeStudent = String(studentName || 'Student').replace(/[^a-zA-Z0-9_-]/g, '_');
  return {
    success: true,
    buffer,
    fileName: `Fee_Reminder_Telugu_${safeStudent}.mp3`,
    spokenTeluguScript
  };
}

/**
 * Manual batch dispatch: sends Telugu text + Telugu MP3 voice note emails to parents (or student fallback)
 * for all active students with overdue dues, plus sends the admin digest.
 */
export async function executeFeeReminderDispatch(): Promise<{
  month: string;
  monthLabel: string;
  totalPendingCount: number;
  totalPendingAmount: number;
  results: any[];
  summaryMessage: string;
}> {
  const currentMonthStr = toMonthString(new Date());
  const currentMonthName = formatMonthLabel(currentMonthStr);
  const settings = readSettings();
  const hostelName = settings.hostelName || 'VMR Hostel';
  const standardFee = settings.monthlyFee || 5500;

  console.log(`[Manual Fee Reminder]: Scanning active students for pending fee dues (${currentMonthName})...`);

  const activeStudents = await prisma.student.findMany({
    where: { status: 'Active' },
    include: {
      beds: { include: { room: { include: { building: true } } } },
      fees: true
    }
  });

  const studentStatuses = activeStudents.map(s => calculateStudentDueStatus(s, standardFee));
  const pendingStatuses = studentStatuses.filter(s => s.pendingMonthsCount > 0);
  const totalArrears = pendingStatuses.reduce((sum, s) => sum + s.totalPendingAmount, 0);

  const results: any[] = [];

  if (pendingStatuses.length === 0) {
    const msg = `✅ All students are fully up to date as of ${currentMonthName}. No parent reminders needed.`;
    return {
      month: currentMonthStr,
      monthLabel: currentMonthName,
      totalPendingCount: 0,
      totalPendingAmount: 0,
      results: [],
      summaryMessage: msg
    };
  }

  let summaryText = `<b>📢 MANUAL PARENT FEE REMINDER BATCH (${currentMonthName})</b>\n`;
  summaryText += `Found <b>${pendingStatuses.length}</b> student(s) with pending dues totaling <b>₹${totalArrears.toLocaleString('en-IN')}</b>.\n\n`;
  let htmlTableRows = '';
  let sentCount = 0;

  const studentById = new Map(activeStudents.map(s => [s.id, s]));

  for (let i = 0; i < pendingStatuses.length; i++) {
    const s = pendingStatuses[i];
    const fullStudent = studentById.get(s.studentId);
    const monthsList = s.pendingMonths.map(p => `${p.monthLabel} (₹${p.amount.toLocaleString('en-IN')})`);

    const { teluguText, spokenTeluguScript } = buildTeluguReminderContent({
      studentId: s.studentId,
      studentName: s.studentName,
      parentName: fullStudent?.parentName,
      roomName: s.roomName,
      pendingMonthsCount: s.pendingMonthsCount,
      pendingMonthsList: monthsList,
      totalAmount: s.totalPendingAmount,
      dueDayLabel: s.dueDayLabel,
      hostelName,
      upiId: settings.upiId
    });

    const parentEmail = (fullStudent as any)?.parentEmail?.trim() || null;
    const studentEmail = s.email?.trim() || null;
    const emailTo = parentEmail || studentEmail || process.env.EMAIL_FALLBACK_RECIPIENT || undefined;

    let emailStatus = 'SKIPPED';
    let voiceAttached = false;
    if (emailTo) {
      let voiceAttachment: { filename: string; content: Buffer } | undefined;
      try {
        const cacheKey = `${s.studentId}:${Math.round(Number(s.totalPendingAmount) || 0)}:${spokenTeluguScript}`;
        const voiceBuffer = await generateTeluguVoiceNoteBuffer(spokenTeluguScript, cacheKey);
        const safeName = s.studentName.replace(/[^a-zA-Z0-9_-]/g, '_');
        voiceAttachment = { filename: `Fee_Reminder_Telugu_${safeName}.mp3`, content: voiceBuffer };
        voiceAttached = true;
      } catch (ttsErr: any) {
        console.warn(`[Telugu TTS Warning] for ${s.studentName}:`, ttsErr.message);
      }

      const emailRes = await sendFeeReminderEmail(
        emailTo,
        s.studentName,
        s.totalPendingAmount,
        s.nextDueDate || s.dueDayLabel,
        s.pendingMonthsCount,
        monthsList,
        hostelName,
        {
          teluguText,
          parentName: fullStudent?.parentName,
          upiId: settings.upiId,
          voiceAttachment
        }
      );
      emailStatus = emailRes.success ? 'SENT' : 'FAILED';
      if (emailRes.success) sentCount++;
    }

    results.push({
      studentId: s.studentId,
      studentName: s.studentName,
      parentName: fullStudent?.parentName || null,
      parentPhone: fullStudent?.parentPhone || null,
      phone: s.phone || 'N/A',
      roomName: s.roomName,
      pendingMonthsCount: s.pendingMonthsCount,
      pendingMonthsList: monthsList,
      totalAmount: s.totalPendingAmount,
      dueDayLabel: s.dueDayLabel,
      nextDueDate: s.nextDueDate,
      emailStatus,
      emailRecipient: emailTo || null,
      emailTargetType: parentEmail ? 'parent' : studentEmail ? 'student' : 'none',
      voiceAttached,
      teluguText,
      whatsappParentUrl: buildWhatsAppLink(fullStudent?.parentPhone, teluguText)
    });

    const monthStrSummary = monthsList.join(', ');
    summaryText += `${i + 1}. 👤 <b>${s.studentName}</b> (Parent: ${fullStudent?.parentPhone || 'N/A'})\n` +
                   `   Room: ${s.roomName} | Overdue: ${s.pendingMonthsCount} Month(s)\n` +
                   `   Total Dues: <b>₹${s.totalPendingAmount.toLocaleString('en-IN')}</b> | Email: ${emailStatus}\n\n`;

    htmlTableRows += `
      <tr>
        <td style="padding: 10px; border-bottom: 1px solid #eee;"><strong>${s.studentName}</strong><br><small style="color: #666;">Parent: ${fullStudent?.parentPhone || 'N/A'}</small></td>
        <td style="padding: 10px; border-bottom: 1px solid #eee;">${s.roomName}</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee;">${s.pendingMonthsCount} Month(s)<br><small style="color: #666;">${monthStrSummary}</small></td>
        <td style="padding: 10px; border-bottom: 1px solid #eee; font-weight: bold; color: #d32f2f;">₹${s.totalPendingAmount.toLocaleString('en-IN')}</td>
        <td style="padding: 10px; border-bottom: 1px solid #eee;">${emailStatus}</td>
      </tr>
    `;
  }

  const adminEmail = process.env.EMAIL_ADDRESS || 'rishichepuri764@gmail.com';
  const htmlSummary = `
    <div style="font-family: Arial, sans-serif; max-width: 800px; margin: 0 auto; color: #333;">
      <h2 style="color: #2c3e50;">📢 Manual Parent Fee Reminder Batch (${currentMonthName})</h2>
      <p style="font-size: 16px;">Dispatched Telugu text &amp; voice note reminders for <strong>${sentCount}/${pendingStatuses.length}</strong> overdue resident(s), totaling <strong style="color: #d32f2f;">₹${totalArrears.toLocaleString('en-IN')}</strong>.</p>
      <div style="overflow-x: auto;">
        <table style="width: 100%; border-collapse: collapse; margin-top: 20px; text-align: left; min-width: 500px;">
          <thead>
            <tr style="background-color: #f8f9fa;">
              <th style="padding: 12px 10px; border-bottom: 2px solid #dee2e6;">Student</th>
              <th style="padding: 12px 10px; border-bottom: 2px solid #dee2e6;">Room</th>
              <th style="padding: 12px 10px; border-bottom: 2px solid #dee2e6;">Overdue</th>
              <th style="padding: 12px 10px; border-bottom: 2px solid #dee2e6;">Total Dues</th>
              <th style="padding: 12px 10px; border-bottom: 2px solid #dee2e6;">Email Status</th>
            </tr>
          </thead>
          <tbody>
            ${htmlTableRows}
          </tbody>
        </table>
      </div>
    </div>
  `;

  await sendEmail(
    adminEmail,
    `Parent Fee Reminders Summary - ${currentMonthName}`,
    summaryText.replace(/<b>|<\/b>/g, ''),
    htmlSummary
  );

  return {
    month: currentMonthStr,
    monthLabel: currentMonthName,
    totalPendingCount: pendingStatuses.length,
    totalPendingAmount: totalArrears,
    results,
    summaryMessage: `Sent Telugu text + voice note emails for ${sentCount} of ${pendingStatuses.length} overdue student(s) (₹${totalArrears.toLocaleString('en-IN')} total).`
  };
}

/**
 * Manual single-student / parent reminder dispatch: sends Telugu text + Telugu MP3 voice note via Email.
 */
export async function executeSingleStudentReminder(
  studentId: string,
  options?: { target?: 'parent' | 'student'; customText?: string; recipientEmail?: string; includeVoice?: boolean }
): Promise<{
  success: boolean;
  message: string;
  result?: any;
}> {
  const previewRes = await getStudentReminderPreview(studentId);
  if (!previewRes.success || !previewRes.preview) {
    return {
      success: false,
      message: previewRes.message || 'Unable to build reminder for student'
    };
  }

  const p = previewRes.preview;
  const settings = readSettings();
  const hostelName = settings.hostelName || 'VMR Hostel';
  const finalTeluguText = options?.customText?.trim() || p.teluguText;
  const target = options?.target;
  const emailTo = options?.recipientEmail?.trim()
    || (target === 'student' ? p.studentEmail : target === 'parent' ? p.parentEmail : p.preferredEmail);

  if (!emailTo) {
    const targetLabel = target === 'parent' ? 'parent email' : target === 'student' ? 'student email' : 'parent or student email';
    return {
      success: false,
      message: `No ${targetLabel} found for ${p.studentName}.`,
      result: {
        ...p,
        teluguText: finalTeluguText,
        emailStatus: 'SKIPPED',
        voiceAttached: false
      }
    };
  }

  const shouldAttachVoice = options?.includeVoice !== false;
  let voiceAttachment: { filename: string; content: Buffer } | undefined;
  let voiceError: string | undefined;

  if (shouldAttachVoice) {
    try {
      const voiceRes = await generateStudentTeluguVoiceNote(studentId);
      if (voiceRes.success && voiceRes.buffer && voiceRes.fileName) {
        voiceAttachment = { filename: voiceRes.fileName, content: voiceRes.buffer };
      }
    } catch (err: any) {
      voiceError = err.message;
      console.warn(`[Telugu Voice Note Warning] for ${p.studentName}:`, err.message);
    }
  }

  const emailRes = await sendFeeReminderEmail(
    emailTo,
    p.studentName,
    p.totalAmount,
    p.nextDueDate || p.dueDayLabel,
    p.pendingMonthsCount,
    p.pendingMonthsList,
    hostelName,
    {
      teluguText: finalTeluguText,
      parentName: p.parentName,
      upiId: settings.upiId,
      voiceAttachment
    }
  );

  const result = {
    ...p,
    teluguText: finalTeluguText,
    whatsappParentUrl: buildWhatsAppLink(p.parentPhone, finalTeluguText),
    whatsappStudentUrl: buildWhatsAppLink(p.studentPhone, finalTeluguText),
    emailStatus: emailRes.success ? 'SENT' : 'FAILED',
    emailRecipient: emailTo,
    emailError: emailRes.error || undefined,
    voiceAttached: Boolean(voiceAttachment),
    voiceError
  };

  if (!emailRes.success) {
    return {
      success: false,
      message: `Failed to send reminder email to ${emailTo}: ${emailRes.error || 'Mail delivery failed'}`,
      result
    };
  }

  return {
    success: true,
    message: `Telugu fee reminder${voiceAttachment ? ' & voice note (.mp3)' : ''} emailed to ${emailTo}`,
    result
  };
}

/**
 * Manual-only status metadata (automatic node-cron disabled by design).
 */
export function getReminderScheduleSettings() {
  const settings = readSettings();
  return {
    mode: 'manual',
    reminderTime: settings.reminderTime || currentScheduledTime,
    cronExpr: null,
    timezone: 'Asia/Kolkata',
    active: false
  };
}

export async function updateReminderScheduleTime(timeStr: string) {
  const match = timeStr.match(/^([0-1]?[0-9]|2[0-3]):([0-5][0-9])$/);
  if (!match) {
    throw new Error('Invalid time format. Expected HH:MM (24-hour format)');
  }
  currentScheduledTime = timeStr;
  await saveSettings(prisma, { reminderTime: timeStr });
  return getReminderScheduleSettings();
}

export async function initReminderScheduler() {
  console.log('[Fee Reminder Service]: Manual parent reminders active (Telugu text + MP3 voice note). Background cron disabled.');
}
