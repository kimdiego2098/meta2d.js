import type { Pen } from '@meta2d/core';

/** 坐标轴样式配置。 */
export interface AxisConfig {
  lineStyle?: { color?: string; width?: number; type?: string };
  axisLabel?: {
    fontSize?: number;
    fontColor?: string;
    textDecoration?: string;
    fontStyle?: string;
    fontWeight?: string;
    fontFamily?: string;
    lineHeight?: number;
  };
}

export interface LabelConfig {
  fontSize?: number;
  fontColor?: string;
  fontStyle?: string;
  textDecoration?: string;
  fontWeight?: string;
  fontFamily?: string;
  lineHeight?: number;
}
export interface TickLabelConfig extends LabelConfig {
  show?: boolean;
  labelLine?: { show?: boolean };
  color?: string;
}

export interface TitleLabelConfig extends LabelConfig {
  color?: string;
}

export type ChartValue = number | string | { name?: string; value?: number | string };
export type ChartSeries = ChartValue[];

export enum ReplaceMode {
  Add,
  Replace,
  ReplaceAll,
}

export interface ChartPen extends Pen {
  data?: ChartSeries[] | ChartSeries;
  xAxisData?: string[];
  chartsColor?: string[];
  chartsRadius?: Array<Array<string | number>>;
  smooth?: boolean;
  replaceMode?: ReplaceMode;
  min?: number;
  max?: number;
  splitNumber?: number;
  startAngle?: number;
  endAngle?: number;
  value?: number;
  unit?: string;
  isClock?: boolean;
  hourvalue?: number;
  minutevalue?: number;
  secondvalue?: number;
  axisLine?: Array<[number, string]>;
  xAxis?: AxisConfig;
  yAxis?: AxisConfig;
  tickLabel?: TickLabelConfig;
  titleLabel?: TitleLabelConfig;
  /** 数据过渡动画，默认开启；false 关闭 */
  chartAnimation?: boolean;
}

export const defaultColors = ['#1890ff', '#2fc25b', '#facc14', '#c23531', '#2f4554', '#61a0a8', '#d48265'];

export function getColors(pen: ChartPen): string[] {
  return pen.chartsColor?.length ? pen.chartsColor : defaultColors;
}

/** 缺测与非法采样保持缺失身份，数值零和完整数值字符串仍是有效采样。 */
export function getFiniteNumericValue(value: unknown): number | undefined {
  const raw = typeof value === 'object' && value !== null ? Reflect.get(value, 'value') : value;
  if (typeof raw !== 'number' && (typeof raw !== 'string' || !raw.trim())) return undefined;
  const result = Number(raw);
  return Number.isFinite(result) ? result : undefined;
}

/** 饼图等累计值消费者把无贡献项计为零，坐标与热力图使用上面的缺测合同。 */
export function getNumericValue(value: ChartValue): number {
  return getFiniteNumericValue(value) ?? 0;
}

export function getItemName(value: ChartValue, index: number): string {
  if (typeof value === 'object' && value !== null && value.name !== undefined) {
    return String(value.name);
  }
  return String(value ?? index);
}

export function getSeries(pen: ChartPen): ChartSeries[] {
  if (!Array.isArray(pen.data) || !pen.data.length) {
    return [];
  }
  const first = pen.data[0];
  return Array.isArray(first) ? (pen.data as ChartSeries[]) : [pen.data as ChartSeries];
}

/** 柱图自动量程包含零基线，折线按有效采样取范围，作者显式端点保持优先。 */
export function getRange(pen: ChartPen) {
  // 逐点收集有限端点，不展开采样数组为函数参数。多条满容量曲线不会超过引擎调用栈。
  let low = Infinity, high = -Infinity;
  if (pen.min == null || pen.max == null) {
    for (const series of getSeries(pen)) {
      for (const item of series) {
        const value = getFiniteNumericValue(item);
        if (value === undefined) continue;
        if (value < low) low = value;
        if (value > high) high = value;
      }
    }
  }
  if (low === Infinity) { low = 0; high = 1; }
  if (pen.type === 'histogram') { low = Math.min(0, low); high = Math.max(0, high); }
  const min = pen.min ?? low;
  const max = pen.max ?? high;
  return { min, max: max === min ? min + 1 : max };
}

export function parseRadius(value: string | number | undefined, total: number, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // 数字配置沿用 2.0 行为按像素解释，字符串百分比按环形半径比例解释。
    return value;
  }
  if (typeof value === 'string' && value.trim().endsWith('%')) {
    return (Number.parseFloat(value) / 100) * total;
  }
  return fallback;
}
