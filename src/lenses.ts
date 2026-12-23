import * as vscode from 'vscode';
import { annotationPreview } from './decorator';
import { t } from './i18n';
import { AnnotationStore } from './store';

// “显示在代码上一行”的注释通过 CodeLens 渲染在锚定行上方。
// CodeLens 必须带命令才能显示文本，这里使用空命令，避免单击进入编辑。
export class AnnotationLensProvider implements vscode.CodeLensProvider, vscode.Disposable
{
    private readonly changeEmitter = new vscode.EventEmitter<void>();

    readonly onDidChangeCodeLenses = this.changeEmitter.event;

    constructor(private readonly store: AnnotationStore) {}

    refresh(): void
    {
        this.changeEmitter.fire();
    }

    provideCodeLenses(document: vscode.TextDocument): vscode.CodeLens[]
    {
        const lenses: vscode.CodeLens[] = [];
        if (document.lineCount === 0)
        {
            return lenses;
        }
        for (const record of this.store.getForDocument(document))
        {
            if (record.display !== 'above')
            {
                continue;
            }
            // 未定位注释也保留显示在保存行，越界时贴到末行，并用警示文案提示需要修复
            const lineIndex = Math.min(Math.max(record.line, 0), document.lineCount - 1);
            const line = document.lineAt(lineIndex);
            const title = record.orphaned
                ? `$(warning) ${t('orphan.prefix')} // ${annotationPreview(record.text)}`
                : `// ${annotationPreview(record.text)}`;
            const tooltip = record.orphaned
                ? `${record.text}\n\n${t('orphan.lensTooltip', lineIndex + 1)}`
                : record.text;
            lenses.push(new vscode.CodeLens(line.range, {
                title,
                tooltip,
                command: 'marginNotes.noop'
            }));
        }
        return lenses;
    }

    dispose(): void
    {
        this.changeEmitter.dispose();
    }
}
