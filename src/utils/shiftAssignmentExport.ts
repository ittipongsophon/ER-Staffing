import type {
  ERZoneId,
  MonthRecord,
  SecondaryDuty,
  ShiftCode,
  StaffMember,
  UnitWorkspace,
} from '../types/staffing';
import {
  formatStaffShortName,
  getBennerFromYears,
  getDaysInMonth,
  getShiftsInCode,
  getThaiPublicHolidayName,
  getWeekdayIndex,
  isDoubleShift,
  isLeaveCode,
  isServiceStaff,
  SHIFT_TIME_DEFINITIONS,
  THAI_MONTHS,
  THAI_WEEKDAYS_SHORT,
} from './optimizer';

export type ShiftKey = 'ด' | 'ช' | 'บ';

export interface ERZoneMeta {
  id: ERZoneId;
  title: string;
  shortTitle: string;
  esiLabel: string;
  dotColorHex: string;
  badgeBgHex: string;
  badgeTextHex: string;
}

export const ER_ZONE_META: ERZoneMeta[] = [
  {
    id: 'critical',
    title: 'โซนฉุกเฉินวิกฤต (Resuscitation / Critical)',
    shortTitle: 'วิกฤต (ESI 1)',
    esiLabel: 'ESI 1 · แดง',
    dotColorHex: '#dc2626',
    badgeBgHex: '#fee2e2',
    badgeTextHex: '#991b1b',
  },
  {
    id: 'semi_critical',
    title: 'โซนฉุกเฉินหนัก (Semi-Critical)',
    shortTitle: 'ฉุกเฉินหนัก (ESI 2)',
    esiLabel: 'ESI 2 · ส้ม',
    dotColorHex: '#f97316',
    badgeBgHex: '#ffedd5',
    badgeTextHex: '#9a3412',
  },
  {
    id: 'urgent',
    title: 'โซนฉุกเฉินเร่งด่วน (Urgent)',
    shortTitle: 'เร่งด่วน (ESI 3)',
    esiLabel: 'ESI 3 · เหลือง',
    dotColorHex: '#eab308',
    badgeBgHex: '#fef3c7',
    badgeTextHex: '#78350f',
  },
  {
    id: 'non_urgent',
    title: 'โซนไม่รุนแรง (Moderate / Fast Track)',
    shortTitle: 'ไม่รุนแรง (ESI 4–5)',
    esiLabel: 'ESI 4–5 · เขียว',
    dotColorHex: '#10b981',
    badgeBgHex: '#d1fae5',
    badgeTextHex: '#065f46',
  },
  {
    id: 'observation',
    title: 'โซนสังเกตอาการ (Observation)',
    shortTitle: 'สังเกตอาการ',
    esiLabel: 'Observation · ฟ้า',
    dotColorHex: '#0284c7',
    badgeBgHex: '#e0f2fe',
    badgeTextHex: '#075985',
  },
];

export const ER_ZONE_MAP: Record<ERZoneId, ERZoneMeta> = ER_ZONE_META.reduce(
  (acc, z) => {
    acc[z.id] = z;
    return acc;
  },
  {} as Record<ERZoneId, ERZoneMeta>
);

export const DUTY_LABELS: Record<SecondaryDuty, string> = {
  '': 'ปฏิบัติงานในแผนก ER',
  EMS: 'EMS (ทีมรถพยาบาลฉุกเฉิน)',
  '1669': '1669 (ศูนย์รับแจ้งเหตุและสั่งการ)',
  RG: 'RG (ER Registry / คัดกรอง-ทะเบียน)',
  SV: 'SV (Service / ประสานงานบริการ)',
};

export interface ShiftAssignmentOverrides {
  inChargeStaffId?: string;
  zoneByStaffId?: Record<string, ERZoneId>;
  dutyByStaffId?: Record<string, SecondaryDuty>;
  taskNoteByStaffId?: Record<string, string>;
  briefingNote?: string;
}

export interface ShiftAssignmentMemberRow {
  member: StaffMember;
  shortName: string;
  fullName: string;
  roleLabel: string;
  competencyLabel: string;
  shiftCode: ShiftCode;
  isDouble: boolean;
  isInCharge: boolean;
  zoneId: ERZoneId;
  zoneLabel: string;
  duty: SecondaryDuty;
  dutyLabel: string;
  keySkills: string;
  taskNote: string;
}

export interface ShiftAbsenceNote {
  staffId: string;
  shortName: string;
  code: ShiftCode;
  label: string;
  note?: string;
}

export interface ShiftAssignmentSheetData {
  day: number;
  weekdayShort: string;
  holidayName?: string;
  shift: ShiftKey;
  shiftName: string;
  timeRange: string;
  inChargeStaffId?: string;
  inChargeName: string;
  rows: ShiftAssignmentMemberRow[];
  zoneMembers: Record<ERZoneId, ShiftAssignmentMemberRow[]>;
  dutyMembers: {
    EMS: ShiftAssignmentMemberRow[];
    '1669': ShiftAssignmentMemberRow[];
    RG: ShiftAssignmentMemberRow[];
    SV: ShiftAssignmentMemberRow[];
  };
  absencesAndSpecials: ShiftAbsenceNote[];
  counts: {
    total: number;
    rn: number;
    medic: number;
    na: number;
    aclsCount: number;
    ems: number;
    c1669: number;
    rg: number;
    sv: number;
  };
  briefingNote: string;
}

export interface DailyMonthlyOverviewRow {
  day: number;
  weekdayShort: string;
  holidayName?: string;
  shifts: Record<
    ShiftKey,
    {
      total: number;
      rn: number;
      medic: number;
      na: number;
      inCharge: string;
      ems: string[];
      c1669: string[];
      rg: string[];
      sv: string[];
    }
  >;
}

export function getStaffRoleDisplay(member: StaffMember): string {
  if (member.profession === 'RN') {
    return member.regCode ? `RN (${member.regCode})` : 'RN';
  }
  return member.profession;
}

export function getStaffCompetencyDisplay(member: StaffMember): string {
  if (member.profession === 'RN') {
    const benner = member.bennerLevel || getBennerFromYears(member.experienceYears);
    return `${benner} (${member.experienceYears} ปี)`;
  }
  return `${member.profession} (${member.experienceYears} ปี)`;
}

function getAbsenceLabel(code: ShiftCode): string {
  switch (code) {
    case 'ล':
      return 'ลาพักผ่อน';
    case 'ป':
      return 'ลาป่วย';
    case 'ก':
      return 'ลากิจ';
    case 'ว':
      return 'วิทยากร';
    case 'ปฐม':
      return 'ออกหน่วยปฐมพยาบาล';
    case 'ปช':
    case 'อบรม':
      return 'ประชุม / อบรม';
    default:
      return code;
  }
}

export function assignDefaultZoneForMember(
  member: StaffMember,
  rnRankIndex: number,
  otherIndex: number
): ERZoneId {
  if (member.profession === 'RN') {
    const level = member.bennerLevel || getBennerFromYears(member.experienceYears);
    if (level === 'Expert' && rnRankIndex % 2 === 0) return 'critical';
    if (level === 'Expert' || level === 'Proficient') return 'semi_critical';
    if (level === 'Competent') return 'urgent';
    return rnRankIndex % 2 === 0 ? 'non_urgent' : 'observation';
  }
  if (member.profession === 'Paramedic') return 'critical';
  if (member.profession === 'AEMT') return 'semi_critical';
  if (member.profession === 'EMT') return 'urgent';
  return otherIndex % 2 === 0 ? 'observation' : 'urgent';
}

export function buildShiftAssignmentSheet(params: {
  unit: UnitWorkspace;
  month: MonthRecord;
  day: number;
  shift: ShiftKey;
  overrides?: ShiftAssignmentOverrides;
}): ShiftAssignmentSheetData {
  const { unit, month, day, shift, overrides } = params;
  const activeStaff = unit.staff.filter((s) => isServiceStaff(s));

  const onDutyEntries = activeStaff
    .map((member) => ({
      member,
      cell: month.schedule[member.id]?.[day],
    }))
    .filter(
      (item): item is { member: StaffMember; cell: NonNullable<typeof item.cell> } =>
        Boolean(item.cell?.code && getShiftsInCode(item.cell.code).includes(shift))
    );

  // Determine default In-Charge: highest experience RN (Expert/Proficient preferred)
  const rnsSorted = onDutyEntries
    .filter((e) => e.member.profession === 'RN')
    .sort((a, b) => b.member.experienceYears - a.member.experienceYears);

  const defaultInChargeId = rnsSorted[0]?.member.id || onDutyEntries[0]?.member.id;
  const hasExplicitInCharge =
    overrides?.inChargeStaffId &&
    onDutyEntries.some((e) => e.member.id === overrides.inChargeStaffId);
  const inChargeStaffId = hasExplicitInCharge ? overrides?.inChargeStaffId : defaultInChargeId;

  const rnRankMap = new Map<string, number>();
  rnsSorted.forEach((entry, idx) => rnRankMap.set(entry.member.id, idx));

  const othersList = onDutyEntries.filter((e) => e.member.profession !== 'RN');
  const otherRankMap = new Map<string, number>();
  othersList.forEach((entry, idx) => otherRankMap.set(entry.member.id, idx));

  const rows: ShiftAssignmentMemberRow[] = onDutyEntries.map(({ member, cell }) => {
    const isInCharge = member.id === inChargeStaffId;
    const defaultZone = assignDefaultZoneForMember(
      member,
      rnRankMap.get(member.id) ?? 0,
      otherRankMap.get(member.id) ?? 0
    );
    const zoneId = overrides?.zoneByStaffId?.[member.id] || defaultZone;
    const duty =
      overrides?.dutyByStaffId?.[member.id] !== undefined
        ? overrides.dutyByStaffId[member.id]
        : cell.duty || '';

    const taskNote =
      overrides?.taskNoteByStaffId?.[member.id] !== undefined
        ? overrides.taskNoteByStaffId[member.id]
        : cell.note || '';

    return {
      member,
      shortName: formatStaffShortName(member),
      fullName: `${member.prefix}${member.firstName} ${member.lastName}`,
      roleLabel: getStaffRoleDisplay(member),
      competencyLabel: getStaffCompetencyDisplay(member),
      shiftCode: cell.code,
      isDouble: isDoubleShift(cell.code),
      isInCharge,
      zoneId,
      zoneLabel: ER_ZONE_MAP[zoneId].shortTitle,
      duty,
      dutyLabel: DUTY_LABELS[duty] || duty,
      keySkills: member.skills.slice(0, 4).join(', '),
      taskNote,
    };
  });

  // Sort cleanly: In-Charge first -> RN -> Paramedic/AEMT/EMT -> NA
  const profWeight = (p: StaffMember['profession']): number =>
    p === 'RN' ? 0 : p === 'Paramedic' ? 1 : p === 'AEMT' ? 2 : p === 'EMT' ? 3 : 4;

  rows.sort((a, b) => {
    if (a.isInCharge !== b.isInCharge) return a.isInCharge ? -1 : 1;
    const pw = profWeight(a.member.profession) - profWeight(b.member.profession);
    if (pw !== 0) return pw;
    return b.member.experienceYears - a.member.experienceYears;
  });

  const zoneMembers: Record<ERZoneId, ShiftAssignmentMemberRow[]> = {
    critical: [],
    semi_critical: [],
    urgent: [],
    non_urgent: [],
    observation: [],
  };
  for (const r of rows) {
    zoneMembers[r.zoneId].push(r);
  }

  const dutyMembers = {
    EMS: rows.filter((r) => r.duty === 'EMS'),
    '1669': rows.filter((r) => r.duty === '1669'),
    RG: rows.filter((r) => r.duty === 'RG'),
    SV: rows.filter((r) => r.duty === 'SV'),
  };

  const absencesAndSpecials: ShiftAbsenceNote[] = [];
  for (const member of activeStaff) {
    const cell = month.schedule[member.id]?.[day];
    if (!cell?.code) continue;
    if (isLeaveCode(cell.code) || cell.code === 'ว' || cell.code === 'ปฐม' || cell.code === 'ปช' || cell.code === 'อบรม') {
      absencesAndSpecials.push({
        staffId: member.id,
        shortName: formatStaffShortName(member),
        code: cell.code,
        label: getAbsenceLabel(cell.code),
        note: cell.note,
      });
    }
  }

  const inChargeRow = rows.find((r) => r.isInCharge);
  const weekdayShort = THAI_WEEKDAYS_SHORT[getWeekdayIndex(month.yearBE, month.monthIndex, day)];
  const holidayName = getThaiPublicHolidayName(month.yearBE, month.monthIndex, day) || undefined;
  const shiftDef = SHIFT_TIME_DEFINITIONS[shift];

  return {
    day,
    weekdayShort,
    holidayName,
    shift,
    shiftName: shiftDef.name,
    timeRange: shiftDef.timeRange,
    inChargeStaffId,
    inChargeName: inChargeRow ? inChargeRow.fullName : '— ยังไม่มีผู้ขึ้นเวร —',
    rows,
    zoneMembers,
    dutyMembers,
    absencesAndSpecials,
    counts: {
      total: rows.length,
      rn: rows.filter((r) => r.member.profession === 'RN').length,
      medic: rows.filter(
        (r) =>
          r.member.profession === 'Paramedic' ||
          r.member.profession === 'AEMT' ||
          r.member.profession === 'EMT'
      ).length,
      na: rows.filter((r) => r.member.profession === 'NA').length,
      aclsCount: rows.filter((r) => r.member.skills.includes('ACLS')).length,
      ems: dutyMembers.EMS.length,
      c1669: dutyMembers['1669'].length,
      rg: dutyMembers.RG.length,
      sv: dutyMembers.SV.length,
    },
    briefingNote: overrides?.briefingNote || '',
  };
}

export function buildMonthlyAssignmentOverview(
  unit: UnitWorkspace,
  month: MonthRecord,
  overridesByKey: Record<string, ShiftAssignmentOverrides> = {}
): DailyMonthlyOverviewRow[] {
  const daysInMonth = getDaysInMonth(month.yearBE, month.monthIndex);
  const rows: DailyMonthlyOverviewRow[] = [];

  for (let day = 1; day <= daysInMonth; day++) {
    const weekdayShort = THAI_WEEKDAYS_SHORT[getWeekdayIndex(month.yearBE, month.monthIndex, day)];
    const holidayName = getThaiPublicHolidayName(month.yearBE, month.monthIndex, day) || undefined;

    const buildShiftSummary = (shift: ShiftKey) => {
      const ovKey = `${unit.id}__${month.key}__${day}__${shift}`;
      const sheet = buildShiftAssignmentSheet({
        unit,
        month,
        day,
        shift,
        overrides: overridesByKey[ovKey],
      });
      const inChargeRow = sheet.rows.find((r) => r.isInCharge);
      return {
        total: sheet.counts.total,
        rn: sheet.counts.rn,
        medic: sheet.counts.medic,
        na: sheet.counts.na,
        inCharge: inChargeRow ? inChargeRow.shortName : '—',
        ems: sheet.dutyMembers.EMS.map((r) => r.shortName),
        c1669: sheet.dutyMembers['1669'].map((r) => r.shortName),
        rg: sheet.dutyMembers.RG.map((r) => r.shortName),
        sv: sheet.dutyMembers.SV.map((r) => r.shortName),
      };
    };

    rows.push({
      day,
      weekdayShort,
      holidayName,
      shifts: {
        ด: buildShiftSummary('ด'),
        ช: buildShiftSummary('ช'),
        บ: buildShiftSummary('บ'),
      },
    });
  }

  return rows;
}

function csvCell(val: string | number | undefined): string {
  const s = val === undefined || val === null ? '' : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildShiftAssignmentCsv(params: {
  unitName: string;
  month: MonthRecord;
  sheets: ShiftAssignmentSheetData[];
  monthlyOverview?: DailyMonthlyOverviewRow[];
  mode: 'shift_sheets' | 'monthly_overview';
}): string {
  const { unitName, month, sheets, monthlyOverview = [], mode } = params;
  const monthLabel = `${THAI_MONTHS[month.monthIndex]} ${month.yearBE}`;
  const lines: string[] = [];
  const pushRow = (cols: Array<string | number | undefined>) => {
    lines.push(cols.map(csvCell).join(','));
  };

  pushRow([`เอกสารแสดงการมอบหมายงานรายเวร · ${unitName} · ประจำเดือน ${monthLabel}`]);
  pushRow([]);

  if (mode === 'monthly_overview') {
    pushRow([
      'วันที่',
      'วัน',
      'วันหยุดพิเศษ',
      'เวร',
      'เวลาปฏิบัติงาน',
      'รวมกำลังคน',
      'RN/Medic/NA',
      'หัวหน้าเวร (In-Charge)',
      'ทีม EMS',
      'ทีม 1669',
      'ER Registry (RG)',
      'Service (SV)',
    ]);

    for (const row of monthlyOverview) {
      for (const shift of ['ด', 'ช', 'บ'] as ShiftKey[]) {
        const s = row.shifts[shift];
        pushRow([
          row.day,
          row.weekdayShort,
          row.holidayName || '',
          SHIFT_TIME_DEFINITIONS[shift].name,
          SHIFT_TIME_DEFINITIONS[shift].timeRange,
          s.total,
          `${s.rn}/${s.medic}/${s.na}`,
          s.inCharge,
          s.ems.join(', ') || '-',
          s.c1669.join(', ') || '-',
          s.rg.join(', ') || '-',
          s.sv.join(', ') || '-',
        ]);
      }
    }
  } else {
    pushRow([
      'วันที่',
      'วัน',
      'เวร',
      'ช่วงเวลา',
      'ลำดับ',
      'ชื่อ-นามสกุล',
      'วิชาชีพ/รหัส',
      'สมรรถนะ/อายุงาน',
      'บทบาทประจำเวร',
      'รหัสเวร',
      'โซนรับผิดชอบ ER',
      'หน้าที่เสริม (EMS/1669/RG/SV)',
      'ทักษะสำคัญ',
      'งานเพิ่มเติม/หมายเหตุ',
      'ข้อสั่งการประจำเวร',
    ]);

    for (const sheet of sheets) {
      if (sheet.rows.length === 0) {
        pushRow([
          sheet.day,
          sheet.weekdayShort,
          sheet.shiftName,
          sheet.timeRange,
          '-',
          'ยังไม่มีผู้จัดเวรในกะนี้',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          '',
          sheet.briefingNote || '',
        ]);
        continue;
      }

      sheet.rows.forEach((r, idx) => {
        pushRow([
          `${sheet.day} ${monthLabel}`,
          sheet.weekdayShort + (sheet.holidayName ? ` (${sheet.holidayName})` : ''),
          sheet.shiftName,
          sheet.timeRange,
          idx + 1,
          r.fullName,
          r.roleLabel,
          r.competencyLabel,
          r.isInCharge
            ? 'หัวหน้าเวร (In-Charge)'
            : r.isDouble
            ? 'ทีมปฏิบัติการ (เวรควบ)'
            : 'ทีมปฏิบัติการ',
          r.shiftCode,
          r.zoneLabel,
          r.duty || '-',
          r.keySkills || '-',
          r.taskNote || '-',
          idx === 0 ? sheet.briefingNote || '-' : '',
        ]);
      });
    }
  }

  return '\uFEFF' + lines.join('\r\n');
}

export function downloadShiftAssignmentCsv(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
