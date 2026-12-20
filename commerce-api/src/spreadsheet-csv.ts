import { AppError } from "./errors.js";

export const csvSpreadsheetPrefix = /^[\s\uFEFF]*[=+\-@＝＋－＠]|^[\t\r\n]/u;
const needsEscape = (value: string) => value.startsWith("'") || csvSpreadsheetPrefix.test(value);
export const spreadsheetCsvCell = (value: string) => `"${(needsEscape(value) ? "'" + value : value).replaceAll('"', '""')}"`;
export const csvCellInput = (value: string) => value.startsWith("'") && needsEscape(value.slice(1)) ? value.slice(1) : value;

export function readValidatedCsv(text: string, options: {
  maxBytes: number; maxRows: number; namespace: string; columns: readonly string[]; entity: string;
}) {
  if (Buffer.byteLength(text) > options.maxBytes)
    throw new AppError(413, `${options.namespace}_IMPORT_LIMIT`, `The CSV file must be ${Math.floor(options.maxBytes / 1024)} KB or smaller.`);
  text = text.replace(/^\uFEFF/u, "");
  if (text.includes("\0")) throw new AppError(422, `${options.namespace}_CSV_INVALID`, "Save the CSV as UTF-8 text.");
  const rows: Array<{ number: number; cells: string[] }> = [];
  let row: string[] = [], cell = "", state: "plain" | "quoted" | "after-quote" = "plain", record = 1;
  const invalid = () => new AppError(422, `${options.namespace}_CSV_INVALID`, `Check the quotation marks in CSV record ${record}.`);
  const finishCell = () => {
    row.push(cell);
    if (row.length > options.columns.length)
      throw new AppError(422, `${options.namespace}_CSV_COLUMNS`, `Record ${record} contains more than ${options.columns.length} columns.`);
    cell = "";
  };
  const finishRow = () => {
    finishCell();
    if (row.some(value => value.trim())) rows.push({ number: record, cells: row });
    if (rows.length > options.maxRows + 1)
      throw new AppError(422, `${options.namespace}_IMPORT_LIMIT`, `Import at most ${options.maxRows} data rows at a time.`);
    row = []; cell = ""; state = "plain"; record += 1;
  };
  for (let index = 0; index < text.length; index++) {
    const character = text[index]!;
    if (state === "quoted") {
      if (character !== '"') cell += character;
      else if (text[index + 1] === '"') { cell += '"'; index++; }
      else state = "after-quote";
    } else if (character === ",") { finishCell(); state = "plain"; }
    else if (character === "\n" || character === "\r") {
      if (character === "\r" && text[index + 1] === "\n") index++;
      finishRow();
    } else if (character === '"' && state === "plain" && cell === "") state = "quoted";
    else if (state !== "plain" || character === '"') throw invalid();
    else cell += character;
  }
  if (state === "quoted") throw invalid();
  finishRow();
  const header = rows.shift();
  if (!header || header.cells.length !== options.columns.length || header.cells.some((value, i) => value.trim() !== options.columns[i]))
    throw new AppError(422, `${options.namespace}_CSV_HEADER`, `Use the original column headers from the ${options.entity} CSV template, in the same order.`);
  if (!rows.length) throw new AppError(422, `${options.namespace}_CSV_EMPTY`, `Add at least one ${options.entity} row to import.`);
  return rows;
}
