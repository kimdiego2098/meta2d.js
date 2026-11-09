import type { Pen } from '../models/pen/pen';

/** 绘制和导出共用实际量程，零上限有效，缺测及非递增量程均不生成进度填充。 */
export function getProgressRatio(pen: Pick<Pen, 'progress' | 'progressMin' | 'progressMax'>): number {
  const source: unknown = pen.progress;
  const value = typeof source === 'number' ? source
    : typeof source === 'string' && source.trim() !== '' ? Number(source) : NaN;
  const minimum = pen.progressMin ?? 0;
  const maximum = pen.progressMax ?? 1;
  const span = maximum - minimum;
  if (!Number.isFinite(value) || !Number.isFinite(minimum) || !Number.isFinite(maximum) || !Number.isFinite(span) || span <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, (value - minimum) / span));
}
