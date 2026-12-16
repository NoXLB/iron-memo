import { motion, useReducedMotion } from 'framer-motion';
import { MOTION } from '../constants/motion';

interface SegmentedControlProps<T extends string> {
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  ariaLabel: string;
}

/** iOS 风格三等分分段控制器，滑块平滑移动 */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: SegmentedControlProps<T>) {
  const reduce = useReducedMotion();
  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="bg-subtle relative grid rounded-xl p-1"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option.value)}
            className={`relative z-10 h-9 rounded-[9px] text-[13px] font-medium transition-colors duration-150 ${
              selected ? 'text-primary' : 'text-secondary'
            }`}
          >
            {selected ? (
              <motion.span
                layoutId="calc-type-segment"
                className="bg-surface border-subtle absolute inset-0 rounded-[9px] border"
                transition={reduce ? { duration: 0 } : MOTION.pillSpring}
              />
            ) : null}
            <span className="relative z-10">{option.label}</span>
          </button>
        );
      })}
      <span className="sr-only" aria-hidden="true">
        {activeIndex}
      </span>
    </div>
  );
}
