# Margin Notes

English | [简体中文](#简体中文)

## English

Display code annotations in the VS Code editor **without writing them into your source code**. Annotations are stored in a workspace configuration file and automatically follow the original code line after the code is edited by you or an AI assistant.

### Features

- Annotations are stored in `.vscode/annotations.json`, keeping source code clean
- Two display modes: trailing (default, at the end of the line) and above the code line
- Multi-line annotations edited in a popup panel
- Automatically relocates annotations after lines are inserted, deleted, moved or rewritten by AI; marks them as orphaned when no reliable match is found instead of binding incorrectly
- Orphaned annotations never disappear: in the editor they are still shown at the saved line with a warning-colored dashed border and `[Orphaned · Needs Fix]` text (or a warning CodeLens in above mode); in the sidebar they get a warning icon and prefix, so you can review and rebind them
- Sidebar annotation list: grouped by file or shown as a flat list, click to jump, right-click to edit / delete
- Activity bar badge: shows the total annotation count normally, or the orphaned count when orphaned annotations exist, and returns to the total once fixed
- Annotation color is customizable (default `#6a9955`): click the gear button in the annotation list title bar to open the color setting; the value is stored in your user settings, not in the project
- The first line of an annotation is used as its list label for quick lookup

### Usage

- Editor context menu or Command Palette: `Add Annotation to Current Line`, `Edit Annotation on Current Line`, `Delete Annotation on Current Line`
- When adding / editing, a multi-line editor panel opens; choose `Trailing (end of line)` or `Above the code line` at the bottom
    ![Add annotation](/resources/add.gif)
- Open the annotation list from the "Margin Notes" icon in the activity bar; the title bar button toggles grouping; click an item to jump.
    ![List](/resources/goto.gif)
- Edit / delete annotations directly from the annotation list.
    ![List](/resources/modify.gif)
- Orphaned annotations are visible in the sidebar; place the cursor on the correct line and run `Rebind Orphaned Annotation`

### Storage format

Annotations are stored in `.vscode/annotations.json` at the workspace root, containing the relative file path, line number, anchor line text, context fingerprint and annotation text. The file can be committed to version control with your project.

### Language

The UI language follows the VS Code display language automatically: Chinese (`zh-*`) shows Simplified Chinese, and all other languages show English.

### Known limitations

- VS Code does not allow extensions to insert virtual lines, so "above the code line" is rendered with CodeLens, which looks different from trailing ghost text
- When a large block of code is rewritten and cannot be matched, the annotation becomes orphaned and is still shown (with a warning) at the saved line, which may be inaccurate; place the cursor on the correct line and run `Rebind Orphaned Annotation`
- The activity bar badge can only show one number at a time, and its color is determined by the VS Code theme

### Development

```bash
npm install
npm run compile
```

Press `F5` in VS Code to launch the Extension Development Host. Package with `npx @vscode/vsce package --no-dependencies`.

### Repository

https://github.com/isLize/Margin-Notes

Author: isLize

---

## 简体中文

在 VS Code 编辑器中显示**不写入源码**的代码边注。注释保存在工作区配置文件里，代码被人工或 AI 修改后会自动跟随原代码行。

### 功能

- 注释存储在工作区 `.vscode/annotations.json`，源码保持干净
- 两种展示方式：行尾跟随（默认）、显示在代码上一行
- 支持多行注释，通过弹窗面板编辑
- 代码增删、整块移动、AI 改写后自动重新定位；无法可靠匹配时标记为「未定位」，不会错误绑定
- 未定位注释不会隐藏：编辑器中按保存行号保留显示（警告色虚线框与 `[未定位·需修复]` 文案，代码上一行模式使用警告 CodeLens），侧栏使用警告色图标与醒目标签前缀，便于确认后重新绑定
- 侧栏注释列表：按文件分组或全部显示，单击跳转，右键编辑 / 删除
- 活动栏图标角标：正常时显示注释总数，存在未定位注释时显示故障数量，修复后恢复总数
- 注释颜色可自定义（默认 `#6a9955`）：点击注释列表标题栏齿轮按钮打开颜色设置，配置保存在用户设置中，不写入项目目录
- 首行文本作为列表标签，便于快速查找

### 使用

- 编辑器右键或命令面板：`添加注释到当前行`、`编辑当前行注释`、`删除当前行注释`
- 添加 / 编辑时弹出多行编辑面板，底部可选择「行尾跟随」或「显示在代码上一行」
    ![添加注释](/resources/add.gif)
- 左侧活动栏的「Margin Notes」图标打开注释列表，标题栏按钮切换分组方式，单击跳转。
    ![列表](/resources/goto.gif)
- 注释列表中，快速选中 `修改/删除` 注释。
    ![列表](/resources/modify.gif)
- 未定位的注释可在侧栏查看，光标放到正确行后执行 `重新绑定未定位注释`

### 语言

界面语言自动跟随 VS Code 显示语言：中文环境（`zh-*`）显示中文，其余语言统一显示英文。

### 存储格式

注释保存在工作区根目录的 `.vscode/annotations.json`，包含文件相对路径、行号、锚定行文本、上下文指纹和注释内容。可以随项目提交到版本库。

### 已知限制

- VS Code 不支持扩展插入虚拟行，「显示在代码上一行」使用 CodeLens 渲染，视觉样式与行尾虚影不同
- 大段代码被整体重写且无法匹配时，注释会转为「未定位」，仍按保存行号显示并警示（位置可能不准确），需要把光标放到正确行后执行 `重新绑定未定位注释`
- 活动栏角标同一时间只能显示一个数字，且颜色由 VS Code 主题决定，扩展无法自定义

### 开发

```bash
npm install
npm run compile
```

在 VS Code 中按 `F5` 启动扩展开发宿主。打包使用 `npx @vscode/vsce package --no-dependencies`。

### 仓库

https://github.com/isLize/Margin-Notes

作者：isLize
