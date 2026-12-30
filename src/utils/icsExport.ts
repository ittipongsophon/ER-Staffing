import type {
  MonthRecord,
  SecondaryDuty,
  ShiftCell,
  ShiftCode,
  StaffMember,
} from '../types/staffing';
import {
  formatShiftDescription,
  formatStaffShortName,
  getDaysInMonth,
  THAI_MONTHS,
} from './optimizer';

const DUTY_TEXT: Record<Exclude<SecondaryDuty, ''>, string> = {
  RG: 'ER Registry (RG)',
  EMS: 'ทีมออกเหตุฉุกเฉิน (EMS)',
  '1669': 'ศูนย์รับแจ้งเหตุ 1669',
  SV: 'งานบริการ (SV)',
};

export interface IcsExportOptions {
  unitName: string;
  month: MonthRecord;
  staff: StaffMember;
  includeOffAndLeave?: boolean;
  reminderMinutes?: number; // 0 = no reminder
}

interface ShiftTimeSpan {
  summaryPrefix: string;
  startHour?: number;
  startMin?: number;
  endHour?: number;
  endMin?: number;
  allDay?: boolean;
  isWorkShift: boolean;
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function formatUtcTimestamp(ms: number): string {
  const d = new Date(ms);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}${mm}${dd}T${hh}${mi}${ss}Z`;
}

function formatAllDayDate(yearAD: number, monthIndex: number, day: number): string {
  const d = new Date(Date.UTC(yearAD, monthIndex, day));
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  return `${yyyy}${mm}${dd}`;
}

function getSpansForShiftCode(code?: ShiftCode): ShiftTimeSpan[] {
  if (!code) return [];
  switch (code) {
    case 'ด':
      return [{ summaryPrefix: 'เวรดึก (ด)', startHour: 0, startMin: 0, endHour: 8, endMin: 0, isWorkShift: true }];
    case 'ช':
      return [{ summaryPrefix: 'เวรเช้า (ช)', startHour: 8, startMin: 0, endHour: 16, endMin: 0, isWorkShift: true }];
    case 'บ':
      return [{ summaryPrefix: 'เวรบ่าย (บ)', startHour: 16, startMin: 0, endHour: 24, endMin: 0, isWorkShift: true }];
    case 'ชบ':
      return [{ summaryPrefix: 'เวรควบเช้า-บ่าย (ชบ)', startHour: 8, startMin: 0, endHour: 24, endMin: 0, isWorkShift: true }];
    case 'ดช':
      return [{ summaryPrefix: 'เวรควบดึก-เช้า (ดช)', startHour: 0, startMin: 0, endHour: 16, endMin: 0, isWorkShift: true }];
    case 'ดบ':
      return [
        { summaryPrefix: 'เวรดึก (ดบ · ช่วงที่ 1)', startHour: 0, startMin: 0, endHour: 8, endMin: 0, isWorkShift: true },
        { summaryPrefix: 'เวรบ่าย (ดบ · ช่วงที่ 2)', startHour: 16, startMin: 0, endHour: 24, endMin: 0, isWorkShift: true },
      ];
    case 'ปช':
    case 'อบรม':
      return [{ summaryPrefix: 'ประชุม / อบรม (ปช)', startHour: 8, startMin: 0, endHour: 16, endMin: 0, isWorkShift: true }];
    case 'ปฐม':
      return [{ summaryPrefix: 'ออกหน่วยปฐมพยาบาล', startHour: 8, startMin: 0, endHour: 16, endMin: 0, isWorkShift: true }];
    case 'ว':
      return [{ summaryPrefix: 'วิทยากร (ว)', startHour: 8, startMin: 0, endHour: 16, endMin: 0, isWorkShift: true }];
    case 'OFF':
      return [{ summaryPrefix: 'วันหยุด (OFF)', allDay: true, isWorkShift: false }];
    case 'ล':
      return [{ summaryPrefix: 'ลาพักผ่อน (ล)', allDay: true, isWorkShift: false }];
    case 'ป':
      return [{ summaryPrefix: 'ลาป่วย (ป)', allDay: true, isWorkShift: false }];
    case 'ก':
      return [{ summaryPrefix: 'ลากิจ (ก)', allDay: true, isWorkShift: false }];
    default:
      return [];
  }
}

function buildDayEvents(
  options: IcsExportOptions,
  day: number,
  cell: ShiftCell | undefined,
  dtStamp: string
): string[] {
  const { unitName, month, staff, includeOffAndLeave = false, reminderMinutes = 60 } = options;
  const code = cell?.code;
  const spans = getSpansForShiftCode(code);
  if (spans.length === 0) return [];

  const yearAD = month.yearBE - 543;
  const staffLabel = formatStaffShortName(staff);
  const dutyLabel = cell?.duty ? DUTY_TEXT[cell.duty] || cell.duty : '';
  const location = `แผนกอุบัติเหตุและฉุกเฉิน (${unitName}) โรงพยาบาลบุรีรัมย์`;
  const lines: string[] = [];

  spans.forEach((span, idx) => {
    if (!span.isWorkShift && !includeOffAndLeave) return;

    const uid = `nurseaier-${staff.id}-${month.key}-d${day}-${idx}@buriram-er.local`;
    const dutyTag = cell?.duty ? ` [${cell.duty}]` : '';
    const summary = `${span.summaryPrefix}${dutyTag} · ER รพ.บุรีรัมย์`;

    const descParts = [
      `บุคลากร: ${staffLabel} (${staff.profession})`,
      `ตารางเวร: ${formatShiftDescription(code)}`,
      dutyLabel ? `หน้าที่เสริม: ${dutyLabel}` : '',
      cell?.note ? `หมายเหตุ: ${cell.note}` : '',
      month.approval?.status === 'approved' ? 'สถานะตารางเวร: อนุมัติแล้ว' : 'สถานะตารางเวร: ร่าง/รอตรวจสอบ',
    ].filter(Boolean);

    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${uid}`);
    lines.push(`DTSTAMP:${dtStamp}`);

    if (span.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${formatAllDayDate(yearAD, month.monthIndex, day)}`);
      lines.push(`DTEND;VALUE=DATE:${formatAllDayDate(yearAD, month.monthIndex, day + 1)}`);
    } else {
      const startMs = Date.UTC(
        yearAD,
        month.monthIndex,
        day,
        (span.startHour ?? 8) - 7,
        span.startMin ?? 0,
        0
      );
      const endMs = Date.UTC(
        yearAD,
        month.monthIndex,
        day,
        (span.endHour ?? 16) - 7,
        span.endMin ?? 0,
        0
      );
      lines.push(`DTSTART:${formatUtcTimestamp(startMs)}`);
      lines.push(`DTEND:${formatUtcTimestamp(endMs)}`);
    }

    lines.push(`SUMMARY:${escapeIcsText(summary)}`);
    lines.push(`LOCATION:${escapeIcsText(location)}`);
    lines.push(`DESCRIPTION:${escapeIcsText(descParts.join('\n'))}`);
    lines.push('STATUS:CONFIRMED');

    if (span.isWorkShift && reminderMinutes > 0 && !span.allDay) {
      lines.push('BEGIN:VALARM');
      lines.push(`TRIGGER:-PT${reminderMinutes}M`);
      lines.push('ACTION:DISPLAY');
      lines.push(`DESCRIPTION:${escapeIcsText(`แจ้งเตือนก่อนขึ้นเวร ${span.summaryPrefix}`)}`);
      lines.push('END:VALARM');
    }

    lines.push('END:VEVENT');
  });

  return lines;
}

function wrapCalendar(calName: string, eventLines: string[]): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//NurseAI-ER Buriram Hospital//Shift Schedule//TH',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcsText(calName)}`,
    'X-WR-TIMEZONE:Asia/Bangkok',
    ...eventLines,
    'END:VCALENDAR',
    '',
  ].join('\r\n');
}

function sanitizeFilenameSegment(text: string): string {
  return text.trim().replace(/[\\/:*?"<>|\s]+/g, '_');
}

export function buildStaffMonthIcs(options: IcsExportOptions): {
  content: string;
  eventCount: number;
  filename: string;
} {
  const { month, staff } = options;
  const daysInMonth = getDaysInMonth(month.yearBE, month.monthIndex);
  const row = month.schedule[staff.id] || {};
  const dtStamp = formatUtcTimestamp(Date.now());
  const eventLines: string[] = [];

  for (let d = 1; d <= daysInMonth; d++) {
    const cell = row[d];
    eventLines.push(...buildDayEvents(options, d, cell, dtStamp));
  }

  const eventCount = eventLines.filter((l) => l === 'BEGIN:VEVENT').length;
  const calName = `ตารางเวร ${formatStaffShortName(staff)} (${THAI_MONTHS[month.monthIndex]} ${month.yearBE})`;
  const filename = `ตารางเวร_${sanitizeFilenameSegment(formatStaffShortName(staff))}_${sanitizeFilenameSegment(THAI_MONTHS[month.monthIndex])}_${month.yearBE}.ics`;

  return {
    content: wrapCalendar(calName, eventLines),
    eventCount,
    filename,
  };
}

export function buildStaffDayIcs(
  options: IcsExportOptions,
  day: number
): {
  content: string;
  eventCount: number;
  filename: string;
} {
  const { month, staff } = options;
  const cell = month.schedule[staff.id]?.[day];
  const dtStamp = formatUtcTimestamp(Date.now());
  const eventLines = buildDayEvents(
    { ...options, includeOffAndLeave: true },
    day,
    cell,
    dtStamp
  );
  const eventCount = eventLines.filter((l) => l === 'BEGIN:VEVENT').length;
  const calName = `เวรวันที่ ${day} ${THAI_MONTHS[month.monthIndex]} ${month.yearBE}`;
  const filename = `เวร_${sanitizeFilenameSegment(formatStaffShortName(staff))}_${day}_${month.key}.ics`;

  return {
    content: wrapCalendar(calName, eventLines),
    eventCount,
    filename,
  };
}

export function downloadIcsFile(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export function buildGoogleCalendarDayUrl(
  options: Pick<IcsExportOptions, 'unitName' | 'month' | 'staff'>,
  day: number
): string | null {
  const { unitName, month, staff } = options;
  const cell = month.schedule[staff.id]?.[day];
  const spans = getSpansForShiftCode(cell?.code);
  if (spans.length === 0) return null;

  const span = spans[0];
  const yearAD = month.yearBE - 543;
  const dutyTag = cell?.duty ? ` [${cell.duty}]` : '';
  const title = `${span.summaryPrefix}${dutyTag} · ER รพ.บุรีรัมย์`;
  const location = `แผนกอุบัติเหตุและฉุกเฉิน (${unitName}) โรงพยาบาลบุรีรัมย์`;
  const details = [
    `บุคลากร: ${formatStaffShortName(staff)} (${staff.profession})`,
    `ตารางเวร: ${formatShiftDescription(cell?.code)}`,
    cell?.duty ? `หน้าที่เสริม: ${DUTY_TEXT[cell.duty] || cell.duty}` : '',
    cell?.note ? `หมายเหตุ: ${cell.note}` : '',
    spans.length > 1 ? 'หมายเหตุเวรควบ: มีเวรช่วงบ่าย 16:00-24:00 น. ในวันเดียวกัน' : '',
  ]
    .filter(Boolean)
    .join('\n');

  let datesParam = '';
  if (span.allDay) {
    datesParam = `${formatAllDayDate(yearAD, month.monthIndex, day)}/${formatAllDayDate(yearAD, month.monthIndex, day + 1)}`;
  } else {
    const startMs = Date.UTC(
      yearAD,
      month.monthIndex,
      day,
      (span.startHour ?? 8) - 7,
      span.startMin ?? 0,
      0
    );
    const endMs = Date.UTC(
      yearAD,
      month.monthIndex,
      day,
      (span.endHour ?? 16) - 7,
      span.endMin ?? 0,
      0
    );
    datesParam = `${formatUtcTimestamp(startMs)}/${formatUtcTimestamp(endMs)}`;
  }

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: datesParam,
    location,
    details,
    ctz: 'Asia/Bangkok',
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
