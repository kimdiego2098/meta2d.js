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
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const pen of this.activePens) {
    activeIdSet.add(pen.id);
    sourceX.add(pen.x).add(pen.pivot?.x ?? pen.x + pen.width / 2).add(pen.ex);
    sourceY.add(pen.y).add(pen.pivot?.y ?? pen.y + pen.height / 2).add(pen.ey);
    left = Math.min(left, pen.x); top = Math.min(top, pen.y);
    right = Math.max(right, pen.ex); bottom = Math.max(bottom, pen.ey);
  }
  if (!activeIdSet.size) return { offsetX, offsetY };
  const coordinatesX = [...sourceX].sort((a, b) => a - b);
  const coordinatesY = [...sourceY].sort((a, b) => a - b);

  if (this.guideLines) {
    // 辅助线仍对齐整个选区的边界，图元吸附才使用各成员的独立坐标。
    const boundary = this.activeBoundary;
    const guideCoordinatesX = [boundary.x, boundary.pivot.x, boundary.ex].sort((a, b) => a - b);
    const guideCoordinatesY = [boundary.y, boundary.pivot.y, boundary.ey].sort((a, b) => a - b);
    for (const line of this.guideLines) {
      if (line.isVertical) {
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
    return {
      offsetX,
      offsetY,
    };
  }

  // 可见性和选区身份均使用已有集合，候选边界在最终命中后才构造。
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
    xLine,
    yLine,
  };
}
