// 锚定算法：为注释记录生成内容指纹，并在文件变化后重新定位到正确代码行。
// 本模块不依赖 vscode，便于单独测试。

import { AnnotationRecord } from './types';

// 上下文取锚定行上下各 2 行：足够消歧，同时减小配置文件体积
const CONTEXT_RADIUS = 2;

// 原位行与锚定文本足够相似时直接保留（例如本行只改了变量名）
const HINT_MIN_SIMILARITY = 0.75;
// 精确文本匹配：先在附近窗口内找，避免被远处的同名行带偏
const LOCAL_EXACT_WINDOW = 30;
// 附近窗口内的精确匹配，距离稍远时必须上下文吻合
const LOCAL_EXACT_NEAR_DISTANCE = 3;
const LOCAL_EXACT_MIN_CONTEXT = 0.5;
// 局部模糊匹配窗口，优先在原位附近寻找
const LOCAL_WINDOW = 40;
const LOCAL_MIN_LINE_SIMILARITY = 0.45;
const LOCAL_MIN_SCORE = 0.4;
// 全局模糊匹配更严格，只接受高度相似的行
const GLOBAL_MIN_LINE_SIMILARITY = 0.8;
const GLOBAL_MIN_SCORE = 0.5;
const GLOBAL_MIN_CONTEXT = 0.4;
// 上下文救援：锚定行被整行改写、但上下文仍完整时的兜底
const CONTEXT_RESCUE_WINDOW = 12;
const CONTEXT_RESCUE_MIN_TOTAL = 0.7;
const CONTEXT_RESCUE_MIN_SIDE = 0.5;

export type Fingerprint = Pick<AnnotationRecord, 'anchor' | 'before' | 'after'>;

export interface LocateResult
{
    line: number;
    // 是否为锚定行文本完全一致的结果
    exact: boolean;
}

export interface LocateOptions
{
    // 最低上下文吻合度，用于“原行已删除”等场景，避免绑到远处的同名行
    minContext?: number;
    // 只接受文本完全一致的行，不做相似度匹配（删除场景使用）
    exactOnly?: boolean;
    // 任意距离的精确匹配都要求上下文达标，不做近距离豁免
    strictContext?: boolean;
    // 跳过“原位高度相似就直接保留”的快捷判断
    skipHint?: boolean;
}

export function normalizeLine(text: string): string
{
    return text.trim().replace(/\s+/g, ' ');
}

export function splitLines(text: string): string[]
{
    return text.split(/\r?\n/).map(normalizeLine);
}

export function captureFingerprint(lines: string[], line: number): Fingerprint
{
    return {
        anchor: lines[line] ?? '',
        before: collectContext(lines, line, -1),
        after: collectContext(lines, line, 1)
    };
}

function collectContext(lines: string[], line: number, direction: -1 | 1): string[]
{
    const context: string[] = [];
    for (let step = 1; step <= CONTEXT_RADIUS; step++)
    {
        const index = line + step * direction;
        if (index < 0 || index >= lines.length)
        {
            break;
        }
        context.push(lines[index]);
    }
    return context;
}

// 在规范化后的行数组中为记录寻找最佳位置：
// 1. 附近窗口内文本完全一致的行（最可信）
// 2. 全文件文本完全一致的行（例如整块被移动）
// 3. 局部模糊匹配（改名、局部改写）
// 4. 全局严格模糊匹配
// 5. 上下文救援（锚定行被整行替换，但上下代码没动）
// 都不满足时返回 null，交由调用方决定保留原位还是标记未定位。
export function locateAnnotation(lines: string[], record: AnnotationRecord, options?: LocateOptions): LocateResult | null
{
    if (lines.length === 0)
    {
        return null;
    }
    const hint = Math.min(Math.max(record.line, 0), lines.length - 1);
    const minContext = options?.minContext ?? 0;
    const exactOnly = options?.exactOnly === true;
    const strictContext = options?.strictContext === true;

    const key = record.anchor;
    if (key.length === 0)
    {
        return locateBlankLine(lines, record, hint, minContext);
    }

    // 0. 原位仍高度相似：说明就是这一行被局部改写，直接保留，避免被同名行带偏
    if (!options?.skipHint && similarity(lines[hint], key) >= HINT_MIN_SIMILARITY)
    {
        return { line: hint, exact: lines[hint] === key };
    }

    // 1. 附近窗口内的文本完全一致（行号平移、上方插入等最常见情况）
    const nearDistance = strictContext ? -1 : LOCAL_EXACT_NEAR_DISTANCE;
    const gateContext = strictContext ? minContext : LOCAL_EXACT_MIN_CONTEXT;
    const localExact = findExact(
        lines, key, record, hint,
        hint - LOCAL_EXACT_WINDOW, hint + LOCAL_EXACT_WINDOW,
        minContext, nearDistance, gateContext
    );
    if (localExact >= 0)
    {
        return { line: localExact, exact: true };
    }

    // 删除场景：只允许文本完全一致且上下文吻合的匹配，不做模糊猜测
    if (exactOnly)
    {
        const globalExact = findExact(lines, key, record, hint, 0, lines.length - 1, minContext, Infinity, 0);
        return globalExact >= 0 ? { line: globalExact, exact: true } : null;
    }

    // 2. 锚定行被整行改写、但上下文完好：按上下文归位
    const rescued = findContextCandidate(lines, record, hint);
    if (rescued >= 0)
    {
        return { line: rescued, exact: lines[rescued] === key };
    }

    // 3. 局部模糊匹配（改名、局部改写）
    const local = findCandidate(
        lines, key, record, hint,
        hint - LOCAL_WINDOW, hint + LOCAL_WINDOW,
        LOCAL_MIN_LINE_SIMILARITY, LOCAL_MIN_SCORE, minContext
    );
    if (local >= 0)
    {
        return { line: local, exact: lines[local] === key };
    }

    // 4. 全文件文本完全一致（整块被移动）
    const globalExact = findExact(lines, key, record, hint, 0, lines.length - 1, minContext, Infinity, 0);
    if (globalExact >= 0)
    {
        return { line: globalExact, exact: true };
    }

    // 5. 全局严格模糊匹配
    const global = findCandidate(
        lines, key, record, hint,
        0, lines.length - 1,
        GLOBAL_MIN_LINE_SIMILARITY, GLOBAL_MIN_SCORE, Math.max(minContext, GLOBAL_MIN_CONTEXT)
    );
    if (global >= 0)
    {
        return { line: global, exact: lines[global] === key };
    }

    return null;
}

function findExact(
    lines: string[],
    key: string,
    record: AnnotationRecord,
    hint: number,
    from: number,
    to: number,
    minContext: number,
    nearDistance: number,
    gateContext: number
): number
{
    const start = Math.max(0, from);
    const end = Math.min(lines.length - 1, to);
    let bestLine = -1;
    let bestScore = -Infinity;
    for (let index = start; index <= end; index++)
    {
        if (lines[index] !== key)
        {
            continue;
        }
        const distance = Math.abs(index - hint);
        const context = measureContext(lines, index, record).total;
        if (context < minContext)
        {
            continue;
        }
        if (distance > nearDistance && gateContext > 0 && context < gateContext)
        {
            continue;
        }
        // 距离优先：同一行文本出现多次时，取离原位最近的一处
        const score = proximityScore(index, hint) * 0.65 + context * 0.35;
        if (score > bestScore)
        {
            bestScore = score;
            bestLine = index;
        }
    }
    return bestLine;
}

function findCandidate(
    lines: string[],
    key: string,
    record: AnnotationRecord,
    hint: number,
    from: number,
    to: number,
    minLineSimilarity: number,
    minScore: number,
    minContext: number
): number
{
    const start = Math.max(0, from);
    const end = Math.min(lines.length - 1, to);
    let bestLine = -1;
    let bestScore = -Infinity;
    for (let index = start; index <= end; index++)
    {
        const lineSimilarity = similarity(lines[index], key);
        if (lineSimilarity < minLineSimilarity)
        {
            continue;
        }
        const context = measureContext(lines, index, record).total;
        if (context < minContext)
        {
            continue;
        }
        const score = lineSimilarity * 0.5 + context * 0.3 + proximityScore(index, hint) * 0.2;
        if (score > bestScore)
        {
            bestScore = score;
            bestLine = index;
        }
    }
    return bestScore >= minScore ? bestLine : -1;
}

// 上下文救援要求锚定行上方和下方都保持吻合，避免把“删了一行”误判成“换了一行”
function findContextCandidate(lines: string[], record: AnnotationRecord, hint: number): number
{
    const start = Math.max(0, hint - CONTEXT_RESCUE_WINDOW);
    const end = Math.min(lines.length - 1, hint + CONTEXT_RESCUE_WINDOW);
    let bestLine = -1;
    let bestTotal = CONTEXT_RESCUE_MIN_TOTAL;
    for (let index = start; index <= end; index++)
    {
        const parts = measureContext(lines, index, record);
        if (parts.before >= 0 && parts.before < CONTEXT_RESCUE_MIN_SIDE)
        {
            continue;
        }
        if (parts.after >= 0 && parts.after < CONTEXT_RESCUE_MIN_SIDE)
        {
            continue;
        }
        if (parts.total > bestTotal)
        {
            bestTotal = parts.total;
            bestLine = index;
        }
    }
    return bestLine;
}

// 空白行没有文本指纹：默认取最近的空白行；要求上下文时按上下文筛选
function locateBlankLine(lines: string[], record: AnnotationRecord, hint: number, minContext: number): LocateResult | null
{
    let bestLine = -1;
    let bestScore = -Infinity;
    for (let index = 0; index < lines.length; index++)
    {
        if (lines[index].length !== 0)
        {
            continue;
        }
        const context = minContext > 0 ? measureContext(lines, index, record).total : 0;
        if (context < minContext)
        {
            continue;
        }
        const score = proximityScore(index, hint) + context * 2;
        if (score > bestScore)
        {
            bestScore = score;
            bestLine = index;
        }
    }
    return bestLine >= 0 ? { line: bestLine, exact: true } : null;
}

interface ContextParts
{
    // 上下各自吻合度，-1 表示该侧没有可比较的非空行
    before: number;
    after: number;
    total: number;
}

function measureContext(lines: string[], index: number, record: AnnotationRecord): ContextParts
{
    let beforeTotal = 0;
    let beforeMatched = 0;
    let afterTotal = 0;
    let afterMatched = 0;

    for (let step = 0; step < record.before.length; step++)
    {
        if (record.before[step].length === 0)
        {
            continue;
        }
        beforeTotal++;
        if (lines[index - (step + 1)] === record.before[step])
        {
            beforeMatched++;
        }
    }
    for (let step = 0; step < record.after.length; step++)
    {
        if (record.after[step].length === 0)
        {
            continue;
        }
        afterTotal++;
        if (lines[index + step + 1] === record.after[step])
        {
            afterMatched++;
        }
    }

    const totalCount = beforeTotal + afterTotal;
    return {
        before: beforeTotal === 0 ? -1 : beforeMatched / beforeTotal,
        after: afterTotal === 0 ? -1 : afterMatched / afterTotal,
        total: totalCount === 0 ? 0.5 : (beforeMatched + afterMatched) / totalCount
    };
}

// 距离原位置的远近，越近越可信
function proximityScore(index: number, hint: number): number
{
    return 1 / (1 + Math.abs(index - hint) / 10);
}

// 基于字符二元组的 Dice 相似度
export function similarity(a: string, b: string): number
{
    if (a === b)
    {
        return 1;
    }
    if (a.length < 2 || b.length < 2)
    {
        return 0;
    }
    const bigrams = new Map<string, number>();
    for (let index = 0; index < a.length - 1; index++)
    {
        const gram = a.slice(index, index + 2);
        bigrams.set(gram, (bigrams.get(gram) ?? 0) + 1);
    }
    let intersection = 0;
    for (let index = 0; index < b.length - 1; index++)
    {
        const gram = b.slice(index, index + 2);
        const count = bigrams.get(gram) ?? 0;
        if (count > 0)
        {
            intersection++;
            bigrams.set(gram, count - 1);
        }
    }
    return (2 * intersection) / (a.length + b.length - 2);
}
