import { useMemo, useState } from 'react';
import type { Exercise, Settings, TrainingType } from '../types';
import {
  heaviest, isLoad, loadHistories, performance, trainingReview,
  type LoadHistory, type ReviewDay,
} from '../utils/review';
import { CALC_TYPE_LABELS } from '../utils/weight';
import { EFFORT_LABELS, EFFORT_LEVELS } from '../utils/workout';
import { formatDuration, TRAINING_TYPE_LABELS, usesWeight } from '../utils/trainingTypes';
import {
  PROGRESS_KIND_LABELS,
  recentProgress,
  type ProgressAchievement,
  type ProgressEvidenceDay,
} from '../utils/progress';

const layout = 'text-primary space-y-5 pt-2 text-[13px] leading-relaxed tabular-nums [overflow-wrap:anywhere]';
const heading = 'mb-2 text-sm font-semibold';
const note = 'text-secondary text-xs leading-relaxed';
const row = 'border-subtle border-b py-2.5';
const empty = <p className="text-secondary py-6 text-sm">记录第一组后，就能查看训练天数、组数和体感。填上次数，还能追踪同重量表现和个人纪录。</p>;

function equipment(group: LoadHistory) {
  if (group.trainingType === 'bodyweight') return '自重';
  if (group.trainingType === 'timed') return '计时';
  if (group.trainingType === 'assisted') return '辅助 · 固定器械';
  return group.calcType === 'dumbbell' ? '哑铃双侧总重' : CALC_TYPE_LABELS[group.calcType ?? 'machine'];
}

function load(group: LoadHistory) {
  if (group.trainingType === 'bodyweight') return '自重';
  if (group.trainingType === 'timed') return '计时';
  return (group.trainingType === 'assisted' ? '辅助 ' : '') + group.weight + ' ' + group.unit;
}

function scoreText(value: number, type: TrainingType) {
  return type === 'timed' ? formatDuration(value) : value + ' 次';
}

function effort(day: ReviewDay) {
  if (!day.sets.length) return '旧记录，未拆组';
  const labels = EFFORT_LEVELS.map(level =>
    EFFORT_LABELS[level] + ' ' + day.sets.filter(s => s.feeling === level).length);
  labels.push('未标体感 ' + day.sets.filter(s => !s.feeling).length);
  return day.sets.length + ' 组 · ' + labels.join(' / ');
}

function SetList({ day, type }: { day: ReviewDay; type: TrainingType }) {
  return <ol className="bg-app mt-2 space-y-1 rounded-lg px-3 py-2 text-xs">
    {day.sets.map(set => <li key={set.id} className="grid grid-cols-3">
      <span>第 {set.position} 组</span>
      <span>
        {type === 'timed'
          ? set.durationSec !== undefined ? formatDuration(set.durationSec) : '未填时长'
          : set.reps ? set.reps + ' 次' : '未填次数'}
      </span>
      <span className="text-secondary text-right">{set.feeling ? EFFORT_LABELS[set.feeling] : '未标体感'}</span>
    </li>)}
  </ol>;
}

function DayRow({ day, peak, type }: { day: ReviewDay; peak?: number; type: TrainingType }) {
  if (!day.sets.length) return <p className={row}>{day.date} · 旧记录，未拆组</p>;
  return <details className={row}>
    <summary className="cursor-pointer">
      {day.date}
      {peak && day.best ? <>
        <strong className="float-right">{scoreText(day.best, type)}</strong>
        <span className="bg-subtle mx-3 inline-block h-1.5 w-1/4 overflow-hidden rounded-full align-middle">
          <span className="block h-full bg-[var(--chart-line)]" style={{ width: day.best / peak * 100 + '%' }} />
        </span>
      </> : null}
      <span className={'block ' + note}>{effort(day)}</span>
      {peak && day.filled < day.sets.length && <span className={note}>已填 {type === 'timed' ? '时长' : '次数'} {day.filled}/{day.sets.length} 组</span>}
    </summary>
    <SetList day={day} type={type} />
  </details>;
}

function SameWeight({ group, today }: { group: LoadHistory; today: string }) {
  const { latest, prior, recent, other, compareTotals } = performance(group);
  const first = group.days[0];
  const type = group.trainingType;
  const partial = recent.some(d => d.filled < d.sets.length);
  const thing = type === 'timed' ? '时长' : '次数';
  const label = partial ? `已填${thing}的单组最佳` : type === 'timed' ? '单组最长' : '单组最佳';
  const custom = usesWeight(type) && !isLoad(group.unit);
  const rows = (days: ReviewDay[]) => days.map(day =>
    <DayRow key={day.date} day={day} peak={custom ? undefined : group.best ?? 1} type={type} />);
  return <section>
    <h3 className={heading}>{custom ? '原单位记录' : `${TRAINING_TYPE_LABELS[type]}表现`} · {group.days.length} 天</h3>
    {first.date === today && <p className={note}>今天截至目前 · {effort(first)}</p>}
    {custom || !latest ? rows(group.days) : <>
      <p className="mb-2 text-[15px] font-medium">
        {prior ? <>{label}从 {scoreText(prior.best as number, type)}到 {scoreText(latest.best as number, type)}。
          {compareTotals && <>同样做了 {latest.sets.length} 组，合计从 {scoreText(prior.total as number, type)}到 {scoreText(latest.total as number, type)}。</>}
        </> : <>{label} {scoreText(latest.best as number, type)}，作为首次基准。下次填写{thing}后可对比。</>}
      </p>
      <p className={note}>
        {prior && <>{prior.date}（{scoreText(prior.best as number, type)}） → </>}{latest.date}（{scoreText(latest.best as number, type)}）
      </p>
      <h4 className="mt-4 font-medium">最近 {recent.length} 个有{thing}的训练日 · {label}</h4>
      {rows(recent)}
      {other.length > 0 && <details className="mt-3">
        <summary className="text-secondary cursor-pointer">其他训练日 · {other.length} 天</summary>
        {rows(other)}
      </details>}
    </>}
  </section>;
}

function EvidenceSets({ days }: { days: ProgressEvidenceDay[] }) {
  return <>
    {days.map((day) => <div key={day.logId + day.label} className="mt-2">
      <p className={note}>{day.label} · {day.date}{day.legacy ? ' · 旧记录，未拆组' : ''}</p>
      {!day.legacy && <ol className="bg-app mt-1 space-y-1 rounded-lg px-3 py-2 text-xs">
        {day.sets.map((set) => <li key={set.setNumber} className="grid grid-cols-3">
          <span>组 {set.setNumber}</span>
          <span>{set.value === null ? '未填' : set.value + '（原始值）'}</span>
          <span className="text-secondary text-right">{set.feeling ? EFFORT_LABELS[set.feeling] : '未标体感'}</span>
        </li>)}
      </ol>}
    </div>)}
  </>;
}

function ProgressRow({ item }: { item: ProgressAchievement }) {
  return <details className={row}>
    <summary className="cursor-pointer font-semibold">
      {item.date} · {item.headline}
      <span className={note}>{PROGRESS_KIND_LABELS[item.kind]} · 查看比较组与原始数值</span>
    </summary>
    <p className="mt-1">{item.detail}</p>
    <p className={note}>计入组号：第 {item.setNumbers.join('、')} 组（{item.conditionLabel}）</p>
    <EvidenceSets days={item.evidence} />
  </details>;
}

function RecentProgress({ exercise, settings }: { exercise: Exercise; settings: Pick<Settings, 'inactivityThresholdDays'> }) {
  const items = useMemo(() => recentProgress(exercise, settings), [exercise, settings]);
  return <section data-testid="recent-progress">
    <h3 className={heading}>最近的进步</h3>
    <p className={note}>除了刷新单组纪录，还记录整组完成、后几组变化、体感变化等已完成的事实。每条保留原始日期与比较组。</p>
    {items.length === 0
      ? <p className={`${note} mt-2`}>还没有记录到这类进步。填齐前三组次数后，会先建立基准，下次提高时显示。</p>
      : items.map((item) => <ProgressRow key={item.id} item={item} />)}
  </section>;
}

export function ExerciseReview({ exercise, today, settings = { inactivityThresholdDays: 30 } }: { exercise: Exercise; today: string; settings?: Pick<Settings, 'inactivityThresholdDays'> }) {
  const { main, groups } = useMemo(() => loadHistories(exercise.logs), [exercise.logs]);
  const [key, setKey] = useState('');
  const group = groups.find(item => item.key === key) ?? main;
  if (!group || !main) return empty;
  const peak = group.trainingType === 'weighted' && isLoad(group.unit) ? heaviest(groups, group) : undefined;
  const first = peak && (peak.matches.at(-1) ?? peak.days.filter(d => d.sets.length).at(-1));
  return <div className={layout}>
    <RecentProgress exercise={exercise} settings={settings} />
    <div>
      <p className="mb-2 font-medium">{exercise.name} · 最近主力 {equipment(main)} {load(main)}</p>
      <select aria-label="选择训练重量" value={group.key} onChange={event => setKey(event.target.value)}
        className="bg-app border-subtle w-full rounded-xl border p-3 text-base font-semibold">
        {groups.map(item => <option key={item.key} value={item.key}>{equipment(item)} · {load(item)}</option>)}
      </select>
    </div>
    <SameWeight key={group.key} group={group} today={today} />
    {group.trainingType === 'weighted' && isLoad(group.unit) && <section>
      <h3 className={heading}>单组纪录与重复达成</h3>
      {peak && first ? <div className="bg-app mb-3 rounded-xl p-3">
        <p className={note}>历史最重单组 · {equipment(peak)}</p>
        <p className="text-lg font-semibold">{load(peak)}{peak.best && ' × ' + peak.best + ' 次'}</p>
        <p className={note}>首次达成 {first.date}{!peak.best && ' · 未填次数'}
          {peak.best && first.filled < first.sets.length && ' · 已填次数 ' + first.filled + '/' + first.sets.length + ' 组'}</p>
      </div> : <p className={note}>此计重方式和单位下暂无逐组明细。</p>}
      {group.best ? <>
        <p className="font-semibold">{load(group)} × {group.best} 次 · 已在 {group.matches.length} 天完成</p>
        <p className={note}>{group.matches.map(d => d.date).join('、')}</p>
      </> : <p className={note}>{load(group)} 还没有次数记录。</p>}
    </section>}
  </div>;
}

type Report = NonNullable<ReturnType<typeof trainingReview>>;
type Pair = Report['all'];
type Change = Report['breakthroughs'][number]['records'][number];

function recordText({ kind, before, after }: Change) {
  const group = after.group;
  const type = group.trainingType;
  if (kind === 'weight') {
    return equipment(group) + ' · 最重单组 ' + before.group.weight + ' → ' + load(group);
  }
  const partialText = [before, after].some(r => r.day.filled < r.day.sets.length)
    ? ` 已填${type === 'timed' ? '时长' : '次数'}的单组最佳 ` : type === 'timed' ? ' 单组最长 ' : ' 单组最佳 ';
  return equipment(group) + ' · ' + load(group) + partialText +
    scoreText(before.day.best as number, type) + ' → ' + scoreText(after.day.best as number, type);
}

function Breakthroughs({ report }: { report: Report }) {
  const { breakthroughs, otherProgress } = report;
  if (!breakthroughs.length && !otherProgress.length) return null;
  return <section>
    <h3 className={heading}>近 28 天的动作突破</h3>
    {breakthroughs.map(({ exercise, records }) => {
      const reps = records.filter(r => r.kind === 'reps');
      const highlights = [reps[0], records.find(r => r.kind === 'weight')].filter(r => r !== undefined);
      return <details key={exercise.id} className={row}>
        <summary className="cursor-pointer font-semibold">
          {exercise.name}
          {highlights.map(record => <span key={record.kind} className="block font-medium">{recordText(record)}</span>)}
          <span className={note}>{records.length} 项新高 · 查看日期与原始组次</span>
        </summary>
        {records.map((record, i) => <div key={i} className="mt-3">
          <p className="font-semibold">{record.kind === 'weight' ? '单组重量新高' : record.after.group.trainingType === 'timed' ? '单组时长新高' : '同重次数新高'}</p>
          <p>{recordText(record)}</p>
          {[record.before, record.after].map(({ group, day }) => <div key={day.date} className="mt-2">
            <p className={note}>{day.date} · {load(group)} · 已填{group.trainingType === 'timed' ? '时长' : '次数'} {day.filled}/{day.sets.length} 组</p>
            <SetList day={day} type={group.trainingType} />
          </div>)}
        </div>)}
      </details>;
    })}
    {otherProgress.length > 0 && <>
      <h4 className="mt-3 mb-1 text-[13px] font-semibold">其他进步</h4>
      <p className={note}>整组完成、后几组变化、体感变化等，不刷新单组纪录也算进步。按达成日期计入本期，按动作合并。</p>
      {otherProgress.map(({ exercise, items }) => <details key={exercise.id} className={row} data-testid={`other-progress-${exercise.id}`}>
        <summary className="cursor-pointer font-semibold">
          {exercise.name}
          <span className="block font-medium">{items[0].headline}</span>
          <span className={note}>{items.length} 项其他进步 · 查看日期与原始组次</span>
        </summary>
        {items.map((item) => <div key={item.id} className="mt-3">
          <p className="font-semibold">{item.date} · {item.headline}</p>
          <p>{item.detail}</p>
          <p className={note}>计入组号：第 {item.setNumbers.join('、')} 组（{item.conditionLabel}）</p>
          <EvidenceSets days={item.evidence} />
        </div>)}
      </details>)}
    </>}
  </section>;
}

function Distribution({ name, pair, comparable }: { name: string; pair: Pair; comparable: boolean }) {
  const { previous, current } = pair;
  const compare = comparable && previous.average !== null && current.average !== null;
  return <div className="mt-4">
    <h4 className="font-semibold">{name}</h4>
    <table className="mt-1 w-full text-right text-xs leading-7">
      <thead className="text-secondary"><tr>
        <th className="text-left font-normal">周期</th><th>天数</th><th>已记录组数</th><th>每训练日均组数</th>
      </tr></thead>
      <tbody>{[previous, current].map((stats, i) => <tr key={i} className="border-subtle border-t">
        <th className="text-left">{i ? '本期' : '前期'}</th>
        {stats.days ? <>
          <td>{stats.days}</td><td>{stats.sets}{stats.legacy > 0 && <small>（{stats.legacy} 条未拆组）</small>}</td>
          <td>{stats.average ?? '—'}</td>
        </> : <td colSpan={3} className="text-secondary">无记录</td>}
      </tr>)}</tbody>
    </table>
    {compare && <p className={note}>
      {current.days === previous.days ? '训练天数没变' : '训练天数从 ' + previous.days + ' 天到 ' + current.days + ' 天'}，
      {current.average === previous.average ? '平均每个训练日仍为 ' + current.average + ' 组。'
        : '平均每个训练日从 ' + previous.average + ' 组到 ' + current.average + ' 组。'}
    </p>}
  </div>;
}

export function TrainingReview({ exercises, today, settings = { inactivityThresholdDays: 30 } }: { exercises: Exercise[]; today: string; settings?: Pick<Settings, 'inactivityThresholdDays'> }) {
  const report = useMemo(() => trainingReview(exercises, settings), [exercises, settings]);
  if (!report) return empty;
  const { all, parts, comparable, start, end, previousStart, previousEnd } = report;
  return <div className={layout}>
    <header className="bg-app rounded-xl p-3">
      <p className="mb-1 font-semibold">最近训练日 {end}{end === today && ' · 今天截至目前'}</p>
      <p>本期　{start} 至 {end}</p>
      <p className="text-secondary">前期　{previousStart} 至 {previousEnd}</p>
    </header>
    <Breakthroughs report={report} />
    <section>
      <h3 className={heading}>训练频率与部位分布</h3>
      <p className={note}>已记录组数包含轻松组。各部位只按练到该部位的天数计算平均值。</p>
      {!comparable && <p className={note}>两期记录不足，仅展示已有数据。</p>}
      {!!(all.previous.legacy || all.current.legacy) && <p className={note}>有日志未拆组，受影响的平均值用 — 表示。</p>}
      <Distribution name="全部训练" pair={all} comparable={comparable} />
      {parts.map(part => <Distribution key={part.name} name={part.name} pair={part} comparable={comparable} />)}
    </section>
    <section>
      <h3 className={heading}>记录完整度</h3>
      {[all.previous, all.current].map((stats, i) => stats.days > 0 && <div className={row} key={i}>
        <p className="font-medium">{i ? '本期' : '前期'} · {stats.first}{stats.days > 1 && ' 至 ' + stats.last}</p>
        <p>{stats.legacy} 条日志未拆组 · {stats.sets ? stats.filled + '/' + stats.sets + ' 组填了次数或时长' : '暂无逐组明细'}</p>
        <p>{stats.marked ? stats.marked + '/' + stats.sets + ' 组标了体感，吃力 ' + stats.hard + ' 组，占已标体感组的 ' + stats.hardPercent + '%' : '未标体感'}</p>
      </div>)}
    </section>
  </div>;
}