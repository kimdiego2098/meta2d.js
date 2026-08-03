import { Pen } from '@meta2d/core';

/** 按当前表决阈值与输入数量绘制 k/n 门，输入引线和正式动态锚点使用同一均分规则。 */
export function votingGate(ctx: CanvasRenderingContext2D, pen: Pen) {
  const { x, y, width, height } = pen.calculative.worldRect;
  const myw = width / 2;
  const myh = height / 10;
  const rawInputCount = Number(Reflect.get(pen, 'votingInputCount'));
  const inputCount = Math.min(8, Math.max(2, Math.round(Number.isFinite(rawInputCount) ? rawInputCount : 3)));
  const rawThreshold = Number(Reflect.get(pen, 'votingThreshold'));
  const threshold = Math.min(inputCount, Math.max(1, Math.round(Number.isFinite(rawThreshold) ? rawThreshold : 2)));

  ctx.beginPath();
  ctx.moveTo(x + myw, y);
  ctx.lineTo(x + myw, y + myh);
  ctx.moveTo(x + myw, y + myh);
  ctx.quadraticCurveTo(x + myw * 2, y + myh, x + myw * 2, y + myh * 9);
  ctx.moveTo(x + myw, y + myh);
  ctx.quadraticCurveTo(x, y + myh, x, y + myh * 9);
  ctx.quadraticCurveTo(x + myw, y + myh * 6, x + myw * 2, y + myh * 9);
  /** 输入数量变化时，引线与底部锚点保持逐项一一对应。 */
  for (let index = 0; index < inputCount; index += 1) {
    const inputX = x + ((index + 1) * width) / (inputCount + 1);
    ctx.moveTo(inputX, y + height * 0.81);
    ctx.lineTo(inputX, y + height);
  }
  ctx.stroke();
  ctx.closePath();

  ctx.beginPath();
  const fontSize = Math.max(10, Math.min(width, height) * 0.18);
  ctx.fillStyle = String(pen.textColor || '#333333');
  ctx.font = `600 ${fontSize}px Arial`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'center';
  ctx.fillText(`${threshold}/${inputCount}`, x + myw, y + height * 0.68);
  ctx.closePath();
}
