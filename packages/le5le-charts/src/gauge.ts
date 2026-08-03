import { getValidValue, leChartPen } from './common';
import {getFont} from "@meta2d/core";
import { finiteNumber } from './chartData';

type GaugeAxisLine = [number, string];

const defaultAxisLine: GaugeAxisLine[] = [
  [0.3, '#67c23a'],
  [0.7, '#e6a23c'],
  [1, '#f56c6c'],
];

/** 时钟格式化器按时区缓存，秒级刷新不重复编译 Intl 规则。 */
const clockFormatters = new Map<string, Intl.DateTimeFormat>();

/** 当前版本时钟只接受系统时间或绑定值两种模式。 */
function clockUsesSystemTime(pen: leChartPen): boolean {
  return (pen.scadaClockMode || 'system') === 'system' && !pen.scadaClockPaused;
}

/** 指定时区的系统时间被拆成稳定数值，非法时区由 UTC 规则兜底为明确失败之外的安全显示。 */
function readClockParts(pen: leChartPen, date = new Date()): { hour: number; minute: number; second: number } {
  const timezone = `${pen.scadaClockTimezone || 'Asia/Shanghai'}`;
  let formatter = clockFormatters.get(timezone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });
    } catch {
      /** 非法时区不能中断 Canvas 绘制，运行态固定显示 UTC 并由文档校验报告原配置。 */
      formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'UTC',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      });
    }
    clockFormatters.set(timezone, formatter);
  }
  const parts = Object.fromEntries(formatter.formatToParts(date).map((item) => [item.type, item.value]));
  return {
    hour: finiteNumber(Number(parts.hour), 0),
    minute: finiteNumber(Number(parts.minute), 0),
    second: finiteNumber(Number(parts.second), 0),
  };
}

/** 系统时钟每次更新只提交三个公开指针字段，不把 Date、格式化器或计时器写入文档。 */
function updateSystemClock(pen: leChartPen): void {
  const time = readClockParts(pen);
  pen.calculative.canvas.parent.setValue(
    {
      id: pen.id,
      hourvalue: time.hour + time.minute / 60,
      minutevalue: time.minute + time.second / 60,
      secondvalue: time.second,
    },
    { render: true, doEvent: false }
  );
}

function normalizeAxisLine(value: any): GaugeAxisLine[] {
  if (Array.isArray(value) && Array.isArray(value[0])) {
    const lines = value
      .map((item) => [finiteNumber(item?.[0], 1), `${item?.[1] || '#1890ff'}`] as GaugeAxisLine)
      .filter((item) => item[0] > 0);
    return lines.length ? lines : [...defaultAxisLine];
  }

  if (Array.isArray(value) && value.length >= 2) {
    return [[finiteNumber(value[0], 1), `${value[1] || '#1890ff'}`]];
  }

  return [...defaultAxisLine];
}

//仪表全盘
export function gauge(ctx: CanvasRenderingContext2D, pen: leChartPen): void {
  if (!pen.onAdd) {
    pen.onAdd = onAdd;
    pen.onDestroy = onDestroy;
    pen.onClick = onclick;
  }
  if (pen.isClock && clockUsesSystemTime(pen) && !pen.calculative.stateHidden && !pen.calculative.interval) pen.onAdd(pen);
  if (pen.isClock && (!clockUsesSystemTime(pen) || pen.calculative.stateHidden) && pen.calculative.interval) pen.onDestroy(pen);
  const x = pen.calculative.worldRect.x;
  const y = pen.calculative.worldRect.y;
  const w = pen.calculative.worldRect.width;
  const h = pen.calculative.worldRect.height;
  let scale = pen.calculative.canvas.store.data.scale;

  let basicConfigure = {
    startAngle: 225,
    endAngle: -45,
    min: 0,
    max: 100,
    value: 0,
    unit: '%',
    splitNumber: 10,
  };
  //对echarts写法做兼容性处理
  if (pen.echarts && pen.echarts.option) {
    let series = Array.isArray(pen.echarts.option.series)
      ? pen.echarts.option.series[0]
      : undefined;
    if (series) {
      pen.startAngle = series.startAngle || basicConfigure.startAngle;
      pen.endAngle = series.endAngle || basicConfigure.endAngle;
      pen.min = finiteNumber(series.min, basicConfigure.min);
      pen.max = finiteNumber(series.max, basicConfigure.max);
      pen.axisLine = series.axisLine?.lineStyle?.color;
      pen.unit = series.detail?.formatter?.replace?.('{value}', '') || pen.unit;
      pen.value = finiteNumber(series.data?.[0]?.value, pen.value || 0);
      pen.splitNumber = finiteNumber(series.splitNumber, basicConfigure.splitNumber);
    }
  }

  pen = { ...basicConfigure, ...pen };
  pen.min = finiteNumber(pen.min, basicConfigure.min);
  pen.max = finiteNumber(pen.max, basicConfigure.max);
  if (pen.max === pen.min) {
    pen.max = pen.min + 100;
  }
  pen.value = finiteNumber(pen.value, pen.min);
  pen.value = Math.min(pen.max, Math.max(pen.min, pen.value));
  pen.splitNumber = Math.max(1, finiteNumber(pen.splitNumber, basicConfigure.splitNumber));
  /** 原生图表工作区的颜色方案必须直接替换仪表分段颜色，不能只写入文档而不参与绘制。 */
  const chartPalette = Array.isArray(pen.chartsColor)
    ? pen.chartsColor.filter((color): color is string => typeof color === 'string' && color.length > 0)
    : [];
  const normalizedAxisLine = normalizeAxisLine(pen.axisLine);
  const axisLine = chartPalette.length
    ? normalizedAxisLine.map((item, index) => [item[0], chartPalette[index % chartPalette.length]] as GaugeAxisLine)
    : normalizedAxisLine;
  pen.axisLine = axisLine as any;
  let r = w > h ? ((h / 2) * 9) / 10 : ((w / 2) * 9) / 10;
  let centerX = x + w / 2;
  let centerY = y + h / 2;
  let value = pen.value;
  let pointColor: string = axisLine[axisLine.length - 1]?.[1] || '#1890ff';
  let gap = pen.startAngle - pen.endAngle;
  let bgColor = pen.background || '#E6EBF8';

  //绘制背景
  ctx.strokeStyle = bgColor;
  let bgLineWidth = r / 10;
  ctx.lineWidth = bgLineWidth;
  ctx.beginPath();
  ctx.lineCap = 'round';
  ctx.arc(
    centerX,
    centerY,
    r,
    (-pen.startAngle / 180) * Math.PI,
    (-pen.endAngle / 180) * Math.PI
  );
  ctx.stroke();
  ctx.closePath();

  let bili = 0;
  if (axisLine && !pen.isClock) {
    for (let i = axisLine.length - 1; i >= 0; i--) {
      if (axisLine[i][0] * (pen.max - pen.min) < value) {
        bili = axisLine[i][0];
      } else {
        bili = (value - pen.min) / (pen.max - pen.min);
        pointColor = axisLine[i][1];
      }
      ctx.beginPath();
      ctx.strokeStyle = axisLine[i][1];
      ctx.arc(
        centerX,
        centerY,
        r,
        (-pen.startAngle / 180) * Math.PI,
        ((-pen.startAngle + bili * gap) / 180) * Math.PI
      );
      ctx.stroke();
      ctx.closePath();
    }
  }
  ctx.lineCap = 'butt';
  //主刻度线
  let dashWidth = 2 * scale;
  let mainR = r - bgLineWidth;
  if (mainR < 0) {
    mainR = 0;
  }
  let arcLength = (gap / 180) * Math.PI * mainR;

  let dash = (arcLength - dashWidth * pen.splitNumber) / pen.splitNumber;
  let offsetAngle = ((gap / 180) * Math.PI * dashWidth) / 2 / arcLength;

  ctx.beginPath();
  ctx.strokeStyle = pen.color || '#999999';
  ctx.lineWidth = r / 20;
  ctx.setLineDash([dashWidth, dash]);
  ctx.arc(
    centerX,
    centerY,
    mainR,
    (-pen.startAngle / 180) * Math.PI - offsetAngle,
    (-pen.endAngle / 180) * Math.PI + offsetAngle
  );
  ctx.stroke();
  ctx.closePath();

  //从刻度线
  let fromDashWidth = 1 * scale;
  let fromR = r - bgLineWidth;
  if (fromR < 0) {
    fromR = 0;
  }
  let fromArcLength = (gap / 180) * Math.PI * fromR;

  let fromDash =
    (fromArcLength - fromDashWidth * 5 * pen.splitNumber) / 5 / pen.splitNumber;
  let fromOffsetAngle =
    ((gap / 180) * Math.PI * fromDashWidth) / 2 / fromArcLength;

  ctx.beginPath();
  ctx.strokeStyle = pen.color || '#999999';
  ctx.lineWidth = r / 40;
  ctx.setLineDash([fromDashWidth, fromDash]);
  ctx.arc(
    centerX,
    centerY,
    fromR,
    (-pen.startAngle / 180) * Math.PI - fromOffsetAngle,
    (-pen.endAngle / 180) * Math.PI + fromOffsetAngle
  );
  ctx.stroke();
  ctx.closePath();

  //绘制文字
  ctx.beginPath();
  let valueGap = pen.max - pen.min;
  let interval = valueGap / pen.splitNumber;
  let fontOption = {
    fontStyle: pen.tickLabel?.fontStyle || pen.calculative.fontStyle,
    textDecoration: pen.tickLabel?.textDecoration || pen.textDecoration,
    fontWeight: pen.tickLabel?.fontWeight || pen.calculative.fontWeight,
    fontFamily: pen.tickLabel?.fontFamily || pen.calculative.fontFamily,
    fontSize: (pen.tickLabel?.fontSize || pen.calculative.fontSize) * scale,
    lineHeight: pen.tickLabel?.lineHeight || pen.calculative.lineHeight,
  };
  ctx.font = getFont(fontOption);
  let textR = r - bgLineWidth - r / 20;
  for (let i = 0; i <= pen.splitNumber; i++) {
    if (Math.abs(pen.startAngle) + Math.abs(pen.endAngle) === 360) {
      //形成一个圆形
      if (i == 0) continue;
    }
    let angle = pen.startAngle - ((interval * i) / valueGap) * gap;
    let width = Math.cos((angle / 180) * Math.PI);
    let height = Math.sin((angle / 180) * Math.PI);
    ctx.fillStyle = pen.tickLabel?.color || '#999999';
    if (width > 0.02) {
      ctx.textAlign = 'end';
    } else if (width < -0.02) {
      ctx.textAlign = 'start';
    } else {
      ctx.textAlign = 'center';
    }
    if (height > 0.02) {
      ctx.textBaseline = 'top';
    } else if (height < -0.02) {
      ctx.textBaseline = 'bottom';
    } else {
      ctx.textBaseline = 'middle';
    }
    ctx.fillText(
      getValidValue(interval * i + pen.min, 1),
      centerX + textR * width,
      centerY - textR * height
    );
    ctx.fill();
  }
  ctx.closePath();

  //绘制指针

  let pointNum = 1;
  let valueArray = ['value'];
  if (pen.isClock) {
    pointNum = 3;
    valueArray = ['hourvalue', 'minutevalue', 'secondvalue'];
  }
  if (pen.isClock) {
    for (let i = 0; i < pointNum; i++) {
      const clockRange = i === 0 ? 12 : 60;
      const clockValue = i === 0 ? finiteNumber(pen[valueArray[i]], 0) % 12 : finiteNumber(pen[valueArray[i]], 0);
      const currentAngle = ((pen.startAngle - (clockValue / clockRange) * gap) / 180) * Math.PI;
      let pointerR = (4 / 5) * r;
      if (valueArray[i] === 'hourvalue') {
        pointerR = (3 / 5) * r;
      }
      if (valueArray[i] === 'minutevalue') {
        pointerR = (3.5 / 5) * r;
      }
      let pointerHalfW = (r * 1) / 40;
      ctx.beginPath();
      ctx.setLineDash([]);
      ctx.lineWidth = r / (i + 1) / 20;
      ctx.strokeStyle = pen.color || '#999999';
      ctx.moveTo(
        centerX - pointerHalfW * 3 * Math.cos(currentAngle),
        centerY + pointerHalfW * 3 * Math.sin(currentAngle)
      );
      ctx.lineTo(
        centerX + pointerR * Math.cos(currentAngle),
        centerY - pointerR * Math.sin(currentAngle)
      );
      ctx.stroke();
    }
  } else {
    let currentAngle =
      ((pen.startAngle - ((value - pen.min) / (pen.max - pen.min)) * gap) /
        180) *
      Math.PI;
    let pointerR = (4 / 5) * r;
    let pointerHalfW = (r * 1) / 40;
    ctx.beginPath();
    ctx.setLineDash([]);
    ctx.lineWidth = 2;
    ctx.fillStyle = pointColor;
    ctx.moveTo(
      centerX - pointerHalfW * 3 * Math.cos(currentAngle),
      centerY + pointerHalfW * 3 * Math.sin(currentAngle)
    );
    ctx.lineTo(
      centerX + pointerHalfW * Math.cos(currentAngle - Math.PI / 2),
      centerY - pointerHalfW * Math.sin(currentAngle - Math.PI / 2)
    );
    ctx.lineTo(
      centerX + pointerR * Math.cos(currentAngle),
      centerY - pointerR * Math.sin(currentAngle)
    );
    ctx.lineTo(
      centerX + pointerHalfW * Math.cos(currentAngle + Math.PI / 2),
      centerY - pointerHalfW * Math.sin(currentAngle + Math.PI / 2)
    );
    ctx.lineTo(
      centerX - pointerHalfW * 3 * Math.cos(currentAngle),
      centerY + pointerHalfW * 3 * Math.sin(currentAngle)
    );
    ctx.fill();
  }
  //文字描述

  ctx.beginPath();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let titleOption = {
    fontStyle: pen.titleLabel?.fontStyle || pen.calculative.fontStyle,
    textDecoration: pen.titleLabel?.textDecoration || pen.textDecoration,
    fontWeight: pen.titleLabel?.fontWeight || pen.calculative.fontWeight,
    fontFamily: pen.titleLabel?.fontFamily || pen.calculative.fontFamily,
    fontSize: (pen.titleLabel?.fontSize || pen.calculative.fontSize) * scale,
    lineHeight: pen.titleLabel?.lineHeight || pen.calculative.lineHeight,
  };
  ctx.font = getFont(titleOption);
  ctx.fillStyle = pen.titleLabel?.color || pointColor;
  if (pen.isClock) {
    const rawHour = Math.floor(finiteNumber(pen.hourvalue, 0));
    const displayHour = pen.scadaClockHourFormat === 24 ? rawHour : rawHour % 12 || 12;
    ctx.fillText(
      ('0' + displayHour).slice(-2) +
        ':' +
        ('0' + Math.floor(finiteNumber(pen.minutevalue, 0))).slice(-2) +
        ':' +
        ('0' + Math.floor(finiteNumber(pen.secondvalue, 0))).slice(-2),
      centerX,
      centerY + r / 2
    );
  } else {
    ctx.fillText(`${getValidValue(value, 1) ?? 0} ${pen.unit || ''}`, centerX, centerY + r / 2);
  }
  ctx.fill();

  if (pen.isClock) {
    ctx.beginPath();
    ctx.fillStyle = pen.color || '#999999';
    ctx.strokeStyle = '#ffffff';
    ctx.arc(centerX, centerY, r / 20, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fill();
    ctx.closePath();
  }
}

function onAdd(pen: leChartPen) {
  if (pen.isClock) {
    if (!clockUsesSystemTime(pen) || pen.calculative.interval) return;
    /** 先登记计时器再提交首次数值，setValue 触发的同步重绘不会重复进入 onAdd。 */
    pen.calculative.interval = setInterval(() => updateSystemClock(pen), 1000);
    updateSystemClock(pen);
  } else {
    const min = finiteNumber(pen.min, 0);
    const tem = finiteNumber(pen.value, min);
    pen.value = min;
    pen.frames = [
      {
        duration: 2000,
        value: tem,
      },
    ];
    pen.calculative.canvas.parent.startAnimate(pen.id);
    pen.calculative.settleTimeout = setTimeout(() => {
      pen.value = tem;
    }, 1000);
  }
}

function onDestroy(pen: any) {
  if (pen.calculative?.interval) {
    clearInterval(pen.calculative.interval);
    pen.calculative.interval = undefined;
  }
  if (pen.calculative?.settleTimeout) {
    clearTimeout(pen.calculative.settleTimeout);
    pen.calculative.settleTimeout = undefined;
  }
}

function onclick(pen: any) {
  if (pen.isClock) {
    pen.onDestroy(pen);
    pen.onAdd(pen);
  }
}
