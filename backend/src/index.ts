import dotenv from 'dotenv';
dotenv.config({ override: true });
import dns from 'dns';
try {
  dns.setDefaultResultOrder('ipv4first');
} catch (e) {
  // Ignore in environments where setDefaultResultOrder is unavailable
}

process.on('uncaughtException', (err) => {
  console.error('[Process] Uncaught Exception:', err);
});
process.on('unhandledRejection', (reason, promise) => {
  console.error('[Process] Unhandled Rejection at:', promise, 'reason:', reason);
});
import express from 'express';
import cors from 'cors';
import crypto from 'crypto';
import { PrismaClient } from '@prisma/client';
import {
  initReminderScheduler,
  executeFeeReminderDispatch,
  executeSingleStudentReminder,
  getStudentReminderPreview,
  generateStudentTeluguVoiceNote,
  getReminderScheduleSettings,
  setReminderCronEnabled,
  updateReminderScheduleTime
} from './services/reminderScheduler';
import { calculateStudentDueStatus, getStudentMonthFeeStatus, computeStudentBillingLedger, computeStudentFeePeriods, getMonthlyFeeForMonth, resolveInitialLedgerSnapshot, getOrdinal, formatMonthLabel, getCycleForMonth, toMonthString, addMonths } from './services/billingHelper';
import { generateFeeReceiptPDFBuffer, generateExitSettlementPDFBuffer } from './services/pdfService';
import { sendPaymentReceiptEmail, sendEmail } from './services/emailService';
import { createFinanceRouter } from './routes/financeRoutes';
import { initSettings, readSettings, saveSettings } from './services/settingsService';
import {
  buildS3ObjectKey,
  deleteKeysFromS3,
  getBufferFromS3,
  getS3BucketName,
  uploadBufferToS3
} from './services/s3StorageService';
import {
  checkRateLimit,
  createSessionToken,
  extractTokenFromRequest,
  hashPassword,
  issuePasswordChangeOtp,
  issueScopedOtp,
  maskEmail,
  SESSION_COOKIE_NAME,
  verifyPassword,
  verifyPasswordChangeOtp,
  verifyScopedOtp,
  verifySessionToken
} from './services/authService';

const app = express();
app.set('trust proxy', 1);
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

const prisma = new PrismaClient();

function parseExitSettlement(raw?: string | null) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function generateNextReceiptNo(db: any, storageMonth: string): Promise<string> {
  const prefix = storageMonth.substring(2, 4) + storageMonth.substring(5, 7);
  const lastFee = await db.fee.findFirst({
    where: { receiptNo: { startsWith: prefix } },
    orderBy: { receiptNo: 'desc' }
  });
  let nextNum = 1;
  if (lastFee && lastFee.receiptNo) {
    const parts = String(lastFee.receiptNo).split('-');
    if (parts.length === 2 && !isNaN(parseInt(parts[1], 10))) {
      nextNum = parseInt(parts[1], 10) + 1;
    }
  }
  return `${prefix}-${nextNum.toString().padStart(3, '0')}`;
}

// Enforce admin authentication on all /api/* endpoints except explicit public gates
const PUBLIC_API_ROUTES = new Set([
  'GET:/health',
  'GET:/public/branding',
  'POST:/admin/verify-password',
  'POST:/admin/logout',
  'POST:/admin/forgot-password/send-otp',
  'POST:/admin/forgot-password/reset'
]);

app.use('/api', (req, res, next) => {
  if (req.method === 'OPTIONS') return next();
  const routeKey = `${req.method.toUpperCase()}:${req.path}`;
  if (PUBLIC_API_ROUTES.has(routeKey)) {
    return next();
  }
  const token = extractTokenFromRequest(req);
  const session = verifySessionToken(token);
  if (!session) {
    return res.status(401).json({ success: false, error: 'Authentication required' });
  }
  (req as any).adminSession = session;
  return next();
});

const financeRouter = createFinanceRouter(prisma);
const invalidateFinanceCache = () => (financeRouter as any).invalidateCache?.();
app.use('/api/finance', financeRouter);

// Health check endpoints for Render & monitoring
app.get('/', (_req, res) => {
  res.json({ success: true, message: 'Majin Hostel Backend API is live & running' });
});

app.get(['/health', '/api/health'], async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({
      status: 'ok',
      db: 'connected',
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString()
    });
  } catch (err: any) {
    res.status(503).json({
      status: 'error',
      db: 'disconnected',
      error: err?.message || 'Database check failed',
      timestamp: new Date().toISOString()
    });
  }
});

const ALLOWED_BUCKET_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf'
]);

function inferMimeType(fileName: string, explicitMime?: string): string | null {
  const normalizedExplicit = explicitMime ? explicitMime.toLowerCase().trim() : '';
  if (normalizedExplicit === 'image/jpg') return 'image/jpeg';
  if (normalizedExplicit && ALLOWED_BUCKET_MIME_TYPES.has(normalizedExplicit)) {
    return normalizedExplicit;
  }
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return null;
}

function extractBucketObjectId(url?: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  const match = url.match(/^\/api\/buckets\/(?:students|aadhar)\/([a-zA-Z0-9-]+)/);
  return match ? match[1] : null;
}

async function linkStudentStorageObjects(studentId: string, urls: Array<string | null | undefined>) {
  const ids = urls.map(extractBucketObjectId).filter((id): id is string => Boolean(id));
  if (ids.length === 0) return;
  await prisma.storageObject.updateMany({
    where: { id: { in: ids } },
    data: { studentId }
  });
}

async function deleteStorageObjectsWhere(where: any): Promise<{ count: number; freedBytes: number }> {
  const rows = await prisma.storageObject.findMany({
    where,
    select: { id: true, s3Bucket: true, s3Key: true, sizeBytes: true }
  });
  if (rows.length === 0) return { count: 0, freedBytes: 0 };

  const keysByBucket = new Map<string, string[]>();
  let freedBytes = 0;
  for (const row of rows) {
    freedBytes += row.sizeBytes || 0;
    if (row.s3Bucket && row.s3Key) {
      const list = keysByBucket.get(row.s3Bucket) || [];
      list.push(row.s3Key);
      keysByBucket.set(row.s3Bucket, list);
    }
  }

  for (const [s3Bucket, keys] of keysByBucket.entries()) {
    await deleteKeysFromS3(s3Bucket, keys);
  }

  const del = await prisma.storageObject.deleteMany({
    where: { id: { in: rows.map(r => r.id) } }
  });
  return { count: del.count, freedBytes };
}

// Neon S3 Bucket upload endpoint for student photos, Aadhaar & ID documents
app.post('/api/upload', express.json({ limit: '20mb' }), async (req: any, res: any) => {
  try {
    const { fileName, fileData, bucket, docType, studentId } = req.body;
    if (!fileName || !fileData) {
      return res.status(400).json({ error: 'fileName and fileData are required' });
    }

    const matches = String(fileData).match(/^data:([A-Za-z0-9-+.\/]+);base64,(.+)$/);
    let buffer: Buffer;
    let parsedMime: string | undefined;
    if (matches && matches.length === 3) {
      parsedMime = matches[1];
      buffer = Buffer.from(matches[2], 'base64');
    } else {
      buffer = Buffer.from(String(fileData), 'base64');
    }

    const safeName = `${Date.now()}_${String(fileName).replace(/[^a-zA-Z0-9._-]/g, '_')}`;
    const mimeType = inferMimeType(safeName, parsedMime);
    if (!mimeType) {
      return res.status(400).json({ error: 'Unsupported file type. Only JPG, PNG, WebP, GIF, and PDF are allowed.' });
    }
    const normalizedBucket = bucket === 'aadhar' || docType === 'aadhar' ? 'aadhar' : 'students';
    const normalizedDocType = docType || (normalizedBucket === 'aadhar' ? 'aadhar' : 'student_id');

    const objectId = crypto.randomUUID();
    const s3Bucket = getS3BucketName(normalizedBucket);
    const s3Key = buildS3ObjectKey(normalizedDocType, objectId, safeName);

    await uploadBufferToS3({
      bucketName: s3Bucket,
      key: s3Key,
      body: buffer,
      contentType: mimeType
    });

    const obj = await prisma.storageObject.create({
      data: {
        id: objectId,
        bucket: normalizedBucket,
        docType: normalizedDocType,
        s3Bucket,
        s3Key,
        studentId: studentId || null,
        fileName: safeName,
        mimeType,
        sizeBytes: buffer.length,
        data: null
      }
    });

    const url = `/api/buckets/${normalizedBucket}/${obj.id}/${encodeURIComponent(safeName)}`;
    console.log(`[Neon S3 Bucket:${s3Bucket}]: Stored ${s3Key} (${buffer.length} bytes) -> ${url}`);
    res.json({
      id: obj.id,
      bucket: obj.bucket,
      docType: obj.docType,
      s3Bucket: obj.s3Bucket,
      s3Key: obj.s3Key,
      fileName: obj.fileName,
      mimeType: obj.mimeType,
      sizeBytes: obj.sizeBytes,
      url
    });
  } catch (err: any) {
    console.error('Neon S3 bucket upload error:', err);
    res.status(500).json({ error: err.message || 'File upload failed' });
  }
});

// Neon PostgreSQL Bucket stats (students, aadhar, receipts, deactivated/orphaned)
app.get('/api/buckets/stats', async (_req, res) => {
  try {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const [studentsAgg, aadharAgg, receiptsRaw, deactivatedAgg, orphanAgg] = await Promise.all([
      prisma.storageObject.aggregate({
        where: { bucket: 'students' },
        _count: { id: true },
        _sum: { sizeBytes: true }
      }),
      prisma.storageObject.aggregate({
        where: { bucket: 'aadhar' },
        _count: { id: true },
        _sum: { sizeBytes: true }
      }),
      prisma.$queryRaw<Array<{ count: number; bytes: bigint }>>`
        SELECT COUNT(*)::int AS count, COALESCE(SUM(octet_length("pdfData")), 0)::bigint AS bytes FROM "Receipt"
      `,
      prisma.storageObject.aggregate({
        where: { student: { status: 'Deactivated' } },
        _count: { id: true },
        _sum: { sizeBytes: true }
      }),
      prisma.storageObject.aggregate({
        where: { studentId: null, createdAt: { lt: oneHourAgo } },
        _count: { id: true },
        _sum: { sizeBytes: true }
      })
    ]);

    const receiptsCount = Number(receiptsRaw?.[0]?.count || 0);
    const receiptsBytes = Number(receiptsRaw?.[0]?.bytes || 0);
    const studentsCount = studentsAgg._count.id || 0;
    const studentsBytes = studentsAgg._sum.sizeBytes || 0;
    const aadharCount = aadharAgg._count.id || 0;
    const aadharBytes = aadharAgg._sum.sizeBytes || 0;
    const deactivatedCount = (deactivatedAgg._count.id || 0) + (orphanAgg._count.id || 0);
    const deactivatedBytes = (deactivatedAgg._sum.sizeBytes || 0) + (orphanAgg._sum.sizeBytes || 0);

    res.json({
      buckets: {
        students: { count: studentsCount, sizeBytes: studentsBytes },
        aadhar: { count: aadharCount, sizeBytes: aadharBytes },
        receipts: { count: receiptsCount, sizeBytes: receiptsBytes },
        deactivated: { count: deactivatedCount, sizeBytes: deactivatedBytes }
      },
      totalFiles: studentsCount + aadharCount + receiptsCount,
      totalBytes: studentsBytes + aadharBytes + receiptsBytes
    });
  } catch (err: any) {
    console.error('Failed to get bucket stats:', err);
    res.status(500).json({ error: err.message || 'Failed to get storage bucket stats' });
  }
});

// Stream object from Neon S3 Bucket (with legacy Postgres Bytes fallback)
app.get(['/api/buckets/:bucket/:id', '/api/buckets/:bucket/:id/:fileName'], async (req, res) => {
  try {
    const bucket = String(req.params.bucket);
    const id = String(req.params.id);
    const obj = await prisma.storageObject.findFirst({
      where: { id, bucket }
    });
    if (!obj) {
      return res.status(404).json({ error: 'File not found in bucket' });
    }

    let fileBuffer: Buffer;
    if (obj.s3Bucket && obj.s3Key) {
      fileBuffer = await getBufferFromS3(obj.s3Bucket, obj.s3Key);
    } else if (obj.data) {
      fileBuffer = Buffer.from(obj.data);
    } else {
      return res.status(404).json({ error: 'File payload missing from bucket' });
    }

    const safeFileName = String(obj.fileName || 'file').replace(/[^a-zA-Z0-9._-]/g, '_');
    const isAllowedMime = ALLOWED_BUCKET_MIME_TYPES.has(String(obj.mimeType || '').toLowerCase());
    const contentType = isAllowedMime ? obj.mimeType : 'application/octet-stream';
    const disposition = isAllowedMime ? 'inline' : 'attachment';

    res.setHeader('Content-Type', contentType);
    res.setHeader('Content-Disposition', `${disposition}; filename="${safeFileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.status(200).end(fileBuffer);
  } catch (err: any) {
    console.error('Failed to stream bucket file:', err);
    res.status(500).json({ error: err.message || 'Failed to read file' });
  }
});

// Clear a Neon S3 storage bucket cleanly without deleting student/fee records
app.delete('/api/buckets/:bucket/clear', async (req, res) => {
  try {
    const bucket = String(req.params.bucket);
    let deletedCount = 0;
    let freedBytes = 0;

    if (bucket === 'aadhar' || bucket === 'all') {
      const resAadhar = await deleteStorageObjectsWhere({ bucket: 'aadhar' });
      await prisma.student.updateMany({
        where: {
          OR: [
            { aadharCardUrl: { startsWith: '/api/buckets/aadhar/' } },
            { aadharCardUrl: { startsWith: '/uploads/' } }
          ]
        },
        data: { aadharCardUrl: null }
      });
      deletedCount += resAadhar.count;
      freedBytes += resAadhar.freedBytes;
    }

    if (bucket === 'students' || bucket === 'all') {
      const resStudents = await deleteStorageObjectsWhere({ bucket: 'students' });
      await prisma.student.updateMany({
        where: {
          OR: [
            { photoUrl: { startsWith: '/api/buckets/students/' } },
            { photoUrl: { startsWith: '/uploads/' } }
          ]
        },
        data: { photoUrl: null }
      });
      await prisma.student.updateMany({
        where: {
          OR: [
            { studentIdCardUrl: { startsWith: '/api/buckets/students/' } },
            { studentIdCardUrl: { startsWith: '/uploads/' } }
          ]
        },
        data: { studentIdCardUrl: null }
      });
      deletedCount += resStudents.count;
      freedBytes += resStudents.freedBytes;
    }

    if (bucket === 'receipts' || bucket === 'all') {
      const raw = await prisma.$queryRaw<Array<{ count: number; bytes: bigint }>>`
        SELECT COUNT(*)::int AS count, COALESCE(SUM(octet_length("pdfData")), 0)::bigint AS bytes FROM "Receipt"
      `;
      const del = await prisma.receipt.deleteMany({});
      deletedCount += del.count;
      freedBytes += Number(raw?.[0]?.bytes || 0);
    }

    if (bucket === 'deactivated') {
      const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
      const targetWhere: any = {
        OR: [
          { student: { status: 'Deactivated' } },
          { studentId: null, createdAt: { lt: oneHourAgo } }
        ]
      };
      const resDeact = await deleteStorageObjectsWhere(targetWhere);
      await prisma.student.updateMany({
        where: { status: 'Deactivated' },
        data: { photoUrl: null, aadharCardUrl: null, studentIdCardUrl: null }
      });
      deletedCount += resDeact.count;
      freedBytes += resDeact.freedBytes;
    }

    if (!['aadhar', 'students', 'receipts', 'deactivated', 'all'].includes(bucket)) {
      return res.status(400).json({ error: `Unknown bucket "${bucket}". Valid buckets: students, aadhar, receipts, deactivated, all` });
    }

    console.log(`[Neon Bucket Clear:${bucket}]: Cleared ${deletedCount} objects (${freedBytes} bytes freed)`);
    res.json({ success: true, bucket, deletedCount, freedBytes });
  } catch (err: any) {
    console.error('Failed to clear bucket:', err);
    res.status(500).json({ error: err.message || 'Failed to clear bucket' });
  }
});


// Helper: get current month string YYYY-MM
const currentMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

// Helper: format month label
const monthLabel = (m?: string | null) => {
  if (!m || typeof m !== 'string') return 'N/A';
  const parts = m.split('-');
  if (parts.length < 2) return m;
  const [y, mo] = parts;
  const date = new Date(Number(y), Number(mo) - 1, 1);
  if (isNaN(date.getTime())) return m;
  return date.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
};

// ─── SETTINGS (PostgreSQL DB backed with in-memory caching) ────────────────────
// Initial background load from DB
initSettings(prisma).catch(e => console.error('[Startup] Failed to load settings from DB:', e));

// Public minimal branding endpoint for pre-login gate (no sensitive settings exposed)
app.get('/api/public/branding', (_req, res) => {
  const settings = readSettings();
  res.json({ hostelName: settings.hostelName || 'VMR Hostel' });
});

app.get('/api/settings', async (_req, res) => {
  const settings = await initSettings(prisma);
  // Never expose plaintext or hashed admin password
  const safe = { ...settings };
  delete safe.adminPassword;
  const effectiveSenderEmail = (settings.hostelEmail || process.env.EMAIL_ADDRESS || '').trim() || null;
  res.json({ ...safe, effectiveSenderEmail, hasAdminPassword: Boolean(settings.adminPassword) });
});

app.put('/api/settings', async (req, res) => {
  try {
    // If request contains adminPassword, do not overwrite unless via dedicated change-password endpoint
    const body = { ...req.body };
    delete body.adminPassword;
    const updated = await saveSettings(prisma, body);
    if (typeof body.dailyCronEnabled === 'boolean') {
      await setReminderCronEnabled(
        body.dailyCronEnabled,
        typeof body.reminderTime === 'string' ? body.reminderTime : undefined
      );
    } else if (typeof body.reminderTime === 'string' && /^([0-1]?[0-9]|2[0-3]):([0-5][0-9])$/.test(body.reminderTime)) {
      await updateReminderScheduleTime(body.reminderTime);
    }
    const safe = { ...updated };
    delete safe.adminPassword;
    const effectiveSenderEmail = (updated.hostelEmail || process.env.EMAIL_ADDRESS || '').trim() || null;
    res.json({ ...safe, effectiveSenderEmail });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to save settings: ' + err.message });
  }
});

function setSessionCookie(req: express.Request, res: express.Response, token: string) {
  const isSecure = req.secure || req.headers['x-forwarded-proto'] === 'https' || process.env.NODE_ENV === 'production';
  const attrs = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${7 * 24 * 60 * 60}`
  ];
  if (isSecure) attrs.push('Secure');
  res.setHeader('Set-Cookie', attrs.join('; '));
}

// Admin Password Verification (issues signed HMAC session token + HttpOnly cookie)
app.post('/api/admin/verify-password', (req, res) => {
  const clientIp = req.ip || 'unknown';
  if (!checkRateLimit(`login:${clientIp}`, 15, 15 * 60 * 1000)) {
    return res.status(429).json({ success: false, error: 'Too many login attempts. Please wait 15 minutes and try again.' });
  }
  const { password } = req.body || {};
  const settings = readSettings();
  const currentPass = settings.adminPassword || 'admin123';
  if (typeof password === 'string' && verifyPassword(password.trim(), currentPass)) {
    const adminName = settings.adminName || 'Admin';
    const token = createSessionToken(adminName);
    setSessionCookie(req, res, token);
    return res.json({ success: true, adminName, token });
  }
  return res.status(401).json({ success: false, error: 'Incorrect admin password' });
});

// Admin Logout
app.post('/api/admin/logout', (_req, res) => {
  res.setHeader('Set-Cookie', `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  res.json({ success: true });
});

function escapeEmailHtml(val: string): string {
  return String(val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function sendSecurityOtpEmail(params: {
  targetEmail: string;
  hostel: string;
  subject: string;
  heading: string;
  intro: string;
  otp: string;
  plainText: string;
}): Promise<{ success: boolean; error?: string }> {
  const { targetEmail, hostel, subject, heading, intro, otp, plainText } = params;
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff; color: #1e293b;">
      <div style="font-size: 12px; font-weight: 700; color: #f97316; text-transform: uppercase; letter-spacing: 1px;">${escapeEmailHtml(hostel)} Security</div>
      <h2 style="margin: 8px 0 12px;">${escapeEmailHtml(heading)}</h2>
      <p style="font-size: 14px; color: #475569; line-height: 1.5;">${escapeEmailHtml(intro)}</p>
      <div style="margin: 20px 0; padding: 16px; text-align: center; background: #fff7ed; border: 1px dashed #fb923c; border-radius: 10px;">
        <span style="font-size: 30px; font-weight: 800; letter-spacing: 6px; color: #ea580c;">${otp}</span>
      </div>
      <p style="font-size: 12px; color: #64748b;">Valid for 10 minutes. Do not share this code with anyone.</p>
    </div>
  `;
  return sendEmail(targetEmail, subject, plainText, html);
}

async function handleSendAdminOtp(res: express.Response, params: {
  scope: string;
  rateKey: string;
  subjectPrefix: string;
  heading: string;
  intro: string;
}) {
  if (!checkRateLimit(params.rateKey, 5, 15 * 60 * 1000)) {
    return res.status(429).json({ success: false, error: 'Too many OTP requests. Please wait a few minutes.' });
  }
  const settings = readSettings();
  const targetEmail = (settings.hostelEmail || process.env.EMAIL_ADDRESS || '').trim();
  if (!targetEmail || !targetEmail.includes('@')) {
    return res.status(400).json({
      success: false,
      error: 'No admin/hostel email configured. Set Hostel Email in Settings or EMAIL_ADDRESS env var first.'
    });
  }

  const { otp } = issueScopedOtp(params.scope, targetEmail);
  const hostel = settings.hostelName || 'VMR Hostel';
  const emailRes = await sendSecurityOtpEmail({
    targetEmail,
    hostel,
    subject: `${hostel} - ${params.subjectPrefix} (${otp})`,
    heading: params.heading,
    intro: params.intro,
    otp,
    plainText: `Your 6-digit OTP for ${hostel} (${params.heading}) is: ${otp}\n\nThis OTP expires in 10 minutes. If you did not request this, ignore this email and secure your portal.`
  });
  if (!emailRes.success) {
    return res.status(502).json({
      success: false,
      error: `Failed to send OTP email: ${emailRes.error || 'Email service error'}`
    });
  }

  return res.json({
    success: true,
    maskedEmail: maskEmail(targetEmail),
    expiresInMinutes: 10,
    message: `6-digit OTP sent to ${maskEmail(targetEmail)}`
  });
}

async function handleVerifyOtpAndSavePassword(req: express.Request, res: express.Response, scope: string) {
  const { newPassword, confirmPassword, otp } = req.body || {};
  const settings = readSettings();

  if (!newPassword || typeof newPassword !== 'string' || newPassword.trim().length < 4) {
    return res.status(400).json({ success: false, error: 'New password must be at least 4 characters' });
  }
  if (confirmPassword !== undefined && newPassword.trim() !== String(confirmPassword).trim()) {
    return res.status(400).json({ success: false, error: 'New password and confirm password do not match' });
  }

  const otpCheck = verifyScopedOtp(scope, otp);
  if (!otpCheck.valid) {
    return res.status(400).json({ success: false, error: otpCheck.error });
  }

  try {
    const hashedPassword = hashPassword(newPassword.trim());
    await saveSettings(prisma, { adminPassword: hashedPassword });
    const adminName = settings.adminName || 'Admin';
    const freshToken = createSessionToken(adminName);
    setSessionCookie(req, res, freshToken);
    console.log(`[Admin Auth]: Admin password updated via ${scope} with Email OTP verification.`);
    return res.json({
      success: true,
      adminName,
      token: freshToken,
      message: 'Admin password updated successfully!'
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: 'Failed to update admin password: ' + err.message });
  }
}

// Send 6-digit Email OTP before changing admin password (authenticated)
app.post('/api/admin/send-password-otp', (req, res) =>
  handleSendAdminOtp(res, {
    scope: 'password-change',
    rateKey: 'otp:admin',
    subjectPrefix: 'Password Change Verification OTP',
    heading: 'Admin Password Change OTP',
    intro: 'Use the verification code below to confirm changing your administrator password:'
  })
);

// Admin Password Change (authenticated admin + Confirm Password + valid Email OTP)
app.post('/api/admin/change-password', (req, res) =>
  handleVerifyOtpAndSavePassword(req, res, 'password-change')
);

// Public Lock-Screen Forgot Password: Send Recovery OTP to configured Hostel/Admin Email
app.post('/api/admin/forgot-password/send-otp', (req, res) => {
  const ip = req.ip || 'unknown';
  if (!checkRateLimit(`otp:forgot:${ip}`, 5, 15 * 60 * 1000)) {
    return res.status(429).json({ success: false, error: 'Too many OTP requests. Please wait a few minutes.' });
  }
  return handleSendAdminOtp(res, {
    scope: 'forgot-password',
    rateKey: 'otp:forgot:global',
    subjectPrefix: 'Password Recovery OTP',
    heading: 'Admin Password Recovery OTP',
    intro: 'Use the verification code below to reset your portal login password:'
  });
});

// Public Lock-Screen Forgot Password: Verify Email OTP & Reset Password
app.post('/api/admin/forgot-password/reset', (req, res) =>
  handleVerifyOtpAndSavePassword(req, res, 'forgot-password')
);


// ─── POSTGRESQL PDF RECEIPT STREAMING ─────────────────────────────────────────
app.get('/api/fees/receipt/:feeId', async (req, res) => {
  const { feeId } = req.params;
  try {
    const fee = await prisma.fee.findUnique({
      where: { id: feeId },
      include: {
        receipt: true,
        student: { include: { beds: { include: { room: true } }, fees: true } }
      }
    });

    if (!fee) {
      return res.status(404).json({ error: 'Fee payment record not found' });
    }

    let pdfBuffer: Buffer;
    const receiptNo = fee.receiptNo || 'REC-001';

    // 1. If stored in PostgreSQL Receipt table (pdfData Bytes)
    if (fee.receipt && fee.receipt.pdfData) {
      pdfBuffer = Buffer.from(fee.receipt.pdfData);
    } else {
      // 2. Generate PDF on the fly if not generated yet, and persist to PostgreSQL
      const settings = readSettings();
      const bed = fee.student.beds[0] || null;
      const joinDate = fee.student.dateOfJoining ? new Date(fee.student.dateOfJoining) : new Date();
      const joinDay = joinDate.getDate() || 1;
      const cycle = getCycleForMonth(joinDay, fee.month || currentMonth());
      const { ledger: studentLedger, byFeeId } = computeStudentFeePeriods(fee.student, Number(settings.monthlyFee) || 6000, new Date());
      const feePeriod = byFeeId.get(fee.id);

      pdfBuffer = await generateFeeReceiptPDFBuffer({
        receiptNo,
        paymentDate: fee.date ? fee.date.toLocaleDateString('en-IN') : new Date().toLocaleDateString('en-IN'),
        monthLabel: feePeriod?.periodLabel || monthLabel(fee.month),
        cycleLabel: feePeriod?.cycleRangeLabel || cycle.cycleLabel,
        amount: fee.amount,
        remainingBalance: studentLedger.totalRemainingDue,
        method: fee.method,
        upiProvider: fee.upiProvider,
        transactionRef: fee.transactionRef,
        studentName: fee.student.name,
        studentPhone: fee.student.phone,
        rollNumber: fee.student.rollNumber,
        course: fee.student.course,
        roomName: bed ? bed.room.roomNumber : 'Unallocated',
        bedNumber: bed ? bed.bedNumber : null,
        hostelName: settings.hostelName,
        hostelPhone: settings.hostelPhone,
        hostelEmail: settings.hostelEmail,
        hostelAddress: settings.hostelAddress
      });

      // Save to PostgreSQL Receipt table
      await prisma.receipt.upsert({
        where: { feeId: fee.id },
        update: { pdfData: pdfBuffer },
        create: {
          feeId: fee.id,
          receiptNo,
          fileName: `Receipt_${receiptNo}.pdf`,
          mimeType: 'application/pdf',
          pdfData: pdfBuffer
        }
      });
    }

    const safeReceiptNo = String(receiptNo).replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="Receipt_${safeReceiptNo}.pdf"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.status(200).end(pdfBuffer);
  } catch (err: any) {
    console.error('Failed to retrieve PDF receipt:', err.message);
    res.status(500).json({ error: 'Failed to generate PDF receipt: ' + err.message });
  }
});



// Helper: validate and resolve buildingId filter against DB
async function resolveBuildingId(buildingId?: string): Promise<string | undefined> {
  if (!buildingId || buildingId === 'all') return undefined;
  const exists = await prisma.building.findUnique({ where: { id: buildingId } });
  return exists ? buildingId : undefined;
}

// ─── DASHBOARD STATS (parallelized — all queries fire simultaneously) ─────────
app.get('/api/stats', async (req, res) => {
  const { buildingId } = req.query as { buildingId?: string };
  const effectiveBuildingId = await resolveBuildingId(buildingId);
  const isBuildingFiltered = !!effectiveBuildingId;

  // Only active students count for stats
  const studentWhere: any = {
    status: 'Active',
    ...(isBuildingFiltered ? {
      OR: [
        { beds: { some: { room: { buildingId: effectiveBuildingId } } } },
        { beds: { none: {} } }
      ]
    } : {})
  };
  const roomWhere: any = isBuildingFiltered ? { buildingId: effectiveBuildingId } : {};
  const bedWhere: any = isBuildingFiltered ? { room: { buildingId: effectiveBuildingId } } : {};
  const occupiedBedWhere: any = isBuildingFiltered ? { status: 'occupied', room: { buildingId: effectiveBuildingId } } : { status: 'occupied' };
  const complaintWhere: any = isBuildingFiltered
    ? {
        status: { in: ['pending', 'in-progress'] },
        student: {
          status: { not: 'Deactivated' },
          OR: [
            { beds: { some: { room: { buildingId: effectiveBuildingId } } } },
            { beds: { none: {} } }
          ]
        }
      }
    : { status: { in: ['pending', 'in-progress'] }, student: { status: { not: 'Deactivated' } } };
  const cm = currentMonth();
  const feeWhere: any = isBuildingFiltered
    ? {
        month: cm,
        status: 'Completed',
        student: {
          status: 'Active',
          OR: [
            { beds: { some: { room: { buildingId: effectiveBuildingId } } } },
            { beds: { none: {} } }
          ]
        }
      }
    : { month: cm, status: 'Completed', student: { status: 'Active' } };

  const settings = readSettings();
  const monthlyFee = Number(settings.monthlyFee) || 6000;

  const [
    totalStudents,
    totalRooms,
    totalBeds,
    occupiedBeds,
    activeComplaints,
    monthlyCollection
  ] = await Promise.all([
    prisma.student.count({ where: studentWhere }),
    prisma.room.count({ where: roomWhere }),
    prisma.bed.count({ where: bedWhere }),
    prisma.bed.count({ where: occupiedBedWhere }),
    prisma.complaint.count({ where: complaintWhere }),
    prisma.fee.aggregate({ where: feeWhere, _sum: { amount: true } })
  ]);

  // Dynamic pending fees: count only active students who have at least 1 overdue month right now
  const now = new Date();
  const activeStudentsForPending = await prisma.student.findMany({
    where: studentWhere,
    include: {
      beds: { include: { room: { include: { building: true } } } },
      fees: true
    }
  });
  const pendingFees = activeStudentsForPending.filter(s => {
    const dueStatus = calculateStudentDueStatus(s, monthlyFee, now);
    return dueStatus.pendingMonthsCount > 0;
  }).length;

  res.json({
    totalStudents,
    totalRooms,
    occupiedBeds,
    availableBeds: totalBeds - occupiedBeds,
    activeComplaints,
    pendingFees,
    monthlyCollection: monthlyCollection._sum.amount || 0
  });
});

app.get('/api/activities', async (req, res) => {
  const { buildingId } = req.query as { buildingId?: string };
  const effectiveBuildingId = await resolveBuildingId(buildingId);
  const filterByBuilding = !!effectiveBuildingId;
  const studentWhere: any = filterByBuilding
    ? {
        student: {
          OR: [
            { beds: { some: { room: { buildingId: effectiveBuildingId } } } },
            { beds: { none: {} } }
          ]
        }
      }
    : {};

  try {
    const [recentFees, recentComplaints] = await Promise.all([
      prisma.fee.findMany({
        where: { ...studentWhere, status: 'Completed' },
        take: 4,
        orderBy: { date: 'desc' },
        include: { student: true }
      }),
      prisma.complaint.findMany({
        where: studentWhere,
        take: 4,
        orderBy: { date: 'desc' },
        include: { student: { include: { beds: { include: { room: true } } } } }
      })
    ]);

    const feeActivities = recentFees.map(f => ({
      id: f.id,
      action: 'Fee Payment Received',
      details: `₹${f.amount.toLocaleString('en-IN')} from ${f.student.name} (${monthLabel(f.month)})`,
      time: f.date ? f.date.toLocaleDateString('en-IN') : 'Recently',
      rawDate: f.date ? f.date.toISOString() : new Date().toISOString(),
      type: 'fee'
    }));

    const complaintActivities = recentComplaints.map(c => {
      const roomNum = c.student?.beds?.[0]?.room?.roomNumber;
      return {
        id: c.id,
        action: `Complaint: ${c.title}`,
        details: `${c.student?.name || 'Resident'}${roomNum ? ` · Room ${roomNum}` : ''} · [${c.status.toUpperCase()}]`,
        time: c.date ? c.date.toLocaleDateString('en-IN') : 'Recently',
        rawDate: c.date ? c.date.toISOString() : new Date().toISOString(),
        type: 'complaint',
        status: c.status
      };
    });

    const combined = [...feeActivities, ...complaintActivities]
      .sort((a, b) => new Date(b.rawDate).getTime() - new Date(a.rawDate).getTime())
      .slice(0, 6);

    res.json(combined);
  } catch (err: any) {
    console.error('Error fetching activities:', err);
    res.json([]);
  }
});

// ─── STUDENTS (optimized — scoped fee queries, computed due status uses settings) ─
app.get('/api/students', async (req, res) => {
  const { month, buildingId, includeDeactivated } = req.query as { month?: string; buildingId?: string; includeDeactivated?: string };
  const m = month || currentMonth();
  const settings = readSettings();
  const monthlyFee = Number(settings.monthlyFee) || 6000;

  const effectiveBuildingId = await resolveBuildingId(buildingId);
  const statusCondition = includeDeactivated === 'true' ? {} : { status: { not: 'Deactivated' } };
  const studentWhere: any = effectiveBuildingId
    ? {
        ...statusCondition,
        OR: [
          { beds: { some: { room: { buildingId: effectiveBuildingId } } } },
          { beds: { none: {} } }
        ]
      }
    : statusCondition;

  const students = await prisma.student.findMany({
    where: studentWhere,
    include: {
      beds: { include: { room: { include: { building: true } } } },
      fees: { where: { status: 'Completed' } }
    }
  });

  const now = new Date();
  const nowYear = now.getFullYear();
  const nowMonth = now.getMonth() + 1;
  const nowDay = now.getDate();

  const [qYear, qMonth] = m.split('-').map(Number);

  const formatted = students.map(s => {
    // Get latest completed fee record for specified month
    const feeRecord = s.fees
      .filter(f => f.month === m && f.status === 'Completed')
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0] || null;
    const bed = s.beds.length > 0 ? s.beds[0] : null;
    const dueStatus = calculateStudentDueStatus(s, monthlyFee, now);
    const monthStatus = getStudentMonthFeeStatus(s, m, now, monthlyFee);
    const { byFeeId } = computeStudentFeePeriods(s, monthlyFee, now);
    const joinDay = s.dateOfJoining ? (new Date(s.dateOfJoining).getDate() || 1) : 1;

    const sJoinDate = s.dateOfJoining ? new Date(s.dateOfJoining) : new Date();
    const joiningMonthLabel = sJoinDate.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
    const dateOfJoiningFormatted = sJoinDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    const isBeforeJoining = monthStatus.status === 'Not Enrolled';
    const feeStatus = isBeforeJoining
      ? 'Not Enrolled'
      : (dueStatus.totalPendingAmount > 0 ? 'Pending' : monthStatus.status);

    const enrichedFeeRecord = feeRecord ? (() => {
      const fp = byFeeId.get(feeRecord.id);
      return {
        ...feeRecord,
        monthLabel: monthLabel(feeRecord.month),
        cycleLabel: fp?.cycleRangeLabel || monthStatus.cycleLabel,
        periodLabel: fp?.periodLabel || monthLabel(feeRecord.month),
        cycleRangeLabel: fp?.cycleRangeLabel || monthStatus.cycleLabel,
        coveredMonths: fp?.coveredMonths || []
      };
    })() : null;

    return {
      id: s.id,
      dbId: s.id,
      name: s.name,
      gender: s.gender,
      dob: s.dob,
      email: s.email,
      photoUrl: s.photoUrl,
      course: s.course,
      branch: s.branch,
      year: s.year,
      rollNumber: s.rollNumber,
      dateOfJoining: s.dateOfJoining,
      billingStartMonth: (s as any).billingStartMonth || null,
      openingBalance: Number((s as any).openingBalance) || 0,
      advanceCredit: dueStatus.advanceCredit || 0,
      securityDeposit: Number((s as any).securityDeposit) || 0,
      dateOfJoiningFormatted,
      joiningMonthLabel,
      isBeforeJoining,
      isPreSettled: Boolean(monthStatus.isPreSettled),
      paidViaAdvance: Boolean(monthStatus.paidViaAdvance),
      dueDayOfMonth: dueStatus.dueDayOfMonth,
      dueDayLabel: dueStatus.dueDayLabel,
      nextDueDate: dueStatus.nextDueDate,
      pendingMonthsCount: isBeforeJoining ? 0 : dueStatus.pendingMonthsCount,
      pendingMonths: isBeforeJoining ? [] : dueStatus.pendingMonths,
      totalPendingAmount: isBeforeJoining ? 0 : dueStatus.totalPendingAmount,
      aadhar: s.aadhar,
      aadharCardUrl: (s as any).aadharCardUrl || null,
      studentIdCardUrl: (s as any).studentIdCardUrl || null,
      phone: s.phone,
      parentName: s.parentName,
      parentPhone: s.parentPhone,
      parentEmail: (s as any).parentEmail || null,
      parentRelationship: s.parentRelationship,
      parentAltPhone: s.parentAltPhone,
      parentAddress: s.parentAddress,
      emergencyName: s.emergencyName,
      emergencyPhone: s.emergencyPhone,
      emergencyRelationship: s.emergencyRelationship,
      state: s.state,
      address: s.address,
      pincode: s.pincode,
      status: s.status,
      deactivatedAt: (s as any).deactivatedAt ? (s as any).deactivatedAt.toISOString() : null,
      vacatedAt: (s as any).vacatedAt ? (s as any).vacatedAt.toISOString().split('T')[0] : null,
      vacateReason: (s as any).vacateReason || null,
      exitSettlement: parseExitSettlement((s as any).exitSettlementSummary),
      // Notice Period / Departure details
      isOnNotice: (s as any).isOnNotice || false,
      noticeVacateDate: (s as any).noticeVacateDate ? (s as any).noticeVacateDate.toISOString().split('T')[0] : null,
      noticeReason: (s as any).noticeReason || null,
      // Month-specific fee status
      feeStatus,
      cycleLabel: monthStatus.cycleLabel,
      hasArrears: dueStatus.pendingMonthsCount > 0,
      feeRecord: enrichedFeeRecord,
      // Legacy overall field
      overallFeeStatus: s.feeStatus,
      room: bed ? bed.room.roomNumber : 'Unallocated',
      building: bed ? bed.room.building?.name : null,
      bedNumber: bed ? bed.bedNumber : null,
      bedId: bed ? bed.id : null,
      roomDbId: bed ? bed.room.id : null,
      // Full fee history (only completed payments)
      fees: s.fees.map(f => {
        const fp = byFeeId.get(f.id);
        const fallbackCycle = f.month && /^\d{4}-\d{2}$/.test(f.month) ? getCycleForMonth(joinDay, f.month).cycleLabel : '';
        return {
          id: f.id,
          month: f.month,
          monthLabel: monthLabel(f.month),
          cycleLabel: fp?.cycleRangeLabel || fallbackCycle,
          periodLabel: fp?.periodLabel || monthLabel(f.month),
          cycleRangeLabel: fp?.cycleRangeLabel || fallbackCycle,
          coveredMonths: fp?.coveredMonths || [],
          amount: f.amount,
          date: f.date.toISOString().split('T')[0],
          method: f.method,
          upiProvider: f.upiProvider,
          transactionRef: f.transactionRef,
          receiptNo: (f as any).receiptNo || null,
          status: f.status
        };
      })
    };
  });

  // Sort: Pending students to top, ordered by highest pending months count desc, then Upcoming, Paid, Not Enrolled
  const statusPriority: Record<string, number> = { Pending: 0, Upcoming: 1, Paid: 2, 'Not Enrolled': 3 };
  formatted.sort((a, b) => {
    const diff = (statusPriority[a.feeStatus] ?? 99) - (statusPriority[b.feeStatus] ?? 99);
    if (diff !== 0) return diff;
    if (b.pendingMonthsCount !== a.pendingMonthsCount) {
      return b.pendingMonthsCount - a.pendingMonthsCount;
    }
    return a.name.localeCompare(b.name);
  });

  res.json(formatted);
});

app.post('/api/students', async (req, res) => {
  try {
    const {
      name, gender, dob, email, photoUrl,
      course, branch, year, rollNumber,
      dateOfJoining, aadhar, aadharCardUrl, studentIdCardUrl, phone,
      parentName, parentPhone, parentEmail, parentRelationship, parentAltPhone, parentAddress,
      emergencyName, emergencyPhone, emergencyRelationship,
      state, address, pincode, securityDeposit, feeStatus, status,
      isOnNotice, noticeVacateDate, noticeReason,
      feeStatusPreset, unpaidMonthsCount, openingAmount, billingStartMonth, openingBalance
    } = req.body;
    const joinDateObj = dateOfJoining ? new Date(dateOfJoining) : new Date();
    const ledgerInit = resolveInitialLedgerSnapshot({
      dateOfJoining: joinDateObj,
      feeStatusPreset,
      unpaidMonthsCount,
      openingAmount,
      billingStartMonth,
      openingBalance
    }, new Date());
    const initDue = calculateStudentDueStatus(
      {
        id: 'new',
        name: name || '',
        dateOfJoining: joinDateObj,
        billingStartMonth: ledgerInit.billingStartMonth,
        openingBalance: ledgerInit.openingBalance,
        fees: []
      } as any,
      undefined,
      new Date()
    );
    const computedInitialFeeStatus = feeStatusPreset && feeStatusPreset !== 'default'
      ? (initDue.totalPendingAmount > 0 ? 'Pending' : 'Paid')
      : (feeStatus || (initDue.totalPendingAmount > 0 ? 'Pending' : 'Paid'));

    const student = await prisma.student.create({
      data: {
        name, gender, dob: dob ? new Date(dob) : undefined, email, photoUrl: photoUrl || undefined,
        course,
        branch: branch || 'General',
        year: year || '1st Year',
        rollNumber,
        dateOfJoining: joinDateObj,
        billingStartMonth: ledgerInit.billingStartMonth,
        openingBalance: ledgerInit.openingBalance,
        aadhar,
        aadharCardUrl: aadharCardUrl || undefined,
        studentIdCardUrl: studentIdCardUrl || undefined,
        phone,
        parentName, parentPhone,
        parentEmail: parentEmail || undefined,
        parentRelationship, parentAltPhone, parentAddress,
        emergencyName, emergencyPhone, emergencyRelationship,
        state, address, pincode,
        securityDeposit: securityDeposit !== undefined && securityDeposit !== null && securityDeposit !== '' ? Number(securityDeposit) : undefined,
        feeStatus: computedInitialFeeStatus,
        status: status || 'Active',
        isOnNotice: Boolean(isOnNotice),
        noticeVacateDate: noticeVacateDate ? new Date(noticeVacateDate) : undefined,
        noticeReason: noticeReason || undefined
      } as any
    });
    await linkStudentStorageObjects(student.id, [photoUrl, aadharCardUrl, studentIdCardUrl]);
    res.json(student);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/students/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const existingStudent = await prisma.student.findUnique({ where: { id } });
    if (!existingStudent) {
      return res.status(404).json({ error: 'Student not found' });
    }
    const {
      name, gender, dob, email, photoUrl,
      course, branch, year, rollNumber,
      dateOfJoining, aadhar, aadharCardUrl, studentIdCardUrl, phone,
      parentName, parentPhone, parentEmail, parentRelationship, parentAltPhone, parentAddress,
      emergencyName, emergencyPhone, emergencyRelationship,
      state, address, pincode, securityDeposit, feeStatus, status,
      isOnNotice, noticeVacateDate, noticeReason,
      feeStatusPreset, unpaidMonthsCount, openingAmount, billingStartMonth, openingBalance
    } = req.body;
    const updateData: any = {
      name, gender, dob: dob ? new Date(dob) : undefined, email,
      photoUrl: photoUrl !== undefined ? (photoUrl || null) : undefined,
      course, branch, year, rollNumber,
      dateOfJoining: dateOfJoining ? new Date(dateOfJoining) : undefined,
      aadhar,
      aadharCardUrl: aadharCardUrl !== undefined ? (aadharCardUrl || null) : undefined,
      studentIdCardUrl: studentIdCardUrl !== undefined ? (studentIdCardUrl || null) : undefined,
      phone,
      parentName, parentPhone,
      parentEmail: parentEmail !== undefined ? (parentEmail || null) : undefined,
      parentRelationship, parentAltPhone, parentAddress,
      emergencyName, emergencyPhone, emergencyRelationship,
      state, address, pincode,
      securityDeposit: securityDeposit !== undefined && securityDeposit !== null && securityDeposit !== '' ? Number(securityDeposit) : undefined,
      feeStatus, status,
      isOnNotice: Boolean(isOnNotice),
      noticeVacateDate: noticeVacateDate ? new Date(noticeVacateDate) : null,
      noticeReason: noticeReason || null
    };
    if (feeStatusPreset !== undefined && feeStatusPreset !== 'keep') {
      const joinDateObj = dateOfJoining ? new Date(dateOfJoining) : new Date();
      const ledgerInit = resolveInitialLedgerSnapshot({
        dateOfJoining: joinDateObj,
        feeStatusPreset,
        unpaidMonthsCount,
        openingAmount,
        billingStartMonth,
        openingBalance
      }, new Date());
      updateData.billingStartMonth = ledgerInit.billingStartMonth;
      updateData.openingBalance = ledgerInit.openingBalance;
    } else if (billingStartMonth !== undefined || openingBalance !== undefined) {
      if (billingStartMonth !== undefined) updateData.billingStartMonth = billingStartMonth || null;
      if (openingBalance !== undefined) updateData.openingBalance = Number(openingBalance) || 0;
    }

    const student = await prisma.student.update({
      where: { id },
      data: updateData
    });

    // Clean up replaced/removed Neon bucket objects when URLs change
    const replacedOldIds: string[] = [];
    if (photoUrl !== undefined && existingStudent.photoUrl && existingStudent.photoUrl !== (photoUrl || null)) {
      const oldId = extractBucketObjectId(existingStudent.photoUrl);
      if (oldId) replacedOldIds.push(oldId);
    }
    if (aadharCardUrl !== undefined && existingStudent.aadharCardUrl && existingStudent.aadharCardUrl !== (aadharCardUrl || null)) {
      const oldId = extractBucketObjectId(existingStudent.aadharCardUrl);
      if (oldId) replacedOldIds.push(oldId);
    }
    if (studentIdCardUrl !== undefined && (existingStudent as any).studentIdCardUrl && (existingStudent as any).studentIdCardUrl !== (studentIdCardUrl || null)) {
      const oldId = extractBucketObjectId((existingStudent as any).studentIdCardUrl);
      if (oldId) replacedOldIds.push(oldId);
    }
    if (replacedOldIds.length > 0) {
      await deleteStorageObjectsWhere({ id: { in: replacedOldIds } });
    }
    await linkStudentStorageObjects(student.id, [student.photoUrl, student.aadharCardUrl, (student as any).studentIdCardUrl]);

    res.json(student);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/students/:id/notice', async (req, res) => {
  try {
    const { id } = req.params;
    const { isOnNotice, noticeVacateDate, noticeReason } = req.body;
    const student = await prisma.student.update({
      where: { id },
      data: {
        isOnNotice: Boolean(isOnNotice),
        noticeVacateDate: noticeVacateDate ? new Date(noticeVacateDate) : null,
        noticeReason: noticeReason || null
      } as any
    });
    res.json(student);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Exit settlement preview (live calculation up to target exit date)
app.get('/api/students/:id/exit-settlement-preview', async (req, res) => {
  try {
    const id = String(req.params.id);
    const { exitDate } = req.query as { exitDate?: string };
    const student = await prisma.student.findUnique({
      where: { id },
      include: {
        beds: { include: { room: { include: { building: true } } } },
        fees: true
      }
    });
    if (!student) {
      return res.status(404).json({ success: false, error: 'Student not found' });
    }

    const parsedDate = exitDate ? new Date(exitDate) : (student.noticeVacateDate ? new Date(student.noticeVacateDate) : new Date());
    const refDate = isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
    const settings = readSettings();
    const monthlyFee = Number(settings.monthlyFee) || 6000;
    const ledger = computeStudentBillingLedger(student, monthlyFee, refDate);
    const bed = student.beds[0] || null;
    const advanceHeld = Number((student as any).securityDeposit) || 0;
    const rentCredit = Number(ledger.advanceCredit) || 0;
    const pendingDue = Number(ledger.totalRemainingDue) || 0;
    const totalCredits = advanceHeld + rentCredit;

    return res.json({
      success: true,
      preview: {
        studentId: student.id,
        studentName: student.name,
        roomName: bed ? `${bed.room.roomNumber} (${bed.room.building?.name || ''})` : 'Unallocated',
        dateOfJoining: student.dateOfJoining ? student.dateOfJoining.toISOString().split('T')[0] : null,
        suggestedExitDate: refDate.toISOString().split('T')[0],
        isOnNotice: Boolean(student.isOnNotice),
        noticeReason: student.noticeReason || '',
        pendingDue,
        pendingMonthsCount: ledger.pendingCycles.length,
        pendingCycles: ledger.pendingCycles.map(c => ({ month: c.month, monthLabel: c.monthLabel, remainingDue: c.remainingDue })),
        advanceHeld,
        rentCredit,
        totalCredits,
        netBalance: totalCredits - pendingDue
      }
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

async function streamExitSettlementPdf(id: string, res: express.Response) {
  const cleanId = String(id || '').trim();
  if (!cleanId) {
    return res.status(400).json({ error: 'studentId is required' });
  }
  const student = await prisma.student.findUnique({
    where: { id: cleanId },
    include: {
      beds: { include: { room: { include: { building: true } } } },
      fees: true
    }
  });
  if (!student) {
    return res.status(404).json({ error: 'Student not found' });
  }

  const settings = readSettings();
  const saved = parseExitSettlement((student as any).exitSettlementSummary);
  const bed = student.beds[0] || null;
  const exitDateObj = saved?.exitDate
    ? new Date(saved.exitDate)
    : ((student as any).vacatedAt ? new Date((student as any).vacatedAt) : new Date());
  const ledger = computeStudentBillingLedger(student, Number(settings.monthlyFee) || 6000, exitDateObj);

  const pdfBuffer = await generateExitSettlementPDFBuffer({
    settlementNo: saved?.settlementNo || `EXT-${student.id.slice(0, 8).toUpperCase()}`,
    studentName: student.name,
    studentPhone: student.phone,
    rollNumber: student.rollNumber,
    course: `${student.course} (${student.year})`,
    roomName: saved?.roomName || (bed ? `${bed.room.roomNumber} (${bed.room.building?.name || ''})` : 'Unallocated'),
    joiningDate: student.dateOfJoining ? student.dateOfJoining.toLocaleDateString('en-IN') : 'N/A',
    exitDate: exitDateObj.toLocaleDateString('en-IN'),
    vacateReason: saved?.vacateReason || (student as any).vacateReason || student.noticeReason || 'Vacated Hostel',
    pendingDueBefore: saved?.pendingDueBefore ?? ledger.totalRemainingDue,
    damageDeduction: saved?.damageDeduction ?? 0,
    deductionNotes: saved?.deductionNotes ?? null,
    advanceHeldBefore: saved?.advanceHeldBefore ?? (Number((student as any).securityDeposit) || 0),
    rentCreditBefore: saved?.rentCreditBefore ?? ledger.advanceCredit,
    advanceAppliedToDue: saved?.advanceAppliedToDue ?? 0,
    collectedAmount: saved?.collectedAmount ?? 0,
    refundedAmount: saved?.refundedAmount ?? 0,
    remainingDueAfter: saved?.remainingDueAfter ?? ledger.totalRemainingDue,
    settlementMethod: saved?.settlementMethod || 'Cash',
    transactionRef: saved?.transactionRef || null,
    hostelName: settings.hostelName,
    hostelPhone: settings.hostelPhone,
    hostelEmail: settings.hostelEmail,
    hostelAddress: settings.hostelAddress
  });

  const safeName = student.name.replace(/[^a-zA-Z0-9_-]/g, '_');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="No_Dues_Settlement_${safeName}.pdf"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
  return res.status(200).end(pdfBuffer);
}

// Download Checkout & Final No-Dues Settlement PDF
app.get('/api/students/:id/exit-settlement-pdf', async (req, res) => {
  try {
    await streamExitSettlementPdf(String(req.params.id), res);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to generate settlement PDF: ' + err.message });
  }
});

app.post('/api/students/exit-settlement-pdf', async (req, res) => {
  try {
    await streamExitSettlementPdf(String(req.body?.studentId || ''), res);
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to generate settlement PDF: ' + err.message });
  }
});

// Full Checkout & Final Settlement on Vacate
app.put('/api/students/:id/vacate', async (req, res) => {
  try {
    const id = String(req.params.id);
    const {
      vacateDate,
      vacateReason,
      damageDeduction = 0,
      deductionNotes = '',
      applyAdvanceToDues = true,
      collectFinalPayment = false,
      issueRefund = true,
      settlementMethod = 'Cash',
      transactionRef = '',
      recordRefundInFinance = false
    } = req.body || {};

    const studentRecord = await prisma.student.findUnique({
      where: { id },
      include: {
        beds: { include: { room: { include: { building: true } } } },
        fees: true
      }
    });
    if (!studentRecord) {
      return res.status(404).json({ success: false, error: 'Student not found' });
    }

    const parsedExit = vacateDate ? new Date(vacateDate) : new Date();
    const exitDateObj = isNaN(parsedExit.getTime()) ? new Date() : parsedExit;
    const settings = readSettings();
    const monthlyFee = Number(settings.monthlyFee) || 6000;
    const ledger = computeStudentBillingLedger(studentRecord, monthlyFee, exitDateObj);
    const bed = studentRecord.beds[0] || null;
    const roomLabel = bed ? `${bed.room.roomNumber} (${bed.room.building?.name || ''})` : 'Unallocated';

    const pendingDueBefore = Math.max(0, Number(ledger.totalRemainingDue) || 0);
    const rentCreditBefore = Math.max(0, Number(ledger.advanceCredit) || 0);
    const advanceHeldBefore = Math.max(0, Number((studentRecord as any).securityDeposit) || 0);
    const deduction = Math.max(0, Math.round(Number(damageDeduction) || 0));

    let advanceRemaining = advanceHeldBefore;
    let advanceForDamages = 0;
    let advanceAppliedToDue = 0;
    if (applyAdvanceToDues && advanceRemaining > 0) {
      if (deduction > 0) {
        advanceForDamages = Math.min(advanceRemaining, deduction);
        advanceRemaining -= advanceForDamages;
      }
      if (pendingDueBefore > 0 && advanceRemaining > 0) {
        advanceAppliedToDue = Math.min(advanceRemaining, pendingDueBefore);
        advanceRemaining -= advanceAppliedToDue;
      }
    }

    const unpaidRentAfterAdvance = Math.max(0, pendingDueBefore - advanceAppliedToDue);
    const unpaidDamagesAfterAdvance = Math.max(0, deduction - advanceForDamages);
    const totalRemainingCharges = unpaidRentAfterAdvance + unpaidDamagesAfterAdvance;
    const netSurplus = Math.max(0, (advanceHeldBefore + rentCreditBefore) - (pendingDueBefore + deduction));

    let collectedAmount = 0;
    let collectedForRent = 0;
    if (collectFinalPayment && totalRemainingCharges > 0) {
      collectedAmount = totalRemainingCharges;
      collectedForRent = unpaidRentAfterAdvance;
    }

    const refundedAmount = netSurplus > 0 && issueRefund ? netSurplus : 0;
    const finalSecurityDeposit = refundedAmount > 0 ? 0 : advanceRemaining;
    const remainingDueAfter = Math.max(0, unpaidRentAfterAdvance - collectedForRent);
    const exitMonthStr = toMonthString(exitDateObj);
    const oldestPendingMonth = ledger.pendingCycles[0]?.month || exitMonthStr;
    const cleanMethod = settlementMethod === 'UPI' ? 'UPI' : 'Cash';
    const settlementNo = `EXT-${exitMonthStr.replace('-', '').slice(2)}-${studentRecord.id.slice(0, 4).toUpperCase()}`;

    const summary = {
      settlementNo,
      exitDate: exitDateObj.toISOString().split('T')[0],
      vacateReason: String(vacateReason || studentRecord.noticeReason || '').trim() || 'Vacated Hostel',
      roomName: roomLabel,
      pendingDueBefore,
      damageDeduction: deduction,
      deductionNotes: String(deductionNotes || '').trim() || null,
      advanceHeldBefore,
      rentCreditBefore,
      advanceAppliedToDue,
      collectedAmount,
      refundedAmount,
      remainingDueAfter,
      settlementMethod: refundedAmount > 0 || collectedAmount > 0 ? cleanMethod : (advanceAppliedToDue > 0 ? 'Advance' : 'None'),
      transactionRef: String(transactionRef || '').trim() || null,
      settledAt: new Date().toISOString()
    };

    const updatedStudent = await prisma.$transaction(async (tx) => {
      if (advanceAppliedToDue > 0) {
        const receiptNo = await generateNextReceiptNo(tx, oldestPendingMonth === 'OPENING' ? exitMonthStr : oldestPendingMonth);
        await tx.fee.create({
          data: {
            studentId: id,
            month: oldestPendingMonth,
            amount: advanceAppliedToDue,
            method: 'Advance',
            status: 'Completed',
            date: exitDateObj,
            receiptNo
          } as any
        });
      }

      if (collectedForRent > 0) {
        const receiptNo = await generateNextReceiptNo(tx, oldestPendingMonth === 'OPENING' ? exitMonthStr : oldestPendingMonth);
        await tx.fee.create({
          data: {
            studentId: id,
            month: oldestPendingMonth,
            amount: collectedForRent,
            method: cleanMethod,
            transactionRef: String(transactionRef || '').trim() || null,
            status: 'Completed',
            date: exitDateObj,
            receiptNo
          } as any
        });
      }

      if (refundedAmount > 0 && recordRefundInFinance) {
        await (tx as any).expense.create({
          data: {
            title: `Advance Refund - ${studentRecord.name}`,
            category: 'Advance Refund',
            amount: refundedAmount,
            date: exitDateObj,
            paymentMethod: cleanMethod,
            vendor: studentRecord.name,
            notes: `Checkout refund${summary.deductionNotes ? ` (${summary.deductionNotes})` : ''}`,
            buildingId: bed?.room?.buildingId || null
          }
        });
      }

      await tx.bed.updateMany({
        where: { studentId: id },
        data: { studentId: null, status: 'available' }
      });

      return tx.student.update({
        where: { id },
        data: {
          status: 'Vacated',
          vacatedAt: exitDateObj,
          vacateReason: summary.vacateReason,
          exitSettlementSummary: JSON.stringify(summary),
          isOnNotice: false,
          securityDeposit: finalSecurityDeposit,
          feeStatus: remainingDueAfter === 0 ? 'Paid' : 'Pending'
        } as any
      });
    });

    invalidateFinanceCache();
    res.json({ success: true, student: updatedStudent, summary });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.put('/api/students/:id/readmit', async (req, res) => {
  try {
    const id = String(req.params.id);
    const existing = await prisma.student.findUnique({ where: { id } });
    if (!existing) {
      return res.status(404).json({ success: false, error: 'Student not found' });
    }

    let nextPauseHistoryRaw = (existing as any).pauseHistory as string | null;
    const vacatedAt = (existing as any).vacatedAt ? new Date((existing as any).vacatedAt) : null;
    const now = new Date();
    if (vacatedAt && !isNaN(vacatedAt.getTime())) {
      const gapStart = addMonths(toMonthString(vacatedAt), 1);
      const gapEnd = toMonthString(now);
      if (gapStart < gapEnd) {
        let ranges: Array<{ from: string; to: string }> = [];
        try {
          const parsed = nextPauseHistoryRaw ? JSON.parse(nextPauseHistoryRaw) : [];
          if (Array.isArray(parsed)) ranges = parsed;
        } catch {
          ranges = [];
        }
        ranges.push({ from: gapStart, to: gapEnd });
        nextPauseHistoryRaw = JSON.stringify(ranges);
      }
    }

    const student = await prisma.student.update({
      where: { id },
      data: {
        status: 'Active',
        deactivatedAt: null,
        vacatedAt: null,
        vacateReason: null,
        exitSettlementSummary: null,
        pauseHistory: nextPauseHistoryRaw
      } as any
    });
    res.json({ success: true, student });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Soft-delete student: preserve all DB records, fee history, receipts, complaints & bucket files;
// vacate bed and mark status = 'Deactivated' with timestamp.
app.delete('/api/students/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const student = await prisma.student.findUnique({ where: { id } });
    if (!student) {
      return res.status(404).json({ error: 'Student not found' });
    }
    await prisma.bed.updateMany({ where: { studentId: id }, data: { studentId: null, status: 'available' } });
    const deactivated = await prisma.student.update({
      where: { id },
      data: {
        status: 'Deactivated',
        deactivatedAt: new Date(),
        isOnNotice: false
      }
    });
    res.json({ success: true, student: deactivated });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Lightweight student list for dropdowns (allocation modal etc.) — avoids loading fees/full data
app.get('/api/students/names', async (req, res) => {
  const students = await prisma.student.findMany({
    where: { status: { not: 'Deactivated' } },
    select: {
      id: true,
      name: true,
      beds: { select: { room: { select: { roomNumber: true } } }, take: 1 }
    },
    orderBy: { name: 'asc' }
  });
  res.json(students.map(s => ({
    id: s.id,
    name: s.name,
    room: s.beds.length > 0 ? s.beds[0].room.roomNumber : 'Unallocated'
  })));
});

// ─── ROOMS & BUILDINGS ─────────────────────────────────────────────────────
app.get('/api/buildings', async (req, res) => {
  const buildings = await prisma.building.findMany({
    include: { rooms: { include: { beds: true } } }
  });
  const formatted = buildings.map(b => {
    let totalBeds = 0, availableBeds = 0;
    b.rooms.forEach(r => {
      totalBeds += r.beds.length;
      availableBeds += r.beds.filter(bed => bed.status === 'available').length;
    });
    return { id: b.id, name: b.name, totalRooms: b.rooms.length, totalBeds, availableBeds };
  });
  res.json(formatted);
});

app.post('/api/buildings', async (req, res) => {
  try {
    const { name } = req.body;
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!trimmed) return res.status(400).json({ error: 'Building name is required' });
    const existing = await prisma.building.findFirst({
      where: { name: { equals: trimmed, mode: 'insensitive' } }
    });
    if (existing) {
      return res.status(400).json({ error: `Building "${existing.name}" already exists.` });
    }
    const building = await prisma.building.create({
      data: { name: trimmed }
    });
    res.json(building);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/buildings/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { name } = req.body;
    const trimmed = typeof name === 'string' ? name.trim() : '';
    if (!trimmed) return res.status(400).json({ error: 'Building name is required' });
    const duplicate = await prisma.building.findFirst({
      where: { id: { not: id }, name: { equals: trimmed, mode: 'insensitive' } }
    });
    if (duplicate) {
      return res.status(400).json({ error: `Building "${duplicate.name}" already exists.` });
    }
    const building = await prisma.building.update({
      where: { id },
      data: { name: trimmed }
    });
    res.json(building);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Add a new room with specified bed capacity
app.post('/api/rooms', async (req, res) => {
  try {
    const { buildingId, floor, roomNumber, capacity } = req.body;
    if (!buildingId || !floor || !roomNumber || !capacity) {
      return res.status(400).json({ error: 'buildingId, floor, roomNumber, and capacity are required' });
    }

    const trimmedRoom = String(roomNumber).trim();
    const trimmedFloor = String(floor).trim();

    // Check if room number already exists inside THIS building
    const existing = await prisma.room.findFirst({
      where: { buildingId: String(buildingId), roomNumber: trimmedRoom }
    });
    if (existing) {
      return res.status(400).json({ error: `Room ${trimmedRoom} already exists in this building (Floor ${existing.floor}).` });
    }

    const capNum = Math.max(1, Number(capacity));

    const room = await prisma.room.create({
      data: {
        buildingId: String(buildingId),
        floor: trimmedFloor,
        roomNumber: trimmedRoom,
        beds: {
          create: Array.from({ length: capNum }, (_, i) => ({
            bedNumber: i + 1,
            status: 'available'
          }))
        }
      },
      include: { beds: true }
    });

    res.json(room);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Update room details (floor, room number, capacity)
app.put('/api/rooms/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { floor, roomNumber, capacity } = req.body;

    const room = await prisma.room.findUnique({
      where: { id },
      include: { beds: true }
    });
    if (!room) return res.status(404).json({ error: 'Room not found' });

    if (roomNumber && String(roomNumber).trim() !== room.roomNumber) {
      const dupRoom = await prisma.room.findFirst({
        where: {
          id: { not: id },
          buildingId: room.buildingId,
          roomNumber: String(roomNumber).trim()
        }
      });
      if (dupRoom) {
        return res.status(400).json({ error: `Room ${String(roomNumber).trim()} already exists in this building.` });
      }
    }

    const newCap = capacity ? Math.max(1, Number(capacity)) : room.beds.length;
    const currentCap = room.beds.length;

    if (newCap > currentCap) {
      // Add new beds
      const newBedsData = Array.from({ length: newCap - currentCap }, (_, i) => ({
        roomId: room.id,
        bedNumber: currentCap + i + 1,
        status: 'available'
      }));
      await prisma.bed.createMany({ data: newBedsData });
    } else if (newCap < currentCap) {
      // Remove excess available beds
      const availableBeds = room.beds.filter(b => b.status === 'available');
      const neededRemovals = currentCap - newCap;

      if (availableBeds.length < neededRemovals) {
        return res.status(400).json({
          error: `Cannot reduce room capacity to ${newCap}. Room has occupied beds that cannot be removed.`
        });
      }

      const bedIdsToRemove = availableBeds.slice(0, neededRemovals).map(b => b.id);
      await prisma.bed.deleteMany({
        where: { id: { in: bedIdsToRemove } }
      });
    }

    const updated = await prisma.room.update({
      where: { id },
      data: {
        floor: floor ? String(floor).trim() : undefined,
        roomNumber: roomNumber ? String(roomNumber).trim() : undefined
      },
      include: { beds: true }
    });

    res.json(updated);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Delete room (only if no occupied beds)
app.delete('/api/rooms/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const room = await prisma.room.findUnique({
      where: { id },
      include: { beds: true }
    });
    if (!room) return res.status(404).json({ error: 'Room not found' });

    const occupiedCount = room.beds.filter(b => b.status === 'occupied').length;
    if (occupiedCount > 0) {
      return res.status(400).json({
        error: `Cannot delete Room ${room.roomNumber}. It currently has ${occupiedCount} active resident(s). Please vacate them first.`
      });
    }

    await prisma.bed.deleteMany({ where: { roomId: id } });
    await prisma.room.delete({ where: { id } });

    res.json({ success: true, message: `Room ${room.roomNumber} deleted successfully` });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/rooms/:buildingId', async (req, res) => {
  const { buildingId } = req.params;
  const { month } = req.query as { month?: string };
  const m = month || currentMonth();

  const effectiveBuildingId = await resolveBuildingId(buildingId);
  const whereClause = effectiveBuildingId ? { buildingId: effectiveBuildingId } : {};

  const rooms = await prisma.room.findMany({
    where: whereClause,
    include: {
      building: true,
      beds: {
        include: {
          student: { include: { fees: true } }
        }
      }
    },
    orderBy: [{ floor: 'asc' }, { roomNumber: 'asc' }]
  });

  const settings = readSettings();
  const monthlyFee = Number(settings.monthlyFee) || 6000;
  const now = new Date();

  const formatted = rooms.map(r => {
    const sortedBeds = [...r.beds].sort((a, b) => a.bedNumber - b.bedNumber);
    const occupied = r.beds.filter(b => b.status === 'occupied').length;
    return {
      id: r.roomNumber,
      dbId: r.id,
      buildingId: r.buildingId,
      buildingName: r.building?.name || null,
      floor: r.floor,
      capacity: r.beds.length,
      occupied,
      status: occupied === r.beds.length ? 'full' : occupied === 0 ? 'available' : 'partial',
      beds: sortedBeds.map((b, idx) => {
        if (!b.student) {
          return {
            id: b.id,
            bedIndex: idx + 1,
            status: b.status,
            student: null,
            studentDbId: null,
            feeStatus: null,
            studentObj: null
          };
        }
        // Use unified billing helper for accurate fee status
        const monthStatus = getStudentMonthFeeStatus(b.student, m, now, monthlyFee);
        const dueStatus = calculateStudentDueStatus(b.student, monthlyFee, now);
        const { byFeeId } = computeStudentFeePeriods(b.student, monthlyFee, now);
        const feeRecord = (b.student?.fees || [])
          .filter(f => f.month === m && f.status === 'Completed')
          .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0] || null;
        const feePeriod = feeRecord ? byFeeId.get(feeRecord.id) : null;
        const sJoinFormatted = b.student.dateOfJoining
          ? new Date(b.student.dateOfJoining).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
          : null;
        const enrichedFeeRecord = feeRecord ? {
          ...feeRecord,
          monthLabel: monthLabel(feeRecord.month),
          cycleLabel: feePeriod?.cycleRangeLabel || monthStatus.cycleLabel,
          periodLabel: feePeriod?.periodLabel || monthLabel(feeRecord.month),
          cycleRangeLabel: feePeriod?.cycleRangeLabel || monthStatus.cycleLabel,
          coveredMonths: feePeriod?.coveredMonths || []
        } : null;
        return {
          id: b.id,
          bedIndex: idx + 1,
          status: b.status,
          student: b.student.name,
          studentDbId: b.student.id,
          feeStatus: monthStatus.status,
          isPreSettled: Boolean(monthStatus.isPreSettled),
          paidViaAdvance: Boolean(monthStatus.paidViaAdvance),
          advanceCredit: dueStatus.advanceCredit || 0,
          securityDeposit: Number((b.student as any).securityDeposit) || 0,
          cycleLabel: monthStatus.cycleLabel,
          dueDayLabel: monthStatus.cycleDueDay ? getOrdinal(monthStatus.cycleDueDay) : null,
          hasArrears: monthStatus.hasAccumulatedArrears,
          arrearsCount: monthStatus.pendingMonthsCount,
          totalPendingAmount: dueStatus.totalPendingAmount,
          pendingMonths: dueStatus.pendingMonths,
          studentObj: {
            dbId: b.student.id,
            name: b.student.name,
            course: b.student.course,
            branch: b.student.branch,
            rollNumber: b.student.rollNumber,
            phone: b.student.phone,
            parentName: b.student.parentName,
            parentPhone: b.student.parentPhone,
            address: b.student.address,
            dateOfJoiningFormatted: sJoinFormatted,
            feeStatus: monthStatus.status,
            isPreSettled: Boolean(monthStatus.isPreSettled),
            paidViaAdvance: Boolean(monthStatus.paidViaAdvance),
            advanceCredit: dueStatus.advanceCredit || 0,
            securityDeposit: Number((b.student as any).securityDeposit) || 0,
            cycleLabel: monthStatus.cycleLabel,
            feeRecord: enrichedFeeRecord,
            totalPendingAmount: dueStatus.totalPendingAmount,
            amountDue: monthStatus.amountDue,
            pendingMonths: dueStatus.pendingMonths,
            pendingMonthsCount: dueStatus.pendingMonthsCount
          }
        };
      })
    };
  });
  res.json(formatted);
});

app.post('/api/beds/allocate', async (req, res) => {
  const { bedId, studentName, studentId } = req.body;
  let student = null;
  if (studentName) {
    student = await prisma.student.findFirst({
      where: { name: { contains: studentName, mode: 'insensitive' } }
    });
  } else if (studentId) {
    student = await prisma.student.findUnique({ where: { id: studentId } });
  }
  if (!student) return res.status(404).json({ error: 'Student not found. Please check the name and try again.' });

  // Check if student is ALREADY allocated to another room/bed
  const existingBed = await prisma.bed.findFirst({
    where: { studentId: student.id },
    include: { room: true }
  });

  if (existingBed) {
    // If the student is already in the target bed, allow idempotent update
    if (existingBed.id === bedId) {
      return res.json({ ...existingBed, studentName: student.name });
    }
    return res.status(400).json({
      error: `${student.name} is already allocated to Room ${existingBed.room.roomNumber}. Please de-allocate / vacate ${student.name} from Room ${existingBed.room.roomNumber} first before allocating to a new room.`
    });
  }

  const bed = await prisma.bed.update({
    where: { id: bedId },
    data: { status: 'occupied', studentId: student.id }
  });
  res.json({ ...bed, studentName: student.name });
});

app.delete('/api/beds/:bedId/vacate', async (req, res) => {
  const { bedId } = req.params;
  const bed = await prisma.bed.update({
    where: { id: bedId },
    data: { studentId: null, status: 'available' }
  });
  res.json(bed);
});

app.post('/api/beds/deallocate', async (req, res) => {
  try {
    const { bedId } = req.body;
    if (!bedId) return res.status(400).json({ error: 'bedId is required' });
    const bed = await prisma.bed.findUnique({ where: { id: bedId }, include: { student: true, room: true } });
    if (!bed) return res.status(404).json({ error: 'Bed not found' });
    const studentName = bed.student?.name;
    const roomNumber = bed.room?.roomNumber;
    await prisma.bed.update({
      where: { id: bedId },
      data: { studentId: null, status: 'available' }
    });
    res.json({ success: true, message: `Deallocated ${studentName || 'resident'} from Room ${roomNumber}` });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/beds/transfer', async (req, res) => {
  try {
    const { sourceBedId, targetBedId } = req.body;
    if (!sourceBedId || !targetBedId) {
      return res.status(400).json({ error: 'sourceBedId and targetBedId are required' });
    }
    if (sourceBedId === targetBedId) {
      return res.status(400).json({ error: 'Source and target bed are the same' });
    }

    const sourceBed = await prisma.bed.findUnique({ where: { id: sourceBedId }, include: { room: true, student: true } });
    const targetBed = await prisma.bed.findUnique({ where: { id: targetBedId }, include: { room: true, student: true } });

    if (!sourceBed || !sourceBed.studentId) {
      return res.status(400).json({ error: 'Source bed has no resident to move' });
    }
    if (!targetBed) {
      return res.status(404).json({ error: 'Target bed not found' });
    }

    const sourceStudentName = sourceBed.student?.name || 'Resident';
    const sourceRoomNum = sourceBed.room.roomNumber;
    const targetRoomNum = targetBed.room.roomNumber;

    if (targetBed.status === 'occupied') {
      const targetStudentId = targetBed.studentId;
      const targetStudentName = targetBed.student?.name || 'Resident';
      await prisma.$transaction([
        prisma.bed.update({ where: { id: sourceBedId }, data: { studentId: targetStudentId, status: 'occupied' } }),
        prisma.bed.update({ where: { id: targetBedId }, data: { studentId: sourceBed.studentId, status: 'occupied' } })
      ]);
      return res.json({
        success: true,
        message: `Swapped ${sourceStudentName} (Room ${sourceRoomNum}) with ${targetStudentName} (Room ${targetRoomNum})`
      });
    } else {
      await prisma.$transaction([
        prisma.bed.update({ where: { id: sourceBedId }, data: { studentId: null, status: 'available' } }),
        prisma.bed.update({ where: { id: targetBedId }, data: { studentId: sourceBed.studentId, status: 'occupied' } })
      ]);
      return res.json({
        success: true,
        message: `Moved ${sourceStudentName} to Room ${targetRoomNum} (Bed ${targetBed.bedNumber})`
      });
    }
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// ─── FEES ─────────────────────────────────────────────────────────────────────
// Record a payment (with duplicate-month check)
app.post('/api/fees/pay', async (req, res) => {
  const { studentId, amount, method, upiProvider, transactionRef, date, month } = req.body;
  const rawMonth = month || currentMonth();
  const isOpeningSettlement = rawMonth === 'OPENING';
  const paymentDateObj = date ? new Date(date) : new Date();
  const storageMonth = isOpeningSettlement ? toMonthString(paymentDateObj) : rawMonth;
  const settings = readSettings();
  try {
    // Check student and calculate ledger before payment
    const studentBefore = await prisma.student.findUnique({
      where: { id: studentId },
      include: { beds: { include: { room: { include: { building: true } } } }, fees: true }
    });
    if (!studentBefore) {
      return res.status(404).json({ error: 'Student not found' });
    }

    const ledgerBefore = computeStudentBillingLedger(studentBefore, undefined, new Date());
    const standardFeeForMonth = isOpeningSettlement
      ? (ledgerBefore.pendingCycles.find(c => c.month === 'OPENING')?.remainingDue || getMonthlyFeeForMonth(storageMonth, settings))
      : getMonthlyFeeForMonth(storageMonth, settings);
    const finalAmount = (amount !== undefined && amount !== null && !isNaN(Number(amount)) && Number(amount) > 0)
      ? Number(amount)
      : standardFeeForMonth;

    // If settling from held Security Advance, verify sufficient balance
    const heldAdvanceBefore = Number((studentBefore as any).securityDeposit) || 0;
    const isUsingAdvance = method === 'Advance';
    if (isUsingAdvance) {
      if (heldAdvanceBefore <= 0) {
        return res.status(400).json({ error: 'This student has no Advance Held balance available.' });
      }
      if (finalAmount > heldAdvanceBefore) {
        return res.status(400).json({
          error: `Requested amount (₹${finalAmount.toLocaleString('en-IN')}) exceeds Advance Held (₹${heldAdvanceBefore.toLocaleString('en-IN')}).`
        });
      }
    }

    const existing = await prisma.fee.findFirst({ where: { studentId, month: storageMonth } });

    // Block payment only if the student has NO outstanding dues at all AND storageMonth was already completed
    if (existing && existing.status === 'Completed' && ledgerBefore.totalRemainingDue === 0) {
      return res.status(409).json({
        error: `Fee for ${monthLabel(storageMonth)} has already been paid and all outstanding dues are cleared.`,
        existing
      });
    }

    let fee;
    // Generate a static receipt number YYMM-XXX based on the fee's storageMonth (e.g. 2609-001)
    const generatedReceiptNo = await generateNextReceiptNo(prisma, storageMonth);

    if (existing && existing.status === 'Pending') {
      fee = await prisma.fee.update({
        where: { id: existing.id },
        data: {
          amount: finalAmount,
          method,
          upiProvider: upiProvider || null,
          transactionRef: transactionRef || null,
          status: 'Completed',
          date: paymentDateObj,
          receiptNo: (existing as any).receiptNo || generatedReceiptNo
        } as any
      });
    } else {
      fee = await prisma.fee.create({
        data: {
          studentId,
          month: storageMonth,
          amount: finalAmount,
          method,
          upiProvider: upiProvider || null,
          transactionRef: transactionRef || null,
          status: 'Completed',
          date: paymentDateObj,
          receiptNo: generatedReceiptNo
        } as any
      });
    }

    // Recompute and sync Student.feeStatus & deduct Advance Held if paid from Advance
    const updatedForStatus = await prisma.student.findUnique({
      where: { id: studentId },
      include: { beds: { include: { room: { include: { building: true } } } }, fees: true }
    });
    let updatedLedger = ledgerBefore;
    let remainingSecurityDeposit = heldAdvanceBefore;
    if (updatedForStatus) {
      updatedLedger = computeStudentBillingLedger(updatedForStatus, undefined, new Date());
      remainingSecurityDeposit = isUsingAdvance ? Math.max(0, heldAdvanceBefore - finalAmount) : heldAdvanceBefore;
      await prisma.student.update({
        where: { id: studentId },
        data: {
          feeStatus: updatedLedger.totalRemainingDue === 0 ? 'Paid' : 'Pending',
          ...(isUsingAdvance ? { securityDeposit: remainingSecurityDeposit } : {})
        }
      });
    }
    // Bust finance summary cache so Finance page reflects updated totals immediately
    invalidateFinanceCache();

    // Fetch full student & room info for PDF & WhatsApp dispatch
    const student = await prisma.student.findUnique({
      where: { id: studentId },
      include: { beds: { include: { room: true } }, fees: true }
    });

    if (student) {
      const settings = readSettings();
      const bed = student.beds[0] || null;
      const receiptNo = fee.receiptNo || generatedReceiptNo;
      const formattedDate = fee.date ? fee.date.toLocaleDateString('en-IN') : new Date().toLocaleDateString('en-IN');
      const label = isOpeningSettlement ? 'Previous Balance Settlement' : monthLabel(storageMonth);
      const joinDate = student.dateOfJoining ? new Date(student.dateOfJoining) : new Date();
      const joinDay = joinDate.getDate() || 1;
      const cycle = getCycleForMonth(joinDay, storageMonth);
      const { byFeeId } = computeStudentFeePeriods(student, Number(settings.monthlyFee) || 6000, new Date());
      const feePeriod = byFeeId.get(fee.id);
      const receiptPeriodLabel = feePeriod?.periodLabel || label;
      const receiptCycleLabel = feePeriod?.cycleRangeLabel || (isOpeningSettlement ? 'Brought Forward Dues' : cycle.cycleLabel);

      // 1. Generate PDF Receipt Buffer
      try {
        const pdfBuffer = await generateFeeReceiptPDFBuffer({
          receiptNo,
          paymentDate: formattedDate,
          monthLabel: receiptPeriodLabel,
          cycleLabel: receiptCycleLabel,
          amount: finalAmount,
          remainingBalance: updatedLedger.totalRemainingDue,
          method,
          upiProvider: upiProvider || null,
          transactionRef: transactionRef || null,
          studentName: student.name,
          studentPhone: student.phone,
          rollNumber: student.rollNumber,
          course: student.course,
          roomName: bed ? bed.room.roomNumber : 'Unallocated',
          bedNumber: bed ? bed.bedNumber : null,
          hostelName: settings.hostelName,
          hostelPhone: settings.hostelPhone,
          hostelEmail: settings.hostelEmail,
          hostelAddress: settings.hostelAddress
        });

        // 2. Store binary PDF in PostgreSQL Receipt table (pdfData Bytes)
        await prisma.receipt.upsert({
          where: { feeId: fee.id },
          update: { pdfData: pdfBuffer },
          create: {
            feeId: fee.id,
            receiptNo,
            fileName: `Receipt_${receiptNo}.pdf`,
            mimeType: 'application/pdf',
            pdfData: pdfBuffer
          }
        });
        console.log(`[PostgreSQL Bucket]: PDF Receipt ${receiptNo} stored in database for Fee ${fee.id}`);

        let lastEmailSuccess: boolean | null = null;
        let lastEmailError: string | null = null;

        // 3. Dispatch Detailed Invoice & PDF Receipt via Email (student + optional hostel owner copy)
        if (student.name) {
          const targetEmails = new Set<string>();
          const ownerCopyEmail = (settings.hostelEmail || process.env.EMAIL_ADDRESS || '').trim();
          if (ownerCopyEmail && ownerCopyEmail.includes('@')) {
            targetEmails.add(ownerCopyEmail);
          }
          if (student.email && student.email.trim().includes('@')) {
            targetEmails.add(student.email.trim());
          }

          for (const emailTo of targetEmails) {
            const emailRes = await sendPaymentReceiptEmail({
              to: emailTo,
              studentName: student.name,
              studentPhone: student.phone,
              rollNumber: student.rollNumber,
              roomName: bed ? bed.room.roomNumber : 'Unallocated',
              bedNumber: bed ? bed.bedNumber : null,
              receiptNo,
              amount: finalAmount,
              remainingBalance: updatedLedger.totalRemainingDue,
              monthLabel: receiptCycleLabel ? `${receiptPeriodLabel} (${receiptCycleLabel})` : receiptPeriodLabel,
              paymentDate: formattedDate,
              method,
              upiProvider: upiProvider || null,
              transactionRef: transactionRef || null,
              hostelName: settings.hostelName,
              hostelPhone: settings.hostelPhone,
              hostelEmail: settings.hostelEmail,
              hostelAddress: settings.hostelAddress,
              fileName: `Receipt_${receiptNo}.pdf`,
              pdfBuffer
            });

            if (emailRes.success) {
              lastEmailSuccess = true;
              await prisma.fee.update({
                where: { id: fee.id },
                data: { whatsappStatus: 'SENT_EMAIL' }
              });
              console.log(`[Email Dispatch]: Fee ${fee.id} detailed receipt & invoice sent successfully to ${emailTo}`);
            } else {
              lastEmailSuccess = false;
              lastEmailError = emailRes.error || 'Failed to dispatch email';
              await prisma.fee.update({
                where: { id: fee.id },
                data: { whatsappStatus: 'FAILED_EMAIL' }
              });
              console.warn(`[Email Dispatch Warning]: Fee ${fee.id} email delivery failed to ${emailTo}: ${emailRes.error}`);
            }
          }
        }

        return res.json({
          ...fee,
          monthLabel: label,
          totalRemainingDue: updatedLedger.totalRemainingDue,
          pendingMonthsCount: updatedLedger.pendingCycles.length,
          advanceCredit: updatedLedger.advanceCredit,
          securityDeposit: remainingSecurityDeposit,
          emailStatus: lastEmailSuccess === true ? 'SENT' : (lastEmailSuccess === false ? 'FAILED' : 'SKIPPED'),
          emailError: lastEmailError || undefined
        });

      } catch (pdfErr: any) {
        console.error('[PDF Generation / Dispatch Error]:', pdfErr.message);
      }
    }

    res.json({
      ...fee,
      monthLabel: isOpeningSettlement ? 'Previous Balance Settlement' : monthLabel(storageMonth),
      totalRemainingDue: updatedLedger.totalRemainingDue,
      pendingMonthsCount: updatedLedger.pendingCycles.length,
      advanceCredit: updatedLedger.advanceCredit,
      securityDeposit: remainingSecurityDeposit
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to record payment: ' + err.message });
  }
});

// Remove a payment (unpay)
app.post('/api/fees/unpay', async (req, res) => {
  const { studentId, month } = req.body;
  const m = month || currentMonth();
  try {
    const existing = await prisma.fee.findFirst({ where: { studentId, month: m } });
    if (existing) {
      await prisma.fee.delete({ where: { id: existing.id } });

      // Recompute and sync Student.feeStatus after deletion (and restore Advance Held if paid via Advance)
      const updatedStudent = await prisma.student.findUnique({
        where: { id: studentId },
        include: {
          beds: { include: { room: { include: { building: true } } } },
          fees: true
        }
      });
      if (updatedStudent) {
        const updatedLedger = computeStudentBillingLedger(updatedStudent, undefined, new Date());
        const restoredDeposit = existing.method === 'Advance'
          ? (Number((updatedStudent as any).securityDeposit) || 0) + (Number(existing.amount) || 0)
          : undefined;
        await prisma.student.update({
          where: { id: studentId },
          data: {
            feeStatus: updatedLedger.totalRemainingDue === 0 ? 'Paid' : 'Pending',
            ...(restoredDeposit !== undefined ? { securityDeposit: restoredDeposit } : {})
          }
        });
      }
      // Bust finance summary cache so Finance page reflects updated totals immediately
      invalidateFinanceCache();

      return res.json({ success: true });
    }
    return res.status(404).json({ error: 'Fee record not found' });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to unpay fee: ' + err.message });
  }
});

// Send or resend an official fee receipt email on demand
app.post('/api/fees/:feeId/email-receipt', async (req, res) => {
  try {
    const { feeId } = req.params;
    const { to } = req.body;

    const fee = await prisma.fee.findUnique({
      where: { id: feeId },
      include: {
        student: {
          include: {
            beds: { include: { room: true } },
            fees: true
          }
        },
        receipt: true
      }
    });

    if (!fee) {
      return res.status(404).json({ error: 'Fee record not found' });
    }

    const settings = readSettings();
    const bed = fee.student.beds[0] || null;
    const receiptNo = fee.receiptNo || 'REC-' + fee.id.substring(0, 8);
    const label = monthLabel(fee.month);
    const formattedDate = fee.date ? fee.date.toLocaleDateString('en-IN') : new Date().toLocaleDateString('en-IN');
    const joinDate = fee.student.dateOfJoining ? new Date(fee.student.dateOfJoining) : new Date();
    const joinDay = joinDate.getDate() || 1;
    const cycle = getCycleForMonth(joinDay, fee.month || currentMonth());
    const { ledger: studentLedger, byFeeId } = computeStudentFeePeriods(fee.student, Number(settings.monthlyFee) || 6000, new Date());
    const feePeriod = byFeeId.get(fee.id);
    const receiptPeriodLabel = feePeriod?.periodLabel || label;
    const receiptCycleLabel = feePeriod?.cycleRangeLabel || cycle.cycleLabel;

    // Get or generate PDF Buffer
    let pdfBuffer: Buffer;
    if (fee.receipt && fee.receipt.pdfData) {
      pdfBuffer = Buffer.from(fee.receipt.pdfData);
    } else {
      pdfBuffer = await generateFeeReceiptPDFBuffer({
        receiptNo,
        paymentDate: formattedDate,
        monthLabel: receiptPeriodLabel,
        cycleLabel: receiptCycleLabel,
        amount: Number(fee.amount),
        remainingBalance: studentLedger.totalRemainingDue,
        method: fee.method,
        upiProvider: fee.upiProvider || null,
        transactionRef: fee.transactionRef || null,
        studentName: fee.student.name,
        studentPhone: fee.student.phone,
        rollNumber: fee.student.rollNumber,
        course: fee.student.course,
        roomName: bed ? bed.room.roomNumber : 'Unallocated',
        bedNumber: bed ? bed.bedNumber : null,
        hostelName: settings.hostelName,
        hostelPhone: settings.hostelPhone,
        hostelEmail: settings.hostelEmail,
        hostelAddress: settings.hostelAddress
      });

      await prisma.receipt.upsert({
        where: { feeId: fee.id },
        update: { pdfData: pdfBuffer },
        create: {
          feeId: fee.id,
          receiptNo,
          fileName: `Receipt_${receiptNo}.pdf`,
          mimeType: 'application/pdf',
          pdfData: pdfBuffer
        }
      });
    }

    const emailTo = (to || fee.student.email || settings.hostelEmail || process.env.EMAIL_ADDRESS || '').trim();
    if (!emailTo || !emailTo.includes('@')) {
      return res.status(400).json({ error: 'No recipient email found. Add student email or configure Hostel Email in Settings.' });
    }
    const emailRes = await sendPaymentReceiptEmail({
      to: emailTo,
      studentName: fee.student.name,
      studentPhone: fee.student.phone,
      rollNumber: fee.student.rollNumber,
      roomName: bed ? bed.room.roomNumber : 'Unallocated',
      bedNumber: bed ? bed.bedNumber : null,
      receiptNo,
      amount: Number(fee.amount),
      remainingBalance: studentLedger.totalRemainingDue,
      monthLabel: receiptCycleLabel ? `${receiptPeriodLabel} (${receiptCycleLabel})` : receiptPeriodLabel,
      paymentDate: formattedDate,
      method: fee.method,
      upiProvider: fee.upiProvider || null,
      transactionRef: fee.transactionRef || null,
      hostelName: settings.hostelName,
      hostelPhone: settings.hostelPhone,
      hostelEmail: settings.hostelEmail,
      hostelAddress: settings.hostelAddress,
      fileName: `Receipt_${receiptNo}.pdf`,
      pdfBuffer
    });

    if (!emailRes.success) {
      return res.status(500).json({ error: 'Failed to send email: ' + emailRes.error });
    }

    await prisma.fee.update({
      where: { id: fee.id },
      data: { whatsappStatus: 'SENT_EMAIL' }
    });

    res.json({
      success: true,
      message: `Receipt sent successfully to ${emailTo}`,
      receiptNo,
      studentName: fee.student.name,
      to: emailTo
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Failed to dispatch receipt: ' + err.message });
  }
});

// Trigger a test email receipt to the configured hostel/admin email
app.post('/api/fees/test-email-receipt', async (req, res) => {
  try {
    const settings = readSettings();
    const to = (req.body?.to || settings.hostelEmail || process.env.EMAIL_ADDRESS || '').trim();
    if (!to || !to.includes('@')) {
      return res.status(400).json({ error: 'Specify recipient email or configure Hostel Email / EMAIL_ADDRESS.' });
    }
    // Find any completed fee or latest student
    const sampleFee = await prisma.fee.findFirst({
      where: { status: 'Completed' },
      include: {
        student: {
          include: {
            beds: { include: { room: true } }
          }
        },
        receipt: true
      },
      orderBy: { date: 'desc' }
    });

    let studentName = 'Rahul Sharma';
    let roomName = '101';
    let bedNumber = 1;
    let amount = 6500;
    let method = 'UPI';
    let upiProvider = 'Google Pay';
    let transactionRef = 'UPI-' + Math.floor(10000000 + Math.random() * 90000000);
    let receiptNo = 'REC-' + new Date().getFullYear() + '10-099';
    let label = 'October 2026';
    let formattedDate = new Date().toLocaleDateString('en-IN');
    let studentPhone = '+91 98765 43210';
    let rollNumber = 'MH-2026-042';

    if (sampleFee && sampleFee.student) {
      studentName = sampleFee.student.name;
      const bed = sampleFee.student.beds[0] || null;
      roomName = bed ? bed.room.roomNumber : '101';
      bedNumber = bed ? bed.bedNumber : 1;
      amount = sampleFee.amount;
      method = sampleFee.method;
      upiProvider = sampleFee.upiProvider || 'Google Pay';
      transactionRef = sampleFee.transactionRef || 'UPI-' + Math.floor(10000000 + Math.random() * 90000000);
      receiptNo = sampleFee.receiptNo || receiptNo;
      label = monthLabel(sampleFee.month);
      formattedDate = sampleFee.date ? sampleFee.date.toLocaleDateString('en-IN') : formattedDate;
      studentPhone = sampleFee.student.phone || studentPhone;
      rollNumber = sampleFee.student.rollNumber || rollNumber;
    }

    const pdfBuffer = await generateFeeReceiptPDFBuffer({
      receiptNo,
      paymentDate: formattedDate,
      monthLabel: label,
      amount,
      method,
      upiProvider,
      transactionRef,
      studentName,
      studentPhone,
      rollNumber,
      course: 'B.Tech',
      roomName,
      bedNumber,
      hostelName: settings.hostelName,
      hostelPhone: settings.hostelPhone,
      hostelEmail: settings.hostelEmail,
      hostelAddress: settings.hostelAddress
    });

    const emailRes = await sendPaymentReceiptEmail({
      to,
      studentName,
      studentPhone,
      rollNumber,
      roomName,
      bedNumber,
      receiptNo,
      amount,
      monthLabel: label,
      paymentDate: formattedDate,
      method,
      upiProvider,
      transactionRef,
      hostelName: settings.hostelName,
      hostelPhone: settings.hostelPhone,
      hostelEmail: settings.hostelEmail,
      hostelAddress: settings.hostelAddress,
      fileName: `Receipt_${receiptNo}.pdf`,
      pdfBuffer
    });

    if (!emailRes.success) {
      return res.status(500).json({ error: 'Failed to send test email: ' + emailRes.error });
    }

    res.json({
      success: true,
      message: `Test payment invoice & PDF receipt sent successfully to ${to}`,
      receiptNo,
      studentName,
      amount,
      month: label,
      to
    });
  } catch (err: any) {
    res.status(500).json({ error: 'Test email failed: ' + err.message });
  }
});

// Get monthly transactions — defaults to current month for performance, pass month= to filter
app.get('/api/fees/transactions', async (req, res) => {
  const { month, all, buildingId } = req.query as { month?: string; all?: string; buildingId?: string };
  // Default to current month unless 'all=true' is explicitly passed
  const where: any = all === 'true' ? {} : { month: month || currentMonth() };
  if (buildingId && buildingId !== 'all') {
    where.student = {
      OR: [
        { beds: { some: { room: { buildingId } } } },
        { beds: { none: {} } }
      ]
    };
  }

  const txs = await prisma.fee.findMany({
    where,
    include: { student: { include: { beds: { include: { room: true } }, fees: true } } },
    orderBy: { date: 'desc' },
    take: 100 // cap results for performance
  });
  const settings = readSettings();
  const monthlyFee = Number(settings.monthlyFee) || 6000;
  const now = new Date();
  const periodCache = new Map<string, ReturnType<typeof computeStudentFeePeriods>>();

  res.json(txs.map(t => {
    let periodInfo = periodCache.get(t.studentId);
    if (!periodInfo) {
      periodInfo = computeStudentFeePeriods(t.student, monthlyFee, now);
      periodCache.set(t.studentId, periodInfo);
    }
    const feePeriod = periodInfo.byFeeId.get(t.id);
    const joinDay = t.student.dateOfJoining ? (new Date(t.student.dateOfJoining).getDate() || 1) : 1;
    const fallbackCycle = t.month && /^\d{4}-\d{2}$/.test(t.month) ? getCycleForMonth(joinDay, t.month).cycleLabel : '';
    const sJoinFormatted = t.student.dateOfJoining
      ? new Date(t.student.dateOfJoining).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
      : null;

    return {
      id: t.id,
      studentId: t.studentId,
      student: t.student.name,
      course: t.student.course,
      branch: t.student.branch,
      rollNumber: t.student.rollNumber,
      dateOfJoiningFormatted: sJoinFormatted,
      address: t.student.address,
      phone: t.student.phone,
      parentPhone: t.student.parentPhone,
      room: t.student.beds.length > 0 ? t.student.beds[0].room.roomNumber : 'Unallocated',
      bedNumber: t.student.beds.length > 0 ? t.student.beds[0].bedNumber : null,
      month: t.month,
      monthLabel: monthLabel(t.month),
      cycleLabel: feePeriod?.cycleRangeLabel || fallbackCycle,
      periodLabel: feePeriod?.periodLabel || monthLabel(t.month),
      cycleRangeLabel: feePeriod?.cycleRangeLabel || fallbackCycle,
      coveredMonths: feePeriod?.coveredMonths || [],
      remainingBalance: periodInfo.ledger.totalRemainingDue,
      totalPendingAmount: periodInfo.ledger.totalRemainingDue,
      advanceCredit: periodInfo.ledger.advanceCredit || 0,
      securityDeposit: Number((t.student as any).securityDeposit) || 0,
      amount: t.amount,
      date: t.date.toISOString().split('T')[0],
      method: t.method,
      upiProvider: t.upiProvider,
      transactionRef: t.transactionRef,
      receiptNo: (t as any).receiptNo || null,
      whatsappStatus: (t as any).whatsappStatus || null,
      whatsappMsgId: (t as any).whatsappMsgId || null,
      status: t.status
    };
  }));
});

// Get per-student full payment history
app.get('/api/fees/student/:id', async (req, res) => {
  const fees = await prisma.fee.findMany({
    where: { studentId: req.params.id },
    orderBy: { month: 'desc' }
  });
  res.json(fees.map(f => ({
    ...f,
    monthLabel: monthLabel(f.month),
    date: f.date.toISOString().split('T')[0]
  })));
});

// Monthly summary: all students + their fee status for a given month (optimized DB filtering)
app.get('/api/fees/monthly-status', async (req, res) => {
  const { month, buildingId } = req.query as { month?: string; buildingId?: string };
  const m = month || currentMonth();
  const settings = readSettings();
  const monthlyFee = Number(settings.monthlyFee) || 6000;

  const effectiveBuildingId = await resolveBuildingId(buildingId);
  const studentWhere: any = effectiveBuildingId
    ? {
        status: 'Active',
        OR: [
          { beds: { some: { room: { buildingId: effectiveBuildingId } } } },
          { beds: { none: {} } }
        ]
      }
    : { status: 'Active' };

  const students = await prisma.student.findMany({
    where: studentWhere,
    include: {
      beds: { include: { room: true } },
      fees: true
    }
  });

  const now = new Date();

  const mapped = students.map(s => {
    const feeRecord = s.fees
      .filter(f => f.month === m && f.status === 'Completed')
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())[0] || null;
    const bed = s.beds[0] || null;
    const dueStatus = calculateStudentDueStatus(s, monthlyFee, now);
    const monthStatus = getStudentMonthFeeStatus(s, m, now, monthlyFee);
    const { byFeeId } = computeStudentFeePeriods(s, monthlyFee, now);
    const feePeriod = feeRecord ? byFeeId.get(feeRecord.id) : null;

    const sJoinDate = s.dateOfJoining ? new Date(s.dateOfJoining) : new Date();
    const joiningMonthLabel = sJoinDate.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
    const dateOfJoiningFormatted = sJoinDate.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    const isBeforeJoining = monthStatus.status === 'Not Enrolled';

    return {
      studentId: s.id,
      name: s.name,
      course: s.course,
      branch: s.branch,
      rollNumber: s.rollNumber,
      address: s.address,
      phone: s.phone,
      parentPhone: s.parentPhone,
      room: bed ? bed.room.roomNumber : 'Unallocated',
      bedNumber: bed ? bed.bedNumber : null,
      month: m,
      monthLabel: monthLabel(m),
      dateOfJoining: s.dateOfJoining,
      billingStartMonth: (s as any).billingStartMonth || null,
      openingBalance: Number((s as any).openingBalance) || 0,
      advanceCredit: dueStatus.advanceCredit || 0,
      securityDeposit: Number((s as any).securityDeposit) || 0,
      dateOfJoiningFormatted,
      joiningMonthLabel,
      isBeforeJoining,
      isPreSettled: Boolean(monthStatus.isPreSettled),
      paidViaAdvance: Boolean(monthStatus.paidViaAdvance),
      dueDayOfMonth: dueStatus.dueDayOfMonth,
      dueDayLabel: dueStatus.dueDayLabel,
      nextDueDate: dueStatus.nextDueDate,
      pendingMonthsCount: isBeforeJoining ? 0 : dueStatus.pendingMonthsCount,
      pendingMonths: isBeforeJoining ? [] : dueStatus.pendingMonths,
      pendingMonthsList: isBeforeJoining ? [] : dueStatus.pendingMonths.map(p => p.monthLabel),
      totalPendingAmount: isBeforeJoining ? 0 : dueStatus.totalPendingAmount,
      remainingBalance: isBeforeJoining ? 0 : dueStatus.totalPendingAmount,
      feeStatus: monthStatus.status,
      cycleLabel: feePeriod?.cycleRangeLabel || monthStatus.cycleLabel,
      periodLabel: feePeriod?.periodLabel || monthLabel(m),
      cycleRangeLabel: feePeriod?.cycleRangeLabel || monthStatus.cycleLabel,
      coveredMonths: feePeriod?.coveredMonths || [],
      hasArrears: dueStatus.pendingMonthsCount > 0,
      amount: feeRecord?.amount || (isBeforeJoining || monthStatus.isPreSettled ? 0 : (monthStatus.amountDue || getMonthlyFeeForMonth(m, settings))),
      paymentDate: feeRecord && feeRecord.status === 'Completed' ? feeRecord.date.toISOString().split('T')[0] : null,
      method: feeRecord?.method || null,
      upiProvider: feeRecord?.upiProvider || null,
      transactionRef: feeRecord?.transactionRef || null,
      feeRecordId: feeRecord?.id || null,
      receiptNo: (feeRecord as any)?.receiptNo || null,
      whatsappStatus: (feeRecord as any)?.whatsappStatus || null,
      whatsappMsgId: (feeRecord as any)?.whatsappMsgId || null
    };
  });

  // Sort: Pending students to top, ordered by highest pending months count desc, then Upcoming, Paid, Not Enrolled
  const statusPriority: Record<string, number> = { Pending: 0, Upcoming: 1, Paid: 2, 'Not Enrolled': 3 };
  mapped.sort((a, b) => {
    const diff = (statusPriority[a.feeStatus] ?? 99) - (statusPriority[b.feeStatus] ?? 99);
    if (diff !== 0) return diff;
    if (b.pendingMonthsCount !== a.pendingMonthsCount) {
      return b.pendingMonthsCount - a.pendingMonthsCount;
    }
    return a.name.localeCompare(b.name);
  });

  res.json(mapped);
});

// Reports: Fee report for a month
app.get('/api/reports/fees', async (req, res) => {
  const { month, buildingId } = req.query as { month?: string; buildingId?: string };
  const m = month || currentMonth();
  const effectiveBuildingId = await resolveBuildingId(buildingId);
  // Include all statuses — unallocated students are included explicitly
  const studentWhere: any = effectiveBuildingId
    ? {
        OR: [
          { beds: { some: { room: { buildingId: effectiveBuildingId } } } },
          { beds: { none: {} } }
        ]
      }
    : {};
  const settings = readSettings();
  const monthlyFee = getMonthlyFeeForMonth(m, settings);
  const now = new Date();

  const students = await prisma.student.findMany({
    where: studentWhere,
    include: {
      beds: { include: { room: true } },
      fees: true
    }
  });

  const rows = students.map(s => {
    const fee = s.fees.find(f => f.month === m && f.status === 'Completed') || null;
    if (s.status === 'Deactivated' && !fee) return null;
    const monthStatus = getStudentMonthFeeStatus(s, m, now, monthlyFee);
    // Skip residents who were not yet admitted in this month
    if (monthStatus.status === 'Not Enrolled') return null;
    const bed = s.beds[0] || null;
    return {
      name: s.name, course: s.course, branch: s.branch, year: s.year,
      address: s.address, phone: s.phone, parentPhone: s.parentPhone,
      room: bed ? bed.room.roomNumber : 'Unallocated',
      bedNumber: bed ? bed.bedNumber : null,
      feeStatus: monthStatus.status,
      cycleLabel: monthStatus.cycleLabel,
      amount: fee?.amount || monthlyFee,
      paymentDate: fee?.date?.toISOString().split('T')[0] || null,
      method: fee?.method || null,
      upiProvider: fee?.upiProvider || null,
      transactionRef: fee?.transactionRef || null,
      receiptNo: (fee as any)?.receiptNo || null,
      month: m, monthLabel: monthLabel(m)
    };
  }).filter(Boolean);

  res.json(rows);
});

// Reports: Room occupancy
app.get('/api/reports/rooms', async (req, res) => {
  const { buildingId } = req.query as { buildingId?: string };
  const roomWhere: any = (buildingId && buildingId !== 'all') ? { buildingId } : {};
  const rooms = await prisma.room.findMany({
    where: roomWhere,
    include: { building: true, beds: { include: { student: true } } }
  });
  res.json(rooms.map(r => {
    const occupied = r.beds.filter(b => b.status === 'occupied').length;
    return {
      building: r.building.name, floor: r.floor, room: r.roomNumber,
      capacity: r.beds.length, occupied,
      available: r.beds.length - occupied,
      occupancyPct: Math.round((occupied / r.beds.length) * 100)
    };
  }));
});

// Reports: Student report
app.get('/api/reports/students', async (req, res) => {
  const { buildingId } = req.query as { buildingId?: string };
  const studentWhere: any = (buildingId && buildingId !== 'all')
    ? {
        OR: [
          { beds: { some: { room: { buildingId } } } },
          { beds: { none: {} } }
        ]
      }
    : {};
  const students = await prisma.student.findMany({
    where: studentWhere,
    include: { beds: { include: { room: true } } }
  });
  res.json(students.map(s => {
    const bed = s.beds[0] || null;
    return {
      name: s.name, course: s.course, branch: s.branch, year: s.year,
      rollNumber: s.rollNumber, phone: s.phone, email: s.email,
      room: bed ? bed.room.roomNumber : 'Unallocated',
      bedNumber: bed ? bed.bedNumber : null,
      admissionDate: s.dateOfJoining?.toISOString().split('T')[0] || null,
      status: s.status,
      deactivatedAt: (s as any).deactivatedAt?.toISOString().split('T')[0] || null
    };
  }));
});

// Reports: Complaints
app.get('/api/reports/complaints', async (req, res) => {
  const complaints = await prisma.complaint.findMany({
    include: { student: { include: { beds: { include: { room: true } } } } },
    orderBy: { date: 'desc' }
  });
  res.json(complaints.map(c => ({
    title: c.title, description: c.description,
    student: c.student.name,
    room: c.student.beds[0]?.room.roomNumber || 'N/A',
    priority: c.priority, status: c.status,
    date: c.date.toISOString().split('T')[0]
  })));
});

// ─── COMPLAINTS (optimized — only select needed student fields) ─────────────
app.get('/api/complaints', async (req, res) => {
  const complaints = await prisma.complaint.findMany({
    include: {
      student: {
        select: {
          name: true,
          beds: { select: { room: { select: { roomNumber: true } } }, take: 1 }
        }
      }
    },
    orderBy: { date: 'desc' }
  });
  res.json(complaints.map(c => ({
    id: c.id,
    title: c.title,
    description: c.description || '',
    room: c.student.beds.length > 0 ? c.student.beds[0].room.roomNumber : 'N/A',
    student: c.student.name,
    priority: c.priority,
    status: c.status,
    date: c.date.toISOString().split('T')[0]
  })));
});

app.post('/api/complaints', async (req, res) => {
  const { title, description, student, priority } = req.body;
  let stu = await prisma.student.findFirst({ where: { name: { contains: student, mode: 'insensitive' } } });
  if (!stu) return res.status(404).json({ error: 'Student not found.' });
  const complaint = await prisma.complaint.create({
    data: { title, description, priority, status: 'pending', studentId: stu.id }
  });
  res.json(complaint);
});

app.put('/api/complaints/:id/status', async (req, res) => {
  const { id } = req.params;
  const { status } = req.body;
  const complaint = await prisma.complaint.update({ where: { id }, data: { status } });
  res.json(complaint);
});



// ─── BUILDING MANAGEMENT ─────────────────────────────────────────────────────
async function getBuildingOccupancy(id: string) {
  const building = await prisma.building.findUnique({
    where: { id },
    include: { rooms: { include: { beds: true } } }
  });
  if (!building) return null;
  const occupiedCount = building.rooms.reduce(
    (sum, room) => sum + room.beds.filter(b => b.status === 'occupied' || Boolean(b.studentId)).length,
    0
  );
  return { building, occupiedCount };
}

// Send 6-digit Email OTP before deleting a building
app.post('/api/buildings/:id/send-delete-otp', async (req, res) => {
  const id = String(req.params.id);
  if (!checkRateLimit(`otp:building-delete:${id}`, 5, 15 * 60 * 1000)) {
    return res.status(429).json({ success: false, error: 'Too many OTP requests. Please wait a few minutes.' });
  }
  try {
    const found = await getBuildingOccupancy(id);
    if (!found) {
      return res.status(404).json({ success: false, error: 'Building not found' });
    }
    const { building, occupiedCount } = found;
    if (occupiedCount > 0) {
      return res.status(400).json({
        success: false,
        error: `Cannot delete "${building.name}". It currently has ${occupiedCount} occupied bed(s). Please vacate or transfer those residents first.`
      });
    }

    const settings = readSettings();
    const targetEmail = (settings.hostelEmail || process.env.EMAIL_ADDRESS || '').trim();
    if (!targetEmail || !targetEmail.includes('@')) {
      return res.status(400).json({
        success: false,
        error: 'No admin/hostel email configured. Set Hostel Email in Settings first.'
      });
    }

    const { otp } = issueScopedOtp(`delete-building:${id}`, targetEmail);
    const hostel = settings.hostelName || 'VMR Hostel';
    const emailRes = await sendSecurityOtpEmail({
      targetEmail,
      hostel,
      subject: `${hostel} - Delete Building Verification OTP (${otp})`,
      heading: 'Confirm Building Deletion',
      intro: `Use the verification code below to permanently delete building "${building.name}" (${building.rooms.length} room(s)):`,
      otp,
      plainText: `Your 6-digit OTP to permanently delete building "${building.name}" (${building.rooms.length} room(s)) in ${hostel} is: ${otp}\n\nThis OTP expires in 10 minutes. If you did not request this, ignore this email.`
    });

    if (!emailRes.success) {
      return res.status(502).json({
        success: false,
        error: `Failed to send OTP email: ${emailRes.error || 'Email service error'}`
      });
    }

    return res.json({
      success: true,
      maskedEmail: maskEmail(targetEmail),
      expiresInMinutes: 10,
      message: `6-digit OTP sent to ${maskEmail(targetEmail)}`
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err.message });
  }
});

// Delete a building (requires no occupied beds + valid Email OTP)
app.delete('/api/buildings/:id', async (req, res) => {
  const id = String(req.params.id);
  const otp = String(req.body?.otp ?? req.query?.otp ?? '');
  try {
    const found = await getBuildingOccupancy(id);
    if (!found) {
      return res.status(404).json({ success: false, error: 'Building not found' });
    }
    const { building, occupiedCount } = found;
    if (occupiedCount > 0) {
      return res.status(400).json({
        success: false,
        error: `Cannot delete "${building.name}". It currently has ${occupiedCount} occupied bed(s). Please vacate or transfer those residents first.`
      });
    }

    const otpCheck = verifyScopedOtp(`delete-building:${id}`, otp);
    if (!otpCheck.valid) {
      return res.status(400).json({ success: false, error: otpCheck.error });
    }

    const roomIds = building.rooms.map(r => r.id);
    await prisma.$transaction(async (tx) => {
      if (roomIds.length > 0) {
        await tx.bed.deleteMany({ where: { roomId: { in: roomIds } } });
        await tx.room.deleteMany({ where: { buildingId: id } });
      }
      await tx.building.delete({ where: { id } });
    });

    invalidateFinanceCache();
    res.json({ success: true, message: `Building "${building.name}" deleted successfully` });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Floor Plan API: get full building floor structure
app.get('/api/floor-plan/:buildingId', async (req, res) => {
  const { buildingId } = req.params;
  const rooms = await prisma.room.findMany({
    where: { buildingId },
    include: {
      beds: {
        include: { student: true }
      }
    },
    orderBy: [{ floor: 'asc' }, { roomNumber: 'asc' }]
  });

  // Group by floor
  const floors: Record<string, any[]> = {};
  for (const room of rooms) {
    if (!floors[room.floor]) floors[room.floor] = [];
    const occupied = room.beds.filter(b => b.status === 'occupied').length;
    floors[room.floor].push({
      id: room.id,
      roomNumber: room.roomNumber,
      floor: room.floor,
      capacity: room.beds.length,
      occupied,
      available: room.beds.length - occupied,
      status: occupied === room.beds.length ? 'full' : occupied === 0 ? 'available' : 'partial',
      beds: room.beds.map(b => ({
        id: b.id,
        bedNumber: b.bedNumber,
        status: b.status,
        studentName: b.student?.name || null
      }))
    });
  }

  const building = await prisma.building.findUnique({ where: { id: buildingId } });
  res.json({ building, floors });
});

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  // Prefix formula triggers to prevent CSV spreadsheet formula injection
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function sendExportResponse(
  res: express.Response,
  format: string,
  baseName: string,
  headers: string[],
  rows: unknown[][],
  jsonPayload: unknown
) {
  if (format === 'csv') {
    const lines = [headers.map(escapeCsvCell).join(','), ...rows.map(r => r.map(escapeCsvCell).join(','))];
    const csvWithBom = '\uFEFF' + lines.join('\r\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${baseName}.csv"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    return res.status(200).end(csvWithBom);
  }
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="${baseName}.json"`);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  return res.json(jsonPayload);
}

// Data Export: export all students (JSON or CSV)
app.get('/api/export/students', async (req, res) => {
  const format = String(req.query.format || 'json').toLowerCase();
  const students = await prisma.student.findMany({
    include: { beds: { include: { room: { include: { building: true } } } }, fees: true },
    orderBy: { name: 'asc' }
  });
  const headers = ['Name', 'Status', 'Phone', 'Email', 'Parent Name', 'Parent Phone', 'Parent Email', 'Building', 'Room', 'Bed', 'Course', 'Branch', 'Year', 'Roll No', 'Joining Date', 'Security Deposit'];
  const rows = students.map(s => {
    const bed = s.beds[0];
    return [
      s.name,
      s.status,
      s.phone || '',
      s.email || '',
      s.parentName || '',
      s.parentPhone || '',
      s.parentEmail || '',
      bed?.room?.building?.name || '',
      bed?.room?.roomNumber || 'Unallocated',
      bed?.bedNumber ?? '',
      s.course,
      s.branch || '',
      s.year,
      s.rollNumber || '',
      s.dateOfJoining ? s.dateOfJoining.toISOString().split('T')[0] : '',
      s.securityDeposit ?? ''
    ];
  });
  return sendExportResponse(res, format, 'vmr-students', headers, rows, students);
});

// Data Export: export all fees (JSON or CSV)
app.get('/api/export/fees', async (req, res) => {
  const format = String(req.query.format || 'json').toLowerCase();
  const fees = await prisma.fee.findMany({
    include: { student: { include: { beds: { include: { room: { include: { building: true } } } } } } },
    orderBy: { date: 'desc' }
  });
  const headers = ['Receipt No', 'Date', 'Student', 'Phone', 'Building', 'Room', 'Month', 'Amount', 'Method', 'UPI Provider', 'Transaction Ref', 'Status'];
  const rows = fees.map(f => {
    const bed = f.student?.beds?.[0];
    return [
      f.receiptNo || '',
      f.date ? f.date.toISOString().split('T')[0] : '',
      f.student?.name || '',
      f.student?.phone || '',
      bed?.room?.building?.name || '',
      bed?.room?.roomNumber || '',
      f.month || '',
      f.amount,
      f.method,
      f.upiProvider || '',
      f.transactionRef || '',
      f.status
    ];
  });
  return sendExportResponse(res, format, 'vmr-fees', headers, rows, fees);
});

// Data Export: export current pending fee dues (JSON or CSV)
app.get('/api/export/dues', async (req, res) => {
  const format = String(req.query.format || 'json').toLowerCase();
  const settings = readSettings();
  const standardFee = Number(settings.monthlyFee) || 6000;
  const activeStudents = await prisma.student.findMany({
    where: { status: 'Active' },
    include: { beds: { include: { room: { include: { building: true } } } }, fees: true }
  });
  const pending = activeStudents
    .map(s => ({ raw: s, due: calculateStudentDueStatus(s, standardFee) }))
    .filter(x => x.due.pendingMonthsCount > 0);
  const headers = ['Student', 'Phone', 'Parent Name', 'Parent Phone', 'Room', 'Pending Months Count', 'Pending Months', 'Total Pending Amount', 'Due Day'];
  const rows = pending.map(({ raw, due }) => [
    due.studentName,
    due.phone || '',
    raw.parentName || '',
    raw.parentPhone || '',
    due.roomName,
    due.pendingMonthsCount,
    due.pendingMonths.map(m => `${m.monthLabel} (${m.amount})`).join('; '),
    due.totalPendingAmount,
    due.dueDayLabel
  ]);
  return sendExportResponse(res, format, 'vmr-pending-dues', headers, rows, pending.map(x => x.due));
});

// Data Export: export expenses (JSON or CSV)
app.get('/api/export/expenses', async (req, res) => {
  const format = String(req.query.format || 'json').toLowerCase();
  const expenses = await prisma.expense.findMany({
    include: { building: { select: { name: true } } },
    orderBy: { date: 'desc' }
  });
  const headers = ['Date', 'Title', 'Category', 'Amount', 'Method', 'Vendor', 'Building', 'Notes'];
  const rows = expenses.map(e => [
    e.date ? e.date.toISOString().split('T')[0] : '',
    e.title,
    e.category,
    e.amount,
    e.paymentMethod,
    e.vendor || '',
    e.building?.name || 'All Buildings',
    e.notes || ''
  ]);
  return sendExportResponse(res, format, 'vmr-expenses', headers, rows, expenses);
});

// Bulk fee apply: create pending fees for all students for a given month
app.post('/api/fees/bulk-apply', async (req, res) => {
  const { month, amount } = req.body;
  const m = month || currentMonth();
  const amt = Number(amount) || readSettings().monthlyFee;
  try {
    const students = await prisma.student.findMany({ where: { status: 'Active' } });
    let created = 0;
    for (const s of students) {
      const existing = await prisma.fee.findFirst({ where: { studentId: s.id, month: m } });
      if (!existing) {
        await prisma.fee.create({
          data: { studentId: s.id, month: m, amount: amt, method: 'Cash', status: 'Pending', date: new Date() }
        });
        created++;
      }
    }
    res.json({ success: true, created, total: students.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// Fee Reminders API endpoints
app.post('/api/reminders/trigger', async (req, res) => {
  try {
    const result = await executeFeeReminderDispatch();
    res.json({ success: true, data: result });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Individual Student / Parent Reminder Preview (Telugu text + Voice Note URL + WhatsApp links)
app.get('/api/reminders/student/:studentId/preview', async (req, res) => {
  try {
    const studentId = String(req.params.studentId);
    const result = await getStudentReminderPreview(studentId);
    if (!result.success) {
      const statusCode = result.message?.includes('not found') ? 404 : 400;
      return res.status(statusCode).json(result);
    }
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// Stream Telugu TTS MP3 Voice Note for an overdue student
app.get('/api/reminders/student/:studentId/voice', async (req, res) => {
  try {
    const studentId = String(req.params.studentId);
    const voice = await generateStudentTeluguVoiceNote(studentId);
    if (!voice.success || !voice.buffer) {
      return res.status(400).json({ success: false, error: voice.message || 'Voice note unavailable' });
    }
    const safeFileName = String(voice.fileName || 'Fee_Reminder_Telugu.mp3').replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Content-Length', String(voice.buffer.length));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Disposition', `inline; filename="${safeFileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; media-src 'self'");
    res.setHeader('Cache-Control', 'private, max-age=900');
    res.status(200).end(voice.buffer);
  } catch (err: any) {
    console.error('Telugu voice generation failed:', err);
    res.status(500).json({ success: false, error: err.message || 'Failed to generate Telugu voice note' });
  }
});

// Individual Student / Parent Manual Reminder Dispatch (Email with Telugu text + MP3 voice note)
app.post('/api/reminders/student/:studentId', async (req, res) => {
  try {
    const studentId = String(req.params.studentId);
    const { target, customText, recipientEmail, includeVoice } = req.body || {};
    const result = await executeSingleStudentReminder(studentId, { target, customText, recipientEmail, includeVoice });
    if (!result.success) {
      const statusCode = result.message?.includes('not found') ? 404 : 502;
      return res.status(statusCode).json(result);
    }
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/reminders/send-individual', async (req, res) => {
  try {
    const { studentId, target, customText, recipientEmail, includeVoice } = req.body || {};
    if (!studentId) {
      return res.status(400).json({ success: false, error: 'studentId is required' });
    }
    const result = await executeSingleStudentReminder(studentId, { target, customText, recipientEmail, includeVoice });
    if (!result.success) {
      const statusCode = result.message?.includes('not found') ? 404 : 502;
      return res.status(statusCode).json(result);
    }
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.get('/api/reminders/settings', (req, res) => {
  try {
    const settings = getReminderScheduleSettings();
    res.json({ success: true, settings });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

app.post('/api/reminders/settings', async (req, res) => {
  try {
    const { reminderTime, dailyCronEnabled } = req.body;
    if (typeof dailyCronEnabled === 'boolean') {
      const updated = await setReminderCronEnabled(dailyCronEnabled, typeof reminderTime === 'string' ? reminderTime : undefined);
      return res.json({ success: true, settings: updated });
    }
    if (!reminderTime) {
      return res.status(400).json({ success: false, error: 'reminderTime (HH:MM) or dailyCronEnabled is required' });
    }
    const newSettings = await updateReminderScheduleTime(reminderTime);
    res.json({ success: true, settings: newSettings });
  } catch (err: any) {
    res.status(400).json({ success: false, error: err.message });
  }
});

// Diagnostic endpoint to verify live SMTP delivery
app.post('/api/reminders/test-email', async (req, res) => {
  try {
    const settings = readSettings();
    const to = (req.body?.to || settings.hostelEmail || process.env.EMAIL_ADDRESS || '').trim();
    if (!to || !to.includes('@')) {
      return res.status(400).json({ success: false, error: 'Specify recipient email or configure Hostel Email / EMAIL_ADDRESS.' });
    }
    const result = await sendEmail(
      to,
      'Majin Hostel - Deployment Email Connectivity Verification',
      'This is an automated verification email from the Majin Hostel Management backend confirming that outbound Gmail SMTP over IPv4 is active, connected, and functioning properly.',
      '<div style="font-family: Arial, sans-serif; padding: 20px; border: 1px solid #22c55e; border-radius: 12px; background: #f0fdf4;">' +
        '<h2 style="color: #15803d; margin-top: 0;">✓ Deployment Email Service Online</h2>' +
        '<p>This email confirms that the deployed backend on Render has successfully resolved and connected to Google SMTP via IPv4 (Port 465 / 587).</p>' +
        '<p>Timestamp: <strong>' + new Date().toISOString() + '</strong></p>' +
        '<p>Sender: <strong>' + escapeEmailHtml(process.env.EMAIL_ADDRESS || settings.hostelEmail || 'Configured Mailer') + '</strong></p>' +
      '</div>'
    );
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message });
  }
});

// ─── NOTIFICATIONS ENDPOINT ──────────────────────────────────────────────────
app.get('/api/notifications', async (req, res) => {
  const { buildingId } = req.query as { buildingId?: string };
  const filterByBuilding = buildingId && buildingId !== 'all';
  const studentWhere: any = filterByBuilding
    ? {
        OR: [
          { beds: { some: { room: { buildingId } } } },
          { beds: { none: {} } }
        ]
      }
    : {};
  const roomWhere: any = filterByBuilding ? { buildingId } : {};

  try {
    const settings = readSettings();
    const monthlyFee = Number(settings.monthlyFee) || 6000;
    const cm = currentMonth();
    const today = new Date();
    const todayDay = today.getDate();

    const [students, rooms, complaints, recentPayments] = await Promise.all([
      prisma.student.findMany({
        where: studentWhere,
        include: {
          beds: { include: { room: { include: { building: true } } } },
          fees: { where: { status: 'Completed' } }
        }
      }),
      prisma.room.findMany({
        where: roomWhere,
        include: { beds: true }
      }),
      prisma.complaint.findMany({
        where: {
          status: { in: ['pending', 'in-progress'] },
          student: {
            status: { not: 'Deactivated' },
            ...(filterByBuilding ? studentWhere : {})
          }
        },
        take: 5,
        orderBy: { date: 'desc' },
        include: { student: { include: { beds: { include: { room: true } } } } }
      }),
      prisma.fee.findMany({
        where: {
          status: 'Completed',
          ...(filterByBuilding ? { student: studentWhere } : {})
        },
        take: 3,
        orderBy: { date: 'desc' },
        include: { student: { include: { beds: { include: { room: true } } } } }
      })
    ]);

    const notifications: any[] = [];

    // 1. Fee Dues Today & Overdue
    const dueTodayStudents: any[] = [];
    const overdueStudents: any[] = [];
    let totalDueTodayAmount = 0;
    let totalOverdueAmount = 0;

    students.forEach(s => {
      if (s.status !== 'Active') return; // Skip vacated students from notifications
      const dueStatus = calculateStudentDueStatus(s, monthlyFee, today);

      if (dueStatus.isDueToday) {
        dueTodayStudents.push({ ...s, dueStatus });
        totalDueTodayAmount += dueStatus.totalPendingAmount || monthlyFee;
      } else if (dueStatus.pendingMonthsCount > 0) {
        overdueStudents.push({ ...s, dueStatus });
        totalOverdueAmount += dueStatus.totalPendingAmount;
      }
    });

    // Main Fee Due Today / Urgent Collection Alert
    if (dueTodayStudents.length > 0) {
      notifications.push({
        id: `notif-due-today-${cm}`,
        type: 'fee_due_today',
        category: 'dues',
        priority: 'urgent',
        title: `${dueTodayStudents.length} ${dueTodayStudents.length === 1 ? 'Member' : 'Members'} Due Today`,
        message: `${dueTodayStudents.length} residents have their fee payment due today (₹${totalDueTodayAmount.toLocaleString('en-IN')} total).`,
        link: '/fees',
        count: dueTodayStudents.length,
        timestamp: new Date().toISOString(),
        actionText: 'Collect Fees'
      });
    } else if (overdueStudents.length > 0) {
      const activeCount = overdueStudents.length;
      notifications.push({
        id: `notif-due-cycle-${cm}`,
        type: 'fee_due_today',
        category: 'dues',
        priority: 'urgent',
        title: `${activeCount} ${activeCount === 1 ? 'Member' : 'Members'} Due Today / Pending`,
        message: `${activeCount} residents have pending fee payments for ${monthLabel(cm)} (₹${totalOverdueAmount.toLocaleString('en-IN')} pending).`,
        link: '/fees',
        count: activeCount,
        timestamp: new Date().toISOString(),
        actionText: 'Collect Dues'
      });
    }

    // Individual Member Notices
    const highlightStudents = dueTodayStudents.length > 0 ? dueTodayStudents : overdueStudents;
    highlightStudents.slice(0, 4).forEach((s, idx) => {
      const roomNum = s.beds?.[0]?.room?.roomNumber || 'Unallocated';
      const amount = s.dueStatus?.totalPendingAmount || monthlyFee;
      notifications.push({
        id: `notif-student-due-${s.id}-${cm}`,
        type: 'student_due',
        category: 'dues',
        priority: 'high',
        title: `Fee Due: ${s.name}`,
        message: `Room ${roomNum} · ₹${amount.toLocaleString('en-IN')} pending (${s.dueStatus?.dueDayLabel || 'Due now'}).`,
        link: '/fees',
        timestamp: new Date(Date.now() - (idx + 1) * 20 * 60 * 1000).toISOString(),
        actionText: 'Record Payment'
      });
    });

    // 2. Active Complaints
    complaints.forEach((c, idx) => {
      const roomNum = c.student?.beds?.[0]?.room?.roomNumber || 'N/A';
      notifications.push({
        id: `notif-complaint-${c.id}`,
        type: 'complaint',
        category: 'complaints',
        priority: c.status === 'pending' ? 'high' : 'medium',
        title: `Complaint: ${c.title}`,
        message: `${c.student?.name || 'Resident'} (Room ${roomNum}): ${c.description?.slice(0, 75) || 'Pending review'}`,
        link: '/complaints',
        timestamp: c.date ? c.date.toISOString() : new Date(Date.now() - (idx + 2) * 3600000).toISOString(),
        actionText: 'Open Ticket'
      });
    });

    // 3. Room Occupancy
    const totalBeds = rooms.reduce((acc, r) => acc + r.beds.length, 0);
    const occupiedBeds = rooms.reduce((acc, r) => acc + r.beds.filter(b => b.status === 'occupied').length, 0);
    const availableBeds = totalBeds - occupiedBeds;
    const occupancyPct = totalBeds > 0 ? Math.round((occupiedBeds / totalBeds) * 100) : 0;

    if (totalBeds > 0 && availableBeds <= 5) {
      notifications.push({
        id: `notif-high-occ-${cm}`,
        type: 'occupancy',
        category: 'rooms',
        priority: 'medium',
        title: `High Occupancy Alert (${occupancyPct}%)`,
        message: `Only ${availableBeds} beds remaining out of ${totalBeds} total beds across ${rooms.length} rooms.`,
        link: '/rooms',
        timestamp: new Date(Date.now() - 7200000).toISOString(),
        actionText: 'View Rooms'
      });
    } else if (availableBeds > 0) {
      notifications.push({
        id: `notif-avail-beds-${cm}`,
        type: 'occupancy',
        category: 'rooms',
        priority: 'info',
        title: `${availableBeds} Vacant Beds Available`,
        message: `Ready for allocations across ${rooms.length} rooms (${occupancyPct}% occupied).`,
        link: '/rooms',
        timestamp: new Date(Date.now() - 14400000).toISOString(),
        actionText: 'Manage Beds'
      });
    }

    // 4. Recent Payment Confirmations
    recentPayments.forEach((p, idx) => {
      const roomNum = p.student?.beds?.[0]?.room?.roomNumber || 'N/A';
      notifications.push({
        id: `notif-pay-${p.id}`,
        type: 'payment_received',
        category: 'activity',
        priority: 'info',
        title: `Payment Received: ₹${p.amount.toLocaleString('en-IN')}`,
        message: `${p.student.name} (Room ${roomNum}) paid for ${monthLabel(p.month)} via ${p.method}.`,
        link: '/fees',
        timestamp: p.date ? p.date.toISOString() : new Date(Date.now() - (idx + 3) * 7200000).toISOString(),
        actionText: 'View Receipt'
      });
    });

    res.json({
      success: true,
      count: notifications.length,
      notifications
    });
  } catch (err: any) {
    console.error('Error fetching notifications:', err);
    res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, async () => {
  console.log(`API Server running on port ${PORT}`);
  try {
    await initSettings(prisma);
    await initReminderScheduler();
  } catch (e: any) {
    console.error('Error during startup background tasks:', e);
  }
});

