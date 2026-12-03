// Margin Notes 的数据结构，保存在 <工作区根目录>/.vscode/annotations.json

// 注释的展示方式：行尾跟随（默认）或显示在代码上一行
export type AnnotationDisplay = 'trailing' | 'above';

export interface AnnotationRecord
{
    id: string;
    // 相对工作区根目录的路径，统一使用 / 分隔
    filePath: string;
    // 0 基行号，随编辑实时更新
    line: number;
    // 锚定行的规范化文本，用于重新定位
    anchor: string;
    // 锚定行上方上下文（由近到远，已规范化）
    before: string[];
    // 锚定行下方上下文（由近到远，已规范化）
    after: string[];
    // 注释正文
    text: string;
    // 展示方式，缺省为 trailing（行尾跟随）
    display?: AnnotationDisplay;
    // 无法可靠定位时为 true，此时不在编辑器中渲染
    orphaned: boolean;
    createdAt: string;
    updatedAt: string;
}

export interface AnnotationFile
{
    version: number;
    annotations: AnnotationRecord[];
}
