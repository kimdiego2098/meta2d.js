import { ChartPen, getColors, getFiniteNumericValue, getSeries } from './common';
import { drawAxis } from './axis';
import { animatedValues, ChartDrawEnv } from './animate';

/** 绘制分组柱状图。 */
export function histogram(ctx: CanvasRenderingContext2D, pen: ChartPen, env?: ChartDrawEnv) {
  const { rect, range } = drawAxis(ctx, pen);
  const series = getSeries(pen);
  if (!series.length) return;
  const colors = getColors(pen);
  const count = Math.max(pen.xAxisData?.length || 0, ...series.map((item) => item.length), 1);
  const groupWidth = rect.width / count;
  const barWidth = (groupWidth * 0.8) / series.length;
  const min = range.min ?? 0;
  const max = range.max ?? 1;
  const span = Math.max(max - min, Number.EPSILON);
  const bottom = rect.y + rect.height;
  const baseRatio = (0 - min) / span;
  const baseline = bottom - baseRatio * rect.height;
  // 动画对象是柱顶在坐标轴中的比例（0 底部 ~ 1 顶部），每帧再换算成屏幕坐标。
  // 不能直接对屏幕坐标插值：拖动 / 缩放图元会被当成数据变化，过渡中柱子画到图元范围外留下残影。
  // 过渡帧按原序号保留空位，缺测柱从零基线开始。静态导出和实时图表不复制数据。
  let shownRatio: number[] | undefined;
  if (env?.requestFrame && pen.id && pen.chartAnimation !== false) {
    const target: number[] = [];
    for (const values of series) {
      for (const item of values) target.push(((getFiniteNumericValue(item) ?? 0) - min) / span);
    }
    shownRatio = animatedValues(pen, env, target, () => baseRatio);
  }

  let offset = 0;
  series.forEach((values, seriesIndex) => {
    ctx.save();
    ctx.fillStyle = colors[seriesIndex % colors.length];
    // 柱子描边颜色：深色大屏上需与背景一致，默认白色
    ctx.strokeStyle = pen.borderColor || '#fff';
    ctx.lineWidth = Math.max(1, pen.lineWidth || 1);
    values.forEach((item, index) => {
      // 缺测不生成零柱轮廓，真实零值保留原有分组位置。
      const value = getFiniteNumericValue(item);
      if (value === undefined) return;
      const ratio = shownRatio ? shownRatio[offset + index] : (value - min) / span;
      const valueY = bottom - ratio * rect.height;
      const y = Math.min(baseline, valueY);
      const height = Math.abs(valueY - baseline);
      const x = rect.x + index * groupWidth + groupWidth * 0.1 + seriesIndex * barWidth;
      ctx.beginPath();
      ctx.rect(x, y, Math.max(1, barWidth - 1), height);
      ctx.fill();
      ctx.stroke();
    });
    offset += values.length;
    ctx.restore();
  });
}
