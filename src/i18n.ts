import * as vscode from 'vscode';

// 界面文案：VS Code 显示语言为中文时使用中文，其余语言统一使用英文
const ZH = {
    'view.groupByFile': '按文件',
    'view.all': '全部',
    'badge.orphaned': '{0} 条未定位注释（共 {1} 条）',
    'badge.total': '共 {0} 条注释',
    'info.openFileFirst': '请先打开一个文件',
    'info.onlyDiskFiles': 'Margin Notes 只支持磁盘上的文件',
    'info.lineMissing': '注释所在行已不存在，请先重新绑定',
    'info.openFileFailed': '无法打开文件，注释所在文件可能已被删除',
    'info.noAnnotationOnLine': '当前行没有注释',
    'info.noOrphanedInFile': '当前文件没有未定位的注释',
    'info.openWorkspaceFirst': '请先打开一个工作区文件夹',
    'error.writeConfigFailed': '写入注释配置失败：{0}',
    'editor.title.edit': '编辑注释 · {0}',
    'editor.title.add': '添加注释 · {0}',
    'editor.placeholder': '输入注释内容，支持多行',
    'editor.display.label': '显示位置',
    'editor.display.trailing': '行尾跟随',
    'editor.display.above': '显示在代码上一行',
    'editor.tips': 'Ctrl+Enter 保存 · Esc 取消',
    'editor.tips.emptyDelete': ' · 清空内容保存会删除注释',
    'editor.cancel': '取消',
    'editor.save': '保存',
    'confirm.deleteAnnotation': '删除注释「{0}」？',
    'confirm.deleteLineAnnotation': '删除第 {0} 行的注释？',
    'confirm.deleteButton': '删除',
    'rebind.pickTitle': '选择要绑定到当前光标的注释',
    'rebind.originalLine': '原第 {0} 行',
    'tree.fileSummary': '{0} 条',
    'tree.fileSummaryOrphaned': '{0} 条 · {1} 未定位',
    'tree.emptyAnnotation': '(空注释)',
    'tree.gotoTitle': '跳转到注释',
    'orphan.prefix': '[未定位·需修复]',
    'orphan.hover': '[未定位·需修复] 当前显示在保存的第 {0} 行；请把光标放到正确行后执行「重新绑定未定位注释」。',
    'orphan.lensTooltip': '【未定位·需修复】当前显示在保存的第 {0} 行，可能不准确；请把光标放到正确行后执行「重新绑定未定位注释」。'
};

type MessageKey = keyof typeof ZH;

const EN: Record<MessageKey, string> = {
    'view.groupByFile': 'By File',
    'view.all': 'All',
    'badge.orphaned': '{0} orphaned of {1} annotations',
    'badge.total': '{0} annotations',
    'info.openFileFirst': 'Please open a file first',
    'info.onlyDiskFiles': 'Margin Notes only supports files on disk',
    'info.lineMissing': 'The annotated line no longer exists; please rebind first',
    'info.openFileFailed': 'Unable to open the file; the annotated file may have been deleted',
    'info.noAnnotationOnLine': 'No annotation on the current line',
    'info.noOrphanedInFile': 'No orphaned annotations in the current file',
    'info.openWorkspaceFirst': 'Please open a workspace folder first',
    'error.writeConfigFailed': 'Failed to write annotations file: {0}',
    'editor.title.edit': 'Edit Annotation · {0}',
    'editor.title.add': 'Add Annotation · {0}',
    'editor.placeholder': 'Enter annotation text (multi-line supported)',
    'editor.display.label': 'Display position',
    'editor.display.trailing': 'Trailing (end of line)',
    'editor.display.above': 'Above the code line',
    'editor.tips': 'Ctrl+Enter to save · Esc to cancel',
    'editor.tips.emptyDelete': ' · Saving empty text deletes the annotation',
    'editor.cancel': 'Cancel',
    'editor.save': 'Save',
    'confirm.deleteAnnotation': 'Delete annotation "{0}"?',
    'confirm.deleteLineAnnotation': 'Delete the annotation on line {0}?',
    'confirm.deleteButton': 'Delete',
    'rebind.pickTitle': 'Select an annotation to bind to the current cursor position',
    'rebind.originalLine': 'Originally line {0}',
    'tree.fileSummary': '{0} annotations',
    'tree.fileSummaryOrphaned': '{0} annotations · {1} orphaned',
    'tree.emptyAnnotation': '(Empty annotation)',
    'tree.gotoTitle': 'Go to Annotation',
    'orphan.prefix': '[Orphaned · Needs Fix]',
    'orphan.hover': '[Orphaned · Needs Fix] Currently shown at saved line {0}; move the cursor to the correct line and run "Rebind Orphaned Annotation".',
    'orphan.lensTooltip': '[Orphaned · Needs Fix] Currently shown at saved line {0}, which may be inaccurate; move the cursor to the correct line and run "Rebind Orphaned Annotation".'
};

let chineseLocale: boolean | undefined;

// 语言只取决于 VS Code 显示语言：中文（zh-*）用中文，其余统一英文
export function isChineseLocale(): boolean
{
    if (chineseLocale === undefined)
    {
        chineseLocale = vscode.env.language.toLowerCase().startsWith('zh');
    }
    return chineseLocale;
}

// 取当前语言文案，{0}、{1} 等占位符依次替换为参数
export function t(key: MessageKey, ...args: Array<string | number>): string
{
    const template: string = isChineseLocale() ? ZH[key] : EN[key];
    return template.replace(/\{(\d+)\}/g, (placeholder, index: string) =>
    {
        const value = args[Number(index)];
        return value === undefined ? placeholder : String(value);
    });
}
