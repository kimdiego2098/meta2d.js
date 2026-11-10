import { Pen } from '@meta2d/core';
export function final(ctx: CanvasRenderingContext2D, pen: Pen) {
  const { x, y, width, height } = pen;
  ctx.beginPath();
  ctx.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2);
  ctx.closePath();
  ctx.stroke();

  ctx.beginPath();
  // 内圆消费引擎已解析的填充，边框、悬停和选中颜色各自保持所属语义。
  ctx.ellipse(x + width / 2, y + height / 2, width / 4, height / 4, 0, 0, Math.PI * 2);
  ctx.closePath();
  ctx.fill();

  if (pen.fillStyles && pen.fillStyles.length > 0) {
    for (const fillStyle of pen.fillStyles) {
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
  }
}
