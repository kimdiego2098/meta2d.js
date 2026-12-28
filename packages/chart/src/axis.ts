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

/** 列表只检查一次时间跨度，具体年月日和换行仅在刻度有空间显示时生成。 */
function axisLabels(values: string[]) {
  const pattern = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::(\d{2})(\.\d+)?)?/;
  const first = values.length ? pattern.exec(values[0]) : null;
  if (first && values.every(value => typeof value === 'string' && pattern.test(value))) {
    const sameDay = values.every(value => value.startsWith(first[1]));
    const sameMinute = sameDay && values.every(value => value.startsWith(first[2], 11));
    const sameSecond = sameMinute && values.every(value => first[3]
      ? value.startsWith(':' + first[3], 16) : value[16] !== ':');
    return {
      lineCount: 2,
      /** 日期跨天或第一列保留完整日期，亚秒窗口才显示小数秒。 */
      read(index: number) {
        const match = pattern.exec(values[index])!;
        const time = match[2] + (sameMinute && match[3] ? ':' + match[3] : '') + (sameSecond && match[4] ? match[4] : '');
        return !sameDay || index === 0 ? [match[1], time] : [time];
      }
    };
  }
  let lineCount = 1;
  for (const value of values) {
    if (typeof value !== 'string' || !value.includes('\n')) continue;
    lineCount = Math.max(lineCount, value.split('\n').length);
  }
  return {
    lineCount,
    /** 非时间分类保留原有多行文字，数值类目也按标签处理。 */
    read: (index: number) => String(values[index] ?? '').split('\n')
  };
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
  const values = pen.xAxisData || [];
  const labels = axisLabels(values);
  const xLabel = pen.xAxis?.axisLabel;
  const xFontSize = xLabel?.fontSize || pen.fontSize || 12;
  const yFontSize = yLabel?.fontSize || pen.fontSize || 12;
  const xLineHeight = Math.max(xFontSize, xFontSize * (xLabel?.lineHeight || pen.lineHeight || 1.2));
  const lineCount = labels.lineCount;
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

  const count = Math.max(values.length, getSeries(pen).reduce((max, series) => Math.max(max, series.length), 0), 1);
  ctx.font = font(pen, 'xAxis');
  ctx.fillStyle = pen.xAxis?.axisLabel?.fontColor || pen.color || '#BFBFBF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  let previousRight = x - 16 * scale;
  let previousCenter = -Infinity;
  values.forEach((_value, index) => {
    const center = rect.x + ((index + 0.5) * rect.width) / count;
    // 时间刻度至少相隔一百个设计像素，只减少标签，不改变系列点位或作者原始时间。
    if (center - previousCenter < 100 * scale || center < previousRight + 16 * scale) return;
    const lines = labels.read(index);
    const half = lines.reduce((largest, line) => Math.max(largest, ctx.measureText(line).width), 0) / 2;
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
