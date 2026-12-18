import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { executeScheduledStudentCronDispatch } from '../services/reminderScheduler';
import { readSettings } from '../services/settingsService';

function createOverdueStudent(overrides: Record<string, any> = {}) {
  return {
    id: 'stu-overdue-1',
    name: 'A. Deepak Kumar',
    phone: '9030271810',
    email: 'deepak@example.com',
    parentName: 'A. Ramesh',
    parentPhone: '9866771810',
    status: 'Active',
    dateOfJoining: new Date(2026, 7, 15), // 15 Aug 2026
    billingStartMonth: null,
    openingBalance: 0,
    pauseHistory: null,
    vacatedAt: null,
    deactivatedAt: null,
    beds: [
      {
        room: {
          roomNumber: '101',
          building: { name: 'VMR Main' },
        },
      },
    ],
    fees: [],
    createdAt: new Date(2026, 7, 15),
    updatedAt: new Date(2026, 7, 15),
    ...overrides,
  };
}

describe('executeScheduledStudentCronDispatch owner due list & student cron toggle', () => {
  it('still emails the daily due list to the owner even when dailyCronEnabled is false', async () => {
    const studentCalls: any[] = [];
    const ownerCalls: Array<{ to: string; subject: string; text: string; html?: string }> = [];

    const result = await executeScheduledStudentCronDispatch({
      prismaClient: {
        student: {
          findMany: async () => [createOverdueStudent()] as any,
        } as any,
      },
      getSettings: () => ({
        ...readSettings(),
        hostelName: 'VMR Hostel',
        hostelEmail: 'owner@vmrhostel.com',
        dailyCronEnabled: false,
      }),
      sendStudentEmailFn: async (...args: any[]) => {
        studentCalls.push(args);
        return { success: true };
      },
      sendOwnerEmailFn: async (to: string, subject: string, text: string, html?: string) => {
        ownerCalls.push({ to, subject, text, html });
        return { success: true };
      },
      now: new Date(2026, 9, 25), // 25 Oct 2026
    });

    assert.equal(result.totalPendingCount, 1);
    assert.equal(result.studentEmailsSent, 0);
    assert.equal(result.ownerEmailSent, true);
    assert.equal(studentCalls.length, 0);
    assert.equal(ownerCalls.length, 1);
    assert.equal(ownerCalls[0].to, 'owner@vmrhostel.com');
    assert.match(ownerCalls[0].subject, /Daily Due List/);
    assert.match(ownerCalls[0].text, /A\. Deepak Kumar/);
    assert.match(ownerCalls[0].text, /SKIPPED \(CRON OFF\)/);
  });

  it('emails both overdue students and the owner daily due list when dailyCronEnabled is true', async () => {
    const studentCalls: any[] = [];
    const ownerCalls: Array<{ to: string; subject: string; text: string; html?: string }> = [];

    const result = await executeScheduledStudentCronDispatch({
      prismaClient: {
        student: {
          findMany: async () => [createOverdueStudent()] as any,
        } as any,
      },
      getSettings: () => ({
        ...readSettings(),
        hostelName: 'VMR Hostel',
        hostelEmail: 'owner@vmrhostel.com',
        dailyCronEnabled: true,
      }),
      sendStudentEmailFn: async (...args: any[]) => {
        studentCalls.push(args);
        return { success: true };
      },
      sendOwnerEmailFn: async (to: string, subject: string, text: string, html?: string) => {
        ownerCalls.push({ to, subject, text, html });
        return { success: true };
      },
      now: new Date(2026, 9, 25),
    });

    assert.equal(result.totalPendingCount, 1);
    assert.equal(result.studentEmailsSent, 1);
    assert.equal(result.ownerEmailSent, true);
    assert.equal(studentCalls.length, 1);
    assert.equal(studentCalls[0][0], 'deepak@example.com');
    assert.equal(ownerCalls.length, 1);
    assert.match(ownerCalls[0].text, /SENT \(STUDENT\)/);
  });

  it('sends no emails when there are zero due students', async () => {
    const studentCalls: any[] = [];
    const ownerCalls: any[] = [];

    const result = await executeScheduledStudentCronDispatch({
      prismaClient: {
        student: {
          findMany: async () => [
            createOverdueStudent({
              dateOfJoining: new Date(2026, 9, 24),
              fees: [
                {
                  id: 'fee-oct',
                  studentId: 'stu-overdue-1',
                  month: '2026-10',
                  amount: 6000,
                  status: 'Completed',
                  method: 'UPI',
                  date: new Date(2026, 9, 24),
                },
              ],
            }),
          ] as any,
        } as any,
      },
      getSettings: () => ({
        ...readSettings(),
        hostelEmail: 'owner@vmrhostel.com',
        dailyCronEnabled: false,
      }),
      sendStudentEmailFn: async (...args: any[]) => {
        studentCalls.push(args);
        return { success: true };
      },
      sendOwnerEmailFn: async (...args: any[]) => {
        ownerCalls.push(args);
        return { success: true };
      },
      now: new Date(2026, 9, 25),
    });

    assert.equal(result.totalPendingCount, 0);
    assert.equal(result.studentEmailsSent, 0);
    assert.equal(result.ownerEmailSent, false);
    assert.equal(studentCalls.length, 0);
    assert.equal(ownerCalls.length, 0);
  });
});
