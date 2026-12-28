import { Pen, getLinePathSegments, hasLineCrossSegment } from '../../models';
import { arrowStrokeEnd, fromArrow, solidArrowInset, toArrow } from './arrow';

export function line(ctx: CanvasRenderingContext2D, pen: Pen, options?: any, data?: any) {
  if (!pen.anchors || pen.anchors.length < 2) {
    return;
  }

  // 实心端点只缩短首尾笔画，圆角和跨线仍读取原来的缓存路径。
  const startInset = pen.fromArrow ? solidArrowInset(pen, true, ctx) : 0;
  const endInset = pen.toArrow ? solidArrowInset(pen, false, ctx) : 0;
  ctx.beginPath();
  if (((pen.lineSmooth || 0) > 0 || hasLineCrossSegment(pen)) && pen.type !== 'curve' && pen.type !== 'mind') {
    const segments = getLinePathSegments(pen);
    if (!segments.length) {
      return;
    }
    const first = segments[0];
    const last = segments[segments.length - 1];
    const start = arrowStrokeEnd(first.start, first.type === 'cubic' ? first.cp1 : first.end, startInset);
    ctx.moveTo(start.x, start.y);
    for (const segment of segments) {
      const end = endInset && segment === last
        ? arrowStrokeEnd(segment.end, segment.type === 'cubic' ? segment.cp2 : segment.start, endInset)
        : segment.end;
      if (segment.type === 'quadratic') {
        ctx.quadraticCurveTo(segment.cp.x, segment.cp.y, end.x, end.y);
      } else if (segment.type === 'cubic') {
        ctx.bezierCurveTo(segment.cp1.x, segment.cp1.y, segment.cp2.x, segment.cp2.y, end.x, end.y);
      } else {
        ctx.lineTo(end.x, end.y);
      }
    }
  } else {
    const last = pen.anchors.length - 1;
    const start = arrowStrokeEnd(pen.anchors[0], pen.anchors[1], startInset);
    const end = arrowStrokeEnd(pen.anchors[last], pen.anchors[last - 1], endInset);
    ctx.moveTo(start.x, start.y);
    for (let i = 1; i < last; i++) {
      ctx.lineTo(pen.anchors[i].x, pen.anchors[i].y);
    }
    ctx.lineTo(end.x, end.y);

    if (pen.close && pen.anchors.length > 2) {
      ctx.closePath();
    }
  }

  ctx.stroke();

  if (pen.fromArrow) {
    fromArrow(ctx, pen);
  }
  if (pen.toArrow) {
    toArrow(ctx, pen);
  }
}
