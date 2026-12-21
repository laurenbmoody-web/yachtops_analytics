import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

// Export the current week's rotation schedule to a landscape A4 PDF:
// crew down the left, a column per day (Mon–Sun), duties stacked in each cell.
// Mirrors the house style used by the muster export (navy header, cool greys).
export function exportSchedulePdf({
  vesselName = '',
  departmentName = '',
  weekDates = [],
  members = [],
  dutiesForCell, // (memberId, date) => string[]  (duty names for that cell)
}) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  const now = new Date();

  const first = weekDates?.[0];
  const last = weekDates?.[weekDates.length - 1];
  const fmt = (d) => d?.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
  const range = first && last ? `${fmt(first)} – ${fmt(last)} ${last.getFullYear()}` : '';

  // Title + sub-line
  doc.setFont('helvetica', 'bold'); doc.setFontSize(16); doc.setTextColor(28, 27, 58);
  doc.text(`${vesselName ? vesselName + ' — ' : ''}Duty schedule`, 14, 15);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(110, 110, 110);
  const sub = [departmentName, range].filter(Boolean).join('  ·  ');
  if (sub) doc.text(sub, 14, 21);
  doc.setTextColor(0, 0, 0);

  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const head = [[
    'Crew',
    ...weekDates.map((d, i) => `${dayNames[i] || ''}\n${d?.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`),
  ]];

  const body = (members || []).map((m) => [
    m?.name || '',
    ...weekDates.map((d) => {
      const names = (dutiesForCell?.(m?.id, d) || []).filter(Boolean);
      return names.length ? names.join('\n') : '—';
    }),
  ]);

  autoTable(doc, {
    startY: sub ? 26 : 20,
    head,
    body,
    styles: { fontSize: 8.5, cellPadding: 2, valign: 'top', lineColor: [229, 231, 235], lineWidth: 0.1 },
    headStyles: { fillColor: [28, 27, 58], textColor: 255, halign: 'center', valign: 'middle', fontSize: 9 },
    columnStyles: { 0: { fontStyle: 'bold', cellWidth: 42, valign: 'middle' } },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    didParseCell: (data) => {
      if (data.column.index >= 1) {
        data.cell.styles.halign = 'center';
        if (data.section === 'body' && data.cell.raw === '—') {
          data.cell.styles.textColor = [174, 180, 194];
        }
      }
    },
  });

  // Footer: generated timestamp
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); doc.setTextColor(150, 150, 150);
  doc.text(
    `Generated ${now.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`,
    14, doc.internal.pageSize.getHeight() - 8
  );

  const stamp = first ? first.toISOString().slice(0, 10) : now.toISOString().slice(0, 10);
  const deptSlug = (departmentName || 'schedule').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  doc.save(`duty-schedule-${deptSlug}-${stamp}.pdf`);
}
