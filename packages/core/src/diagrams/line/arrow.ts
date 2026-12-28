import { calcRotate, Pen, Point } from '../../models';

/** 起点和终点共用绘制表，仅允许已注册的箭头名称。 */
const arrows: Record<string, (ctx: CanvasRenderingContext2D, point: Point, size?: number) => void> = Object.create(null);

/** 实心标记覆盖的笔画缩到图形中心，方形和圆形线帽还会额外向外延伸半个线宽。 */
export function solidArrowInset(pen: Pen, from: boolean, ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D) {
  const shape = from ? pen.fromArrow : pen.toArrow;
  if (pen.close || (shape !== 'triangleSolid' && shape !== 'diamondSolid' && shape !== 'circleSolid')) return 0;
  const size = (from ? pen.fromArrowSize : pen.toArrowSize) ?? (shape === 'triangleSolid' ? 10 : shape === 'diamondSolid' ? 12 : 8);
  if (!(size > 0)) return 0;
  return (size + (ctx.lineCap === 'butt' ? 0 : ctx.lineWidth)) / 2;
}

/** 只挪动绘制用坐标，保留吸附端点、曲线控制柄与命中缓存。短线两端最多各占一半。 */
export function arrowStrokeEnd(point: Point, toward: Point, inset: number): Point {
  if (!inset) return point;
  const x = toward.x - point.x;
  const y = toward.y - point.y;
  const ratio = Math.min(0.5, inset / Math.hypot(x, y));
  return { x: point.x + x * ratio, y: point.y + y * ratio };
}

export function fromArrow(ctx: CanvasRenderingContext2D, pen: Pen) {
  if (!arrows[pen.fromArrow]) {
    return;
  }
  const from = pen.anchors[0];
  const { x, y } = from;
  const pt: Point = { x, y };
  if (from.cp1) {
    pt.rotate = calcRotate(from.cp1, from) + 90;
  } else {
    const p = pen.anchors[1];
    if (!p) {
      return;
    }
    if (p.cp2) {
      pt.rotate = calcRotate(p.cp2, from) + 90;
    } else {
      pt.rotate = calcRotate(p, from) + 90;
    }
  }
  ctx.save();
  ctx.beginPath();
  ctx.setLineDash([]);
  ctx.shadowBlur = 0;
  ctx.lineJoin = 'round';
  if (pen.fromArrowColor) {
    ctx.strokeStyle = pen.fromArrowColor;
  }
  if (pen.fromArrowFillColor) {
    ctx.fillStyle = pen.fromArrowFillColor;
  } else {
    ctx.fillStyle = ctx.strokeStyle;
  }
  arrows[pen.fromArrow](ctx, pt, pen.fromArrowSize);
  ctx.restore();
}

export function toArrow(ctx: CanvasRenderingContext2D, pen: Pen) {
  if (!arrows[pen.toArrow] || pen.anchors.length < 2) {
    return;
  }

  const to = pen.anchors[pen.anchors.length - 1];
  const { x, y } = to;
  const pt: Point = { x, y };
  if (to.cp2) {
    pt.rotate = calcRotate(to.cp2, to) + 90;
  } else {
    const p = pen.anchors[pen.anchors.length - 2];
    if (p.cp1) {
      pt.rotate = calcRotate(p.cp1, to) + 90;
    } else {
      pt.rotate = calcRotate(p, to) + 90;
    }
  }

  ctx.save();
  ctx.beginPath();
  ctx.setLineDash([]);
  ctx.shadowBlur = 0;
  ctx.lineJoin = 'round';
  if (pen.toArrowColor) {
    ctx.strokeStyle = pen.toArrowColor;
  }
  if (pen.toArrowFillColor) {
    ctx.fillStyle = pen.toArrowFillColor;
  } else {
    ctx.fillStyle = ctx.strokeStyle;
  }
  arrows[pen.toArrow](ctx, pt, pen.toArrowSize);
  ctx.restore();
}

arrows.triangle = (ctx: CanvasRenderingContext2D, point: Point, size = 10) => {
  ctx.translate(point.x, point.y);
  ctx.rotate((point.rotate * Math.PI) / 180);
  ctx.translate(-point.x, -point.y);
  const fromX = point.x - size;
  ctx.moveTo(fromX, point.y - size / 3);
  ctx.lineTo(point.x, point.y);
  ctx.lineTo(fromX, point.y + size / 3);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
};

arrows.reverseTriangle = (ctx: CanvasRenderingContext2D, point: Point, size = 10) => {
  ctx.translate(point.x, point.y);
  ctx.rotate((point.rotate * Math.PI) / 180);
  ctx.translate(-point.x, -point.y);
  const fromX = point.x - size / 2;
  ctx.moveTo(point.x, point.y - size / 2);
  ctx.lineTo(fromX, point.y);
  ctx.lineTo(point.x, point.y + size / 2);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
};

arrows.circle = (ctx: CanvasRenderingContext2D, point: Point, size = 8) => {
  ctx.translate(point.x, point.y);
  ctx.rotate((point.rotate * Math.PI) / 180);
  ctx.translate(-point.x, -point.y);
  const r = size / 2;
  ctx.arc(point.x - r, point.y, r, 0, 2 * Math.PI);
  ctx.stroke();
  ctx.fill();
};

arrows.diamond = (ctx: CanvasRenderingContext2D, point: Point, size = 12) => {
  ctx.translate(point.x, point.y);
  ctx.rotate((point.rotate * Math.PI) / 180);
  ctx.translate(-point.x, -point.y);
  const fromX = point.x - size;
  const r = size / 2;
  ctx.moveTo(fromX, point.y);
  ctx.lineTo(fromX + r, point.y - r / 2);
  ctx.lineTo(point.x, point.y);
  ctx.lineTo(fromX + r, point.y + r / 2);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
};

arrows.line = (ctx: CanvasRenderingContext2D, point: Point, size = 10) => {
  ctx.translate(point.x, point.y);
  ctx.rotate((point.rotate * Math.PI) / 180);
  ctx.translate(-point.x, -point.y);
  const fromX = point.x - size;
  ctx.moveTo(fromX, point.y - size / 3);
  ctx.lineTo(point.x, point.y);
  ctx.lineTo(fromX, point.y + size / 3);
  ctx.stroke();
};

arrows.lineUp = (ctx: CanvasRenderingContext2D, point: Point, size = 10) => {
  ctx.translate(point.x, point.y);
  ctx.rotate((point.rotate * Math.PI) / 180);
  ctx.translate(-point.x, -point.y);
  const fromX = point.x - size;
  ctx.moveTo(fromX, point.y - size / 2);
  ctx.lineTo(point.x, point.y);
  ctx.stroke();
};

arrows.lineDown = (ctx: CanvasRenderingContext2D, point: Point, size = 10) => {
  ctx.translate(point.x, point.y);
  ctx.rotate((point.rotate * Math.PI) / 180);
  ctx.translate(-point.x, -point.y);
  const fromX = point.x - size;
  ctx.moveTo(fromX, point.y + size / 2);
  ctx.lineTo(point.x, point.y);
  ctx.stroke();
};

/** 实心端点的宽度只由箭头尺寸决定，粗管道的描边不会把箭头尖端挤进连接设备。 */
arrows.triangleSolid = (ctx, point, size = 10) => {
  ctx.translate(point.x, point.y);
  ctx.rotate((point.rotate * Math.PI) / 180);
  ctx.moveTo(0, 0);
  ctx.lineTo(-size, -size / 2);
  ctx.lineTo(-size, size / 2);
  ctx.closePath();
  ctx.fill();
};

/** 菱形尖端与连线端点重合，填充色沿用对应起点或终点的颜色。 */
arrows.diamondSolid = (ctx, point, size = 12) => {
  ctx.translate(point.x, point.y);
  ctx.rotate((point.rotate * Math.PI) / 180);
  ctx.moveTo(0, 0);
  ctx.lineTo(-size / 2, -size / 2);
  ctx.lineTo(-size, 0);
  ctx.lineTo(-size / 2, size / 2);
  ctx.closePath();
  ctx.fill();
};

/** 实心圆以端点为切点，直径与属性面板设置的尺寸一致。 */
arrows.circleSolid = (ctx, point, size = 8) => {
  if (!(size > 0)) return;
  ctx.translate(point.x, point.y);
  ctx.rotate((point.rotate * Math.PI) / 180);
  const radius = size / 2;
  ctx.arc(-radius, 0, radius, 0, Math.PI * 2);
  ctx.fill();
};
