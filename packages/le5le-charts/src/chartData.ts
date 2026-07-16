import { leChartPen } from './common';

export const defaultChartColors = [
  '#1890ff',
  '#2FC25B',
  '#FACC14',
  '#c23531',
  '#2f4554',
  '#61a0a8',
  '#d48265',
];

export function finiteNumber(value: any, fallback = 0): number {
  const next = Number(value);
  return Number.isFinite(next) ? next : fallback;
}

export function normalizeNumberSeries(value: any): number[][] {
  let rawSeries = Array.isArray(value) ? value : [];
  if (rawSeries.length && !Array.isArray(rawSeries[0])) {
    rawSeries = [rawSeries];
  }

  const series = rawSeries
    .map((item: any) =>
      Array.isArray(item)
        ? item.map((point) => Number(point)).filter((point) => Number.isFinite(point))
        : []
    )
    .filter((item: number[]) => item.length > 0);

  return series.length ? series : [[0, 1]];
}

export function getAxisSeries(pen: leChartPen): number[][] {
  if (pen.echarts) {
    const echartsSeries = Array.isArray(pen.echarts.option?.series)
      ? pen.echarts.option.series
      : [];
    return normalizeNumberSeries(echartsSeries.map((item: any) => item?.data));
  }

  return normalizeNumberSeries(pen.data);
}

export function getAxisXData(pen: leChartPen, pointCount: number): string[] {
  const data = pen.echarts
    ? pen.echarts.option?.xAxis?.data
    : pen.xAxisData;
  if (Array.isArray(data) && data.length > 0) {
    return data.map((item) => `${item}`);
  }

  return Array.from({ length: Math.max(1, pointCount) }, (_, index) => `${index + 1}`);
}

export function getSeriesColor(pen: leChartPen, index: number): string {
  if (pen.echarts) {
    if (!Array.isArray(pen.echarts.option.color) || !pen.echarts.option.color.length) {
      pen.echarts.option.color = [...defaultChartColors];
    }
    return pen.echarts.option.color[index % pen.echarts.option.color.length];
  }

  if (!Array.isArray(pen.chartsColor) || !pen.chartsColor.length) {
    pen.chartsColor = [...defaultChartColors];
  }
  return pen.chartsColor[index % pen.chartsColor.length];
}

export function getPieSeries(pen: leChartPen): Array<Array<{ name: string; value: number }>> {
  const source = pen.echarts
    ? Array.isArray(pen.echarts.option?.series)
      ? pen.echarts.option.series.map((item: any) => item?.data)
      : []
    : pen.data;

  let rawSeries = Array.isArray(source) ? source : [];
  if (rawSeries.length && !Array.isArray(rawSeries[0])) {
    rawSeries = [rawSeries];
  }

  const series = rawSeries
    .map((items: any) =>
      Array.isArray(items)
        ? items
            .map((item: any, index: number) => ({
              name: item?.name == null ? `${index + 1}` : `${item.name}`,
              value: finiteNumber(item?.value, 0),
            }))
            .filter((item) => item.value > 0)
        : []
    )
    .filter((items: Array<{ name: string; value: number }>) => items.length > 0);

  return series.length ? series : [[{ name: '1', value: 1 }]];
}

export function getPieRadius(pen: leChartPen, index: number, series: any): [string, string] {
  const radius = pen.echarts ? series?.radius : pen.chartsRadius?.[index];
  if (Array.isArray(radius) && radius.length >= 2) {
    return [`${radius[0]}`, `${radius[1]}`];
  }
  return ['0', '70'];
}
