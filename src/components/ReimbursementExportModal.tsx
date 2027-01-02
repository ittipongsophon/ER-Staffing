import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  FileDown,
  FileSpreadsheet,
  Loader2,
  Lock,
  Plus,
  Printer,
  ReceiptText,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  MonthRecord,
  MonthSchedule,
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
  getWeekdayIndex,
  isDoubleShift,
  isFixedClerkWardStaff,
  isWeekend,
  THAI_MONTHS,
  THAI_WEEKDAYS_SHORT,
} from '../utils/optimizer';
import {
  buildReimbursementCsv,
  buildReimbursementSummary,
  buildSubstitutionReport,
  DEFAULT_REIMBURSEMENT_RATES,
  downloadReimbursementCsv,
  formatCellOTTag,
  getCellOTShifts,
  isCellMarkedOT,
  type ReimbursementRates,
  type ReimbursementStaffRow,
  resolvePlannedSchedule,
  type SubstitutionReportRow,
} from '../utils/reimbursementExport';

interface ReimbursementExportModalProps {
  activeUnit: UnitWorkspace;
  activeMonth: MonthRecord;
  shiftSwaps: ShiftSwapRequest[];
  unplannedEvents: UnplannedEvent[];
  canManageBaseline: boolean;
  onLockPlannedSchedule: () => void;
  onSaveSubstitutions: (entries: ShiftSubstitutionEntry[]) => void;
  onUpdateCell?: (staffId: string, day: number, cell: ShiftCell | null) => void;
  onBatchUpdateCells?: (
    updates: Array<{ staffId: string; day: number; cell: ShiftCell | null }>,
    toastMessage?: string
  ) => void;
  onClose: () => void;
}

type ProfessionScope = 'ALL' | 'RN' | 'MEDIC' | 'NA';

function chunkArray<T>(items: T[], firstChunkSize: number, nextChunkSize: number): T[][] {
  if (items.length === 0) return [[]];
  const chunks: T[][] = [];
  let cursor = 0;
  chunks.push(items.slice(0, firstChunkSize));
  cursor = firstChunkSize;
  while (cursor < items.length) {
    chunks.push(items.slice(cursor, cursor + nextChunkSize));
    cursor += nextChunkSize;
  }
  return chunks;
}

function getPaperCellClass(code: ShiftCode | ''): string {
  switch (code) {
    case 'ด':
      return 'bg-[#dbeafe] text-[#1e3a8a] font-bold';
    case 'ช':
      return 'bg-[#fef3c7] text-[#78350f] font-bold';
    case 'บ':
      return 'bg-[#ffedd5] text-[#9a3412] font-bold';
    case 'ชบ':
    case 'ดบ':
    case 'ดช':
      return 'bg-[#fee2e2] text-[#991b1b] font-bold';
    case 'ล':
    case 'ป':
    case 'ก':
    case 'ว':
      return 'bg-[#f1f5f9] text-[#475569] font-medium';
    case 'ปฐม':
      return 'bg-[#ec4899] text-white font-bold';
    case 'ปช':
    case 'อบรม':
      return 'bg-[#0ea5e9] text-white font-bold';
    case 'OFF':
      return 'bg-[#dc2626] text-white font-bold';
    default:
      return 'text-[#cbd5e1]';
  }
}

function getProfessionShortLabel(m: StaffMember): string {
  if (m.profession === 'RN') return m.regCode ? `RN (${m.regCode})` : 'RN';
  return m.profession;
}

export const ReimbursementExportModal: React.FC<ReimbursementExportModalProps> = ({
  activeUnit,
  activeMonth,
  shiftSwaps,
  unplannedEvents,
  canManageBaseline,
  onLockPlannedSchedule,
  onSaveSubstitutions,
  onUpdateCell,
  onBatchUpdateCells,
  onClose,
}) => {
  const previewPagesRef = useRef<HTMLDivElement | null>(null);
  const daysInMonth = getDaysInMonth(activeMonth.yearBE, activeMonth.monthIndex);
  const monthName = THAI_MONTHS[activeMonth.monthIndex];

  const [professionScope, setProfessionScope] = useState<ProfessionScope>('ALL');
  const [includeSummary, setIncludeSummary] = useState(true);
  const [includePlannedMatrix, setIncludePlannedMatrix] = useState(true);
  const [includeActualMatrix, setIncludeActualMatrix] = useState(true);
  const [includeSubstitutions, setIncludeSubstitutions] = useState(true);
  const [includeAllowanceCols, setIncludeAllowanceCols] = useState(true);
  const [rates, setRates] = useState<ReimbursementRates>(DEFAULT_REIMBURSEMENT_RATES);

  const [showOptionsPanel, setShowOptionsPanel] = useState(false);
  const [showSubEditor, setShowSubEditor] = useState(false);
  const [showOtEditor, setShowOtEditor] = useState(false);

  const [reportUnitName, setReportUnitName] = useState(activeUnit.name);
  const [preparerName, setPreparerName] = useState('');
  const [headNurseName, setHeadNurseName] = useState('');
  const [approverName, setApproverName] = useState(activeMonth.approval?.approvedBy || '');

  // Manual substitution add/confirm state
  const activeStaff = useMemo(
    () => activeUnit.staff.filter((s) => s.active),
    [activeUnit.staff]
  );
  const [subDay, setSubDay] = useState<number>(1);
  const [subShift, setSubShift] = useState<'ด' | 'ช' | 'บ'>('บ');
  const [subOrigId, setSubOrigId] = useState<string>(activeStaff[0]?.id || '');
  const [subRepId, setSubRepId] = useState<string>(activeStaff[1]?.id || activeStaff[0]?.id || '');
  const [subType, setSubType] = useState<SubstitutionChangeType>('sudden_leave');
  const [subReason, setSubReason] = useState('');

  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const scopedStaff = useMemo(() => {
    return activeStaff.filter((s) => {
      if (professionScope === 'RN') return s.profession === 'RN';
      if (professionScope === 'MEDIC') {
        return (
          s.profession === 'Paramedic' ||
          s.profession === 'AEMT' ||
          s.profession === 'EMT'
        );
      }
      if (professionScope === 'NA') return s.profession === 'NA';
      return true;
    });
  }, [activeStaff, professionScope]);

  const { plannedSchedule, isLockedSnapshot, reversedSwapCount, reversedEventCount } = useMemo(
    () => resolvePlannedSchedule(activeMonth, shiftSwaps, unplannedEvents),
    [activeMonth, shiftSwaps, unplannedEvents]
  );

  const actualSchedule = activeMonth.schedule;

  const summaryRows = useMemo(
    () =>
      buildReimbursementSummary({
        staff: scopedStaff,
        month: activeMonth,
        plannedSchedule,
        actualSchedule,
        rates,
      }),
    [scopedStaff, activeMonth, plannedSchedule, actualSchedule, rates]
  );

  const allSubstitutionRows = useMemo(
    () =>
      buildSubstitutionReport({
        unit: activeUnit,
        month: activeMonth,
        plannedSchedule,
        actualSchedule,
        shiftSwaps,
        unplannedEvents,
      }),
    [activeUnit, activeMonth, plannedSchedule, actualSchedule, shiftSwaps, unplannedEvents]
  );

  const scopedStaffIdSet = useMemo(() => new Set(scopedStaff.map((s) => s.id)), [scopedStaff]);

  const substitutionRows = useMemo(() => {
    if (professionScope === 'ALL') return allSubstitutionRows;
    return allSubstitutionRows.filter(
      (r) =>
        scopedStaffIdSet.has(r.originalStaffId) ||
        (r.replacementStaffId ? scopedStaffIdSet.has(r.replacementStaffId) : false)
    );
  }, [allSubstitutionRows, professionScope, scopedStaffIdSet]);

  const needsReviewCount = useMemo(
    () => substitutionRows.filter((r) => r.needsReasonReview).length,
    [substitutionRows]
  );

  const totals = useMemo(() => {
    return summaryRows.reduce(
      (acc, r) => ({
        staffCount: acc.staffCount + 1,
        plannedNight: acc.plannedNight + r.planned.night,
        plannedMorning: acc.plannedMorning + r.planned.morning,
        plannedAfternoon: acc.plannedAfternoon + r.planned.afternoon,
        plannedTotal: acc.plannedTotal + r.planned.totalShifts,
        actualNight: acc.actualNight + r.actual.night,
        actualMorning: acc.actualMorning + r.actual.morning,
        actualAfternoon: acc.actualAfternoon + r.actual.afternoon,
        actualDouble: acc.actualDouble + r.actual.doubleCount,
        actualTotal: acc.actualTotal + r.actual.totalShifts,
        diffTotal: acc.diffTotal + r.diffTotalShifts,
        totalHours: acc.totalHours + r.actual.totalHours,
        otShifts: acc.otShifts + r.actual.otShifts,
        otHours: acc.otHours + r.actual.otHours,
        holidayShifts: acc.holidayShifts + r.actual.holidayShifts,
        leaveDays: acc.leaveDays + r.actual.leaveDays,
        payableAN: acc.payableAN + r.payableAfternoonNightShifts,
        totalOTAllowanceTHB: acc.totalOTAllowanceTHB + r.estimatedOTAllowanceTHB,
        totalAllowanceTHB: acc.totalAllowanceTHB + r.estimatedAllowanceTHB,
      }),
      {
        staffCount: 0,
        plannedNight: 0,
        plannedMorning: 0,
        plannedAfternoon: 0,
        plannedTotal: 0,
        actualNight: 0,
        actualMorning: 0,
        actualAfternoon: 0,
        actualDouble: 0,
        actualTotal: 0,
        diffTotal: 0,
        totalHours: 0,
        otShifts: 0,
        otHours: 0,
        holidayShifts: 0,
        leaveDays: 0,
        payableAN: 0,
        totalOTAllowanceTHB: 0,
        totalAllowanceTHB: 0,
      }
    );
  }, [summaryRows]);

  const dayColumns = useMemo(
    () =>
      Array.from({ length: daysInMonth }, (_, i) => {
        const day = i + 1;
        const dow = getWeekdayIndex(activeMonth.yearBE, activeMonth.monthIndex, day);
        const holiday = getThaiPublicHolidayName(activeMonth.yearBE, activeMonth.monthIndex, day);
        return {
          day,
          weekday: THAI_WEEKDAYS_SHORT[dow],
          weekend: dow === 0 || dow === 6,
          holiday,
        };
      }),
    [daysInMonth, activeMonth.yearBE, activeMonth.monthIndex]
  );

  const computeDailyTotalsFor = (sched: MonthSchedule) => {
    return Array.from({ length: daysInMonth }, (_, i) => {
      const day = i + 1;
      let dCount = 0;
      let cCount = 0;
      let bCount = 0;
      for (const m of scopedStaff) {
        const shs = getShiftsInCode(sched[m.id]?.[day]?.code);
        for (const sh of shs) {
          if (sh === 'ด') dCount++;
          else if (sh === 'ช') cCount++;
          else if (sh === 'บ') bCount++;
        }
      }
      return { day, dCount, cCount, bCount };
    });
  };

  const plannedDailyTotals = useMemo(
    () => computeDailyTotalsFor(plannedSchedule),
    [plannedSchedule, scopedStaff, daysInMonth]
  );
  const actualDailyTotals = useMemo(
    () => computeDailyTotalsFor(actualSchedule),
    [actualSchedule, scopedStaff, daysInMonth]
  );

  const summaryPages = useMemo(
    () => (includeSummary ? chunkArray(summaryRows, 13, 17) : []),
    [includeSummary, summaryRows]
  );
  const plannedMatrixPages = useMemo(
    () => (includePlannedMatrix ? chunkArray(summaryRows, 15, 16) : []),
    [includePlannedMatrix, summaryRows]
  );
  const actualMatrixPages = useMemo(
    () => (includeActualMatrix ? chunkArray(summaryRows, 15, 16) : []),
    [includeActualMatrix, summaryRows]
  );
  const substitutionPages = useMemo(
    () => (includeSubstitutions ? chunkArray(substitutionRows, 12, 16) : []),
    [includeSubstitutions, substitutionRows]
  );

  const totalPages =
    summaryPages.length +
    plannedMatrixPages.length +
    actualMatrixPages.length +
    substitutionPages.length;

  const printedTimestamp = useMemo(() => {
    const now = new Date();
    const d = now.getDate();
    const m = THAI_MONTHS[now.getMonth()];
    const yBE = now.getFullYear() + 543;
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    return `${d} ${m} ${yBE} เวลา ${hh}:${mm} น.`;
  }, []);

  const scopeLabel =
    professionScope === 'ALL'
      ? 'ทุกวิชาชีพ (RN, Paramedic, AEMT, EMT, NA)'
      : professionScope === 'RN'
      ? 'เฉพาะพยาบาลวิชาชีพ (RN)'
      : professionScope === 'MEDIC'
      ? 'เฉพาะ Paramedic / AEMT / EMT'
      : 'เฉพาะผู้ช่วยเหลือคนไข้ (NA)';

  const handleAddSubstitutionEntry = (e: React.FormEvent) => {
    e.preventDefault();
    const orig = activeStaff.find((s) => s.id === subOrigId);
    if (!orig || !subReason.trim()) return;
    const rep = activeStaff.find((s) => s.id === subRepId);
    const origPlannedCode = plannedSchedule[orig.id]?.[subDay]?.code || subShift;
    const origActualCode = actualSchedule[orig.id]?.[subDay]?.code || '';

    const newEntry: ShiftSubstitutionEntry = {
      id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      day: subDay,
      shift: subShift,
      originalStaffId: orig.id,
      originalStaffName: formatStaffShortName(orig),
      originalCode: origPlannedCode,
      actualOriginalStaffCode: origActualCode,
      replacementStaffId: rep?.id,
      replacementStaffName: rep ? formatStaffShortName(rep) : 'ปฏิบัติงานแทนตามเวร',
      replacementOriginalCode: rep ? plannedSchedule[rep.id]?.[subDay]?.code || '' : undefined,
      changeType: subType,
      reason: subReason.trim(),
      recordedAt: printedTimestamp,
    };

    const existing = activeMonth.substitutions || [];
    onSaveSubstitutions([...existing, newEntry]);
    setSubReason('');
    setExportMessage(`บันทึกรายการขึ้นเวรแทนวันที่ ${subDay} ${monthName} พร้อมเหตุผลเรียบร้อยแล้ว`);
  };

  const handlePromoteDiffToSaved = (row: SubstitutionReportRow) => {
    const cleanReason = row.reason.replace(/\s*\(โปรดระบุเหตุผลประกอบการทำเบิก\)$/, '').trim();
    const newEntry: ShiftSubstitutionEntry = {
      id: `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      day: row.day,
      shift:
        row.shiftLabel === 'ด' || row.shiftLabel === 'ช' || row.shiftLabel === 'บ'
          ? row.shiftLabel
          : 'ช',
      originalStaffId: row.originalStaffId,
      originalStaffName: row.originalStaffName,
      originalCode: row.originalCode,
      actualOriginalStaffCode: row.actualOriginalCode,
      replacementStaffId: row.replacementStaffId,
      replacementStaffName: row.replacementStaffName,
      replacementOriginalCode: row.replacementOriginalCode,
      changeType: row.changeType,
      reason: cleanReason,
      recordedAt: printedTimestamp,
    };
    const existing = activeMonth.substitutions || [];
    onSaveSubstitutions([...existing, newEntry]);
    setExportMessage(`ยืนยันเหตุผลรายการวันที่ ${row.day} ${monthName} เข้าเอกสารทำเบิกแล้ว`);
  };

  const handleDeleteSavedSubstitution = (id: string) => {
    const existing = activeMonth.substitutions || [];
    onSaveSubstitutions(existing.filter((item) => item.id !== id));
  };

  const handleToggleCellOTInDrawer = (staffId: string, day: number) => {
    if (!canManageBaseline || !onUpdateCell) return;
    const targetMember = scopedStaff.find((m) => m.id === staffId);
    if (targetMember && isFixedClerkWardStaff(targetMember)) return;
    const cell = actualSchedule[staffId]?.[day];
    if (!cell || !cell.code) return;
    const working = getShiftsInCode(cell.code);
    if (working.length === 0) return;

    const currentOT = getCellOTShifts(cell);
    let nextOtShifts: Array<'ด' | 'ช' | 'บ'> | undefined;
    if (working.length > 1) {
      // Cycle for double shifts: none -> 2nd shift OT -> both OT -> none
      const extraShift = working[working.length - 1];
      if (currentOT.length === 0) nextOtShifts = [extraShift];
      else if (currentOT.length === 1) nextOtShifts = [...working];
      else nextOtShifts = undefined;
    } else {
      nextOtShifts = currentOT.length === 0 ? [...working] : undefined;
    }

    const hasAny = Boolean(nextOtShifts && nextOtShifts.length > 0);
    onUpdateCell(staffId, day, {
      ...cell,
      isOT: hasAny,
      otShifts: hasAny ? nextOtShifts : undefined,
    });
  };

  const handleBatchPresetOT = (preset: 'doubles' | 'substitutions' | 'holidays' | 'clear') => {
    if (!canManageBaseline || !onBatchUpdateCells) return;
    const updates: Array<{ staffId: string; day: number; cell: ShiftCell }> = [];

    if (preset === 'clear') {
      for (const m of scopedStaff) {
        for (let d = 1; d <= daysInMonth; d++) {
          const c = actualSchedule[m.id]?.[d];
          if (c && isCellMarkedOT(c)) {
            updates.push({
              staffId: m.id,
              day: d,
              cell: { ...c, isOT: false, otShifts: undefined },
            });
          }
        }
      }
      onBatchUpdateCells(updates, `ล้างการระบุเวร OT (${updates.length} ช่อง) เรียบร้อยแล้ว`);
      return;
    }

    if (preset === 'doubles') {
      for (const m of scopedStaff) {
        if (isFixedClerkWardStaff(m)) continue;
        for (let d = 1; d <= daysInMonth; d++) {
          const c = actualSchedule[m.id]?.[d];
          if (c && isDoubleShift(c.code)) {
            const working = getShiftsInCode(c.code);
            const extraShift = working[working.length - 1];
            if (extraShift) {
              updates.push({
                staffId: m.id,
                day: d,
                cell: { ...c, isOT: true, otShifts: [extraShift] },
              });
            }
          }
        }
      }
      onBatchUpdateCells(
        updates,
        updates.length > 0
          ? `ระบุกะเสริมของเวรควบเป็น OT จำนวน ${updates.length} ช่องเรียบร้อยแล้ว`
          : 'ไม่พบเวรควบ (ชบ/ดบ/ดช) ในขอบเขตที่เลือก'
      );
      return;
    }

    if (preset === 'substitutions') {
      const targetKeys = new Set<string>();
      for (const sub of substitutionRows) {
        if (sub.replacementStaffId) {
          targetKeys.add(`${sub.replacementStaffId}:${sub.day}`);
        }
      }
      for (const m of scopedStaff) {
        if (isFixedClerkWardStaff(m)) continue;
        for (let d = 1; d <= daysInMonth; d++) {
          const c = actualSchedule[m.id]?.[d];
          if (!c || getShiftsInCode(c.code).length === 0) continue;
          const isTaggedNote = Boolean(
            c.note && (c.note.includes('ขึ้นเวรแทน') || c.note.includes('เรียกเสริม'))
          );
          if (targetKeys.has(`${m.id}:${d}`) || isTaggedNote) {
            const working = getShiftsInCode(c.code);
            updates.push({
              staffId: m.id,
              day: d,
              cell: { ...c, isOT: true, otShifts: working },
            });
          }
        }
      }
      onBatchUpdateCells(
        updates,
        updates.length > 0
          ? `ระบุเวรขึ้นแทน/เรียกเสริมเป็น OT จำนวน ${updates.length} ช่องเรียบร้อยแล้ว`
          : 'ไม่พบเวรขึ้นแทนหรือเวรเรียกเสริมในเดือนนี้'
      );
      return;
    }

    if (preset === 'holidays') {
      for (const m of scopedStaff) {
        if (isFixedClerkWardStaff(m)) continue;
        for (let d = 1; d <= daysInMonth; d++) {
          const c = actualSchedule[m.id]?.[d];
          const working = getShiftsInCode(c?.code);
          if (!c || working.length === 0) continue;
          const isHoliday =
            isWeekend(activeMonth.yearBE, activeMonth.monthIndex, d) ||
            Boolean(getThaiPublicHolidayName(activeMonth.yearBE, activeMonth.monthIndex, d));
          if (isHoliday) {
            updates.push({
              staffId: m.id,
              day: d,
              cell: { ...c, isOT: true, otShifts: working },
            });
          }
        }
      }
      onBatchUpdateCells(
        updates,
        updates.length > 0
          ? `ระบุเวรวันหยุด/นักขัตฤกษ์เป็น OT จำนวน ${updates.length} ช่องเรียบร้อยแล้ว`
          : 'ไม่พบเวรปฏิบัติงานในวันหยุด'
      );
    }
  };

  const handleExportCsv = () => {
    const csvContent = buildReimbursementCsv({
      unitName: reportUnitName,
      month: activeMonth,
      staff: scopedStaff,
      summaryRows,
      plannedSchedule,
      actualSchedule,
      substitutionRows,
      includeAllowanceColumns: includeAllowanceCols,
      rates,
    });
    const filename = `เอกสารทำเบิกเวร_${reportUnitName}_${activeMonth.key}.csv`.replace(/\s+/g, '_');
    downloadReimbursementCsv(csvContent, filename);
    setExportMessage(
      `ดาวน์โหลดไฟล์ Excel (.csv) สำหรับทำเบิก "${filename}" ครบทั้ง 4 ส่วนเรียบร้อยแล้ว`
    );
  };

  const handleDownloadPdf = async () => {
    if (!previewPagesRef.current || totalPages === 0 || isExportingPdf) return;
    setIsExportingPdf(true);
    setExportMessage(null);
    try {
      const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
        import('html2canvas-pro'),
        import('jspdf'),
      ]);
      const pageNodes = Array.from(
        previewPagesRef.current.querySelectorAll<HTMLElement>('[data-reimb-page]')
      );
      if (pageNodes.length === 0) return;

      const pdf = new jsPDF({
        orientation: 'landscape',
        unit: 'mm',
        format: 'a4',
        compress: true,
      });

      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();

      for (let i = 0; i < pageNodes.length; i++) {
        const canvas = await html2canvas(pageNodes[i], {
          scale: 2,
          useCORS: true,
          backgroundColor: '#ffffff',
          logging: false,
        });
        const imgData = canvas.toDataURL('image/png');
        if (i > 0) pdf.addPage('a4', 'landscape');
        pdf.addImage(imgData, 'PNG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
      }

      const filename = `รายงานทำเบิกเวร_${reportUnitName}_${monthName}_${activeMonth.yearBE}.pdf`.replace(
        /\s+/g,
        '_'
      );
      pdf.save(filename);
      setExportMessage(`ดาวน์โหลด PDF ทำเบิกค่าตอบแทน (${pageNodes.length} หน้า A4 แนวนอน) เรียบร้อยแล้ว`);
    } catch (err) {
      console.error('Reimbursement PDF export error:', err);
      setExportMessage('ไม่สามารถสร้างไฟล์ PDF ได้ กรุณาลองกด "พิมพ์ทำเบิก" แล้วเลือก Save as PDF');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const renderSignaturesBlock = () => (
    <div className="mt-4 border-t border-[#cbd5e1] pt-3">
      <div className="grid grid-cols-3 gap-8 pt-1 text-center text-[10px] text-[#334155]">
        <div>
          <div className="mb-5 text-[#64748b]">ผู้จัดทำเอกสารสรุปทำเบิก / หัวหน้าเวร</div>
          <div className="mx-auto w-52 border-b border-dotted border-[#64748b] pb-1 font-medium text-[#0f172a]">
            {preparerName.trim() || '\u00A0'}
          </div>
          <div className="mt-1 text-[9px] text-[#64748b]">(ลงชื่อ / ตำแหน่ง / วันที่)</div>
        </div>
        <div>
          <div className="mb-5 text-[#64748b]">ผู้ตรวจสอบ / หัวหน้างานอุบัติเหตุและฉุกเฉิน</div>
          <div className="mx-auto w-52 border-b border-dotted border-[#64748b] pb-1 font-medium text-[#0f172a]">
            {headNurseName.trim() || '\u00A0'}
          </div>
          <div className="mt-1 text-[9px] text-[#64748b]">(ลงชื่อ / หัวหน้างาน / วันที่)</div>
        </div>
        <div>
          <div className="mb-5 text-[#64748b]">ผู้อนุมัติเบิกจ่าย / หัวหน้ากลุ่มงานการพยาบาล</div>
          <div className="mx-auto w-52 border-b border-dotted border-[#64748b] pb-1 font-medium text-[#0f172a]">
            {approverName.trim() || '\u00A0'}
          </div>
          <div className="mt-1 text-[9px] text-[#64748b]">(ลงชื่อ / ผู้อนุมัติ / วันที่)</div>
        </div>
      </div>
    </div>
  );

  const renderMatrixSectionPages = (
    pages: ReimbursementStaffRow[][],
    schedule: MonthSchedule,
    dailyTots: Array<{ day: number; dCount: number; cCount: number; bCount: number }>,
    sectionKey: 'planned' | 'actual',
    sectionTitle: string,
    sectionSubtitle: string,
    pageCounterStart: number,
    showChangeHighlight: boolean,
    forPrint: boolean
  ) => {
    const startOffsets: number[] = [];
    pages.reduce((acc, c) => {
      startOffsets.push(acc);
      return acc + c.length;
    }, 0);

    return pages.map((chunk, pageIdx) => {
      const currentPageNo = pageCounterStart + pageIdx + 1;
      const isLastOfSection = pageIdx === pages.length - 1;
      const rowStart = startOffsets[pageIdx];

      return (
        <section
          key={`${sectionKey}-page-${pageIdx}`}
          data-reimb-page={!forPrint ? `${sectionKey}-${pageIdx}` : undefined}
          className="pdf-a4-page relative flex flex-col justify-between bg-white text-[#0f172a] shadow-lg"
          style={forPrint ? undefined : { width: '1122px', height: '794px', padding: '22px 26px' }}
        >
          <div>
            <header className="flex items-start justify-between border-b-2 border-[#0f766e] pb-2">
              <div>
                <div className="text-[10px] font-semibold text-[#0f766e]">
                  โรงพยาบาลบุรีรัมย์ · เอกสารประกอบการทำเบิกค่าตอบแทนเวร · หน่วยงาน{reportUnitName}
                </div>
                <h2 className="mt-0.5 text-[15px] font-bold text-[#0f172a]">{sectionTitle}</h2>
                <div className="mt-0.5 text-[10.5px] text-[#475569]">{sectionSubtitle}</div>
              </div>
              <div className="text-right text-[10px] text-[#475569]">
                <div className="font-semibold text-[#0f172a]">
                  หน้า {currentPageNo} / {totalPages}
                </div>
                <div>
                  ประจำเดือน {monthName} {activeMonth.yearBE} ({daysInMonth} วัน)
                </div>
              </div>
            </header>

            <div className="mt-2.5 overflow-hidden rounded border border-[#94a3b8]">
              <table className="w-full table-fixed border-collapse text-center text-[8.5px]">
                <thead>
                  <tr className="border-b border-[#cbd5e1] bg-[#f8fafc] text-[#475569]">
                    <th className="w-6 border-r border-[#cbd5e1] py-0.5 font-semibold">#</th>
                    <th className="w-32 border-r border-[#cbd5e1] px-1.5 py-0.5 text-left font-semibold">
                      ชื่อ–นามสกุล
                    </th>
                    <th className="w-16 border-r border-[#cbd5e1] px-1 py-0.5 text-left font-semibold">
                      ตำแหน่ง
                    </th>
                    {dayColumns.map((dc) => (
                      <th
                        key={`${sectionKey}-wd-${dc.day}`}
                        className={`border-r border-[#cbd5e1] py-0.5 font-medium ${
                          dc.weekend || dc.holiday ? 'bg-[#ffe4e6] text-[#be123c]' : ''
                        }`}
                      >
                        {dc.weekday}
                      </th>
                    ))}
                    <th className="w-7 border-r border-[#cbd5e1] bg-[#eff6ff] py-0.5 font-bold text-[#1e3a8a]">
                      ด
                    </th>
                    <th className="w-7 border-r border-[#cbd5e1] bg-[#fffbeb] py-0.5 font-bold text-[#78350f]">
                      ช
                    </th>
                    <th className="w-7 border-r border-[#cbd5e1] bg-[#fff7ed] py-0.5 font-bold text-[#9a3412]">
                      บ
                    </th>
                    <th className="w-9 bg-[#f0fdfa] py-0.5 font-bold text-[#0f766e]">รวม</th>
                  </tr>
                  <tr className="border-b border-[#94a3b8] bg-[#f1f5f9] text-[#0f172a]">
                    <th className="border-r border-[#cbd5e1]" />
                    <th className="border-r border-[#cbd5e1] px-1.5 text-left text-[8px] text-[#64748b]">
                      วันที่ 1 – {daysInMonth}
                    </th>
                    <th className="border-r border-[#cbd5e1]" />
                    {dayColumns.map((dc) => (
                      <th
                        key={`${sectionKey}-dn-${dc.day}`}
                        className={`border-r border-[#cbd5e1] py-0.5 font-mono text-[8.5px] font-bold ${
                          dc.weekend || dc.holiday ? 'bg-[#ffe4e6] text-[#be123c]' : ''
                        }`}
                      >
                        {dc.day}
                      </th>
                    ))}
                    <th colSpan={4} className="bg-[#f8fafc] py-0.5 text-[8px] font-semibold text-[#475569]">
                      สรุปเวร
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {chunk.map((r, i) => {
                    const rowSched = schedule[r.member.id] || {};
                    const counts = sectionKey === 'planned' ? r.planned : r.actual;
                    return (
                      <tr
                        key={`${sectionKey}-${r.member.id}`}
                        className="border-b border-[#e2e8f0] last:border-b-0"
                      >
                        <td className="border-r border-[#cbd5e1] py-1 font-mono text-[#64748b]">
                          {rowStart + i + 1}
                        </td>
                        <td className="truncate border-r border-[#cbd5e1] px-1.5 py-1 text-left font-medium text-[#0f172a]">
                          {r.shortName}
                        </td>
                        <td className="truncate border-r border-[#cbd5e1] px-1 py-1 text-left text-[8px] text-[#475569]">
                          {getProfessionShortLabel(r.member)}
                        </td>
                        {dayColumns.map((dc) => {
                          const cell = rowSched[dc.day];
                          const code = cell?.code || '';
                          const display = code === 'อบรม' ? 'ปช' : code;
                          const plannedCode = plannedSchedule[r.member.id]?.[dc.day]?.code || '';
                          const isChanged = showChangeHighlight && plannedCode !== code;
                          const otTag = showChangeHighlight ? formatCellOTTag(cell) : '';

                          return (
                            <td
                              key={`${sectionKey}-${r.member.id}-${dc.day}`}
                              className={`border-r border-[#e2e8f0] px-0.5 py-0.5 ${
                                dc.weekend || dc.holiday ? 'bg-[#fff1f2]' : ''
                              }`}
                            >
                              <div
                                className={`mx-auto flex h-[15px] items-center justify-center rounded-[2px] font-mono text-[8px] leading-none ${getPaperCellClass(
                                  code
                                )} ${
                                  otTag
                                    ? 'ring-[1.5px] ring-[#e11d48]'
                                    : isChanged
                                    ? 'ring-1 ring-[#b45309]'
                                    : ''
                                }`}
                              >
                                {display
                                  ? `${display}${otTag ? '°' : ''}${isChanged ? '*' : ''}`
                                  : isChanged
                                  ? '*'
                                  : '·'}
                              </div>
                            </td>
                          );
                        })}
                        <td className="border-r border-[#cbd5e1] bg-[#eff6ff]/60 font-mono font-bold text-[#1e3a8a]">
                          {counts.night}
                        </td>
                        <td className="border-r border-[#cbd5e1] bg-[#fffbeb]/60 font-mono font-bold text-[#78350f]">
                          {counts.morning}
                        </td>
                        <td className="border-r border-[#cbd5e1] bg-[#fff7ed]/60 font-mono font-bold text-[#9a3412]">
                          {counts.afternoon}
                        </td>
                        <td className="bg-[#f0fdfa]/60 font-mono font-bold text-[#0f766e]">
                          {counts.totalShifts}
                        </td>
                      </tr>
                    );
                  })}

                  {isLastOfSection && (
                    <>
                      <tr className="border-t-2 border-[#94a3b8] bg-[#eff6ff] font-mono text-[8px] font-bold text-[#1e3a8a]">
                        <td colSpan={3} className="border-r border-[#cbd5e1] px-1.5 py-0.5 text-right font-sans">
                          รวมเวรดึก (ด) / วัน
                        </td>
                        {dailyTots.map((dt) => (
                          <td key={`${sectionKey}-d-${dt.day}`} className="border-r border-[#cbd5e1] py-0.5">
                            {dt.dCount}
                          </td>
                        ))}
                        <td colSpan={4} className="bg-[#f8fafc] font-sans text-[#475569]">
                          รวมทั้งเดือน
                        </td>
                      </tr>
                      <tr className="border-t border-[#cbd5e1] bg-[#fffbeb] font-mono text-[8px] font-bold text-[#78350f]">
                        <td colSpan={3} className="border-r border-[#cbd5e1] px-1.5 py-0.5 text-right font-sans">
                          รวมเวรเช้า (ช) / วัน
                        </td>
                        {dailyTots.map((dt) => (
                          <td key={`${sectionKey}-c-${dt.day}`} className="border-r border-[#cbd5e1] py-0.5">
                            {dt.cCount}
                          </td>
                        ))}
                        <td colSpan={4} className="bg-[#f8fafc] font-mono text-[#0f766e]">
                          {sectionKey === 'planned' ? totals.plannedTotal : totals.actualTotal} เวร
                        </td>
                      </tr>
                      <tr className="border-t border-[#cbd5e1] bg-[#fff7ed] font-mono text-[8px] font-bold text-[#9a3412]">
                        <td colSpan={3} className="border-r border-[#cbd5e1] px-1.5 py-0.5 text-right font-sans">
                          รวมเวรบ่าย (บ) / วัน
                        </td>
                        {dailyTots.map((dt) => (
                          <td key={`${sectionKey}-b-${dt.day}`} className="border-r border-[#cbd5e1] py-0.5">
                            {dt.bCount}
                          </td>
                        ))}
                        <td colSpan={4} className="bg-[#f8fafc] font-sans text-[#64748b]">
                          {showChangeHighlight ? '* มีปรับเปลี่ยน' : 'ฉบับก่อนขึ้นจริง'}
                        </td>
                      </tr>
                    </>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between border-t border-[#e2e8f0] pt-1.5 text-[8.5px] text-[#64748b]">
            <span>
              {showChangeHighlight
                ? 'สัญลักษณ์ * = ปรับเปลี่ยนจากแผน · กรอบสีแดงและ ° = เวรที่ระบุเบิกเป็น OT (ค่าล่วงเวลา)'
                : 'ตารางเวรฉบับจัดแล้วเสร็จก่อนเริ่มปฏิบัติงานจริงในเดือนที่ขึ้นเวร'}
            </span>
            <span>พิมพ์เมื่อ: {printedTimestamp}</span>
          </div>
        </section>
      );
    });
  };

  const renderPages = (forPrint = false) => {
    let pageCounter = 0;

    const summaryOffsets: number[] = [];
    summaryPages.reduce((acc, c) => {
      summaryOffsets.push(acc);
      return acc + c.length;
    }, 0);

    const subOffsets: number[] = [];
    substitutionPages.reduce((acc, c) => {
      subOffsets.push(acc);
      return acc + c.length;
    }, 0);

    return (
      <>
        {/* PART 1: PRE-REIMBURSEMENT INDIVIDUAL SUMMARY (PLANNED vs ACTUAL) */}
        {summaryPages.map((chunk, pageIdx) => {
          const currentPageNo = ++pageCounter;
          const isFirst = pageIdx === 0;
          const isLastSummary = pageIdx === summaryPages.length - 1;
          const rowStart = summaryOffsets[pageIdx];

          return (
            <section
              key={`reimb-summary-${pageIdx}`}
              data-reimb-page={!forPrint ? `summary-${pageIdx}` : undefined}
              className="pdf-a4-page relative flex flex-col justify-between bg-white text-[#0f172a] shadow-lg"
              style={forPrint ? undefined : { width: '1122px', height: '794px', padding: '22px 26px' }}
            >
              <div>
                <header className="flex items-start justify-between border-b-2 border-[#0f766e] pb-2">
                  <div>
                    <div className="text-[10px] font-semibold text-[#0f766e]">
                      โรงพยาบาลบุรีรัมย์ · กลุ่มภารกิจด้านการพยาบาล · หน่วยงาน{reportUnitName}
                    </div>
                    <h1 className="mt-0.5 text-[16px] font-bold text-[#0f172a]">
                      รายงานสรุปผลการขึ้นเวรปฏิบัติงานจริงประกอบการทำเบิกค่าตอบแทน
                    </h1>
                    <div className="mt-0.5 text-[10.5px] text-[#475569]">
                      ประจำเดือน{' '}
                      <span className="font-semibold text-[#0f172a]">
                        {monthName} พ.ศ. {activeMonth.yearBE}
                      </span>{' '}
                      ({daysInMonth} วัน) · ขอบเขต: {scopeLabel} · ฉบับก่อนขึ้นจริง:{' '}
                      {isLockedSnapshot
                        ? `ล็อกแล้ว ณ ${activeMonth.plannedLockedAt}`
                        : 'อ้างอิงย้อนรอยก่อนปรับเปลี่ยน'}
                    </div>
                  </div>
                  <div className="text-right text-[10px] text-[#475569]">
                    <div className="font-semibold text-[#0f172a]">
                      หน้า {currentPageNo} / {totalPages}
                    </div>
                    <div>พิมพ์เมื่อ: {printedTimestamp}</div>
                  </div>
                </header>

                {isFirst && (
                  <div className="mt-2.5 grid grid-cols-4 gap-2.5">
                    <div className="rounded-lg border border-[#cbd5e1] bg-[#f8fafc] px-3 py-2">
                      <div className="text-[9.5px] font-medium text-[#64748b]">
                        เวรตามแผนก่อนขึ้นจริง
                      </div>
                      <div className="mt-0.5 font-mono text-[15px] font-bold tabular-nums text-[#0f172a]">
                        {totals.plannedTotal.toLocaleString()} เวร
                      </div>
                      <div className="mt-0.5 font-mono text-[9px] text-[#475569]">
                        ด {totals.plannedNight} · ช {totals.plannedMorning} · บ {totals.plannedAfternoon}
                      </div>
                    </div>

                    <div className="rounded-lg border border-[#cbd5e1] bg-[#f0fdfa] px-3 py-2">
                      <div className="text-[9.5px] font-medium text-[#0f766e]">
                        เวรขึ้นปฏิบัติงานจริง (สรุปทำเบิก)
                      </div>
                      <div className="mt-0.5 font-mono text-[15px] font-bold tabular-nums text-[#0f766e]">
                        {totals.actualTotal.toLocaleString()} เวร{' '}
                        <span className="text-[10.5px] font-medium text-[#475569]">
                          ({totals.totalHours.toLocaleString()} ชม.)
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[9px] text-[#334155]">
                        ด {totals.actualNight} · ช {totals.actualMorning} · บ {totals.actualAfternoon} (ผลต่าง {totals.diffTotal >= 0 ? `+${totals.diffTotal}` : totals.diffTotal})
                      </div>
                    </div>

                    <div className="rounded-lg border border-[#cbd5e1] bg-[#fff1f2]/60 px-3 py-2">
                      <div className="text-[9.5px] font-medium text-[#9f1239]">
                        เวรเบิกเป็น OT (ค่าล่วงเวลา)
                      </div>
                      <div className="mt-0.5 font-mono text-[15px] font-bold tabular-nums text-[#be123c]">
                        {totals.otShifts.toLocaleString()} เวร{' '}
                        <span className="text-[10.5px] font-medium text-[#475569]">
                          ({totals.otHours.toLocaleString()} ชม.)
                        </span>
                      </div>
                      <div className="mt-0.5 font-mono text-[9px] text-[#475569]">
                        เบิก บ+ด ปกติ {totals.payableAN} เวร · วันหยุด {totals.holidayShifts} เวร
                      </div>
                    </div>

                    <div className="rounded-lg border border-[#cbd5e1] bg-[#f8fafc] px-3 py-2">
                      <div className="text-[9.5px] font-medium text-[#64748b]">
                        {includeAllowanceCols ? 'ยอดเบิกเบื้องต้นรวม (ปกติ + OT)' : 'รายการขึ้นเวรแทน / แลกเวร'}
                      </div>
                      <div className="mt-0.5 font-mono text-[15px] font-bold tabular-nums text-[#0f172a]">
                        {includeAllowanceCols
                          ? `${totals.totalAllowanceTHB.toLocaleString()} บ.`
                          : `${substitutionRows.length} รายการ`}
                      </div>
                      <div className="mt-0.5 text-[9px] text-[#475569]">
                        {includeAllowanceCols
                          ? `เฉพาะ OT ${totals.totalOTAllowanceTHB.toLocaleString()} บ. · แทนเวร ${substitutionRows.length} รายการ`
                          : `รายงานแทน/แลกเวรทั้งหมด ${substitutionRows.length} รายการ · ลา ${totals.leaveDays} วัน`}
                      </div>
                    </div>
                  </div>
                )}

                <div className="mt-2.5 overflow-hidden rounded border border-[#cbd5e1]">
                  <table className="w-full border-collapse text-left text-[9.5px]">
                    <thead>
                      <tr className="border-b border-[#94a3b8] bg-[#f1f5f9] text-[#1e293b]">
                        <th className="w-7 border-r border-[#cbd5e1] px-1 py-1.5 text-center">#</th>
                        <th className="border-r border-[#cbd5e1] px-2 py-1.5">ชื่อ–นามสกุล</th>
                        <th className="w-20 border-r border-[#cbd5e1] px-1.5 py-1.5">วิชาชีพ</th>
                        <th className="w-24 border-r border-[#cbd5e1] bg-[#f8fafc] px-1 py-1.5 text-center">
                          ตามแผน (ด/ช/บ)
                        </th>
                        <th className="w-12 border-r border-[#cbd5e1] bg-[#f8fafc] px-1 py-1.5 text-center">
                          รวมแผน
                        </th>
                        <th className="w-9 border-r border-[#cbd5e1] bg-[#eff6ff] px-1 py-1.5 text-center font-bold text-[#1e3a8a]">
                          จริง(ด)
                        </th>
                        <th className="w-9 border-r border-[#cbd5e1] bg-[#fffbeb] px-1 py-1.5 text-center font-bold text-[#78350f]">
                          จริง(ช)
                        </th>
                        <th className="w-9 border-r border-[#cbd5e1] bg-[#fff7ed] px-1 py-1.5 text-center font-bold text-[#9a3412]">
                          จริง(บ)
                        </th>
                        <th className="w-9 border-r border-[#cbd5e1] px-1 py-1.5 text-center">ควบ</th>
                        <th className="w-12 border-r border-[#cbd5e1] bg-[#f0fdfa] px-1 py-1.5 text-center font-bold text-[#0f766e]">
                          รวมจริง
                        </th>
                        <th className="w-10 border-r border-[#cbd5e1] px-1 py-1.5 text-center">ต่าง</th>
                        <th className="w-12 border-r border-[#cbd5e1] px-1 py-1.5 text-center">ชม.รวม</th>
                        <th className="w-14 border-r border-[#cbd5e1] bg-[#fff1f2] px-1 py-1.5 text-center font-bold text-[#be123c]">
                          เบิก OT
                        </th>
                        <th className="w-10 border-r border-[#cbd5e1] px-1 py-1.5 text-center">ลา</th>
                        <th className="w-14 border-r border-[#cbd5e1] bg-[#fff7ed] px-1 py-1.5 text-center font-bold text-[#9a3412]">
                          บ+ด ปกติ
                        </th>
                        {includeAllowanceCols && (
                          <th className="w-20 px-1.5 py-1.5 text-right font-bold text-[#0f766e]">
                            ยอดเงิน (บ.)
                          </th>
                        )}
                      </tr>
                    </thead>
                    <tbody>
                      {chunk.map((r, i) => (
                        <tr
                          key={`sum-row-${r.member.id}`}
                          className="border-b border-[#e2e8f0] last:border-b-0 odd:bg-white even:bg-[#f8fafc]/60"
                        >
                          <td className="border-r border-[#cbd5e1] px-1 py-1 text-center font-mono text-[#64748b]">
                            {rowStart + i + 1}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-2 py-1 font-medium text-[#0f172a]">
                            {r.fullName}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1.5 py-1 text-[9px] text-[#475569]">
                            {getProfessionShortLabel(r.member)}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1 py-1 text-center font-mono text-[9px] text-[#475569]">
                            {r.planned.night}/{r.planned.morning}/{r.planned.afternoon}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1 py-1 text-center font-mono text-[#334155]">
                            {r.planned.totalShifts}
                          </td>
                          <td className="border-r border-[#cbd5e1] bg-[#eff6ff]/40 px-1 py-1 text-center font-mono font-bold text-[#1e3a8a]">
                            {r.actual.night}
                          </td>
                          <td className="border-r border-[#cbd5e1] bg-[#fffbeb]/40 px-1 py-1 text-center font-mono font-bold text-[#78350f]">
                            {r.actual.morning}
                          </td>
                          <td className="border-r border-[#cbd5e1] bg-[#fff7ed]/40 px-1 py-1 text-center font-mono font-bold text-[#9a3412]">
                            {r.actual.afternoon}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1 py-1 text-center font-mono text-[#991b1b]">
                            {r.actual.doubleCount > 0 ? r.actual.doubleCount : '—'}
                          </td>
                          <td className="border-r border-[#cbd5e1] bg-[#f0fdfa]/50 px-1 py-1 text-center font-mono font-bold text-[#0f766e]">
                            {r.actual.totalShifts}
                          </td>
                          <td
                            className={`border-r border-[#cbd5e1] px-1 py-1 text-center font-mono font-semibold ${
                              r.diffTotalShifts > 0
                                ? 'text-[#047857]'
                                : r.diffTotalShifts < 0
                                ? 'text-[#b91c1c]'
                                : 'text-[#64748b]'
                            }`}
                          >
                            {r.diffTotalShifts > 0 ? `+${r.diffTotalShifts}` : r.diffTotalShifts}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1 py-1 text-center font-mono text-[#334155]">
                            {r.actual.totalHours}
                          </td>
                          <td className="border-r border-[#cbd5e1] bg-[#fff1f2]/60 px-1 py-1 text-center font-mono font-bold text-[#be123c]">
                            {r.actual.otShifts > 0 ? `${r.actual.otShifts} (${r.actual.otHours}ช.)` : '—'}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1 py-1 text-center font-mono text-[#475569]">
                            {r.actual.leaveDays > 0 ? r.actual.leaveDays : '—'}
                          </td>
                          <td className="border-r border-[#cbd5e1] bg-[#fff7ed]/40 px-1 py-1 text-center font-mono font-bold text-[#9a3412]">
                            {r.payableAfternoonNightShifts}
                          </td>
                          {includeAllowanceCols && (
                            <td className="px-1.5 py-1 text-right font-mono font-semibold text-[#0f172a]">
                              {r.estimatedAllowanceTHB.toLocaleString()}
                            </td>
                          )}
                        </tr>
                      ))}

                      {isLastSummary && (
                        <tr className="border-t-2 border-[#94a3b8] bg-[#f1f5f9] font-bold text-[#0f172a]">
                          <td colSpan={3} className="border-r border-[#cbd5e1] px-2 py-1.5 text-right">
                            รวมทั้งหมด ({totals.staffCount} คน)
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1 py-1.5 text-center font-mono text-[9px]">
                            {totals.plannedNight}/{totals.plannedMorning}/{totals.plannedAfternoon}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1 py-1.5 text-center font-mono">
                            {totals.plannedTotal}
                          </td>
                          <td className="border-r border-[#cbd5e1] bg-[#dbeafe]/60 px-1 py-1.5 text-center font-mono text-[#1e3a8a]">
                            {totals.actualNight}
                          </td>
                          <td className="border-r border-[#cbd5e1] bg-[#fef3c7]/60 px-1 py-1.5 text-center font-mono text-[#78350f]">
                            {totals.actualMorning}
                          </td>
                          <td className="border-r border-[#cbd5e1] bg-[#ffedd5]/60 px-1 py-1.5 text-center font-mono text-[#9a3412]">
                            {totals.actualAfternoon}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1 py-1.5 text-center font-mono">
                            {totals.actualDouble}
                          </td>
                          <td className="border-r border-[#cbd5e1] bg-[#ccfbf1]/60 px-1 py-1.5 text-center font-mono text-[#0f766e]">
                            {totals.actualTotal}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1 py-1.5 text-center font-mono">
                            {totals.diffTotal >= 0 ? `+${totals.diffTotal}` : totals.diffTotal}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1 py-1.5 text-center font-mono">
                            {totals.totalHours.toLocaleString()}
                          </td>
                          <td className="border-r border-[#cbd5e1] bg-[#ffe4e6]/70 px-1 py-1.5 text-center font-mono text-[#be123c]">
                            {totals.otShifts} ({totals.otHours}ช.)
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1 py-1.5 text-center font-mono">
                            {totals.leaveDays}
                          </td>
                          <td className="border-r border-[#cbd5e1] bg-[#ffedd5]/60 px-1 py-1.5 text-center font-mono text-[#9a3412]">
                            {totals.payableAN}
                          </td>
                          {includeAllowanceCols && (
                            <td className="px-1.5 py-1.5 text-right font-mono text-[#0f766e]">
                              {totals.totalAllowanceTHB.toLocaleString()}
                            </td>
                          )}
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {isLastSummary && !includeSubstitutions ? (
                renderSignaturesBlock()
              ) : (
                <div className="mt-2 flex items-center justify-between border-t border-[#e2e8f0] pt-1.5 text-[8.5px] text-[#64748b]">
                  <span>
                    ตารางสรุปยอดประกอบการทำเบิกค่าตอบแทน · ระบบจัดอัตรากำลัง NurseAI-ER โรงพยาบาลบุรีรัมย์
                  </span>
                  <span>
                    {includeAllowanceCols
                      ? `อัตราอ้างอิง: บ่าย ${rates.afternoonShiftRate} บ. · ดึก ${rates.nightShiftRate} บ. · OT ${rates.otShiftRate} บ./เวร`
                      : 'เอกสารสรุปยอดก่อนทำเบิก'}
                  </span>
                </div>
              )}
            </section>
          );
        })}

        {/* PART 2: PRE-MONTH PLANNED ROSTER MATRIX */}
        {plannedMatrixPages.length > 0 &&
          renderMatrixSectionPages(
            plannedMatrixPages,
            plannedSchedule,
            plannedDailyTotals,
            'planned',
            `ตารางเวรฉบับจัดแล้วเสร็จก่อนขึ้นจริง — ${monthName} ${activeMonth.yearBE}`,
            isLockedSnapshot
              ? `ฉบับล็อกตั้งต้นก่อนขึ้นปฏิบัติงานจริง (บันทึกเมื่อ ${activeMonth.plannedLockedAt} โดย ${activeMonth.plannedLockedBy || 'หัวหน้าเวร'})`
              : 'ฉบับตั้งต้นก่อนเริ่มเดือนปฏิบัติงานจริง (ย้อนรอยจากรายการแลกเวร/ปรับเวรที่บันทึกในระบบ)',
            pageCounter,
            false,
            forPrint
          )}
        {(() => {
          pageCounter += plannedMatrixPages.length;
          return null;
        })()}

        {/* PART 3: ACTUAL WORKED ROSTER MATRIX */}
        {actualMatrixPages.length > 0 &&
          renderMatrixSectionPages(
            actualMatrixPages,
            actualSchedule,
            actualDailyTotals,
            'actual',
            `ตารางเวรที่ขึ้นปฏิบัติงานจริง (ฉบับสรุปก่อนทำเบิก) — ${monthName} ${activeMonth.yearBE}`,
            `บันทึกปฏิบัติงานจริงล่าสุด: ${activeMonth.savedAt} · มีการเปลี่ยนแปลงจากแผน ${substitutionRows.length} รายการ`,
            pageCounter,
            true,
            forPrint
          )}
        {(() => {
          pageCounter += actualMatrixPages.length;
          return null;
        })()}

        {/* PART 4: WHO SUBSTITUTED WHOM & REASON REPORT */}
        {substitutionPages.map((chunk, pageIdx) => {
          const currentPageNo = ++pageCounter;
          const isLastPage = pageIdx === substitutionPages.length - 1;
          const rowStart = subOffsets[pageIdx];

          return (
            <section
              key={`sub-page-${pageIdx}`}
              data-reimb-page={!forPrint ? `sub-${pageIdx}` : undefined}
              className="pdf-a4-page relative flex flex-col justify-between bg-white text-[#0f172a] shadow-lg"
              style={forPrint ? undefined : { width: '1122px', height: '794px', padding: '22px 26px' }}
            >
              <div>
                <header className="flex items-start justify-between border-b-2 border-[#0f766e] pb-2">
                  <div>
                    <div className="text-[10px] font-semibold text-[#0f766e]">
                      โรงพยาบาลบุรีรัมย์ · เอกสารประกอบการทำเบิกค่าตอบแทนเวร · หน่วยงาน{reportUnitName}
                    </div>
                    <h2 className="mt-0.5 text-[15px] font-bold text-[#0f172a]">
                      รายงานสรุปผู้ขึ้นเวรแทน / แลกเวร / ปรับเปลี่ยนเวร พร้อมระบุเหตุผล
                    </h2>
                    <div className="mt-0.5 text-[10.5px] text-[#475569]">
                      ประจำเดือน {monthName} พ.ศ. {activeMonth.yearBE} · ทั้งหมด {substitutionRows.length} รายการ
                    </div>
                  </div>
                  <div className="text-right text-[10px] text-[#475569]">
                    <div className="font-semibold text-[#0f172a]">
                      หน้า {currentPageNo} / {totalPages}
                    </div>
                    <div>พิมพ์เมื่อ: {printedTimestamp}</div>
                  </div>
                </header>

                <div className="mt-3 overflow-hidden rounded border border-[#cbd5e1]">
                  <table className="w-full border-collapse text-left text-[9.5px]">
                    <thead>
                      <tr className="border-b border-[#94a3b8] bg-[#f1f5f9] text-[#1e293b]">
                        <th className="w-8 border-r border-[#cbd5e1] px-1.5 py-1.5 text-center">#</th>
                        <th className="w-24 border-r border-[#cbd5e1] px-2 py-1.5">วันที่</th>
                        <th className="w-12 border-r border-[#cbd5e1] px-1 py-1.5 text-center">เวร</th>
                        <th className="w-40 border-r border-[#cbd5e1] px-2 py-1.5">
                          ผู้มีชื่อตามตารางก่อนขึ้นจริง
                        </th>
                        <th className="w-20 border-r border-[#cbd5e1] px-1.5 py-1.5 text-center">
                          เดิม → จริง
                        </th>
                        <th className="w-44 border-r border-[#cbd5e1] bg-[#f0fdfa] px-2 py-1.5 font-bold text-[#0f766e]">
                          ผู้ขึ้นเวรแทน / คู่แลกเวร
                        </th>
                        <th className="w-28 border-r border-[#cbd5e1] px-2 py-1.5">ประเภท</th>
                        <th className="w-20 border-r border-[#cbd5e1] px-1.5 py-1.5 text-center">การเบิก</th>
                        <th className="border-r border-[#cbd5e1] px-2 py-1.5">
                          เหตุผลประกอบการทำเบิก
                        </th>
                        <th className="w-28 px-2 py-1.5">การรับรอง</th>
                      </tr>
                    </thead>
                    <tbody>
                      {substitutionRows.length === 0 ? (
                        <tr>
                          <td
                            colSpan={10}
                            className="px-4 py-8 text-center text-[11px] text-[#475569]"
                          >
                            ไม่พบรายการแลกเวรหรือขึ้นเวรแทนในเดือน {monthName} {activeMonth.yearBE}{' '}
                            — บุคลากรปฏิบัติงานตรงตามตารางเวรก่อนขึ้นจริงทุกประการ
                          </td>
                        </tr>
                      ) : (
                        chunk.map((sub, i) => (
                          <tr
                            key={`sub-print-${sub.id}`}
                            className="border-b border-[#e2e8f0] last:border-b-0 odd:bg-white even:bg-[#f8fafc]/60"
                          >
                            <td className="border-r border-[#cbd5e1] px-1.5 py-1.5 text-center font-mono text-[#64748b]">
                              {rowStart + i + 1}
                            </td>
                            <td className="border-r border-[#cbd5e1] px-2 py-1.5 font-mono font-medium text-[#0f172a]">
                              {sub.day} {monthName}
                            </td>
                            <td className="border-r border-[#cbd5e1] px-1 py-1.5 text-center font-mono font-bold text-[#0f172a]">
                              {sub.shiftLabel}
                            </td>
                            <td className="border-r border-[#cbd5e1] px-2 py-1.5 font-medium text-[#0f172a]">
                              {sub.originalStaffName}
                            </td>
                            <td className="border-r border-[#cbd5e1] px-1.5 py-1.5 text-center font-mono text-[9px]">
                              <span className="text-[#64748b]">{sub.originalCode || 'ว่าง'}</span>
                              <span className="mx-0.5">→</span>
                              <span className="font-bold text-[#b45309]">
                                {sub.actualOriginalCode || 'OFF'}
                              </span>
                            </td>
                            <td className="border-r border-[#cbd5e1] bg-[#f0fdfa]/40 px-2 py-1.5 font-semibold text-[#0f766e]">
                              {sub.replacementStaffName}
                            </td>
                            <td className="border-r border-[#cbd5e1] px-2 py-1.5 text-[9px] text-[#334155]">
                              {sub.changeTypeLabel}
                            </td>
                            <td className="border-r border-[#cbd5e1] px-1.5 py-1.5 text-center text-[8.5px] font-bold">
                              {sub.isOTClaimed ? (
                                <span className="rounded bg-[#ffe4e6] px-1.5 py-0.5 text-[#be123c]">
                                  เบิก OT
                                </span>
                              ) : (
                                <span className="text-[#64748b]">เวรปกติ</span>
                              )}
                            </td>
                            <td className="border-r border-[#cbd5e1] px-2 py-1.5 text-[#0f172a]">
                              {sub.reason}
                            </td>
                            <td className="px-2 py-1.5 text-[8.5px] text-[#475569]">
                              {sub.approvalLabel}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {isLastPage ? (
                renderSignaturesBlock()
              ) : (
                <div className="mt-2 flex items-center justify-between border-t border-[#e2e8f0] pt-1.5 text-[8.5px] text-[#64748b]">
                  <span>รายงานการขึ้นเวรแทนและเหตุผลประกอบการเบิกจ่าย · {reportUnitName}</span>
                  <span>หน้าถัดไปมีรายการต่อเนื่อง</span>
                </div>
              )}
            </section>
          );
        })}
      </>
    );
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-2 sm:p-4 backdrop-blur-xs"
        onClick={onClose}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label="ส่งออกไฟล์ทำเบิกค่าตอบแทนเวร"
          onClick={(e) => e.stopPropagation()}
          className="flex h-[96vh] w-full max-w-[1320px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0F172A]"
        >
          {/* Modal Top Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-5 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700 dark:bg-teal-950/60 dark:text-teal-300">
                <ReceiptText className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  ส่งออกเอกสารทำเบิกค่าตอบแทนเวร (ก่อนขึ้นจริง · ขึ้นจริง · รายงานแทนเวร)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {reportUnitName} · ประจำเดือน {monthName} {activeMonth.yearBE} · ทั้งหมด {totalPages}{' '}
                  หน้า A4 แนวนอน · เปลี่ยนแปลง {substitutionRows.length} รายการ
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canManageBaseline && (
                <button
                  type="button"
                  onClick={() => {
                    setShowOtEditor((v) => !v);
                    setShowSubEditor(false);
                  }}
                  className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-semibold transition-colors ${
                    showOtEditor || totals.otShifts > 0
                      ? 'border-rose-300 bg-rose-50 text-rose-900 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/50 dark:text-rose-200'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                  }`}
                >
                  <span className="rounded bg-rose-600 px-1 py-0.5 font-mono text-[10px] font-bold leading-none text-white">
                    OT
                  </span>
                  <span>ระบุเวรเบิก OT ({totals.otShifts})</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setShowSubEditor((s) => !s);
                  setShowOtEditor(false);
                }}
                className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-semibold transition-colors ${
                  showSubEditor || needsReviewCount > 0
                    ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <ArrowRightLeft className="h-3.5 w-3.5" />
                <span>จัดการเหตุผลแทนเวร ({substitutionRows.length})</span>
                {needsReviewCount > 0 && (
                  <span className="rounded bg-amber-600 px-1.5 py-0.5 font-mono text-[10px] text-white">
                    {needsReviewCount} รอระบุ
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowOptionsPanel((s) => !s)}
                className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition-colors ${
                  showOptionsPanel
                    ? 'border-teal-600 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-950/60 dark:text-teal-200'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>ตั้งค่า & อัตราเบิก</span>
              </button>

              <button
                type="button"
                onClick={handleExportCsv}
                className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200"
              >
                <FileSpreadsheet className="h-4 w-4" />
                <span>ส่งออก Excel (.csv)</span>
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                disabled={totalPages === 0}
                className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
              >
                <Printer className="h-4 w-4 text-teal-700 dark:text-teal-400" />
                <span>พิมพ์ทำเบิก</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={isExportingPdf || totalPages === 0}
                className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-teal-700 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-600 dark:hover:bg-teal-500"
              >
                {isExportingPdf ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>กำลังสร้าง PDF...</span>
                  </>
                ) : (
                  <>
                    <FileDown className="h-4 w-4" />
                    <span>ดาวน์โหลด PDF ทำเบิก</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="ปิดหน้าต่าง"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Pre-Month Baseline Snapshot Status Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/90 px-4 py-2 text-xs sm:px-5 dark:border-slate-800 dark:bg-slate-900/70">
            <div className="flex items-center gap-2">
              {isLockedSnapshot ? (
                <>
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span className="text-slate-700 dark:text-slate-200">
                    <strong>ล็อกตารางเวรก่อนขึ้นจริงแล้ว:</strong> บันทึกเมื่อ {activeMonth.plannedLockedAt} โดย{' '}
                    {activeMonth.plannedLockedBy || 'ผู้จัดเวร/ผู้อนุมัติ'}
                  </span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
                  <span className="text-amber-900 dark:text-amber-200">
                    ยังไม่ได้กดล็อก "ฉบับก่อนขึ้นจริง" — ระบบกำลังเปรียบเทียบจากตารางย้อนรอย (ย้อนกลับ {reversedSwapCount} แลกเวร / {reversedEventCount} เหตุการณ์)
                  </span>
                </>
              )}
            </div>

            {canManageBaseline && (
              <button
                type="button"
                onClick={() => {
                  onLockPlannedSchedule();
                  setExportMessage(
                    'บันทึกตารางเวรปัจจุบันเป็น "ฉบับจัดแล้วเสร็จก่อนขึ้นจริง" เรียบร้อยแล้ว — การแก้ไข/แลกเวรหลังจากนี้จะถูกเปรียบเทียบและออกรายงานแทนเวรให้อัตโนมัติ'
                  );
                }}
                className="inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-md border border-teal-300 bg-teal-50 px-2.5 text-[11px] font-semibold text-teal-800 transition-colors hover:bg-teal-100 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-200"
              >
                <Lock className="h-3 w-3" />
                <span>
                  {isLockedSnapshot
                    ? 'อัปเดตฉบับก่อนขึ้นจริงเป็นตารางปัจจุบัน'
                    : 'ล็อกตารางปัจจุบันเป็นฉบับก่อนขึ้นจริง'}
                </span>
              </button>
            )}
          </div>

          {/* Section Toggles + Profession Filter */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2 sm:px-5 dark:border-slate-800 dark:bg-[#0F172A]">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={includeSummary}
                  onChange={(e) => setIncludeSummary(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-teal-600"
                />
                <span>1. สรุปยอดทำเบิกรายบุคคล</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={includePlannedMatrix}
                  onChange={(e) => setIncludePlannedMatrix(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-teal-600"
                />
                <span>2. ตารางเวรก่อนขึ้นจริง</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={includeActualMatrix}
                  onChange={(e) => setIncludeActualMatrix(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-teal-600"
                />
                <span>3. ตารางขึ้นเวรจริง</span>
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 font-medium text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={includeSubstitutions}
                  onChange={(e) => setIncludeSubstitutions(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-teal-600"
                />
                <span>4. รายงานใครขึ้นเวรแทนใคร ({substitutionRows.length})</span>
              </label>
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800">
              {(
                [
                  ['ALL', 'ทั้งหมด'],
                  ['RN', 'RN'],
                  ['MEDIC', 'Para/AEMT/EMT'],
                  ['NA', 'NA'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setProfessionScope(key)}
                  className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    professionScope === key
                      ? 'bg-white text-slate-900 shadow-2xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {/* Options & Reimbursement Rate Drawer */}
          {showOptionsPanel && (
            <div className="grid grid-cols-1 gap-3 border-b border-slate-200 bg-slate-50 px-4 py-3 sm:grid-cols-4 lg:grid-cols-9 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="lg:col-span-2">
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  ชื่อหน่วยงานบนหัวเอกสาร
                </label>
                <input
                  type="text"
                  value={reportUnitName}
                  onChange={(e) => setReportUnitName(e.target.value)}
                  className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  ผู้จัดทำเอกสารเบิก
                </label>
                <input
                  type="text"
                  value={preparerName}
                  onChange={(e) => setPreparerName(e.target.value)}
                  placeholder="ชื่อ/ตำแหน่ง"
                  className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  หัวหน้างาน ER
                </label>
                <input
                  type="text"
                  value={headNurseName}
                  onChange={(e) => setHeadNurseName(e.target.value)}
                  placeholder="ชื่อ/ตำแหน่ง"
                  className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  ผู้อนุมัติเบิกจ่าย
                </label>
                <input
                  type="text"
                  value={approverName}
                  onChange={(e) => setApproverName(e.target.value)}
                  placeholder="ชื่อ/ตำแหน่ง"
                  className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  ค่าเวรบ่าย (บ./กะ)
                </label>
                <input
                  type="number"
                  min={0}
                  value={rates.afternoonShiftRate}
                  onChange={(e) =>
                    setRates((prev) => ({ ...prev, afternoonShiftRate: Number(e.target.value) || 0 }))
                  }
                  className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  ค่าเวรดึก (บ./กะ)
                </label>
                <input
                  type="number"
                  min={0}
                  value={rates.nightShiftRate}
                  onChange={(e) =>
                    setRates((prev) => ({ ...prev, nightShiftRate: Number(e.target.value) || 0 }))
                  }
                  className="h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-rose-700 dark:text-rose-300">
                  อัตราเบิก OT (บ./เวร)
                </label>
                <input
                  type="number"
                  min={0}
                  value={rates.otShiftRate}
                  onChange={(e) =>
                    setRates((prev) => ({ ...prev, otShiftRate: Number(e.target.value) || 0 }))
                  }
                  className="h-8 w-full rounded-lg border border-rose-200 bg-white px-2.5 font-mono text-xs text-slate-900 dark:border-rose-800 dark:bg-slate-900 dark:text-slate-100"
                />
              </div>
              <div className="flex items-end">
                <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={includeAllowanceCols}
                    onChange={(e) => setIncludeAllowanceCols(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-teal-600"
                  />
                  <span>แสดงยอดเงิน (บ.)</span>
                </label>
              </div>
            </div>
          )}

          {/* Interactive OT Tagging Drawer */}
          {showOtEditor && canManageBaseline && (
            <div className="max-h-[44vh] overflow-y-auto border-b border-rose-200 bg-rose-50/45 px-4 py-3 sm:px-5 dark:border-rose-900/50 dark:bg-rose-950/20">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                    ระบุเวรเบิกเป็น OT (ค่าล่วงเวลา) — คลิกช่องเวรเพื่อเปิด/ปิดสถานะ OT
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    สำหรับเวรควบ (ชบ/ดบ/ดช) คลิกซ้ำเพื่อสลับ: ปกติ → กะเสริม OT → ทั้ง 2 กะ OT → ปกติ (รวมปัจจุบัน {totals.otShifts} เวร · {totals.otHours} ชม.)
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleBatchPresetOT('doubles')}
                    className="rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-200"
                  >
                    + มาร์กเวรควบเป็น OT
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBatchPresetOT('substitutions')}
                    className="rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-200"
                  >
                    + มาร์กเวรขึ้นแทน/เรียกเสริมเป็น OT
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBatchPresetOT('holidays')}
                    className="rounded-md border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-800 hover:bg-rose-50 dark:border-rose-800 dark:bg-slate-900 dark:text-rose-200"
                  >
                    + มาร์กเวรวันหยุดเป็น OT
                  </button>
                  <button
                    type="button"
                    onClick={() => handleBatchPresetOT('clear')}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300"
                  >
                    ล้าง OT
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-rose-200 bg-white dark:border-rose-900/60 dark:bg-slate-900">
                <table className="w-full border-collapse text-center text-[10px]">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-300">
                      <th className="sticky left-0 z-10 min-w-[140px] border-r border-slate-200 bg-slate-50 px-2 py-1.5 text-left font-semibold dark:border-slate-800 dark:bg-slate-950">
                        ชื่อ–นามสกุล
                      </th>
                      {dayColumns.map((dc) => (
                        <th
                          key={`ot-hd-${dc.day}`}
                          className={`min-w-[28px] border-r border-slate-200 py-1 font-mono dark:border-slate-800 ${
                            dc.weekend || dc.holiday ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300' : ''
                          }`}
                        >
                          {dc.day}
                        </th>
                      ))}
                      <th className="min-w-[46px] bg-rose-50 px-1.5 py-1 font-bold text-rose-800 dark:bg-rose-950/50 dark:text-rose-200">
                        OT
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summaryRows.map((r) => {
                      const rowSched = actualSchedule[r.member.id] || {};
                      return (
                        <tr
                          key={`ot-row-${r.member.id}`}
                          className="border-b border-slate-100 last:border-b-0 dark:border-slate-800"
                        >
                          <td className="sticky left-0 z-10 truncate border-r border-slate-200 bg-white px-2 py-1 text-left font-medium text-slate-900 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-100">
                            {r.shortName}
                          </td>
                          {dayColumns.map((dc) => {
                            const cell = rowSched[dc.day];
                            const working = getShiftsInCode(cell?.code);
                            const otTag = formatCellOTTag(cell);
                            const isFixedClerk = isFixedClerkWardStaff(r.member);
                            const canClick = working.length > 0 && !isFixedClerk;
                            return (
                              <td
                                key={`ot-c-${r.member.id}-${dc.day}`}
                                className="border-r border-slate-100 p-0.5 dark:border-slate-800"
                              >
                                {canClick ? (
                                  <button
                                    type="button"
                                    onClick={() => handleToggleCellOTInDrawer(r.member.id, dc.day)}
                                    title={`${r.shortName} วันที่ ${dc.day}: ${cell?.code}${otTag ? ` (${otTag})` : ' (ปกติ)'}`}
                                    className={`flex h-6 w-full flex-col items-center justify-center rounded font-mono text-[9px] font-bold transition-colors ${
                                      otTag
                                        ? 'bg-rose-600 text-white hover:bg-rose-700'
                                        : 'bg-slate-100 text-slate-700 hover:bg-rose-100 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-rose-950/60'
                                    }`}
                                  >
                                    <span>{cell?.code}</span>
                                    {otTag && <span className="text-[7px] leading-none">{otTag}</span>}
                                  </button>
                                ) : (
                                  <span className="text-[9px] text-slate-300 dark:text-slate-700">
                                    {cell?.code || '·'}
                                  </span>
                                )}
                              </td>
                            );
                          })}
                          <td className="bg-rose-50/60 px-1.5 py-1 font-mono font-bold text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                            {r.actual.otShifts}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Interactive Substitution / Reason Management Drawer */}
          {showSubEditor && (
            <div className="max-h-[42vh] overflow-y-auto border-b border-amber-200 bg-amber-50/50 px-4 py-3 sm:px-5 dark:border-amber-900/50 dark:bg-amber-950/20">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                  จัดการบันทึกใครขึ้นเวรแทนใคร &amp; ระบุเหตุผลประกอบการทำเบิก
                </h3>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  ระบบดึงรายการแลกเวร + ลาฉุกเฉิน + จุดต่างจากฉบับก่อนขึ้นจริงให้อัตโนมัติ และเพิ่ม/ยืนยันเหตุผลได้ที่นี่
                </span>
              </div>

              {canManageBaseline && (
                <form
                  onSubmit={handleAddSubstitutionEntry}
                  className="mb-3 grid grid-cols-1 gap-2 rounded-xl border border-amber-200 bg-white p-2.5 sm:grid-cols-12 dark:border-amber-900/60 dark:bg-slate-900"
                >
                  <select
                    value={subDay}
                    onChange={(e) => setSubDay(Number(e.target.value))}
                    aria-label="วันที่"
                    className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-900 sm:col-span-1 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {dayColumns.map((dc) => (
                      <option key={dc.day} value={dc.day}>
                        วันที่ {dc.day}
                      </option>
                    ))}
                  </select>
                  <select
                    value={subShift}
                    onChange={(e) => setSubShift(e.target.value as 'ด' | 'ช' | 'บ')}
                    aria-label="เวร"
                    className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-900 sm:col-span-1 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value="ช">เวร ช</option>
                    <option value="บ">เวร บ</option>
                    <option value="ด">เวร ด</option>
                  </select>
                  <select
                    value={subOrigId}
                    onChange={(e) => setSubOrigId(e.target.value)}
                    aria-label="ผู้มีชื่อเดิม"
                    className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-900 sm:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {activeStaff.map((s) => (
                      <option key={`orig-${s.id}`} value={s.id}>
                        เดิม: {formatStaffShortName(s)}
                      </option>
                    ))}
                  </select>
                  <select
                    value={subRepId}
                    onChange={(e) => setSubRepId(e.target.value)}
                    aria-label="ผู้ขึ้นเวรแทน"
                    className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-900 sm:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    {activeStaff.map((s) => (
                      <option key={`rep-${s.id}`} value={s.id}>
                        แทน: {formatStaffShortName(s)}
                      </option>
                    ))}
                  </select>
                  <select
                    value={subType}
                    onChange={(e) => setSubType(e.target.value as SubstitutionChangeType)}
                    aria-label="ประเภท"
                    className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs text-slate-900 sm:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value="sudden_leave">ลาป่วย/ลากะทันหัน</option>
                    <option value="swap">แลกเวร (Swap)</option>
                    <option value="unplanned_duty">ภารกิจ/อบรม/วิทยากร</option>
                    <option value="call_in">เรียกเสริมอัตรากำลัง</option>
                    <option value="manual_edit">ปรับเวรระหว่างเดือน</option>
                  </select>
                  <input
                    type="text"
                    required
                    value={subReason}
                    onChange={(e) => setSubReason(e.target.value)}
                    placeholder="ระบุเหตุผลประกอบการทำเบิก..."
                    className="h-8 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 sm:col-span-3 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  />
                  <button
                    type="submit"
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-lg bg-teal-700 px-3 text-xs font-semibold text-white hover:bg-teal-800 sm:col-span-1"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>เพิ่ม</span>
                  </button>
                </form>
              )}

              {substitutionRows.length > 0 && (
                <div className="space-y-1.5">
                  {substitutionRows.map((row) => (
                    <div
                      key={`edit-sub-${row.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-mono font-bold text-slate-900 dark:text-white">
                          วันที่ {row.day} (เวร {row.shiftLabel})
                        </span>
                        <span className="mx-1.5 text-slate-400">·</span>
                        <span className="text-slate-700 dark:text-slate-200">
                          {row.originalStaffName}
                        </span>
                        <span className="mx-1.5 text-teal-700 dark:text-teal-400">→</span>
                        <span className="font-semibold text-teal-800 dark:text-teal-300">
                          {row.replacementStaffName}
                        </span>
                        <span className="mx-1.5 text-slate-400">·</span>
                        <span className="text-slate-600 dark:text-slate-300">
                          เหตุผล: {row.reason}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        {row.source === 'auto_diff' && canManageBaseline && (
                          <button
                            type="button"
                            onClick={() => handlePromoteDiffToSaved(row)}
                            className="rounded-md bg-amber-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                          >
                            ยืนยันลงรายงาน
                          </button>
                        )}
                        {row.source === 'manual' && canManageBaseline && (
                          <button
                            type="button"
                            onClick={() => handleDeleteSavedSubstitution(row.id)}
                            title="ลบบันทึกนี้"
                            className="rounded p-1 text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {exportMessage && (
            <div className="flex items-center justify-between border-b border-teal-200 bg-teal-50 px-5 py-2 text-xs text-teal-900 dark:border-teal-900/60 dark:bg-teal-950/50 dark:text-teal-200">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-4 w-4 text-teal-600 dark:text-teal-400" />
                {exportMessage}
              </span>
              <button
                type="button"
                onClick={() => setExportMessage(null)}
                className="underline opacity-80 hover:opacity-100"
              >
                ปิด
              </button>
            </div>
          )}

          {/* A4 Landscape Preview Desk */}
          <div className="roster-scroll flex-1 overflow-auto bg-slate-200/80 p-4 sm:p-5 dark:bg-slate-950">
            {totalPages === 0 ? (
              <div className="mx-auto max-w-md rounded-xl border border-slate-300 bg-white p-8 text-center text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300">
                กรุณาเลือกอย่างน้อย 1 ส่วนประกอบรายงานเพื่อแสดงตัวอย่างเอกสารทำเบิก
              </div>
            ) : (
              <div ref={previewPagesRef} className="mx-auto flex w-[1122px] flex-col gap-6">
                {renderPages(false)}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Native Browser Print Portal */}
      {typeof document !== 'undefined' &&
        totalPages > 0 &&
        createPortal(
          <div className="pdf-print-portal hidden print:block">{renderPages(true)}</div>,
          document.body
        )}
    </>
  );
};
