import type { AuditReport, KeyDateItem, LeverageLevel } from "./types";

function formatIcsDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

function escapeIcs(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

/** Generates a standards-compliant .ics calendar file for key contract deadlines. */
export function downloadKeyDatesIcs(docTitle: string, keyDates: KeyDateItem[]): void {
  if (!keyDates.length) return;
  const now = new Date();
  const dtStamp = `${formatIcsDate(now)}T090000Z`;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//XianBieQian//Contract Guard//ZH",
    "CALSCALE:GREGORIAN",
  ];

  for (const item of keyDates) {
    const target = new Date(now.getTime() + item.offsetDays * 24 * 60 * 60 * 1000);
    const nextDay = new Date(target.getTime() + 24 * 60 * 60 * 1000);
    lines.push(
      "BEGIN:VEVENT",
      `UID:${item.id}-${Date.now()}@xianbieqian.kyledev.me`,
      `DTSTAMP:${dtStamp}`,
      `DTSTART;VALUE=DATE:${formatIcsDate(target)}`,
      `DTEND;VALUE=DATE:${formatIcsDate(nextDay)}`,
      `SUMMARY:${escapeIcs(`【先别签提醒】${item.title}`)}`,
      `DESCRIPTION:${escapeIcs(`关联文档：${docTitle}\n行动建议：${item.advice}`)}`,
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");

  const blob = new Blob([lines.join("\r\n")], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `先别签-关键节点提醒.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/** Builds a formal confirmation email / addendum text with exact original vs proposed clauses. */
export function buildFormalEmailText(
  report: AuditReport,
  resolvedIds: Set<string>,
  leverage: LeverageLevel
): string {
  const pending = report.findings.filter((f) => !resolvedIds.has(f.id));
  const list = pending.length > 0 ? pending : report.findings;
  const opening =
    leverage === "strong"
      ? `您好，我已认真审阅《${report.docTitle}》。为确保双方权责清晰、避免后续履约争议，在正式签署前有以下 ${list.length} 处条款建议同步修改或以补充协议确认：`
      : `您好，非常期待后续合作！我认真阅读了《${report.docTitle}》，在正式签字前有 ${list.length} 处条款想先和您书面核实确认，方便大家后续都更安心：`;

  const body = list.map((f, i) => {
    const script = leverage === "strong" ? f.firmScript : f.softScript;
    return [
      `${i + 1}. 【${f.category} · ${f.title}】`,
      `   - 原文表述：「${f.quote}」`,
      `   - 建议改写 / 书面明确：${f.revisedClause}`,
      `   - 沟通说明：${script}`,
    ].join("\n");
  });

  const missingLines =
    report.missingClauses.length > 0
      ? [
          "",
          "另外，以下关键细节原文暂未列明，烦请一并书面确认：",
          ...report.missingClauses.slice(0, 2).map((m, idx) => `${idx + 1}. ${m.title}：${m.suggestedAddition}`),
        ]
      : [];

  return [
    `主题：关于《${report.docTitle}》签署前条款书面确认`,
    "",
    opening,
    "",
    ...body,
    ...missingLines,
    "",
    "期待您的书面回复，确认无误后我将尽快完成签署。感谢理解与支持！",
  ].join("\n");
}
