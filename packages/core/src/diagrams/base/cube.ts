import { Pen, Point } from '../../models';

/** 三面独立颜色优先，未指定面色时消费原生背景层及其状态投影。 */
export function cube(ctx: CanvasRenderingContext2D, pen: Pen) {
  const { x, y, width,height, ex, ey } = pen;
  // 初始偏移：按宽度的比例
  let offset = width * 0.25;
  const z: number = (pen as any).z;
  if (typeof z === 'number') {
    if (z > 1) {
      offset = z;
    } else if (z >= 0) {
      offset = width * z;
    }
  }
  
  const maxOffset = Math.min(width, height) * 0.5;
  offset = Math.max(0, Math.min(offset, maxOffset));

  const p1 = {
    x: x,
    y: y + offset,
  };
  const p2 = {
    x: ex - offset,
    y: y + offset,
  };
  const p3 = {
    x: ex - offset,
    y: ey,
  };
  const p4 = {
    x: x,
    y: ey,
  };

  // up (顶部先画，避免被前面遮挡)
  face(
    ctx,
    [
      p1,
      {
        x: x + offset,
        y: y,
      },
      { x: ex, y: y },
      p2,
    ],
    (pen as any).backgroundUp ? [(pen as any).backgroundUp] : pen.fillStyles
  );

  // right (右侧其次)
  face(
    ctx,
    [
      p2,
      { x: ex, y: y },
      {
        x: ex,
        y: ey - offset,
      },
      p3,
    ],
    (pen as any).backgroundRight ? [(pen as any).backgroundRight] : pen.fillStyles
  );
  face(ctx, [p1, p2, p3, p4], (pen as any).backgroundFront ? [(pen as any).backgroundFront] : pen.fillStyles);
}

/** 每个面按背景层顺序填充一次，再描边；空背景保持透明且不改写作者配置。 */
function face(ctx: CanvasRenderingContext2D, points: Point[], fillStyles: CanvasRenderingContext2D['fillStyle'][] = []) {
  ctx.save();
  ctx.beginPath();
  for (let i = 0; i < points.length; ++i) {
    if (i) {
      ctx.lineTo(points[i].x, points[i].y);
    } else {
      ctx.moveTo(points[i].x, points[i].y);
    }
  }
  ctx.closePath();

  for (const fillStyle of fillStyles) {
    ctx.fillStyle = fillStyle;
    ctx.fill();
  }
  ctx.stroke();
  ctx.restore();
}
