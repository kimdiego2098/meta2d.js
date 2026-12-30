import { ChartPen, getColors, getItemName, getNumericValue, getSeries, parseRadius } from './common';
import { animatedValues, ChartDrawEnv } from './animate';

const START_ANGLE = -Math.PI / 2;

/** 绘制单环或多环饼图，并支持标签及引导线。 */
export function pieChart(ctx: CanvasRenderingContext2D, pen: ChartPen, env?: ChartDrawEnv) {
  const series = getSeries(pen);
  if (!series.length) return;
  // 扇区等待有效布局尺寸，避免缺失尺寸生成 NaN；未指定原点时按画布原点绘制。
  const width = pen.width ?? 0, height = pen.height ?? 0;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
  const colors = getColors(pen);
  const centerX = (pen.x ?? 0) + width / 2;
  const centerY = (pen.y ?? 0) + height / 2;
  const baseRadius = Math.min(width, height) / 2;

  // 只有过渡帧才需要缓存累计结束角；实时画布和导出直接按本环总量计算。
  let shownEnds: number[] | undefined;
  if (env?.requestFrame && pen.id && pen.chartAnimation !== false) {
    const targetEnds: number[] = [];
    for (const items of series) {
      const total = items.reduce<number>((sum, item) => sum + Math.max(0, getNumericValue(item)), 0);
      let end = START_ANGLE;
      for (const item of items) {
        if (total) end += Math.max(0, getNumericValue(item)) / total * Math.PI * 2;
        targetEnds.push(end);
      }
    }
    shownEnds = animatedValues(pen, env, targetEnds, () => START_ANGLE);
  }

  let colorIndex = 0;
  let offset = 0;
  series.forEach((items, seriesIndex) => {
    const seriesOffset = offset;
    offset += items.length;
    const radius = pen.chartsRadius?.[seriesIndex] || [];
    const inner = parseRadius(radius[0], baseRadius, series.length > 1 ? (baseRadius * seriesIndex) / series.length : 0);
    const outer = parseRadius(radius[1], baseRadius, (baseRadius * (seriesIndex + 1)) / series.length);
    if (outer <= inner) return;
    // 空环不占用下一环的调色板编号，过渡期间按本帧的末角判断是否已经收拢。
    let total = 0;
    if (shownEnds) {
      if (!items.length || shownEnds[offset - 1] <= START_ANGLE) return;
    } else {
      total = items.reduce<number>((sum, item) => sum + Math.max(0, getNumericValue(item)), 0);
      if (!total) return;
    }
    let start = START_ANGLE;
    items.forEach((item, itemIndex) => {
      const end = shownEnds ? shownEnds[seriesOffset + itemIndex] : start + Math.max(0, getNumericValue(item)) / total * Math.PI * 2;
      const color = colors[colorIndex++ % colors.length];
      // 零面积扇区不画标签，仍消费调色板编号，保留小于一个像素的真实非零占比。
      if (end <= start) {
        start = end;
        return;
      }
      ctx.save();
      ctx.beginPath();
      ctx.arc(centerX, centerY, outer, start, end);
      ctx.arc(centerX, centerY, inner, end, start, true);
      ctx.closePath();
      ctx.fillStyle = color;
      // 扇区分隔线颜色：深色大屏上需与背景一致，默认白色
      ctx.strokeStyle = pen.borderColor || '#fff';
      ctx.lineWidth = Math.max(1, pen.lineWidth || 2);
      ctx.fill();
      ctx.stroke();
      const angle = (start + end) / 2;
      const labelLine = pen.tickLabel?.labelLine?.show !== false;
      const showLabel = pen.tickLabel?.show !== false;
      const inside = !!(pen.tickLabel as any)?.position && ['inner', 'inside'].includes((pen.tickLabel as any).position);
      const labelRadius = inside ? (inner + outer) / 2 : outer + 10;
      const lx = centerX + labelRadius * Math.cos(angle);
      const ly = centerY + labelRadius * Math.sin(angle);
      if (!inside && labelLine) {
        ctx.beginPath();
        ctx.moveTo(centerX + outer * Math.cos(angle), centerY + outer * Math.sin(angle));
        ctx.lineTo(lx, ly);
        ctx.strokeStyle = color;
        ctx.stroke();
      }
      if (showLabel) {
        ctx.fillStyle = inside ? '#fff' : pen.tickLabel?.color || pen.color || '#666';
        ctx.font = `${pen.tickLabel?.fontSize || pen.fontSize || 12}px ${pen.tickLabel?.fontFamily || pen.fontFamily || 'Arial'}`;
        ctx.textAlign = Math.cos(angle) < 0 ? 'right' : 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(getItemName(item, 0), lx + (inside ? 0 : Math.cos(angle) < 0 ? -5 : 5), ly);
      }
      ctx.restore();
      start = end;
    });
  });
}
