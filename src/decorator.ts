import * as vscode from 'vscode';
import { t } from './i18n';
import { AnnotationStore } from './store';
import { AnnotationRecord } from './types';

const PREVIEW_LIMIT = 72;

// 用行尾虚影（after 装饰）渲染注释，不修改文档内容
export class AnnotationDecorator implements vscode.Disposable
{
    private readonly decorationType: vscode.TextEditorDecorationType;
    private readonly orphanDecorationType: vscode.TextEditorDecorationType;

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
        // 未定位注释仍显示在保存行，用警示色、虚线框和概览标尺提示需要修复
        this.orphanDecorationType = vscode.window.createTextEditorDecorationType({
            isWholeLine: true,
            borderWidth: '1px',
            borderStyle: 'dashed',
            borderColor: new vscode.ThemeColor('editorWarning.foreground'),
            overviewRulerColor: new vscode.ThemeColor('editorWarning.foreground'),
            overviewRulerLane: vscode.OverviewRulerLane.Right,
            after: {
                color: new vscode.ThemeColor('editorWarning.foreground'),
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
        const orphanDecorations: vscode.DecorationOptions[] = [];
        const lineCount = editor.document.lineCount;

        for (const record of this.store.getForDocument(editor.document))
        {
            // “显示在上一行”的注释由 CodeLens 渲染
            if (record.display === 'above' || lineCount === 0)
            {
                continue;
            }
            const lineIndex = Math.min(Math.max(record.line, 0), lineCount - 1);
            const line = editor.document.lineAt(lineIndex);
            if (record.orphaned)
            {
                // 未定位注释保留在保存行显示，用警示样式提示需要修复
                orphanDecorations.push({
                    range: new vscode.Range(line.range.start, line.range.end),
                    renderOptions: {
                        after: { contentText: `   ${t('orphan.prefix')} // ${annotationPreview(record.text)}` }
                    },
                    hoverMessage: buildAnnotationHover(record, true)
                });
                continue;
            }
            decorations.push({
                range: new vscode.Range(line.range.start, line.range.end),
                renderOptions: {
                    after: { contentText: `   // ${annotationPreview(record.text)}` }
                },
                hoverMessage: buildAnnotationHover(record)
            });
        }

        editor.setDecorations(this.decorationType, decorations);
        editor.setDecorations(this.orphanDecorationType, orphanDecorations);
    }

    dispose(): void
    {
        this.decorationType.dispose();
        this.orphanDecorationType.dispose();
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

function buildAnnotationHover(record: AnnotationRecord, orphaned = false): vscode.MarkdownString
{
    const markdown = new vscode.MarkdownString();
    appendMultilineText(markdown, record.text);
    if (orphaned)
    {
        markdown.appendMarkdown('  \n\n');
        markdown.appendText(t('orphan.hover', record.line + 1));
    }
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
