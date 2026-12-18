import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  getOrdinal,
  formatMonthLabel,
  addMonths,
  toMonthString,
  clampDate,
  getCycleForMonth,
  getMonthlyFeeForMonth,
  resolveInitialLedgerSnapshot,
  computeStudentBillingLedger,
  computeStudentFeePeriods,
  getStudentMonthFeeStatus,
  calculateStudentDueStatus,
  type StudentWithFeesAndBeds,
} from '../services/billingHelper';

function makeStudent(overrides: Partial<StudentWithFeesAndBeds> & Record<string, any> = {}): StudentWithFeesAndBeds {
  return {
    id: 'stu-1',
    name: 'Test Resident',
    phone: '9876543210',
    email: 'resident@example.com',
    course: 'B.Tech',
    year: '2nd Year',
    parentName: 'Parent Name',
    parentPhone: '9876500000',
    status: 'Active',
    dateOfJoining: new Date(2026, 7, 15), // 15 Aug 2026
    billingStartMonth: null,
    openingBalance: 0,
    pauseHistory: null,
    vacatedAt: null,
    deactivatedAt: null,
    beds: [],
    fees: [],
    createdAt: new Date(2026, 7, 15),
    updatedAt: new Date(2026, 7, 15),
    ...overrides,
  } as unknown as StudentWithFeesAndBeds;
}

function makeFee(month: string, amount: number, status: string = 'Completed', id: string = `fee-${month}`): any {
  return {
    id,
    studentId: 'stu-1',
    month,
    amount,
    status,
    method: 'UPI',
    date: new Date(2026, 8, 1),
  };
}

describe('billingHelper date and formatting primitives', () => {
  it('formats ordinals correctly including teens', () => {
    assert.equal(getOrdinal(1), '1st');
    assert.equal(getOrdinal(2), '2nd');
    assert.equal(getOrdinal(3), '3rd');
    assert.equal(getOrdinal(4), '4th');
    assert.equal(getOrdinal(11), '11th');
    assert.equal(getOrdinal(12), '12th');
    assert.equal(getOrdinal(13), '13th');
    assert.equal(getOrdinal(21), '21st');
    assert.equal(getOrdinal(22), '22nd');
  });

  it('adds and subtracts YYYY-MM strings cleanly across year boundaries', () => {
    assert.equal(addMonths('2026-12', 1), '2027-01');
    assert.equal(addMonths('2026-01', -1), '2025-12');
    assert.equal(addMonths('2026-08', 3), '2026-11');
    assert.equal(addMonths('2026-02', -14), '2024-12');
  });

  it('clamps month-end days accurately for leap and non-leap years', () => {
    const nonLeapFeb = clampDate(2026, 1, 31);
    assert.equal(nonLeapFeb.getFullYear(), 2026);
    assert.equal(nonLeapFeb.getMonth(), 1);
    assert.equal(nonLeapFeb.getDate(), 28);

    const leapFeb = clampDate(2024, 1, 31);
    assert.equal(leapFeb.getDate(), 29);
  });

  it('computes canonical cycle start/end and OPENING label', () => {
    const cycle = getCycleForMonth(10, '2026-10');
    assert.equal(cycle.cycleStart.getDate(), 10);
    assert.equal(cycle.cycleStart.getMonth(), 9);
    assert.equal(cycle.cycleEnd.getDate(), 9);
    assert.equal(cycle.cycleEnd.getMonth(), 10);

    assert.equal(formatMonthLabel('OPENING'), 'Previous Balance Due');
    assert.equal(toMonthString(new Date(2026, 0, 5)), '2026-01');
  });
});

describe('getMonthlyFeeForMonth schedule resolution', () => {
  it('applies previousMonthlyFee before effectiveMonth and monthlyFee from effectiveMonth onwards', () => {
    const settings = {
      monthlyFee: 6999,
      previousMonthlyFee: 6000,
      feeEffectiveMonth: '2026-11',
    };
    assert.equal(getMonthlyFeeForMonth('2026-09', settings), 6000);
    assert.equal(getMonthlyFeeForMonth('2026-10', settings), 6000);
    assert.equal(getMonthlyFeeForMonth('2026-11', settings), 6999);
    assert.equal(getMonthlyFeeForMonth('2027-01', settings), 6999);
  });

  it('falls back to JSON feeSchedule when feeEffectiveMonth is empty', () => {
    const settings = {
      monthlyFee: 7500,
      feeEffectiveMonth: '',
      feeSchedule: JSON.stringify([
        { effectiveMonth: '2025-01', fee: 5500 },
        { effectiveMonth: '2026-06', fee: 6500 },
      ]),
    };
    assert.equal(getMonthlyFeeForMonth('2026-05', settings), 5500);
    assert.equal(getMonthlyFeeForMonth('2026-06', settings), 6500);
    assert.equal(getMonthlyFeeForMonth('2024-12', settings), 5500);
  });

  it('uses clean default fee policy (5500 before May 2026, 6000 from May 2026 onwards)', () => {
    assert.equal(getMonthlyFeeForMonth('2026-04'), 5500);
    assert.equal(getMonthlyFeeForMonth('2026-05'), 6000);
    assert.equal(getMonthlyFeeForMonth('2026-12'), 6000);
  });
});

describe('resolveInitialLedgerSnapshot onboarding presets', () => {
  it('resolves cleared, months_due, custom_due, advance, and default presets accurately', () => {
    const joinDate = new Date(2026, 5, 10); // 10 Jun 2026
    const refDate = new Date(2026, 8, 15);  // 15 Sep 2026 (Sep cycle due on Sep 10 <= Sep 15)

    assert.deepEqual(
      resolveInitialLedgerSnapshot({ dateOfJoining: joinDate, feeStatusPreset: 'cleared' }, refDate),
      { billingStartMonth: '2026-10', openingBalance: 0 }
    );

    assert.deepEqual(
      resolveInitialLedgerSnapshot({ dateOfJoining: joinDate, feeStatusPreset: 'months_due', unpaidMonthsCount: 2 }, refDate),
      { billingStartMonth: '2026-08', openingBalance: 0 }
    );

    // Clamped to join month if unpaidMonthsCount exceeds tenure
    assert.deepEqual(
      resolveInitialLedgerSnapshot({ dateOfJoining: joinDate, feeStatusPreset: 'months_due', unpaidMonthsCount: 10 }, refDate),
      { billingStartMonth: '2026-06', openingBalance: 0 }
    );

    assert.deepEqual(
      resolveInitialLedgerSnapshot({ dateOfJoining: joinDate, feeStatusPreset: 'custom_due', openingAmount: 4500 }, refDate),
      { billingStartMonth: '2026-10', openingBalance: 4500 }
    );

    assert.deepEqual(
      resolveInitialLedgerSnapshot({ dateOfJoining: joinDate, feeStatusPreset: 'advance', openingAmount: 3000 }, refDate),
      { billingStartMonth: '2026-10', openingBalance: -3000 }
    );

    assert.deepEqual(
      resolveInitialLedgerSnapshot({
        dateOfJoining: joinDate,
        feeStatusPreset: 'default',
        billingStartMonth: 'invalid-date',
        openingBalance: 1200,
      }, refDate),
      { billingStartMonth: null, openingBalance: 1200 }
    );
  });
});

describe('computeStudentBillingLedger FIFO billing', () => {
  it('returns empty ledger before joining when openingBalance is 0', () => {
    const student = makeStudent({ dateOfJoining: new Date(2026, 9, 20) });
    const ledger = computeStudentBillingLedger(student, undefined, new Date(2026, 9, 10));
    assert.equal(ledger.totalBilled, 0);
    assert.equal(ledger.totalPaid, 0);
    assert.equal(ledger.totalRemainingDue, 0);
    assert.deepEqual(ledger.dueCycles, []);
  });

  it('allocates payments FIFO across OPENING arrears and rate-tiered cycles, tracking partial & advance credit', () => {
    const student = makeStudent({
      dateOfJoining: new Date(2026, 8, 10), // 10 Sep 2026
      openingBalance: 2000,
      fees: [
        makeFee('2026-09', 9000, 'Completed', 'f1'), // covers 2000 OPENING + 6000 Sep + 1000 partial Oct
        makeFee('2026-10', 6000, 'Pending', 'f2'),   // non-completed must be ignored
      ],
    });
    // Reference 15 Nov 2026: Sep (6000), Oct (6000), Nov (6000) + OPENING (2000) => totalBilled = 20000
    const ledger = computeStudentBillingLedger(student, undefined, new Date(2026, 10, 15));
    assert.equal(ledger.totalBilled, 20000);
    assert.equal(ledger.totalPaid, 9000);
    assert.equal(ledger.totalRemainingDue, 11000);
    assert.equal(ledger.advanceCredit, 0);
    assert.equal(ledger.latestPaidMonth, '2026-09');
    assert.equal(ledger.dueCycles[0].month, 'OPENING');
    assert.equal(ledger.dueCycles[0].status, 'Paid');
    assert.equal(ledger.dueCycles[2].month, '2026-10');
    assert.equal(ledger.dueCycles[2].paidAmount, 1000);
    assert.equal(ledger.dueCycles[2].remainingDue, 5000);
    assert.equal(ledger.dueCycles[3].month, '2026-11');
    assert.equal(ledger.dueCycles[3].expectedAmount, 6000);
  });

  it('skips paused intervals and stops accruing cycles when Vacated', () => {
    const student = makeStudent({
      dateOfJoining: new Date(2026, 6, 5), // 5 Jul 2026
      status: 'Vacated',
      vacatedAt: new Date(2026, 9, 10), // 10 Oct 2026
      pauseHistory: JSON.stringify([{ from: '2026-08', to: '2026-09' }]), // skips 2026-08
      fees: [makeFee('2026-07', 6000, 'Completed', 'f1')],
    });
    // Evaluated far in 2027 — Vacated cutoff limits to Jul, Sep, Oct (Aug paused)
    const ledger = computeStudentBillingLedger(student, undefined, new Date(2027, 2, 1));
    assert.deepEqual(
      ledger.dueCycles.map(c => c.month),
      ['2026-07', '2026-09', '2026-10']
    );
    assert.equal(ledger.totalBilled, 18000);
    assert.equal(ledger.totalRemainingDue, 12000);
  });
});

describe('getStudentMonthFeeStatus and calculateStudentDueStatus', () => {
  it('handles pre-settled history, advance credit spillover into upcoming months, and Not Enrolled bounds', () => {
    const student = makeStudent({
      dateOfJoining: new Date(2026, 4, 15), // 15 May 2026
      billingStartMonth: '2026-09',
      openingBalance: -6000, // Pre-app 6000 credit covering Sep 2026
      beds: [{ room: { roomNumber: '101', building: { name: 'Main' } } }],
    });
    const refDate = new Date(2026, 9, 10); // 10 Oct 2026 (Oct due day 15 hasn't arrived yet)

    assert.equal(getStudentMonthFeeStatus(student, '2026-04', refDate).status, 'Not Enrolled');

    const preSettled = getStudentMonthFeeStatus(student, '2026-07', refDate);
    assert.equal(preSettled.status, 'Paid');
    assert.equal(preSettled.isPreSettled, true);

    const sepStatus = getStudentMonthFeeStatus(student, '2026-09', refDate);
    assert.equal(sepStatus.status, 'Paid');
    assert.equal(sepStatus.paidViaAdvance, true);

    const octStatus = getStudentMonthFeeStatus(student, '2026-10', refDate);
    assert.equal(octStatus.status, 'Upcoming');
    assert.equal(octStatus.amountDue, 6000);

    const summary = calculateStudentDueStatus(student, undefined, new Date(2026, 9, 15));
    assert.equal(summary.dueDayOfMonth, 15);
    assert.equal(summary.dueDayLabel, '15th');
    assert.equal(summary.isDueToday, true);
    assert.equal(summary.roomName, '101 (Main)');
    assert.equal(summary.totalPendingAmount, 6000);
    assert.equal(summary.pendingMonthsCount, 1);
  });
});

describe('computeStudentFeePeriods receipt period mapping', () => {
  it('maps single-month, multi-month lump-sum, opening balance, and partial payments accurately', () => {
    const student = makeStudent({
      dateOfJoining: new Date(2026, 8, 9), // 9 Sep 2026
      openingBalance: 1500,
      fees: [
        // 1500 OPENING + 6000 Sep + 6000 Oct = 13500
        makeFee('2026-09', 13500, 'Completed', 'f-multi'),
        // 6000 Nov + 3000 partial Dec = 9000
        { ...makeFee('2026-11', 9000, 'Completed', 'f-partial'), date: new Date(2026, 11, 9) },
      ],
    });

    const result = computeStudentFeePeriods(student, undefined, new Date(2026, 11, 15));
    const multi = result.byFeeId.get('f-multi');
    assert.ok(multi);
    assert.equal(multi.periodLabel, 'Prev. Bal + Sept 2026 – Oct 2026 (2 Mos)');
    assert.equal(multi.cycleRangeLabel, '9 Sept 2026 – 8 Nov 2026');
    assert.equal(multi.coveredMonths.length, 3);
    assert.equal(multi.coveredMonths[0].month, 'OPENING');
    assert.equal(multi.coveredMonths[0].amountApplied, 1500);
    assert.equal(multi.coveredMonths[1].month, '2026-09');
    assert.equal(multi.coveredMonths[2].month, '2026-10');

    const partial = result.byFeeId.get('f-partial');
    assert.ok(partial);
    assert.equal(partial.coveredMonths.length, 2);
    assert.equal(partial.coveredMonths[0].month, '2026-11');
    assert.equal(partial.coveredMonths[0].isPartial, false);
    assert.equal(partial.coveredMonths[1].month, '2026-12');
    assert.equal(partial.coveredMonths[1].isPartial, true);
    assert.equal(partial.coveredMonths[1].amountApplied, 3000);
    assert.equal(result.ledger.totalRemainingDue, 3000);
  });

  it('handles single-month and early advance payments cleanly', () => {
    const student = makeStudent({
      dateOfJoining: new Date(2026, 11, 9), // 9 Dec 2026
      fees: [
        { ...makeFee('2026-12', 6000, 'Completed', 'f-early'), date: new Date(2026, 11, 5) },
      ],
    });

    // Evaluated before 9 Dec due date so dueCycles is empty
    const result = computeStudentFeePeriods(student, undefined, new Date(2026, 11, 5));
    const early = result.byFeeId.get('f-early');
    assert.ok(early);
    assert.equal(early.periodLabel, 'December 2026');
    assert.equal(early.coveredMonths.length, 1);
    assert.equal(early.coveredMonths[0].month, '2026-12');
    assert.ok(early.cycleRangeLabel.includes('2026'));
    assert.ok(early.cycleRangeLabel.includes('2027'));
  });
});
