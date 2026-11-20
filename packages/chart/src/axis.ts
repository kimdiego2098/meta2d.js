import { getFont } from '@meta2d/core/src/models/pen/service';
import { ChartPen, getItemName, getRange, getSeries, getNumericValue } from './common';
import { scaleCompute, ScaleResult } from './normalizedAxis';

export interface AxisRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 坐标刻度使用作者的独立轴字体，尺寸仍以画布设计单位计算。 */
function font(pen: ChartPen, axis: 'xAxis' | 'yAxis') {
  const label = pen[axis]?.axisLabel;
  return getFont({
    fontStyle: label?.fontStyle || pen.fontStyle,
    fontWeight: label?.fontWeight || pen.fontWeight,
    fontFamily: label?.fontFamily || pen.fontFamily,
    fontSize: label?.fontSize || pen.fontSize || 12,
    lineHeight: label?.lineHeight || pen.lineHeight,
  });
}

/** 时间轴按当前窗口选择读数密度，完整采样时间仍由原始标签和悬浮提示保留。 */
function timeLabels(values: string[]): string[][] {
  const timestamps = values.map(value => /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2})(\.\d+)?)?/.exec(value));
  if (!timestamps.length || timestamps.some(value => !value)) return values.map(value => value.split('\n'));
  const sameDay = timestamps.every(value => value![1] === timestamps[0]![1]);
  const sameMinute = sameDay && timestamps.every(value => value![2] === timestamps[0]![2]);
  const sameSecond = sameMinute && timestamps.every(value => value![3] === timestamps[0]![3]);
  return timestamps.map((value, index) => {
    const time = value![2] + (sameMinute && value![3] ? ':' + value![3] : '') + (sameSecond && value![4] ? value![4] : '');
    return !sameDay || index === 0 ? [value![1], time] : [time];
  });
}

/** 绘制折线图/柱状图共用的坐标轴，并返回绘图区和刻度范围。 */
export function drawAxis(ctx: CanvasRenderingContext2D, pen: ChartPen): { rect: AxisRect; range: ScaleResult } {
  const scale = (pen.calculative as { scale?: number } | undefined)?.scale || 1;
  // 原点缺省为零，尚未布局的可选尺寸不参与 undefined 算术。
  const x = pen.x ?? 0, y = pen.y ?? 0, width = pen.width ?? 0, height = pen.height ?? 0;
  const basicRange = getRange(pen);
  const range = scaleCompute({
    min: basicRange.min,
    max: basicRange.max,
    splitNumber: pen.splitNumber || 5,
    preferZero: pen.type === 'histogram',
  });
  const split = range.splitNumber || 5;
  // 自动端点使用整洁刻度；作者显式端点同时约束轴标签和所有系列的坐标映射。
  let minimum = pen.min ?? range.min ?? basicRange.min;
  let maximum = pen.max ?? range.max ?? basicRange.max;
  if (maximum <= minimum) {
    if (pen.min !== undefined) maximum = minimum + 1;
    else minimum = maximum - 1;
  }
  range.min = minimum;
  range.max = maximum;
  range.interval = (maximum - minimum) / split;
  const yLabel = pen.yAxis?.axisLabel;
  const labels = timeLabels(pen.xAxisData || []);
  const xLabel = pen.xAxis?.axisLabel;
  const xFontSize = xLabel?.fontSize || pen.fontSize || 12;
  const yFontSize = yLabel?.fontSize || pen.fontSize || 12;
  const xLineHeight = Math.max(xFontSize, xFontSize * (xLabel?.lineHeight || pen.lineHeight || 1.2));
  const lineCount = Math.max(1, ...labels.map(lines => lines.length));
  // 先测完整纵轴文字，再分配绘图区；负号与大数不能伸到图元之外。
  const ticks = Array.from({ length: split + 1 }, (_, index) => String(Number((maximum - index * range.interval!).toPrecision(12))));
  ctx.save();
  ctx.font = font(pen, 'yAxis');
  const labelWidth = Math.max(0, ...ticks.map(value => ctx.measureText(value).width));
  const padding = {
    left: Math.max(Math.min(50, width * 0.15), labelWidth + 10 * scale),
    right: Math.min(20, width * 0.05),
    top: Math.max(Math.min(20, height * 0.1), yFontSize / 2),
    bottom: Math.max(Math.min(35, height * 0.2), 8 * scale + lineCount * xLineHeight),
  };
  const rect: AxisRect = {
    x: x + padding.left,
    y: y + padding.top,
    width: Math.max(1, width - padding.left - padding.right),
    height: Math.max(1, height - padding.top - padding.bottom),
  };

  ctx.lineWidth = 1 * scale;
  ctx.strokeStyle = pen.yAxis?.lineStyle?.color || '#E8EDF4';
  ctx.fillStyle = yLabel?.fontColor || pen.color || '#BFBFBF';
  ctx.font = font(pen, 'yAxis');
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= split; i++) {
    const y = rect.y + (i * rect.height) / split;
    ctx.fillText(ticks[i], rect.x - 10 * scale, y);
    if (i < split) {
      ctx.save();
      ctx.setLineDash(pen.yAxis?.lineStyle?.type === 'dashed' ? [4 * scale, 4 * scale] : pen.yAxis?.lineStyle?.type === 'dotted' ? [1 * scale, 3 * scale] : []);
      ctx.beginPath();
      ctx.moveTo(rect.x, y);
      ctx.lineTo(rect.x + rect.width, y);
      ctx.stroke();
      ctx.restore();
    }
  }

  ctx.setLineDash([]);
  ctx.strokeStyle = pen.xAxis?.lineStyle?.color || '#BFBFBF';
  ctx.lineWidth = (pen.xAxis?.lineStyle?.width || 1) * scale;
  ctx.beginPath();
  ctx.moveTo(rect.x, rect.y + rect.height);
  ctx.lineTo(rect.x + rect.width, rect.y + rect.height);
  ctx.stroke();

  const count = Math.max(labels.length, getSeries(pen).reduce((max, series) => Math.max(max, series.length), 0), 1);
  ctx.font = font(pen, 'xAxis');
  ctx.fillStyle = pen.xAxis?.axisLabel?.fontColor || pen.color || '#BFBFBF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  let previousRight = x - 16 * scale;
  let previousCenter = -Infinity;
  labels.forEach((lines, index) => {
    const center = rect.x + ((index + 0.5) * rect.width) / count;
    // 时间刻度至少相隔一百个设计像素，只减少标签，不改变系列点位或作者原始时间。
    if (center - previousCenter < 100 * scale || center < previousRight + 16 * scale) return;
    const half = Math.max(0, ...lines.map(line => ctx.measureText(line).width)) / 2;
    if (center - half < x || center + half > x + width || center - half < previousRight + 16 * scale) return;
    for (let line = 0; line < lines.length; line++) ctx.fillText(lines[line], center, rect.y + rect.height + 8 * scale + line * xLineHeight);
    previousRight = center + half;
    previousCenter = center;
  });
  ctx.restore();
  return { rect, range };
}

export function getAxisValue(pen: ChartPen, index: number): number {
  return getNumericValue(getSeries(pen).flat()[index] || 0);
}

export { getItemName };
