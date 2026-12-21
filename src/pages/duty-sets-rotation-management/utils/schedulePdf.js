import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';

// ── Cargo-branded duty schedule PDF ──
// Landscape A4: a branded header (logo + vessel + week), a colour legend, then
// the week grid with each duty drawn as a colour-tinted pill — the same colour
// a duty carries on screen — so the sheet reads at a glance.

const hexToRgb = (hex) => {
  const h = String(hex || '#1C1B3A').replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
// Pale wash of a colour on white (same idea as the on-screen soft chips).
const tintRgb = (hex, a = 0.14) => {
  const [r, g, b] = hexToRgb(hex);
  return [Math.round(r * a + 255 * (1 - a)), Math.round(g * a + 255 * (1 - a)), Math.round(b * a + 255 * (1 - a))];
};

const loadImage = async (url) => {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const fr = new FileReader();
      fr.onloadend = () => resolve(fr.result);
      fr.onerror = () => resolve(null);
      fr.readAsDataURL(blob);
    });
  } catch { return null; }
};

export async function exportSchedulePdf({
  vesselName = '',
  departmentName = '',
  weekDates = [],
  members = [],
  dutiesForCell, // (memberId, date) => [{ name, color }]
}) {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'landscape' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const M = 14;
  const now = new Date();

  const NAVY = [28, 27, 58];
  const TERRA = [198, 90, 26];
  const MUTED = [139, 132, 120];

  const first = weekDates?.[0];
  const last = weekDates?.[weekDates.length - 1];
  const fmt = (d) => d?.toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });
  const range = first && last ? `${fmt(first)} – ${fmt(last)} ${last.getFullYear()}` : '';

  // Logo is loaded once and placed small in the footer (bottom-right).
  const logo = await loadImage('/cargo-wordmark.png');

  // ── Editorial header — mirrors the app's meta strip + serif headline ──
  // Eyebrow: a terracotta dot, then tracked small-caps context.
  doc.setFillColor(...TERRA); doc.circle(M + 0.6, 11.3, 0.9, 'F');
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8); doc.setTextColor(...MUTED);
  doc.setCharSpace(0.6);
  doc.text(['DUTIES', (departmentName || '').toUpperCase(), (range || '').toUpperCase()].filter(Boolean).join('   ·   '), M + 3.2, 12);
  doc.setCharSpace(0);

  // Serif headline: "Duty schedule." with a terracotta period, editorial-style.
  doc.setFont('times', 'bold'); doc.setFontSize(23); doc.setTextColor(...NAVY);
  doc.text('Duty schedule', M, 22);
  const tw = doc.getTextWidth('Duty schedule');
  doc.setTextColor(...TERRA); doc.text('.', M + tw + 0.4, 22);

  // Vessel, right-aligned in the same serif.
  if (vesselName) {
    doc.setFont('times', 'bold'); doc.setFontSize(15); doc.setTextColor(...NAVY);
    doc.text(vesselName, pageW - M, 21, { align: 'right' });
  }

  // Terracotta rule under the header.
  const ruleY = 27;
  doc.setDrawColor(...TERRA); doc.setLineWidth(0.5);
  doc.line(M, ruleY, pageW - M, ruleY);

  // Duty colours still carry through the grid; no separate legend (the names
  // are on the rota). Build the per-cell duty cache for the pills.
  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const cellCache = {}; // "mi_di" -> [{name,color}]
  members.forEach((m, mi) => {
    weekDates.forEach((d, di) => {
      cellCache[`${mi}_${di}`] = (dutiesForCell?.(m?.id, d) || []).filter(x => x?.name);
    });
  });

  const tableTop = ruleY + 5;

  // ── Grid ──
  const crewW = 42;
  const dayW = (pageW - M * 2 - crewW) / 7;
  const head = [['Crew', ...weekDates.map((d, i) => `${dayNames[i] || ''}\n${d?.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`)]];
  const body = members.map((m) => [m?.name || '', ...weekDates.map(() => '')]);

  // Crew names in the serif for an editorial feel; days in the sans.
  const colStyles = { 0: { cellWidth: crewW, font: 'times', fontStyle: 'bold', valign: 'middle', textColor: NAVY } };
  for (let i = 1; i <= 7; i++) colStyles[i] = { cellWidth: dayW };

  autoTable(doc, {
    startY: tableTop,
    head,
    body,
    margin: { left: M, right: M },
    // Editorial grid: no heavy fills, hairline rules, generous padding.
    theme: 'grid',
    styles: { fontSize: 8.5, cellPadding: 2.4, valign: 'top', lineColor: [238, 240, 244], lineWidth: 0.1, textColor: NAVY },
    headStyles: { fillColor: [248, 250, 252], textColor: NAVY, halign: 'center', valign: 'middle', fontSize: 8, fontStyle: 'bold', cellPadding: 2.6, lineColor: [229, 231, 235], lineWidth: 0.1 },
    alternateRowStyles: { fillColor: [252, 252, 253] },
    columnStyles: colStyles,
    didParseCell: (data) => {
      if (data.section === 'body' && data.column.index >= 1) {
        const mi = data.row.index, di = data.column.index - 1;
        const list = cellCache[`${mi}_${di}`] || [];
        doc.setFontSize(7);
        let h = 3;
        list.forEach(x => {
          const lines = doc.splitTextToSize(x.name, dayW - 7);
          h += lines.length * 3 + 3.2;
        });
        data.cell.styles.minCellHeight = Math.max(11, h);
      }
    },
    didDrawCell: (data) => {
      if (data.section !== 'body' || data.column.index < 1) return;
      const mi = data.row.index, di = data.column.index - 1;
      const list = cellCache[`${mi}_${di}`] || [];
      const { x, y, width } = data.cell;
      if (!list.length) {
        doc.setTextColor(210, 214, 222); doc.setFontSize(9);
        doc.text('—', x + width / 2, y + 6, { align: 'center' });
        return;
      }
      let cy = y + 2;
      list.forEach(d => {
        doc.setFontSize(7);
        const lines = doc.splitTextToSize(d.name, width - 7);
        const ph = lines.length * 3 + 2.6;
        doc.setFillColor(...tintRgb(d.color));
        doc.roundedRect(x + 1.4, cy, width - 2.8, ph, 1.2, 1.2, 'F');
        doc.setFillColor(...hexToRgb(d.color));
        doc.circle(x + 3.8, cy + ph / 2, 0.9, 'F');
        doc.setTextColor(...hexToRgb(d.color));
        doc.text(lines, x + 6, cy + 3.2);
        cy += ph + 1.2;
      });
    },
  });

  // ── Footer: generated timestamp left, small Cargo logo bottom-right ──
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(150, 150, 150);
  doc.text(
    `Generated ${now.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}`,
    M, pageH - 7
  );
  if (logo) {
    try {
      const props = doc.getImageProperties(logo);
      const h = 4.5;
      const w = props.width && props.height ? (props.width / props.height) * h : 19;
      doc.addImage(logo, 'PNG', pageW - M - w, pageH - 9.5, w, h);
    } catch {
      doc.setTextColor(150, 150, 150); doc.text('Cargo', pageW - M, pageH - 7, { align: 'right' });
    }
  } else {
    doc.setTextColor(150, 150, 150); doc.text('Cargo', pageW - M, pageH - 7, { align: 'right' });
  }

  const stamp = first ? first.toISOString().slice(0, 10) : now.toISOString().slice(0, 10);
  const deptSlug = (departmentName || 'schedule').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  doc.save(`duty-schedule-${deptSlug}-${stamp}.pdf`);
}
