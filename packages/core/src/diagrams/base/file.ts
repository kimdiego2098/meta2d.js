import { Pen, Point } from '../../models';

export function file(ctx: CanvasRenderingContext2D, pen: Pen) {
  const { x, y, width, height, ex, ey } = pen;
  // 折角按短边比例收敛，最小尺寸也保留正文区域，不能用固定像素下限压满高度。
  const offsetX = Math.max(0, Math.min(width, height) * 0.4);

  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(ex - offsetX, y);
  ctx.lineTo(ex, y + offsetX);
  ctx.lineTo(ex, ey);
  ctx.lineTo(x, ey);
  ctx.closePath();
  
  ctx.moveTo(ex - offsetX, y);
  ctx.lineTo(ex - offsetX, y + offsetX);
  ctx.lineTo(ex, y + offsetX);
  ctx.stroke();

  if (pen.fillStyles && pen.fillStyles.length > 0) {
    for (const fillStyle of pen.fillStyles) {
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
  }
}
