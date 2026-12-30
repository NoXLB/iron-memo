import { formatFullDate, type BodyTimeline } from '../utils/bodyChanges';

interface BodyMethodPanelProps {
  timeline: BodyTimeline;
}

export function BodyMethodPanel({ timeline }: BodyMethodPanelProps) {
  const { today, period, windowStart, firstStart, firstEnd, lastStart, lastEnd, middleStart, middleEnd } =
    timeline;
  return (
    <div className="text-primary space-y-5 pb-2 text-[13px] leading-relaxed" data-testid="body-method-panel">
      <section className="bg-app space-y-1 rounded-xl p-3 tabular-nums">
        <p className="font-semibold">观察期：{formatFullDate(windowStart)} 至 {formatFullDate(today)}</p>
        <p>首段（第 1–14 天）：{firstStart} 至 {firstEnd}</p>
        <p>末段（第 {period - 13}–{period} 天）：{lastStart} 至 {lastEnd}</p>
        {period === 90 ? (
          <p className="text-secondary">中间 62 天（{middleStart} 至 {middleEnd}）只在图上展示过程，不进入首尾判断。</p>
        ) : null}
        <p className="text-secondary pt-1">
          两段均含起止日。以本地今天（{today}）为终点，休息日和测量日同样计入；训练复盘则以最近训练日为终点、看相对历史突破，两者不共用「突破数」。
        </p>
      </section>

      <section className="space-y-1.5">
        <h3 className="font-semibold">体重与腰围</h3>
        <p className="text-secondary">
          体重每段至少 3 个不同日期且最早与最晚相隔 ≥7 天；腰围每段至少 2 个不同日期且相隔 ≥5 天。不足时不显示阶段差值，保留各段天数、跨度与原值。
        </p>
        <p className="text-secondary">
          每段中位数先四舍五入到一位小数，再由末段减首段（内部用十分之一整数计算），保证屏幕上的两数相减等于差值。偶数样本取中间两项均值。
        </p>
        <p className="text-secondary">
          差值绝对值严格小于首段中位数的 0.5%（体重）或 1.0 cm（腰围）时，摘要写「变化较小」；恰好等于边界照常写增加或减少，且图上照常显示实际差值。这些门槛是控制文案敏感度的产品假设，无临床分级含义。
        </p>
        <p className="text-secondary">
          读数全部保留（含异常值，两次腰围的中位数也容易受单次影响）；只连接相隔不超过 8 天的相邻读数，缺测不补零；两张图共享横向日历、各自标单位并独立缩放。测量变大或变小都不带好坏颜色。
        </p>
        <p className="text-secondary">
          图上「读数范围」标注的是观察期内实测读数的最小值与最大值；绘图纵轴会在此基础上留白并包含最小显示跨度，单点读数时不标数值范围。尚未达标时列出的「最近两次实测」只是两次原始读数、日期与间隔天数的轻量对照，不等同于阶段差值，也不改变上述阶段门槛。
        </p>
      </section>

      <section className="space-y-1.5">
        <h3 className="font-semibold">主力单组表现</h3>
        <p className="text-secondary">
          候选为观察期内练过的动作，按动作 ID 去重；每个动作取首段最后 2 个、末段最后 2 个不同训练日（同日多组算一天），不跳过较差或缺日子的日期凑样本。
        </p>
        <p className="text-secondary">
          排除 legacyOrigin 占位组，用 deriveDayRepresentative 选当日主力；在同计重方式、单位、主力总重下要求真实组次数填齐并取单组最佳次数（其他重量缺次数不影响该日）。旧版未拆组记录只显示日期。四天须同为 kg 或 lb、同计重方式与同单位，哑铃沿用双侧总重。
        </p>
        <ul className="bg-app space-y-1 rounded-xl p-3 text-[12px]">
          <li><strong>提升</strong>：末段每天分别与首段两天比较共 4 对，每对都至少一项提高、另一项不降低。</li>
          <li><strong>较低</strong>：4 对每对都至少一项降低、另一项不提高。</li>
          <li><strong>持平</strong>：两组「重量 × 最佳次数」二元组按无序多重集完全相同。</li>
          <li><strong>交错</strong>：其余可比情况（含个别组合相同、或重量次数一升一降），不等于持平。</li>
          <li><strong>未比较</strong>：样本不足、主力次数不全、含旧未拆组、单位非 kg/lb 或计重方式不一致，单列具体原因。</li>
        </ul>
        <p className="text-secondary">
          分母 = 提升 + 持平 + 较低 + 交错。未比较不进分母。这条规则偏保守（例如 8、9 → 9、10 会标交错），单次新高仍可在「训练复盘」看到。
        </p>
      </section>

      <section className="space-y-1.5">
        <h3 className="font-semibold">只描述已有记录</h3>
        <p className="text-secondary">
          关注点只改变展示顺序与摘要关注点，不改写历史、事实标签、日期与分母，也不追溯宣判过去达标与否。没有饮食数据，不推算热量缺口、摄入目标、肌肉或脂肪重量，也不修正基础代谢。90 天区间存在反复，因此摘要不用「持续」「每周都在」等表述。
        </p>
      </section>
    </div>
  );
}
