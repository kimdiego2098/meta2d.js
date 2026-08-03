import { getTextLength, initOptions } from './common';
import { formPen } from './common';
import { Point } from '@meta2d/core/src/point';
import { getTextColor, getFont } from '@meta2d/core';
import { pSBC } from '@meta2d/core';

export function radio(ctx: CanvasRenderingContext2D, pen: formPen) {
  /** 当前版本只以 data 作为选项事实源，options 仅供布局与绘制过程复用。 */
  pen.options = Array.isArray(pen.data) ? pen.data : [];
  if (!pen.onAdd) {
    pen.onAdd = onAdd;
    if (!pen.optionPos) {
      pen.onAdd(pen);
      pen.calculative.canvas.parent.active([pen]);
    }
    pen.onMouseDown = onMousedown;
    pen.onValue = onValue;
    pen.onBeforeValue = beforeValue;
  }
  let x = pen.calculative.worldRect.x;
  let y = pen.calculative.worldRect.y;
  let h = pen.calculative.worldRect.height;
  let w = pen.calculative.worldRect.width;
  if (!pen.optionPos) {
    return;
  }
  const { fontStyle, fontWeight, fontSize, fontFamily, lineHeight } =
    pen.calculative;

  if (pen.direction == 'horizontal') {
    // const optionHeight = (pen.optionHeight * h) / pen.checkboxHeight;
    for (let i = 0; i < pen.optionPos.length; i++) {
      const gap = (pen.optionPos[i] * w) / pen.checkboxWidth;
      const isForbidden = pen.options[i].isForbidden || pen.disabled;
      if (pen.theme === 'button') {
        const nextGap = i + 1 < pen.optionPos.length
          ? (pen.optionPos[i + 1] * w) / pen.checkboxWidth
          : w;
        drawButtonThemeOption(ctx, pen, i, x + gap, y, Math.max(h, nextGap - gap - 10), h);
        continue;
      }
      ctx.beginPath();
      ctx.arc(x + gap + h / 2, y + h / 2, h / 2, 0, Math.PI * 2);
      ctx.strokeStyle = '#d9d9d9';
      ctx.fillStyle = '#ffffff00';
      if (pen.options[i].key === pen.selectKey) {
        ctx.strokeStyle =
          pen.options[i].background || pen.color || pen.background || '#1890ff';
      }
      if (isForbidden) {
        ctx.fillStyle = pen.disabledBackground || pSBC(0.6 ,pen.background)|| '#ebebeb';
        ctx.strokeStyle = pen.disabledColor || pSBC(0.6 ,pen.color)||'#d9d9d9';
        if (pen.options[i].key === pen.selectKey) {
           ctx.fillStyle = '#ffffff00';
        }
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.save();
      if (pen.options[i].key === pen.selectKey) {
        ctx.beginPath();
        ctx.strokeStyle = pen.options[i].background
          ? pen.options[i].background + '20'
          : pen.color || pen.background || '#1890ff20';
        if(isForbidden){
          ctx.strokeStyle =pen.disabledBackground || pSBC(0.6 ,pen.background)|| '#ebebeb';
        }
        ctx.arc(x + h / 2 + gap, y + h / 2, h / 2 + 1.5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.closePath();
        ctx.beginPath();
        ctx.fillStyle =
          pen.options[i].background || pen.color || pen.background || '#1890ff';
        if(isForbidden){
          ctx.fillStyle =pen.disabledBackground || pSBC(0.6 ,pen.background)|| '#ebebeb';
        }
        ctx.arc(x + h / 2 + gap, y + h / 2, h / 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.closePath();
      }
      ctx.restore();

      //文字
      ctx.save();
      ctx.fillStyle = isForbidden
        ? (pen.disabledTextColor||'#00000040')
        : getTextColor(pen, pen.calculative.canvas.parent.store) || '#000000d9';
      const textScale = (pen.calculative.worldRect.height * 14) / 16;

      ctx.textAlign = 'start';
      ctx.textBaseline = 'middle';
      ctx.font = getFont({
        fontStyle,
        fontWeight,
        fontFamily:
          fontFamily || pen.calculative.canvas.parent.store.options.fontFamily,
        fontSize: textScale,
        lineHeight,
      });
      ctx.fillText(
        pen.options[i].text,
        x + h + gap + (10 / pen.checkboxWidth) * w,
        y + h / 2
      );
      ctx.restore();
    }
  } else if (pen.direction == 'vertical') {
    const optionHeight = (pen.optionHeight * h) / pen.checkboxHeight;
    for (let i = 0; i < pen.optionPos.length; i++) {
      const gap = (pen.optionPos[i] * h) / pen.checkboxHeight;
      const isForbidden = pen.options[i].isForbidden || pen.disabled;
      if (pen.theme === 'button') {
        drawButtonThemeOption(ctx, pen, i, x, y + gap, w, optionHeight);
        continue;
      }
      ctx.beginPath();
      ctx.arc(
        x + optionHeight / 2,
        y + optionHeight / 2 + gap,
        optionHeight / 2,
        0,
        Math.PI * 2
      );
      ctx.strokeStyle = '#d9d9d9';
      ctx.fillStyle = '#ffffff00';
      if (pen.options[i].key === pen.selectKey) {
        ctx.strokeStyle = pen.options[i].background || pen.color || '#1890ff';
      }
      if (isForbidden) {
        ctx.fillStyle = '#ebebeb';
        ctx.strokeStyle = '#d9d9d9';
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.save();
      if (!isForbidden && pen.options[i].key === pen.selectKey) {
        ctx.beginPath();
        ctx.strokeStyle = pen.options[i].background
          ? pen.options[i].background + '20'
          : pen.color || '#1890ff20';
        ctx.arc(
          x + optionHeight / 2,
          y + optionHeight / 2 + gap,
          optionHeight / 2 + 1.5,
          0,
          Math.PI * 2
        );
        ctx.stroke();
        ctx.closePath();
        ctx.beginPath();
        ctx.fillStyle = pen.options[i].background || pen.color || '#1890ff';
        ctx.arc(
          x + optionHeight / 2,
          y + optionHeight / 2 + gap,
          optionHeight / 4,
          0,
          Math.PI * 2
        );
        ctx.fill();
        ctx.closePath();
      }
      ctx.restore();

      //文字
      ctx.save();
      ctx.fillStyle = isForbidden
        ? '#00000040'
        : getTextColor(pen, pen.calculative.canvas.parent.store) || '#000000d9';
      const textScale =
        (14 * pen.calculative.worldRect.height) / pen.checkboxHeight;
      ctx.textAlign = 'start';
      ctx.textBaseline = 'middle';
      // ctx.font =
      //   (pen.calculative.fontStyle || '') +
      //   ' normal ' +
      //   (pen.calculative.fontWeight || '') +
      //   ' ' +
      //   textScale +
      //   'px ' +
      //   pen.calculative.fontFamily;
      ctx.font = getFont({
        fontStyle,
        fontWeight,
        fontFamily:
          fontFamily || pen.calculative.canvas.parent.store.options.fontFamily,
        fontSize: textScale,
        lineHeight,
      });
      ctx.fillText(
        pen.options[i].text,
        x + optionHeight + 10,
        y + optionHeight / 2 + gap
      );
      ctx.restore();
    }
  }
}

/** 按钮主题把稳定键选中态绘制为整项填充，并保持禁用项的独立视觉状态。 */
function drawButtonThemeOption(
  ctx: CanvasRenderingContext2D,
  pen: formPen,
  index: number,
  x: number,
  y: number,
  width: number,
  height: number
) {
  const option = pen.options[index];
  const isForbidden = option.isForbidden || pen.disabled;
  const selected = option.key === pen.selectKey;
  const activeColor = option.background || pen.color || pen.background || '#1890ff';
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, width, height);
  ctx.fillStyle = isForbidden
    ? pen.disabledBackground || pSBC(0.6, activeColor) || '#ebebeb'
    : selected ? activeColor : '#ffffff00';
  ctx.strokeStyle = isForbidden
    ? pen.disabledColor || pSBC(0.6, pen.color) || '#d9d9d9'
    : selected ? activeColor : '#d9d9d9';
  ctx.fill();
  ctx.stroke();
  ctx.closePath();
  ctx.fillStyle = isForbidden
    ? pen.disabledTextColor || '#00000040'
    : selected ? '#ffffff' : getTextColor(pen, pen.calculative.canvas.parent.store) || '#000000d9';
  ctx.textAlign = 'start';
  ctx.textBaseline = 'middle';
  ctx.font = getFont({
    fontStyle: pen.calculative.fontStyle,
    fontWeight: pen.calculative.fontWeight,
    fontFamily: pen.calculative.fontFamily || pen.calculative.canvas.parent.store.options.fontFamily,
    fontSize: Math.max(1, height * 0.7),
    lineHeight: pen.calculative.lineHeight,
  });
  ctx.fillText(option.text, x + 10, y + height / 2);
  ctx.restore();
}

function onAdd(pen: formPen) {
  initOptions(pen);
}

function onMousedown(pen: formPen, e: Point) {
  if (pen.disabled) {
    return;
  }
  if (pen.direction == 'horizontal') {
    for (let i = 0; i < pen.optionPos.length; i++) {
      if (
        !pen.options[i].isForbidden &&
        e.x >
          pen.calculative.worldRect.x +
            (pen.optionPos[i] * pen.calculative.worldRect.width) /
              pen.checkboxWidth &&
        e.x <
          pen.calculative.worldRect.x +
            ((pen.optionPos[i] + pen.height) / pen.checkboxWidth) *
              pen.calculative.worldRect.width +
            getTextLength(pen.options[i].text, pen) +
            (10 / pen.checkboxWidth) * pen.calculative.worldRect.width
      ) {
        // 运行画布只暂存候选值，权限与确认通过前不修改正式选中项。
        if (pen.disableDefaultClick) {
          pen.calculative.formCandidateValue = pen.options[i].key;
        } else {
          pen.selectKey = pen.options[i].key;
        }
        if (!pen.disableDefaultClick) pen.calculative.canvas.store.emitter.emit('valueUpdate', pen);
      }
    }
  } else if (pen.direction == 'vertical') {
    const scaleY = pen.calculative.worldRect.height / pen.checkboxHeight;
    for (let i = 0; i < pen.optionPos.length; i++) {
      if (
        !pen.options[i].isForbidden &&
        e.y > pen.calculative.worldRect.y + pen.optionPos[i] * scaleY &&
        e.y <
          pen.calculative.worldRect.y +
            (pen.optionPos[i] + pen.optionHeight) * scaleY
      ) {
        // 纵向布局与横向布局使用同一候选值边界。
        if (pen.disableDefaultClick) {
          pen.calculative.formCandidateValue = pen.options[i].key;
        } else {
          pen.selectKey = pen.options[i].key;
        }
        if (!pen.disableDefaultClick) pen.calculative.canvas.store.emitter.emit('valueUpdate', pen);
      }
    }
  }
  pen.calculative.canvas.render();
}

function onValue(pen: formPen) {
  if((pen.calculative as any).flag){
    /** 右栏修改 data 后立即用新数组重建命中区域和布局尺寸。 */
    pen.options = Array.isArray(pen.data) ? pen.data : [];
    initOptions(pen);
  }
}

function beforeValue(pen: formPen, value) {
  (pen.calculative as any).flag = false;
  if(value.data!==undefined||value.direction!==undefined||value.optionInterval!==undefined||value.optionHeight!==undefined){
    (pen.calculative as any).flag = true; 
  }
  return value;
}
