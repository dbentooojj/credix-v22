import PDFDocument from "pdfkit";
import { DEFAULT_TIME_ZONE } from "../lib/date-time";
import { sumStatementAmounts } from "./statement-totals.service";

export type StatementMovement = {
  date: Date;
  createdAt: Date;
  description: string;
  accountName: string;
  type: "income" | "expense";
  amount: number;
};

type StatementPdfInput = {
  balances?: { openingBalance: number; closingBalance: number; filtered: boolean; dailyClosingBalances: Record<string, number> };
  hideTransfers?: boolean;
  startDate: string;
  endDate: string;
  accountName: string;
  issuedAt: Date;
  movements: StatementMovement[];
};

const colors = {
  navy: "#11243D",
  blue: "#315EEB",
  paleBlue: "#EFF4FF",
  border: "#DCE4EF",
  muted: "#60718A",
  green: "#087A55",
  red: "#BD3551",
  white: "#FFFFFF",
};

const dateFormat = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" });
const issuedFormat = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: DEFAULT_TIME_ZONE });
const timeFormat = new Intl.DateTimeFormat("pt-BR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: DEFAULT_TIME_ZONE });
const moneyFormat = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const money = (value: number) => moneyFormat.format(value);
const isoDate = (date: Date) => date.toISOString().slice(0, 10);
const displayDate = (iso: string) => dateFormat.format(new Date(`${iso}T00:00:00Z`));

export function renderFinancialStatementPdf(input: StatementPdfInput): PDFKit.PDFDocument {
  const doc = new PDFDocument({ size: "A4", margins: { top: 44, right: 44, bottom: 58, left: 44 }, bufferPages: true, info: { Title: "Extrato financeiro - Credix", Author: "Credix" } });
  const left = 44;
  const right = doc.page.width - 44;
  const width = right - left;
  const bottom = doc.page.height - 95;
  let y = 44;

  const drawPageHeader = (continued = false) => {
    doc.rect(left, 44, 4, 27).fill(colors.blue);
    doc.font("Helvetica-Bold").fontSize(10).fillColor(colors.blue).text("CREDIX", left + 13, 45, { lineBreak: false });
    doc.font("Helvetica-Bold").fontSize(17).fillColor(colors.navy).text("Extrato financeiro", left + 13, 57, { lineBreak: false });
    if (continued) doc.font("Helvetica").fontSize(8).fillColor(colors.muted).text("Continuação", right - 85, 60, { width: 85, align: "right", lineBreak: false });
    doc.moveTo(left, 83).lineTo(right, 83).strokeColor(colors.border).lineWidth(1).stroke();
    y = 98;
  };
  const newPage = () => { doc.addPage(); drawPageHeader(true); };

  drawPageHeader();
  doc.font("Helvetica").fontSize(9).fillColor(colors.muted).text("PERÍODO", left, y, { lineBreak: false });
  doc.text("CONTA", left + 260, y, { lineBreak: false });
  y += 16;
  doc.font("Helvetica-Bold").fontSize(11).fillColor(colors.navy)
    .text(`${displayDate(input.startDate)} a ${displayDate(input.endDate)}`, left, y, { width: 250, lineBreak: false });
  doc.text(input.accountName, left + 260, y, { width: width - 260, height: 30, ellipsis: true });
  y += 43;

  const { incomeCents, expenseCents, dailyCents } = sumStatementAmounts(input.movements);
  const { balances } = input;
  const result = (incomeCents - expenseCents) / 100;
  const signColor = (value: number) => value < 0 ? colors.red : value > 0 ? colors.green : colors.navy;
  const countLabel = (count: number) => `${count} ${count === 1 ? "movimentação" : "movimentações"}`;
  const summaries = [
    { label: "ENTRADAS", value: money(incomeCents / 100), color: colors.green },
    { label: "SAÍDAS", value: money(expenseCents / 100), color: colors.red },
  ];
  if (balances) {
    summaries.unshift({ label: "SALDO ANTERIOR", value: money(balances.openingBalance), color: colors.navy });
    summaries.push({ label: "SALDO FINAL", value: money(balances.closingBalance), color: signColor(balances.closingBalance) });
  }
  const columnWidth = width / summaries.length;
  doc.roundedRect(left, y, width, 82, 7).fill(colors.paleBlue);
  summaries.forEach((summary, index) => {
    const x = left + index * columnWidth;
    if (index) doc.moveTo(x, y + 10).lineTo(x, y + 43).strokeColor(colors.border).stroke();
    doc.font("Helvetica-Bold").fontSize(8).fillColor(colors.muted).text(summary.label, x + 10, y + 12, { lineBreak: false });
    doc.fontSize(13);
    const size = 13 * Math.min(1, (columnWidth - 20) / doc.widthOfString(summary.value));
    doc.fontSize(size).fillColor(summary.color).text(summary.value, x + 10, y + 27, { lineBreak: false });
  });
  doc.moveTo(left + 10, y + 52).lineTo(right - 10, y + 52).strokeColor(colors.border).stroke();
  doc.font("Helvetica").fontSize(9).fillColor(colors.navy)
    .text(balances?.filtered ? "Resultado filtrado" : "Resultado do período", left + 10, y + 62, { lineBreak: false });
  doc.font("Helvetica-Bold").fontSize(10).fillColor(signColor(result)).text(money(result), left + 105, y + 61, { lineBreak: false });
  doc.font("Helvetica").fontSize(9).fillColor(colors.navy)
    .text(countLabel(input.movements.length), right - 170, y + 62, { width: 160, align: "right", lineBreak: false });
  y += 100;
  if (balances?.filtered) {
    doc.font("Helvetica").fontSize(9).fillColor(colors.muted)
      .text("Os filtros afetam as entradas, as saídas e o resultado. Os saldos incluem todas as movimentações da conta.", left, y - 8, { width });
    y = doc.y + 14;
  }
  if (input.hideTransfers) {
    const note = "A lista de movimentações exclui transferências internas e seus estornos.";
    doc.font("Helvetica").fontSize(9).fillColor(colors.muted).text(note, left, y - 8, { width });
    y += 16;
  }

  const groups = new Map<string, StatementMovement[]>();
  input.movements.forEach((movement) => {
    const day = isoDate(movement.date);
    const group = groups.get(day) ?? [];
    group.push(movement);
    groups.set(day, group);
  });

  const drawGroupHeader = (day: string, rows: StatementMovement[], continued = false) => {
    const balance = (dailyCents[day] ?? 0) / 100;
    const closing = balances?.dailyClosingBalances[day];
    const rightColumn = { width: 210, align: "right" as const, lineBreak: false };
    doc.roundedRect(left, y, width, 40, 6).fill(colors.paleBlue);
    doc.font("Helvetica-Bold").fontSize(10).fillColor(colors.navy).text(`${displayDate(day)}${continued ? " (continuação)" : ""}`, left + 10, y + 8, { lineBreak: false });
    doc.fillColor(signColor(balance)).text(`Resultado ${money(balance)}`, right - 220, y + 8, rightColumn);
    doc.font("Helvetica").fontSize(8.5).fillColor(colors.muted).text(countLabel(rows.length), left + 10, y + 22, { lineBreak: false });
    if (closing != null) doc.text(`Saldo final ${money(closing)}`, right - 220, y + 22, rightColumn);
    y += 48;
    doc.font("Helvetica-Bold").fontSize(8).fillColor(colors.muted);
    doc.text("DESCRIÇÃO", left + 7, y, { lineBreak: false });
    doc.text("CONTA", left + 246, y, { lineBreak: false });
    doc.text("HORA", left + 345, y, { lineBreak: false });
    doc.text("VALOR", left + 399, y, { width: width - 406, align: "right", lineBreak: false });
    y += 17;
    doc.moveTo(left, y).lineTo(right, y).strokeColor(colors.border).lineWidth(0.7).stroke();
    y += 5;
  };

  if (groups.size === 0) {
    doc.font("Helvetica").fontSize(11).fillColor(colors.muted).text("Nenhuma movimentação visível com os filtros selecionados.", left, y + 10, { width });
  }

  for (const [day, rows] of groups) {
    if (y + 100 > bottom) newPage();
    drawGroupHeader(day, rows);
    for (const row of rows) {
      doc.font("Helvetica").fontSize(9);
      const descriptionHeight = doc.heightOfString(row.description, { width: 229 });
      const accountHeight = doc.heightOfString(row.accountName, { width: 88 });
      const rowHeight = Math.max(29, Math.ceil(Math.max(descriptionHeight, accountHeight)) + 13);
      if (y + rowHeight > bottom) {
        newPage();
        drawGroupHeader(day, rows, true);
      }
      doc.font("Helvetica").fontSize(9).fillColor(colors.navy).text(row.description, left + 7, y + 7, { width: 229 });
      doc.fontSize(8.5).text(row.accountName, left + 246, y + 7, { width: 88 });
      doc.text(timeFormat.format(row.createdAt), left + 345, y + 7, { width: 47, lineBreak: false });
      doc.font("Helvetica-Bold").fontSize(9).fillColor(row.type === "income" ? colors.green : colors.red)
        .text(`${row.type === "income" ? "+" : "-"}${money(row.amount)}`, left + 399, y + 7, { width: width - 406, align: "right", lineBreak: false });
      y += rowHeight;
      doc.moveTo(left, y).lineTo(right, y).strokeColor(colors.border).lineWidth(0.5).stroke();
    }
    y += 17;
  }

  const pages = doc.bufferedPageRange();
  for (let page = 0; page < pages.count; page += 1) {
    doc.switchToPage(page);
    const footerY = doc.page.height - 74;
    doc.moveTo(left, footerY - 12).lineTo(right, footerY - 12).strokeColor(colors.border).lineWidth(0.7).stroke();
    doc.font("Helvetica").fontSize(8).fillColor(colors.muted).text(`Credix  |  Emitido em ${issuedFormat.format(input.issuedAt)}`, left, footerY, { lineBreak: false });
    doc.text(`Página ${page + 1}/${pages.count}`, right - 90, footerY, { width: 90, align: "right", lineBreak: false });
  }
  doc.end();
  return doc;
}
