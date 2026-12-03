import * as vscode from 'vscode';
import { AnnotationStore } from './store';
import { AnnotationRecord } from './types';

const PREVIEW_LIMIT = 72;

// 用行尾虚影（after 装饰）渲染注释，不修改文档内容
export class AnnotationDecorator implements vscode.Disposable
{
    private readonly decorationType: vscode.TextEditorDecorationType;

    constructor(private readonly store: AnnotationStore)
    {
        this.decorationType = vscode.window.createTextEditorDecorationType({
            after: {
                color: new vscode.ThemeColor('editorInlayHint.foreground'),
                fontStyle: 'italic',
                margin: '0 0 0 1.5em'
            },
            rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed
        });
    }

    refreshVisible(): void
    {
        for (const editor of vscode.window.visibleTextEditors)
        {
            this.refresh(editor);
        }
    }

    refresh(editor: vscode.TextEditor): void
    {
        const decorations: vscode.DecorationOptions[] = [];
        const lineCount = editor.document.lineCount;

        for (const record of this.store.getForDocument(editor.document))
        {
            // 未定位的注释只在侧栏显示；“显示在上一行”的注释由 CodeLens 渲染
            if (record.orphaned || record.display === 'above' || lineCount === 0)
            {
                continue;
            }
            const lineIndex = Math.min(Math.max(record.line, 0), lineCount - 1);
            const line = editor.document.lineAt(lineIndex);
            decorations.push({
                range: new vscode.Range(line.range.start, line.range.end),
                renderOptions: {
                    after: { contentText: `   // ${annotationPreview(record.text)}` }
                },
                hoverMessage: buildAnnotationHover(record)
            });
        }

        editor.setDecorations(this.decorationType, decorations);
    }

    dispose(): void
    {
        this.decorationType.dispose();
    }
}

export function annotationPreview(text: string): string
{
    const lines = text.split('\n').map(line => line.trim()).filter(line => line.length > 0);
    const first = lines[0] ?? '';
    const clipped = first.length > PREVIEW_LIMIT
        ? `${first.slice(0, PREVIEW_LIMIT - 1)}…`
        : first;
    return lines.length > 1 ? `${clipped} …` : clipped;
}

function buildAnnotationHover(record: AnnotationRecord): vscode.MarkdownString
{
    const markdown = new vscode.MarkdownString();
    appendMultilineText(markdown, record.text);
    return markdown;
}

// 悬浮提示里保留注释的换行
function appendMultilineText(markdown: vscode.MarkdownString, text: string): void
{
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index++)
    {
        if (index > 0)
        {
            markdown.appendMarkdown('  \n');
        }
        markdown.appendText(lines[index]);
    }
}
