import * as path from 'path';
import * as vscode from 'vscode';
import { captureFingerprint, splitLines } from './anchors';
import { AnnotationDecorator } from './decorator';
import { openAnnotationEditor } from './editor';
import { t } from './i18n';
import { AnnotationLensProvider } from './lenses';
import { AnnotationStore } from './store';
import { AnnotationSync } from './sync';
import { AnnotationTreeProvider, annotationTag } from './tree';
import { AnnotationRecord } from './types';

let store: AnnotationStore | undefined;

export async function activate(context: vscode.ExtensionContext): Promise<void>
{
    const annotationStore = new AnnotationStore();
    store = annotationStore;
    await annotationStore.initialize();

    const decorator = new AnnotationDecorator(annotationStore);
    const sync = new AnnotationSync(annotationStore);
    const treeProvider = new AnnotationTreeProvider(
        annotationStore,
        context.workspaceState.get<boolean>('marginNotes.groupByFile', true)
    );
    const treeView = vscode.window.createTreeView('marginNotes.list', {
        treeDataProvider: treeProvider,
        showCollapseAll: true
    });
    treeView.description = treeProvider.isGrouped() ? t('view.groupByFile') : t('view.all');

    // 活动栏图标角标：存在未定位注释时显示故障数量，否则显示注释总数
    const updateBadge = (): void =>
    {
        const records = annotationStore.getAll();
        if (records.length === 0)
        {
            treeView.badge = undefined;
            return;
        }
        const orphanCount = records.filter(record => record.orphaned).length;
        treeView.badge = orphanCount > 0
            ? { value: orphanCount, tooltip: t('badge.orphaned', orphanCount, records.length) }
            : { value: records.length, tooltip: t('badge.total', records.length) };
    };
    updateBadge();

    // “显示在上一行”的注释通过 CodeLens 渲染，点击不触发编辑
    const lensProvider = new AnnotationLensProvider(annotationStore);
    const lensRegistration = vscode.languages.registerCodeLensProvider({ scheme: 'file' }, lensProvider);

    context.subscriptions.push(
        annotationStore,
        decorator,
        sync,
        treeProvider,
        treeView,
        lensProvider,
        lensRegistration,
        vscode.commands.registerCommand('marginNotes.noop', () => undefined)
    );

    // 合并高频的装饰刷新请求，避免每次按键都重建全部注释渲染
    let decorationTimer: NodeJS.Timeout | undefined;
    const scheduleDecorationRefresh = (): void =>
    {
        if (decorationTimer)
        {
            clearTimeout(decorationTimer);
        }
        decorationTimer = setTimeout(() =>
        {
            decorationTimer = undefined;
            decorator.refreshVisible();
            lensProvider.refresh();
        }, 50);
    };
    context.subscriptions.push(new vscode.Disposable(() =>
    {
        if (decorationTimer)
        {
            clearTimeout(decorationTimer);
        }
    }));

    decorator.refreshVisible();
    // 启动后的全量重定位延后执行，让窗口先完成加载
    const startupDocuments = [...vscode.workspace.textDocuments];
    const startupTimer = setTimeout(() =>
    {
        for (const document of startupDocuments)
        {
            sync.reconcileOnOpen(document);
        }
        scheduleDecorationRefresh();
        treeProvider.refresh();
    }, 0);
    context.subscriptions.push(new vscode.Disposable(() => clearTimeout(startupTimer)));

    const findRecord = (document: vscode.TextDocument, line: number): AnnotationRecord | undefined =>
        annotationStore.getForDocument(document).find(record => !record.orphaned && record.line === line);

    const activeFileEditor = (): vscode.TextEditor | undefined =>
    {
        const editor = vscode.window.activeTextEditor;
        if (!editor)
        {
            void vscode.window.showInformationMessage(t('info.openFileFirst'));
            return undefined;
        }
        if (editor.document.uri.scheme !== 'file')
        {
            void vscode.window.showInformationMessage(t('info.onlyDiskFiles'));
            return undefined;
        }
        return editor;
    };

    const editRecord = async (editor: vscode.TextEditor, record: AnnotationRecord): Promise<void> =>
    {
        if (record.line >= editor.document.lineCount)
        {
            void vscode.window.showInformationMessage(t('info.lineMissing'));
            return;
        }
        const text = await openAnnotationEditor({
            title: t('editor.title.edit', `${path.basename(editor.document.fileName)}:${record.line + 1}`),
            code: editor.document.lineAt(record.line).text,
            text: record.text,
            display: record.display ?? 'trailing',
            allowEmptyDelete: true
        });
        if (text === undefined)
        {
            return;
        }
        const trimmed = normalizeText(text.text);
        if (trimmed.length === 0)
        {
            annotationStore.remove(editor.document, record.id);
            return;
        }
        record.text = trimmed;
        record.display = text.display === 'above' ? 'above' : undefined;
        record.updatedAt = new Date().toISOString();
        annotationStore.markChanged(editor.document);
    };

    // 侧栏列表的右键编辑：不需要先切换活动编辑器
    const editRecordById = async (id: string): Promise<void> =>
    {
        const found = annotationStore.findRecordById(id);
        if (!found)
        {
            return;
        }
        let document: vscode.TextDocument;
        try
        {
            document = await vscode.workspace.openTextDocument(found.fileUri);
        }
        catch
        {
            void vscode.window.showInformationMessage(t('info.openFileFailed'));
            return;
        }
        const line = Math.min(Math.max(found.record.line, 0), Math.max(document.lineCount - 1, 0));
        const text = await openAnnotationEditor({
            title: t('editor.title.edit', `${path.basename(document.fileName)}:${line + 1}`),
            code: document.lineAt(line).text,
            text: found.record.text,
            display: found.record.display ?? 'trailing',
            allowEmptyDelete: true
        });
        if (text === undefined)
        {
            return;
        }
        const trimmed = normalizeText(text.text);
        if (trimmed.length === 0)
        {
            annotationStore.remove(document, found.record.id);
            return;
        }
        found.record.text = trimmed;
        found.record.display = text.display === 'above' ? 'above' : undefined;
        found.record.updatedAt = new Date().toISOString();
        annotationStore.markChanged(document);
    };

    // 侧栏列表的右键删除
    const deleteRecordById = async (id: string): Promise<void> =>
    {
        const found = annotationStore.findRecordById(id);
        if (!found)
        {
            return;
        }
        const rawTag = annotationTag(found.record);
        const tag = rawTag.length > 24 ? `${rawTag.slice(0, 23)}…` : rawTag;
        const deleteLabel = t('confirm.deleteButton');
        const answer = await vscode.window.showWarningMessage(
            t('confirm.deleteAnnotation', tag),
            { modal: true },
            deleteLabel
        );
        if (answer === deleteLabel)
        {
            annotationStore.removeById(found.record.id);
        }
    };

    const idFromTreeItem = (argument: unknown): string | null =>
    {
        // CodeLens 直接传注释 id，侧栏右键菜单传的是树节点
        if (typeof argument === 'string')
        {
            return argument;
        }
        if (!argument || typeof argument !== 'object')
        {
            return null;
        }
        const annotation = (argument as { annotation?: AnnotationRecord }).annotation;
        return annotation && typeof annotation.id === 'string' ? annotation.id : null;
    };

    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(editor =>
        {
            if (editor)
            {
                decorator.refresh(editor);
            }
        }),
        vscode.window.onDidChangeVisibleTextEditors(() => scheduleDecorationRefresh()),
        vscode.workspace.onDidOpenTextDocument(document => sync.reconcileOnOpen(document)),
        vscode.workspace.onDidCloseTextDocument(document => sync.forget(document)),
        vscode.workspace.onDidChangeTextDocument(event =>
        {
            sync.onDidChangeDocument(event);
            scheduleDecorationRefresh();
            treeProvider.refresh();
        }),
        vscode.workspace.onDidSaveTextDocument(document =>
        {
            sync.refreshFingerprints(document);
            annotationStore.scheduleSave(document);
        }),
        vscode.workspace.onDidRenameFiles(event =>
        {
            for (const file of event.files)
            {
                annotationStore.renameFile(file.oldUri, file.newUri);
            }
        }),
        vscode.workspace.onDidDeleteFiles(event =>
        {
            for (const file of event.files)
            {
                annotationStore.removeFile(file);
            }
        }),
        annotationStore.onDidChange(() =>
        {
            scheduleDecorationRefresh();
            treeProvider.refresh();
            updateBadge();
        }),
        vscode.commands.registerCommand('marginNotes.add', async () =>
        {
            const editor = activeFileEditor();
            if (!editor)
            {
                return;
            }
            const line = editor.selection.active.line;
            const existing = findRecord(editor.document, line);
            if (existing)
            {
                await editRecord(editor, existing);
                return;
            }
            const text = await openAnnotationEditor({
                title: t('editor.title.add', `${path.basename(editor.document.fileName)}:${line + 1}`),
                code: editor.document.lineAt(line).text,
                text: '',
                display: 'trailing'
            });
            if (text === undefined || editor.document.isClosed || line >= editor.document.lineCount)
            {
                return;
            }
            const trimmed = normalizeText(text.text);
            if (trimmed.length === 0)
            {
                return;
            }
            const lines = splitLines(editor.document.getText());
            annotationStore.add(editor.document, line, trimmed, captureFingerprint(lines, line), text.display);
        }),
        vscode.commands.registerCommand('marginNotes.edit', async () =>
        {
            const editor = activeFileEditor();
            if (!editor)
            {
                return;
            }
            const record = findRecord(editor.document, editor.selection.active.line);
            if (!record)
            {
                void vscode.window.showInformationMessage(t('info.noAnnotationOnLine'));
                return;
            }
            await editRecord(editor, record);
        }),
        vscode.commands.registerCommand('marginNotes.delete', async () =>
        {
            const editor = activeFileEditor();
            if (!editor)
            {
                return;
            }
            const record = findRecord(editor.document, editor.selection.active.line);
            if (!record)
            {
                void vscode.window.showInformationMessage(t('info.noAnnotationOnLine'));
                return;
            }
            const deleteLabel = t('confirm.deleteButton');
            const answer = await vscode.window.showWarningMessage(
                t('confirm.deleteLineAnnotation', record.line + 1),
                { modal: true },
                deleteLabel
            );
            if (answer === deleteLabel)
            {
                annotationStore.remove(editor.document, record.id);
            }
        }),
        vscode.commands.registerCommand('marginNotes.rebind', async () =>
        {
            const editor = activeFileEditor();
            if (!editor)
            {
                return;
            }
            const orphans = annotationStore.getForDocument(editor.document).filter(record => record.orphaned);
            if (orphans.length === 0)
            {
                void vscode.window.showInformationMessage(t('info.noOrphanedInFile'));
                return;
            }
            const picked = await vscode.window.showQuickPick(
                orphans.map(record => ({
                    label: record.text,
                    description: t('rebind.originalLine', record.line + 1),
                    record
                })),
                { title: t('rebind.pickTitle') }
            );
            if (!picked)
            {
                return;
            }
            const line = editor.selection.active.line;
            const lines = splitLines(editor.document.getText());
            const fingerprint = captureFingerprint(lines, line);
            picked.record.line = line;
            picked.record.anchor = fingerprint.anchor;
            picked.record.before = fingerprint.before;
            picked.record.after = fingerprint.after;
            picked.record.orphaned = false;
            picked.record.updatedAt = new Date().toISOString();
            annotationStore.markChanged(editor.document);
        }),
        vscode.commands.registerCommand('marginNotes.openConfig', async () =>
        {
            const uri = await annotationStore.ensureConfigFile();
            if (!uri)
            {
                void vscode.window.showInformationMessage(t('info.openWorkspaceFirst'));
                return;
            }
            await vscode.window.showTextDocument(uri);
        }),
        vscode.commands.registerCommand('marginNotes.toggleGroup', async () =>
        {
            const grouped = !treeProvider.isGrouped();
            treeProvider.setGrouped(grouped);
            treeView.description = grouped ? t('view.groupByFile') : t('view.all');
            await context.workspaceState.update('marginNotes.groupByFile', grouped);
        }),
        vscode.commands.registerCommand('marginNotes.openSettings', async () =>
        {
            await vscode.commands.executeCommand('workbench.action.openSettings', 'marginNotes.annotationColor');
        }),
        vscode.commands.registerCommand('marginNotes.editById', async (argument: unknown) =>
        {
            const id = idFromTreeItem(argument);
            if (id)
            {
                await editRecordById(id);
            }
        }),
        vscode.commands.registerCommand('marginNotes.deleteById', async (argument: unknown) =>
        {
            const id = idFromTreeItem(argument);
            if (id)
            {
                await deleteRecordById(id);
            }
        }),
        vscode.commands.registerCommand('marginNotes.reveal', async (id: unknown) =>
        {
            if (typeof id !== 'string')
            {
                return;
            }
            const found = annotationStore.findRecordById(id);
            if (!found)
            {
                return;
            }
            try
            {
                const document = await vscode.workspace.openTextDocument(found.fileUri);
                const line = Math.min(Math.max(found.record.line, 0), Math.max(document.lineCount - 1, 0));
                const position = new vscode.Position(line, 0);
                await vscode.window.showTextDocument(document, {
                    viewColumn: vscode.ViewColumn.Active,
                    selection: new vscode.Range(position, position),
                    preview: false
                });
            }
            catch
            {
                void vscode.window.showInformationMessage(t('info.openFileFailed'));
            }
        })
    );
}

export async function deactivate(): Promise<void>
{
    if (store)
    {
        await store.flush();
        store.dispose();
        store = undefined;
    }
}

// 统一换行符并去掉首尾空白，保留内部缩进
function normalizeText(text: string): string
{
    return text.replace(/\r\n/g, '\n').trim();
}
