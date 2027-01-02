import { Direction, Point } from '../point';
import { getDirection, getOrthogonalPoint, rotatePoint, simplifyOrthogonalPoints } from '../point/service';
import { ControlPointType, expandRect, getRectOfPoints, Rect, rotateRect, translateRect } from '../rect';
import { BackgroundType, PatchFlag, PenCategory, TextAlign, TextVertical, TextWrap } from './const';
import { Pen } from './pen';
import { rotateVector } from '../../math';
import { hasText, s8 } from '../../utils';
import { fontCacheSuffix } from '../../utils/font';
import { Gradient, IValue } from './types';
import { GradientType, Align } from './const';
import { afterUpdateFns, beforeUpdateFns, defaultAnchorFns } from './handle';
import { connectLine, getCurveSegmentPoints, getLineSegmentsLength, getSegmentPointByPosition } from './line';
import { AnchorMode, Mode, PlayState, type Options } from '../../types';
import { t } from '../../locale';

const ellipsis = '...';

/**
 * 第六十八轮：锚点的快速拷贝，代替 patchClone 里的 structuredClone。
 * 多选 416 个矩形缩放 / 旋转时，每一步要 patchClone 两次、每个带 4 个锚点：离线 node 里
 * 7 µs/图元的 90% 是 structuredClone(anchors)（每次都要走一遍通用的结构化克隆）。
 * 锚点是平铺的纯数据（见 Point），嵌套只有 cp1 / cp2；数组、嵌套对象照样深拷贝，其余字段按值复制 ——
 * 对这种形状与 structuredClone 的结果逐字段相同（离线对照见设计文档第六十八轮）。
 * 遇到非纯数据（函数、Date、Map…）就退回 structuredClone，保持原来的语义。
 */
function cloneAnchors(anchors: Point[]): Point[] {
  const out = new Array(anchors.length);
  for (let i = 0; i < anchors.length; i++) {
    const a = cloneAnchorValue(anchors[i]);
    if (a === FALLBACK) {
      return structuredClone(anchors);
    }
    out[i] = a;
  }
  return out;
}

const FALLBACK = {};

function cloneAnchorValue(v: any): any {
  if (v === null || typeof v !== 'object') {
    return typeof v === 'function' || typeof v === 'symbol' ? FALLBACK : v;
  }
  if (Array.isArray(v)) {
    const arr = new Array(v.length);
    for (let i = 0; i < v.length; i++) {
      const c = cloneAnchorValue(v[i]);
      if (c === FALLBACK) {
        return FALLBACK;
      }
      arr[i] = c;
    }
    return arr;
  }
  if (Object.getPrototypeOf(v) !== Object.prototype) {
    return FALLBACK;
  }
  const o: any = {};
  for (const k in v) {
    const c = cloneAnchorValue(v[k]);
    if (c === FALLBACK) {
      return FALLBACK;
    }
    o[k] = c;
  }
  return o;
}

/** 选中层的显示、拾取和拖动都以选中根图元及当前画布选项判定同一种变换。 */
export function canTransformSelection(pens: readonly Pen[] | undefined, options: Options, kind: ControlPointType.Size | ControlPointType.Rotate) {
  if (options.mode !== Mode.Edit || (options.anchorMode ?? AnchorMode.Hidden) >= AnchorMode.Drawline || !pens?.length) {
    return false;
  }
  const resize = kind === ControlPointType.Size;
  const key = resize ? 'disableSize' : 'disableRotate';
  if (options[key] || (pens.length === 1 && (pens[0].category === PenCategory.Line ||
    (resize && pens[0].type === 'text' && pens[0].textAutoSize)))) {
    return false;
  }
  // 多选变换共用一个框；有任一成员禁止该变换时，不能变换整个选区。
  let unlocked = false;
  for (const pen of pens) {
    // 弹性容器按水平或垂直方向排版，旋转会使控制点与子图元布局脱节。
    if (pen[key] || (!resize && isFlexContainer(pen))) {
      return false;
    }
    unlocked ||= !pen.locked;
  }
  return unlocked;
}

/** 禁用锚点只关闭连线和锚点编辑，图元主体仍可正常拾取。 */
export function canUsePenAnchors(pen?: Pen): pen is Pen {
  return !!pen && !pen.locked && !pen.disableAnchor && pen.visible !== false;
}

/** 每次补丁使用同一组可选阴影字段，批量拖动时不逐图元创建字段数组。 */
const patchStyleKeys: readonly (keyof Pen)[] = [
  'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY',
  'textShadow', 'textShadowColor', 'textShadowBlur', 'textShadowOffsetX', 'textShadowOffsetY',
];

/** 快照只复制几何与明确要求的附加字段，旧边界不跟随后续原地变换。 */
export function patchClone(pen: Pen, props?: any) {
  const item: Pen = {
    id: pen.id,
    category: pen.category,
    type: pen.type,
    x: pen.x,
    y: pen.y,
    ex: pen.ex,
    ey: pen.ey,
    width: pen.width,
    height: pen.height,
    rotate: pen.rotate,
    scale: pen.scale,
    flipX: pen.flipX,
    flipY: pen.flipY,
    lineWidth: pen.lineWidth,
    borderRadius: pen.borderRadius,
    close: pen.close,
    length: pen.length,
    index: pen.index,
    interactive: pen.interactive,
    // 拾取回传需要保留禁用状态，主线程据此设置禁用光标。
    disabled: pen.disabled,
    locked: pen.locked,
    visible: pen.visible,
    bkType: pen.bkType,
    disableAnchor: pen.disableAnchor,
  };

  // 阴影参数按自有字段复制，显式清除值也需要传给渲染线程。
  const itemRecord = item as Record<string, unknown>;
  for (const key of patchStyleKeys) {
    if (Object.prototype.hasOwnProperty.call(pen, key)) {
      itemRecord[key] = (pen as Record<string, unknown>)[key];
    }
  }
  if (pen.anchors) {
    item.anchors = cloneAnchors(pen.anchors);
  }
  if (pen.connectedLines) {
    item.connectedLines = structuredClone(pen.connectedLines);
  }
  if (pen.pivot) {
    item.pivot = { x: pen.pivot.x, y: pen.pivot.y };
  }
  if (pen.lineIsEdge) {
    item.lineIsEdge = pen.lineIsEdge;
  }
  // 连线拐角圆角：worker 里的连线副本都来自 patchClone，缺了它 hover 效果画成尖角、calc 拾取也按尖角算。
  // 带上 key（值可以是 undefined）而不是有值才带：改回 0 / 去掉时 Object.assign 也要能把旧值覆盖掉
  if ('lineSmooth' in pen) {
    item.lineSmooth = pen.lineSmooth;
  }
  // 计算线程与几何历史要保留变换限制；显式 false 或清除值也要覆盖已同步的副本。
  if ('disableSize' in pen) {
    item.disableSize = pen.disableSize;
  }
  if ('disableRotate' in pen) {
    item.disableRotate = pen.disableRotate;
  }
  if ('textAutoSize' in pen) {
    item.textAutoSize = pen.textAutoSize;
  }
  // flex 原始尺寸记录随快照走，撤销 / 协作端重新布局时才能还原尺寸（记录可自校验，过期也不会误用）
  if (pen.flexBasis) {
    item.flexBasis = { ...pen.flexBasis };
  }
  if (pen.fromArrowSize) {
    item.fromArrowSize = pen.fromArrowSize;
  }
  if (pen.toArrowSize) {
    item.toArrowSize = pen.toArrowSize;
  }

  if (props) {
    Object.assign(item, props);
    if (props.textBox) item.textBox = { ...props.textBox };
  }
  return item;
}

/**
 * setValue 队列的差量条目（见 Meta2d.valsToPens 的 partial）。
 * 动几何时要带上 calc 维护网格 / 算脏区用的整套几何：取 patchClone 那组字段里**有值的** ——
 * 没值的不带：calc 收到后自己 patchClone 一遍（缺的照样是 undefined，与原来等价）；render 是
 * Object.assign，带上 undefined 反而会把它自己算出来的字段抹掉。
 */
export function partialPatchItem(pen: Pen, val: IValue, geometry: boolean, patchFlag: PatchFlag): Pen {
  let item: Pen;
  if (geometry) {
    item = definedGeometry(pen, patchFlag);
    // calc onPatch 的 Rect 分支要用（原来随整图元快照一起到）
    pen.container && (item.container = pen.container);
    pen.textBox && (item.textBox = pen.textBox);
  } else {
    item = { id: pen.id, type: pen.type, index: pen.index, interactive: pen.interactive, patchFlag } as Pen;
  }
  for (const k in val) {
    if (k.indexOf('.') === -1) {
      item[k] = pen[k];
    } else {
      // 'a.b' 由主线程 onPatch 用 setter 落到图元上（与整图元快照里的 pathVals 同一条路），这里只带本次的
      (item.pathVals ??= {})[k] = val[k];
    }
  }
  // render 只在 update 带 text 时重算文字行 / 文字框（整图元快照恒带 text）：改 fontSize / textAlign 等也要重排
  if (pen.text != undefined) {
    item.text = pen.text;
  }
  return item;
}

/** patchClone 那组字段里有值的（理由见 partialPatchItem） */
export function definedGeometry(pen: Pen, patchFlag: PatchFlag): Pen {
  const full = patchClone(pen, { patchFlag });
  const item = {} as Pen;
  for (const k in full) {
    if (full[k] !== undefined) {
      item[k] = full[k];
    }
  }
  return item;
}

/** 插件图元的 beforeUpdate / afterUpdate、DOM 图元的 setElementStyle 一直按整图元快照工作 ⇒ 不走差量 */
export function canPartialPatch(pen: Pen) {
  return !beforeUpdateFns[pen.type] && !afterUpdateFns[pen.type] && pen.category !== PenCategory.HtmlElement;
}

export function setBackgrounds(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  pen: Pen,
  images?: { [key: string]: CanvasImageSource }
) {
  pen.fillStyles = [];
  for (const bg of pen.backgrounds) {
    switch (bg.type) {
      case BackgroundType.LinearGradient:
      case BackgroundType.RadialGradient:
        if (bg.gradient) {
          pen.fillStyles.push(createBackgroundGradient(ctx, pen, bg.gradient));
        }
        break;
      case BackgroundType.Image:
        if (bg.image && images && images[bg.image]) {
          pen.fillStyles.push(ctx.createPattern(images[bg.image], bg.imageRepetition));
        }
        break;
      default:
        if (bg.color) {
          pen.fillStyles.push(bg.color);
        }
        break;
    }
  }
}

export function setBackground(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  pen: Pen,
  images?: { [key: string]: CanvasImageSource },
) {
  pen.fillStyles = [];
  switch (pen.bkType) {
    case BackgroundType.LinearGradient:
    case BackgroundType.RadialGradient:
      if (pen.gradient) {
        pen.fillStyles.push(createBackgroundGradient(ctx, pen, pen.gradient));
      }
      break;
    case BackgroundType.Image:
      if (pen.backgroundImage && images && images[pen.backgroundImage]) {
        pen.fillStyles.push(ctx.createPattern(images[pen.backgroundImage], 'repeat'));
      }
      break;
    default:
      if (pen.background) {
        pen.fillStyles.push(pen.background);
      }
      break;
  }
}

export function flipRender(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, pen: Pen) {
  if (pen.flipX) {
    ctx.translate(pen.x + pen.ex, 0);
    ctx.scale(-1, 1);
  }
  if (pen.flipY) {
    ctx.translate(0, pen.y + pen.ey);
    ctx.scale(1, -1);
  }
}

export function intPenCoordinates(pen: Pen) {
  pen.x |= 0;
  pen.y |= 0;
  pen.width = Math.round(pen.width);
  pen.height = Math.round(pen.height);
  pen.ex = pen.x + pen.width;
  pen.ey = pen.y + pen.height;
}

export function rotateRender(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, pen: Pen) {
  const { x, y } = pen.pivot;
  ctx.translate(x, y);
  let rotate = (pen.rotate * Math.PI) / 180;
  if (pen.flipX) {
    rotate *= -1;
  }
  if (pen.flipY) {
    rotate *= -1;
  }
  ctx.rotate(rotate);
  ctx.translate(-x, -y);
}

/** 文字默认跟随图元；显式关闭时仅撤销字形方向，文字中心仍随图元位置和枢轴移动。 */
export function transformTextRender(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, pen: Pen) {
  const rotate = pen.textRotate === false && pen.category !== PenCategory.Line ? pen.rotate || 0 : 0;
  const flipX = pen.textFlip === false && pen.flipX ? -1 : 1;
  const flipY = pen.textFlip === false && pen.flipY ? -1 : 1;
  const box = pen.textBox;
  if ((!rotate && flipX === 1 && flipY === 1) || !box || !Number.isFinite(box.x + box.y + box.ex + box.ey)) {
    return;
  }
  const x = (box.x + box.ex) / 2, y = (box.y + box.ey) / 2;
  const direction = (pen.flipX ? -1 : 1) * (pen.flipY ? -1 : 1);
  ctx.translate(x, y);
  rotate && ctx.rotate(-rotate * direction * Math.PI / 180);
  (flipX !== 1 || flipY !== 1) && ctx.scale(flipX, flipY);
  ctx.translate(-x, -y);
}

/** 关闭跟随旋转后扩展局部文字范围，既有旋转脏区和拾取索引必须完整包住实际字形。 */
export function updateTextRenderBounds(pen: Pen) {
  const box = pen.textBox;
  if (pen.textRotate !== false || !pen.rotate || pen.category === PenCategory.Line || !box || !Number.isFinite(box.x + box.y + box.ex + box.ey)) {
    return;
  }
  const angle = pen.rotate * Math.PI / 180, cos = Math.abs(Math.cos(angle)), sin = Math.abs(Math.sin(angle));
  const x = (box.x + box.ex) / 2, y = (box.y + box.ey) / 2;
  const width = (box.ex - box.x) * cos + (box.ey - box.y) * sin;
  const height = (box.ex - box.x) * sin + (box.ey - box.y) * cos;
  box.x = x - width / 2; box.ex = x + width / 2;
  box.y = y - height / 2; box.ey = y + height / 2;
  box.width = width; box.height = height;
}

export function getFont(
  pen: {
    fontStyle?: string;
    fontWeight?: string;
    fontSize?: number;
    fontFamily?: string;
    lineHeight?: number;
  },
  data?: {
    fontStyle?: string;
    fontWeight?: string;
    fontSize?: number;
    fontFamily?: string;
    lineHeight?: number;
  }
) {
  // 按照优先级取值：pen -> data -> options -> 默认值
  const fontStyle = pen.fontStyle ?? data?.fontStyle ?? 'normal';
  const fontWeight = pen.fontWeight ?? data?.fontWeight ?? 'normal';
  const fontSize = pen.fontSize ?? data?.fontSize ?? 12;
  const fontFamily = pen.fontFamily ?? data?.fontFamily ?? 'Arial';
  const lineHeight = pen.lineHeight ?? data?.lineHeight ?? 1.5;

  return `${fontStyle} ${fontWeight} ${fontSize}px/${lineHeight} ${fontFamily}${fontCacheSuffix()}`;
}

export function createLineGradient(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  pen: Pen,
  gradient?: Gradient
): CanvasGradient {
  return createGradient(ctx, pen.x, pen.y, pen.width, pen.height, gradient || pen.lineGradient || {});
}

export function createTextGradient(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  pen: Pen,
  gradient?: Gradient
): CanvasGradient {
  return createGradient(
    ctx,
    pen.textRectX,
    pen.textRectY,
    pen.textRectWidth,
    pen.textRectHeight,
    gradient || pen.textGradient || {}
  );
}

export function createBackgroundGradient(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  pen: Pen,
  gradient: Gradient
): CanvasGradient {
  return createGradient(ctx, pen.x, pen.y, pen.width, pen.height, gradient);
}

export function createGradient(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  gradientConfig: Gradient
): CanvasGradient {
  let gradient: CanvasGradient;

  // 渐变参数均为可选，缺省时补默认值，避免 undefined 参与运算得到 NaN
  const x0 = x + w * (gradientConfig.x0 ?? 0);
  const y0 = y + h * (gradientConfig.y0 ?? 0);
  const x1 = x + w * (gradientConfig.x1 ?? 0);
  const y1 = y + h * (gradientConfig.y1 ?? 0);

  if (gradientConfig.type === GradientType.Radial) {
    const r = h > w ? h : w;
    // r0 默认 0，r1 默认整个区域
    const r0 = Math.max(r * (gradientConfig.r0 ?? 0), 0);
    const r1 = Math.max(r * (gradientConfig.r1 ?? 1), 0);
    // createRadialGradient 遇到非有限值会直接抛错（如图元坐标/尺寸为 NaN），此时回退为不绘制的透明渐变
    if (![x0, y0, r0, r1].every(Number.isFinite)) {
      return ctx.createLinearGradient(0, 0, 0, 0);
    }
    gradient = ctx.createRadialGradient(x0, y0, r0, x0, y0, r1);
  } else {
    gradient = ctx.createLinearGradient(x0, y0, x1, y1);
  }

  // colorStops 为可选字段，缺省时按空数组处理
  for (const item of gradientConfig.colorStops || []) {
    gradient.addColorStop(item.i, item.color);
  }

  return gradient;
}

export function canvasLinerGradientToCss(gradient: Gradient): string {
  if (
    !gradient ||
    gradient.type > 1 ||
    !gradient.colorStops ||
    gradient.colorStops.length === 0 ||
    gradient.x0 === undefined ||
    gradient.y0 === undefined ||
    gradient.x1 === undefined ||
    gradient.y1 === undefined
  ) {
    return '';
  }

  const { x0, y0, x1, y1, colorStops } = gradient;

  const dx = x1 - x0;
  const dy = y1 - y0;

  let rad = Math.atan2(dy, dx) + Math.PI / 2;
  if (rad < 0) rad += 2 * Math.PI;
  const angle = (rad * 180) / Math.PI;

  const stopsStr = colorStops
    .map(({ color, i }) => {
      const percent = Math.round(i * 100);
      return `${color} ${percent}%`;
    })
    .join(',');

  return `linear-gradient(${Math.round(angle)}deg,${stopsStr})`;
}

export function canvasRadialGradientToCss(gradient: Gradient): string {
  if (
    !gradient ||
    !gradient.colorStops ||
    gradient.colorStops.length === 0 ||
    gradient.x0 === undefined ||
    gradient.y0 === undefined ||
    gradient.x1 === undefined ||
    gradient.y1 === undefined
  ) {
    return '';
  }

  // 计算方向角度
  const cx = 0.5;
  const cy = 0.5;

  const dx0 = gradient.x0 - cx;
  const dy0 = gradient.y0 - cy;
  const dx1 = gradient.x1 - cx;
  const dy1 = gradient.y1 - cy;

  const rad = Math.atan2(dy1 - dy0, dx1 - dx0);
  let angle = (rad * 180) / Math.PI;
  if (angle < 0) angle += 360;

  const stopsStr = gradient.colorStops
    .map(({ color, i }) => {
      const percent = Math.round(i * 100);
      return `${color} ${percent}%`;
    })
    .join(',');

  return `linear-gradient(${Math.round(angle)}deg,${stopsStr})`;
}

export function gradientToCss(gradient: Gradient): string {
  if (
    !gradient ||
    gradient.x0 === undefined ||
    gradient.y0 === undefined ||
    gradient.x1 === undefined ||
    gradient.y1 === undefined
  ) {
    return '';
  }

  if (gradient.type > 1) {
    return canvasRadialGradientToCss(gradient);
  }

  return canvasLinerGradientToCss(gradient);
}

/**
 * 视口筛选里「小到不用画」的图元：宽或高 < 2 的节点。
 * 连线不算 —— 水平 / 垂直连线的 width 或 height 恰好是 0，按这条规则会被整条丢掉
 * （平移出视口再回来、缩放后全量重绘时不显示，框选也选不中）。
 * calc 的 calcInViewPens、render 的窄带选取、主线程的框选（selectPensDone）共用这一个判定 ——
 * 前两者不一致会让平移快路径与全量重绘画面不同。
 */
export function isTinyPen(pen: Pen) {
  return pen.category !== PenCategory.Line && (pen.width < 2 || pen.height < 2);
}

/**
 * 根据连线真实路径重新计算长度和包围盒。
 *
 * anchors 变化后必须同步这些派生字段，否则视口筛选和局部重绘仍会使用旧矩形，
 * 导致真实路径进入可视区域后没有被重新绘制。
 */
export function calcLineRect(line: Pen): Rect {
  if (line.calculative) {
    delete line.calculative.lineSegments;
    delete line.calculative.gradientSegments;
  }

  const points = getCurveSegmentPoints(line, 0.02, true, true);
  line.length = getLineSegmentsLength(points);

  const rect = getRectOfPoints(points);
  if (line.lineWidth >= 2 || line.fromArrow || line.toArrow) {
    expandRect(
      rect,
      Math.max(
        Math.round((line.lineWidth || 1) / 2),
        line.fromArrowSize || 0,
        line.toArrowSize || 0,
        10,
      ),
    );
  }

  // 派生端点统一从外框起点和尺寸计算，线程回写与保存重开不得因浮点运算顺序产生漂移。
  rect.ex = rect.x + rect.width;
  rect.ey = rect.y + rect.height;
  Object.assign(line, rect);
  line.pivot = {
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
  };

  return rect;
}

export function dealData(pens: Pen[], penMap?: Map<string, any>) {
  if (!pens) {
    return;
  }

  let animatePens = [];

  let index = 0;
  if (penMap && penMap.size > 0) {
    // 找到当前最大的 index
    let maxIndex = -1;
    for (const pen of penMap.values()) {
      if (pen.index !== undefined && pen.index > maxIndex) {
        maxIndex = pen.index;
      }
    }
    index = maxIndex + 1;
  }

  for (const pen of pens) {
    // 拖拽或打开外部图元时，清理顶层未配置字段，避免属性面板出现 undefined 空配置。
    // 仅处理顶层字段，嵌套配置的结构由对应图元自行维护。
    const penRecord = pen as Record<string, unknown>;
    for (const key of Object.keys(penRecord)) {
      if (penRecord[key] === undefined) {
        delete penRecord[key];
      }
    }

    pen.index = index++;
    if (!pen.id) {
      pen.id = s8();
    }
    if (!pen.rotate) {
      pen.rotate = 0;
    }

    // 兼容历史数据：部分连线只更新了 anchors，保存的包围盒仍是旧值。
    if (pen.category === PenCategory.Line && pen.anchors?.length >= 2) {
      calcLineRect(pen);
    } else {
      if (!pen.ex) {
        pen.ex = pen.x + pen.width;
      }
      if (!pen.ey) {
        pen.ey = pen.y + pen.height;
      }
      if (!pen.pivot) {
        pen.pivot = { x: pen.x + pen.width / 2, y: pen.y + pen.height / 2 };
      }
    }

    if (!pen.anchors && defaultAnchorFns[pen.type]) {
      const anchors = defaultAnchorFns[pen.type](pen);
      if (anchors?.length) {
        pen.anchors = anchors;
      }
    }

    // 打开、粘贴和增量新增共用初始化；运行播放状态不继承外部数据，也不重置已有图元。
    if (pen.type === 'gif') {
      pen.play = pen.autoPlay ? PlayState.Playing : PlayState.None;
    }

    if (penMap) {
      penMap.set(pen.id, pen);
    }

    if (pen.autoPlay) {
      animatePens.push(pen);
    }
  }

  // mind 连线的控制柄由连接节点方向推导，打开画布或增量加入图元后统一补齐。
  const allPens = penMap ? Array.from(penMap.values()) : pens;
  const nodes = allPens.filter((pen) => pen.category !== PenCategory.Line);
  const mindLines = allPens.filter((pen) => pen.category === PenCategory.Line && pen.type === 'mind');
  if (mindLines.length) {
    updateConnectedLines(mindLines, nodes);
  }

  return animatePens;
}

export function makePenId(pen: Pen) {
  const idMap: Record<string, string> = {};
  const id = s8();
  if (pen.id) {
    idMap[pen.id] = id;
  }
  pen.id = id;

  if (Array.isArray(pen.anchors)) {
    for (const pt of pen.anchors) {
      if (pt.id) {
        const id = s8();
        idMap[pt.id] = id;
        pt.id = id;
      }
    }
  }

  return idMap;
}

export function makePensId(pens: Pen[]) {
  // 保留原有返回格式供外部调用兼容；拓扑引用不能使用混合了图元、锚点 ID 的映射。
  const idMap: Record<string, string> = {};
  const penIds = new Map<string, string>();
  const anchorIdsByPen = new Map<string, Map<string, string>>();
  const anchorsByPen = new Map<string, Map<string, Point>>();
  const copies: { pen: Pen; anchorIds: Map<string, string> }[] = [];
  for (const pen of pens) {
    const oldPenId = pen.id;
    const oldAnchorIds = Array.isArray(pen.anchors) ? pen.anchors.map((anchor) => anchor.id) : [];
    if (oldPenId && Array.isArray(pen.anchors)) {
      const anchors = new Map<string, Point>();
      for (const anchor of pen.anchors) {
        if (anchor.id) {
          anchors.set(anchor.id, anchor);
        }
      }
      anchorsByPen.set(oldPenId, anchors);
    }
    Object.assign(idMap, makePenId(pen));
    const anchorIds = new Map<string, string>();
    oldAnchorIds.forEach((id, index) => {
      if (id) {
        anchorIds.set(id, pen.anchors[index].id);
      }
    });
    if (oldPenId) {
      penIds.set(oldPenId, pen.id);
      // 默认锚点 ID（如 "0"、"1"）会在多个图元中重复，必须按旧图元 ID 隔离。
      anchorIdsByPen.set(oldPenId, anchorIds);
    }
    copies.push({ pen, anchorIds });
  }

  // 所有新 ID 分配完成后，再改写引用，避免被图元排列顺序影响。
  for (const { pen, anchorIds } of copies) {
    if (pen.parentId) {
      const parentId = penIds.get(pen.parentId);
      if (parentId) {
        pen.parentId = parentId;
      } else {
        delete pen.parentId;
      }
    }
    if (pen.children) {
      pen.children = pen.children
        .filter((id) => penIds.has(id))
        .map((id) => penIds.get(id))
        .filter((id): id is string => !!id);
    }

    // each 容器：模板 id、字段映射里按 id 指定的图元跟着换成新 id（按 tag 指定的不受影响）。
    // 生成新对象，避免改到复制来源共享的配置
    if (pen.each && (pen.each.template || pen.each.bindings?.length)) {
      const each = { ...pen.each };
      if (each.template) {
        const template = penIds.get(each.template);
        template ? (each.template = template) : delete each.template;
      }
      if (each.bindings) {
        each.bindings = each.bindings.map((binding) =>
          binding.penTag && penIds.has(binding.penTag) ? { ...binding, penTag: penIds.get(binding.penTag) } : binding,
        );
      }
      pen.each = each;
    }

    if (Array.isArray(pen.anchors)) {
      for (const pt of pen.anchors) {
        const connectedPen = penIds.get(pt.connectedPen);
        const connectedAnchor = anchorIdsByPen.get(pt.connectedPen)?.get(pt.connectedAnchor);
        if (pt.id && connectedPen && connectedAnchor) {
          pt.connectedPen = connectedPen;
          pt.connectedAnchor = connectedAnchor;
        } else {
          // 未复制连接对象或锚点已失效时，成对清除连接字段，避免复制品连到原图元。
          delete pt.connectedPen;
          delete pt.connectedAnchor;
        }
      }
    }

    if (pen.connectedLines) {
      const connectedLines: NonNullable<Pen['connectedLines']> = [];
      for (const connection of pen.connectedLines) {
        const penId = penIds.get(connection.penId);
        const penAnchor = anchorIdsByPen.get(connection.penId)?.get(connection.penAnchor);
        const anchor = anchorIds.get(connection.anchor);
        if (penId && penAnchor && anchor) {
          connectedLines.push({ ...connection, penId, penAnchor, anchor });
        } else if (!anchor) {
          // 当前图元的锚点已不存在时，连线端点也不能保留单边连接。
          const targetAnchor = anchorsByPen.get(connection.penId)?.get(connection.penAnchor);
          if (targetAnchor) {
            delete targetAnchor.connectedPen;
            delete targetAnchor.connectedAnchor;
          }
        }
      }
      pen.connectedLines = connectedLines;
    }
  }

  return idMap;
}

/** 按作者 children 顺序迭代展开，重复引用只访问一次，已删除或循环引用的编号不再继续下钻。 */
function expandPenIds(penMap: Map<string, Pen>, pending: string[], visited: Set<string>): Pen[] {
  const pens: Pen[] = [];
  while (pending.length) {
    const id = pending.pop()!;
    if (visited.has(id)) continue;
    const pen = penMap.get(id);
    if (!pen) continue;
    visited.add(id);
    pens.push(pen);
    const children = pen.children;
    if (!children) continue;
    for (let i = children.length - 1; i >= 0; i--) pending.push(children[i]);
  }
  return pens;
}

/** 后代不包含调用方给出的根，拖拽新建图元时根本身可能还没有进入索引。 */
export function getAllChildren(penMap: Map<string, Pen>, pen: Pen): Pen[] {
  if (!pen.children?.length) return [];
  return expandPenIds(penMap, pen.children.slice().reverse(), new Set([pen.id]));
}

/** 按选区顺序展开当前图元及其全部后代，父子同时选中也不会复制出额外的孤立图元。 */
export function getAllPens(penMap: Map<string, Pen>, pens: Pen[]): Pen[] {
  const pending: string[] = [];
  for (let i = pens.length - 1; i >= 0; i--) pending.push(pens[i].id);
  return expandPenIds(penMap, pending, new Set());
}

export function translatePen(
  penMap: Map<string, Pen>,
  pen: Pen,
  offsetX: number,
  offsetY: number,
  beforeUpdate?: Pen[],
  update?: Pen[],
  patchFlag?: PatchFlag
) {
  if (beforeUpdate) {
    beforeUpdate.push(
      patchClone(pen, { parentId: pen.parentId, container: pen.container, textBox: pen.textBox, patchFlag })
    );
  }

  translateRect(pen, offsetX, offsetY);
  translateTextCache(pen, offsetX, offsetY);
  update?.push(patchClone(pen, { parentId: pen.parentId, textBox: pen.textBox, container: pen.container, patchFlag }));

  if (pen.children) {
    pen.children.forEach((id) => {
      const child = penMap.get(id);
      translatePen(penMap, child, offsetX, offsetY, beforeUpdate, update, patchFlag);
    });
  }
}

export function rotatePen(
  penMap: Map<string, Pen>,
  pen: Pen,
  angle: number,
  pivot: Point,
  beforeUpdate?: Pen[],
  update?: Pen[],
  patchFlag?: PatchFlag
) {
  if (beforeUpdate) {
    beforeUpdate.push(patchClone(pen, { patchFlag }));
  }

  if (pen.category === PenCategory.Line) {
    if (pen.anchors) {
      pen.anchors.forEach((pt) => {
        rotatePoint(pt, angle, pivot);
      });
    }
  } else {
    if (pen.pivot.x === pivot.x && pen.pivot.y === pivot.y) {
      // 自身旋转，不用重计算区域
      pen.rotate += angle;
    } else {
      // 区域旋转，需要重计算边界坐标
      const { x, y } = pen;
      rotateRect(pen, angle, pivot);
      const dx = pen.x - x;
      const dy = pen.y - y;
      if (pen.anchors) {
        pen.anchors.forEach((pt) => {
          pt.x += dx;
          pt.y += dy;
        });
      }
      translateTextCache(pen, dx, dy);
    }

    if (pen.rotate % 360 === 0) {
      pen.rotate = 0;
    }

    update?.push(patchClone(pen, { container: pen.container, patchFlag }));

    if (pen.children) {
      pen.children.forEach((id) => {
        const child = penMap.get(id);
        rotatePen(penMap, child, angle, pivot, beforeUpdate, update, patchFlag);
      });
    }
  }
}

/**
 * 围绕组合图元的中心翻转图元及其全部子孙。
 *
 * 组合图元本身不参与绘制，子图元保存的是画布绝对坐标，因此翻转组合时
 * 需要同时镜像子图元的位置、锚点和文字区域，不能只修改根节点的 flipX/flipY。
 * 连线的路径由 anchors 描述，翻转后直接镜像 anchors，避免再经过 flipRender
 * 导致路径被重复翻转；普通图元则通过切换自身翻转标记镜像内部图形。
 */
export function flipPen(
  penMap: Map<string, Pen>,
  pen: Pen,
  flipX: boolean,
  flipY: boolean,
  pivot: Point,
  beforeUpdate?: Pen[],
  update?: Pen[],
  patchFlag?: PatchFlag,
) {
  if (!pen) {
    return;
  }

  beforeUpdate?.push(patchClone(pen, { patchFlag }));

  const mirrorPoint = (point: Point) => {
    if (flipX) {
      point.x = 2 * pivot.x - point.x;
    }
    if (flipY) {
      point.y = 2 * pivot.y - point.y;
    }
  };
  const translatePoint = (point: Point, offsetX: number, offsetY: number) => {
    point.x += offsetX;
    point.y += offsetY;
  };

  const oldX = pen.x;
  const oldY = pen.y;

  // 子图元的矩形和旋转中心使用绝对坐标，需要统一镜像。
  if (flipX) {
    pen.x = 2 * pivot.x - pen.x - pen.width;
    pen.ex = pen.x + pen.width;
  }
  if (flipY) {
    pen.y = 2 * pivot.y - pen.y - pen.height;
    pen.ey = pen.y + pen.height;
  }
  pen.pivot && mirrorPoint(pen.pivot);
  const offsetX = pen.x - oldX;
  const offsetY = pen.y - oldY;
  translateTextCache(pen, offsetX, offsetY);

  if (pen.anchors) {
    pen.anchors.forEach((anchor) => {
      if (pen.category === PenCategory.Line) {
        mirrorPoint(anchor);
        anchor.cp1 && mirrorPoint(anchor.cp1);
        anchor.cp2 && mirrorPoint(anchor.cp2);
      } else {
        // 普通图元的锚点保存翻转前坐标，翻转标记会在连接点计算时完成
        // 局部镜像，因此这里只跟随图元平移，避免重复镜像。
        translatePoint(anchor, offsetX, offsetY);
        anchor.cp1 && translatePoint(anchor.cp1, offsetX, offsetY);
        anchor.cp2 && translatePoint(anchor.cp2, offsetX, offsetY);
      }
    });
  }

  if (pen.category !== PenCategory.Line) {
    // 镜像会改变旋转方向；同时翻转两个轴等价于旋转 180 度，方向不变。
    if (flipX !== flipY && pen.rotate) {
      pen.rotate = -pen.rotate;
    }
    if (flipX) {
      pen.flipX = !pen.flipX;
    }
    if (flipY) {
      pen.flipY = !pen.flipY;
    }
  }

  update?.push(patchClone(pen, { container: pen.container, textBox: pen.textBox, patchFlag }));

  pen.children?.forEach((id) => {
    const child = penMap.get(id);
    if (child) {
      flipPen(penMap, child, flipX, flipY, pivot, beforeUpdate, update, patchFlag);
    }
  });
}

/** 是否为启用了 flex 布局的容器图元 */
export function isFlexContainer(pen?: Pen): boolean {
  return !!pen && !!pen.container && pen.layout?.type === 'flex' && pen.category !== PenCategory.Line;
}

export function resizePen(
  penMap: Map<string, Pen>,
  activeBoundary: Rect,
  oldBoundary: Rect,
  pen: Pen,
  beforeUpdate?: Pen[],
  update?: Pen[],
  patchFlag?: PatchFlag
) {
  if (beforeUpdate) {
    beforeUpdate.push(patchClone(pen, { patchFlag }));
  }

  const oldPenRect = {
    x: pen.x,
    y: pen.y,
    width: pen.width,
    height: pen.height,
  };

  const scaleX = activeBoundary.width / oldBoundary.width;
  const scaleY = activeBoundary.height / oldBoundary.height;
  // 正向缩放保留作者未设置的翻转字段，不能因临时尺寸覆盖给图纸补写false。
  if (scaleX < 0) pen.flipX = !pen.flipX;
  if (scaleY < 0) pen.flipY = !pen.flipY;

  const oldCenter = {
    x: pen.x + pen.width / 2,
    y: pen.y + pen.height / 2,
  };

  const angle = pen.rotate || 0;
  const rad = (angle * Math.PI) / 180;

  const oldBoundaryCenter = {
    x: oldBoundary.x + oldBoundary.width / 2,
    y: oldBoundary.y + oldBoundary.height / 2,
  };
  const newBoundaryCenter = {
    x: activeBoundary.x + activeBoundary.width / 2,
    y: activeBoundary.y + activeBoundary.height / 2,
  };

  const dx = oldCenter.x - oldBoundaryCenter.x;
  const dy = oldCenter.y - oldBoundaryCenter.y;

  const [localX, localY] = rotateVector(dx, dy, -rad);

  const scaledLocalX = localX * scaleX;
  const scaledLocalY = localY * scaleY;

  const [newDx, newDy] = rotateVector(scaledLocalX, scaledLocalY, rad);

  const newCenter = {
    x: newBoundaryCenter.x + newDx,
    y: newBoundaryCenter.y + newDy,
  };

  pen.width *= Math.abs(scaleX);
  pen.height *= Math.abs(scaleY);

  pen.x = newCenter.x - pen.width / 2;
  pen.y = newCenter.y - pen.height / 2;
  pen.ex = pen.x + pen.width;
  pen.ey = pen.y + pen.height;

  if (pen.anchors) {
    // 锚点保存的是图元未旋转前的绝对坐标，需要按图元自身的新旧矩形换算，不能直接使用选区的旋转缩放矩阵。
    pen.anchors.forEach((anchor) => resizeAnchor(anchor, oldPenRect, pen));
  }

  const pivotDx = pen.pivot.x - oldBoundaryCenter.x;
  const pivotDy = pen.pivot.y - oldBoundaryCenter.y;

  const [localPivotX, localPivotY] = rotateVector(pivotDx, pivotDy, -rad);

  const scaledPivotX = localPivotX * scaleX;
  const scaledPivotY = localPivotY * scaleY;

  const [newPivotDx, newPivotDy] = rotateVector(scaledPivotX, scaledPivotY, rad);

  pen.pivot.x = newBoundaryCenter.x + newPivotDx;
  pen.pivot.y = newBoundaryCenter.y + newPivotDy;

  update?.push(patchClone(pen, { container: pen.container, patchFlag }));

  // 滚动容器：子图元保持自身尺寸，只跟着视口左上角平移；容器比内容小时由滚动查看
  if (pen.children && isClipContainer(pen) && !isFlexContainer(pen)) {
    const c = pen.container;
    const dx = pen.x + pen.width * c.x - (oldPenRect.x + oldPenRect.width * c.x);
    const dy = pen.y + pen.height * c.y - (oldPenRect.y + oldPenRect.height * c.y);
    if (dx || dy) {
      for (const id of pen.children) {
        const child = penMap.get(id);
        child && translatePen(penMap, child, dx, dy, beforeUpdate, update, patchFlag);
      }
    }
    return;
  }

  // flex 容器的子图元保持自身尺寸，位置由调用方重新布局决定，这里不做等比缩放
  if (pen.children && !isFlexContainer(pen)) {
    for (const id of pen.children) {
      const child = penMap.get(id);
      if (child) {
        resizePen(penMap, activeBoundary, oldBoundary, child, beforeUpdate, update, patchFlag);
      }
    }
  }
}

export function resizeAnchor(anchor: Point, oldRect: Rect, newRect: Rect) {
  resizeAnchorPoint(anchor, oldRect, newRect);
  anchor.cp1 && resizeAnchorPoint(anchor.cp1, oldRect, newRect);
  anchor.cp2 && resizeAnchorPoint(anchor.cp2, oldRect, newRect);
}

function resizeAnchorPoint(point: Point, oldRect: Rect, newRect: Rect) {
  point.x = oldRect.width
    ? newRect.x + ((point.x - oldRect.x) / oldRect.width) * newRect.width
    : point.x + newRect.x - oldRect.x;
  point.y = oldRect.height
    ? newRect.y + ((point.y - oldRect.y) / oldRect.height) * newRect.height
    : point.y + newRect.y - oldRect.y;

  // 图元尺寸变化后，旧的旋转绝对坐标已经失效，后续交互时再按需计算。
  delete point.absoluteX;
  delete point.absoluteY;
}

export function calcIconRect(
  pen: Pen,
  defaultWidth = Math.min(pen.width, pen.height),
  defaultHeight = defaultWidth,
): Rect {
  const width = pen.iconWidth || pen.iconSize || defaultWidth;
  const height = pen.iconHeight || pen.iconSize || defaultHeight;
  const align = pen.iconAlign || Align.Center;

  let x: number;
  if (pen.iconLeft != undefined) {
    x = pen.x + pen.iconLeft;
  } else if (align & Align.Right) {
    x = pen.ex - width;
  } else if (align & Align.Left) {
    x = pen.x;
  } else {
    x = pen.x + (pen.width - width) / 2;
  }

  let y: number;
  if (pen.iconTop != undefined) {
    y = pen.y + pen.iconTop;
  } else if (align & Align.Bottom) {
    y = pen.ey - height;
  } else if (align & Align.Top) {
    y = pen.y;
  } else {
    y = pen.y + (pen.height - height) / 2;
  }

  return {
    x,
    y,
    width,
    height,
    ex: x + width,
    ey: y + height,
  };
}

/**
 * 设置图标字体并返回最终字号。
 * 未指定 iconSize 时，字号默认取图标区域宽高的较小值；
 * 若字形本身是宽字形（步进宽度大于 1em），按图元可用宽度等比缩小字号，保证图标完整显示。
 */
export function applyIconFont(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  pen: Pen,
  rect: Rect,
): number {
  const fontPrefix = `${pen.iconWeight || 'normal'} `;
  // 图标与文字使用同一缓存代次，字体晚到或卸载后不能继续命中旧回退字形。
  const fontSuffix = `px ${pen.iconFamily}${fontCacheSuffix()}`;
  let size = pen.iconSize || Math.min(rect.width, rect.height);
  ctx.font = `${fontPrefix}${size}${fontSuffix}`;

  if (!pen.iconSize && size > 0) {
    const maxWidth = pen.iconWidth || pen.width;
    const glyphWidth = ctx.measureText(pen.icon).width;
    if (glyphWidth > maxWidth) {
      size = (size * maxWidth) / glyphWidth;
      ctx.font = `${fontPrefix}${size}${fontSuffix}`;
    }
  }

  return size;
}

export function calcImageRect(pen: Pen, image: CanvasImageSource): Rect {
  const rect = {
    x: pen.x,
    y: pen.y,
    width: pen.width,
    height: pen.height,
    ex: pen.x + pen.width,
    ey: pen.y + pen.height,
  };

  if (!pen.imageRatio) {
    return rect;
  }

  const imageLike = image as {
    width?: number;
    height?: number;
  };
  const imageWidth = imageLike.width;
  const imageHeight = imageLike.height;
  if (!imageWidth || !imageHeight) {
    return rect;
  }

  const scale = Math.min(rect.width / imageWidth, rect.height / imageHeight);
  const ratioWidth = imageWidth * scale;
  const ratioHeight = imageHeight * scale;
  const x = rect.x + (rect.width - ratioWidth) / 2;
  const y = rect.y + (rect.height - ratioHeight) / 2;

  return {
    x,
    y,
    width: ratioWidth,
    height: ratioHeight,
    ex: x + ratioWidth,
    ey: y + ratioHeight,
  };
}

/** 文字缺测与空串才表示无内容，运行绑定的数值零和布尔假仍须进入文字层。 */
export function hasTextContent(pen: Pen) {
  return hasText(pen.text);
}

export function calcTextRect(pen: Pen) {
  const bounds = getTextLayoutBounds(pen);
  pen.textRectX = bounds.x;
  pen.textRectY = bounds.y;
}

/** 同步搬运文字排版缓存；文字框可能引用图元枢轴，只移动四边，避免枢轴被重复平移。 */
export function translateTextCache(pen: Pen, offsetX: number, offsetY: number) {
  if (pen.textRectX !== undefined) pen.textRectX += offsetX;
  if (pen.textRectY !== undefined) pen.textRectY += offsetY;
  if (pen.textBox) {
    pen.textBox.x += offsetX;
    pen.textBox.ex += offsetX;
    pen.textBox.y += offsetY;
    pen.textBox.ey += offsetY;
  }
  pen.textLines?.forEach((line) => translateRect(line, offsetX, offsetY));
}

export function calcTextLines(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, pen: Pen) {
  pen.textBox = { x: Infinity, y: Infinity, ex: -Infinity, ey: -Infinity };
  const letterSpacing = pen.letterSpacing || 0;
  const textWidth = getTextLayoutWidth(pen);
  const textHeight = getTextLayoutHeight(pen);

  // 翻译和小数位格式只影响当前绘制结果，保留图元原文及业务数据。
  let text = pen.text == undefined ? '' : t(String(pen.text));
  if (pen.keepDecimal != undefined && text.trim() !== '' && !isNaN(+text)) {
    text = (+text).toFixed(pen.keepDecimal);
  }

  const rowHeight = (pen.fontSize || 12) * (pen.lineHeight || 1.5);
  if (pen.textWrap === TextWrap.Nowrap) {
    pen.textRectHeight = rowHeight;
    const measuredWidth = measureTextWidth(ctx, text, letterSpacing);
    if (!textWidth || pen.ellipsis === false || measuredWidth <= textWidth) {
      pen.textRectWidth = measuredWidth;
      pen.textLines = [getTextLineItem(pen, text, measuredWidth, rowHeight)];

      return;
    }

    // 计算省略号文字
    const len = text.length;
    const split = Math.floor(textWidth / (pen.fontSize || 12)); // 先估算，再用真实字体宽度校正
    if (split < len) {
      for (let i = split; i <= len; i++) {
        const line = text.slice(0, i) + ellipsis;
        const lineWidth = measureTextWidth(ctx, line, letterSpacing);
        if (lineWidth > textWidth) {
          if (i > split) {
            const fallback = getTextEllipsis(ctx, text.slice(0, i - 1), textWidth, letterSpacing);
            pen.textRectWidth = fallback.textWidth;
            pen.textLines = [getTextLineItem(pen, fallback.line, fallback.textWidth, rowHeight)];
            return;
          }
          break;
        } else {
          pen.textLines = [getTextLineItem(pen, line, lineWidth, rowHeight)];
          pen.textRectWidth = lineWidth;
        }
      }
    }

    for (let i = split - 1; i >= 0; i--) {
      const line = text.slice(0, i) + ellipsis;
      const lineWidth = measureTextWidth(ctx, line, letterSpacing);
      if (lineWidth <= textWidth) {
        pen.textRectWidth = lineWidth;
        pen.textLines = [getTextLineItem(pen, line, lineWidth, rowHeight)];
        return;
      }
    }

    pen.textRectWidth = measureTextWidth(ctx, ellipsis, letterSpacing);
    pen.textLines = [getTextLineItem(pen, ellipsis, pen.textRectWidth, rowHeight)];
    return;
  }

  const lines = text.split(/[\n]/g);
  let wrapLines: string[] = [];
  let wrapLineWidths: number[] = [];
  if (textWidth > 0 && pen.textWrap !== TextWrap.Line) {
    for (const line of lines) {
      const linesAndWidths = wrapLineByWord(ctx, line, textWidth, letterSpacing);
      wrapLines.push(...linesAndWidths.lines);
      wrapLineWidths.push(...linesAndWidths.textWidths);
    }
  } else {
    // 显式换行必须保留空行，且始终提前计算行宽，避免省略逻辑访问未初始化数组。
    wrapLines = lines;
    wrapLineWidths = lines.map((line) => measureTextWidth(ctx, line, letterSpacing));
  }

  if (textWidth > 0 && textHeight > 0) {
    // 仅补偿行高换算的浮点舍入，恰好容纳的末行不能因缩放误差被省略。
    const rowRatio = textHeight / rowHeight;
    const calcRows = Math.floor(rowRatio + Math.max(1, Math.abs(rowRatio)) * Number.EPSILON * 4);
    const maxRows = calcRows > 1 ? calcRows : 1;
    if (pen.ellipsis !== false && wrapLines.length > maxRows) {
      wrapLines = wrapLines.slice(0, maxRows);
      wrapLineWidths = wrapLineWidths.slice(0, maxRows);
      const lineInfo = getTextEllipsis(ctx, wrapLines[maxRows - 1], textWidth, letterSpacing);
      wrapLines[maxRows - 1] = lineInfo.line;
      wrapLineWidths[maxRows - 1] = lineInfo.textWidth;
    }
  }

  if (textWidth > 0) {
    pen.textRectWidth = textWidth;
  }

  pen.textRectHeight = wrapLines.length * rowHeight;

  pen.textLines = [];
  for (let i = 0; i < wrapLines.length; i++) {
    const lineWidth = wrapLineWidths[i] ?? measureTextWidth(ctx, wrapLines[i], letterSpacing);
    const item = getTextLineItem(pen, wrapLines[i], lineWidth, rowHeight, i);
    pen.textLines.push(item);
    if (pen.textRectWidth < lineWidth || !pen.textRectWidth) {
      pen.textRectWidth = lineWidth;
    }
  }
}

function getTextLineItem(pen: Pen, text: string, textWidth: number, rowHeight: number, i = 0) {
  // 计算文字绘画坐标
  let x = pen.textRectX;
  const width = getTextLayoutWidth(pen) || pen.width;
  if (!pen.textAlign || pen.textAlign === TextAlign.Center) {
    x = pen.textRectX + (width - textWidth) / 2;
  } else if (pen.textAlign === TextAlign.Right) {
    x = pen.textRectX + (width - textWidth);
  }

  let y = pen.textRectY + i * rowHeight - 0.5;
  // 文字边距及百分比尺寸已在布局区域换算，垂直对齐必须使用同一区域高度。
  const textHeight = getTextLayoutHeight(pen) ?? pen.height;
  // 计算文字垂直对齐偏移量
  if (!pen.textVertical || pen.textVertical === TextVertical.Middle) {
    y += (textHeight - pen.textRectHeight) / 2;
  } else if (pen.textVertical === TextVertical.Bottom) {
    y += textHeight - pen.textRectHeight;
  }

  const ex = x + textWidth;
  const ey = y + rowHeight;

  if (x < pen.textBox.x) {
    pen.textBox.x = x;
  }
  if (y < pen.textBox.y) {
    pen.textBox.y = y;
  }
  if (ex > pen.textBox.ex) {
    pen.textBox.ex = ex;
  }
  if (ey > pen.textBox.ey) {
    pen.textBox.ey = ey;
  }

  return { text, x, y, textWidth, textHeight: rowHeight, ex, ey };
}

function getTextEllipsis(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  width: number,
  letterSpacing = 0
) {
  for (let i = text.length; i > -1; --i) {
    const line = text.slice(0, i) + ellipsis;
    const textWidth = measureTextWidth(ctx, line, letterSpacing);
    if (textWidth <= width) {
      return { line, textWidth };
    }
  }

  const textWidth = measureTextWidth(ctx, ellipsis, letterSpacing);
  return { line: ellipsis, textWidth };
}

function measureTextWidth(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  text: string,
  letterSpacing = 0,
) {
  return ctx.measureText(text).width + text.length * letterSpacing;
}

function wrapLineByWord(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  line: string,
  width: number,
  letterSpacing = 0
) {
  if (!line) {
    return { lines: [''], textWidths: [0] };
  }

  const lines: string[] = [];
  const textWidths: number[] = [];
  const words = getWords(line);
  let current = '';
  const pushCurrent = () => {
    if (current) {
      lines.push(current);
      textWidths.push(measureTextWidth(ctx, current, letterSpacing));
      current = '';
    }
  };

  for (const word of words) {
    const wordWidth = measureTextWidth(ctx, word, letterSpacing);
    if (width <= 0 || wordWidth <= width) {
      const candidate = current + word;
      if (!current || measureTextWidth(ctx, candidate, letterSpacing) <= width) {
        current = candidate;
      } else {
        pushCurrent();
        current = word;
      }
      continue;
    }

    // 单个英文单词比文本框还宽时，逐字符兜底，不能把整个单词静默丢掉。
    pushCurrent();
    const split = wrapLineByAll(ctx, word, width, letterSpacing);
    lines.push(...split.lines.slice(0, -1));
    textWidths.push(...split.textWidths.slice(0, -1));
    current = split.lines[split.lines.length - 1] || '';
  }

  if (current || !lines.length) {
    lines.push(current);
    textWidths.push(measureTextWidth(ctx, current, letterSpacing));
  }

  return { lines, textWidths };
}

function wrapLineByAll(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  line: string,
  width: number,
  letterSpacing = 0,
) {
  const lines: string[] = [];
  const textWidths: number[] = [];
  if (!line) {
    return { lines: [''], textWidths: [0] };
  }
  if (width <= 0) {
    return { lines: [line], textWidths: [measureTextWidth(ctx, line, letterSpacing)] };
  }

  let current = '';
  for (const char of line) {
    const candidate = current + char;
    if (!current || measureTextWidth(ctx, candidate, letterSpacing) <= width) {
      current = candidate;
    } else {
      lines.push(current);
      textWidths.push(measureTextWidth(ctx, current, letterSpacing));
      current = char;
    }
  }

  if (current) {
    lines.push(current);
    textWidths.push(measureTextWidth(ctx, current, letterSpacing));
  }

  return { lines, textWidths };
}

/** 文字（含输入框）是否允许撑出图元边界：文字图元和连线按内容自然尺寸，其余形状受边界约束。 */
export function isTextOverflowAllowed(pen: Pen) {
  return pen.type === 'text' || pen.category === PenCategory.Line;
}

/** 计算文字区域，避免把百分比配置原地换算后在重复布局时累乘。 */
export function getTextLayoutBounds(pen: Pen) {
  const unit = !!pen.textUnit;
  const widthScale = unit ? pen.width : 1;
  const heightScale = unit ? pen.height : 1;
  const left = pen.textLeft == undefined ? 0 : pen.textLeft * widthScale;
  const right = pen.textRight == undefined ? 0 : pen.textRight * widthScale;
  const top = pen.textTop == undefined ? 0 : pen.textTop * heightScale;
  const bottom = pen.textBottom == undefined ? 0 : pen.textBottom * heightScale;
  const innerWidth = Math.max(0, pen.width - left - right);
  const innerHeight = Math.max(0, pen.height - top - bottom);
  const overflowAllowed = isTextOverflowAllowed(pen);

  let width: number | undefined;
  if (pen.textLeft != undefined && pen.textRight != undefined) {
    width = innerWidth;
  } else if (pen.textWidth != undefined) {
    width = unit ? pen.textWidth * pen.width : pen.textWidth;
  } else if (!overflowAllowed) {
    width = innerWidth;
  }
  if (!overflowAllowed && width != undefined) {
    width = Math.min(Math.max(0, width), innerWidth);
  }

  let height: number | undefined;
  if (pen.textTop != undefined && pen.textBottom != undefined) {
    height = innerHeight;
  } else if (pen.textHeight != undefined) {
    height = unit ? pen.textHeight * pen.height : pen.textHeight;
  } else if (!overflowAllowed) {
    height = innerHeight;
  }

  let x = left;
  if (pen.textLeft == undefined && pen.textRight != undefined && width != undefined) {
    x = pen.width - right - width;
  } else if (pen.textLeft == undefined && pen.textRight == undefined && width != undefined) {
    switch (pen.textAlign || TextAlign.Center) {
      case TextAlign.Right:
        x = pen.width - width;
        break;
      case TextAlign.Center:
        x = (pen.width - width) / 2;
        break;
    }
  }

  let y = top;
  if (pen.textTop == undefined && pen.textBottom != undefined && height != undefined) {
    y = pen.height - bottom - height;
  } else if (pen.textTop == undefined && pen.textBottom == undefined && height != undefined) {
    switch (pen.textVertical || TextVertical.Middle) {
      case TextVertical.Bottom:
        y = pen.height - height;
        break;
      case TextVertical.Middle:
        y = (pen.height - height) / 2;
        break;
    }
  }

  return {
    x: pen.x + x,
    y: pen.y + y,
    width,
    height,
  };
}

export function getTextLayoutWidth(pen: Pen) {
  return getTextLayoutBounds(pen).width;
}

export function getTextLayoutHeight(pen: Pen) {
  return getTextLayoutBounds(pen).height;
}

function getWords(txt: string) {
  const words: string[] = [];
  let word = '';
  for (let i = 0; i < txt.length; ++i) {
    const ch = txt.charCodeAt(i);
    if (ch < 33 || ch > 126) {
      if (word) {
        words.push(word);
        word = '';
      }
      words.push(txt[i]);
    } else {
      word += txt[i];
    }
  }

  if (word) {
    words.push(word);
  }

  return words;
}

function getWordLens(txt: string) {
  const words: number[] = [];
  let word = '';
  for (let i = 0; i < txt.length; ++i) {
    const ch = txt.charCodeAt(i);
    if (ch < 33 || ch > 126) {
      if (word) {
        words.push(word.length);
        word = '';
      }
      words.push(txt[i].length);
    } else {
      word += txt[i];
    }
  }

  if (word) {
    words.push(word.length);
  }

  return words;
}

/** 仅检查自身与祖先的显隐属性，供允许独立选中非当前状态的操作使用。 */
export function isEffectiveVisible(pen: Pen, penMap: Map<string, Pen>): boolean {
  // 合法父链不会超过索引长度，异常环不再无限递归。
  let remaining = penMap.size;
  while (pen) {
    if (pen.visible === false || remaining-- < 0) return false;
    if (!pen.parentId) break;
    pen = penMap.get(pen.parentId);
  }
  return true;
}

/** 是否会裁剪子孙的容器（滚动容器 / each 循环容器）：子孙只在容器视口内显示、可点击 */
export function isClipContainer(pen?: Pen): boolean {
  return !!pen && !!pen.container && (pen.type === 'scroll' || pen.type === 'each');
}

/** 容器视口：container 比例区域（画布绝对坐标） */
export function getClipRect(pen: Pen) {
  const c = pen.container;
  return {
    x: pen.x + pen.width * c.x,
    y: pen.y + pen.height * c.y,
    width: pen.width * c.width,
    height: pen.height * c.height,
  };
}

/**
 * 滚动内容末端的留白：flex 布局的右 / 下内边距。
 * 和网页滚动容器一样，滚到底 / 最右时最后一项后面也留出 padding，不贴着视口边缘
 */
export function getScrollEndPadding(pen: Pen) {
  const p = pen.layout?.padding;
  const [, right, bottom] = Array.isArray(p) ? p : [p, p, p, p];
  return { right: right || 0, bottom: bottom || 0 };
}

/** 图元所有祖先裁剪容器的视口（由内到外）；没有时返回 undefined */
export function getAncestorClipRects(pen: Pen, penMap: Map<string, Pen>) {
  let rects: { x: number; y: number; width: number; height: number }[] | undefined;
  let cur = pen.parentId ? penMap.get(pen.parentId) : undefined;
  let remaining = penMap.size;
  while (cur && remaining-- > 0) {
    if (isClipContainer(cur)) {
      (rects || (rects = [])).push(getClipRect(cur));
    }
    cur = cur.parentId ? penMap.get(cur.parentId) : undefined;
  }
  return rects;
}

/** 逐级识别祖先选择的分支，直接父级展示全部时仍可能被上层状态隐藏。 */
export function isEffectiveShowChild(pen: Pen, penMap: Map<string, Pen>): boolean {
  let remaining = penMap.size;
  while (pen.parentId) {
    if (!remaining--) return false;
    const parent = penMap.get(pen.parentId);
    if (!parent) {
      break;
    }
    if (parent.showChild !== undefined && parent.children?.[parent.showChild] !== pen.id) {
      return false;
    }
    pen = parent;
  }

  return true;
}

/** 内层裁剪只引用外层节点，兄弟图元共享矩形与滚动条归属。 */
interface PenRenderClip {
  pen: Pen;
  rect: ReturnType<typeof getClipRect>;
  outer?: PenRenderClip;
}

/** 祖先对直接子图元的约束。未指定分支表示全部显示，空分支表示索引无效。 */
interface PenRenderScope {
  only?: string | null;
  clip?: PenRenderClip;
}

const openRenderScope: PenRenderScope = Object.freeze({});

/** 可见性、状态分支和滚动裁剪只在本次同步绘制或导出内共享，不跨动画帧保留几何。 */
export function createPenRenderLookup(penMap: Map<string, Pen>) {
  let scopes: Map<string, PenRenderScope | false>;
  const path: Pen[] = [];

  /** 从最近的已知祖先向内解析，预登记隐藏状态使坏父链有界退出。 */
  function resolveParent(id: string): PenRenderScope | false {
    scopes ??= new Map();
    let scope: PenRenderScope | false = openRenderScope;
    while (id) {
      const cached = scopes.get(id);
      if (cached !== undefined) {
        scope = cached;
        break;
      }
      const parent = penMap.get(id);
      if (!parent) break;
      scopes.set(id, false);
      if (parent.visible === false) {
        scope = false;
        break;
      }
      path.push(parent);
      id = parent.parentId;
    }
    while (path.length) {
      const parent = path.pop()!;
      if (!scope || (scope.only !== undefined && scope.only !== parent.id)) {
        scope = false;
        continue;
      }
      const only = parent.showChild === undefined ? undefined : parent.children?.[parent.showChild] ?? null;
      const clip: PenRenderClip = isClipContainer(parent)
        ? { pen: parent, rect: getClipRect(parent), outer: scope.clip } : scope.clip;
      if (!clip && only === undefined) scope = openRenderScope;
      else if (clip !== scope.clip || only !== scope.only) scope = { only, clip };
      scopes.set(parent.id, scope);
    }
    return scope;
  }

  return (pen: Pen): PenRenderScope | false => {
    if (pen.visible === false) return false;
    if (!pen.parentId) return openRenderScope;
    const parent = scopes?.get(pen.parentId) ?? resolveParent(pen.parentId);
    return parent && (parent.only === undefined || parent.only === pen.id) ? parent : false;
  };
}

export function updateNodeLines(penMap: Map<string, Pen>, node: Pen): Pen[] {
  const lines: Pen[] = [];

  return lines;
}

/**
 * 获取锚点在画布中的实际坐标。
 * 图元锚点保存的是翻转、旋转前坐标，连线端点必须使用最终显示坐标。
 */
export function getPenAnchorPosition(pen: Pen, anchor: Point): Point {
  const point = structuredClone(anchor);
  // 图元的接口方向与坐标同为局部值，先镜像再旋转到最接近的画布轴向。
  if (point.direction !== undefined && point.direction !== Direction.None) {
    let direction = point.direction;
    if (pen.flipX && direction % 2 === 1) direction = (direction + 2) % 4;
    if (pen.flipY && direction % 2 === 0) direction = (direction + 2) % 4;
    const turns = Math.floor(((pen.rotate || 0) + 45) / 90);
    point.direction = ((direction + turns) % 4 + 4) % 4;
  }

  if (pen.flipX) {
    point.x = pen.x + pen.ex - point.x;
  }
  if (pen.flipY) {
    point.y = pen.y + pen.ey - point.y;
  }
  if (pen.rotate) {
    rotatePoint(
      point,
      pen.rotate,
      pen.pivot || {
        x: pen.x + pen.width / 2,
        y: pen.y + pen.height / 2,
      },
    );
  }

  return point;
}

/** 批量接到图上已有设备前，先在反向表副本上核对所有接口及实际位置。 */
export function prepareExistingConnections(penMap: Map<string, Pen>, lines: Pen[]) {
  const drafts = new Map<string, Pen>();
  const ids = new Set<string>();
  for (const line of lines) {
    if (!line.id || ids.has(line.id) || penMap.has(line.id) || line.category !== PenCategory.Line || !line.anchors || line.anchors.length < 2) return;
    ids.add(line.id);
    const from = line.anchors[0], to = line.anchors[line.anchors.length - 1];
    if (!from.id || !to.id || from.id === to.id) return;
    for (const end of [from, to]) {
      const target = end.connectedPen && penMap.get(end.connectedPen);
      if (!target || !canUsePenAnchors(target) || target.category === PenCategory.Line || !end.connectedAnchor) return;
      const anchor = target.anchors?.find(item => item.id === end.connectedAnchor);
      if (!anchor || anchor.visible === false || anchor.disabled) return;
      const position = getPenAnchorPosition(target, anchor);
      if (!(Math.hypot(end.x - position.x, end.y - position.y) <= 0.01)) return;
      let draft = drafts.get(target.id);
      if (!draft) {
        draft = { ...target, connectedLines: [...(target.connectedLines || [])] };
        drafts.set(target.id, draft);
      }
      const size = draft.connectedLines.length;
      connectLine(draft, anchor, line, end);
      if (draft.connectedLines.length !== size + 1) return;
    }
  }
  return drafts;
}

/** 主画布直接查图元表，预览可将拖动后的坐标和固定端点组合成只读查询。 */
type ConnectionNodes = Pick<ReadonlyMap<string, Pen>, 'get'>;

/** 根据最新图元位置更新连线；正交线会丢弃旧中间折点并重新路由。 */
export function updateConnectedLine(line: Pen, nodeMap: ConnectionNodes): Pen {
  if (!line?.anchors?.length) {
    return line;
  }

  for (const lineAnchor of line.anchors) {
    if (!lineAnchor.connectedPen || !lineAnchor.connectedAnchor) {
      continue;
    }

    const node = nodeMap.get(lineAnchor.connectedPen);
    const nodeAnchor = node?.anchors?.find((anchor) => anchor.id === lineAnchor.connectedAnchor);
    if (!node || !nodeAnchor) {
      continue;
    }

    const oldX = lineAnchor.x;
    const oldY = lineAnchor.y;
    const point = getPenAnchorPosition(node, nodeAnchor);
    const dx = point.x - oldX;
    const dy = point.y - oldY;

    lineAnchor.x = point.x;
    lineAnchor.y = point.y;

    // 设备旋转和镜像后原路径的方向已过期，每次重排按当前可见接口重新取向。
    if (line.type === 'orthogonal' || line.type === 'mind') {
      lineAnchor.direction = point.direction !== undefined && point.direction !== Direction.None ? point.direction : getDirection(
        { x: node.x + node.width / 2, y: node.y + node.height / 2 },
        point,
      );
    }

    // curve 和 mind 连线的控制点需要随着端点一起移动,保持曲线形状
    if ((line.type === 'curve' || line.type === 'mind') && (dx !== 0 || dy !== 0)) {
      if (lineAnchor.cp1) {
        lineAnchor.cp1.x += dx;
        lineAnchor.cp1.y += dy;
      }
      if (lineAnchor.cp2) {
        lineAnchor.cp2.x += dx;
        lineAnchor.cp2.y += dy;
      }
    }
  }

  if (line.type === 'orthogonal' && line.anchors.length >= 2) {
    const from = structuredClone(line.anchors[0]);
    const to = structuredClone(line.anchors[line.anchors.length - 1]);
    const fromNode = from.connectedPen ? nodeMap.get(from.connectedPen) : undefined;

    // 正交算法会根据起点所属图元的边界和端点方向生成出线段。
    if (fromNode) {
      from.host = {
        x: fromNode.x,
        y: fromNode.y,
        ex: fromNode.ex,
        ey: fromNode.ey,
      };
    }
    if (from.direction === undefined && fromNode) {
      from.direction = getDirection(
        { x: fromNode.x + fromNode.width / 2, y: fromNode.y + fromNode.height / 2 },
        from,
      );
    }

    const routedPoints = getOrthogonalPoint(from, to);
    const last = routedPoints[routedPoints.length - 1] || from;
    if (last !== to) {
      // 极短连线可能被正交算法省略终点；已连接端点必须保留，必要时补一个直角折点。
      if (last.x !== to.x && last.y !== to.y) {
        routedPoints.push({ id: s8(), x: last.x, y: to.y });
      }
      routedPoints.push(to);
    }
    line.anchors = simplifyOrthogonalPoints([from, ...routedPoints], true);
    for (const anchor of line.anchors) {
      delete anchor.host;
      delete anchor.temp;
    }
  }

  if (line.type === 'mind' && line.anchors.length >= 2) {
    // mind 语义上只有起终两点，兼容清理旧数据或异常交互留下的中间锚点。
    if (line.anchors.length > 2) {
      line.anchors = [line.anchors[0], line.anchors[line.anchors.length - 1]];
    }
    const from = line.anchors[0];
    const fromNode = from.connectedPen ? nodeMap.get(from.connectedPen) : undefined;
    updateMindControlPoints(line, fromNode);
  }

  calcLineRect(line);

  return line;
}

/** 按 1.0 mind 连线规则生成首尾三阶贝塞尔控制点。 */
export function updateMindControlPoints(line: Pen, fromNode?: Pen) {
  if (!line?.anchors || line.anchors.length < 2) {
    return;
  }

  const from = line.anchors[0];
  const to = line.anchors[line.anchors.length - 1];
  let direction = Direction.None;
  const fromNodeAnchor = fromNode?.anchors?.find((anchor) => anchor.id === from.connectedAnchor);

  if (from.direction !== undefined && from.direction !== Direction.None) {
    direction = from.direction;
  } else if (fromNodeAnchor?.direction !== undefined && fromNodeAnchor.direction !== Direction.None) {
    direction = fromNodeAnchor.direction;
  } else if (fromNode) {
    // 与 1.0 facePoint 一样，选择偏移量较大的轴；平局按上下方向处理。
    const dx = from.x - (fromNode.x + fromNode.width / 2);
    const dy = from.y - (fromNode.y + fromNode.height / 2);
    direction = Math.abs(dx) > Math.abs(dy)
      ? dx > 0 ? Direction.Right : Direction.Left
      : dy > 0 ? Direction.Bottom : Direction.Up;
  }

  // 未连接起点时与 1.0 保持一致：只按终点相对位置选择左右出线方向。
  if (direction === Direction.None) {
    direction = to.x > from.x ? Direction.Right : Direction.Left;
  }

  const cp1: Point = { x: from.x, y: from.y };
  const cp2: Point = { x: to.x, y: to.y };
  switch (direction) {
    case Direction.Up:
      cp1.y -= 20;
      cp2.y = from.y;
      break;
    case Direction.Bottom:
      cp1.y += 20;
      cp2.y = from.y;
      break;
    case Direction.Left:
      cp1.x -= 20;
      cp2.x = from.x;
      break;
    default:
      cp1.x += 20;
      cp2.x = from.x;
      break;
  }

  from.cp1 = cp1;
  to.cp2 = cp2;
}

/** 画布提交与拖动预览直接借用各自的节点索引，只有尚未入库的新增图元需要临时建表。 */
export function updateConnectedLines(lines: Pen[], nodes: Pen[] | ConnectionNodes): Pen[] {
  let nodeMap: ConnectionNodes;
  if (Array.isArray(nodes)) {
    const incoming = new Map<string, Pen>();
    for (const node of nodes) if (node?.id) incoming.set(node.id, node);
    nodeMap = incoming;
  } else {
    nodeMap = nodes;
  }
  for (const line of lines || []) updateConnectedLine(line, nodeMap);
  return lines;
}

/** 将连线子文字重新定位到有效路径段。 */
export function updateLineTextPosition(line: Pen, text: Pen): Pen {
  if (!line?.anchors || line.anchors.length < 2 || !text) {
    return text;
  }

  const segment = Math.max(0, Math.min(text.segment || 0, line.anchors.length - 2));
  const point = getSegmentPointByPosition(
    line.anchors.slice(segment, segment + 2),
    text.position ?? 0,
  );
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
    return text;
  }

  const x = Math.round(point.x - text.width / 2);
  const y = Math.round(point.y - text.height / 2);
  const offsetX = x - text.x;
  const offsetY = y - text.y;
  text.segment = segment;
  translateRect(text, offsetX, offsetY);

  translateTextCache(text, offsetX, offsetY);
  text._rect && translateRect(text._rect, offsetX, offsetY);

  return text;
}
