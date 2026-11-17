/** 四个常驻线程的职责标识，工厂不改变引擎的消息合同。 */
export type Meta2dWorkerKind = 'render' | 'calc' | 'hover' | 'utility';

/** 发送阶段保留浏览器两种传输列表形式。 */
export type Meta2dWorkerSend = (message: any, options?: Transferable[] | StructuredSerializeOptions) => void;

/** 接收阶段明确委托后继，扩展消息可在进入原生数字分派前消费。 */
export type Meta2dWorkerReceive = (event: MessageEvent) => void;

/** 优先级越小越靠近入口，同优先级按登记顺序执行。 */
export interface Meta2dWorkerExtension {
  order?: number;
  send?: (message: any, options: Transferable[] | StructuredSerializeOptions | undefined, next: Meta2dWorkerSend) => void;
  receive?: (event: MessageEvent, next: Meta2dWorkerReceive) => void;
}

/** 登记句柄只发送到本扩展之后的阶段，并能独立撤销自身。 */
interface WorkerExtensionEntry {
  extension: Meta2dWorkerExtension;
  sendNext: Meta2dWorkerSend;
}

/** 实例拥有唯一收发通道，扩展只在登记时组合，不在每条消息中创建委托。 */
export class Meta2dWorker implements Worker {
  /** 原生分派由引擎设置，业务扩展不保存或替换它。 */
  onmessage: Worker['onmessage'] = null;
  /** 事件监听仍落在同一个浏览器 Worker，保留 stopImmediatePropagation 语义。 */
  addEventListener: Worker['addEventListener'];
  removeEventListener: Worker['removeEventListener'];
  dispatchEvent: Worker['dispatchEvent'];
  /** 登记顺序在配置变化时排序，热路径只调用已组合的入口。 */
  private extensions: WorkerExtensionEntry[] = [];
  private send: Meta2dWorkerSend;
  private receive: Meta2dWorkerReceive;

  /** 浏览器 Worker 是唯一传输所有者；通道不克隆事件和消息载荷。 */
  constructor(private readonly worker: Worker) {
    this.addEventListener = worker.addEventListener.bind(worker);
    this.removeEventListener = worker.removeEventListener.bind(worker);
    this.dispatchEvent = worker.dispatchEvent.bind(worker);
    this.rebuild();
    worker.onmessage = (event) => this.receive(event);
  }

  /** 错误事件与传输源共享原有注册位置。 */
  get onerror() { return this.worker.onerror; }
  set onerror(value: Worker['onerror']) { this.worker.onerror = value; }
  get onmessageerror() { return this.worker.onmessageerror; }
  set onmessageerror(value: Worker['onmessageerror']) { this.worker.onmessageerror = value; }

  /** 公开发送始终经过当前实例已登记的扩展。 */
  postMessage(message: any, options?: Transferable[] | StructuredSerializeOptions) {
    this.send(message, options);
  }

  /** 终止底层线程，不接管扩展所拥有的迟到资源清理。 */
  terminate() { this.worker.terminate(); }

  /** 登记和撤销只影响本实例，不改写 Worker 方法或属性接收器。 */
  extend(extension: Meta2dWorkerExtension) {
    const entry: WorkerExtensionEntry = { extension, sendNext: undefined };
    this.extensions.push(entry);
    this.extensions.sort((left, right) => (left.extension.order ?? 0) - (right.extension.order ?? 0));
    this.rebuild();
    return {
      /** 已准备好的业务消息继续通过后继投影，避免再次进入自己的请求分支。 */
      postMessage: (message: any, options?: Transferable[] | StructuredSerializeOptions) => entry.sendNext(message, options),
      /** 只撤销当前句柄，后装扩展和原生接收器保持有效。 */
      dispose: () => {
        const index = this.extensions.indexOf(entry);
        if (index < 0) return;
        this.extensions.splice(index, 1);
        this.rebuild();
      },
    };
  }

  /** 在低频登记阶段组合后继；未扩展通道直接进入浏览器传输和原生分派。 */
  private rebuild() {
    let send: Meta2dWorkerSend = (message, options) => {
      if (Array.isArray(options)) this.worker.postMessage(message, options);
      else this.worker.postMessage(message, options);
    };
    let receive: Meta2dWorkerReceive = (event) => this.onmessage?.call(this, event);
    for (let index = this.extensions.length - 1; index >= 0; index--) {
      const entry = this.extensions[index], nextSend = send, nextReceive = receive;
      entry.sendNext = nextSend;
      if (entry.extension.send) send = (message, options) => entry.extension.send(message, options, nextSend);
      if (entry.extension.receive) receive = (event) => entry.extension.receive(event, nextReceive);
    }
    this.send = send;
    this.receive = receive;
  }
}
