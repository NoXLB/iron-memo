import { ChevronRight } from 'lucide-react';
import {
  formatShortDate,
  formatSignedTenths,
  formatTenths,
  type BodyChangesReport,
} from '../utils/bodyChanges';

interface BodyChangesCardProps {
  report: BodyChangesReport;
  hasTodayRecord: boolean;
  profileWeightKg?: number;
  hasAnyBodyRecords: boolean;
  onOpenDetail: () => void;
  onRecordToday: () => void;
  onConfirmProfileWeight: () => void;
}

/**
 * 首页总览的「身体变化」卡（放在原代谢卡位置，固定近 28 天）：
 * - 查看详情 / 记录身体数据为两个独立热区，点击不互相冒泡；
 * - 已能比较显示带正负号差值，未达标但有近期读数显示最近读数与日期，缺项显示「—」；
 * - 动作列显示「提升数 / 可比数」，分母为 0 显示「—」。
 */
export function BodyChangesCard({
  report,
  hasTodayRecord,
  profileWeightKg,
  hasAnyBodyRecords,
  onOpenDetail,
  onRecordToday,
  onConfirmProfileWeight,
}: BodyChangesCardProps) {
  const { weight, waist } = report;
  const hasBasis = report.hasRecentBody || report.n > 0;

  const renderMini = (
    label: string,
    m: typeof weight,
  ) => {
    const showDelta = m.diffTenths !== null;
    const showLatest = !showDelta && m.latest !== null;
    const caption = showDelta
      ? `${label}变化`
      : showLatest
        ? `${label} ${formatShortDate(m.latest!.date, report.today)}`
        : label;
    const value = showDelta
      ? formatSignedTenths(m.diffTenths as number)
      : showLatest
        ? formatTenths(m.latest!.tenths)
        : '—';
    return (
      <div className="min-w-0" data-testid={`body-mini-${m.key}`}>
        <div className="text-muted truncate text-[10px] leading-none">{caption}</div>
        <div className="text-primary mt-1.5 whitespace-nowrap text-[16px] font-semibold leading-none tabular-nums">
          {value}
          {showDelta || showLatest ? (
            <span className="text-secondary text-[10px] font-normal"> {m.unit}</span>
          ) : null}
        </div>
      </div>
    );
  };

  return (
    <section
      aria-label="身体变化"
      className="surface rounded-2xl border p-3.5"
      data-testid="overview-body-changes"
    >
      <button
        type="button"
        onClick={onOpenDetail}
        aria-label="查看身体变化详情"
        data-testid="body-card-header"
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <span className="text-primary text-[15px] font-semibold tracking-tight">身体变化</span>
        <span className="text-secondary flex items-center text-[11px] tabular-nums">
          近 28 天
          <ChevronRight size={14} strokeWidth={1.8} aria-hidden="true" />
        </span>
      </button>

      {hasBasis ? (
        <button
          type="button"
          onClick={onOpenDetail}
          className="mt-2.5 block w-full text-left"
          aria-label="查看身体变化比较详情"
        >
          <div className="bg-app grid grid-cols-3 gap-2 rounded-xl px-2.5 py-2.5">
            {renderMini('体重', weight)}
            {renderMini('腰围', waist)}
            <div className="min-w-0">
              <div className="text-muted truncate text-[10px] leading-none">动作提升</div>
              <div className="text-primary mt-1.5 whitespace-nowrap text-[16px] font-semibold leading-none tabular-nums">
                {report.n > 0 ? (
                  <>
                    {report.up}{' '}
                    <span className="text-secondary text-[11px] font-normal">/ {report.n}</span>
                  </>
                ) : (
                  '—'
                )}
              </div>
            </div>
          </div>
          <p className="text-primary mt-2 text-[12px] leading-relaxed">{report.summary.title}</p>
          {report.down > 0 && !report.summary.title.includes('较低') ? (
            <p className="text-amber mt-0.5 text-[11px] tabular-nums">
              另有 {report.down} 个动作末段表现较低，详情可核对
            </p>
          ) : null}
        </button>
      ) : (
        <p className="text-secondary mt-2 text-[12px] leading-relaxed">{report.summary.sub}</p>
      )}

      {profileWeightKg !== undefined && !hasAnyBodyRecords ? (
        <button
          type="button"
          onClick={onConfirmProfileWeight}
          data-testid="body-profile-weight-hint"
          className="bg-subtle text-secondary hover:text-primary mt-2.5 flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[11px] leading-snug"
        >
          <span className="tabular-nums">资料里有 {profileWeightKg} kg，确认测量日期后可记入</span>
          <ChevronRight size={12} className="shrink-0" aria-hidden="true" />
        </button>
      ) : null}

      <div className="border-subtle mt-3 flex gap-2 border-t pt-2.5">
        <button
          type="button"
          onClick={onOpenDetail}
          data-testid="body-card-detail"
          className="btn-secondary h-9 flex-1 rounded-xl text-[12px] font-medium"
        >
          查看详情
        </button>
        <button
          type="button"
          onClick={onRecordToday}
          data-testid="body-card-record"
          className="btn-primary h-9 flex-1 rounded-xl text-[12px] font-medium"
        >
          {hasTodayRecord ? '编辑今天' : '记录身体数据'}
        </button>
      </div>
    </section>
  );
}
