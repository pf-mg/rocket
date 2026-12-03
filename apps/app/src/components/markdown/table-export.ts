function escapeCsvValue(value: string): string {
  const normalized = value.replace(/\r?\n/g, " ").trim();
  return /[",\r\n]/.test(normalized)
    ? `"${normalized.replace(/"/g, '""')}"`
    : normalized;
}

export function rowsToCsv(rows: string[][]): string {
  return rows
    .map((row) => row.map(escapeCsvValue).join(","))
    .join("\r\n");
}

export function tableToCsv(table: HTMLTableElement): string {
  const rows = Array.from(table.rows).map((row) =>
    Array.from(row.cells).map((cell) => cell.innerText || cell.textContent || ""),
  );

  return rowsToCsv(rows);
}

export function csvExportFileName(now = new Date()): string {
  const stamp = [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
    String(now.getHours()).padStart(2, "0"),
    String(now.getMinutes()).padStart(2, "0"),
    String(now.getSeconds()).padStart(2, "0"),
  ].join("-");

  return `tabela-${stamp}.csv`;
}
