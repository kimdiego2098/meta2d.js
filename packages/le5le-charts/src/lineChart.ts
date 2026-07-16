import { coordinateAxis } from './coordinateAxis';
import { finiteNumber, getAxisSeries, getSeriesColor } from './chartData';
import { leChartPen, ReplaceMode } from './common';

export function lineChart(ctx: CanvasRenderingContext2D, pen: leChartPen) {
  if (!pen.onBeforeValue) {
    pen.onBeforeValue = beforeValue;
  }

  const x = pen.calculative.worldRect.x;
  const y = pen.calculative.worldRect.y;
  const h = pen.calculative.worldRect.height;
  const scale = pen.calculative.canvas.store.data.scale;
  const coordinate = coordinateAxis(ctx, pen);
  const dash = coordinate.dash;
  const normalizedOption = coordinate.normalizedOption;
  const series = getAxisSeries(pen);
  const echartsSeries = Array.isArray(pen.echarts?.option?.series)
    ? pen.echarts.option.series
    : [];
  const smooth = pen.echarts
    ? echartsSeries.some((item: any) => item?.smooth)
    : !!pen.smooth;
  const range = normalizedOption.max - normalizedOption.min || 1;

  for (let j = 0; j < series.length; j++) {
    const data = series[j];
    const color = getSeriesColor(pen, j);
    const points = data.map((item, index) => ({
      x: x + (1 + dash / 2) + (dash + 1) * index,
      y: y + h - ((finiteNumber(item) - normalizedOption.min) / range) * h,
    }));

    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.moveTo(points[0].x, points[0].y);

    if (smooth && points.length > 2) {
      for (let i = 0; i < points.length - 1; i++) {
        const current = points[i];
        const next = points[i + 1];
        const before = points[Math.max(i - 1, 0)];
        const after = points[Math.min(i + 2, points.length - 1)];
        const cAx = current.x + (next.x - before.x) / 6;
        const cAy = current.y + (next.y - before.y) / 6;
        const cBx = next.x - (after.x - current.x) / 6;
        const cBy = next.y - (after.y - current.y) / 6;
        ctx.bezierCurveTo(cAx, cAy, cBx, cBy, next.x, next.y);
      }
    } else {
      for (let i = 1; i < points.length; i++) {
        ctx.lineTo(points[i].x, points[i].y);
      }
    }

    ctx.stroke();
    ctx.closePath();
    ctx.save();
    for (const point of points) {
      ctx.beginPath();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2 * scale;
      ctx.arc(point.x, point.y, 4 * scale, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fill();
      ctx.closePath();
    }
    ctx.restore();
  }
}

export function beforeValue(pen: leChartPen, value: any) {
  if (value.xAxisData || value.data || (!value.dataX && !value.dataY)) {
    return value;
  }

  const _xAxisData = Array.isArray(pen.xAxisData) ? pen.xAxisData : [];
  const _data = getAxisSeries(pen);
  const replaceMode = pen.replaceMode;
  let xAxisData = [];
  let data = [];
  if (!replaceMode) {
    xAxisData = [..._xAxisData, ...(Array.isArray(value.dataX) ? value.dataX : [])];
    _data.forEach((item: any, index: number) => {
      const nextData = Array.isArray(value.dataY?.[index]) ? value.dataY[index] : [];
      data.push([...item, ...nextData]);
    });
  } else if (replaceMode === ReplaceMode.Replace) {
    const dataX = Array.isArray(value.dataX) ? value.dataX : [];
    dataX.forEach((item: any, i: number) => {
      const _index = _xAxisData.indexOf(item);
      if (_index < 0) return;
      _data.forEach((d: any, index: number) => {
        d[_index] = value.dataY?.[index]?.[i];
      });
    });
    xAxisData = _xAxisData;
    data = _data;
  } else if (replaceMode === ReplaceMode.ReplaceAll) {
    xAxisData = Array.isArray(value.dataX) ? value.dataX : [];
    data = Array.isArray(value.dataY) ? value.dataY : [];
  }
  delete value.dataX;
  delete value.dataY;
  return Object.assign(value, { xAxisData, data });
}
