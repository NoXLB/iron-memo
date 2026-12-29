import { useEffect, useRef, useState } from 'react';
import type { BodyRecord } from '../types';
import { isValidDateString } from '../utils/date';
import {
  parseBodyMetricText,
  rebaseBodyEdit,
  sameBodyRecordValues,
  type BodyEditValues,
  type BodyMetricField,
  type BodyMetricValueField,
} from '../utils/bodyRecords';
import { formatFullDate, formatTenths } from '../utils/bodyChanges';

export interface BodyRecordSaveInput {
  date: string;
  weightKg?: number;
  waistCm?: number;
  mode: 'create' | 'edit';
  originalDate?: string;
  /** edit 提交时的最新记录基准（父层写入前再次比对最新持久化记录，不一致则拒绝写入） */
  baseRecord?: BodyRecord;
}

export type BodyWriteResult =
  | { ok: true }
  | { ok: false; error: string; stale?: boolean };

interface BodyRecordFormProps {
  records: readonly BodyRecord[];
  today: string;
  mode: 'create' | 'edit';
  initialDate: string;
  focusField?: BodyMetricField;
  prefillWeightKg?: number;
  /** 读取该日期最新持久化记录（直接读存储，避免仅依赖 React props 同步延迟） */
  getLatestRecord?: (date: string) => BodyRecord | undefined;
  onSwitchToEdit: (date: string) => void;
  onSubmitSave: (input: BodyRecordSaveInput) => BodyWriteResult;
  onSubmitDelete: (date: string, baseRecord?: BodyRecord) => BodyWriteResult;
  onCancel: () => void;
  onNoChange: () => void;
}

type ConfirmState =
  | {
      kind: 'save';
      /** 用户点击「保存记录」时表单所依据的记录基准（dirty 判断基准，保持不变） */
      originBaseline: BodyRecord;
      /** 当前确认界面展示所依据的最新持久化记录 */
      latestRecord: BodyRecord;
      draft: BodyEditValues;
      dirty: Record<BodyMetricValueField, boolean>;
      resolvedConflicts: Partial<Record<BodyMetricValueField, number | undefined>>;
      notice: string;
      externalDeleted?: boolean;
    }
  | {
      kind: 'delete';
      reason: 'button' | 'cleared';
      /** 当前删除确认界面展示的记录内容（用户确认的对象） */
      targetSnapshot: BodyRecord;
      notice: string;
      externalDeleted?: boolean;
    };

function fmtRecordValue(value: number | undefined, unit: string): string {
  return value === undefined ? '未记' : `${formatTenths(Math.round(value * 10))} ${unit}`;
}

function toInputText(value: number | undefined): string {
  return value === undefined ? '' : String(value);
}

function diffLines(before: BodyEditValues, after: BodyEditValues): string[] {
  const lines: string[] = [];
  if (before.weightKg !== after.weightKg) {
    lines.push(
      `体重：${fmtRecordValue(before.weightKg, 'kg')} → ${
        after.weightKg !== undefined ? `${formatTenths(Math.round(after.weightKg * 10))} kg` : '移除（清空）'
      }`,
    );
  }
  if (before.waistCm !== after.waistCm) {
    lines.push(
      `腰围：${fmtRecordValue(before.waistCm, 'cm')} → ${
        after.waistCm !== undefined ? `${formatTenths(Math.round(after.waistCm * 10))} cm` : '移除（清空）'
      }`,
    );
  }
  return lines;
}

function buildSaveRefreshNotice(origin: BodyRecord, latest: BodyRecord): string {
  const changes: string[] = [];
  if (origin.weightKg !== latest.weightKg) {
    changes.push(`体重已由 ${fmtRecordValue(origin.weightKg, 'kg')} 变为 ${fmtRecordValue(latest.weightKg, 'kg')}`);
  }
  if (origin.waistCm !== latest.waistCm) {
    changes.push(`腰围已由 ${fmtRecordValue(origin.waistCm, 'cm')} 变为 ${fmtRecordValue(latest.waistCm, 'cm')}`);
  }
  return `检测到其他页面更新了这条记录（${changes.join('，') || '内容已更新'}）。已撤回旧确认并按最新值重算：你未改动的字段保留最新值，你的输入草稿已保留，请核对下方最新差异后再确认。`;
}

const FIELD_META: Record<BodyMetricValueField, { label: string; unit: string }> = {
  weightKg: { label: '体重', unit: 'kg' },
  waistCm: { label: '腰围', unit: 'cm' },
};

/**
 * 身体记录表单：只有日期、体重 kg、腰围 cm。
 * - 每本地日一条；create 撞已有日期只提示并给「打开当天记录」，绝不静默覆盖；
 * - edit 锁定日期并预填原值，补腰围保留体重；改值/清空一项先展示原值与新值确认，取消不动原值；
 * - 并发/跨页保护：确认与删除都绑定基准记录并核对最新持久化值；他页改了用户未动字段则保留他页最新值，
 *   同一字段双方都改则必须显式选择；写入前 App 再做一次基准比对；
 * - 只有父层持久化成功（返回 ok:true）才关闭抽屉，失败时保留草稿并显示原因。
 */
export function BodyRecordForm({
  records,
  today,
  mode,
  initialDate,
  focusField,
  prefillWeightKg,
  getLatestRecord,
  onSwitchToEdit,
  onSubmitSave,
  onSubmitDelete,
  onCancel,
  onNoChange,
}: BodyRecordFormProps) {
  const isEdit = mode === 'edit';
  const existingFromProps = isEdit ? records.find((r) => r.date === initialDate) : undefined;

  const readLatestRef = useRef<() => BodyRecord | undefined>(() => undefined);
  readLatestRef.current = () => {
    const fromStorage = getLatestRecord ? getLatestRecord(initialDate) : undefined;
    return fromStorage ?? (isEdit ? records.find((r) => r.date === initialDate) : undefined);
  };

  const initialLatestRef = useRef<BodyRecord | undefined | null>(null);
  if (initialLatestRef.current === null) {
    initialLatestRef.current = isEdit
      ? ((getLatestRecord ? getLatestRecord(initialDate) : undefined) ?? existingFromProps ?? null)
      : undefined;
  }
  const initialLatest = initialLatestRef.current ?? undefined;

  const prefillTenths =
    prefillWeightKg !== undefined && Number.isFinite(prefillWeightKg)
      ? Math.round(prefillWeightKg * 10)
      : undefined;
  const prefillInfo =
    prefillWeightKg !== undefined && prefillTenths !== undefined
      ? {
          original: prefillWeightKg,
          suggested: prefillTenths / 10,
          suggestedText: String(prefillTenths / 10),
          rounded: Math.abs(prefillWeightKg - prefillTenths / 10) > 1e-9,
        }
      : null;

  const [baseRecord, setBaseRecord] = useState<BodyRecord | undefined>(initialLatest);
  const [dateText, setDateText] = useState(initialDate);
  const [weightText, setWeightText] = useState(() =>
    initialLatest?.weightKg !== undefined
      ? String(initialLatest.weightKg)
      : prefillInfo
        ? prefillInfo.suggestedText
        : '',
  );
  const [waistText, setWaistText] = useState(() =>
    initialLatest?.waistCm !== undefined ? String(initialLatest.waistCm) : '',
  );
  const [error, setError] = useState('');
  const [externalDeletedNotice, setExternalDeletedNotice] = useState('');
  const [confirm, setConfirm] = useState<ConfirmState | null>(null);

  const weightRef = useRef<HTMLInputElement>(null);
  const waistRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const target = focusField === 'waistCm' ? waistRef.current : weightRef.current;
    target?.focus({ preventScroll: true });
  }, [focusField]);

  // 仍在表单编辑时：用户未改动的字段若被其他页面更新，实时同步到输入框与表单基准，避免后续提交带旧值
  useEffect(() => {
    if (!isEdit || confirm || !baseRecord) return;
    const latest = readLatestRef.current();
    if (!latest) {
      setExternalDeletedNotice('这条记录已在其他页面被删除；当前不会覆盖任何数据，请取消后重新操作。');
      return;
    }
    if (externalDeletedNotice) setExternalDeletedNotice('');

    const wParsed = parseBodyMetricText('weightKg', weightText);
    const waistParsed = parseBodyMetricText('waistCm', waistText);
    const wDirty = !wParsed.ok || wParsed.value !== baseRecord.weightKg;
    const waistDirty = !waistParsed.ok || waistParsed.value !== baseRecord.waistCm;
    let nextBase = baseRecord;
    if (!wDirty && latest.weightKg !== baseRecord.weightKg) {
      nextBase = { ...nextBase, weightKg: latest.weightKg };
      setWeightText(toInputText(latest.weightKg));
    }
    if (!waistDirty && latest.waistCm !== baseRecord.waistCm) {
      nextBase = { ...nextBase, waistCm: latest.waistCm };
      setWaistText(toInputText(latest.waistCm));
    }
    if (nextBase !== baseRecord) setBaseRecord(nextBase);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existingFromProps, isEdit, confirm, baseRecord, weightText, waistText, externalDeletedNotice]);

  // 处于确认视图时：一旦其他页面写入新值，撤回旧确认并按最新持久化记录刷新
  useEffect(() => {
    if (!confirm) return;
    const latest = readLatestRef.current();
    if (confirm.kind === 'save') {
      if (!latest) {
        if (!confirm.externalDeleted) {
          setConfirm((prev) =>
            prev && prev.kind === 'save'
              ? {
                  ...prev,
                  externalDeleted: true,
                  notice: '该日期记录已在其他页面删除，本次不会写入任何内容。',
                }
              : prev,
          );
        }
        return;
      }
      if (confirm.externalDeleted || !sameBodyRecordValues(confirm.latestRecord, latest)) {
        setConfirm((prev) => {
          if (!prev || prev.kind !== 'save') return prev;
          if (!prev.externalDeleted && sameBodyRecordValues(prev.latestRecord, latest)) return prev;
          return {
            ...prev,
            latestRecord: latest,
            externalDeleted: false,
            notice: prev.externalDeleted
              ? `该日期最新记录为体重 ${fmtRecordValue(latest.weightKg, 'kg')}、腰围 ${fmtRecordValue(latest.waistCm, 'cm')}，已按最新记录重算差异，请核对后再确认。`
              : buildSaveRefreshNotice(prev.originBaseline, latest),
          };
        });
      }
    } else {
      if (!latest) {
        if (!confirm.externalDeleted) {
          setConfirm((prev) =>
            prev && prev.kind === 'delete'
              ? {
                  ...prev,
                  externalDeleted: true,
                  notice: '这条记录已在其他页面删除，本地已无该日记录。',
                }
              : prev,
          );
        }
      } else if (confirm.externalDeleted || !sameBodyRecordValues(confirm.targetSnapshot, latest)) {
        setConfirm((prev) => {
          if (!prev || prev.kind !== 'delete') return prev;
          if (!prev.externalDeleted && sameBodyRecordValues(prev.targetSnapshot, latest)) return prev;
          return {
            ...prev,
            targetSnapshot: latest,
            externalDeleted: false,
            notice: '这条记录刚在其他页面被修改，已撤回旧删除确认；下方已更新为最新记录内容，如仍要删除请重新核对后点击「确认删除」。',
          };
        });
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existingFromProps, confirm, records]);

  const conflictRecord =
    !isEdit && isValidDateString(dateText)
      ? records.find((r) => r.date === dateText)
      : undefined;

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    const date = dateText.trim();
    if (!date || !isValidDateString(date)) {
      setError('请选择有效的测量日期（YYYY-MM-DD）');
      return;
    }
    if (date > today) {
      setError(`测量日期不能晚于今天（${today}）`);
      return;
    }

    const weight = parseBodyMetricText('weightKg', weightText);
    if (!weight.ok) {
      setError(weight.error);
      weightRef.current?.focus();
      return;
    }
    const waist = parseBodyMetricText('waistCm', waistText);
    if (!waist.ok) {
      setError(waist.error);
      waistRef.current?.focus();
      return;
    }

    if (!isEdit && conflictRecord) {
      setError(`${date} 已有身体记录，请先点「打开当天记录」在原记录上修改，本次未覆盖`);
      return;
    }

    if (weight.value === undefined && waist.value === undefined && !isEdit) {
      setError('请至少填写体重或腰围其中一项');
      return;
    }

    if (isEdit) {
      const latestNow = readLatestRef.current();
      if (!latestNow || !baseRecord) {
        setError('这条记录已在其他页面被删除，未写入任何内容；请关闭后重试');
        return;
      }
      const draft: BodyEditValues = { weightKg: weight.value, waistCm: waist.value };
      const dirty: Record<BodyMetricValueField, boolean> = {
        weightKg: draft.weightKg !== baseRecord.weightKg,
        waistCm: draft.waistCm !== baseRecord.waistCm,
      };
      const rebased = rebaseBodyEdit({ baseline: baseRecord, latest: latestNow, draft, dirty });
      if (rebased.merged.weightKg === undefined && rebased.merged.waistCm === undefined) {
        setConfirm({
          kind: 'delete',
          reason: 'cleared',
          targetSnapshot: latestNow,
          notice:
            rebased.externallyChangedFields.length > 0
              ? '编辑期间该记录在其他页面有更新；下方为最新记录内容，删除将移除当天整条记录。'
              : '',
        });
        return;
      }
      if (sameBodyRecordValues(rebased.merged, latestNow) && rebased.conflicts.length === 0) {
        onNoChange();
        return;
      }
      setConfirm({
        kind: 'save',
        originBaseline: baseRecord,
        latestRecord: latestNow,
        draft,
        dirty,
        resolvedConflicts: {},
        notice:
          rebased.externallyChangedFields.length > 0
            ? buildSaveRefreshNotice(baseRecord, latestNow)
            : '',
      });
      return;
    }

    const result = onSubmitSave({
      date,
      weightKg: weight.value,
      waistCm: waist.value,
      mode: 'create',
    });
    if (!result.ok) setError(result.error);
  }

  function confirmSave() {
    if (!confirm || confirm.kind !== 'save' || confirm.externalDeleted) return;
    const latestNow = readLatestRef.current();
    if (!latestNow) {
      setConfirm({ ...confirm, externalDeleted: true, notice: '该日期记录已在其他页面删除，本次未写入。' });
      return;
    }
    if (!sameBodyRecordValues(latestNow, confirm.latestRecord)) {
      // 点击瞬间存储又变了（storage 事件尚未触发 React 重渲染）：先刷新确认，不写入
      setConfirm({
        ...confirm,
        latestRecord: latestNow,
        notice: buildSaveRefreshNotice(confirm.originBaseline, latestNow),
      });
      return;
    }
    const rebased = rebaseBodyEdit({
      baseline: confirm.originBaseline,
      latest: latestNow,
      draft: confirm.draft,
      dirty: confirm.dirty,
      resolvedConflicts: confirm.resolvedConflicts,
    });
    if (rebased.conflicts.length > 0) return; // 同字段冲突未显式选择前禁止提交
    if (rebased.merged.weightKg === undefined && rebased.merged.waistCm === undefined) {
      setConfirm({
        kind: 'delete',
        reason: 'cleared',
        targetSnapshot: latestNow,
        notice: '合并最新记录后两项测量均为空，已切换为删除确认，请核对后再删除。',
      });
      return;
    }
    const result = onSubmitSave({
      date: initialDate,
      weightKg: rebased.merged.weightKg,
      waistCm: rebased.merged.waistCm,
      mode: 'edit',
      originalDate: initialDate,
      baseRecord: latestNow,
    });
    if (result.ok) return;
    if (result.stale) {
      const afterStale = readLatestRef.current();
      setConfirm((prev) =>
        prev && prev.kind === 'save' && afterStale
          ? {
              ...prev,
              latestRecord: afterStale,
              notice: `确认期间这条记录又在别处变化（最新为体重 ${fmtRecordValue(afterStale.weightKg, 'kg')}、腰围 ${fmtRecordValue(afterStale.waistCm, 'cm')}），已撤回本次写入并刷新差异，请再次核对后确认。`,
            }
          : prev,
      );
      return;
    }
    setConfirm(null);
    setError(result.error);
  }

  function confirmDelete() {
    if (!confirm || confirm.kind !== 'delete' || confirm.externalDeleted) return;
    const latestNow = readLatestRef.current();
    if (!latestNow) {
      onCancel();
      return;
    }
    if (!sameBodyRecordValues(latestNow, confirm.targetSnapshot)) {
      setConfirm({
        ...confirm,
        targetSnapshot: latestNow,
        notice: '点击删除时这条记录已在别处更新，已撤回本次删除；下方为最新记录内容，请重新核对后再确认删除。',
      });
      return;
    }
    const result = onSubmitDelete(initialDate, confirm.targetSnapshot);
    if (result.ok) return;
    if (result.stale) {
      const afterStale = readLatestRef.current();
      if (!afterStale) {
        onCancel();
        return;
      }
      setConfirm({
        ...confirm,
        targetSnapshot: afterStale,
        notice: '删除前记录再次在其他页面变化，本次未删除；下方已刷新为最新内容，请重新确认。',
      });
      return;
    }
    setConfirm(null);
    setError(result.error);
  }

  function leaveConfirmBackToForm(current: ConfirmState) {
    // 返回表单时保留用户在 dirty 字段上的草稿；未 dirty 字段按其真实最新值回填（包含被清空后的空值 undefined -> 空串），
    // 区分「某字段为空」与「整条记录消失」：只有记录存在才用其字段值，绝不回退到 originBaseline 旧值。
    if (current.kind === 'save') {
      const latest = getLatestRecord ? getLatestRecord(initialDate) : existingFromProps;
      if (latest) {
        const nextW = current.dirty.weightKg ? toInputText(current.draft.weightKg) : toInputText(latest.weightKg);
        const nextWaist = current.dirty.waistCm
          ? toInputText(current.draft.waistCm)
          : toInputText(latest.waistCm);
        setWeightText(nextW);
        setWaistText(nextWaist);
        setBaseRecord(latest);
        setExternalDeletedNotice('');
      } else {
        // 整条记录已在其他页面删除：不回填旧值，也不允许把旧表单当作对原记录的修改写入
        setWeightText(toInputText(current.draft.weightKg));
        setWaistText(toInputText(current.draft.waistCm));
        setBaseRecord(undefined);
        setExternalDeletedNotice('这条记录已在其他页面被删除，未保留旧字段值，请取消后重新操作。');
      }
    }
    setConfirm(null);
    setError('');
  }

  if (confirm) {
    const isDelete = confirm.kind === 'delete';
    const saveRebase =
      confirm.kind === 'save'
        ? rebaseBodyEdit({
            baseline: confirm.originBaseline,
            latest: confirm.latestRecord,
            draft: confirm.draft,
            dirty: confirm.dirty,
            resolvedConflicts: confirm.resolvedConflicts,
          })
        : null;
    const saveDiffs =
      confirm.kind === 'save' && !confirm.externalDeleted && saveRebase
        ? diffLines(confirm.latestRecord, saveRebase.merged)
        : [];
    const nothingLeftToSave = !isDelete && !confirm.externalDeleted && saveDiffs.length === 0 && saveRebase?.conflicts.length === 0;

    return (
      <div className="space-y-4" data-testid="body-record-confirm">
        <h3 className="text-primary text-[15px] font-semibold leading-snug">
          {isDelete
            ? `删除 ${formatFullDate(initialDate)} 的记录？`
            : `保存 ${formatFullDate(initialDate)} 的修改？`}
        </h3>

        {confirm.notice ? (
          <div
            role="status"
            data-testid="body-stale-notice"
            className="bg-amber-soft text-primary rounded-xl px-3 py-2.5 text-[12px] leading-relaxed"
          >
            {confirm.notice}
          </div>
        ) : null}

        {confirm.kind === 'save' ? (
          confirm.externalDeleted ? null : (
            <>
              {nothingLeftToSave ? (
                <p className="bg-subtle text-secondary rounded-xl px-3 py-3 text-[13px]">
                  最新记录已经是你想保存的数值，无需重复修改。
                </p>
              ) : saveDiffs.length > 0 ? (
                <ul className="bg-subtle space-y-2 rounded-xl px-3 py-3 text-[13px] leading-relaxed tabular-nums">
                  {saveDiffs.map((line) => (
                    <li key={line} className="text-primary font-medium">
                      {line}
                    </li>
                  ))}
                </ul>
              ) : null}
              {saveRebase ? (
                <p className="text-secondary text-[12px] leading-relaxed tabular-nums" data-testid="body-confirm-result">
                  保存后当天将为：体重 {fmtRecordValue(saveRebase.merged.weightKg, 'kg')}，腰围{' '}
                  {fmtRecordValue(saveRebase.merged.waistCm, 'cm')}
                  {!confirm.dirty.waistCm &&
                  confirm.originBaseline.waistCm !== confirm.latestRecord.waistCm
                    ? '（未改动的腰围已保留最新值）'
                    : ''}
                  {!confirm.dirty.weightKg &&
                  confirm.originBaseline.weightKg !== confirm.latestRecord.weightKg
                    ? '（未改动的体重已保留最新值）'
                    : ''}
                </p>
              ) : null}

              {saveRebase && saveRebase.conflicts.length > 0 ? (
                <div className="space-y-2.5" data-testid="body-field-conflict">
                  {saveRebase.conflicts.map((field) => {
                    const meta = FIELD_META[field];
                    return (
                      <div
                        key={field}
                        role="alert"
                        className="bg-danger-soft rounded-xl p-3 text-[12px] leading-relaxed"
                        data-testid={`body-conflict-box-${field}`}
                      >
                        <p className="text-primary font-medium">
                          {meta.label}数值冲突，需重新选择
                        </p>
                        <p className="text-secondary mt-1 tabular-nums">
                          你编辑时基准为 {fmtRecordValue(confirm.originBaseline[field], meta.unit)}；其他页面已改为{' '}
                          {fmtRecordValue(confirm.latestRecord[field], meta.unit)}，你的草稿是{' '}
                          {fmtRecordValue(confirm.draft[field], meta.unit)}。
                        </p>
                        <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                          <button
                            type="button"
                            onClick={() =>
                              setConfirm((prev) =>
                                prev && prev.kind === 'save'
                                  ? {
                                      ...prev,
                                      resolvedConflicts: {
                                        ...prev.resolvedConflicts,
                                        [field]: prev.latestRecord[field],
                                      },
                                    }
                                  : prev,
                              )
                            }
                            className="btn-secondary h-9 flex-1 rounded-lg px-2 text-[12px] font-medium tabular-nums"
                            data-testid={`body-conflict-mine-${field}`}
                          >
                            保留我的 {fmtRecordValue(confirm.draft[field], meta.unit)}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirm((prev) => {
                                if (!prev || prev.kind !== 'save') return prev;
                                const nextDraft = { ...prev.draft, [field]: prev.latestRecord[field] };
                                const nextDirty = { ...prev.dirty, [field]: false };
                                const nextResolved = { ...prev.resolvedConflicts };
                                delete nextResolved[field];
                                if (field === 'weightKg') setWeightText(toInputText(nextDraft.weightKg));
                                else setWaistText(toInputText(nextDraft.waistCm));
                                return {
                                  ...prev,
                                  draft: nextDraft,
                                  dirty: nextDirty,
                                  resolvedConflicts: nextResolved,
                                };
                              })
                            }
                            className="btn-secondary h-9 flex-1 rounded-lg px-2 text-[12px] font-medium tabular-nums"
                            data-testid={`body-conflict-latest-${field}`}
                          >
                            采用最新 {fmtRecordValue(confirm.latestRecord[field], meta.unit)}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </>
          )
        ) : (
          <div className="bg-subtle space-y-1.5 rounded-xl px-3 py-3 text-[12px] leading-relaxed">
            {confirm.reason === 'cleared' ? (
              <p className="text-primary font-medium">两项测量值都已清空，将删除当天整条记录。</p>
            ) : null}
            <p className="text-secondary tabular-nums">
              将移除：体重 {confirm.targetSnapshot.weightKg !== undefined ? `${confirm.targetSnapshot.weightKg} kg` : '—'}，腰围{' '}
              {confirm.targetSnapshot.waistCm !== undefined ? `${confirm.targetSnapshot.waistCm} cm` : '—'}
            </p>
          </div>
        )}

        <p className="text-secondary text-[12px] leading-relaxed">
          {isDelete
            ? '删除后身体趋势立即重算；训练日志、训练日计数和代谢资料中的体重均不受影响。'
            : '取消保持原值不变；确认后仅修改这一天，训练日志与代谢资料不会联动改写。'}
        </p>
        <div className="flex gap-2.5">
          <button
            type="button"
            onClick={() =>
              isDelete
                ? confirm.externalDeleted
                  ? onCancel()
                  : setConfirm(null)
                : leaveConfirmBackToForm(confirm)
            }
            data-testid={isDelete ? 'body-delete-cancel' : 'body-confirm-cancel'}
            className="btn-secondary h-11 flex-1 rounded-xl text-[13px] font-medium"
          >
            取消
          </button>
          {confirm.externalDeleted ? (
            <button
              type="button"
              onClick={onCancel}
              className="btn-secondary h-11 flex-1 rounded-xl text-[13px] font-medium"
            >
              知道了
            </button>
          ) : nothingLeftToSave ? (
            <button
              type="button"
              onClick={onNoChange}
              data-testid="body-confirm-save"
              className="btn-primary h-11 flex-1 rounded-xl text-[13px] font-semibold"
            >
              完成
            </button>
          ) : (
            <button
              type="button"
              onClick={isDelete ? confirmDelete : confirmSave}
              disabled={Boolean(!isDelete && saveRebase && saveRebase.conflicts.length > 0)}
              data-testid={isDelete ? 'body-delete-confirm' : 'body-confirm-save'}
              className={`h-11 flex-1 rounded-xl text-[13px] font-semibold disabled:opacity-45 ${
                isDelete
                  ? 'bg-danger-soft text-danger border-danger border'
                  : 'btn-primary'
              }`}
            >
              {isDelete ? '确认删除' : '确认保存'}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4" data-testid="body-record-form">
      {externalDeletedNotice ? (
        <p role="alert" className="bg-amber-soft text-primary rounded-xl px-3 py-2.5 text-[12px] leading-relaxed" data-testid="body-external-deleted">
          {externalDeletedNotice}
        </p>
      ) : null}

      <div>
        <label htmlFor="body-record-date" className="text-secondary mb-1.5 block text-[12px] font-medium">
          日期
        </label>
        <input
          id="body-record-date"
          type="date"
          max={today}
          value={dateText}
          disabled={isEdit}
          onChange={(event) => {
            setDateText(event.target.value);
            setError('');
          }}
          className="input-base h-11"
          data-testid="body-record-date"
        />
        <p className="text-muted mt-1.5 text-[11px] leading-relaxed">
          {isEdit
            ? '编辑时日期已锁定；若记错日期，请补记正确日期后再删除原记录。'
            : `默认本地今天（${today}），可补记过去日期，拒绝未来日期。`}
        </p>
      </div>

      {conflictRecord ? (
        <div
          role="alert"
          className="bg-subtle rounded-xl p-3 text-[12px] leading-relaxed"
          data-testid="body-date-conflict"
        >
          <p className="text-primary font-medium">这一天已有身体记录</p>
          <p className="text-secondary mt-0.5 tabular-nums">
            体重 {fmtRecordValue(conflictRecord.weightKg, 'kg')} · 腰围{' '}
            {fmtRecordValue(conflictRecord.waistCm, 'cm')}
          </p>
          <button
            type="button"
            onClick={() => onSwitchToEdit(dateText)}
            className="btn-secondary mt-2.5 h-9 w-full rounded-lg text-[12px] font-medium"
            data-testid="body-open-conflict-record"
          >
            打开当天记录
          </button>
        </div>
      ) : null}

      {prefillInfo && !isEdit ? (
        <div
          className="bg-subtle text-secondary space-y-1 rounded-xl px-3 py-2.5 text-[11px] leading-relaxed tabular-nums"
          data-testid={prefillInfo.rounded ? 'body-prefill-rounding' : 'body-prefill-note'}
        >
          {prefillInfo.rounded ? (
            <>
              <p className="text-primary font-medium">
                资料原值 {prefillInfo.original} kg → 建议一位小数 {prefillInfo.suggestedText} kg
              </p>
              <p>
                资料里的 {prefillInfo.original} kg 不是一位小数，测量记录最多一位小数，已预填建议值{' '}
                {prefillInfo.suggestedText} kg。请核对日期后点击「保存记录」确认入账；设置里的身体资料仍保留原值{' '}
                {prefillInfo.original} kg，不会被修改。
              </p>
            </>
          ) : (
            <p>
              已带入资料里的 {prefillInfo.original} kg，请确认实际测量日期与数值后点击「保存记录」（不自动改写代谢资料）。
            </p>
          )}
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label htmlFor="body-weight-input" className="text-secondary mb-1.5 block text-[12px] font-medium">
            体重（kg）
          </label>
          <input
            ref={weightRef}
            id="body-weight-input"
            type="number"
            inputMode="decimal"
            step="0.1"
            min={30}
            max={250}
            placeholder="选填"
            value={weightText}
            onChange={(event) => setWeightText(event.target.value)}
            className="input-base h-11"
            data-testid="body-weight-input"
          />
        </div>
        <div>
          <label htmlFor="body-waist-input" className="text-secondary mb-1.5 block text-[12px] font-medium">
            腰围（cm）
          </label>
          <input
            ref={waistRef}
            id="body-waist-input"
            type="number"
            inputMode="decimal"
            step="0.1"
            min={30}
            max={250}
            placeholder="选填"
            value={waistText}
            onChange={(event) => setWaistText(event.target.value)}
            className="input-base h-11"
            data-testid="body-waist-input"
          />
        </div>
      </div>

      <p className="text-secondary bg-subtle rounded-xl px-3 py-2.5 text-[12px] leading-relaxed">
        任选一项即可保存，最多一位小数（防误输范围 30–250，不代表正常标准）。建议每天在相近时间称重；每次在相同位置自然呼气后测量腰围，保持同一方法。按自己的节奏记录，不设打卡连续天数。
      </p>

      {error ? (
        <p role="alert" className="text-danger text-[12px] leading-relaxed" data-testid="body-record-error">
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        className="btn-primary h-11 w-full rounded-xl text-[14px] font-semibold"
        data-testid="body-record-save"
      >
        保存记录
      </button>

      {isEdit ? (
        <button
          type="button"
          onClick={() => {
            const latest = readLatestRef.current();
            if (!latest) {
              setError('这条记录已在其他页面被删除');
              return;
            }
            setConfirm({ kind: 'delete', reason: 'button', targetSnapshot: latest, notice: '' });
          }}
          className="bg-danger-soft text-danger border-danger h-10 w-full rounded-xl border text-[13px] font-medium"
          data-testid="body-record-delete"
        >
          删除当天记录
        </button>
      ) : null}

      <button
        type="button"
        onClick={onCancel}
        className="text-secondary h-9 w-full text-center text-[12px]"
        data-testid="body-record-cancel"
      >
        取消
      </button>
    </form>
  );
}
