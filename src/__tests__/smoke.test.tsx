import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import App from '../App';
import { DATA_KEY, THEME_KEY } from '../utils/storage';
import { makeData, makeExercise, makeLog } from '../test/fixtures';

describe('App 冒烟', () => {
  it('首次打开显示全局空状态、四个默认部位与零动作', () => {
    render(<App />);
    expect(screen.getByTestId('global-empty')).toBeInTheDocument();
    expect(screen.getByText('还没有训练动作')).toBeInTheDocument();
    expect(screen.getByTestId('part-pill-全部')).toHaveAttribute('aria-pressed', 'true');
    for (const part of ['胸', '肩', '背', '腹']) {
      expect(screen.getByTestId(`part-pill-${part}`)).toBeInTheDocument();
    }
    expect(screen.queryByTestId(/^exercise-card-/)).not.toBeInTheDocument();
  });

  it('已有数据时首页渲染卡片与提示状态', () => {
    const data = makeData(
      [
        makeExercise(
          ['2026-12-07', '2026-12-10', '2026-12-13', '2026-12-16'].map((d) => makeLog(d, 45, 'kg', 'machine', { id: `log_${d}` })),
          { id: 'ex_a', name: '卧推' },
        ),
      ],
      { settings: { maintainAlertThreshold: 4, inactivityThresholdDays: 30 } },
    );
    window.localStorage.setItem(DATA_KEY, JSON.stringify(data));
    window.localStorage.setItem(THEME_KEY, 'dark');
    render(<App />);
    const card = screen.getByTestId('exercise-card-ex_a');
    expect(card).toHaveAttribute('data-hint', 'true');
    expect(card).toHaveAttribute('data-today', 'true');
    expect(screen.getByTestId('hint-bar')).toBeInTheDocument();
    expect(screen.getByTestId('hint-icon')).toBeInTheDocument();
    expect(screen.getByTestId('today-dot')).toBeInTheDocument();
    expect(screen.getByTestId('summary')).toHaveTextContent('维持 4 次 · 今天');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });
});
