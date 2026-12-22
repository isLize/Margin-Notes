// 行号跟踪：把一次文档改动转换成注释行的新位置和破坏程度。
// 本模块不依赖 vscode，便于单独测试。

export type ChangeSeverity = 'modify' | 'bulk' | 'delete';

export interface LineChange
{
    startLine: number;
    endLine: number;
    endCharacter: number;
    addedLines: number;
    // 是否为纯删除（替换文本为空）
    isDeletion: boolean;
    // 替换文本是否以换行结尾，用于判断改动是否在行边界处收尾
    textEndsWithNewline: boolean;
}

export interface TrackedLine
{
    line: number;
    // null 表示改动没有覆盖该行内容，只做了行号平移
    severity: ChangeSeverity | null;
}

const SEVERITY_RANK: Record<ChangeSeverity, number> = {
    modify: 1,
    bulk: 2,
    delete: 3
};

export function trackLine(line: number, changes: LineChange[]): TrackedLine
{
    let shift = 0;
    let severity: ChangeSeverity | null = null;

    for (const change of changes)
    {
        const removedLines = change.endLine - change.startLine;
        // 改动在锚定行行首收尾且以行边界结束（如整行删除上一行时 range 结束于本行行首）：
        // 锚定行字符未被触碰，只是行号平移
        const endsBeforeLineStart = change.endLine === line
            && change.endCharacter === 0
            && (change.isDeletion || change.textEndsWithNewline);
        if (line > change.endLine || endsBeforeLineStart)
        {
            // 改动完全在锚定行之前（或在行首处收尾），行号整体平移
            shift += change.addedLines - removedLines;
        }
        else if (line >= change.startLine)
        {
            severity = maxSeverity(severity, classifyChange(removedLines, change.addedLines, change.isDeletion));
        }
    }

    return { line: Math.max(0, line + shift), severity };
}

export function maxSeverity(current: ChangeSeverity | null, next: ChangeSeverity): ChangeSeverity
{
    if (!current)
    {
        return next;
    }
    return SEVERITY_RANK[next] > SEVERITY_RANK[current] ? next : current;
}

function classifyChange(removedLines: number, addedLines: number, isDeletion: boolean): ChangeSeverity
{
    // 只有“替换文本为空”才算删除；选中整行连换行替换成新内容属于改写
    if (isDeletion && removedLines > 0)
    {
        return 'delete';
    }
    if (removedLines >= 3 || addedLines >= 3)
    {
        return 'bulk';
    }
    return 'modify';
}
