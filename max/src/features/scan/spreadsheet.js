/* Tables as CSV, as tab-separated text and as an Excel file. */
const NUMBER = /^[-+]?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/;
const asNumber = (text) => (NUMBER.test(text) && !/^[-+]?0\d/.test(text) && text.replace(/\D/g, "").length < 16 ? Number(text.replaceAll(",", "")) : null);
/** A cell from a PDF must never become a formula in a spreadsheet: such cells get an apostrophe in front. */
const PLAIN = /^[-+]?\s?[$€£¥]?\s?[\d.,]*\s?%?$/; // -3.2 %, +$40 or a single dash
const harmless = (text) => (/^[=+\-@\t\r]/.test(text) && !PLAIN.test(text) ? `'${text}` : text);

export const toTsv = (rows) => rows.map((row) => row.map((text) => harmless(text.replace(/[\t\r\n]+/g, " "))).join("\t")).join("\r\n");
/** With a byte order mark, so that Excel reads accents correctly. */
export const toCsv = (rows) => `\ufeff${rows.map((row) => row.map((text) => { const safe = harmless(text); return /[",;\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe; }).join(",")).join("\r\n")}\r\n`;

const xml = (text) => text.replace(/[^\t\n\r\x20-\ud7ff\ue000-\ufffd]/g, "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
function columnName(c) { let name = ""; for (let n = c + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name; return name; }
/** Numbers become numbers; everything else is stored as plain text, which Excel never runs as a formula. */
export async function toXlsx(rows) {
  const { zipSync, strToU8 } = await import("fflate");
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const widths = rows[0].map((_, c) => Math.min(60, Math.max(8, ...rows.map((row) => (row[c] ?? "").length + 2))));
  const cells = (row, r) => row.map((text, c) => {
    const at = `${columnName(c)}${r + 1}`, number = asNumber(text);
    if (!text) return "";
    return number !== null ? `<c r="${at}"${text.includes(",") ? ` s="${text.includes(".") ? 2 : 1}"` : ""}><v>${number}</v></c>` : `<c r="${at}" t="inlineStr"><is><t xml:space="preserve">${xml(text)}</t></is></c>`;
  }).join("");
  const main = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", rel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", pack = "http://schemas.openxmlformats.org/package/2006";
  const files = {
    "[Content_Types].xml": `<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`,
    "_rels/.rels": `<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="Table" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml": `<styleSheet xmlns="${main}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    "xl/worksheets/sheet1.xml": `<worksheet xmlns="${main}"><cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${cells(row, r)}</row>`).join("")}</sheetData></worksheet>`,
  };
  return zipSync(Object.fromEntries(Object.entries(files).map(([name, content]) => [name, strToU8(head + content)])));
}
