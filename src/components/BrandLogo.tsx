import React, { useState } from 'react';
import { Download, FileImage, X } from 'lucide-react';

export const OFFICIAL_BRAND_LOGO_SRC =
  '/assets/aistudio/Polished_3D_ER_Staffing_Hospital_Logo_a0afbb0b.png';

interface VectorMarkProps {
  size?: number;
  className?: string;
}

export const ErStaffingFallbackVectorMark: React.FC<VectorMarkProps> = ({
  size = 40,
  className = '',
}) => {
  const width = Math.round(size * 1.48);
  return (
    <svg
      width={width}
      height={size}
      viewBox="0 0 188 128"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="โลโก้ ER STAFFING แผนกอุบัติเหตุและฉุกเฉิน โรงพยาบาลบุรีรัมย์"
      className={className}
    >
      <rect width="188" height="128" rx="18" fill="#01083D" />
      <path
        d="M36 40C56 32 68 32 74 32V27H82V22H89V16H94L99 16V22H106V27H114V32C120 32 132 32 152 40"
        stroke="#FACC15"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="94" cy="40" r="6" fill="#FFFFFF" />
      <circle cx="115" cy="59" r="6" fill="#00F2D4" />
      <circle cx="94" cy="78" r="6" fill="#86EFAC" />
      <circle cx="73" cy="59" r="6" fill="#38BDF8" />
      <rect x="91" y="50" width="6" height="18" rx="1.5" fill="#FFFFFF" />
      <rect x="85" y="56" width="18" height="6" rx="1.5" fill="#FFFFFF" />
      <text
        x="94"
        y="104"
        textAnchor="middle"
        fill="#FFFFFF"
        fontSize="16"
        fontWeight="700"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        ER STAFFING
      </text>
      <text
        x="94"
        y="118"
        textAnchor="middle"
        fill="#CBD5E1"
        fontSize="7.5"
        fontWeight="600"
        letterSpacing="2"
        fontFamily="Plus Jakarta Sans, sans-serif"
      >
        BURIRAM HOSPITAL
      </text>
    </svg>
  );
};

interface BrandMarkImageProps {
  size?: number;
  className?: string;
}

export const BrandMarkImage: React.FC<BrandMarkImageProps> = ({
  size = 32,
  className = '',
}) => {
  const [failed, setFailed] = useState(false);
  const width = Math.round(size * 1.48);

  if (failed) {
    return <ErStaffingFallbackVectorMark size={size} className={className} />;
  }

  return (
    <img
      src={OFFICIAL_BRAND_LOGO_SRC}
      alt="โลโก้ ER STAFFING แผนกอุบัติเหตุและฉุกเฉิน โรงพยาบาลบุรีรัมย์"
      width={width}
      height={size}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`shrink-0 bg-[#01083D] object-contain ${className}`}
      style={{ width, height: size }}
    />
  );
};

function triggerFileDownload(href: string, filename: string) {
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

interface LogoShowcaseModalProps {
  onClose: () => void;
}

export const LogoShowcaseModal: React.FC<LogoShowcaseModalProps> = ({ onClose }) => {
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const handleDownloadLockupBannerPng = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1800;
    canvas.height = 540;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Deep navy background matching the 3D ER STAFFING emblem
    ctx.fillStyle = '#01083D';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle top and bottom clinical cyan/gold accent lines
    ctx.fillStyle = '#00F2D4';
    ctx.fillRect(0, 0, canvas.width, 8);
    ctx.fillStyle = '#FACC15';
    ctx.fillRect(0, canvas.height - 6, canvas.width, 6);

    const drawTypography = (textX: number) => {
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 74px "Plus Jakarta Sans", "IBM Plex Sans Thai", sans-serif';
      ctx.fillText('ER STAFFING', textX, 96);

      ctx.fillStyle = '#00F2D4';
      ctx.font = '600 34px "IBM Plex Sans Thai", sans-serif';
      ctx.fillText('แพลตฟอร์มจัดอัตรากำลังบุคลากรทางการพยาบาลด้วยปัญญาประดิษฐ์', textX, 198);

      ctx.fillStyle = '#E2E8F0';
      ctx.font = '500 30px "IBM Plex Sans Thai", sans-serif';
      ctx.fillText('แผนกอุบัติเหตุและฉุกเฉิน โรงพยาบาลบุรีรัมย์', textX, 256);

      ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(textX, 326);
      ctx.lineTo(1736, 326);
      ctx.stroke();

      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 26px "IBM Plex Sans Thai", "Plus Jakarta Sans", sans-serif';
      ctx.fillText(
        'พยาบาลวิชาชีพ (RN)  ·  Paramedic  ·  AEMT  ·  ผู้ช่วยเหลือคนไข้ (NA)',
        textX,
        360
      );

      const url = canvas.toDataURL('image/png');
      triggerFileDownload(url, 'ER-Staffing-Buriram-Hospital-Banner.png');
      setDownloadNotice('ดาวน์โหลดแบนเนอร์แนวนอน PNG ความละเอียดสูง (1800×540) แล้ว');
    };

    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const targetH = 380;
      const aspect =
        img.naturalWidth > 0 && img.naturalHeight > 0
          ? img.naturalWidth / img.naturalHeight
          : 1.5;
      const targetW = Math.round(targetH * aspect);
      const y = Math.round((canvas.height - targetH) / 2);
      ctx.drawImage(img, 52, y, targetW, targetH);
      drawTypography(52 + targetW + 48);
    };
    img.onerror = () => {
      drawTypography(64);
    };
    img.src = OFFICIAL_BRAND_LOGO_SRC;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl dark:border-slate-800 dark:bg-[#0F172A]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4 border-b border-slate-200 px-6 py-4 dark:border-slate-800">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-slate-900 dark:text-white">
              โลโก้ประจำแพลตฟอร์ม ER STAFFING · โรงพยาบาลบุรีรัมย์
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              แพลตฟอร์มจัดอัตรากำลังบุคลากรทางการพยาบาลด้วยปัญญาประดิษฐ์ · แผนกอุบัติเหตุและฉุกเฉิน
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="ปิดหน้าต่าง"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="roster-scroll flex-1 space-y-6 overflow-y-auto p-6">
          {downloadNotice && (
            <div className="flex items-center justify-between rounded-lg border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-medium text-teal-800 dark:border-teal-800/70 dark:bg-teal-950/50 dark:text-teal-200">
              <span>{downloadNotice}</span>
              <button type="button" onClick={() => setDownloadNotice(null)} className="underline">
                ปิด
              </button>
            </div>
          )}

          {/* Official Horizontal Lockup Banner Preview */}
          <div className="rounded-xl border border-slate-800 bg-[#01083D] p-6 text-white shadow-sm">
            <div className="flex flex-col items-start gap-6 sm:flex-row sm:items-center">
              <div className="flex h-36 w-52 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/15 bg-[#01083D] shadow-md">
                {imgFailed ? (
                  <ErStaffingFallbackVectorMark size={136} />
                ) : (
                  <img
                    src={OFFICIAL_BRAND_LOGO_SRC}
                    alt="โลโก้ ER STAFFING โรงพยาบาลบุรีรัมย์"
                    referrerPolicy="no-referrer"
                    onError={() => setImgFailed(true)}
                    className="h-full w-full object-contain"
                  />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className="font-display text-2xl font-bold tracking-tight text-white">
                  ER STAFFING
                </div>
                <p className="mt-1 text-sm font-semibold text-[#00F2D4]">
                  แพลตฟอร์มจัดอัตรากำลังบุคลากรทางการพยาบาลด้วยปัญญาประดิษฐ์
                </p>
                <p className="mt-0.5 text-xs text-slate-200">
                  แผนกอุบัติเหตุและฉุกเฉิน โรงพยาบาลบุรีรัมย์
                </p>
                <div className="mt-3 border-t border-white/15 pt-3 text-xs text-slate-300">
                  <span>พยาบาลวิชาชีพ (RN)</span>
                  <span aria-hidden="true"> · </span>
                  <span>Paramedic</span>
                  <span aria-hidden="true"> · </span>
                  <span>AEMT</span>
                  <span aria-hidden="true"> · </span>
                  <span>ผู้ช่วยเหลือคนไข้ (NA)</span>
                </div>
              </div>
              <div className="flex shrink-0 flex-col gap-2 sm:items-end">
                <a
                  href={OFFICIAL_BRAND_LOGO_SRC}
                  download="ER-Staffing-Buriram-Hospital-Logo.png"
                  onClick={() => setDownloadNotice('ดาวน์โหลดไฟล์โลโก้ต้นฉบับ PNG แล้ว')}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#00F2D4] px-3.5 text-xs font-bold text-[#01083D] transition-colors hover:bg-[#5eead4]"
                >
                  <Download className="h-3.5 w-3.5" />
                  ดาวน์โหลดโลโก้ต้นฉบับ PNG
                </a>
                <button
                  type="button"
                  onClick={handleDownloadLockupBannerPng}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/25 bg-white/10 px-3.5 text-xs font-medium text-white transition-colors hover:bg-white/20"
                >
                  <FileImage className="h-3.5 w-3.5 text-[#FACC15]" />
                  ดาวน์โหลดแบนเนอร์แนวนอน PNG
                </button>
              </div>
            </div>
          </div>

          {/* Meaning & Usage Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/40">
              <div className="text-xs font-semibold text-amber-600 dark:text-amber-400">
                01. ยอดปราสาทหินพนมรุ้งสีทอง 3 มิติ
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                เอกลักษณ์จังหวัดบุรีรัมย์ ประจำแผนกอุบัติเหตุและฉุกเฉิน โรงพยาบาลบุรีรัมย์
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/40">
              <div className="text-xs font-semibold text-teal-700 dark:text-teal-400">
                02. 4 วิชาชีพประสานเป็นหนึ่ง
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                สัญลักษณ์บุคคล 4 สีประสานมือ แทนพยาบาลวิชาชีพ, Paramedic, AEMT และผู้ช่วยเหลือคนไข้
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/40">
              <div className="text-xs font-semibold text-sky-700 dark:text-sky-400">
                03. เครื่องหมายกากบาทฉุกเฉิน
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                ศูนย์กลางการบริบาลผู้ป่วยฉุกเฉินและกู้ชีพตลอด 24 ชั่วโมงอย่างปลอดภัย
              </p>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/40">
              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                04. พื้นน้ำเงินเข้มและมิติ 3D
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                สะท้อนความเชื่อมั่น ความพร้อมรับเหตุฉุกเฉิน และความแม่นยำในการจัดเวรด้วย AI
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
