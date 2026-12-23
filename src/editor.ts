import * as crypto from 'crypto';
import * as vscode from 'vscode';
import { isChineseLocale, t } from './i18n';
import { AnnotationDisplay } from './types';

export interface AnnotationEditorOptions
{
    title: string;
    // 锚定行代码，作为编辑时的上下文提示
    code: string;
    text: string;
    // 当前展示方式：行尾跟随或显示在上一行
    display: AnnotationDisplay;
    // 编辑已有注释时，清空内容保存表示删除
    allowEmptyDelete?: boolean;
}

export interface AnnotationEditorResult
{
    text: string;
    display: AnnotationDisplay;
}

// 打开一个多行注释编辑面板（Webview）：
// Ctrl+Enter 保存，Esc 取消，关闭标签视为取消。
export function openAnnotationEditor(options: AnnotationEditorOptions): Promise<AnnotationEditorResult | undefined>
{
    return new Promise<AnnotationEditorResult | undefined>(resolve =>
    {
        const panel = vscode.window.createWebviewPanel(
            'marginNotes.editor',
            options.title,
            { viewColumn: vscode.ViewColumn.Beside, preserveFocus: false },
            { enableScripts: true, retainContextWhenHidden: false }
        );

        let settled = false;
        const finish = (value: AnnotationEditorResult | undefined): void =>
        {
            if (settled)
            {
                return;
            }
            settled = true;
            resolve(value);
            panel.dispose();
        };

        const nonce = crypto.randomBytes(16).toString('hex');
        panel.webview.html = buildHtml(options, nonce);

        panel.webview.onDidReceiveMessage(message =>
        {
            if (!message || typeof message !== 'object')
            {
                return;
            }
            if (message.type === 'save' && typeof message.text === 'string')
            {
                const display: AnnotationDisplay = message.display === 'above' ? 'above' : 'trailing';
                finish({ text: message.text, display });
            }
            else if (message.type === 'cancel')
            {
                finish(undefined);
            }
        });

        panel.onDidDispose(() =>
        {
            if (settled)
            {
                return;
            }
            settled = true;
            resolve(undefined);
        });
    });
}

function buildHtml(options: AnnotationEditorOptions, nonce: string): string
{
    return `<!DOCTYPE html>
<html lang="${isChineseLocale() ? 'zh-CN' : 'en'}">
<head>
    <meta charset="UTF-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(options.title)}</title>
    <style>
        html, body { height: 100%; }
        body {
            box-sizing: border-box;
            margin: 0;
            padding: 16px 20px;
            display: flex;
            flex-direction: column;
            gap: 12px;
            color: var(--vscode-foreground);
            background: var(--vscode-editor-background);
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
        }
        .code {
            margin: 0;
            padding: 8px 12px;
            max-height: 96px;
            overflow: auto;
            border-radius: 4px;
            background: var(--vscode-textCodeBlock-background);
            color: var(--vscode-foreground);
            font-family: var(--vscode-editor-font-family, monospace);
            font-size: var(--vscode-editor-font-size, 13px);
            white-space: pre-wrap;
            word-break: break-all;
        }
        textarea {
            flex: 1 1 auto;
            box-sizing: border-box;
            min-height: 160px;
            padding: 10px 12px;
            resize: none;
            color: var(--vscode-input-foreground);
            background: var(--vscode-input-background);
            border: 1px solid var(--vscode-input-border, transparent);
            border-radius: 4px;
            outline: none;
            font-family: var(--vscode-font-family);
            font-size: var(--vscode-font-size);
            line-height: 1.6;
        }
        textarea:focus { border-color: var(--vscode-focusBorder); }
        .display-options {
            display: flex;
            align-items: center;
            flex-wrap: wrap;
            gap: 16px;
            color: var(--vscode-foreground);
        }
        .display-options .label { color: var(--vscode-descriptionForeground); font-size: 12px; }
        .display-options label { display: flex; align-items: center; gap: 6px; cursor: pointer; }
        .display-options input { margin: 0; accent-color: var(--vscode-focusBorder); }
        .actions {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
        }
        .tips { color: var(--vscode-descriptionForeground); font-size: 12px; }
        .buttons { display: flex; gap: 8px; }
        button {
            padding: 6px 16px;
            border: 1px solid var(--vscode-button-border, transparent);
            border-radius: 2px;
            cursor: pointer;
            font-family: inherit;
            font-size: inherit;
            color: var(--vscode-button-secondaryForeground);
            background: var(--vscode-button-secondaryBackground);
        }
        button.primary {
            color: var(--vscode-button-foreground);
            background: var(--vscode-button-background);
        }
        button:hover { background: var(--vscode-button-hoverBackground); }
    </style>
</head>
<body>
    <pre class="code">${escapeHtml(options.code)}</pre>
    <textarea id="text" placeholder="${escapeHtml(t('editor.placeholder'))}">${escapeHtml(options.text)}</textarea>
    <div class="display-options">
        <span class="label">${escapeHtml(t('editor.display.label'))}</span>
        <label><input type="radio" name="display" value="trailing"${options.display === 'trailing' ? ' checked' : ''}> ${escapeHtml(t('editor.display.trailing'))}</label>
        <label><input type="radio" name="display" value="above"${options.display === 'above' ? ' checked' : ''}> ${escapeHtml(t('editor.display.above'))}</label>
    </div>
    <div class="actions">
        <span class="tips">${escapeHtml(t('editor.tips'))}${options.allowEmptyDelete ? escapeHtml(t('editor.tips.emptyDelete')) : ''}</span>
        <div class="buttons">
            <button id="cancel">${escapeHtml(t('editor.cancel'))}</button>
            <button id="save" class="primary">${escapeHtml(t('editor.save'))}</button>
        </div>
    </div>
    <script nonce="${nonce}">
        (function () {
            const vscode = acquireVsCodeApi();
            const textarea = document.getElementById('text');
            const save = function () {
                const selected = document.querySelector('input[name="display"]:checked');
                vscode.postMessage({
                    type: 'save',
                    text: textarea.value,
                    display: selected ? selected.value : 'trailing'
                });
            };
            const cancel = function () {
                vscode.postMessage({ type: 'cancel' });
            };
            document.getElementById('save').addEventListener('click', save);
            document.getElementById('cancel').addEventListener('click', cancel);
            textarea.addEventListener('keydown', function (event) {
                if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                    event.preventDefault();
                    save();
                } else if (event.key === 'Escape') {
                    event.preventDefault();
                    cancel();
                }
            });
            textarea.focus();
            textarea.setSelectionRange(textarea.value.length, textarea.value.length);
        })();
    </script>
</body>
</html>`;
}

function escapeHtml(text: string): string
{
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
