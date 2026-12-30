import { ChartPen, getColors, getFiniteNumericValue, getSeries } from './common';
import { drawAxis } from './axis';
import { animatedValues, ChartDrawEnv } from './animate';

/** 绘制时的采样位置和显示策略不写入图元；没有视口倍率的矢量导出保留每个采样点。 */
export interface LineChartOptions extends ChartDrawEnv {
  steps?: string;
  sampleIndices?: readonly (readonly number[])[];
  viewportScale?: number;
  dashRepeatedColors?: boolean;
}

/** 绘制多序列折线。每条曲线复用两个数值缓冲，缺测处结束分段，禁止用零填补断点。 */
export function lineChart(ctx: CanvasRenderingContext2D, pen: ChartPen, options?: LineChartOptions) {
  const { rect, range } = drawAxis(ctx, pen);
  const series = getSeries(pen);
  if (!series.length) return;
  const colors = getColors(pen);
  const count = series.reduce((largest, row) => Math.max(largest, row.length), Math.max(pen.xAxisData?.length || 0, 1));
  const minimum = range.min ?? 0;
  const span = Math.max((range.max ?? 1) - minimum, Number.EPSILON);
  // 仅绘制线程启用过渡时计算目标比例。导出和实时采样沿用逐点读取，避免复制整段历史。
  let shownRatio: number[] | undefined;
  if (options?.requestFrame && pen.id && pen.chartAnimation !== false) {
    const target: number[] = [];
    // 缺测点也要占位，否则后续系列会读到错误的采样比例。
    for (const values of series) {
      for (const item of values) target.push(((getFiniteNumericValue(item) ?? minimum) - minimum) / span);
    }
    shownRatio = animatedValues(pen, options, target, () => 0);
  }
  let offset = 0;
  const columns = Math.ceil(rect.width * (options?.viewportScale || 0));
  const showPoints = count <= 24;
  const xs: number[] = [], ys: number[] = [];
  const radius = Math.max(2.5, (pen.lineWidth || 2) * 1.25);
  for (let seriesIndex = 0; seriesIndex < series.length; seriesIndex++) {
    const values = series[seriesIndex];
    if (!values.length) continue;
    const samples = options?.sampleIndices?.[seriesIndex];
    const step = options?.steps?.[seriesIndex] === '1';
    const compact = !showPoints && !step && !pen.smooth && columns > 0 && (samples?.length ?? values.length) > columns * 4;
    ctx.save();
    ctx.strokeStyle = colors[seriesIndex % colors.length];
    ctx.fillStyle = ctx.strokeStyle;
    ctx.lineWidth = Math.max(1, pen.lineWidth || 2);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (options?.dashRepeatedColors && seriesIndex >= colors.length && !pen.lineDash?.length) ctx.setLineDash([6, 4]);

    /** 横坐标始终使用原始采样序号，抽稀或对齐时间轴后也不挪动极值。 */
    const append = (index: number, value: number) => {
      const x = rect.x + (index + 0.5) * rect.width / count;
      const ratio = shownRatio ? shownRatio[offset + index] : (value - minimum) / span;
      const y = rect.y + rect.height - ratio * rect.height;
      const last = ys.length - 1;
      if (step && !showPoints && last > 0 && y === ys[last] && y === ys[last - 1]) {
        xs[last] = x;
        return;
      }
      xs.push(x);
      ys.push(y);
    };

    let column = -1;
    let first = 0, last = 0, low = 0, high = 0, lowValue = 0, highValue = 0, lastValue = 0;
    /** 首点已入队，内部极值按出现顺序保留，最后补上该像素列的出口点。 */
    const finishColumn = () => {
      if (column < 0) return;
      if (low < high && low > first) append(low, lowValue);
      if (high > first && high < last) append(high, highValue);
      if (low > high && low < last) append(low, lowValue);
      if (last !== first) append(last, lastValue);
      column = -1;
    };

    /** 连续段各自计算平滑控制点，阶梯保持前值到跳变时刻，孤立样本始终保留标记。 */
    const finishSegment = () => {
      finishColumn();
      if (!xs.length) return;
      ctx.beginPath();
      ctx.moveTo(xs[0], ys[0]);
      for (let i = 1; i < xs.length; i++) {
        if (step) {
          ctx.lineTo(xs[i], ys[i - 1]);
          ctx.lineTo(xs[i], ys[i]);
        } else if (pen.smooth && xs.length > 2) {
          const before = Math.max(0, i - 2), after = Math.min(xs.length - 1, i + 1);
          ctx.bezierCurveTo(xs[i - 1] + (xs[i] - xs[before]) / 4, ys[i - 1] + (ys[i] - ys[before]) / 4,
            xs[i] - (xs[after] - xs[i - 1]) / 4, ys[i] - (ys[after] - ys[i - 1]) / 4, xs[i], ys[i]);
        } else ctx.lineTo(xs[i], ys[i]);
      }
      ctx.stroke();
      if (showPoints || xs.length === 1) {
        for (let i = 0; i < xs.length; i++) {
          ctx.beginPath();
          ctx.arc(xs[i], ys[i], radius, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      }
      xs.length = 0;
      ys.length = 0;
    };

    // 历史对齐空位不属于当前系列，不等同于实际采样中的离线间隙。
    for (let sample = 0; sample < (samples?.length ?? values.length); sample++) {
      const index = samples ? samples[sample] : sample;
      const value = getFiniteNumericValue(values[index]);
      if (value === undefined) { finishSegment(); continue; }
      if (!compact) { append(index, value); continue; }
      const nextColumn = Math.floor((index + 0.5) * columns / count);
      if (column !== nextColumn) {
        finishColumn();
        column = nextColumn;
        first = low = high = index;
        lowValue = highValue = value;
        append(index, value);
      } else if (value < lowValue) { low = index; lowValue = value; }
      else if (value > highValue) { high = index; highValue = value; }
      last = index;
      lastValue = value;
    }
    finishSegment();
    offset += values.length;
    ctx.restore();
  }
}
