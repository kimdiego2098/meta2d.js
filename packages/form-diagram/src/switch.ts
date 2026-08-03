import { formPen } from './common';
import { pSBC } from '@meta2d/core';

export function le5leSwitch(ctx: CanvasRenderingContext2D, pen: formPen) {
  if (!pen.onClick) {
    pen.onClick = click;
    pen.setTheme = setTheme;
  }
  let x = pen.calculative.worldRect.x;
  let y = pen.calculative.worldRect.y;
  let w = pen.calculative.worldRect.width;
  let h = pen.calculative.worldRect.height;
  // 纵向模式在原边界内居中绘制胶囊轨道，方向切换不改变图元尺寸。
  const vertical = pen.direction === 'vertical';
  ctx.beginPath();
  if (vertical) {
    w = Math.min(w, h / 1.5);
    x += (pen.calculative.worldRect.width - w) / 2;
    ctx.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0);
    ctx.lineTo(x + w, y + h - w / 2);
    ctx.arc(x + w / 2, y + h - w / 2, w / 2, 0, Math.PI);
    ctx.lineTo(x, y + w / 2);
  } else {
    h = Math.min(h, w / 1.5);
    y += (pen.calculative.worldRect.height - h) / 2;
    ctx.arc(x + h / 2, y + h / 2, h / 2, Math.PI / 2, (Math.PI * 3) / 2);
    ctx.lineTo(x + w - h / 2, y);
    ctx.arc(x + w - h / 2, y + h / 2, h / 2, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(x + h / 2, y + h);
  }
  if (pen.checked) {
    ctx.fillStyle = pen.onColor;
    if (pen.disabled || pen.disable) {
      ctx.fillStyle = pen.disableOnColor || pSBC(0.6,pen.onColor);
    }
    if(pen.lineWidth){
      ctx.strokeStyle = pen.onStrokeColor;
      ctx.stroke();
    }
    ctx.fill();
    ctx.closePath();
    ctx.beginPath();
    ctx.fillStyle = '#ffffff';
    const radius = (vertical ? w : h) / 2;
    const centerX = vertical ? x + w / 2 : x + w - h / 2;
    const centerY = vertical ? y + h - w / 2 : y + h / 2;
    ctx.moveTo(centerX + radius, centerY);
    ctx.arc(centerX, centerY, radius > 2 ? radius - 2 : 1, 0, Math.PI * 2);

    ctx.fill();
  } else {
    ctx.fillStyle = pen.offColor;
    if (pen.disabled || pen.disable) {
      ctx.fillStyle = pen.disableOffColor || pSBC(0.6,pen.offColor);
    }
    if(pen.lineWidth){
      ctx.strokeStyle = pen.offStrokeColor;
      ctx.stroke();
    }
    ctx.fill();
    ctx.closePath();
    ctx.beginPath();
    ctx.fillStyle = '#ffffff';
    const radius = (vertical ? w : h) / 2;
    const centerX = vertical ? x + w / 2 : x + h / 2;
    const centerY = vertical ? y + w / 2 : y + h / 2;
    ctx.moveTo(centerX + radius, centerY);
    ctx.arc(centerX, centerY, radius > 2 ? radius - 2 : 1, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.closePath();
}

function click(pen: formPen) {
  if(pen.disableDefaultClick){
    return;
  }
  if (pen.disabled || pen.disable) {
    return;
  }
  pen.checked = !pen.checked;
  pen.calculative.canvas.store.emitter.emit('valueUpdate', pen);
  pen.calculative.canvas.render();
}
function setTheme(pen:any,styles:any){
  for (const key in styles) {
    if (Object.prototype.hasOwnProperty.call(styles, key)) {
      const element = styles[key];
        if(pen.hasOwnProperty(key)){
          pen[key] = element;
        }
        if(pen.calculative.hasOwnProperty(key)){
          pen.calculative[key] = element;
        }
    }
  }
  pen.onStrokeColor = styles["borderColor"];
  pen.offStrokeColor = styles["borderColor"];
}
