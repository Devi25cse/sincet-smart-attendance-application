const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');

const DEFAULT_COLUMNS = [
  { header: 'Student ID', key: 'student_id', width: 16, pdfWidth: 70 },
  { header: 'Name', key: 'student_name', width: 24, pdfWidth: 115 },
  { header: 'Department', key: 'department', width: 13, pdfWidth: 50 },
  { header: 'Year', key: 'year', width: 8, pdfWidth: 40 },
  { header: 'Class', key: 'class', width: 11, pdfWidth: 60 },
  { header: 'Date', key: 'session_date', width: 13, pdfWidth: 70 },
  { header: 'Session', key: 'session_type', width: 11, pdfWidth: 60 },
  { header: 'Status', key: 'status', width: 10, pdfWidth: 55 },
  { header: 'Marked By', key: 'marked_by', width: 14, pdfWidth: 80 },
];

/** Streams an .xlsx workbook of the given rows directly to the response. `columns` lets callers (e.g. staff attendance) use a different field set. */
async function sendExcelReport(res, { rows, title, filename, columns }) {
  const cols = columns || DEFAULT_COLUMNS;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SINCET Smart Attendance App';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet((title || 'Attendance Report').slice(0, 31).replace(/[\\/?*[\]:]/g, '-'));
  sheet.columns = cols.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  sheet.getRow(1).font = { bold: true };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCE6F1' } };

  rows.forEach((r) => {
    const rowData = {};
    cols.forEach((c) => { rowData[c.key] = r[c.key] ?? '-'; });
    sheet.addRow(rowData);
  });

  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}.xlsx"`);
  await workbook.xlsx.write(res);
  res.end();
}

/** Streams a simple tabular PDF report directly to the response. `columns` lets callers use a different field set. */
function sendPdfReport(res, { rows, title, filename, columns }) {
  const cols = columns || DEFAULT_COLUMNS;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}.pdf"`);

  const doc = new PDFDocument({ margin: 36, size: 'A4', layout: 'landscape' });
  doc.pipe(res);

  doc.fontSize(16).font('Helvetica-Bold').text(title || 'Attendance Report', { align: 'center' });
  doc.moveDown(0.5);
  doc.fontSize(9).font('Helvetica').fillColor('#555').text(`Generated ${new Date().toLocaleString()} · ${rows.length} record(s)`, { align: 'center' });
  doc.moveDown(1);

  const headers = cols.map((c) => c.header);
  const colWidths = cols.map((c) => c.pdfWidth || 80);
  const startX = doc.page.margins.left;
  let y = doc.y;
  const rowHeight = 18;

  function drawHeaderRow() {
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#000');
    let x = startX;
    headers.forEach((h, i) => {
      doc.text(h, x, y, { width: colWidths[i], continued: false });
      x += colWidths[i];
    });
    y += rowHeight;
    doc.moveTo(startX, y - 4).lineTo(startX + colWidths.reduce((a, b) => a + b, 0), y - 4).strokeColor('#ccc').stroke();
  }

  function ensureSpace() {
    if (y > doc.page.height - doc.page.margins.bottom - rowHeight) {
      doc.addPage({ margin: 36, size: 'A4', layout: 'landscape' });
      y = doc.page.margins.top;
      drawHeaderRow();
    }
  }

  drawHeaderRow();
  doc.font('Helvetica').fontSize(8.5).fillColor('#222');

  rows.forEach((r) => {
    ensureSpace();
    let x = startX;
    cols.forEach((c, i) => {
      doc.text(String(r[c.key] ?? '-'), x, y, { width: colWidths[i] });
      x += colWidths[i];
    });
    y += rowHeight;
  });

  doc.end();
}

module.exports = { sendExcelReport, sendPdfReport, DEFAULT_COLUMNS };
