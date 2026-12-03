import * as vscode from 'vscode';
import { captureFingerprint, LocateOptions, locateAnnotation, splitLines } from './anchors';
import { AnnotationStore } from './store';
import { ChangeSeverity, maxSeverity, trackLine } from './tracking';

const VERIFY_DELAY_MS = 180;
// 停止编辑后刷新指纹，让锚定信息跟随代码的最新状态
const IDLE_REFRESH_MS = 1200;
// “原行已删除”时重新定位要求的最低上下文吻合度，避免绑到附近的同名行（如 else、{）
const DELETE_MIN_CONTEXT = 0.7;
// 删除/未定位恢复只接受文本完全一致且上下文高度吻合的结果
const STRICT_DELETE_OPTIONS: LocateOptions = {
    minContext: DELETE_MIN_CONTEXT,
    exactOnly: true,
    strictContext: true,
    skipHint: true
};

// 把编辑事件转换成注释行号变化，并在必要时重新定位
export class AnnotationSync implements vscode.Disposable
{
    private readonly verifyTimers = new Map<string, NodeJS.Timeout>();
    private readonly idleTimers = new Map<string, NodeJS.Timeout>();
    private readonly severities = new Map<string, Map<string, ChangeSeverity>>();
    // 同一文档版本只拆分一次行数组，避免校验和空闲刷新重复扫描整个文件
    private readonly lineCache = new Map<string, { version: number; lines: string[] }>();

    constructor(private readonly store: AnnotationStore) {}

    onDidChangeDocument(event: vscode.TextDocumentChangeEvent): void
    {
        const document = event.document;
        const changes = event.contentChanges;
        if (changes.length === 0)
        {
            return;
        }
        const records = this.store.getForDocument(document);
        if (records.length === 0)
        {
            return;
        }

        const lineChanges = changes.map(change => ({
            startLine: change.range.start.line,
            endLine: change.range.end.line,
            addedLines: countNewlines(change.text),
            insertAtLineStart: change.range.isEmpty
                && change.range.start.character === 0
                && change.text.endsWith('\n'),
            isDeletion: change.text.length === 0
        }));
        const documentKey = document.uri.toString();
        const severityMap = this.severities.get(documentKey) ?? new Map<string, ChangeSeverity>();
        let positionChanged = false;

        for (const record of records)
        {
            const tracked = trackLine(record.line, lineChanges);
            if (tracked.line !== record.line)
            {
                record.line = tracked.line;
                positionChanged = true;
            }
            if (tracked.severity)
            {
                severityMap.set(record.id, maxSeverity(severityMap.get(record.id) ?? null, tracked.severity));
            }
        }

        this.severities.set(documentKey, severityMap);
        if (positionChanged)
        {
            // 位置平移不需要重绘，但要尽快落盘
            this.store.scheduleSave(document);
        }
        this.scheduleVerify(document);
        this.scheduleIdleRefresh(document);
    }

    // 打开文件时做一次全量核对（文件可能在上次关闭后被外部修改过）
    reconcileOnOpen(document: vscode.TextDocument): void
    {
        if (document.uri.scheme !== 'file')
        {
            return;
        }
        this.verifyRecords(document, null);
    }

    // 保存或空闲时以当前行为准刷新指纹，作为后续重新定位的基准
    refreshFingerprints(document: vscode.TextDocument): void
    {
        const records = this.store.getForDocument(document);
        if (records.length === 0)
        {
            return;
        }
        const lines = this.linesOf(document);
        let changed = false;
        for (const record of records)
        {
            if (record.orphaned || record.line < 0 || record.line >= lines.length)
            {
                continue;
            }
            const fingerprint = captureFingerprint(lines, record.line);
            if (fingerprint.anchor === record.anchor
                && sameLines(fingerprint.before, record.before)
                && sameLines(fingerprint.after, record.after))
            {
                continue;
            }
            record.anchor = fingerprint.anchor;
            record.before = fingerprint.before;
            record.after = fingerprint.after;
            record.updatedAt = new Date().toISOString();
            changed = true;
        }
        if (changed)
        {
            this.store.markChanged(document);
        }
    }

    dispose(): void
    {
        for (const timer of this.verifyTimers.values())
        {
            clearTimeout(timer);
        }
        for (const timer of this.idleTimers.values())
        {
            clearTimeout(timer);
        }
        this.verifyTimers.clear();
        this.idleTimers.clear();
        this.severities.clear();
        this.lineCache.clear();
    }

    // 文档关闭后释放缓存的整文件行数组
    forget(document: vscode.TextDocument): void
    {
        this.lineCache.delete(document.uri.toString());
    }

    private linesOf(document: vscode.TextDocument): string[]
    {
        const key = document.uri.toString();
        const cached = this.lineCache.get(key);
        if (cached && cached.version === document.version)
        {
            return cached.lines;
        }
        const lines = splitLines(document.getText());
        this.lineCache.set(key, { version: document.version, lines });
        return lines;
    }

    private scheduleVerify(document: vscode.TextDocument): void
    {
        const key = document.uri.toString();
        const timer = this.verifyTimers.get(key);
        if (timer)
        {
            clearTimeout(timer);
        }
        this.verifyTimers.set(key, setTimeout(() =>
        {
            this.verifyTimers.delete(key);
            const severities = this.severities.get(key) ?? new Map<string, ChangeSeverity>();
            this.severities.delete(key);
            this.verifyRecords(document, severities);
        }, VERIFY_DELAY_MS));
    }

    private scheduleIdleRefresh(document: vscode.TextDocument): void
    {
        const key = document.uri.toString();
        const timer = this.idleTimers.get(key);
        if (timer)
        {
            clearTimeout(timer);
        }
        this.idleTimers.set(key, setTimeout(() =>
        {
            this.idleTimers.delete(key);
            if (document.isClosed)
            {
                return;
            }
            this.refreshFingerprints(document);
        }, IDLE_REFRESH_MS));
    }

    // severities 为 null 表示全量核对，否则只核对被改动覆盖到的记录
    private verifyRecords(document: vscode.TextDocument, severities: Map<string, ChangeSeverity> | null): void
    {
        if (document.isClosed)
        {
            return;
        }
        const records = this.store.getForDocument(document);
        if (records.length === 0)
        {
            return;
        }
        const lines = this.linesOf(document);
        let changed = false;

        for (const record of records)
        {
            const severity = severities === null ? 'bulk' : severities.get(record.id);

            if (!severity)
            {
                // 只做了行号平移：仅处理越界和未定位记录的恢复
                if (record.orphaned || record.line < 0 || record.line >= lines.length)
                {
                    const result = locateAnnotation(lines, record, STRICT_DELETE_OPTIONS);
                    if (result)
                    {
                        record.line = result.line;
                        record.orphaned = false;
                        changed = true;
                    }
                    else if (!record.orphaned)
                    {
                        record.orphaned = true;
                        changed = true;
                    }
                }
                continue;
            }

            if (severity === 'modify' && record.line >= 0 && record.line < lines.length)
            {
                // 单行附近的小改动（含用户正在编辑锚定行本身）：行号已由 trackLine 修正，
                // 保持绑定，不再做相似度搜索，避免跳到附近的同名行
                continue;
            }

            const result = locateAnnotation(
                lines,
                record,
                severity === 'delete' || record.orphaned ? STRICT_DELETE_OPTIONS : undefined
            );
            if (result)
            {
                if (record.line !== result.line || record.orphaned)
                {
                    changed = true;
                }
                record.line = result.line;
                record.orphaned = false;
            }
            else
            {
                // 行被删除或大段改写且找不到可信位置，宁可标记未定位也不乱绑
                record.orphaned = true;
                changed = true;
            }
        }

        if (changed)
        {
            this.store.markChanged(document);
        }
    }
}

function sameLines(a: string[], b: string[]): boolean
{
    if (a.length !== b.length)
    {
        return false;
    }
    return a.every((value, index) => value === b[index]);
}

function countNewlines(text: string): number
{
    let count = 0;
    for (let index = 0; index < text.length; index++)
    {
        if (text.charCodeAt(index) === 10)
        {
            count++;
        }
    }
    return count;
}
