import { makeSafeFn } from '@meta2d/core';

/** 绘制时间控件并确保刷新计时器只存在于运行时计算状态。 */
export function time(pen: any, ctx?: CanvasRenderingContext2D): Path2D {
  const path = !ctx ? new Path2D() : ctx;
  const { x, y, width, height } = pen.calculative.worldRect;
  path.rect(x, y, width, height);

  if (!pen.onAdd) {
    pen.onAdd = onAdd;
    pen.onDestroy = onDestroy;
    if (pen.calculative.interval) {
      pen.onDestroy(pen);
      pen.onAdd(pen);
    }
  }
  if (!pen.calculative.interval) {
    pen.onAdd(pen);
  }

  if (path instanceof Path2D) return path;
  return;
}

/** 按图元格式配置生成当前时间文本。 */
function formatTime(pen: any) {
  //更多 https://blog.csdn.net/Endeavorseven/article/details/101310628
  const weeks = ['天', '一', '二', '三', '四', '五', '六'];
  const now = new Date();
  const year = now.getFullYear();
  let pad = '';
  if (pen.fillZero) {
    pad = '0';
  }
  const month = (now.getMonth() + 1 + '').padStart(2, pad);
  const day = (now.getDate() + '').padStart(2, pad);
  const week = now.getDay();
  const hours = (now.getHours() + '').padStart(2, pad);
  const minutes = (now.getMinutes() + '').padStart(2, pad);
  const seconds = (now.getSeconds() + '').padStart(2, pad);
  if (!pen.timeFormat) {
    return `${year}:${month}:${day} ${hours}:${minutes}:${seconds} 星期${weeks[week]}`;
  }
  let fn = makeSafeFn(
    pen.calculative?.canvas?.store?.options,
    'year',
    'month',
    'day',
    'week',
    'hours',
    'minutes',
    'seconds',
    `return ${pen.timeFormat}`
  );
  const time = fn(year, month, day, weeks[week], hours, minutes, seconds);
  fn = null;
  return time;
}

/** 启动时间控件刷新，并避免把宿主计时器句柄写入持久化图元。 */
function onAdd(pen: any) {
  pen.calculative.interval = setInterval(() => {
    const text = formatTime(pen);
    pen.calculative.canvas.parent.setValue(
      { id: pen.id, text },
      { history: false, doEvent: false, render: false }
    );
    pen.calculative.canvas.render();
  }, pen.timeout || 1000);
}

/** 销毁时间控件时释放运行时计时器。 */
function onDestroy(pen: any) {
  if (pen.calculative?.interval) {
    clearInterval(pen.calculative.interval);
    pen.calculative.interval = undefined;
  }
}
