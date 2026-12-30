import type {
  MonthRecord,
  MonthSchedule,
  Profession,
  ShiftCell,
  ShiftCode,
  ShiftSubstitutionEntry,
  ShiftSwapRequest,
  StaffMember,
  SubstitutionChangeType,
  UnitWorkspace,
  UnplannedEvent,
} from '../types/staffing';
import {
  formatStaffShortName,
  getDaysInMonth,
  getShiftsInCode,
  getThaiPublicHolidayName,
  isDoubleShift,
  isLeaveCode,
  isWeekend,
  THAI_MONTHS,
} from './optimizer';

export interface ReimbursementRates {
  afternoonShiftRate: number; // ค่าเวรบ่ายปกติ (บ)
  nightShiftRate: number; // ค่าเวรดึกปกติ (ด)
  holidayExtraRate: number; // ค่าตอบแทนวันหยุดเพิ่มเติม
  otShiftRate: number; // ค่าล่วงเวลา (OT ต่อเวร 8 ชม.)
}

export const DEFAULT_REIMBURSEMENT_RATES: ReimbursementRates = {
  afternoonShiftRate: 240,
  nightShiftRate: 360,
  holidayExtraRate: 0,
  otShiftRate: 750,
};

export interface ScheduleShiftCounts {
  night: number;
  morning: number;
  afternoon: number;
  doubleCount: number;
  totalShifts: number;
  workingDays: number;
  weekendShifts: number;
  holidayShifts: number;
  leaveDays: number;
  offDays: number;
  totalHours: number;
  otNight: number;
  otMorning: number;
  otAfternoon: number;
  otShifts: number;
  otHours: number;
  leavesByCode: Record<string, number>;
}

export interface ReimbursementStaffRow {
  member: StaffMember;
  shortName: string;
  fullName: string;
  profession: Profession;
  planned: ScheduleShiftCounts;
  actual: ScheduleShiftCounts;
  diffTotalShifts: number;
  diffNight: number;
  diffMorning: number;
  diffAfternoon: number;
  changedDaysCount: number;
  payableAfternoonNightShifts: number;
  estimatedRegularAllowanceTHB: number;
  estimatedOTAllowanceTHB: number;
  estimatedAllowanceTHB: number;
}

export interface SubstitutionReportRow {
  id: string;
  day: number;
  shiftLabel: string;
  originalStaffId: string;
  originalStaffName: string;
  originalCode: ShiftCode | '';
  actualOriginalCode: ShiftCode | '';
  replacementStaffId?: string;
  replacementStaffName: string;
  replacementOriginalCode?: ShiftCode | '';
  changeType: SubstitutionChangeType;
  changeTypeLabel: string;
  reason: string;
  approvalLabel: string;
  source: 'manual' | 'swap' | 'unplanned' | 'auto_diff';
  needsReasonReview?: boolean;
  isOTClaimed?: boolean;
}

export function getCellOTShifts(cell?: ShiftCell): Array<'ด' | 'ช' | 'บ'> {
  if (!cell || !cell.code) return [];
  const workingShifts = getShiftsInCode(cell.code);
  if (workingShifts.length === 0) return [];
  if (Array.isArray(cell.otShifts) && cell.otShifts.length > 0) {
    return workingShifts.filter((sh) => cell.otShifts!.includes(sh));
  }
  if (cell.isOT) {
    return workingShifts;
  }
  return [];
}

export function isCellMarkedOT(cell?: ShiftCell): boolean {
  return getCellOTShifts(cell).length > 0;
}

export function formatCellOTTag(cell?: ShiftCell): string {
  const otShifts = getCellOTShifts(cell);
  if (otShifts.length === 0) return '';
  const workingShifts = getShiftsInCode(cell?.code);
  if (otShifts.length === workingShifts.length) return 'OT';
  return `OT:${otShifts.join('')}`;
}

export function cloneMonthSchedule(schedule: MonthSchedule): MonthSchedule {
  const copy: MonthSchedule = {};
  for (const [staffId, days] of Object.entries(schedule || {})) {
    const rowCopy: Record<number, ShiftCell> = {};
    for (const [dayKey, cell] of Object.entries(days || {})) {
      const dayNum = Number(dayKey);
      if (!Number.isNaN(dayNum) && cell) {
        rowCopy[dayNum] = {
          ...cell,
          ...(Array.isArray(cell.otShifts) ? { otShifts: [...cell.otShifts] } : {}),
        };
      }
    }
    copy[staffId] = rowCopy;
  }
  return copy;
}

export function resolvePlannedSchedule(
  month: MonthRecord,
  shiftSwaps: ShiftSwapRequest[],
  unplannedEvents: UnplannedEvent[]
): {
  plannedSchedule: MonthSchedule;
  isLockedSnapshot: boolean;
  reversedSwapCount: number;
  reversedEventCount: number;
} {
  if (month.plannedSchedule && Object.keys(month.plannedSchedule).length > 0) {
    return {
      plannedSchedule: cloneMonthSchedule(month.plannedSchedule),
      isLockedSnapshot: true,
      reversedSwapCount: 0,
      reversedEventCount: 0,
    };
  }

  const derived = cloneMonthSchedule(month.schedule);
  let reversedSwapCount = 0;
  let reversedEventCount = 0;

  // Reverse applied swaps in reverse chronological order so pre-month state is reconstructed cleanly
  const appliedSwaps = shiftSwaps
    .filter((sw) => sw.monthKey === month.key && sw.appliedToSchedule && sw.status !== 'rejected')
    .slice()
    .reverse();

  for (const sw of appliedSwaps) {
    const reqRow = { ...(derived[sw.requesterStaffId] || {}) };
    const tgtRow = { ...(derived[sw.targetStaffId] || {}) };

    if (sw.requesterShift) {
      reqRow[sw.day] = { code: sw.requesterShift, duty: reqRow[sw.day]?.duty || '' };
    } else {
      delete reqRow[sw.day];
    }

    if (sw.targetShift) {
      tgtRow[sw.day] = { code: sw.targetShift, duty: tgtRow[sw.day]?.duty || '' };
    } else {
      delete tgtRow[sw.day];
    }

    derived[sw.requesterStaffId] = reqRow;
    derived[sw.targetStaffId] = tgtRow;
    reversedSwapCount++;
  }

  // Reverse unplanned events belonging to this month
  const monthPrefix = `${month.yearBE}-${String(month.monthIndex + 1).padStart(2, '0')}-`;
  const monthEvents = unplannedEvents.filter((ev) => ev.dateKey.startsWith(monthPrefix));

  for (const ev of monthEvents) {
    const origRow = { ...(derived[ev.staffId] || {}) };
    origRow[ev.day] = {
      code: ev.shiftAffected,
      duty: origRow[ev.day]?.duty || '',
    };
    derived[ev.staffId] = origRow;

    // Clear replacement note cell if it was tagged as replacing this staff member
    for (const [sid, daysMap] of Object.entries(derived)) {
      if (sid === ev.staffId) continue;
      const repCell = daysMap?.[ev.day];
      if (
        repCell?.note &&
        (repCell.note.includes(`ขึ้นเวรแทน ${ev.staffName}`) ||
          (ev.replacementStaffName && repCell.note.includes('เรียกเสริม')))
      ) {
        const nextDays = { ...daysMap };
        delete nextDays[ev.day];
        derived[sid] = nextDays;
      }
    }
    reversedEventCount++;
  }

  return {
    plannedSchedule: derived,
    isLockedSnapshot: false,
    reversedSwapCount,
    reversedEventCount,
  };
}

export function computeStaffShiftCounts(
  staffId: string,
  schedule: MonthSchedule,
  month: Pick<MonthRecord, 'yearBE' | 'monthIndex'>,
  daysInMonth: number
): ScheduleShiftCounts {
  const row = schedule[staffId] || {};
  let night = 0;
  let morning = 0;
  let afternoon = 0;
  let doubleCount = 0;
  let workingDays = 0;
  let weekendShifts = 0;
  let holidayShifts = 0;
  let leaveDays = 0;
  let otNight = 0;
  let otMorning = 0;
  let otAfternoon = 0;
  const leavesByCode: Record<string, number> = {};

  for (let d = 1; d <= daysInMonth; d++) {
    const cell = row[d];
    const code = cell?.code || '';
    const shifts = getShiftsInCode(code);

    if (isLeaveCode(code)) {
      leaveDays++;
      leavesByCode[code] = (leavesByCode[code] || 0) + 1;
    }

    if (shifts.length > 0) {
      workingDays++;
      if (isDoubleShift(code)) doubleCount++;
      const wknd = isWeekend(month.yearBE, month.monthIndex, d);
      const isPublicHoliday = Boolean(
        getThaiPublicHolidayName(month.yearBE, month.monthIndex, d)
      );
      if (wknd) weekendShifts += shifts.length;
      if (wknd || isPublicHoliday) holidayShifts += shifts.length;

      for (const sh of shifts) {
        if (sh === 'ด') night++;
        else if (sh === 'ช') morning++;
        else if (sh === 'บ') afternoon++;
      }

      const cellOT = getCellOTShifts(cell);
      for (const sh of cellOT) {
        if (sh === 'ด') otNight++;
        else if (sh === 'ช') otMorning++;
        else if (sh === 'บ') otAfternoon++;
      }
    }
  }

  const totalShifts = night + morning + afternoon;
  const otShifts = otNight + otMorning + otAfternoon;
  const offDays = Math.max(0, daysInMonth - workingDays - leaveDays);

  return {
    night,
    morning,
    afternoon,
    doubleCount,
    totalShifts,
    workingDays,
    weekendShifts,
    holidayShifts,
    leaveDays,
    offDays,
    totalHours: totalShifts * 8,
    otNight,
    otMorning,
    otAfternoon,
    otShifts,
    otHours: otShifts * 8,
    leavesByCode,
  };
}

export function buildReimbursementSummary(params: {
  staff: StaffMember[];
  month: MonthRecord;
  plannedSchedule: MonthSchedule;
  actualSchedule: MonthSchedule;
  rates: ReimbursementRates;
}): ReimbursementStaffRow[] {
  const { staff, month, plannedSchedule, actualSchedule, rates } = params;
  const daysInMonth = getDaysInMonth(month.yearBE, month.monthIndex);

  return staff.map((member) => {
    const planned = computeStaffShiftCounts(member.id, plannedSchedule, month, daysInMonth);
    const actual = computeStaffShiftCounts(member.id, actualSchedule, month, daysInMonth);

    let changedDaysCount = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const pCode = plannedSchedule[member.id]?.[d]?.code || '';
      const aCode = actualSchedule[member.id]?.[d]?.code || '';
      if (pCode !== aCode) changedDaysCount++;
    }

    const regularAfternoon = Math.max(0, actual.afternoon - actual.otAfternoon);
    const regularNight = Math.max(0, actual.night - actual.otNight);
    const payableAfternoonNightShifts = regularAfternoon + regularNight;

    const estimatedRegularAllowanceTHB =
      regularAfternoon * Math.max(0, rates.afternoonShiftRate) +
      regularNight * Math.max(0, rates.nightShiftRate) +
      actual.holidayShifts * Math.max(0, rates.holidayExtraRate);

    const estimatedOTAllowanceTHB =
      actual.otShifts * Math.max(0, rates.otShiftRate);

    const estimatedAllowanceTHB =
      estimatedRegularAllowanceTHB + estimatedOTAllowanceTHB;

    return {
      member,
      shortName: formatStaffShortName(member),
      fullName: `${member.prefix}${member.firstName} ${member.lastName}`,
      profession: member.profession,
      planned,
      actual,
      diffTotalShifts: actual.totalShifts - planned.totalShifts,
      diffNight: actual.night - planned.night,
      diffMorning: actual.morning - planned.morning,
      diffAfternoon: actual.afternoon - planned.afternoon,
      changedDaysCount,
      payableAfternoonNightShifts,
      estimatedRegularAllowanceTHB,
      estimatedOTAllowanceTHB,
      estimatedAllowanceTHB,
    };
  });
}

const CHANGE_TYPE_LABELS: Record<SubstitutionChangeType, string> = {
  swap: 'แลกเวร (Swap)',
  sudden_leave: 'ลาป่วย/ลากะทันหัน (จัดคนแทน)',
  unplanned_duty: 'ภารกิจ/อบรม/ออกหน่วย (จัดคนแทน)',
  call_in: 'เรียกเสริมอัตรากำลัง',
  manual_edit: 'ปรับเปลี่ยนตารางเวรระหว่างเดือน',
};

export function getSubstitutionChangeTypeLabel(type: SubstitutionChangeType): string {
  return CHANGE_TYPE_LABELS[type] || 'ปรับเปลี่ยนเวร';
}

export function buildSubstitutionReport(params: {
  unit: UnitWorkspace;
  month: MonthRecord;
  plannedSchedule: MonthSchedule;
  actualSchedule: MonthSchedule;
  shiftSwaps: ShiftSwapRequest[];
  unplannedEvents: UnplannedEvent[];
}): SubstitutionReportRow[] {
  const { unit, month, plannedSchedule, actualSchedule, shiftSwaps, unplannedEvents } = params;
  const daysInMonth = getDaysInMonth(month.yearBE, month.monthIndex);
  const staffMap = new Map<string, StaffMember>();
  for (const s of unit.staff) staffMap.set(s.id, s);

  const rows: SubstitutionReportRow[] = [];
  const coveredStaffDays = new Set<string>(); // `${staffId}:${day}`

  // 1. User-saved explicit substitution records on MonthRecord
  for (const entry of month.substitutions || []) {
    coveredStaffDays.add(`${entry.originalStaffId}:${entry.day}`);
    if (entry.replacementStaffId) {
      coveredStaffDays.add(`${entry.replacementStaffId}:${entry.day}`);
    }
    const origActualCode =
      entry.actualOriginalStaffCode ??
      actualSchedule[entry.originalStaffId]?.[entry.day]?.code ??
      '';
    rows.push({
      id: entry.id,
      day: entry.day,
      shiftLabel: entry.shift,
      originalStaffId: entry.originalStaffId,
      originalStaffName: entry.originalStaffName,
      originalCode: entry.originalCode,
      actualOriginalCode: origActualCode,
      replacementStaffId: entry.replacementStaffId,
      replacementStaffName: entry.replacementStaffName,
      replacementOriginalCode: entry.replacementOriginalCode,
      changeType: entry.changeType,
      changeTypeLabel: getSubstitutionChangeTypeLabel(entry.changeType),
      reason: entry.reason,
      approvalLabel: entry.approvedBy || 'ผู้จัดเวรบันทึกประกอบทำเบิก',
      source: 'manual',
    });
  }

  // 2. Shift swaps recorded in workflow (accepted or approved, or pending if already applied)
  for (const sw of shiftSwaps) {
    if (sw.unitId !== unit.id || sw.monthKey !== month.key || sw.status === 'rejected') continue;
    if (
      coveredStaffDays.has(`${sw.requesterStaffId}:${sw.day}`) &&
      coveredStaffDays.has(`${sw.targetStaffId}:${sw.day}`)
    ) {
      continue;
    }
    coveredStaffDays.add(`${sw.requesterStaffId}:${sw.day}`);
    coveredStaffDays.add(`${sw.targetStaffId}:${sw.day}`);

    const origActual = actualSchedule[sw.requesterStaffId]?.[sw.day]?.code || sw.targetShift;
    const approvalText =
      sw.status === 'approved'
        ? `อนุมัติแล้ว (${sw.approvedBy || sw.acceptedBy || 'หัวหน้างาน'})`
        : sw.status === 'accepted_by_scheduler'
        ? `รับแลกแล้ว (${sw.acceptedBy || 'ผู้จัดเวร'}) · รอรับรอง`
        : 'รอรับแลกเวร';

    rows.push({
      id: `swap-${sw.id}`,
      day: sw.day,
      shiftLabel: sw.requesterShift || sw.targetShift || 'เวร',
      originalStaffId: sw.requesterStaffId,
      originalStaffName: sw.requesterName,
      originalCode: sw.requesterShift,
      actualOriginalCode: origActual,
      replacementStaffId: sw.targetStaffId,
      replacementStaffName: `${sw.targetName} (แลกจากเวร ${sw.targetShift || 'OFF'})`,
      replacementOriginalCode: sw.targetShift,
      changeType: 'swap',
      changeTypeLabel: CHANGE_TYPE_LABELS.swap,
      reason: sw.reason,
      approvalLabel: approvalText,
      source: 'swap',
    });
  }

  // 3. Unplanned events (sudden leave, academic/speaker duty, first aid unit)
  const monthPrefix = `${month.yearBE}-${String(month.monthIndex + 1).padStart(2, '0')}-`;
  for (const ev of unplannedEvents) {
    if (!ev.dateKey.startsWith(monthPrefix)) continue;
    if (coveredStaffDays.has(`${ev.staffId}:${ev.day}`)) continue;
    coveredStaffDays.add(`${ev.staffId}:${ev.day}`);

    // Try finding matching replacement staff ID by formatted name or schedule note
    let repStaffId: string | undefined;
    for (const s of unit.staff) {
      if (ev.replacementStaffName && formatStaffShortName(s) === ev.replacementStaffName) {
        repStaffId = s.id;
        break;
      }
      const cellNote = actualSchedule[s.id]?.[ev.day]?.note || '';
      if (cellNote.includes(`ขึ้นเวรแทน ${ev.staffName}`)) {
        repStaffId = s.id;
        break;
      }
    }
    if (repStaffId) coveredStaffDays.add(`${repStaffId}:${ev.day}`);

    const changeType: SubstitutionChangeType =
      ev.type === 'ลาป่วย' || ev.type === 'ลากิจ' ? 'sudden_leave' : 'unplanned_duty';

    const origActual = actualSchedule[ev.staffId]?.[ev.day]?.code || '';
    rows.push({
      id: `ev-${ev.id}`,
      day: ev.day,
      shiftLabel: ev.shiftAffected,
      originalStaffId: ev.staffId,
      originalStaffName: ev.staffName,
      originalCode: ev.shiftAffected,
      actualOriginalCode: origActual,
      replacementStaffId: repStaffId,
      replacementStaffName:
        ev.replacementStaffName ||
        (ev.status === 'รอดำเนินการ' ? 'ยังไม่ได้ระบุผู้ขึ้นเวรแทน' : 'ปฏิบัติงานแทนตามเวร'),
      changeType,
      changeTypeLabel: `${ev.type} (จัดคนแทน)`,
      reason: ev.note || `${ev.type}กะทันหัน ในเวร ${ev.shiftAffected}`,
      approvalLabel: ev.status,
      source: 'unplanned',
    });
  }

  // 4. Auto-detect remaining diffs between plannedSchedule and actualSchedule
  const activeStaff = unit.staff.filter((s) => s.active);
  for (let day = 1; day <= daysInMonth; day++) {
    const dropped: Array<{ member: StaffMember; oldCode: ShiftCode; newCode: ShiftCode; shifts: ('ด' | 'ช' | 'บ')[] }> = [];
    const added: Array<{ member: StaffMember; oldCode: ShiftCode; newCode: ShiftCode; shifts: ('ด' | 'ช' | 'บ')[]; note?: string }> = [];

    for (const member of activeStaff) {
      if (coveredStaffDays.has(`${member.id}:${day}`)) continue;
      const pCell = plannedSchedule[member.id]?.[day];
      const aCell = actualSchedule[member.id]?.[day];
      const pCode = pCell?.code || '';
      const aCode = aCell?.code || '';
      if (pCode === aCode) continue;

      const pShifts = getShiftsInCode(pCode);
      const aShifts = getShiftsInCode(aCode);

      if (pShifts.length > 0 && aShifts.length === 0) {
        dropped.push({ member, oldCode: pCode, newCode: aCode, shifts: pShifts });
      } else if (aShifts.length > 0 && pShifts.length === 0) {
        added.push({ member, oldCode: pCode, newCode: aCode, shifts: aShifts, note: aCell?.note });
      } else if (pShifts.join(',') !== aShifts.join(',')) {
        // Changed shift type (e.g., ช -> บ, or ช -> ชบ)
        dropped.push({ member, oldCode: pCode, newCode: aCode, shifts: pShifts });
      }
    }

    const usedAddedIds = new Set<string>();
    for (const dr of dropped) {
      const drName = formatStaffShortName(dr.member);
      // Try pairing with someone who gained the same shift on the same day
      const match = added.find(
        (ad) =>
          !usedAddedIds.has(ad.member.id) &&
          ad.shifts.some((sh) => dr.shifts.includes(sh))
      );

      if (match) {
        usedAddedIds.add(match.member.id);
        const matchName = formatStaffShortName(match.member);
        const autoReason =
          match.note ||
          actualSchedule[dr.member.id]?.[day]?.note ||
          (dr.newCode === 'ป'
            ? 'ลาป่วย (ปรับเปลี่ยนจากตารางตั้งต้น)'
            : dr.newCode === 'ก'
            ? 'ลากิจ (ปรับเปลี่ยนจากตารางตั้งต้น)'
            : dr.newCode === 'ล'
            ? 'ลาพักผ่อน (ปรับเปลี่ยนจากตารางตั้งต้น)'
            : 'ปรับเปลี่ยนผู้ปฏิบัติงานตามหน้างาน (โปรดตรวจสอบ/ระบุเหตุผลเพิ่มเติม)');

        rows.push({
          id: `diff-${day}-${dr.member.id}-${match.member.id}`,
          day,
          shiftLabel: dr.shifts[0] || dr.oldCode,
          originalStaffId: dr.member.id,
          originalStaffName: drName,
          originalCode: dr.oldCode,
          actualOriginalCode: dr.newCode,
          replacementStaffId: match.member.id,
          replacementStaffName: matchName,
          replacementOriginalCode: match.oldCode,
          changeType: isLeaveCode(dr.newCode) ? 'sudden_leave' : 'manual_edit',
          changeTypeLabel: isLeaveCode(dr.newCode)
            ? 'ลา/ติดภารกิจ (จัดคนแทน)'
            : 'เปลี่ยนแปลงเวรจากฉบับก่อนขึ้นจริง',
          reason: autoReason,
          approvalLabel: 'ตรวจพบจากความต่างก่อน–หลังขึ้นเวร',
          source: 'auto_diff',
          needsReasonReview: !match.note && !actualSchedule[dr.member.id]?.[day]?.note,
        });
      } else {
        const noteText = actualSchedule[dr.member.id]?.[day]?.note;
        rows.push({
          id: `diff-drop-${day}-${dr.member.id}`,
          day,
          shiftLabel: dr.shifts[0] || dr.oldCode,
          originalStaffId: dr.member.id,
          originalStaffName: drName,
          originalCode: dr.oldCode,
          actualOriginalCode: dr.newCode,
          replacementStaffName: 'ไม่มีผู้แทน / ปรับเปลี่ยนเฉพาะราย',
          changeType: isLeaveCode(dr.newCode) ? 'sudden_leave' : 'manual_edit',
          changeTypeLabel: 'แก้ไขช่องเวรจากฉบับก่อนขึ้นจริง',
          reason:
            noteText ||
            `เปลี่ยนแปลงจาก "${dr.oldCode || 'ว่าง'}" เป็น "${dr.newCode || 'OFF/ว่าง'}" (โปรดระบุเหตุผลประกอบการทำเบิก)`,
          approvalLabel: 'ตรวจพบจากความต่างก่อน–หลังขึ้นเวร',
          source: 'auto_diff',
          needsReasonReview: !noteText,
        });
      }
    }

    for (const ad of added) {
      if (usedAddedIds.has(ad.member.id)) continue;
      const adName = formatStaffShortName(ad.member);
      const isCallIn = Boolean(ad.note && ad.note.includes('เรียกเสริม'));
      rows.push({
        id: `diff-add-${day}-${ad.member.id}`,
        day,
        shiftLabel: ad.shifts[0] || ad.newCode,
        originalStaffId: ad.member.id,
        originalStaffName: '(เพิ่มเวรใหม่ / เรียกเสริม)',
        originalCode: ad.oldCode,
        actualOriginalCode: ad.newCode,
        replacementStaffId: ad.member.id,
        replacementStaffName: adName,
        replacementOriginalCode: ad.oldCode,
        changeType: isCallIn ? 'call_in' : 'manual_edit',
        changeTypeLabel: isCallIn ? CHANGE_TYPE_LABELS.call_in : 'เพิ่มเวรปฏิบัติงานจริง',
        reason: ad.note || `เพิ่มเวร ${ad.newCode} ในวันปฏิบัติงานจริง`,
        approvalLabel: 'ตรวจพบจากความต่างก่อน–หลังขึ้นเวร',
        source: 'auto_diff',
        needsReasonReview: !ad.note,
      });
    }
  }

  return rows
    .map((r) => {
      const repCell = r.replacementStaffId
        ? actualSchedule[r.replacementStaffId]?.[r.day]
        : undefined;
      return {
        ...r,
        isOTClaimed: isCellMarkedOT(repCell),
      };
    })
    .sort((a, b) => a.day - b.day || a.id.localeCompare(b.id));
}

function csvCell(val: string | number | undefined): string {
  const s = val === undefined || val === null ? '' : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildReimbursementCsv(params: {
  unitName: string;
  month: MonthRecord;
  staff: StaffMember[];
  summaryRows: ReimbursementStaffRow[];
  plannedSchedule: MonthSchedule;
  actualSchedule: MonthSchedule;
  substitutionRows: SubstitutionReportRow[];
  includeAllowanceColumns: boolean;
  rates: ReimbursementRates;
}): string {
  const {
    unitName,
    month,
    summaryRows,
    plannedSchedule,
    actualSchedule,
    substitutionRows,
    includeAllowanceColumns,
    rates,
  } = params;
  const daysInMonth = getDaysInMonth(month.yearBE, month.monthIndex);
  const daysArray = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const monthLabel = `${THAI_MONTHS[month.monthIndex]} ${month.yearBE}`;

  const lines: string[] = [];
  const pushRow = (cols: Array<string | number | undefined>) => {
    lines.push(cols.map(csvCell).join(','));
  };

  pushRow([`เอกสารส่งออกประกอบการทำเบิกค่าตอบแทนเวร · ${unitName} · ประจำเดือน ${monthLabel}`]);
  pushRow([
    'สถานะฉบับก่อนขึ้นจริง:',
    month.plannedLockedAt
      ? `ล็อกฉบับก่อนขึ้นจริงแล้ว ณ ${month.plannedLockedAt} โดย ${month.plannedLockedBy || '-'}`
      : 'อ้างอิงจากตารางย้อนรอยก่อนปรับเปลี่ยน',
    'สถานะรับรองตาราง:',
    month.approval?.status === 'approved'
      ? `อนุมัติแล้วโดย ${month.approval.approvedBy || '-'}`
      : 'ร่าง / รอรับรอง',
  ]);
  pushRow([]);

  // SECTION 1: Individual Reimbursement Summary
  pushRow(['ส่วนที่ 1: สรุปจำนวนเวรที่แต่ละคนขึ้นปฏิบัติงานจริงก่อนทำเบิก (เปรียบเทียบตามแผน vs ขึ้นจริง)']);
  const summaryHeaders = [
    'ลำดับ',
    'ชื่อ-นามสกุล',
    'วิชาชีพ',
    'ตามแผน(ด)',
    'ตามแผน(ช)',
    'ตามแผน(บ)',
    'รวมตามแผน(เวร)',
    'ขึ้นจริง(ด)',
    'ขึ้นจริง(ช)',
    'ขึ้นจริง(บ)',
    'เวรควบ(ครั้ง)',
    'รวมขึ้นจริง(เวร)',
    'ผลต่าง(เวร)',
    'ชั่วโมงปฏิบัติงานจริง',
    'เวร OT(ด)',
    'เวร OT(ช)',
    'เวร OT(บ)',
    'รวมเวรเบิก OT(เวร)',
    'ชั่วโมง OT(ชม.)',
    'เวรวันหยุด/เสาร์-อาทิตย์',
    'วันลา(วัน)',
    'วันหยุด(OFF)',
    'เวร บ+ด เบิกปกติ(เวร)',
  ];
  if (includeAllowanceColumns) {
    summaryHeaders.push(
      `ค่าเวร บ/ด ปกติ (บ=${rates.afternoonShiftRate}, ด=${rates.nightShiftRate}, หยุด=${rates.holidayExtraRate})`,
      `ค่าล่วงเวลา OT (${rates.otShiftRate} บ./เวร)`,
      'รวมยอดเบิกเบื้องต้น(บ.)'
    );
  }
  pushRow(summaryHeaders);

  summaryRows.forEach((r, idx) => {
    const cols: Array<string | number> = [
      idx + 1,
      r.fullName,
      r.profession,
      r.planned.night,
      r.planned.morning,
      r.planned.afternoon,
      r.planned.totalShifts,
      r.actual.night,
      r.actual.morning,
      r.actual.afternoon,
      r.actual.doubleCount,
      r.actual.totalShifts,
      r.diffTotalShifts,
      r.actual.totalHours,
      r.actual.otNight,
      r.actual.otMorning,
      r.actual.otAfternoon,
      r.actual.otShifts,
      r.actual.otHours,
      r.actual.holidayShifts,
      r.actual.leaveDays,
      r.actual.offDays,
      r.payableAfternoonNightShifts,
    ];
    if (includeAllowanceColumns) {
      cols.push(r.estimatedRegularAllowanceTHB, r.estimatedOTAllowanceTHB, r.estimatedAllowanceTHB);
    }
    pushRow(cols);
  });
  pushRow([]);

  // SECTION 2: Pre-Month Planned Schedule Matrix
  pushRow([`ส่วนที่ 2: ตารางเวรที่จัดแล้วเสร็จก่อนขึ้นจริง ประจำเดือน ${monthLabel}`]);
  pushRow(['ลำดับ', 'ชื่อ-นามสกุล', 'วิชาชีพ', ...daysArray.map((d) => `วันที่ ${d}`), 'รวมตามแผน(เวร)']);
  summaryRows.forEach((r, idx) => {
    const row = plannedSchedule[r.member.id] || {};
    const dayCells = daysArray.map((d) => {
      const c = row[d];
      return c?.code ? `${c.code}${c.duty ? `(${c.duty})` : ''}` : '';
    });
    pushRow([idx + 1, r.fullName, r.profession, ...dayCells, r.planned.totalShifts]);
  });
  pushRow([]);

  // SECTION 3: Actual Worked Schedule Matrix
  pushRow([`ส่วนที่ 3: ตารางเวรที่ขึ้นปฏิบัติงานจริง (สรุปก่อนทำเบิก · ระบุ [OT] สำหรับเวรเบิกล่วงเวลา) ประจำเดือน ${monthLabel}`]);
  pushRow([
    'ลำดับ',
    'ชื่อ-นามสกุล',
    'วิชาชีพ',
    ...daysArray.map((d) => `วันที่ ${d}`),
    'รวมขึ้นจริง(เวร)',
    'เวรเบิก OT(เวร)',
    'ชั่วโมง OT(ชม.)',
    'ชั่วโมงจริงรวม',
  ]);
  summaryRows.forEach((r, idx) => {
    const row = actualSchedule[r.member.id] || {};
    const dayCells = daysArray.map((d) => {
      const c = row[d];
      const pCode = plannedSchedule[r.member.id]?.[d]?.code || '';
      const aCode = c?.code || '';
      const changedMark = pCode !== aCode ? '*' : '';
      const otTag = formatCellOTTag(c);
      const otSuffix = otTag ? `[${otTag}]` : '';
      return c?.code ? `${c.code}${c.duty ? `(${c.duty})` : ''}${otSuffix}${changedMark}` : changedMark;
    });
    pushRow([
      idx + 1,
      r.fullName,
      r.profession,
      ...dayCells,
      r.actual.totalShifts,
      r.actual.otShifts,
      r.actual.otHours,
      r.actual.totalHours,
    ]);
  });
  pushRow([]);

  // SECTION 4: Who Covered Whom & Reason Report
  pushRow([`ส่วนที่ 4: รายงานการขึ้นเวรแทน / แลกเวร / เปลี่ยนแปลงเวร พร้อมระบุเหตุผล (${substitutionRows.length} รายการ)`]);
  pushRow([
    'ลำดับ',
    'วันที่',
    'เวร',
    'ผู้มีชื่อเดิม (ตามตารางก่อนขึ้นจริง)',
    'รหัสเวรเดิม -> จริง',
    'ผู้ขึ้นเวรแทน / คู่แลกเวร',
    'ประเภทการเปลี่ยนเวร',
    'ประเภทการเบิก',
    'เหตุผลประกอบการทำเบิก',
    'การรับรอง / แหล่งข้อมูล',
  ]);

  if (substitutionRows.length === 0) {
    pushRow(['-', '-', '-', 'ไม่มีรายการเปลี่ยนแปลงหรือขึ้นเวรแทนในเดือนนี้', '-', '-', '-', '-', '-', '-']);
  } else {
    substitutionRows.forEach((sub, idx) => {
      pushRow([
        idx + 1,
        `${sub.day} ${monthLabel}`,
        sub.shiftLabel,
        sub.originalStaffName,
        `${sub.originalCode || 'ว่าง'} -> ${sub.actualOriginalCode || 'OFF/ว่าง'}`,
        sub.replacementStaffName,
        sub.changeTypeLabel,
        sub.isOTClaimed ? 'เบิกเป็น OT' : 'เวรปกติ',
        sub.reason,
        sub.approvalLabel,
      ]);
    });
  }

  return '\uFEFF' + lines.join('\r\n');
}

export function downloadReimbursementCsv(content: string, filename: string): void {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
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
