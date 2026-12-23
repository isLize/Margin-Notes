import * as path from 'path';
import * as vscode from 'vscode';
import { t } from './i18n';
import { AnnotationStore } from './store';
import { AnnotationRecord } from './types';

type TreeNode = FileNode | AnnotationNode;

// 侧栏注释列表：支持按文件分组和全部平铺两种模式
export class AnnotationTreeProvider implements vscode.TreeDataProvider<TreeNode>, vscode.Disposable
{
    private readonly changeEmitter = new vscode.EventEmitter<TreeNode | undefined>();
    private refreshTimer: NodeJS.Timeout | undefined;
    private grouped: boolean;

    readonly onDidChangeTreeData = this.changeEmitter.event;

    constructor(private readonly store: AnnotationStore, grouped: boolean)
    {
        this.grouped = grouped;
    }

    isGrouped(): boolean
    {
        return this.grouped;
    }

    setGrouped(grouped: boolean): void
    {
        if (this.grouped === grouped)
        {
            return;
        }
        this.grouped = grouped;
        this.refresh();
    }

    // 合并短时间内的多次刷新（文档编辑时行号会频繁变化）
    refresh(): void
    {
        if (this.refreshTimer)
        {
            clearTimeout(this.refreshTimer);
        }
        this.refreshTimer = setTimeout(() =>
        {
            this.refreshTimer = undefined;
            this.changeEmitter.fire(undefined);
        }, 100);
    }

    getTreeItem(element: TreeNode): vscode.TreeItem
    {
        return element;
    }

    getChildren(element?: TreeNode): TreeNode[]
    {
        const records = this.store.getAll().sort(compareRecords);

        if (!this.grouped)
        {
            return element ? [] : records.map(record => new AnnotationNode(record, record.filePath, true));
        }

        if (!element)
        {
            return this.buildFileNodes(records);
        }
        if (element instanceof FileNode)
        {
            return records
                .filter(record => record.filePath === element.relativePath)
                .map(record => new AnnotationNode(record, record.filePath, false));
        }
        return [];
    }

    dispose(): void
    {
        if (this.refreshTimer)
        {
            clearTimeout(this.refreshTimer);
        }
        this.changeEmitter.dispose();
    }

    private buildFileNodes(records: AnnotationRecord[]): FileNode[]
    {
        interface Group
        {
            count: number;
            orphanCount: number;
            fileUri: vscode.Uri | null;
        }

        const groups = new Map<string, Group>();
        for (const record of records)
        {
            let group = groups.get(record.filePath);
            if (!group)
            {
                group = { count: 0, orphanCount: 0, fileUri: this.store.getFileUri(record) };
                groups.set(record.filePath, group);
            }
            group.count++;
            if (record.orphaned)
            {
                group.orphanCount++;
            }
        }

        return [...groups.entries()]
            .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
            .map(([relativePath, group]) =>
                new FileNode(relativePath, group.fileUri, group.count, group.orphanCount));
    }
}

class FileNode extends vscode.TreeItem
{
    constructor(
        public readonly relativePath: string,
        fileUri: vscode.Uri | null,
        count: number,
        orphanCount: number
    )
    {
        super(path.basename(relativePath), vscode.TreeItemCollapsibleState.Collapsed);
        this.id = `marginNotes.file:${relativePath}`;
        this.contextValue = 'marginNotes.file';
        this.tooltip = relativePath;

        const directory = path.posix.dirname(relativePath);
        const summary = orphanCount > 0
            ? t('tree.fileSummaryOrphaned', count, orphanCount)
            : t('tree.fileSummary', count);
        this.description = directory === '.' ? summary : `${directory} · ${summary}`;

        if (fileUri)
        {
            this.resourceUri = fileUri;
        }
        if (orphanCount > 0)
        {
            this.iconPath = warningIcon();
        }
    }
}

class AnnotationNode extends vscode.TreeItem
{
    constructor(
        public readonly annotation: AnnotationRecord,
        relativePath: string,
        showPath: boolean
    )
    {
        const tag = annotationTag(annotation);
        // 未定位注释在标签前加醒目前缀，避免和正常注释混淆
        super(annotation.orphaned ? `${t('orphan.prefix')} ${tag}` : tag, vscode.TreeItemCollapsibleState.None);
        this.id = `marginNotes.annotation:${annotation.id}`;
        this.contextValue = 'marginNotes.annotation';
        this.tooltip = buildTooltip(annotation);

        if (annotation.orphaned)
        {
            this.iconPath = warningIcon();
            this.description = showPath
                ? `${relativePath} (Ln ${annotation.line + 1})`
                : `(Ln ${annotation.line + 1})`;
        }
        else
        {
            this.iconPath = new vscode.ThemeIcon('note');
            this.description = showPath
                ? `${relativePath} (Ln ${annotation.line + 1})`
                : `(Ln ${annotation.line + 1})`;
        }

        this.command = {
            command: 'marginNotes.reveal',
            title: t('tree.gotoTitle'),
            arguments: [annotation.id]
        };
    }
}

// 注释首行作为列表标签
export function annotationTag(record: AnnotationRecord): string
{
    for (const line of record.text.split('\n'))
    {
        const trimmed = line.trim();
        if (trimmed.length > 0)
        {
            return trimmed;
        }
    }
    return t('tree.emptyAnnotation');
}

function buildTooltip(record: AnnotationRecord): vscode.MarkdownString
{
    const markdown = new vscode.MarkdownString();
    const lines = record.text.split('\n');
    for (let index = 0; index < lines.length; index++)
    {
        if (index > 0)
        {
            markdown.appendMarkdown('  \n');
        }
        markdown.appendText(lines[index]);
    }
    if (record.orphaned)
    {
        markdown.appendMarkdown('  \n\n');
        markdown.appendText(t('orphan.hover', record.line + 1));
    }
    return markdown;
}

// 未定位警告使用警告色图标，在列表中更醒目
function warningIcon(): vscode.ThemeIcon
{
    return new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground'));
}

function compareRecords(a: AnnotationRecord, b: AnnotationRecord): number
{
    if (a.filePath !== b.filePath)
    {
        return a.filePath < b.filePath ? -1 : 1;
    }
    return a.line - b.line;
}
