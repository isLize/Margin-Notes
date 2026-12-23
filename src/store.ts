import * as path from 'path';
import * as vscode from 'vscode';
import { Fingerprint } from './anchors';
import { t } from './i18n';
import { AnnotationDisplay, AnnotationFile, AnnotationRecord } from './types';

const CONFIG_DIRECTORY = '.vscode';
const CONFIG_FILENAME = 'annotations.json';
const CONFIG_PATTERN = '**/.vscode/annotations.json';
const SAVE_DELAY_MS = 300;
// 自身写入后短暂忽略文件监视事件，避免回读覆盖内存中的最新状态
const SELF_WRITE_GRACE_MS = 500;

interface RootBucket
{
    rootPath: string;
    rootUri: vscode.Uri;
    records: Map<string, AnnotationRecord>;
    // filePath -> 注释 id 集合，避免每次按键都遍历全部注释
    byFile: Map<string, Set<string>>;
    saveTimer: NodeJS.Timeout | undefined;
    lastWriteAt: number;
}

// 按工作区根目录分桶管理注释，每个根目录对应一个 .vscode/annotations.json
export class AnnotationStore implements vscode.Disposable
{
    private readonly buckets = new Map<string, RootBucket>();
    private readonly changeEmitter = new vscode.EventEmitter<void>();
    private readonly disposables: vscode.Disposable[] = [];
    private disposed = false;

    readonly onDidChange = this.changeEmitter.event;

    constructor()
    {
        const watcher = vscode.workspace.createFileSystemWatcher(CONFIG_PATTERN);
        this.disposables.push(
            watcher,
            watcher.onDidChange(uri => void this.handleExternalChange(uri)),
            watcher.onDidCreate(uri => void this.handleExternalChange(uri))
        );
    }

    async initialize(): Promise<void>
    {
        for (const folder of vscode.workspace.workspaceFolders ?? [])
        {
            await this.loadBucket(this.ensureBucket(folder.uri));
        }
    }

    getForDocument(document: vscode.TextDocument): AnnotationRecord[]
    {
        const bucket = this.bucketFor(document.uri);
        if (!bucket)
        {
            return [];
        }
        const relative = this.relativePath(bucket, document.uri);
        const ids = bucket.byFile.get(relative);
        if (!ids || ids.size === 0)
        {
            return [];
        }
        const records: AnnotationRecord[] = [];
        for (const id of ids)
        {
            const record = bucket.records.get(id);
            if (record)
            {
                records.push(record);
            }
        }
        return records;
    }

    // 所有工作区根目录下的注释
    getAll(): AnnotationRecord[]
    {
        const records: AnnotationRecord[] = [];
        for (const bucket of this.buckets.values())
        {
            records.push(...bucket.records.values());
        }
        return records;
    }

    getFileUri(record: AnnotationRecord): vscode.Uri | null
    {
        for (const bucket of this.buckets.values())
        {
            if (bucket.records.get(record.id) === record)
            {
                return vscode.Uri.file(path.join(bucket.rootPath, record.filePath));
            }
        }
        return null;
    }

    findRecordById(id: string): { record: AnnotationRecord; fileUri: vscode.Uri } | null
    {
        for (const bucket of this.buckets.values())
        {
            const record = bucket.records.get(id);
            if (record)
            {
                return { record, fileUri: vscode.Uri.file(path.join(bucket.rootPath, record.filePath)) };
            }
        }
        return null;
    }

    add(
        document: vscode.TextDocument,
        line: number,
        text: string,
        fingerprint: Fingerprint,
        display?: AnnotationDisplay
    ): AnnotationRecord | null
    {
        const bucket = this.bucketFor(document.uri);
        if (!bucket)
        {
            return null;
        }
        const now = new Date().toISOString();
        const record: AnnotationRecord = {
            id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            filePath: this.relativePath(bucket, document.uri),
            line,
            anchor: fingerprint.anchor,
            before: fingerprint.before,
            after: fingerprint.after,
            text,
            display: display === 'above' ? 'above' : undefined,
            orphaned: false,
            createdAt: now,
            updatedAt: now
        };
        bucket.records.set(record.id, record);
        this.indexRecord(bucket, record);
        this.markChanged(document);
        return record;
    }

    remove(document: vscode.TextDocument, id: string): void
    {
        const bucket = this.bucketFor(document.uri);
        if (!bucket)
        {
            return;
        }
        const record = bucket.records.get(id);
        if (record)
        {
            bucket.records.delete(id);
            this.unindexRecord(bucket, record);
            this.markChanged(document);
        }
    }

    // 按 id 删除，侧栏列表等没有打开文档的场景使用
    removeById(id: string): boolean
    {
        for (const bucket of this.buckets.values())
        {
            const record = bucket.records.get(id);
            if (!record)
            {
                continue;
            }
            bucket.records.delete(id);
            this.unindexRecord(bucket, record);
            this.scheduleSaveBucket(bucket);
            this.emitChange();
            return true;
        }
        return false;
    }

    markChanged(document?: vscode.TextDocument): void
    {
        if (document)
        {
            this.scheduleSave(document);
        }
        this.emitChange();
    }

    scheduleSave(document: vscode.TextDocument): void
    {
        const bucket = this.bucketFor(document.uri);
        if (bucket)
        {
            this.scheduleSaveBucket(bucket);
        }
    }

    renameFile(oldUri: vscode.Uri, newUri: vscode.Uri): void
    {
        const bucket = this.bucketFor(oldUri);
        if (!bucket)
        {
            return;
        }
        const oldRelative = this.relativePath(bucket, oldUri);
        const newRelative = this.relativePath(bucket, newUri);
        if (oldRelative === newRelative)
        {
            return;
        }
        const ids = bucket.byFile.get(oldRelative);
        if (!ids || ids.size === 0)
        {
            return;
        }
        for (const id of [...ids])
        {
            const record = bucket.records.get(id);
            if (!record)
            {
                continue;
            }
            this.unindexRecord(bucket, record);
            record.filePath = newRelative;
            this.indexRecord(bucket, record);
        }
        this.scheduleSaveBucket(bucket);
        this.emitChange();
    }

    removeFile(uri: vscode.Uri): void
    {
        const bucket = this.bucketFor(uri);
        if (!bucket)
        {
            return;
        }
        const relative = this.relativePath(bucket, uri);
        const ids = bucket.byFile.get(relative);
        if (!ids || ids.size === 0)
        {
            return;
        }
        for (const id of [...ids])
        {
            bucket.records.delete(id);
        }
        bucket.byFile.delete(relative);
        this.scheduleSaveBucket(bucket);
        this.emitChange();
    }

    // 打开配置文件前确保它存在
    async ensureConfigFile(): Promise<vscode.Uri | null>
    {
        const activeUri = vscode.window.activeTextEditor?.document.uri;
        const rootUri = activeUri
            ? this.rootUriFor(activeUri)
            : (vscode.workspace.workspaceFolders?.[0]?.uri ?? null);
        if (!rootUri)
        {
            return null;
        }
        const bucket = this.ensureBucket(rootUri);
        await this.loadBucket(bucket);
        await this.writeBucket(bucket);
        return this.configUri(rootUri);
    }

    async flush(): Promise<void>
    {
        const writes: Promise<void>[] = [];
        for (const bucket of this.buckets.values())
        {
            if (bucket.saveTimer)
            {
                clearTimeout(bucket.saveTimer);
                bucket.saveTimer = undefined;
            }
            writes.push(this.writeBucket(bucket));
        }
        await Promise.all(writes);
    }

    dispose(): void
    {
        this.disposed = true;
        for (const bucket of this.buckets.values())
        {
            if (bucket.saveTimer)
            {
                clearTimeout(bucket.saveTimer);
            }
        }
        this.buckets.clear();
        for (const disposable of this.disposables)
        {
            disposable.dispose();
        }
        this.changeEmitter.dispose();
    }

    private indexRecord(bucket: RootBucket, record: AnnotationRecord): void
    {
        let ids = bucket.byFile.get(record.filePath);
        if (!ids)
        {
            ids = new Set<string>();
            bucket.byFile.set(record.filePath, ids);
        }
        ids.add(record.id);
    }

    private unindexRecord(bucket: RootBucket, record: AnnotationRecord): void
    {
        const ids = bucket.byFile.get(record.filePath);
        if (!ids)
        {
            return;
        }
        ids.delete(record.id);
        if (ids.size === 0)
        {
            bucket.byFile.delete(record.filePath);
        }
    }

    // 释放后不再触发事件，避免退出调试会话时异步回调抛错
    private emitChange(): void
    {
        if (this.disposed)
        {
            return;
        }
        this.changeEmitter.fire();
    }

    private bucketFor(uri: vscode.Uri): RootBucket | null
    {
        if (this.disposed)
        {
            return null;
        }
        const rootUri = this.rootUriFor(uri);
        if (!rootUri)
        {
            return null;
        }
        let bucket = this.buckets.get(rootUri.fsPath);
        if (!bucket)
        {
            bucket = this.ensureBucket(rootUri);
            void this.loadBucket(bucket);
        }
        return bucket;
    }

    private ensureBucket(rootUri: vscode.Uri): RootBucket
    {
        const existing = this.buckets.get(rootUri.fsPath);
        if (existing)
        {
            return existing;
        }
        const bucket: RootBucket = {
            rootPath: rootUri.fsPath,
            rootUri,
            records: new Map<string, AnnotationRecord>(),
            byFile: new Map<string, Set<string>>(),
            saveTimer: undefined,
            lastWriteAt: 0
        };
        this.buckets.set(rootUri.fsPath, bucket);
        return bucket;
    }

    private rootUriFor(uri: vscode.Uri): vscode.Uri | null
    {
        if (uri.scheme !== 'file')
        {
            return null;
        }
        const folder = vscode.workspace.getWorkspaceFolder(uri);
        if (folder)
        {
            return folder.uri;
        }
        if (!uri.fsPath)
        {
            return null;
        }
        // 没有打开工作区时，以文件所在目录作为根目录
        return vscode.Uri.file(path.dirname(uri.fsPath));
    }

    private relativePath(bucket: RootBucket, uri: vscode.Uri): string
    {
        return path.relative(bucket.rootPath, uri.fsPath).split(path.sep).join('/');
    }

    private configUri(rootUri: vscode.Uri): vscode.Uri
    {
        return vscode.Uri.joinPath(rootUri, CONFIG_DIRECTORY, CONFIG_FILENAME);
    }

    private async loadBucket(bucket: RootBucket): Promise<void>
    {
        try
        {
            const data = await vscode.workspace.fs.readFile(this.configUri(bucket.rootUri));
            const parsed = JSON.parse(Buffer.from(data).toString('utf8')) as Partial<AnnotationFile>;
            const records = new Map<string, AnnotationRecord>();
            const byFile = new Map<string, Set<string>>();
            for (const candidate of parsed.annotations ?? [])
            {
                const record = normalizeRecord(candidate);
                if (!record)
                {
                    continue;
                }
                records.set(record.id, record);
                let ids = byFile.get(record.filePath);
                if (!ids)
                {
                    ids = new Set<string>();
                    byFile.set(record.filePath, ids);
                }
                ids.add(record.id);
            }
            if (this.disposed)
            {
                return;
            }
            bucket.records = records;
            bucket.byFile = byFile;
            this.emitChange();
        }
        catch
        {
            // 配置文件不存在或无法解析时保持当前内容
        }
    }

    private async handleExternalChange(configUri: vscode.Uri): Promise<void>
    {
        const rootPath = path.dirname(path.dirname(configUri.fsPath));
        const bucket = this.buckets.get(rootPath);
        if (!bucket)
        {
            return;
        }
        if (Date.now() - bucket.lastWriteAt < SELF_WRITE_GRACE_MS)
        {
            return;
        }
        await this.loadBucket(bucket);
    }

    private scheduleSaveBucket(bucket: RootBucket): void
    {
        if (bucket.saveTimer)
        {
            clearTimeout(bucket.saveTimer);
        }
        bucket.saveTimer = setTimeout(() =>
        {
            bucket.saveTimer = undefined;
            void this.writeBucket(bucket);
        }, SAVE_DELAY_MS);
    }

    private async writeBucket(bucket: RootBucket): Promise<void>
    {
        const payload: AnnotationFile = {
            version: 1,
            annotations: [...bucket.records.values()].sort(compareRecords)
        };
        try
        {
            await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(bucket.rootUri, CONFIG_DIRECTORY));
            await vscode.workspace.fs.writeFile(
                this.configUri(bucket.rootUri),
                Buffer.from(`${JSON.stringify(payload, null, 2)}\n`, 'utf8')
            );
            bucket.lastWriteAt = Date.now();
        }
        catch (error)
        {
            void vscode.window.showErrorMessage(t('error.writeConfigFailed', String(error)));
        }
    }
}

function compareRecords(a: AnnotationRecord, b: AnnotationRecord): number
{
    if (a.filePath !== b.filePath)
    {
        return a.filePath < b.filePath ? -1 : 1;
    }
    return a.line - b.line;
}

function normalizeRecord(raw: unknown): AnnotationRecord | null
{
    if (!raw || typeof raw !== 'object')
    {
        return null;
    }
    const candidate = raw as Partial<AnnotationRecord>;
    if (typeof candidate.id !== 'string' || typeof candidate.filePath !== 'string')
    {
        return null;
    }
    if (typeof candidate.line !== 'number' || typeof candidate.text !== 'string')
    {
        return null;
    }
    const now = new Date().toISOString();
    return {
        id: candidate.id,
        filePath: candidate.filePath,
        line: Math.max(0, Math.floor(candidate.line)),
        anchor: typeof candidate.anchor === 'string' ? candidate.anchor : '',
        before: toStringArray(candidate.before),
        after: toStringArray(candidate.after),
        text: candidate.text,
        display: candidate.display === 'above' ? 'above' : undefined,
        orphaned: candidate.orphaned === true,
        createdAt: typeof candidate.createdAt === 'string' ? candidate.createdAt : now,
        updatedAt: typeof candidate.updatedAt === 'string' ? candidate.updatedAt : now
    };
}

function toStringArray(value: unknown): string[]
{
    if (!Array.isArray(value))
    {
        return [];
    }
    return value.filter((item): item is string => typeof item === 'string');
}
