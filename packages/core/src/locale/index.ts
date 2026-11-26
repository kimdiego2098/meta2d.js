/** 可跨线程复制的短文本词典，不包含应用翻译函数或响应式对象。 */
export type Meta2dTranslations = Record<string, string>;

/** 单次显示任务独占语言编号和词典，不依赖异步等待后的全局选择。 */
export interface Meta2dLocaleSnapshot {
  /** 采用引擎语言编号，中文原文模式为 zh-CN。 */
  locale: string;
  /** 已复制的短词典随任务保存，绘制期间不重新读取全局登记。 */
  translations: Meta2dTranslations;
}

/** 订阅者收到当前语言及独立快照，负责刷新自己拥有的显示资源。 */
type LocaleListener = (locale: string, translations: Meta2dTranslations) => void;

/** 语言编号使用无原型键空间，外部编号不能命中对象继承属性。 */
const locales = new Map<string, Meta2dTranslations>([
  ['en', {
    '确定': 'OK',
    '取消': 'Cancel',
    '确认执行操作吗？': 'Confirm this action?',
    '请输入': 'Enter text',
    '无': 'None',
    '搜索': 'Search',
    '暂无数据': 'No data',
    '请选择': 'Please select',
    '请选择日期': 'Select date',
    '可拖拽表格': 'Draggable table',
    '共': 'Total',
    '条数据': 'records',
    '每页': 'Per page',
    '条': 'items',
    '开始日期': 'Start date',
    '结束日期': 'End date',
    '开始周': 'Start week',
    '结束周': 'End week',
    '开始月份': 'Start month',
    '结束月份': 'End month',
    '开始年份': 'Start year',
    '结束年份': 'End year',
    '开始时间': 'Start time',
    '结束时间': 'End time',
    '时间': 'Time',
    '星期': 'Week ',
    '周': 'Week',
    '年': 'Year',
    '月': 'Month',
    '季度': 'Quarter',
    '日': 'Sun',
    '一': 'Mon',
    '二': 'Tue',
    '三': 'Wed',
    '四': 'Thu',
    '五': 'Fri',
    '六': 'Sat',
    '左插入列': 'Insert column left',
    '右插入列': 'Insert column right',
    '删除列': 'Delete column',
    '清空列': 'Clear column',
    '上插入行': 'Insert row above',
    '下插入行': 'Insert row below',
    '删除行': 'Delete row',
    '清空行': 'Clear row',
    '取消合并': 'Unmerge cells',
    '合并': 'Merge cells',
    '清空单元格': 'Clear cells',
    '导入Excel': 'Import Excel',
    '导出Excel': 'Export Excel',
    'SQL命令': 'SQL Command',
    '导入': 'Import',
    '导出': 'Export',
    '保存为图片': 'Save as image',
    '导出成功!': 'Exported successfully!',
    '导入成功!': 'Imported successfully!',
    '数据格式必需是二维数组!': 'Data must be a two-dimensional array!',
    '重试': 'Retry',
    '1月': 'January',
    '2月': 'February',
    '3月': 'March',
    '4月': 'April',
    '5月': 'May',
    '6月': 'June',
    '7月': 'July',
    '8月': 'August',
    '9月': 'September',
    '10月': 'October',
    '11月': 'November',
    '12月': 'December',
  }],
]);

/** 全局默认语言保留作者中文，画布实例共享显示语言而不改写文档。 */
let currentLocale = 'zh-CN';
/** 存活画布各自登记一次，销毁时通过返回的释放函数退订。 */
const listeners = new Set<LocaleListener>();
/** 仅在同步绘制期间借用导出快照，嵌套调用退出后恢复上一层作用域。 */
let drawingLocale: Meta2dLocaleSnapshot | undefined;

/** 仅翻译词典自身登记的文本，未知文本及合法空译文均保持原语义。 */
export function t(zhText: string): string {
  const locale = drawingLocale?.locale ?? currentLocale;
  if (locale === 'zh-CN') return zhText;
  const translations = drawingLocale?.translations ?? locales.get(locale);
  return translations && Object.hasOwn(translations, zhText) ? translations[zhText] : zhText;
}

/** 同步绘制独占快照且不广播语言变化；回调不得返回跨作用域执行的异步绘制。 */
export function withLocaleSnapshot<T>(snapshot: Meta2dLocaleSnapshot, draw: () => T): T {
  const previous = drawingLocale;
  drawingLocale = snapshot;
  try {
    return draw();
  } finally {
    drawingLocale = previous;
  }
}

/** 相同语言不重复通知，避免多画布同步时重复清空布局与全量重绘。 */
export function setLocale(locale: string): void {
  if (currentLocale === locale) return;
  currentLocale = locale;
  notifyLocaleChange();
}

/** 只合并实际变化的词条，重复线程快照不会再次分配整份词典或通知画布。 */
export function addLocale(locale: string, translations: Meta2dTranslations): void {
  const previous = locales.get(locale);
  // 只枚举自身键；词典值限定为字符串，不会与继承的函数或对象成员相等。
  for (const key of Object.keys(translations)) {
    if (previous && previous[key] === translations[key]) continue;
    locales.set(locale, { ...previous, ...translations });
    if (locale === currentLocale) notifyLocaleChange();
    return;
  }
}

/** 释放函数只移除当前订阅，关闭一个画布不能影响其他画布。 */
export function onLocaleChange(listener: LocaleListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 输出独占词典快照，接收线程修改副本不能污染主线程语言状态。 */
export function getLocaleSnapshot(): Meta2dLocaleSnapshot {
  return { locale: currentLocale, translations: { ...locales.get(currentLocale) } };
}

/** 每次真实变更只准备一份快照，复用给当前全部存活订阅者。 */
function notifyLocaleChange(): void {
  const { locale, translations } = getLocaleSnapshot();
  listeners.forEach((listener) => listener(locale, translations));
}
