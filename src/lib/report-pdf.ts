/**
 * Small A4 report writer (pdfkit) shared by the daily Onboarding and Settlement PDFs.
 * Reuses the proposal export's fonts, palette and logo, like the Media Monitoring PDF.
 */
import PDFDocument from 'pdfkit';
import { PALETTE as C, dupoinLogo, imageSize, type FontWeight } from '@/lib/partnership/proposal-art';
import { containBox, pdfFont, registerFonts } from '@/lib/partnership/proposal-canvas';

const PAGE_W = 595.28;
const MARGIN_X = 40;
const TOP = 40;
const BOTTOM = 800;
const CONTENT_W = PAGE_W - MARGIN_X * 2;

export type Align = 'left' | 'right' | 'center';
export interface TableOptions {
  align?: Align[];
  /** Row indexes (0 = header) drawn bold on a tinted background, e.g. totals. */
  emphasis?: number[];
  fontSize?: number;
}

export interface ReportPdf {
  h2(text: string): void;
  paragraph(text: string, size?: number, color?: string): void;
  note(text: string): void;
  table(rows: string[][], widths: number[], options?: TableOptions): void;
  keyValues(rows: Array<[string, string]>): void;
  signatures(labels: string[]): void;
  finish(): Promise<Buffer>;
}

export async function createReportPdf(input: { title: string; subtitle: string; generatedAt?: Date }): Promise<ReportPdf> {
  const doc = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: false, bufferPages: true, info: { Title: `${input.title} · ${input.subtitle}`, Author: 'MarketingOS' } });
  registerFonts(doc);
  const chunks: Buffer[] = [];
  doc.on('data', chunk => chunks.push(chunk as Buffer));
  const done = new Promise<Buffer>((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  let y = TOP;
  const font = (weight: FontWeight, size: number, color: string = C.ink) => doc.font(pdfFont(weight)).fontSize(size).fillColor(color);
  const addPage = () => { doc.addPage({ size: 'A4', margin: 0 }); y = TOP; };
  const ensure = (height: number) => { if (y + height > BOTTOM) addPage(); };

  addPage();
  doc.save().rect(0, 0, PAGE_W, 84).fill(C.docBlack).restore();
  try {
    const logo = await dupoinLogo();
    const box = containBox({ x: PAGE_W - MARGIN_X - 100, y: 22, w: 100, h: 40 }, await imageSize(logo));
    doc.image(logo, box.x, box.y, { width: box.w, height: box.h });
  } catch { /* logo optional */ }
  font('semibold', 18, C.teal).text(input.title, MARGIN_X, 24, { width: CONTENT_W - 120 });
  font('regular', 10, '#FFFFFF').text(input.subtitle, MARGIN_X, 52, { width: CONTENT_W - 120 });
  y = 104;

  const generated = (input.generatedAt ?? new Date()).toLocaleString('en-GB', { timeZone: 'Asia/Jakarta', dateStyle: 'medium', timeStyle: 'short' });

  const api: ReportPdf = {
    h2(text) {
      ensure(60);
      y += 4;
      font('semibold', 13, C.ink).text(text, MARGIN_X, y, { width: CONTENT_W });
      y = doc.y + 3;
      doc.save().rect(MARGIN_X, y, 36, 3).fill(C.teal).restore();
      y += 10;
    },
    paragraph(text, size = 9.5, color = C.body) {
      if (!text) return;
      const h = doc.font(pdfFont('regular')).fontSize(size).heightOfString(text, { width: CONTENT_W, lineGap: 2 });
      ensure(Math.min(h, 120));
      font('regular', size, color).text(text, MARGIN_X, y, { width: CONTENT_W, lineGap: 2 });
      y = doc.y + 6;
    },
    note(text) { api.paragraph(text, 7.5, C.muted); },
    table(rows, widths, options = {}) {
      const total = widths.reduce((sum, w) => sum + w, 0);
      const cols = widths.map(w => (w / total) * CONTENT_W);
      const size = options.fontSize ?? 8.5;
      const pad = 5;
      const emphasis = new Set(options.emphasis ?? []);
      rows.forEach((row, rowIndex) => {
        const head = rowIndex === 0;
        const bold = head || emphasis.has(rowIndex);
        const h = Math.max(18, ...row.map((cell, index) => doc.font(pdfFont(bold ? 'semibold' : 'regular')).fontSize(size).heightOfString(cell || ' ', { width: cols[index] - pad * 2 }) + pad * 2));
        ensure(h);
        let x = MARGIN_X;
        row.forEach((cell, index) => {
          doc.save().rect(x, y, cols[index], h).fill(head ? C.tealSoft : emphasis.has(rowIndex) ? C.tealCell : '#FFFFFF').restore();
          doc.save().rect(x, y, cols[index], h).lineWidth(0.5).stroke(C.tableLine).restore();
          font(bold ? 'semibold' : 'regular', size, C.ink).text(cell || ' ', x + pad, y + pad, { width: cols[index] - pad * 2, align: head ? (options.align?.[index] === 'right' ? 'right' : 'left') : (options.align?.[index] ?? 'left') });
          x += cols[index];
        });
        y += h;
      });
      y += 10;
    },
    keyValues(rows) {
      for (const [label, value] of rows) {
        ensure(16);
        font('regular', 9, C.muted).text(label, MARGIN_X, y, { width: 140 });
        font('semibold', 9, C.ink).text(value, MARGIN_X + 140, y, { width: CONTENT_W - 140 });
        y = Math.max(doc.y, y + 12) + 2;
      }
      y += 6;
    },
    signatures(labels) {
      ensure(80);
      y += 10;
      const w = CONTENT_W / labels.length;
      labels.forEach((label, index) => {
        const x = MARGIN_X + index * w;
        font('regular', 9, C.muted).text(label, x, y, { width: w - 20 });
        doc.save().moveTo(x, y + 52).lineTo(x + w - 30, y + 52).lineWidth(0.5).stroke(C.tableLine).restore();
      });
      y += 64;
    },
    async finish() {
      const range = doc.bufferedPageRange();
      for (let index = range.start; index < range.start + range.count; index += 1) {
        doc.switchToPage(index);
        font('regular', 7, C.muted).text(`Generated by MarketingOS · ${generated} WIB · Page ${index + 1} of ${range.count}`, MARGIN_X, 816, { width: CONTENT_W, align: 'center', lineBreak: false });
      }
      doc.end();
      return done;
    },
  };
  return api;
}
