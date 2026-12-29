import { useMemo, useState } from 'react';
import type { Exercise } from '../types';
import {
  heaviest, isLoad, loadHistories, performance, trainingReview,
  type LoadHistory, type ReviewDay,
} from '../utils/review';
import { CALC_TYPE_LABELS } from '../utils/weight';
import { EFFORT_LABELS, EFFORT_LEVELS } from '../utils/workout';

const layout = 'text-primary space-y-5 pt-2 text-[13px] leading-relaxed tabular-nums [overflow-wrap:anywhere]';
const heading = 'mb-2 text-sm font-semibold';
const note = 'text-secondary text-xs leading-relaxed';
const row = 'border-subtle border-b py-2.5';
const empty = <p className="text-secondary py-6 text-sm">记录第一组后，就能查看训练天数、组数和体感。填上次数，还能追踪同重量表现和个人纪录。</p>;

function equipment(group: LoadHistory) {
  return group.calcType === 'dumbbell' ? '哑铃双侧总重' : CALC_TYPE_LABELS[group.calcType];
}

function load(group: LoadHistory) {
  return group.weight + ' ' + group.unit;
}

function effort(day: ReviewDay) {
  if (!day.sets.length) return '旧记录，未拆组';
  const labels = EFFORT_LEVELS.map(level =>
    EFFORT_LABELS[level] + ' ' + day.sets.filter(s => s.feeling === level).length);
  labels.push('未标体感 ' + day.sets.filter(s => !s.feeling).length);
  return day.sets.length + ' 组 · ' + labels.join(' / ');
}

function SetList({ day }: { day: ReviewDay }) {
  return <ol className="bg-app mt-2 space-y-1 rounded-lg px-3 py-2 text-xs">
    {day.sets.map(set => <li key={set.id} className="grid grid-cols-3">
      <span>第 {set.position} 组</span>
      <span>{set.reps ? set.reps + ' 次' : '未填次数'}</span>
      <span className="text-secondary text-right">{set.feeling ? EFFORT_LABELS[set.feeling] : '未标体感'}</span>
    </li>)}
  </ol>;
}

function DayRow({ day, peak }: { day: ReviewDay; peak?: number }) {
  if (!day.sets.length) return <p className={row}>{day.date} · 旧记录，未拆组</p>;
  return <details className={row}>
    <summary className="cursor-pointer">
      {day.date}
      {peak && day.best ? <>
        <strong className="float-right">{day.best} 次</strong>
        <span className="bg-subtle mx-3 inline-block h-1.5 w-1/4 overflow-hidden rounded-full align-middle">
          <span className="block h-full bg-[var(--chart-line)]" style={{ width: day.best / peak * 100 + '%' }} />
        </span>
      </> : null}
      <span className={'block ' + note}>{effort(day)}</span>
      {peak && day.filled < day.sets.length && <span className={note}>已填次数 {day.filled}/{day.sets.length} 组</span>}
    </summary>
    <SetList day={day} />
  </details>;
}

function SameWeight({ group, today }: { group: LoadHistory; today: string }) {
  const { latest, prior, recent, other, compareTotals } = performance(group);
  const first = group.days[0];
  const partial = recent.some(d => d.filled < d.sets.length);
  const label = partial ? '已填次数的单组最佳' : '单组最佳';
  const custom = !isLoad(group.unit);
  const rows = (days: ReviewDay[]) => days.map(day =>
    <DayRow key={day.date} day={day} peak={custom ? undefined : group.best ?? 1} />);
  return <section>
    <h3 className={heading}>{custom ? '原单位记录' : '同重量表现'} · {group.days.length} 天</h3>
    {first.date === today && <p className={note}>今天截至目前 · {effort(first)}</p>}
    {custom || !latest ? rows(group.days) : <>
      <p className="mb-2 text-[15px] font-medium">
        {prior ? <>{label}从 {prior.best} 次到 {latest.best} 次。
          {compareTotals && <>同样做了 {latest.sets.length} 组，合计从 {prior.total} 次到 {latest.total} 次。</>}
        </> : <>{label} {latest.best} 次，作为首次基准。下次填写次数后可对比。</>}
      </p>
      <p className={note}>
        {prior && <>{prior.date}（{prior.best} 次） → </>}{latest.date}（{latest.best} 次）
      </p>
      <h4 className="mt-4 font-medium">最近 {recent.length} 个有次数的训练日 · {label}</h4>
      {rows(recent)}
      {other.length > 0 && <details className="mt-3">
        <summary className="text-secondary cursor-pointer">其他训练日 · {other.length} 天</summary>
        {rows(other)}
      </details>}
    </>}
  </section>;
}

export function ExerciseReview({ exercise, today }: { exercise: Exercise; today: string }) {
  const { main, groups } = useMemo(() => loadHistories(exercise.logs), [exercise.logs]);
  const [key, setKey] = useState('');
  const group = groups.find(item => item.key === key) ?? main;
  if (!group || !main) return empty;
  const peak = isLoad(group.unit) && heaviest(groups, group);
  const first = peak && (peak.matches.at(-1) ?? peak.days.filter(d => d.sets.length).at(-1));
  return <div className={layout}>
    <div>
      <p className="mb-2 font-medium">{exercise.name} · 最近主力 {equipment(main)} {load(main)}</p>
      <select aria-label="选择训练重量" value={group.key} onChange={event => setKey(event.target.value)}
        className="bg-app border-subtle w-full rounded-xl border p-3 text-base font-semibold">
        {groups.map(item => <option key={item.key} value={item.key}>{equipment(item)} · {load(item)}</option>)}
      </select>
    </div>
    <SameWeight key={group.key} group={group} today={today} />
    {isLoad(group.unit) && <section>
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
  return equipment(group) + ' · ' + (kind === 'weight'
    ? '最重单组 ' + before.group.weight + ' → ' + load(group)
    : load(group) + ([before, after].some(r => r.day.filled < r.day.sets.length)
      ? ' 已填次数的单组最佳 ' : ' 单组最佳 ') + before.day.best + ' → ' + after.day.best + ' 次');
}

function Breakthroughs({ breakthroughs }: Pick<Report, 'breakthroughs'>) {
  if (!breakthroughs.length) return null;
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
          <p className="font-semibold">{record.kind === 'weight' ? '单组重量新高' : '同重次数新高'}</p>
          <p>{recordText(record)}</p>
          {[record.before, record.after].map(({ group, day }) => <div key={day.date} className="mt-2">
            <p className={note}>{day.date} · {load(group)} · 已填次数 {day.filled}/{day.sets.length} 组</p>
            <SetList day={day} />
          </div>)}
        </div>)}
      </details>;
    })}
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

export function TrainingReview({ exercises, today }: { exercises: Exercise[]; today: string }) {
  const report = useMemo(() => trainingReview(exercises), [exercises]);
  if (!report) return empty;
  const { all, parts, comparable, start, end, previousStart, previousEnd } = report;
  return <div className={layout}>
    <header className="bg-app rounded-xl p-3">
      <p className="mb-1 font-semibold">最近训练日 {end}{end === today && ' · 今天截至目前'}</p>
      <p>本期　{start} 至 {end}</p>
      <p className="text-secondary">前期　{previousStart} 至 {previousEnd}</p>
    </header>
    <Breakthroughs breakthroughs={report.breakthroughs} />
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
        <p>{stats.legacy} 条日志未拆组 · {stats.sets ? stats.filled + '/' + stats.sets + ' 组填了次数' : '暂无逐组明细'}</p>
        <p>{stats.marked ? stats.marked + '/' + stats.sets + ' 组标了体感，吃力 ' + stats.hard + ' 组，占已标体感组的 ' + stats.hardPercent + '%' : '未标体感'}</p>
      </div>)}
    </section>
  </div>;
}
