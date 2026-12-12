import * as googleTTS from 'google-tts-api';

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
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length < 10) return null;
  const normalized = digits.length === 10 ? `91${digits}` : digits;
  const textParam = messageText ? `?text=${encodeURIComponent(messageText)}` : '';
  return `https://wa.me/${normalized}${textParam}`;
}

/**
 * Builds both the readable Telugu reminder text and a clean spoken Telugu TTS script.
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

  const roomSpoken = input.roomName && input.roomName !== 'Unallocated'
    ? `, రూమ్ నంబర్ ${input.roomName}`
    : '';
  const durationSpoken = count > 1 ? `${count} నెలల ` : '';
  const parentSpoken = input.parentName?.trim() ? ` ${input.parentName.trim()} గారు` : '';

  const spokenTeluguScript =
    `నమస్కారం${parentSpoken}. ` +
    `ఇది ${hostel} నుండి ఫీజు రిమైండర్. ` +
    `${input.studentName}${roomSpoken}, ${durationSpoken}హాస్టల్ ఫీజు మొత్తం ${rawAmt} రూపాయలు పెండింగ్ లో ఉంది. ` +
    `దయచేసి త్వరగా ఫీజు చెల్లించగలరు. ధన్యవాదాలు.`;

  return { teluguText, spokenTeluguScript };
}

/**
 * Generates (and briefly caches) a Telugu MP3 voice note buffer using google-tts-api.
 */
export async function generateTeluguVoiceNoteBuffer(
  spokenTeluguScript: string,
  cacheKey?: string
): Promise<Buffer> {
  const key = cacheKey || spokenTeluguScript;
  const cached = voiceCache.get(key);
  if (cached && Date.now() - cached.createdAt < VOICE_CACHE_TTL_MS) {
    return cached.buffer;
  }

  const audioResults = await googleTTS.getAllAudioBase64(spokenTeluguScript, {
    lang: 'te',
    slow: false,
    timeout: 12000
  });

  if (!audioResults || audioResults.length === 0) {
    throw new Error('Failed to generate Telugu TTS voice audio');
  }

  const buffers = audioResults.map(chunk => Buffer.from(chunk.base64, 'base64'));
  const combined = Buffer.concat(buffers);

  if (voiceCache.size >= 50) {
    const oldestKey = voiceCache.keys().next().value;
    if (oldestKey) voiceCache.delete(oldestKey);
  }
  voiceCache.set(key, { buffer: combined, createdAt: Date.now() });

  return combined;
}
