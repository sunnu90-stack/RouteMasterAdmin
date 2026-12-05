// CSV / Excel downloads for reports.
const ExcelJS = require("exceljs");

function csvCell(v) {
  const s = v === undefined || v === null ? "" : String(v);
  // Stop spreadsheet formula injection (=, +, -, @ at the start).
  const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
  return /[",\n]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}

async function send(res, name, columns, rows, format) {
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === "xlsx") {
    const wb = new ExcelJS.Workbook();
    wb.creator = "RouteMaster Admin";
    const ws = wb.addWorksheet(name.slice(0, 31));
    ws.columns = columns.map((c) => ({header: c.label, key: c.key, width: c.width || 20}));
    ws.getRow(1).font = {bold: true};
    rows.forEach((r) => ws.addRow(r));
    res.setHeader("Content-Type",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    res.setHeader("Content-Disposition", `attachment; filename="${name}-${stamp}.xlsx"`);
    await wb.xlsx.write(res);
    return res.end();
  }
  const lines = [columns.map((c) => csvCell(c.label)).join(",")];
  rows.forEach((r) => lines.push(columns.map((c) => csvCell(r[c.key])).join(",")));
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${name}-${stamp}.csv"`);
  res.send("﻿" + lines.join("\n"));
}

module.exports = {send};
