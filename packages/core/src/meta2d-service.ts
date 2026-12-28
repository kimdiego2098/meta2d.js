import { Meta2d } from './meta2d';
import { Pen, PenCategory } from './models';

/** 有序边界只比较目标两侧最近的坐标，多选数量不会放大每个候选图元的扫描成本。 */
function nearestSnapOffset(coordinates: number[], target: number, translation: number): number {
  const position = target - translation;
  const first = coordinates[0], last = coordinates[coordinates.length - 1];
  // 常见的远距离候选及单选三点无需进入二分循环，等距仍优先较大坐标。
  if (position <= first) return first + translation - target;
  if (position >= last) return last + translation - target;
  if (coordinates.length <= 3) {
    const middle = coordinates[1];
    const source = position < middle
      ? position - first < middle - position ? first : middle
      : position - middle < last - position ? middle : last;
    return source + translation - target;
  }
  let start = 0;
  let end = coordinates.length;
  while (start < end) {
    const middle = (start + end) >>> 1;
    if (coordinates[middle] < position) start = middle + 1;
    else end = middle;
  }
  const next = coordinates[start];
  const previous = coordinates[start - 1];
  const source = next === undefined || previous !== undefined && position - previous < next - position ? previous : next;
  return source + translation - target;
}

/** 吸附和标尺共用设计外框，选中描边、文字外溢与按屏幕像素绘制的阴影不参与定位。 */
export function emptySnapBounds() {
  return { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
}

/** 转动后用中心和两条半轴投影求外框，避免拖动时逐个图元复制和旋转四个角点。 */
export function includeSnapPen(bounds: ReturnType<typeof emptySnapBounds>, pen: Pen) {
  let left = pen.x ?? 0, top = pen.y ?? 0;
  let right = pen.ex ?? left + (pen.width ?? 0), bottom = pen.ey ?? top + (pen.height ?? 0);
  if (pen.rotate && pen.rotate % 360) {
    const angle = pen.rotate * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const cx = (left + right) / 2, cy = (top + bottom) / 2;
    const px = pen.pivot?.x ?? cx, py = pen.pivot?.y ?? cy;
    const x = px + (cx - px) * cos - (cy - py) * sin;
    const y = py + (cx - px) * sin + (cy - py) * cos;
    const halfWidth = (Math.abs((right - left) * cos) + Math.abs((bottom - top) * sin)) / 2;
    const halfHeight = (Math.abs((right - left) * sin) + Math.abs((bottom - top) * cos)) / 2;
    left = x - halfWidth; right = x + halfWidth;
    top = y - halfHeight; bottom = y + halfHeight;
  }
  bounds.left = Math.min(bounds.left, left);
  bounds.top = Math.min(bounds.top, top);
  bounds.right = Math.max(bounds.right, right);
  bounds.bottom = Math.max(bounds.bottom, bottom);
}

/** 吸附使用真实坐标和最近候选，选区边界与坐标索引在本次移动中只计算一次。 */
export function snapToPen(this: Meta2d, x: number, y: number) {
  let offsetX = 0;
  let offsetY = 0;
  let xLine: Pen;
  let yLine: Pen;

  let minX = 10;
  let minY = 10;
  let guideX = false;
  let guideY = false;
  const activeIdSet = new Set<string>();
  const sourceX = new Set<number>();
  const sourceY = new Set<number>();
  const bounds = emptySnapBounds();
  for (const pen of this.activePens) {
    activeIdSet.add(pen.id);
    sourceX.add(pen.x).add(pen.pivot?.x ?? pen.x + pen.width / 2).add(pen.ex);
    sourceY.add(pen.y).add(pen.pivot?.y ?? pen.y + pen.height / 2).add(pen.ey);
    includeSnapPen(bounds, pen);
  }
  if (!activeIdSet.size) return { offsetX, offsetY };
  const { left, top, right, bottom } = bounds;

  if (this.guideLines?.length && this.guideLinesVisible !== false && this.options?.rule?.enable) {
    // 辅助线仍对齐整个选区的边界，图元吸附才使用各成员的独立坐标。
    const guideCoordinatesX = [left, (left + right) / 2, right];
    const guideCoordinatesY = [top, (top + bottom) / 2, bottom];
    for (const line of this.guideLines) {
      // 横线固定 Y，竖线固定 X。坐标含义与标尺创建和 utility 线程绘制一致。
      if (!line.isVertical) {
        const offset = nearestSnapOffset(guideCoordinatesY, line.pos, y);
        if (Math.abs(offset) <= minY) {
          minY = Math.abs(offset);
          offsetY = offset;
          guideY = true;
        }

        continue;
      }

      const offset = nearestSnapOffset(guideCoordinatesX, line.pos, x);
      if (Math.abs(offset) <= minX) {
        minX = Math.abs(offset);
        offsetX = offset;
        guideX = true;
      }
    }
  }

  // 辅助线的优先级最高
  if (guideX && guideY) {
    return { offsetX, offsetY, guideX, guideY, left, top };
  }

  // 可见性和选区身份均使用已有集合，候选边界在最终命中后才构造。
  const coordinatesX = guideX ? [] : [...sourceX].sort((a, b) => a - b);
  const coordinatesY = guideY ? [] : [...sourceY].sort((a, b) => a - b);
  const inViewSet = this.inViewPenIdSet;
  let xTarget: Pen, yTarget: Pen;
  let targetX: number, targetY: number;

  for (const [, pen] of this.penMap) {
    if (pen.category === PenCategory.Line || activeIdSet.has(pen.id) || !inViewSet.has(pen.id)) {
      continue;
    }

    if (!guideX) {
      for (let index = 0; index < 3; index++) {
        const dx = index === 0 ? pen.x : index === 1 ? pen.pivot?.x ?? pen.x + pen.width / 2 : pen.ex;
        const offset = nearestSnapOffset(coordinatesX, dx, x);
        if (Math.abs(offset) <= minX) {
          minX = Math.abs(offset);
          offsetX = offset;
          xTarget = pen;
          targetX = dx;
        }
      }
    }

    if (!guideY) {
      for (let index = 0; index < 3; index++) {
        const dy = index === 0 ? pen.y : index === 1 ? pen.pivot?.y ?? pen.y + pen.height / 2 : pen.ey;
        const offset = nearestSnapOffset(coordinatesY, dy, y);
        if (Math.abs(offset) <= minY) {
          minY = Math.abs(offset);
          offsetY = offset;
          yTarget = pen;
          targetY = dy;
        }
      }
    }
  }

  if (xTarget) xLine = { x: targetX, y: Math.min(xTarget.y, top + y), ex: targetX, ey: Math.max(xTarget.ey, bottom + y) };
  if (yTarget) yLine = { x: Math.min(yTarget.x, left + x), y: targetY, ex: Math.max(yTarget.ex, right + x), ey: targetY };
  return {
    offsetX,
    offsetY,
    guideX,
    guideY,
    left,
    top,
    xLine,
    yLine,
  };
}

/** 拖动预览和最终落点共用吸附结果。精确命中时偏移为零，不能再用网格覆盖；锁定轴始终为零。 */
export function resolveDragPosition(this: Meta2d, x: number, y: number, lockX: boolean, lockY: boolean) {
  if (lockX) x = 0;
  if (lockY) y = 0;
  const snap = this.snapToPen(x, y);
  if (lockX) snap.xLine = undefined;
  else x -= snap.offsetX || 0;
  if (lockY) snap.yLine = undefined;
  else y -= snap.offsetY || 0;
  if (this.options.alignGrid) {
    const grid = this.options.grid?.size || 20;
    if (!lockX && !snap.guideX && !snap.xLine && !snap.offsetX) {
      const left = snap.left ?? this.activeBoundary.x;
      x = Math.round((left + x) / grid) * grid - left;
    }
    if (!lockY && !snap.guideY && !snap.yLine && !snap.offsetY) {
      const top = snap.top ?? this.activeBoundary.y;
      y = Math.round((top + y) / grid) * grid - top;
    }
  }
  return { x, y, snap };
}
