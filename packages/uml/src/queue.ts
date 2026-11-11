import { Pen } from '@meta2d/core';
/** 绘制队列外框、出口连线和作者配置的多层填充。 */
export function flowQueue(ctx: CanvasRenderingContext2D, pen: Pen) {
  const { x, y, width, height, ex, ey } = pen;

  ctx.beginPath();
  ctx.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);

  ctx.moveTo(x + width / 2, ey);
  ctx.lineTo(ex, ey);
  ctx.closePath();
  ctx.stroke();

  if (pen.fillStyles && pen.fillStyles.length > 0) {
    for (const fillStyle of pen.fillStyles) {
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
  }
}
