import { getFont } from '@meta2d/core';
import { getPieRadius, getPieSeries, getSeriesColor } from './chartData';
import { leChartPen, ReplaceMode } from './common';

/** 把十六进制扇区颜色压暗为挤出侧面颜色，其他 CSS 色值保持原样。 */
function darkenPieColor(color: string): string {
  const matched = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color);
  if (!matched) {
    return color;
  }
  const red = Math.round(parseInt(matched[1], 16) * 0.68).toString(16).padStart(2, '0');
  const green = Math.round(parseInt(matched[2], 16) * 0.68).toString(16).padStart(2, '0');
  const blue = Math.round(parseInt(matched[3], 16) * 0.68).toString(16).padStart(2, '0');
  return `#${red}${green}${blue}`;
}

/** 绘制当前扇区位于下半圆的外侧挤出面，顶部扇面随后覆盖接缝。 */
function drawPieDepth(
  ctx: CanvasRenderingContext2D,
  color: string,
  centerX: number,
  centerY: number,
  radius: number,
  beforeAngle: number,
  afterAngle: number,
  depth: number
) {
  const visibleFrom = Math.max(beforeAngle, Math.PI / 2);
  const visibleTo = Math.min(afterAngle, Math.PI * 1.5);
  if (depth <= 0 || visibleFrom >= visibleTo) {
    return;
  }
  ctx.beginPath();
  ctx.fillStyle = darkenPieColor(color);
  ctx.moveTo(
    centerX + radius * Math.sin(visibleFrom),
    centerY - radius * Math.cos(visibleFrom)
  );
  ctx.arc(
    centerX,
    centerY,
    radius,
    -Math.PI / 2 + visibleFrom,
    -Math.PI / 2 + visibleTo
  );
  ctx.lineTo(
    centerX + radius * Math.sin(visibleTo),
    centerY - radius * Math.cos(visibleTo) + depth
  );
  ctx.arc(
    centerX,
    centerY + depth,
    radius,
    -Math.PI / 2 + visibleTo,
    -Math.PI / 2 + visibleFrom,
    true
  );
  ctx.closePath();
  ctx.fill();
}

export function pieChart(ctx: CanvasRenderingContext2D, pen: leChartPen) {
  if (!pen.onBeforeValue) {
    pen.onBeforeValue = beforeValue;
  }

  const scale = pen.calculative.canvas.store.data.scale;
  const x = pen.calculative.worldRect.x;
  const y = pen.calculative.worldRect.y;
  const w = pen.calculative.worldRect.width;
  const h = pen.calculative.worldRect.height;
  const isEcharts = !!pen.echarts;
  const sourceSeries = Array.isArray(pen.echarts?.option?.series)
    ? pen.echarts.option.series
    : [];
  const seriesArray = getPieSeries(pen);
  let colorOffset = 0;

  for (let ser = 0; ser < seriesArray.length; ser++) {
    const series = seriesArray[ser];
    const source = isEcharts ? sourceSeries[ser] : undefined;
    const depth = Math.max(0, Math.min(Number(pen.chartsDepth) || 0, h / 3)) * scale;
    let r = w / 2;
    if (h - depth < w) {
      r = (h - depth) / 2;
    }
    const centerX = x + w / 2;
    const centerY = y + (h - depth) / 2;
    const sum = series.reduce((prev, curr) => prev + curr.value, 0);
    const [fromRadius, toRadius] = getPieRadius(pen, ser, source);
    const fromR = (r * parseFloat(fromRadius)) / 100;
    const toR = (r * parseFloat(toRadius)) / 100;

    if (!sum || fromR > toR) {
      colorOffset += series.length;
      continue;
    }

    let beforeAngle = 0;
    let afterAngle = 0;
    const label = source?.label || {};
    const labelLine = source?.labelLine || {};
    const showLabel = isEcharts
      ? label.show !== false
      : pen.tickLabel?.show ?? true;
    const showLabelLine = isEcharts
      ? labelLine.show !== false
      : pen.tickLabel?.labelLine?.show ?? true;

    /** 侧面按扇区顺序先绘制，顶面会自然遮住上缘并保留真实深度。 */
    if (depth > 0) {
      let depthStartAngle = 0;
      for (let index = 0; index < series.length; index++) {
        const item = series[index];
        const depthEndAngle = depthStartAngle + (Math.PI * 2 * item.value) / sum;
        drawPieDepth(ctx, getSeriesColor(pen, colorOffset + index), centerX, centerY, toR, depthStartAngle, depthEndAngle, depth);
        depthStartAngle = depthEndAngle;
      }
    }

    ctx.lineWidth = (isEcharts ? source?.itemStyle?.borderWidth || 2 : 2) * scale;
    ctx.strokeStyle = isEcharts ? source?.itemStyle?.borderColor || '#fff' : '#fff';

    for (let index = 0; index < series.length; index++) {
      const item = series[index];
      const color = getSeriesColor(pen, colorOffset + index);
      afterAngle += (Math.PI * 2 * item.value) / sum;
      ctx.beginPath();
      ctx.fillStyle = color;
      ctx.moveTo(
        centerX + fromR * Math.sin(afterAngle),
        centerY - fromR * Math.cos(afterAngle)
      );
      ctx.arc(
        centerX,
        centerY,
        fromR,
        -Math.PI / 2 + afterAngle,
        -Math.PI / 2 + beforeAngle,
        true
      );
      ctx.lineTo(
        centerX + toR * Math.sin(beforeAngle),
        centerY - toR * Math.cos(beforeAngle)
      );
      ctx.arc(
        centerX,
        centerY,
        toR,
        -Math.PI / 2 + beforeAngle,
        -Math.PI / 2 + afterAngle
      );
      ctx.lineTo(
        centerX + fromR * Math.sin(afterAngle),
        centerY - fromR * Math.cos(afterAngle)
      );
      ctx.stroke();
      ctx.fill();
      ctx.closePath();

      const centerAngle = (beforeAngle + afterAngle) / 2;
      let textX = centerX + (toR + 10 * scale) * Math.sin(centerAngle);
      let textY = centerY - (toR + 10 * scale) * Math.cos(centerAngle);
      const inside = isEcharts && ['inner', 'inside'].includes(label.position);
      if (inside) {
        ctx.fillStyle = '#ffffff';
        textX = centerX + ((toR - fromR) / 2) * Math.sin(centerAngle);
        textY = centerY - ((toR - fromR) / 2) * Math.cos(centerAngle);
      } else {
        ctx.fillStyle = color;
      }

      if (showLabelLine && !inside) {
        ctx.beginPath();
        ctx.strokeStyle = color;
        ctx.moveTo(
          centerX + toR * Math.sin(centerAngle),
          centerY - toR * Math.cos(centerAngle)
        );
        ctx.lineTo(textX, textY);
      }

      const fontOption = {
        fontStyle: pen.tickLabel?.fontStyle || pen.calculative.fontStyle,
        fontWeight: pen.tickLabel?.fontWeight || pen.calculative.fontWeight,
        fontFamily: pen.tickLabel?.fontFamily || pen.calculative.fontFamily,
        lineHeight: pen.tickLabel?.lineHeight || pen.calculative.lineHeight,
        fontSize: (pen.tickLabel?.fontSize || pen.calculative.fontSize) * scale,
      };
      ctx.font = getFont(fontOption);
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';

      if (centerAngle > Math.PI) {
        if (!inside) {
          ctx.textAlign = 'end';
        }
        if (showLabelLine && !inside) {
          ctx.lineTo(textX - 5 * scale, textY);
        }
        if (showLabel) {
          ctx.fillText(item.name, textX - (inside ? 0 : 5 * scale), textY);
        }
      } else {
        if (!inside) {
          ctx.textAlign = 'start';
        }
        if (showLabelLine && !inside) {
          ctx.lineTo(textX + 5 * scale, textY);
        }
        if (showLabel) {
          ctx.fillText(item.name, textX + (inside ? 0 : 5 * scale), textY);
        }
      }

      if (showLabelLine && !inside) {
        ctx.stroke();
        ctx.closePath();
      }
      ctx.strokeStyle = isEcharts ? source?.itemStyle?.borderColor || '#fff' : '#fff';
      beforeAngle = afterAngle;
    }

    colorOffset += series.length;
  }
}

function beforeValue(pen: leChartPen, value: any) {
  if (value.data || (!value.dataX && !value.dataY)) {
    return value;
  }

  const _data = getPieSeries(pen);
  const replaceMode = pen.replaceMode;
  let data = [];
  if (!replaceMode) {
    _data.forEach((item: any, index: number) => {
      const nextData = Array.isArray(value.dataY?.[index]) ? value.dataY[index] : [];
      data.push([...item, ...nextData]);
    });
  } else if (replaceMode === ReplaceMode.Replace) {
    const dataY = Array.isArray(value.dataY) ? value.dataY : [];
    dataY.forEach((item: any, index: number) => {
      if (!Array.isArray(item)) return;
      item.forEach((_innerItem: any) => {
        const match = _data[index]?.find((_i: any) => _i.name === _innerItem.name);
        if (match) {
          match.value = _innerItem.value;
        }
      });
    });
    data = _data;
  } else if (replaceMode === ReplaceMode.ReplaceAll) {
    data = Array.isArray(value.dataY) ? value.dataY : [];
  }
  delete value.dataX;
  delete value.dataY;
  return Object.assign(value, { data });
}
