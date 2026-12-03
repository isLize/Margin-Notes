import * as vscode from 'vscode';
import { annotationPreview } from './decorator';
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
        for (const record of this.store.getForDocument(document))
        {
            if (record.orphaned || record.display !== 'above')
            {
                continue;
            }
            if (record.line < 0 || record.line >= document.lineCount)
            {
                continue;
            }
            const line = document.lineAt(record.line);
            lenses.push(new vscode.CodeLens(line.range, {
                title: `// ${annotationPreview(record.text)}`,
                tooltip: record.text,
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
