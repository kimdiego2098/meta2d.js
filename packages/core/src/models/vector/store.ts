import type { VectorGeom, VectorItem } from '@meta2d/drawir';

/**
 * 共享几何（CAD 块、Visio 母版）仓库。
 *
 * render / hover worker 各持有当前文档的定义，主线程导出直接解析所属文档。
 * 打开文档整体替换仓库，增量资源只在当前文档内合并，供撤销和重做继续引用。
 */
let vectorDefs: Record<string, VectorGeom> = Object.create(null);

/** 同一文档的新增定义按编号合并，不删除历史操作仍可引用的资源。 */
export function setVectors(defs?: Record<string, VectorGeom>) {
  if (!defs) {
    return;
  }
  for (const id in defs) {
    defs[id] && (vectorDefs[id] = defs[id]);
  }
}

/** 文档替换时释放全部旧定义及其路径缓存引用；空文档也必须结束上一页的资源归属。 */
export function resetVectors(defs?: Record<string, VectorGeom>) {
  vectorDefs = Object.create(null);
  setVectors(defs);
}

export function getVector(id: string): VectorGeom | undefined {
  return vectorDefs[id];
}

export function hasVector(id: string) {
  return id in vectorDefs;
}

/** 收集 items 直接或间接引用的共享几何 id（用于协同时只同步用到的定义） */
export function collectVectorRefs(
  items: VectorItem[] | undefined,
  resolve: (id: string) => VectorGeom | undefined = getVector,
  out = new Set<string>(),
) {
  if (!items) {
    return out;
  }
  for (const item of items) {
    if (item.t === 'r' && !out.has(item.id)) {
      out.add(item.id);
      collectVectorRefs(resolve(item.id)?.items, resolve, out);
    }
    item.t === 'c' && collectVectorRefs(item.items, resolve, out);
  }
  return out;
}
