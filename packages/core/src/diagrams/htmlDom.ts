import {Pen, setElemImg, setElemPosition} from "../pen";
import DOMPurify from 'dompurify';
interface HtmlPen extends Pen {
  html: {
    content: string;
    iframe?: boolean;
    _width: number;
    _height: number;
  },
  calculative: any;
}

export function htmlDom(pen: HtmlPen) {
  const path = new Path2D();
  // 隐藏状态不创建 HTML 或嵌套文档节点。
  if (pen.calculative.stateHidden) {
    return path;
  }
  const worldRect = pen.calculative.worldRect;

  if (!pen.calculative.singleton) {
    pen.calculative.singleton = {};
  }
  if (!pen.onDestroy) {
    pen.onDestroy = destroy;
    pen.onResize = onResize;
    pen.onRenderPenRaw = onRenderPenRaw
    pen.onMove = setDomScale;
  }

  if (!pen.calculative.singleton.div) {
    const context: HTMLElement = pen.html.iframe
      ? document.createElement('iframe')
      : document.createElement('div');

    if (pen.html.iframe) {
      const iframe = context as HTMLIFrameElement;
      iframe.sandbox.add('allow-forms', 'allow-scripts', 'allow-popups', 'allow-downloads');
      iframe.referrerPolicy = 'no-referrer';
      iframe.srcdoc = sanitizeHtmlContent(pen.html.content);
      (context as HTMLIFrameElement).onload = () => {
        context.style.overflow = 'hidden';
        context.style.border = 'none';
        (context as HTMLIFrameElement).scrolling = 'no';
        updateRawImg(pen);
      };
    } else {
      context.innerHTML = sanitizeHtmlContent(pen.html.content);
    }
    context.style.position = 'absolute';
    context.style.outline = 'none';
    context.style.border = 'none';
    context.style.overflow = 'hidden';
    context.style.left = '-9999px';
    context.style.top = '-9999px';

    pen.calculative.canvas.externalElements.parentElement.appendChild(context);
    pen.calculative.singleton.div = context;

    onResize(pen);
    setElemPosition(pen, context);
  }

  setDomScale(pen);
  return path;
}

/** 清理 HTML 图元内容并禁止任何可嵌套执行上下文或事件脚本进入画布 DOM。 */
function sanitizeHtmlContent(content: string) {
  return DOMPurify.sanitize(content || '', {
    USE_PROFILES: {html: true},
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form', 'base', 'meta', 'link', 'style'],
    FORBID_ATTR: ['style', 'srcdoc'],
    ALLOW_DATA_ATTR: false,
  });
}

function destroy(pen: any) {
  if (pen.calculative.singleton && pen.calculative.singleton.div) {
    pen.calculative.singleton.div.remove();
    delete pen.calculative.singleton.div;
  }
}

function onResize(pen: HtmlPen) {
  const {width, height} = (window as any).meta2d.getPenRect(pen);
  pen.calculative.singleton._width = width;
  pen.calculative.singleton._height = height;
  requestAnimationFrame(() => updateRawImg(pen));
}

function setDomScale(pen: HtmlPen) {
  requestAnimationFrame(() => {
    const worldRect = pen.calculative.worldRect;
    const store = pen.calculative.canvas.store;
    const div = pen.calculative.singleton.div;
    if (!div) return;

    div.style.width = pen.calculative.singleton._width + 'px';
    div.style.height = pen.calculative.singleton._height + 'px';
    div.style.left = worldRect.x + store.data.x - 1 / 2 * pen.calculative.singleton._width + 1 / 2 * worldRect.width + 'px';
    div.style.top = worldRect.y + store.data.y - 1 / 2 * pen.calculative.singleton._height + 1 / 2 * worldRect.height + 'px';
    div.style.scale = pen.calculative.canvas.store.data.scale;
  });
}

function updateRawImg(pen: HtmlPen) {
  const div = pen.calculative.singleton?.div;
  if (!div) {
    return;
  }
  const elem = pen.html.iframe
    ? (div as HTMLIFrameElement).contentDocument?.querySelector('body') as HTMLElement
    : div as HTMLElement;
  if (!elem) {
    return;
  }
  setElemImg(pen, elem);
}

function onRenderPenRaw(pen: HtmlPen){
  updateRawImg(pen);
}
