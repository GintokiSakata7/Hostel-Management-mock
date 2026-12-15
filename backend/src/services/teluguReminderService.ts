import * as googleTTS from 'google-tts-api';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';

export interface TeluguReminderInput {
  studentId: string;
  studentName: string;
  parentName?: string | null;
  roomName?: string | null;
  pendingMonthsCount: number;
  pendingMonthsList: string[];
  totalAmount: number;
  dueDayLabel: string;
  hostelName?: string;
  upiId?: string | null;
}

export interface TeluguReminderPayload {
  teluguText: string;
  spokenTeluguScript: string;
}

const VOICE_CACHE_TTL_MS = 15 * 60 * 1000;
const voiceCache = new Map<string, { buffer: Buffer; createdAt: number }>();

/**
 * Formats an Indian phone number into wa.me digits (defaults 10-digit numbers to 91 prefix).
 */
export function buildWhatsAppLink(phone?: string | null, messageText?: string): string | null {
  if (!phone) return null;
  let digits = String(phone).replace(/\D/g, '');
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (digits.length < 10) return null;
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  const textParam = messageText ? `&text=${encodeURIComponent(messageText)}` : '';
  return `https://api.whatsapp.com/send/?phone=${normalized}${textParam}&type=phone_number&app_absent=0`;
}

/**
 * Builds both the readable Telugu reminder text and a natural spoken Telugu TTS script.
 */
export function buildTeluguReminderContent(input: TeluguReminderInput): TeluguReminderPayload {
  const hostel = (input.hostelName || 'VMR Hostel').trim();
  const formattedAmt = Number(input.totalAmount || 0).toLocaleString('en-IN');
  const rawAmt = Math.round(Number(input.totalAmount || 0));
  const count = Math.max(1, input.pendingMonthsCount || input.pendingMonthsList.length || 1);
  const monthsStr = input.pendingMonthsList.length > 0
    ? input.pendingMonthsList.join(', ')
    : 'ప్రస్తుత నెల';
  const room = input.roomName && input.roomName !== 'Unallocated' ? input.roomName : 'కేటాయించలేదు';
  const parentGreeting = input.parentName?.trim()
    ? `నమస్కారం ${input.parentName.trim()} గారు,`
    : 'నమస్కారం,';

  const teluguText = [
    parentGreeting,
    '',
    `ఇది ${hostel} ఆఫీసు నుండి ఫీజు రిమైండర్.`,
    `విద్యార్థి పేరు: ${input.studentName}`,
    `రూమ్ నంబర్: ${room}`,
    `పెండింగ్ నెలలు: ${count} నెల(లు) (${monthsStr})`,
    `మొత్తం పెండింగ్ ఫీజు: ₹${formattedAmt}`,
    `నెలవారీ గడువు తేదీ: ప్రతి నెల ${input.dueDayLabel}`,
    '',
    'దయచేసి వీలైనంత త్వరగా హాస్టల్ ఆఫీసులో లేదా UPI ద్వారా ఫీజు చెల్లించగలరు.',
    ...(input.upiId ? [`UPI ID: ${input.upiId}`] : []),
    '',
    'ధన్యవాదాలు!',
    hostel
  ].join('\n');

  // Clean room & parenthetical suffixes for natural neural voice pronunciation
  const cleanRoom = input.roomName && input.roomName !== 'Unallocated'
    ? input.roomName.replace(/\s*\([^)]*\)/g, '').trim()
    : '';
  const roomSpoken = cleanRoom ? `, రూమ్ నంబర్ ${cleanRoom}` : '';
  const durationSpoken = count > 1 ? `${count} నెలల ` : '';
  const parentSpoken = input.parentName?.trim() ? ` ${input.parentName.trim()} గారు` : '';

  const spokenTeluguScript =
    `నమస్కారం${parentSpoken}. ` +
    `ఇది ${hostel} నుండి ఫీజు రిమైండర్. ` +
    `${input.studentName}${roomSpoken}, ${durationSpoken}హాస్టల్ ఫీజు మొత్తం ${rawAmt} రూపాయలు పెండింగ్ లో ఉంది. ` +
    `దయచేసి వీలైనంత త్వరగా ఫీజు చెల్లించగలరు. ధన్యవాదాలు.`;

  return { teluguText, spokenTeluguScript };
}

async function synthesizeEdgeNeuralTelugu(spokenScript: string): Promise<Buffer> {
  const tts = new MsEdgeTTS({ connectionTimeoutMs: 10000, synthesisTimeoutMs: 12000 });
  try {
    // te-IN-ShrutiNeural: natural Microsoft Neural Telugu voice (bilingual Telugu + Indian English)
    await tts.setMetadata('te-IN-ShrutiNeural', OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(spokenScript);
    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const buf = Buffer.concat(chunks);
    if (buf.length === 0) {
      throw new Error('Edge Neural TTS returned empty audio stream');
    }
    return buf;
  } finally {
    try {
      tts.close();
    } catch {
      // Ignore close errors
    }
  }
}

/**
 * Generates (and briefly caches) a Telugu MP3 voice note buffer using Edge Neural TTS (with google-tts fallback).
 */
export async function generateTeluguVoiceNoteBuffer(
  spokenTeluguScript: string,
  cacheKey?: string
): Promise<Buffer> {
  const key = `shruti:${cacheKey || spokenTeluguScript}`;
  const cached = voiceCache.get(key);
  if (cached && Date.now() - cached.createdAt < VOICE_CACHE_TTL_MS) {
    return cached.buffer;
  }

  let combined: Buffer;
  try {
    combined = await synthesizeEdgeNeuralTelugu(spokenTeluguScript);
  } catch (edgeErr: any) {
    console.warn('[Telugu TTS]: Edge Neural TTS failed, falling back to google-tts-api:', edgeErr.message);
    const audioResults = await googleTTS.getAllAudioBase64(spokenTeluguScript, {
      lang: 'te',
      slow: false,
      timeout: 12000
    });
    if (!audioResults || audioResults.length === 0) {
      throw new Error('Failed to generate Telugu TTS voice audio');
    }
    const buffers = audioResults.map(chunk => Buffer.from(chunk.base64, 'base64'));
    combined = Buffer.concat(buffers);
  }

  if (voiceCache.size >= 50) {
    const oldestKey = voiceCache.keys().next().value;
    if (oldestKey) voiceCache.delete(oldestKey);
  }
  voiceCache.set(key, { buffer: combined, createdAt: Date.now() });

  return combined;
}
