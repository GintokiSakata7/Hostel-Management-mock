import PDFDocument from 'pdfkit';

export interface FeeReceiptData {
  receiptNo: string;
  paymentDate: string;
  monthLabel: string;
  cycleLabel?: string;
  amount: number;
  remainingBalance?: number;
  method: string;
  upiProvider?: string | null;
  transactionRef?: string | null;
  studentName: string;
  studentPhone?: string | null;
  rollNumber?: string | null;
  course?: string | null;
  roomName?: string | null;
  bedNumber?: number | null;
  hostelName?: string;
  hostelPhone?: string;
  hostelEmail?: string;
  hostelAddress?: string;
}

/**
 * Generates an official Hostel Fee Payment Receipt PDF in memory as a Buffer
 */
export function generateFeeReceiptPDFBuffer(data: FeeReceiptData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 40 });
      const buffers: Buffer[] = [];

      doc.on('data', (chunk) => buffers.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(buffers)));
      doc.on('error', (err) => reject(err));

      const hostelTitle = data.hostelName || 'VMR HOSTEL';
      const hostelAddress = data.hostelAddress || 'Main Campus Road, City Center';
      const hostelContact = `Phone: ${data.hostelPhone || '+91 98765 43210'} | Email: ${data.hostelEmail || 'contact@vmrhostel.com'}`;

      // Primary Color Palette
      const primaryColor = '#1e3a8a';   // Deep Blue
      const secondaryColor = '#047857'; // Success Green
      const darkText = '#1f2937';
      const lightBg = '#f3f4f6';
      const borderColor = '#e5e7eb';

      // Header Banner
      doc.rect(40, 40, 515, 80).fill(primaryColor);

      doc
        .fillColor('#ffffff')
        .fontSize(20)
        .font('Helvetica-Bold')
        .text(hostelTitle.toUpperCase(), 55, 52, { width: 485, align: 'center' });

      doc
        .fontSize(10)
        .font('Helvetica')
        .text(hostelAddress, 55, 78, { width: 485, align: 'center' })
        .text(hostelContact, 55, 93, { width: 485, align: 'center' });

      // Title Sub-header
      doc
        .fillColor(darkText)
        .fontSize(14)
        .font('Helvetica-Bold')
        .text('FEE PAYMENT RECEIPT', 40, 135, { align: 'center' });

      doc
        .strokeColor(primaryColor)
        .lineWidth(2)
        .moveTo(40, 155)
        .lineTo(555, 155)
        .stroke();

      // Receipt Metadata Box
      doc.rect(40, 165, 515, 48).fillAndStroke(lightBg, borderColor);

      doc
        .fillColor(darkText)
        .fontSize(10)
        .font('Helvetica-Bold')
        .text('RECEIPT NO:', 55, 175)
        .font('Helvetica')
        .text(data.receiptNo, 135, 175)
        .font('Helvetica-Bold')
        .text('DATE:', 380, 175)
        .font('Helvetica')
        .text(data.paymentDate, 425, 175);

      const cycleDisplay = data.cycleLabel ? `${data.monthLabel} (${data.cycleLabel})` : data.monthLabel;
      doc
        .font('Helvetica-Bold')
        .text('STATUS:', 55, 193)
        .fillColor(secondaryColor)
        .text('PAID (COMPLETED)', 135, 193)
        .fillColor(darkText)
        .font('Helvetica-Bold')
        .text('CYCLE:', 290, 193)
        .font('Helvetica')
        .text(cycleDisplay, 345, 193, { width: 200 });

      // Student Info Section
      doc
        .fillColor(primaryColor)
        .fontSize(11)
        .font('Helvetica-Bold')
        .text('STUDENT INFORMATION', 40, 225);

      doc.rect(40, 240, 515, 75).fillAndStroke('#ffffff', borderColor);

      const roomBedStr = data.roomName
        ? `Room ${data.roomName}${data.bedNumber ? ` (Bed ${data.bedNumber})` : ''}`
        : 'Unallocated';

      doc
        .fillColor(darkText)
        .fontSize(10)
        .font('Helvetica-Bold').text('Student Name:', 55, 250)
        .font('Helvetica').text(data.studentName, 145, 250)
        .font('Helvetica-Bold').text('Room / Bed:', 330, 250)
        .font('Helvetica').text(roomBedStr, 415, 250);

      doc
        .font('Helvetica-Bold').text('Phone Number:', 55, 270)
        .font('Helvetica').text(data.studentPhone || 'N/A', 145, 270)
        .font('Helvetica-Bold').text('Course/Year:', 330, 270)
        .font('Helvetica').text(data.course || 'N/A', 415, 270);

      doc
        .font('Helvetica-Bold').text('Roll Number:', 55, 290)
        .font('Helvetica').text(data.rollNumber || 'N/A', 145, 290);

      // Fee Breakdown Section
      doc
        .fillColor(primaryColor)
        .fontSize(11)
        .font('Helvetica-Bold')
        .text('PAYMENT BREAKDOWN', 40, 330);

      // Table Header
      doc.rect(40, 345, 515, 24).fill(primaryColor);
      doc
        .fillColor('#ffffff')
        .fontSize(10)
        .font('Helvetica-Bold')
        .text('Description', 55, 352)
        .text('Billing Cycle', 280, 352)
        .text('Amount Paid (₹)', 440, 352, { align: 'right', width: 100 });

      // Table Row 1
      doc.rect(40, 369, 515, 30).fillAndStroke('#ffffff', borderColor);
      doc
        .fillColor(darkText)
        .font('Helvetica')
        .text('Hostel Accommodation & Maintenance Fee', 55, 378)
        .text(cycleDisplay, 275, 378, { width: 160 })
        .font('Helvetica-Bold')
        .text(`₹${data.amount.toLocaleString('en-IN')}`, 440, 378, { align: 'right', width: 100 });

      // Total Row
      doc.rect(40, 399, 515, 30).fillAndStroke(lightBg, borderColor);
      doc
        .fillColor(darkText)
        .fontSize(11)
        .font('Helvetica-Bold')
        .text('Total Amount Received', 55, 408)
        .fillColor(secondaryColor)
        .text(`₹${data.amount.toLocaleString('en-IN')}`, 440, 408, { align: 'right', width: 100 });

      const hasBalance = data.remainingBalance !== undefined && data.remainingBalance > 0;
      if (hasBalance) {
        doc.rect(40, 432, 515, 24).fillAndStroke('#fff7ed', '#fed7aa');
        doc
          .fillColor('#ea580c')
          .fontSize(10)
          .font('Helvetica-Bold')
          .text('Remaining Balance Outstanding:', 55, 439)
          .text(`₹${Number(data.remainingBalance).toLocaleString('en-IN')}`, 440, 439, { align: 'right', width: 100 });
      }

      const modeY = hasBalance ? 470 : 445;
      const boxY = hasBalance ? 485 : 460;

      // Payment Details Section
      doc
        .fillColor(primaryColor)
        .fontSize(11)
        .font('Helvetica-Bold')
        .text('PAYMENT MODE & TRANSACTION REFERENCE', 40, modeY);

      doc.rect(40, boxY, 515, 50).fillAndStroke('#ffffff', borderColor);

      const methodStr = data.upiProvider ? `${data.method} (${data.upiProvider})` : data.method;

      doc
        .fillColor(darkText)
        .fontSize(10)
        .font('Helvetica-Bold').text('Payment Method:', 55, boxY + 12)
        .font('Helvetica').text(methodStr, 160, boxY + 12);

      doc
        .font('Helvetica-Bold').text('Transaction Ref / ID:', 55, boxY + 30)
        .font('Helvetica').text(data.transactionRef || 'N/A (Cash Received)', 160, boxY + 30);

      const footerY = hasBalance ? 550 : 535;
      const sigY = hasBalance ? 580 : 570;

      // Terms & Authorized Signatures
      doc
        .fillColor('#6b7280')
        .fontSize(8)
        .font('Helvetica')
        .text('This is a computer-generated digital payment receipt issued by Hostel Management Office.', 40, footerY)
        .text('For queries regarding this receipt, please present receipt number to the hostel administration.', 40, footerY + 12);

      // Signature Box
      doc
        .strokeColor(borderColor)
        .lineWidth(1)
        .moveTo(380, sigY)
        .lineTo(540, sigY)
        .stroke();

      doc
        .fillColor(darkText)
        .fontSize(9)
        .font('Helvetica-Bold')
        .text('Authorized Signatory', 380, sigY + 5, { width: 160, align: 'center' })
        .fontSize(8)
        .font('Helvetica')
        .text(hostelTitle, 380, sigY + 17, { width: 160, align: 'center' });

      // Green Success Badge Top Right
      doc.rect(460, 48, 80, 24).fill(secondaryColor);
      doc
        .fillColor('#ffffff')
        .fontSize(10)
        .font('Helvetica-Bold')
        .text('VERIFIED', 460, 55, { width: 80, align: 'center' });

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

export interface ExitSettlementPdfData {
  settlementNo: string;
  studentName: string;
  studentPhone?: string | null;
  rollNumber?: string | null;
  course?: string | null;
  roomName?: string | null;
  joiningDate: string;
  exitDate: string;
  vacateReason?: string | null;
  pendingDueBefore: number;
  damageDeduction: number;
  deductionNotes?: string | null;
  advanceHeldBefore: number;
  rentCreditBefore: number;
  advanceAppliedToDue: number;
  collectedAmount: number;
  refundedAmount: number;
  remainingDueAfter: number;
  settlementMethod: string;
  transactionRef?: string | null;
  hostelName?: string;
  hostelPhone?: string;
  hostelEmail?: string;
  hostelAddress?: string;
}

/**
 * Generates an official Hostel Checkout & Final No-Dues Settlement PDF in memory as a Buffer.
 */
export function generateExitSettlementPDFBuffer(data: ExitSettlementPdfData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 40 });
      const buffers: Buffer[] = [];
      doc.on('data', (chunk) => buffers.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(buffers)));
      doc.on('error', (err) => reject(err));

      const hostelTitle = data.hostelName || 'VMR HOSTEL';
      const hostelAddress = data.hostelAddress || 'Main Campus Road, City Center';
      const hostelContact = `Phone: ${data.hostelPhone || 'N/A'} | Email: ${data.hostelEmail || 'N/A'}`;
      const primaryColor = '#1e3a8a';
      const greenColor = '#047857';
      const warnColor = '#b45309';
      const darkText = '#1f2937';
      const lightBg = '#f3f4f6';
      const borderColor = '#e5e7eb';

      doc.rect(40, 40, 515, 78).fill(primaryColor);
      doc.fillColor('#ffffff').fontSize(20).font('Helvetica-Bold').text(hostelTitle.toUpperCase(), 55, 50, { width: 485, align: 'center' });
      doc.fontSize(9.5).font('Helvetica').text(hostelAddress, 55, 75, { width: 485, align: 'center' }).text(hostelContact, 55, 90, { width: 485, align: 'center' });

      const isCleared = data.remainingDueAfter <= 0;
      doc.rect(455, 48, 88, 22).fill(isCleared ? greenColor : warnColor);
      doc.fillColor('#ffffff').fontSize(9).font('Helvetica-Bold').text(isCleared ? 'NO DUES' : 'DUE PENDING', 455, 54, { width: 88, align: 'center' });

      doc.fillColor(darkText).fontSize(14).font('Helvetica-Bold').text('HOSTEL CHECKOUT & FINAL SETTLEMENT', 40, 132, { align: 'center' });
      doc.strokeColor(primaryColor).lineWidth(2).moveTo(40, 152).lineTo(555, 152).stroke();

      doc.rect(40, 162, 515, 44).fillAndStroke(lightBg, borderColor);
      doc.fillColor(darkText).fontSize(9.5)
        .font('Helvetica-Bold').text('SETTLEMENT NO:', 55, 171)
        .font('Helvetica').text(data.settlementNo, 150, 171)
        .font('Helvetica-Bold').text('EXIT DATE:', 365, 171)
        .font('Helvetica').text(data.exitDate, 435, 171)
        .font('Helvetica-Bold').text('JOINED:', 55, 188)
        .font('Helvetica').text(data.joiningDate, 150, 188)
        .font('Helvetica-Bold').text('STATUS:', 365, 188)
        .fillColor(isCleared ? greenColor : warnColor)
        .font('Helvetica-Bold').text(isCleared ? 'SETTLED / VACATED' : `BALANCE ₹${data.remainingDueAfter.toLocaleString('en-IN')}`, 435, 188);

      doc.fillColor(primaryColor).fontSize(11).font('Helvetica-Bold').text('RESIDENT INFORMATION', 40, 222);
      doc.rect(40, 236, 515, 68).fillAndStroke('#ffffff', borderColor);
      doc.fillColor(darkText).fontSize(9.5)
        .font('Helvetica-Bold').text('Student Name:', 55, 246).font('Helvetica').text(data.studentName, 145, 246)
        .font('Helvetica-Bold').text('Last Room:', 335, 246).font('Helvetica').text(data.roomName || 'Unallocated', 410, 246)
        .font('Helvetica-Bold').text('Phone:', 55, 265).font('Helvetica').text(data.studentPhone || 'N/A', 145, 265)
        .font('Helvetica-Bold').text('Roll No:', 335, 265).font('Helvetica').text(data.rollNumber || 'N/A', 410, 265)
        .font('Helvetica-Bold').text('Exit Reason:', 55, 284).font('Helvetica').text(data.vacateReason || 'Vacated Hostel', 145, 284, { width: 390 });

      doc.fillColor(primaryColor).fontSize(11).font('Helvetica-Bold').text('FINANCIAL SETTLEMENT SUMMARY', 40, 320);
      doc.rect(40, 334, 515, 24).fill(primaryColor);
      doc.fillColor('#ffffff').fontSize(9.5).font('Helvetica-Bold')
        .text('Line Item', 55, 341)
        .text('Amount (₹)', 440, 341, { align: 'right', width: 100 });

      const lines: Array<[string, string, string]> = [
        ['Pending Rent Dues (as of exit date)', `₹${data.pendingDueBefore.toLocaleString('en-IN')}`, darkText],
        [`Damage / Maintenance Deductions${data.deductionNotes ? ` (${data.deductionNotes})` : ''}`, `₹${data.damageDeduction.toLocaleString('en-IN')}`, darkText],
        ['Advance / Security Deposit Held', `- ₹${data.advanceHeldBefore.toLocaleString('en-IN')}`, greenColor],
        ['Rent Overpayment Credit Held', `- ₹${data.rentCreditBefore.toLocaleString('en-IN')}`, greenColor],
        ['Advance Adjusted Against Dues', `₹${data.advanceAppliedToDue.toLocaleString('en-IN')}`, darkText],
        ['Final Payment Collected at Checkout', `₹${data.collectedAmount.toLocaleString('en-IN')}`, darkText],
        ['Net Refund Paid to Resident', `₹${data.refundedAmount.toLocaleString('en-IN')}`, data.refundedAmount > 0 ? greenColor : darkText]
      ];

      let y = 358;
      lines.forEach(([label, val, color], idx) => {
        doc.rect(40, y, 515, 24).fillAndStroke(idx % 2 === 0 ? '#ffffff' : lightBg, borderColor);
        doc.fillColor(darkText).font('Helvetica').fontSize(9.5).text(label, 55, y + 7, { width: 370 });
        doc.fillColor(color).font('Helvetica-Bold').text(val, 440, y + 7, { align: 'right', width: 100 });
        y += 24;
      });

      y += 14;
      doc.rect(40, y, 515, 44).fillAndStroke('#ffffff', borderColor);
      doc.fillColor(darkText).fontSize(9.5)
        .font('Helvetica-Bold').text('Settlement Mode:', 55, y + 10)
        .font('Helvetica').text(data.settlementMethod || 'N/A', 160, y + 10)
        .font('Helvetica-Bold').text('Transaction Ref:', 55, y + 26)
        .font('Helvetica').text(data.transactionRef || 'N/A', 160, y + 26);

      const sigY = y + 85;
      doc.strokeColor(borderColor).lineWidth(1).moveTo(380, sigY).lineTo(540, sigY).stroke();
      doc.fillColor(darkText).fontSize(9).font('Helvetica-Bold').text('Authorized Signatory', 380, sigY + 6, { width: 160, align: 'center' });
      doc.fontSize(8).font('Helvetica').text(hostelTitle, 380, sigY + 18, { width: 160, align: 'center' });
      doc.fillColor('#6b7280').fontSize(8).text('Computer-generated Hostel Checkout & Final Settlement Statement.', 40, sigY + 6);

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
