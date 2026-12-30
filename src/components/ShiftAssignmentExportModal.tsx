import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ClipboardList,
  FileDown,
  FileSpreadsheet,
  Loader2,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import type {
  ERZoneId,
  MonthRecord,
  SecondaryDuty,
  UnitWorkspace,
} from '../types/staffing';
import {
  getDaysInMonth,
  SHIFT_TIME_DEFINITIONS,
  THAI_MONTHS,
  THAI_MONTHS_SHORT,
} from '../utils/optimizer';
import {
  buildMonthlyAssignmentOverview,
  buildShiftAssignmentCsv,
  buildShiftAssignmentSheet,
  downloadShiftAssignmentCsv,
  ER_ZONE_MAP,
  ER_ZONE_META,
  type ShiftAssignmentOverrides,
  type ShiftAssignmentSheetData,
  type ShiftKey,
} from '../utils/shiftAssignmentExport';

interface ShiftAssignmentExportModalProps {
  activeUnit: UnitWorkspace;
  activeMonth: MonthRecord;
  initialDay?: number;
  initialShift?: ShiftKey;
  initialZoneOverrides?: Record<string, ERZoneId>;
  canEditAssignments?: boolean;
  onClose: () => void;
}

type ExportScope = 'day_all_shifts' | 'single_shift' | 'month_overview';

const STORAGE_KEY = 'nurseai_shift_assignment_overrides_v1';

function loadSavedOverrides(): Record<string, ShiftAssignmentOverrides> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ShiftAssignmentOverrides>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveOverridesToStorage(next: Record<string, ShiftAssignmentOverrides>): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
}

function chunkArray<T>(items: T[], firstSize: number, nextSize: number): T[][] {
  if (items.length === 0) return [[]];
  const chunks: T[][] = [];
  chunks.push(items.slice(0, firstSize));
  let idx = firstSize;
  while (idx < items.length) {
    chunks.push(items.slice(idx, idx + nextSize));
    idx += nextSize;
  }
  return chunks;
}

export const ShiftAssignmentExportModal: React.FC<ShiftAssignmentExportModalProps> = ({
  activeUnit,
  activeMonth,
  initialDay = 14,
  initialShift = 'ช',
  initialZoneOverrides,
  canEditAssignments = true,
  onClose,
}) => {
  const previewPagesRef = useRef<HTMLDivElement | null>(null);
  const daysInMonth = getDaysInMonth(activeMonth.yearBE, activeMonth.monthIndex);
  const monthName = THAI_MONTHS[activeMonth.monthIndex];

  const [selectedDay, setSelectedDay] = useState<number>(() =>
    Math.min(Math.max(1, initialDay), daysInMonth)
  );
  const [selectedShift, setSelectedShift] = useState<ShiftKey>(initialShift);
  const [exportScope, setExportScope] = useState<ExportScope>('day_all_shifts');
  const [showEditorDrawer, setShowEditorDrawer] = useState(false);
  const [showOptionsDrawer, setShowOptionsDrawer] = useState(false);

  const [reportUnitName, setReportUnitName] = useState(activeUnit.name);
  const [assignerName, setAssignerName] = useState('');
  const [headNurseName, setHeadNurseName] = useState(activeMonth.approval?.approvedBy || '');

  const [overridesMap, setOverridesMap] = useState<Record<string, ShiftAssignmentOverrides>>(() => {
    const saved = loadSavedOverrides();
    if (initialZoneOverrides && Object.keys(initialZoneOverrides).length > 0) {
      const k = `${activeUnit.id}__${activeMonth.key}__${Math.min(Math.max(1, initialDay), daysInMonth)}__${initialShift}`;
      return {
        ...saved,
        [k]: {
          ...saved[k],
          zoneByStaffId: {
            ...(saved[k]?.zoneByStaffId || {}),
            ...initialZoneOverrides,
          },
        },
      };
    }
    return saved;
  });

  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [exportMessage, setExportMessage] = useState<string | null>(null);

  const currentOverrideKey = `${activeUnit.id}__${activeMonth.key}__${selectedDay}__${selectedShift}`;
  const activeShiftsToRender: ShiftKey[] =
    exportScope === 'single_shift' ? [selectedShift] : ['ด', 'ช', 'บ'];

  const shiftSheets: ShiftAssignmentSheetData[] = useMemo(() => {
    if (exportScope === 'month_overview') return [];
    return activeShiftsToRender.map((sh) => {
      const ovKey = `${activeUnit.id}__${activeMonth.key}__${selectedDay}__${sh}`;
      return buildShiftAssignmentSheet({
        unit: activeUnit,
        month: activeMonth,
        day: selectedDay,
        shift: sh,
        overrides: overridesMap[ovKey],
      });
    });
  }, [exportScope, activeShiftsToRender, activeUnit, activeMonth, selectedDay, overridesMap]);

  const editableShiftSheet: ShiftAssignmentSheetData = useMemo(() => {
    return buildShiftAssignmentSheet({
      unit: activeUnit,
      month: activeMonth,
      day: selectedDay,
      shift: selectedShift,
      overrides: overridesMap[currentOverrideKey],
    });
  }, [activeUnit, activeMonth, selectedDay, selectedShift, overridesMap, currentOverrideKey]);

  const monthlyOverviewRows = useMemo(() => {
    if (exportScope !== 'month_overview') return [];
    return buildMonthlyAssignmentOverview(activeUnit, activeMonth, overridesMap);
  }, [exportScope, activeUnit, activeMonth, overridesMap]);

  const monthlyOverviewPages = useMemo(
    () => (exportScope === 'month_overview' ? chunkArray(monthlyOverviewRows, 16, 17) : []),
    [exportScope, monthlyOverviewRows]
  );

  // Paginate each shift sheet cleanly (15 rows on page 1, 18 on overflow pages)
  const paginatedShiftPages = useMemo(() => {
    const pages: Array<{
      sheet: ShiftAssignmentSheetData;
      chunk: ShiftAssignmentSheetData['rows'];
      rowOffset: number;
      isFirstPageOfShift: boolean;
      isLastPageOfShift: boolean;
    }> = [];

    for (const sheet of shiftSheets) {
      const chunks = chunkArray(sheet.rows, 14, 18);
      let offset = 0;
      chunks.forEach((chunk, idx) => {
        pages.push({
          sheet,
          chunk,
          rowOffset: offset,
          isFirstPageOfShift: idx === 0,
          isLastPageOfShift: idx === chunks.length - 1,
        });
        offset += chunk.length;
      });
    }
    return pages;
  }, [shiftSheets]);

  const totalPages =
    exportScope === 'month_overview' ? monthlyOverviewPages.length : paginatedShiftPages.length;

  const printedTimestamp = useMemo(() => {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    return `${now.getDate()} ${THAI_MONTHS_SHORT[now.getMonth()]} ${now.getFullYear() + 543} · ${hh}:${mm} น.`;
  }, []);

  const updateCurrentShiftOverride = (
    updater: (prev: ShiftAssignmentOverrides) => ShiftAssignmentOverrides
  ) => {
    setOverridesMap((prev) => {
      const existing = prev[currentOverrideKey] || {};
      const nextMap = {
        ...prev,
        [currentOverrideKey]: updater(existing),
      };
      saveOverridesToStorage(nextMap);
      return nextMap;
    });
  };

  const handleResetCurrentShiftOverride = () => {
    setOverridesMap((prev) => {
      const nextMap = { ...prev };
      delete nextMap[currentOverrideKey];
      saveOverridesToStorage(nextMap);
      return nextMap;
    });
    setExportMessage(`รีเซ็ตการมอบหมายงานเวร${SHIFT_TIME_DEFINITIONS[selectedShift].shortName} วันที่ ${selectedDay} กลับตามตารางหลักแล้ว`);
  };

  const handleDownloadCsv = () => {
    const csv = buildShiftAssignmentCsv({
      unitName: reportUnitName,
      month: activeMonth,
      sheets: shiftSheets,
      monthlyOverview: monthlyOverviewRows,
      mode: exportScope === 'month_overview' ? 'monthly_overview' : 'shift_sheets',
    });

    const scopeSuffix =
      exportScope === 'month_overview'
        ? 'สรุปรายวันทั้งเดือน'
        : exportScope === 'single_shift'
        ? `วันที่${selectedDay}_เวร${SHIFT_TIME_DEFINITIONS[selectedShift].shortName}`
        : `วันที่${selectedDay}_ครบ3เวร`;

    const filename = `ใบมอบหมายงานรายเวร_${reportUnitName}_${scopeSuffix}_${monthName}_${activeMonth.yearBE}.csv`.replace(
      /\s+/g,
      '_'
    );
    downloadShiftAssignmentCsv(filename, csv);
    setExportMessage('ดาวน์โหลดไฟล์ Excel (.csv) แสดงการมอบหมายงานรายเวรเรียบร้อยแล้ว');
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
        previewPagesRef.current.querySelectorAll<HTMLElement>('[data-assign-page]')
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

      const scopeSuffix =
        exportScope === 'month_overview'
          ? 'ทั้งเดือน'
          : exportScope === 'single_shift'
          ? `วันที่${selectedDay}_เวร${SHIFT_TIME_DEFINITIONS[selectedShift].shortName}`
          : `วันที่${selectedDay}_3เวร`;

      const filename = `ใบมอบหมายงานรายเวร_${reportUnitName}_${scopeSuffix}_${monthName}_${activeMonth.yearBE}.pdf`.replace(
        /\s+/g,
        '_'
      );
      pdf.save(filename);
      setExportMessage(`ดาวน์โหลด PDF ใบมอบหมายงานรายเวร (${pageNodes.length} หน้า A4 แนวนอน) เรียบร้อยแล้ว`);
    } catch (err) {
      console.error('Shift assignment PDF export error:', err);
      setExportMessage('ไม่สามารถสร้างไฟล์ PDF ได้ กรุณาลองกดปุ่ม "พิมพ์ / Save PDF"');
    } finally {
      setIsExportingPdf(false);
    }
  };

  const renderSignatures = (sheetInChargeName?: string) => (
    <div className="mt-2.5 border-t border-[#cbd5e1] pt-2">
      <div className="grid grid-cols-3 gap-8 text-center text-[9.5px] text-[#334155]">
        <div>
          <div className="mb-4 text-[#64748b]">หัวหน้าเวร / ผู้มอบหมายงานประจำเวร</div>
          <div className="mx-auto w-52 border-b border-dotted border-[#64748b] pb-0.5 font-medium text-[#0f172a]">
            {assignerName.trim() || sheetInChargeName || '\u00A0'}
          </div>
          <div className="mt-0.5 text-[8.5px] text-[#64748b]">(ลงชื่อ / วัน–เวลาส่งมอบเวร)</div>
        </div>
        <div>
          <div className="mb-4 text-[#64748b]">ผู้รับมอบหมายงานเวรถัดไป (รับเวร)</div>
          <div className="mx-auto w-52 border-b border-dotted border-[#64748b] pb-0.5 font-medium text-[#0f172a]">
            {'\u00A0'}
          </div>
          <div className="mt-0.5 text-[8.5px] text-[#64748b]">(ลงชื่อ / วัน–เวลารับเวร)</div>
        </div>
        <div>
          <div className="mb-4 text-[#64748b]">หัวหน้างานอุบัติเหตุและฉุกเฉิน (รับทราบ)</div>
          <div className="mx-auto w-52 border-b border-dotted border-[#64748b] pb-0.5 font-medium text-[#0f172a]">
            {headNurseName.trim() || '\u00A0'}
          </div>
          <div className="mt-0.5 text-[8.5px] text-[#64748b]">(ลงชื่อ / ตำแหน่ง / วันที่)</div>
        </div>
      </div>
    </div>
  );

  const renderPages = (forPrint = false) => {
    if (exportScope === 'month_overview') {
      const startOffsets: number[] = [];
      monthlyOverviewPages.reduce((acc, chunk) => {
        startOffsets.push(acc);
        return acc + chunk.length;
      }, 0);

      return monthlyOverviewPages.map((chunk, pageIdx) => {
        const isLast = pageIdx === monthlyOverviewPages.length - 1;
        return (
          <section
            key={`assign-month-${pageIdx}`}
            data-assign-page={!forPrint ? `month-${pageIdx}` : undefined}
            className="pdf-a4-page relative flex flex-col justify-between bg-white text-[#0f172a] shadow-lg"
            style={forPrint ? undefined : { width: '1122px', height: '794px', padding: '20px 24px' }}
          >
            <div>
              <header className="flex items-start justify-between border-b-2 border-[#0f766e] pb-2">
                <div>
                  <div className="text-[10px] font-semibold text-[#0f766e]">
                    โรงพยาบาลบุรีรัมย์ · กลุ่มภารกิจด้านการพยาบาล · หน่วยงาน{reportUnitName}
                  </div>
                  <h1 className="mt-0.5 text-[15.5px] font-bold text-[#0f172a]">
                    ตารางสรุปการมอบหมายหัวหน้าเวรและหน้าที่ปฏิบัติการเฉพาะทางรายวัน (EMS / 1669 / RG / SV)
                  </h1>
                  <div className="mt-0.5 text-[10px] text-[#475569]">
                    ประจำเดือน <span className="font-semibold text-[#0f172a]">{monthName} พ.ศ. {activeMonth.yearBE}</span> ({daysInMonth} วัน)
                  </div>
                </div>
                <div className="text-right text-[10px] text-[#475569]">
                  <div className="font-semibold text-[#0f172a]">
                    หน้า {pageIdx + 1} / {totalPages}
                  </div>
                  <div>พิมพ์เมื่อ: {printedTimestamp}</div>
                </div>
              </header>

              <div className="mt-2.5 overflow-hidden rounded border border-[#94a3b8]">
                <table className="w-full border-collapse text-left text-[8.5px]">
                  <thead>
                    <tr className="border-b border-[#94a3b8] bg-[#f1f5f9] text-[#1e293b]">
                      <th className="w-12 border-r border-[#cbd5e1] px-1.5 py-1.5 text-center">วันที่</th>
                      <th className="w-[30%] border-r border-[#94a3b8] bg-[#eff6ff] px-2 py-1.5 text-[#1e3a8a]">
                        เวรดึก (00:00–08:00 น.) · หัวหน้าเวร / หน้าที่หลัก
                      </th>
                      <th className="w-[31%] border-r border-[#94a3b8] bg-[#fffbeb] px-2 py-1.5 text-[#78350f]">
                        เวรเช้า (08:00–16:00 น.) · หัวหน้าเวร / หน้าที่หลัก
                      </th>
                      <th className="w-[31%] bg-[#fff7ed] px-2 py-1.5 text-[#9a3412]">
                        เวรบ่าย (16:00–24:00 น.) · หัวหน้าเวร / หน้าที่หลัก
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {chunk.map((row) => (
                      <tr
                        key={`mo-day-${row.day}`}
                        className={`border-b border-[#e2e8f0] last:border-b-0 ${
                          row.holidayName || row.weekdayShort === 'ส' || row.weekdayShort === 'อา'
                            ? 'bg-[#fff1f2]/40'
                            : 'odd:bg-white even:bg-[#f8fafc]/50'
                        }`}
                      >
                        <td className="border-r border-[#cbd5e1] px-1.5 py-1 text-center font-mono">
                          <div className="font-bold text-[#0f172a]">
                            {row.day} {row.weekdayShort}
                          </div>
                          {row.holidayName && (
                            <div className="truncate text-[7px] text-[#be123c]">{row.holidayName}</div>
                          )}
                        </td>
                        {(['ด', 'ช', 'บ'] as ShiftKey[]).map((sh, sIdx) => {
                          const s = row.shifts[sh];
                          const dutiesParts: string[] = [];
                          if (s.ems.length > 0) dutiesParts.push(`EMS: ${s.ems.join(', ')}`);
                          if (s.c1669.length > 0) dutiesParts.push(`1669: ${s.c1669.join(', ')}`);
                          if (s.rg.length > 0) dutiesParts.push(`RG: ${s.rg.join(', ')}`);
                          if (s.sv.length > 0) dutiesParts.push(`SV: ${s.sv.join(', ')}`);
                          return (
                            <td
                              key={`mo-${row.day}-${sh}`}
                              className={`px-2 py-1 align-top ${
                                sIdx < 2 ? 'border-r border-[#cbd5e1]' : ''
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1">
                                <span className="font-semibold text-[#0f172a]">
                                  หน.เวร: {s.inCharge}
                                </span>
                                <span className="font-mono text-[8px] text-[#475569]">
                                  ({s.rn}/{s.medic}/{s.na})
                                </span>
                              </div>
                              <div className="mt-0.5 truncate text-[8px] text-[#475569]">
                                {dutiesParts.length > 0 ? dutiesParts.join(' · ') : 'ปฏิบัติงานประจำโซน'}
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {isLast ? (
              renderSignatures()
            ) : (
              <div className="mt-2 flex items-center justify-between border-t border-[#e2e8f0] pt-1.5 text-[8.5px] text-[#64748b]">
                <span>ระบบบริหารจัดการอัตรากำลังและมอบหมายงานรายเวร NurseAI-ER โรงพยาบาลบุรีรัมย์</span>
                <span>รูปแบบ (RN / Medic / NA) แสดงจำนวนบุคลากรขึ้นปฏิบัติงานจริงในแต่ละเวร</span>
              </div>
            )}
          </section>
        );
      });
    }

    return paginatedShiftPages.map((page, pageIdx) => {
      const { sheet, chunk, rowOffset, isFirstPageOfShift, isLastPageOfShift } = page;
      const shiftThemeBorder =
        sheet.shift === 'ด'
          ? 'border-[#1d4ed8]'
          : sheet.shift === 'ช'
          ? 'border-[#d97706]'
          : 'border-[#ea580c]';

      const shiftBadgeBg =
        sheet.shift === 'ด'
          ? 'bg-[#eff6ff] text-[#1e3a8a] border-[#bfdbfe]'
          : sheet.shift === 'ช'
          ? 'bg-[#fffbeb] text-[#78350f] border-[#fde68a]'
          : 'bg-[#fff7ed] text-[#9a3412] border-[#fed7aa]';

      return (
        <section
          key={`assign-${sheet.shift}-${pageIdx}`}
          data-assign-page={!forPrint ? `shift-${sheet.shift}-${pageIdx}` : undefined}
          className="pdf-a4-page relative flex flex-col justify-between bg-white text-[#0f172a] shadow-lg"
          style={forPrint ? undefined : { width: '1122px', height: '794px', padding: '20px 24px' }}
        >
          <div>
            {/* Document Header */}
            <header className={`flex items-start justify-between border-b-2 pb-2 ${shiftThemeBorder}`}>
              <div>
                <div className="text-[10px] font-semibold text-[#0f766e]">
                  โรงพยาบาลบุรีรัมย์ · กลุ่มภารกิจด้านการพยาบาล · หน่วยงาน{reportUnitName}
                </div>
                <div className="mt-0.5 flex items-center gap-2.5">
                  <h1 className="text-[16px] font-bold text-[#0f172a]">
                    ใบมอบหมายงานการพยาบาลและปฏิบัติการรายเวร
                  </h1>
                  <span
                    className={`rounded border px-2 py-0.5 text-[10.5px] font-bold ${shiftBadgeBg}`}
                  >
                    {sheet.shiftName} ({sheet.timeRange})
                  </span>
                </div>
                <div className="mt-0.5 text-[10.5px] text-[#475569]">
                  วัน{sheet.weekdayShort}ที่{' '}
                  <span className="font-semibold text-[#0f172a]">
                    {sheet.day} {monthName} พ.ศ. {activeMonth.yearBE}
                  </span>
                  {sheet.holidayName ? ` · วันหยุด: ${sheet.holidayName}` : ''} · หัวหน้าเวร:{' '}
                  <span className="font-semibold text-[#0f172a]">{sheet.inChargeName}</span>
                </div>
              </div>
              <div className="text-right text-[10px] text-[#475569]">
                <div className="font-semibold text-[#0f172a]">
                  หน้า {pageIdx + 1} / {totalPages}
                </div>
                <div className="font-mono text-[#0f766e]">
                  รวมกำลังพล {sheet.counts.total} คน (RN {sheet.counts.rn} · Medic {sheet.counts.medic} · NA {sheet.counts.na})
                </div>
                <div>พิมพ์เมื่อ: {printedTimestamp}</div>
              </div>
            </header>

            {/* Zone & Special Team Allocation Overview on First Page of Each Shift */}
            {isFirstPageOfShift && (
              <div className="mt-2 grid grid-cols-5 gap-2">
                {ER_ZONE_META.map((zone) => {
                  const zMembers = sheet.zoneMembers[zone.id] || [];
                  return (
                    <div
                      key={`${sheet.shift}-z-${zone.id}`}
                      className="rounded border border-[#cbd5e1] bg-[#f8fafc] px-2 py-1.5"
                    >
                      <div className="flex items-center justify-between gap-1 text-[9.5px] font-bold text-[#0f172a]">
                        <span className="flex items-center gap-1 truncate">
                          <span
                            className="inline-block h-2 w-2 shrink-0 rounded-full"
                            style={{ backgroundColor: zone.dotColorHex }}
                          />
                          {zone.shortTitle}
                        </span>
                        <span className="font-mono text-[#0f766e]">{zMembers.length}</span>
                      </div>
                      <div className="mt-0.5 line-clamp-2 text-[8.5px] leading-snug text-[#475569]">
                        {zMembers.length > 0
                          ? zMembers.map((m) => m.shortName).join(', ')
                          : '— ยังไม่มีผู้รับผิดชอบ —'}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Special Duty Summary Strip */}
            {isFirstPageOfShift && (
              <div className="mt-1.5 grid grid-cols-4 gap-2 rounded border border-[#cbd5e1] bg-[#f1f5f9]/70 px-2.5 py-1.5 text-[9px]">
                <div>
                  <span className="font-bold text-[#1e40af]">EMS ({sheet.counts.ems}): </span>
                  <span className="text-[#334155]">
                    {sheet.dutyMembers.EMS.map((m) => m.shortName).join(', ') || '—'}
                  </span>
                </div>
                <div>
                  <span className="font-bold text-[#0f766e]">1669 ({sheet.counts.c1669}): </span>
                  <span className="text-[#334155]">
                    {sheet.dutyMembers['1669'].map((m) => m.shortName).join(', ') || '—'}
                  </span>
                </div>
                <div>
                  <span className="font-bold text-[#7c2d12]">Registry RG ({sheet.counts.rg}): </span>
                  <span className="text-[#334155]">
                    {sheet.dutyMembers.RG.map((m) => m.shortName).join(', ') || '—'}
                  </span>
                </div>
                <div>
                  <span className="font-bold text-[#475569]">Service SV ({sheet.counts.sv}): </span>
                  <span className="text-[#334155]">
                    {sheet.dutyMembers.SV.map((m) => m.shortName).join(', ') || '—'}
                  </span>
                </div>
              </div>
            )}

            {/* Staff Assignment Table */}
            <div className="mt-2 overflow-hidden rounded border border-[#94a3b8]">
              <table className="w-full border-collapse text-left text-[9.5px]">
                <thead>
                  <tr className="border-b border-[#94a3b8] bg-[#f1f5f9] text-[#1e293b]">
                    <th className="w-7 border-r border-[#cbd5e1] px-1 py-1.5 text-center">#</th>
                    <th className="w-44 border-r border-[#cbd5e1] px-2 py-1.5">ชื่อ–นามสกุล</th>
                    <th className="w-28 border-r border-[#cbd5e1] px-1.5 py-1.5">วิชาชีพ / สมรรถนะ</th>
                    <th className="w-24 border-r border-[#cbd5e1] px-1.5 py-1.5 text-center">บทบาทในเวร</th>
                    <th className="w-36 border-r border-[#cbd5e1] px-2 py-1.5">โซนรับผิดชอบ ER</th>
                    <th className="w-24 border-r border-[#cbd5e1] px-1.5 py-1.5 text-center">หน้าที่เสริม</th>
                    <th className="w-32 border-r border-[#cbd5e1] px-1.5 py-1.5">ทักษะสำคัญ</th>
                    <th className="border-r border-[#cbd5e1] px-2 py-1.5">งานมอบหมายเพิ่มเติม / หมายเหตุ</th>
                    <th className="w-24 px-1.5 py-1.5 text-center">ลงชื่อรับทราบ</th>
                  </tr>
                </thead>
                <tbody>
                  {chunk.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="px-4 py-8 text-center text-[11px] text-[#64748b]">
                        ยังไม่มีบุคลากรที่ถูกจัดขึ้นเวรใน{sheet.shiftName} วันที่ {sheet.day} {monthName} {activeMonth.yearBE}
                      </td>
                    </tr>
                  ) : (
                    chunk.map((r, i) => {
                      const zMeta = ER_ZONE_MAP[r.zoneId];
                      return (
                        <tr
                          key={`${sheet.shift}-row-${r.member.id}`}
                          className="border-b border-[#e2e8f0] last:border-b-0 odd:bg-white even:bg-[#f8fafc]/60"
                        >
                          <td className="border-r border-[#cbd5e1] px-1 py-1.5 text-center font-mono text-[#64748b]">
                            {rowOffset + i + 1}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-2 py-1.5 font-semibold text-[#0f172a]">
                            {r.fullName}
                            {r.isDouble && (
                              <span className="ml-1 font-mono text-[8px] font-bold text-[#b91c1c]">
                                ({r.shiftCode})
                              </span>
                            )}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1.5 py-1.5 text-[8.5px] text-[#334155]">
                            <div className="font-semibold text-[#0f172a]">{r.roleLabel}</div>
                            <div className="text-[#64748b]">{r.competencyLabel}</div>
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1.5 py-1.5 text-center text-[9px]">
                            {r.isInCharge ? (
                              <span className="inline-block rounded bg-[#0f766e] px-1.5 py-0.5 font-bold text-white">
                                หัวหน้าเวร
                              </span>
                            ) : r.isDouble ? (
                              <span className="font-semibold text-[#b45309]">ปฏิบัติการ (ควบ)</span>
                            ) : (
                              <span className="text-[#475569]">ปฏิบัติการ</span>
                            )}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-2 py-1.5 text-[9px]">
                            <span
                              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold"
                              style={{
                                backgroundColor: zMeta.badgeBgHex,
                                color: zMeta.badgeTextHex,
                              }}
                            >
                              <span
                                className="inline-block h-1.5 w-1.5 rounded-full"
                                style={{ backgroundColor: zMeta.dotColorHex }}
                              />
                              {zMeta.shortTitle}
                            </span>
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1.5 py-1.5 text-center font-mono text-[9px] font-bold">
                            {r.duty ? (
                              <span className="rounded border border-[#94a3b8] bg-[#f8fafc] px-1.5 py-0.5 text-[#0f172a]">
                                {r.duty}
                              </span>
                            ) : (
                              <span className="text-[#94a3b8]">—</span>
                            )}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-1.5 py-1.5 text-[8.5px] text-[#475569]">
                            {r.keySkills || '—'}
                          </td>
                          <td className="border-r border-[#cbd5e1] px-2 py-1.5 text-[8.5px] text-[#0f172a]">
                            {r.taskNote || '—'}
                          </td>
                          <td className="px-2 py-1.5 text-center text-[#94a3b8]">
                            <div className="mx-auto mt-2 w-16 border-b border-dotted border-[#94a3b8]" />
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Handover Briefing & Absences Note on Last Page of Each Shift */}
            {isLastPageOfShift && (
              <div className="mt-2 grid grid-cols-12 gap-2 text-[9px]">
                <div className="col-span-7 rounded border border-[#cbd5e1] bg-[#f8fafc] px-2.5 py-1.5">
                  <div className="font-bold text-[#0f172a]">
                    ข้อสั่งการ / จุดเน้นส่งต่อประจำเวร ({sheet.shiftName}):
                  </div>
                  <div className="mt-0.5 text-[#334155]">
                    {sheet.briefingNote.trim() ||
                      `ตรวจสอบความพร้อมรถ Emergency & Resuscitation · ตรวจสอบสิทธิ์ ACLS ประจำโซนวิกฤต (${sheet.counts.aclsCount} คน) · ประสานงานส่งต่อผู้ป่วยและทีม EMS/1669 ตามมาตรฐาน ER`}
                  </div>
                </div>
                <div className="col-span-5 rounded border border-[#cbd5e1] bg-[#f8fafc] px-2.5 py-1.5">
                  <div className="font-bold text-[#0f172a]">
                    บุคลากรลา / อบรม / ภารกิจนอกแผนกวันนี้ ({sheet.absencesAndSpecials.length}):
                  </div>
                  <div className="mt-0.5 text-[#475569]">
                    {sheet.absencesAndSpecials.length > 0
                      ? sheet.absencesAndSpecials
                          .map((a) => `${a.shortName} (${a.label})`)
                          .join(' · ')
                      : 'ไม่มีบุคลากรลาหรือปฏิบัติภารกิจนอกหน่วย'}
                  </div>
                </div>
              </div>
            )}
          </div>

          {isLastPageOfShift ? (
            renderSignatures(sheet.inChargeName)
          ) : (
            <div className="mt-2 flex items-center justify-between border-t border-[#e2e8f0] pt-1.5 text-[8.5px] text-[#64748b]">
              <span>ใบมอบหมายงานรายเวร · แผนกอุบัติเหตุและฉุกเฉิน โรงพยาบาลบุรีรัมย์</span>
              <span>มีต่อหน้าถัดไป...</span>
            </div>
          )}
        </section>
      );
    });
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-3 backdrop-blur-[1px] sm:p-5 print:hidden"
        onClick={onClose}
      >
        <div
          className="flex h-[94vh] w-full max-w-[1280px] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0B1120]"
          onClick={(e) => e.stopPropagation()}
        >
          {/* Modal Header */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-5 py-3.5 dark:border-slate-800 dark:bg-[#0F172A]">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-700 dark:bg-teal-950/70 dark:text-teal-300">
                <ClipboardList className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  สร้างไฟล์แสดงการมอบหมายงานรายเวร (Shift Assignment Sheet)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {activeUnit.name} · {monthName} {activeMonth.yearBE} · กำหนดหัวหน้าเวร โซน ER 5 ระดับ หน้าที่ EMS/1669/RG/SV และช่องลงนามรับทราบ
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {canEditAssignments && exportScope !== 'month_overview' && (
                <button
                  type="button"
                  onClick={() => {
                    setShowEditorDrawer((v) => !v);
                    setShowOptionsDrawer(false);
                  }}
                  className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                    showEditorDrawer
                      ? 'border-amber-500 bg-amber-50 text-amber-900 dark:border-amber-500 dark:bg-amber-950/50 dark:text-amber-200'
                      : 'border-amber-300 bg-amber-50/70 text-amber-900 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200'
                  }`}
                >
                  <ClipboardList className="h-3.5 w-3.5" />
                  ปรับการมอบหมายเวรนี้
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setShowOptionsDrawer((v) => !v);
                  setShowEditorDrawer(false);
                }}
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
                  showOptionsDrawer
                    ? 'border-teal-600 bg-teal-50 text-teal-800 dark:border-teal-500 dark:bg-teal-950/60 dark:text-teal-200'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                ตั้งค่าเอกสาร
              </button>

              <button
                type="button"
                onClick={handleDownloadCsv}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 text-xs font-semibold text-emerald-800 transition-colors hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                ส่งออก Excel (.csv)
              </button>

              <button
                type="button"
                onClick={() => window.print()}
                disabled={totalPages === 0}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Printer className="h-3.5 w-3.5" />
                พิมพ์ / Save PDF
              </button>

              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={isExportingPdf || totalPages === 0}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-teal-700 px-3.5 text-xs font-semibold text-white transition-colors hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
              >
                {isExportingPdf ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    กำลังสร้าง PDF...
                  </>
                ) : (
                  <>
                    <FileDown className="h-3.5 w-3.5" />
                    ดาวน์โหลด PDF ({totalPages} หน้า)
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onClose}
                aria-label="ปิดหน้าต่าง"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Scope & Date/Shift Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-5 py-2.5 dark:border-slate-800 dark:bg-slate-900/70">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-800">
                <button
                  type="button"
                  onClick={() => setExportScope('day_all_shifts')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    exportScope === 'day_all_shifts'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  รายวันครบ 3 เวร (ด/ช/บ)
                </button>
                <button
                  type="button"
                  onClick={() => setExportScope('single_shift')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    exportScope === 'single_shift'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  เฉพาะเวรเดียว
                </button>
                <button
                  type="button"
                  onClick={() => setExportScope('month_overview')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                    exportScope === 'month_overview'
                      ? 'bg-white text-slate-900 shadow-xs dark:bg-slate-700 dark:text-white'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                  }`}
                >
                  สรุปทั้งเดือน (1–{daysInMonth})
                </button>
              </div>

              {exportScope !== 'month_overview' && (
                <>
                  <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                    <span>วันที่:</span>
                    <select
                      value={selectedDay}
                      onChange={(e) => setSelectedDay(Number(e.target.value))}
                      className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                    >
                      {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => (
                        <option key={`sel-day-${d}`} value={d}>
                          วันที่ {d} {monthName}
                        </option>
                      ))}
                    </select>
                  </label>

                  <div className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-800">
                    {(['ด', 'ช', 'บ'] as ShiftKey[]).map((sh) => (
                      <button
                        key={`sel-sh-${sh}`}
                        type="button"
                        onClick={() => setSelectedShift(sh)}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                          selectedShift === sh
                            ? 'bg-teal-700 text-white'
                            : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-700'
                        }`}
                      >
                        เวร{SHIFT_TIME_DEFINITIONS[sh].shortName}
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>

            <div className="text-xs text-slate-500 dark:text-slate-400">
              {exportScope === 'month_overview'
                ? `สรุปรายวันตลอดเดือน (${totalPages} หน้า A4)`
                : exportScope === 'day_all_shifts'
                ? `วันที่ ${selectedDay} ${monthName} ครบ 3 เวร (${totalPages} หน้า A4)`
                : `วันที่ ${selectedDay} ${monthName} · ${SHIFT_TIME_DEFINITIONS[selectedShift].label}`}
            </div>
          </div>

          {/* Document Settings Drawer */}
          {showOptionsDrawer && (
            <div className="border-b border-slate-200 bg-white px-5 py-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="block text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">ชื่อหน่วยงานบนหัวเอกสาร</span>
                  <input
                    type="text"
                    value={reportUnitName}
                    onChange={(e) => setReportUnitName(e.target.value)}
                    className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </label>
                <label className="block text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">
                    ชื่อหัวหน้าเวรผู้มอบหมาย (เว้นว่างเพื่อใช้ชื่อหัวหน้าเวรอัตโนมัติ)
                  </span>
                  <input
                    type="text"
                    value={assignerName}
                    onChange={(e) => setAssignerName(e.target.value)}
                    placeholder="เช่น พว.ณิชานันท์ ก."
                    className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </label>
                <label className="block text-xs">
                  <span className="font-medium text-slate-700 dark:text-slate-300">ชื่อหัวหน้างานผู้รับทราบ</span>
                  <input
                    type="text"
                    value={headNurseName}
                    onChange={(e) => setHeadNurseName(e.target.value)}
                    placeholder="หัวหน้างานอุบัติเหตุและฉุกเฉิน"
                    className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </label>
              </div>
            </div>
          )}

          {/* Assignment Editor Drawer */}
          {showEditorDrawer && exportScope !== 'month_overview' && (
            <div className="max-h-[40vh] overflow-y-auto border-b border-amber-200 bg-amber-50/40 px-5 py-3 dark:border-amber-900/50 dark:bg-amber-950/20">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-bold text-slate-900 dark:text-white">
                    ปรับการมอบหมายงานประจำ{SHIFT_TIME_DEFINITIONS[selectedShift].label} · วันที่ {selectedDay} {monthName}
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    เปลี่ยนหัวหน้าเวร โซนปฏิบัติงาน 5 โซน หน้าที่เสริม หรือเพิ่มคำสั่งการเฉพาะบุคคลก่อนส่งออก PDF/CSV
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleResetCurrentShiftOverride}
                  className="inline-flex h-7 items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  <RotateCcw className="h-3 w-3" />
                  รีเซ็ตเวรนี้
                </button>
              </div>

              <div className="mb-3 grid grid-cols-1 gap-2 sm:grid-cols-12">
                <label className="text-xs sm:col-span-4">
                  <span className="font-medium text-slate-700 dark:text-slate-300">หัวหน้าเวร (In-Charge)</span>
                  <select
                    value={editableShiftSheet.inChargeStaffId || ''}
                    onChange={(e) =>
                      updateCurrentShiftOverride((prev) => ({
                        ...prev,
                        inChargeStaffId: e.target.value,
                      }))
                    }
                    className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  >
                    {editableShiftSheet.rows.map((r) => (
                      <option key={`ic-${r.member.id}`} value={r.member.id}>
                        {r.fullName} ({r.roleLabel})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="text-xs sm:col-span-8">
                  <span className="font-medium text-slate-700 dark:text-slate-300">ข้อสั่งการ / จุดเน้นส่งต่อประจำเวรนี้</span>
                  <input
                    type="text"
                    value={editableShiftSheet.briefingNote}
                    onChange={(e) =>
                      updateCurrentShiftOverride((prev) => ({
                        ...prev,
                        briefingNote: e.target.value,
                      }))
                    }
                    placeholder="เช่น เฝ้าระวังเคส Trauma จาก 1669, ตรวจเช็ครถ Resus ช่วงต้นเวร..."
                    className="mt-1 h-8 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </label>
              </div>

              {editableShiftSheet.rows.length > 0 && (
                <div className="space-y-1.5">
                  {editableShiftSheet.rows.map((r) => (
                    <div
                      key={`ed-${r.member.id}`}
                      className="grid grid-cols-1 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs sm:grid-cols-12 dark:border-slate-800 dark:bg-slate-900"
                    >
                      <div className="truncate font-medium text-slate-900 sm:col-span-4 dark:text-white">
                        {r.fullName}{' '}
                        <span className="text-[11px] text-slate-500">({r.roleLabel})</span>
                      </div>
                      <select
                        value={r.zoneId}
                        aria-label={`โซนของ ${r.shortName}`}
                        onChange={(e) =>
                          updateCurrentShiftOverride((prev) => ({
                            ...prev,
                            zoneByStaffId: {
                              ...(prev.zoneByStaffId || {}),
                              [r.member.id]: e.target.value as ERZoneId,
                            },
                          }))
                        }
                        className="h-7 rounded border border-slate-200 bg-slate-50 px-2 text-[11px] text-slate-900 sm:col-span-3 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      >
                        {ER_ZONE_META.map((z) => (
                          <option key={z.id} value={z.id}>
                            โซน: {z.shortTitle}
                          </option>
                        ))}
                      </select>
                      <select
                        value={r.duty}
                        aria-label={`หน้าที่เสริมของ ${r.shortName}`}
                        onChange={(e) =>
                          updateCurrentShiftOverride((prev) => ({
                            ...prev,
                            dutyByStaffId: {
                              ...(prev.dutyByStaffId || {}),
                              [r.member.id]: e.target.value as SecondaryDuty,
                            },
                          }))
                        }
                        className="h-7 rounded border border-slate-200 bg-slate-50 px-2 text-[11px] text-slate-900 sm:col-span-2 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      >
                        <option value="">หน้าที่ในแผนก ER</option>
                        <option value="EMS">EMS (ออกเหตุ)</option>
                        <option value="1669">1669 (ศูนย์สั่งการ)</option>
                        <option value="RG">RG (Registry)</option>
                        <option value="SV">SV (Service)</option>
                      </select>
                      <input
                        type="text"
                        value={r.taskNote}
                        onChange={(e) =>
                          updateCurrentShiftOverride((prev) => ({
                            ...prev,
                            taskNoteByStaffId: {
                              ...(prev.taskNoteByStaffId || {}),
                              [r.member.id]: e.target.value,
                            },
                          }))
                        }
                        placeholder="งานเพิ่มเติม/หมายเหตุ..."
                        className="h-7 rounded border border-slate-200 bg-slate-50 px-2 text-[11px] text-slate-900 sm:col-span-3 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                      />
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

          {/* A4 Landscape Preview Area */}
          <div className="roster-scroll flex-1 overflow-auto bg-slate-200/80 p-4 sm:p-5 dark:bg-slate-950">
            <div ref={previewPagesRef} className="mx-auto flex w-[1122px] flex-col gap-6">
              {renderPages(false)}
            </div>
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
