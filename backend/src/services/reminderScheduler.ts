import cron, { ScheduledTask } from 'node-cron';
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
let activeCronTask: ScheduledTask | null = null;
let activeCronExpr: string | null = null;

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

  const ownerSummaryRows: OwnerDueRow[] = [];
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

    ownerSummaryRows.push({
      studentName: s.studentName,
      studentPhone: s.phone || 'N/A',
      parentPhone: fullStudent?.parentPhone || 'N/A',
      roomName: s.roomName,
      pendingMonthsCount: s.pendingMonthsCount,
      monthsList,
      totalPendingAmount: s.totalPendingAmount,
      emailStatus
    });
  }

  const adminEmail = (settings.hostelEmail || process.env.EMAIL_ADDRESS || '').trim();
  const { textSummary, htmlSummary } = buildOwnerDueListEmail({
    title: `Manual Parent Fee Reminder Batch (${currentMonthName})`,
    introHtml: `Dispatched Telugu text &amp; voice note reminders for <strong>${sentCount}/${pendingStatuses.length}</strong> overdue resident(s), totaling <strong style="color: #d32f2f;">₹${totalArrears.toLocaleString('en-IN')}</strong>.`,
    summaryHeader: `MANUAL PARENT FEE REMINDER BATCH (${currentMonthName}): ${pendingStatuses.length} student(s), ₹${totalArrears.toLocaleString('en-IN')}`,
    rows: ownerSummaryRows
  });

  if (adminEmail) {
    await sendEmail(
      adminEmail,
      `Parent Fee Reminders Summary - ${currentMonthName}`,
      textSummary,
      htmlSummary
    );
  } else {
    console.warn('[Manual Fee Reminder]: No owner email configured (set Hostel Email in Settings or EMAIL_ADDRESS env var).');
  }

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

interface OwnerDueRow {
  studentName: string;
  studentPhone?: string;
  parentPhone?: string;
  roomName: string;
  pendingMonthsCount: number;
  monthsList: string[];
  totalPendingAmount: number;
  emailStatus: string;
}

function escapeHtml(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildOwnerDueListEmail(params: {
  title: string;
  introHtml: string;
  summaryHeader: string;
  rows: OwnerDueRow[];
}) {
  const { title, introHtml, summaryHeader, rows } = params;
  const htmlTableRows = rows
    .map((r) => {
      const monthStr = r.monthsList.join(', ');
      return `
        <tr>
          <td style="padding: 10px; border-bottom: 1px solid #eee;">
            <strong>${escapeHtml(r.studentName)}</strong><br>
            <small style="color: #666;">Student: ${escapeHtml(r.studentPhone || 'N/A')} · Parent: ${escapeHtml(r.parentPhone || 'N/A')}</small>
          </td>
          <td style="padding: 10px; border-bottom: 1px solid #eee;">${escapeHtml(r.roomName)}</td>
          <td style="padding: 10px; border-bottom: 1px solid #eee;">${r.pendingMonthsCount} Month(s)<br><small style="color: #666;">${escapeHtml(monthStr)}</small></td>
          <td style="padding: 10px; border-bottom: 1px solid #eee; font-weight: bold; color: #d32f2f;">₹${r.totalPendingAmount.toLocaleString('en-IN')}</td>
          <td style="padding: 10px; border-bottom: 1px solid #eee;">${escapeHtml(r.emailStatus)}</td>
        </tr>
      `;
    })
    .join('');

  const textSummary = [
    summaryHeader,
    '',
    ...rows.map((r, i) =>
      `${i + 1}. ${r.studentName} (Room: ${r.roomName}) | Parent: ${r.parentPhone || 'N/A'} | Overdue: ${r.pendingMonthsCount} Month(s) | ₹${r.totalPendingAmount.toLocaleString('en-IN')} | Email: ${r.emailStatus}`
    )
  ].join('\n');

  const htmlSummary = `
    <div style="font-family: Arial, sans-serif; max-width: 820px; margin: 0 auto; color: #333;">
      <h2 style="color: #2c3e50;">📢 ${escapeHtml(title)}</h2>
      <p style="font-size: 15px; line-height: 1.5;">${introHtml}</p>
      <div style="overflow-x: auto;">
        <table style="width: 100%; border-collapse: collapse; margin-top: 16px; text-align: left; min-width: 520px;">
          <thead>
            <tr style="background-color: #f8f9fa;">
              <th style="padding: 12px 10px; border-bottom: 2px solid #dee2e6;">Student / Contact</th>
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

  return { textSummary, htmlSummary };
}

export interface ScheduledCronDispatchDeps {
  prismaClient?: Pick<PrismaClient, 'student'>;
  getSettings?: typeof readSettings;
  sendStudentEmailFn?: typeof sendFeeReminderEmail;
  sendOwnerEmailFn?: typeof sendEmail;
  now?: Date;
}

/**
 * Scheduled cron dispatch:
 * - Always compiles and emails the full daily due list to the hostel owner (Hostel Email or EMAIL_ADDRESS),
 *   even if the automated student email cron toggle is turned OFF.
 * - Automatically emails overdue students (to student.email, English reminder) only when dailyCronEnabled !== false.
 * - Parent messages (Telugu text + MP3 voice note + WhatsApp) remain manual-only.
 */
export async function executeScheduledStudentCronDispatch(
  deps?: ScheduledCronDispatchDeps
): Promise<{
  totalPendingCount: number;
  studentEmailsSent: number;
  ownerEmailSent: boolean;
}> {
  const db = deps?.prismaClient || prisma;
  const settings = (deps?.getSettings || readSettings)();
  const sendStudentEmailFn = deps?.sendStudentEmailFn || sendFeeReminderEmail;
  const sendOwnerEmailFn = deps?.sendOwnerEmailFn || sendEmail;
  const now = deps?.now || new Date();

  const sendStudentEmails = settings.dailyCronEnabled !== false;
  const currentMonthStr = toMonthString(now);
  const currentMonthName = formatMonthLabel(currentMonthStr);
  const hostelName = settings.hostelName || 'VMR Hostel';
  const standardFee = settings.monthlyFee || 5500;

  console.log(
    `[Cron Fee Reminder]: Scanning active students for pending dues (${currentMonthName})... ` +
    `[Student emails: ${sendStudentEmails ? 'ON' : 'OFF (owner due list only)'}]`
  );

  const activeStudents = await db.student.findMany({
    where: { status: 'Active' },
    include: {
      beds: { include: { room: { include: { building: true } } } },
      fees: true
    }
  });

  const studentStatuses = activeStudents.map(s => calculateStudentDueStatus(s, standardFee, now));
  const pendingStatuses = studentStatuses.filter(s => s.pendingMonthsCount > 0);
  const totalArrears = pendingStatuses.reduce((sum, s) => sum + s.totalPendingAmount, 0);

  if (pendingStatuses.length === 0) {
    console.log(`[Cron Fee Reminder]: All students up to date as of ${currentMonthName}.`);
    return { totalPendingCount: 0, studentEmailsSent: 0, ownerEmailSent: false };
  }

  const studentById = new Map(activeStudents.map(s => [s.id, s]));
  const ownerRows: OwnerDueRow[] = [];
  let studentEmailsSent = 0;

  for (const s of pendingStatuses) {
    const fullStudent = studentById.get(s.studentId);
    const monthsList = s.pendingMonths.map(p => `${p.monthLabel} (₹${p.amount.toLocaleString('en-IN')})`);
    const studentEmail = s.email?.trim() || null;

    let emailStatus = sendStudentEmails ? 'NO STUDENT EMAIL' : 'SKIPPED (CRON OFF)';
    if (sendStudentEmails && studentEmail) {
      const emailRes = await sendStudentEmailFn(
        studentEmail,
        s.studentName,
        s.totalPendingAmount,
        s.nextDueDate || s.dueDayLabel,
        s.pendingMonthsCount,
        monthsList,
        hostelName,
        { upiId: settings.upiId }
      );
      emailStatus = emailRes.success ? 'SENT (STUDENT)' : 'FAILED';
      if (emailRes.success) studentEmailsSent++;
    }

    ownerRows.push({
      studentName: s.studentName,
      studentPhone: s.phone || 'N/A',
      parentPhone: fullStudent?.parentPhone || 'N/A',
      roomName: s.roomName,
      pendingMonthsCount: s.pendingMonthsCount,
      monthsList,
      totalPendingAmount: s.totalPendingAmount,
      emailStatus
    });
  }

  const ownerEmail = (settings.hostelEmail || process.env.EMAIL_ADDRESS || '').trim();
  let ownerEmailSent = false;

  if (ownerEmail) {
    const studentNoticeHtml = sendStudentEmails
      ? `Student reminders sent: <strong>${studentEmailsSent}/${pendingStatuses.length}</strong>.`
      : `Daily Student Email Cron is <strong>OFF</strong> (student emails skipped; owner due list remains active).`;
    const studentSummaryText = sendStudentEmails
      ? `Student emails sent: ${studentEmailsSent}`
      : 'Student emails: OFF (owner due list only)';

    const { textSummary, htmlSummary } = buildOwnerDueListEmail({
      title: `Daily Fee Due List (${currentMonthName})`,
      introHtml: `<strong>${pendingStatuses.length}</strong> resident(s) currently have pending dues totaling <strong style="color: #d32f2f;">₹${totalArrears.toLocaleString('en-IN')}</strong>. ${studentNoticeHtml} <em>(Parent Telugu + voice reminders remain manual.)</em>`,
      summaryHeader: `DAILY FEE DUE LIST (${currentMonthName}): ${pendingStatuses.length} student(s) owing ₹${totalArrears.toLocaleString('en-IN')} | ${studentSummaryText}`,
      rows: ownerRows
    });

    const ownerRes = await sendOwnerEmailFn(
      ownerEmail,
      `${hostelName} Daily Due List (${pendingStatuses.length} Students · ₹${totalArrears.toLocaleString('en-IN')})`,
      textSummary,
      htmlSummary
    );
    ownerEmailSent = ownerRes.success;
    if (!ownerRes.success) {
      console.warn('[Cron Fee Reminder]: Failed to send owner due list:', ownerRes.error);
    }
  } else {
    console.warn('[Cron Fee Reminder]: No owner email configured (set Hostel Email in Settings or EMAIL_ADDRESS env var).');
  }

  console.log(`[Cron Fee Reminder]: Finished. Students notified: ${studentEmailsSent}/${pendingStatuses.length}. Owner due list sent: ${ownerEmailSent}`);
  return { totalPendingCount: pendingStatuses.length, studentEmailsSent, ownerEmailSent };
}

function timeToCronExpr(timeStr: string): string {
  const match = timeStr.match(/^([0-1]?[0-9]|2[0-3]):([0-5][0-9])$/);
  if (!match) return '0 19 * * *';
  return `${Number(match[2])} ${Number(match[1])} * * *`;
}

function stopCronJob() {
  if (activeCronTask) {
    activeCronTask.stop();
    activeCronTask = null;
  }
}

function scheduleCronJob(cronExpr: string) {
  const timezone = process.env.REMINDER_TIMEZONE || 'Asia/Kolkata';
  stopCronJob();
  if (!cron.validate(cronExpr)) {
    console.warn(`[Fee Reminder Cron]: Invalid cron expression "${cronExpr}", falling back to "0 19 * * *".`);
    cronExpr = '0 19 * * *';
  }
  activeCronExpr = cronExpr;
  activeCronTask = cron.schedule(
    cronExpr,
    () => {
      executeScheduledStudentCronDispatch().catch((err) => {
        console.error('[Cron Fee Reminder Error]:', err);
      });
    },
    { timezone }
  );
  const studentModeLabel = readSettings().dailyCronEnabled !== false
    ? 'student + owner due-list'
    : 'owner due-list only (student emails OFF)';
  console.log(`[Fee Reminder Cron]: Scheduled ${studentModeLabel} cron (${cronExpr} ${timezone}). Parent Telugu/voice reminders remain manual.`);
}

/**
 * Reminder scheduler status metadata:
 * Owner daily due list always runs on schedule;
 * Student automated emails follow `dailyCronEnabled`;
 * Parent reminders (Telugu text + MP3 voice note + WhatsApp) are manual-only.
 */
export function getReminderScheduleSettings() {
  const settings = readSettings();
  const dailyCronEnabled = settings.dailyCronEnabled !== false;
  return {
    mode: 'student-cron-parent-manual',
    reminderTime: settings.reminderTime || currentScheduledTime,
    cronExpr: activeCronExpr,
    timezone: process.env.REMINDER_TIMEZONE || 'Asia/Kolkata',
    dailyCronEnabled,
    ownerDailyListActive: Boolean(activeCronTask),
    active: Boolean(activeCronTask)
  };
}

function resolveCronExprForSettings(configuredTime: string): string {
  const envCron = process.env.REMINDER_CRON_SCHEDULE?.trim();
  return configuredTime !== '19:00'
    ? timeToCronExpr(configuredTime)
    : envCron && cron.validate(envCron)
      ? envCron
      : timeToCronExpr(configuredTime);
}

export async function setReminderCronEnabled(enabled: boolean, timeStr?: string) {
  const settings = readSettings();
  const targetTime = timeStr && /^([0-1]?[0-9]|2[0-3]):([0-5][0-9])$/.test(timeStr)
    ? timeStr
    : settings.reminderTime || currentScheduledTime;
  currentScheduledTime = targetTime;
  await saveSettings(prisma, { dailyCronEnabled: enabled, reminderTime: targetTime });
  const desiredExpr = resolveCronExprForSettings(targetTime);
  if (!activeCronTask || activeCronExpr !== desiredExpr) {
    scheduleCronJob(desiredExpr);
  } else {
    console.log(
      `[Fee Reminder Cron]: Student daily emails turned ${enabled ? 'ON' : 'OFF'} by admin. Owner daily due list stays scheduled (${desiredExpr}).`
    );
  }
  return getReminderScheduleSettings();
}

export async function updateReminderScheduleTime(timeStr: string) {
  const match = timeStr.match(/^([0-1]?[0-9]|2[0-3]):([0-5][0-9])$/);
  if (!match) {
    throw new Error('Invalid time format. Expected HH:MM (24-hour format)');
  }
  currentScheduledTime = timeStr;
  const updated = await saveSettings(prisma, { reminderTime: timeStr });
  scheduleCronJob(timeToCronExpr(timeStr));
  if (updated.dailyCronEnabled === false) {
    console.log(`[Fee Reminder Cron]: Updated owner due-list cron to ${timeStr} while student daily emails remain OFF.`);
  }
  return getReminderScheduleSettings();
}

export async function initReminderScheduler() {
  const settings = readSettings();
  const configuredTime = settings.reminderTime || '19:00';
  currentScheduledTime = configuredTime;
  const cronExpr = resolveCronExprForSettings(configuredTime);
  scheduleCronJob(cronExpr);
}
