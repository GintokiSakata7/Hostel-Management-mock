import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildWhatsAppLink,
  buildTeluguReminderContent,
} from '../services/teluguReminderService';

describe('teluguReminderService WhatsApp link & Telugu formatting', () => {
  it('normalizes Indian phone numbers to 91-prefixed WhatsApp links', () => {
    const url10 = buildWhatsAppLink('9000311096', 'Hello Parent');
    assert.equal(
      url10,
      'https://api.whatsapp.com/send/?phone=919000311096&text=Hello%20Parent&type=phone_number&app_absent=0'
    );

    const urlWithLeadingZero = buildWhatsAppLink('090003-11096');
    assert.equal(
      urlWithLeadingZero,
      'https://api.whatsapp.com/send/?phone=919000311096&type=phone_number&app_absent=0'
    );

    const urlWithCountry = buildWhatsAppLink('+91 90003 11096', 'Hi');
    assert.equal(
      urlWithCountry,
      'https://api.whatsapp.com/send/?phone=919000311096&text=Hi&type=phone_number&app_absent=0'
    );
  });

  it('returns null for missing or invalid short phone numbers', () => {
    assert.equal(buildWhatsAppLink(null), null);
    assert.equal(buildWhatsAppLink(''), null);
    assert.equal(buildWhatsAppLink('12345'), null);
  });

  it('builds structured Telugu text and clean spoken TTS script', () => {
    const payload = buildTeluguReminderContent({
      studentId: 'stu-1',
      studentName: 'Dhanush',
      parentName: 'Ramesh',
      roomName: '204 (Main Block)',
      pendingMonthsCount: 2,
      pendingMonthsList: ['August 2026', 'September 2026'],
      totalAmount: 12000,
      dueDayLabel: '10th',
      hostelName: 'VMR Hostel',
      upiId: 'vmr@upi',
    });

    assert.match(payload.teluguText, /నమస్కారం Ramesh గారు/);
    assert.match(payload.teluguText, /Dhanush/);
    assert.match(payload.teluguText, /204 \(Main Block\)/);
    assert.match(payload.teluguText, /₹12,000/);
    assert.match(payload.teluguText, /UPI ID: vmr@upi/);

    // Spoken script strips parenthetical building name for clean TTS
    assert.ok(!payload.spokenTeluguScript.includes('(Main Block)'));
    assert.match(payload.spokenTeluguScript, /రూమ్ నంబర్ 204/);
    assert.match(payload.spokenTeluguScript, /2 నెలల హాస్టల్ ఫీజు మొత్తం 12000 రూపాయలు/);
  });

  it('handles unallocated room and absent optional parent/UPI fields cleanly', () => {
    const payload = buildTeluguReminderContent({
      studentId: 'stu-2',
      studentName: 'Kiran',
      roomName: 'Unallocated',
      pendingMonthsCount: 1,
      pendingMonthsList: [],
      totalAmount: 6000,
      dueDayLabel: '1st',
    });

    assert.match(payload.teluguText, /^నమస్కారం,/);
    assert.match(payload.teluguText, /కేటాయించలేదు/);
    assert.ok(!payload.teluguText.includes('UPI ID:'));
    assert.ok(!payload.spokenTeluguScript.includes('రూమ్ నంబర్'));
  });
});
