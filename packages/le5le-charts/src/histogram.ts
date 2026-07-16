import { coordinateAxis } from './coordinateAxis';
import { finiteNumber, getAxisSeries, getSeriesColor } from './chartData';
import { leChartPen } from './common';
import { beforeValue } from './lineChart';

export function histogram(ctx: CanvasRenderingContext2D, pen: leChartPen) {
  if (!pen.onBeforeValue) {
    pen.onBeforeValue = beforeValue;
  }

  const scale = pen.calculative.canvas.store.data.scale;
  const x = pen.calculative.worldRect.x;
  const y = pen.calculative.worldRect.y;
  const h = pen.calculative.worldRect.height;
  const series = getAxisSeries(pen);
  const coordinate = coordinateAxis(ctx, pen);
  const dash = coordinate.dash;
  const normalizedOption = coordinate.normalizedOption;
  const range = normalizedOption.max - normalizedOption.min || 1;
  const itemWidth = Math.max(1, (dash * 4) / 5 / series.length);

  for (let j = 0; j < series.length; j++) {
    const data = series[j];
    ctx.beginPath();
    ctx.fillStyle = getSeriesColor(pen, j);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1 * scale;

    for (let i = 0; i < data.length; i++) {
      const value = finiteNumber(data[i]);
      const currentX = x + (1 + 0.1 * dash) + (dash + 1) * i + itemWidth * j;
      const currentH = ((value - normalizedOption.min) / range) * h;
      const currentY = y + h - currentH;
      ctx.rect(currentX, currentY, Math.max(1, itemWidth - 1), Math.max(1, currentH - 1));
      ctx.stroke();
      ctx.fill();
    }
    ctx.closePath();
  }
}
