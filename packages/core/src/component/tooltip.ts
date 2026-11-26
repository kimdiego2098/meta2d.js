import type { Meta2d } from '../meta2d';
import type { Pen } from '../models/pen/pen';
import type { Point } from '../models/point/point';
import { PenCategory } from '../models/pen/const';
import { AnchorMode, InteractionMode } from '../types';
import { t } from '../locale';

/** 宿主构造安全的显示节点；指针定位和辅助线只属于当前提示，不进入作者数据。 */
export interface TooltipContent {
  pen: Pen;
  text: string;
  element?: HTMLElement;
  followPointer?: boolean;
  maxWidth?: number;
  guide?: { start: Point; end: Point; color: string };
}

/** 每个画布实例独立的主线程提示框，样式和事件均限制在当前 Shadow DOM。 */
export class Tooltip {
  readonly box = document.createElement('div');
  readonly text = document.createElement('div');
  private readonly arrow = document.createElement('div');
  private readonly style = document.createElement('style');
  /** 一个画布只保留一条命中辅助线，移动指针不重绘底层图元。 */
  private readonly guide = document.createElement('div');
  private content?: TooltipContent;
  private readonly elements = new WeakMap<HTMLElement, string>();
  /** 浏览器返回的计算样式实时反映级联变化，弱引用缓存不保留已移除的祖先。 */
  private readonly clippingStyles = new WeakMap<HTMLElement, CSSStyleDeclaration>();
  /** 约束尺寸相同时不重复写样式，避免指针移动触发无效布局工作。 */
  private layoutWidth?: number;
  private layoutHeight?: number;
  private textWidth?: number;
  private scriptSources = new WeakMap<Pen, string>();
  private observer?: ResizeObserver;
  private sourceId?: string;
  private currentId?: string;
  private position?: Point;
  private inside = false;
  private overBox = false;
  private domId?: string;
  /** 应用提供纯文本或可信主线程节点；文档字符串始终不作为脚本或 Markdown 执行。 */
  resolveText?: (pen: Pen, position?: Point) => TooltipContent | undefined;

  constructor(private meta2d: Meta2d) {
    this.box.className = 'meta2d-tooltip';
    this.box.setAttribute('role', 'tooltip');
    this.text.className = 'text';
    this.arrow.className = 'arrow';
    this.box.append(this.text, this.arrow);
    this.box.hidden = true;
    this.guide.className = 'meta2d-tooltip-guide';
    this.guide.hidden = true;
    this.style.textContent = `
      .meta2d-tooltip { position:absolute; width:auto; height:auto; padding:8px 0;
        z-index:90; box-sizing:border-box; }
      .meta2d-tooltip[hidden] { display:none; }
      .meta2d-tooltip.follows-pointer { padding:0; pointer-events:none; }
      .meta2d-tooltip.follows-pointer .arrow { display:none; }
      .meta2d-tooltip-guide { position:absolute; width:0; height:0; border-top:1px dashed;
        transform-origin:0 0; pointer-events:none; z-index:89; }
      .meta2d-tooltip-guide[hidden] { display:none; }
      .meta2d-tooltip .text { box-sizing:border-box; max-width:320px; min-height:30px;
        max-height:400px; padding:8px 16px; border-radius:4px; background:var(--meta2d-tooltip-background, #777777);
        color:#ffffff; line-height:1.8; overflow:auto; overflow-wrap:anywhere; }
      .meta2d-tooltip img { max-width:100%; }
      .meta2d-tooltip a { color:inherit; }
      .meta2d-tooltip .arrow { position:absolute; width:0; height:0; border:10px solid transparent;
        left:50%; transform:translateX(-50%); bottom:-11px; border-top-color:var(--meta2d-tooltip-background, #777777); }
      .meta2d-tooltip.below .arrow { bottom:auto; top:-11px; border-top-color:transparent;
        border-bottom-color:var(--meta2d-tooltip-background, #777777); }
    `;
    meta2d.shadowRoot.append(this.style, this.guide, this.box);
    for (const name of ['mousemove', 'mouseover', 'mouseout', 'pointerdown'] as const) {
      meta2d.shadowRoot.addEventListener(name, this.onPointer, true);
    }
    // 浮层滚动和点击不能触发底下画布的操作，仍保留链接的默认行为。
    for (const name of ['mousedown', 'mouseup', 'mousemove', 'click', 'dblclick', 'wheel', 'touchstart', 'touchmove']) {
      this.box.addEventListener(name, (event) => event.stopPropagation());
    }
    meta2d.emitter.on('translate', this.reposition);
    meta2d.emitter.on('scale', this.reposition);
    meta2d.emitter.on('resizeView', this.reposition);
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(this.reposition);
      this.observer.observe(this.text);
    }
  }

  bindElement(element: HTMLElement, id: string) {
    this.elements.set(element, id);
  }

  get active() {
    return !!this.sourceId;
  }

  private blocked() {
    return !!this.meta2d.mousedown || this.meta2d.interactionStateMachine.state !== InteractionMode.None ||
      !!(this.meta2d.options.anchorMode & (AnchorMode.Drawline | AnchorMode.Pencil));
  }

  private onPointer = (event: MouseEvent) => {
    const path = event.composedPath();
    if (path.includes(this.box)) {
      this.overBox = true;
      if (event.type === 'mouseout' && !this.box.contains(event.relatedTarget as Node)) {
        this.overBox = false;
        this.hide();
      }
      return;
    }
    this.overBox = false;
    if (event.type === 'pointerdown') {
      this.hide();
      return;
    }
    if (event.type === 'mouseout') {
      const related = event.relatedTarget as Node;
      if (related && this.box.contains(related)) {
        this.overBox = true;
      } else if (!related || related.getRootNode() !== this.meta2d.shadowRoot) {
        this.inside = false;
        this.domId = undefined;
        this.hide();
      }
      return;
    }
    this.inside = true;
    const rect = this.meta2d.topElement.getBoundingClientRect();
    this.position = {
      x: (event.clientX - rect.left - this.meta2d.data.x) / this.meta2d.data.scale,
      y: (event.clientY - rect.top - this.meta2d.data.y) / this.meta2d.data.scale,
    };
    const root = path.find((node) => this.elements.has(node as HTMLElement)) as HTMLElement;
    const previousDom = this.domId;
    this.domId = root ? this.elements.get(root) : undefined;
    if (this.blocked()) {
      this.hide();
    } else if (this.domId) {
      this.show(this.domId, this.position);
    } else if (previousDom || !this.sourceId) {
      // calc 对同一图元不会重复发送 Pick；离开浮层/画布后重入仍须恢复提示。
      // 使用上次拾取位置，避免旧连线提示跳到新鼠标位置并挡住下一次拾取。
      this.pick(this.meta2d.hoverTopId || this.meta2d.hover?.id);
    }
  };

  pick(id?: string, position = this.meta2d.mousePos) {
    if (!this.inside || this.overBox || this.domId) return;
    if (this.blocked()) return this.hide();
    this.show(id, position);
  }

  private show(id?: string, position?: Point) {
    if (!id) return this.hide();
    if (position) this.position = { x: position.x, y: position.y };
    if (this.sourceId === id) {
      // 单元格等动态纯文本随逻辑坐标变化，普通文档提示仍只重新定位。
      if (this.resolveText) this.refresh(undefined, true);
      else this.reposition();
      return;
    }
    this.sourceId = id;
    this.refresh();
  }

  /** 只有当前命中及其祖先的变化才重新解析内容；连续指针移动不重复布局相同节点提示。 */
  refresh(changedIds?: Set<string>, pointer = false) {
    if (!this.sourceId) return;
    let pen = this.meta2d.penMap.get(this.sourceId);
    const source = pen;
    let owner: Pen;
    const visited = new Set<string>();
    while (pen && !visited.has(pen.id)) {
      visited.add(pen.id);
      if (pen.visible === false) {
        this.box.hidden = true;
        this.guide.hidden = true;
        return;
      }
      if (!this.resolveText) {
        if (pen.tooltipFn && this.scriptSources.get(pen) !== pen.tooltipJs) delete pen.tooltipFn;
        if (!owner && (pen.tooltipJs || pen.tooltip)) owner = pen;
      }
      pen = this.meta2d.penMap.get(pen.parentId);
    }
    if (changedIds && ![...changedIds].some((id) => visited.has(id) || id === this.sourceId || id === this.currentId)) return;
    try {
      if (this.resolveText) {
        const content = source && this.resolveText(source, this.position);
        const changedOwner = this.currentId !== content?.pen.id;
        this.currentId = content?.pen.id;
        if (!content?.text) { this.box.hidden = true; this.guide.hidden = true; return; }
        // 节点提示锚定图元几何，只有连线提示随指针定位；显式数据刷新仍完整更新位置。
        const changedText = this.content?.text !== content.text;
        const layout = !pointer || this.box.hidden || changedOwner || changedText || content.followPointer || content.pen.category === PenCategory.Line;
        if (content.element) {
          if (this.text.firstChild !== content.element) this.text.replaceChildren(content.element);
        } else if (changedText || this.content?.element) this.text.textContent = content.text;
        this.content = content;
        this.box.classList.toggle('follows-pointer', !!content.followPointer);
        this.box.hidden = false;
        if (layout) this.reposition();
        return;
      }
      this.currentId = owner?.id;
      this.box.hidden = true;
      if (!owner) return;
      // 与 1.0 一致：鼠标移入后才把脚本编译为临时 tooltipFn。
      if (!owner.tooltipFn && owner.tooltipJs) {
        const fn = new Function('pen', owner.tooltipJs) as Pen['tooltipFn'];
        // 不可枚举，避免缓存进入 Worker、导出数据和历史快照。
        Object.defineProperty(owner, 'tooltipFn', {
          value: fn, writable: true, configurable: true, enumerable: false,
        });
        this.scriptSources.set(owner, owner.tooltipJs);
      }
      const content = owner.tooltipFn ? owner.tooltipFn(owner) : owner.tooltip;
      if (content == null || content === '') return;
      const markdown = Reflect.get(globalThis, 'marked') as ((source: string) => unknown) | { parse?: (source: string) => unknown } | undefined;
      // 先翻译正文，再交给同步 Markdown 渲染器，保留原始图元配置。
      const translated = t(String(content));
      const html = typeof markdown === 'function' ? markdown(translated) :
        markdown?.parse ? markdown.parse(translated) : translated;
      if (typeof html !== 'string') throw new TypeError('Tooltip only supports synchronous Markdown rendering');
      this.text.innerHTML = html;
      this.text.querySelectorAll('a').forEach((link) => {
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      });
      this.box.hidden = false;
      this.reposition();
    } catch (error) {
      this.box.hidden = true;
      this.guide.hidden = true;
      console.warn('tooltip error', this.sourceId, error);
    }
  }

  /** 提示使用画布与外层滚动容器的可见交集，跨越Shadow宿主时仍保持画布局部坐标。 */
  private visibleBounds() {
    const host = this.meta2d.topElement, origin = host.getBoundingClientRect();
    const scaleX = host.clientWidth > 0 ? origin.width / host.clientWidth || 1 : 1;
    const scaleY = host.clientHeight > 0 ? origin.height / host.clientHeight || 1 : 1;
    const bounds = { left: 0, top: 0, right: host.clientWidth, bottom: host.clientHeight };
    let element: HTMLElement | undefined = host;
    while (element) {
      let style = this.clippingStyles.get(element);
      if (!style) this.clippingStyles.set(element, style = getComputedStyle(element));
      const clipX = /^(auto|scroll|hidden|clip)$/.test(style.overflowX || style.overflow);
      const clipY = /^(auto|scroll|hidden|clip)$/.test(style.overflowY || style.overflow);
      // 只有裁剪祖先需要实时矩形；位置、滚动与 CSS 变换每次都读取当前几何。
      if (clipX || clipY) {
        const rect = element === host ? origin : element.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          if (clipX) {
            bounds.left = Math.max(bounds.left, (rect.left + element.clientLeft - origin.left) / scaleX);
            bounds.right = Math.min(bounds.right, (rect.left + element.clientLeft + element.clientWidth - origin.left) / scaleX);
          }
          if (clipY) {
            bounds.top = Math.max(bounds.top, (rect.top + element.clientTop - origin.top) / scaleY);
            bounds.bottom = Math.min(bounds.bottom, (rect.top + element.clientTop + element.clientHeight - origin.top) / scaleY);
          }
        }
      }
      const root = element.getRootNode();
      element = element.parentElement || (root instanceof ShadowRoot ? root.host as HTMLElement : undefined);
    }
    return bounds;
  }

  /** 每次从作者几何重算并收束，平移后的旧浮层位置不能累积成下一次偏移。 */
  readonly reposition = () => {
    if (this.box.hidden) return;
    const pen = this.meta2d.penMap.get(this.currentId);
    if (!pen || pen.visible === false) return this.hide();
    const { x, y, scale } = this.meta2d.data;
    const pointer = !!this.content?.followPointer;
    const line = pointer || pen.category === PenCategory.Line;
    const left = x + (line ? this.position?.x ?? pen.x : pen.x + pen.width / 2) * scale;
    const top = y + (line ? this.position?.y ?? pen.y : pen.y) * scale;
    const bounds = this.visibleBounds(), width = bounds.right - bounds.left, availableHeight = bounds.bottom - bounds.top;
    if (width <= 0 || availableHeight <= 0) { this.box.style.visibility = 'hidden'; this.guide.hidden = true; return; }
    if (this.box.style.visibility) this.box.style.visibility = '';
    const textWidth = Math.min(this.content?.maxWidth || 320, width);
    if (this.layoutWidth !== width || this.layoutHeight !== availableHeight || this.textWidth !== textWidth) {
      this.layoutWidth = width;
      this.layoutHeight = availableHeight;
      this.textWidth = textWidth;
      this.box.style.maxWidth = `${width}px`;
      this.box.style.maxHeight = `${availableHeight}px`;
      this.text.style.maxWidth = `${textWidth}px`;
      this.text.style.maxHeight = `${Math.max(0, Math.min(400, availableHeight - 16))}px`;
      this.text.style.minHeight = `${Math.max(0, Math.min(30, availableHeight - 16))}px`;
    }
    const height = this.box.offsetHeight, boxWidth = this.box.offsetWidth;
    /** 跟随指针的提示优先放右下，空间不足时向左或向上翻转，保留指针与读数的间距。 */
    if (pointer) {
      const preferredLeft = left + 16 + boxWidth <= bounds.right ? left + 16 : left - boxWidth - 16;
      const preferredTop = top + 16 + height <= bounds.bottom ? top + 16 : top - height - 16;
      this.box.style.left = `${Math.max(bounds.left, Math.min(preferredLeft, bounds.right - boxWidth))}px`;
      this.box.style.top = `${Math.max(bounds.top, Math.min(preferredTop, bounds.bottom - height))}px`;
      const guide = this.content?.guide;
      this.guide.hidden = !guide;
      if (guide) {
        const dx = guide.end.x - guide.start.x, dy = guide.end.y - guide.start.y;
        Object.assign(this.guide.style, { left: `${x + guide.start.x * scale}px`, top: `${y + guide.start.y * scale}px`,
          width: `${Math.hypot(dx, dy) * scale}px`, borderColor: guide.color, transform: `rotate(${Math.atan2(dy, dx)}rad)` });
      }
      return;
    }
    this.guide.hidden = true;
    const below = top - bounds.top < height;
    this.box.classList.toggle('below', below);
    const boxLeft = Math.max(bounds.left, Math.min(left - boxWidth / 2, bounds.right - boxWidth));
    this.box.style.left = `${boxLeft}px`;
    const preferredTop = below ? top + (line ? 0 : pen.height * scale) : top - height;
    this.box.style.top = `${Math.max(bounds.top, Math.min(preferredTop, bounds.bottom - height))}px`;
    this.arrow.style.left = `${Math.max(10, Math.min(left - boxLeft, boxWidth - 10))}px`;
  };

  hide() {
    this.box.hidden = true;
    this.guide.hidden = true;
    this.content = undefined;
    this.sourceId = this.currentId = undefined;
  }

  reset() {
    this.hide();
    this.scriptSources = new WeakMap();
    this.inside = this.overBox = false;
    this.domId = undefined;
  }

  destroy() {
    this.reset();
    this.resolveText = undefined;
    this.observer?.disconnect();
    for (const name of ['mousemove', 'mouseover', 'mouseout', 'pointerdown'] as const) {
      this.meta2d.shadowRoot.removeEventListener(name, this.onPointer, true);
    }
    this.meta2d.emitter.off('translate', this.reposition);
    this.meta2d.emitter.off('scale', this.reposition);
    this.meta2d.emitter.off('resizeView', this.reposition);
    this.box.remove();
    this.guide.remove();
    this.style.remove();
  }
}
