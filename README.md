# Context Usage（`acme.context-usage`）

一个给 **Pi Roam** 用的上下文用量仪表盘插件：在会话侧边打开 **Context（上下文）** 面板，实时看到模型上下文窗口的占用、上下文由什么组成、随时间的变化，以及导致上下文变化的事件；聊天输入框底栏还会显示一个 `上下文 32%` 的小标签，`Cmd/Ctrl+K` 里还有 **上下文用量** 命令（搜 `/context` 也能找到）。

> Pi Roam 插件是「源码即产物」：没有构建步骤，`plugin.json` + `plugin.ts` + 各 facet 源文件就是一个完整插件。Pi Roam 负责加载它，不需要（也不是）用 `npm install` 把插件装进 Pi。

---

## 功能

### 入口

- **输入框底栏标签**：显示当前上下文占用百分比（如 `上下文 32%`），点击打开 Context 面板；没有侧边区域时改为在命令菜单里打开仪表盘。
- **会话侧边面板**：会话区域右上角「+」菜单 → **上下文**，固定在聊天旁边，边聊边看，数据实时跟随会话更新。
- **命令面板**：`Cmd/Ctrl+K` → **上下文用量**，搜索词 `/context`。

### 四个卡片

1. **概览**
   - 128px SVG 环形图：按组成类别着色的圆弧（系统提示词 / Skills 注入 / 工具定义 / MCP 工具 / 用户消息 / 助手回答 / 思考 / 工具调用 / 工具结果 / 图片），中心显示占用百分比与 `已用 / 窗口`。悬停弧段、图例、分类行会**跨卡片联动高亮**。
   - 窗口占用进度条（随占用率变色：蓝 → 琥珀 → 红）与剩余 tokens。
   - 上次请求的统计格：Prompt、新增输入、缓存读、缓存写、输出、**缓存命中率（带迷你进度条）**。
   - 会话统计格：累计花费（美元）、累计 tokens、记录数、消息数、工具数、Skills 注入 tokens、MCP 工具 tokens、图片数、当前模型。
2. **组成**
   - 按真实占比着色的分段堆叠条 + 图例胶囊；点击分段/胶囊/分类行展开。
   - **列表视图**：每个分类一行（占比条、tokens、百分比、条目数），展开后看到每个条目（标题、来源徽标、tokens），再点开可看完整正文/schema，并带复制按钮。
     - 系统提示词：基础指令 + 每个 `section`（标 `section` / `section · updated`）。
     - **Skills 注入**：系统提示词里的 `skills` 段单独成一类（青色），标 `skills · section`。
     - 工具定义：按 `toolsAdded` / `toolsRemoved` 回放后生效的工具 schema，标 `tool schema · <插件命名空间>`。
     - **MCP 工具**：工具名中含 `mcp` 段（如 `pi__mcp__server__search`）的单独成一类（品红），标 `tool schema · MCP`。
     - 用户消息、助手回答、思考、工具调用、工具结果、图片各自成类；出错的工具结果标红。
   - **地图视图**：把条目按 tokens 大小排成 **矩形树图（squarified treemap）**，按类别着色，悬停放大，点击在下方展开内容。
   - 过滤框同时作用于列表和地图（匹配标题与正文）。
3. **变化（时间线）**
   - 每一条柱代表一次「实测请求」（该回答的 `usage` 报告的上下文大小），最后一根绿色「实时」柱是当前估算；可带窗口容量虚线。
   - 悬停柱子出 tooltip（步数 / tokens / 模型）；点击锁定该步：下面显示该步的 Prompt / 缓存读 / 缓存写 / 输出明细、**相对上一步的增量**，同时「组成」卡片切到那一步的上下文快照；点「实时」回到当前。
4. **事件**
   - 按时间倒序的上下文变化日志（不是聊天消息），带彩色徽章：
     | 徽章 | 类型 | 含义 |
     | --- | --- | --- |
     | ⇣ | 压缩（compaction） | 上下文被摘要压缩，显示估算回收的 tokens（负值） |
     | ↺ | 重置（reset） | 上下文被 head 标记重置，显示估算回收的 tokens |
     | ✎ | 提示词变更 | `pi.system` 记录改变了系统提示词：`tools +…` / `tools −…`、`sections: xxx updated` 等 |
     | ⇄ | 切换模型 | 前后两次回答的 `provider/model` 不同 |
     | ! | 请求异常 | 某次请求 `stopReason` 为 `error` / `aborted`，显示错误信息 |

### 数据口径

- 上下文大小镜像内置的 `conversation-figures` 算法：最新一次回答实测的 prompt，加上其后各条消息的估算；遇到 head 标记（压缩/重置）时从它保留的条目重新开始。
- 组成估算沿用 pi-ai 的字符估算：**3.5 字符 ≈ 1 token**，一张图片按 4800 字符算，四舍五入向上；停止原因为 `aborted` / `error` / `deferred` 的助手回答不计入上下文。
- 会话视图默认只带最新 50 条记录的窗口，面板打开时会用会话的 `entries` 方法向前翻页（每页 100 条，最多 10 页），直到当前生效的上下文完整（最新 head 标记保留的第一条，或会话开头）——这样系统提示词、工具定义、Skills 段和 MCP 工具才都能列出来。若到上限或被拒，概览会提示「只加载了最近 N 条记录…」。
- 这些都是**估算**，概览里同时显示 provider 实测值（`usage`）与 `pi.usage` 账本里的累计花费。

---

## 环境要求

- **Pi Roam** `^1.11.0`（作为 peerDependency 声明）。
  - `pi-roam plugin install` 会按这个范围校验并**拒绝**更旧的版本（例如 1.10.x 会报 `needs Pi Roam ^1.11.0`）。
  - 手动放置（方式 C）不做此校验：插件在 1.10.x 上可以加载，但未经完整验证，遇到问题请先升级 Pi Roam。
- 开发/测试时需要 **Node.js ≥ 26.15.1** 与 npm。
- 操作系统：Windows / macOS / Linux 均可（Pi Roam 的数据目录位置由 `pi-roam paths` 给出）。

---

## 安装到另一台电脑

Pi Roam 的插件来源有三种：**npm 包**、**git 仓库**、**本地文件夹**。命令行安装用 `pi-roam plugin install <source>`，或在 Pi 的 **Plugins（插件）** 页面点 **Add plugin** 填入同样的 source。装好后用 **Apply**（或 `pi-roam apply`）应用。

> 注意：不是把插件写进某个项目的 `package.json` 再 `npm install`。Pi Roam 自己管理插件来源；`npm install` 只在**开发这个插件仓库**时用来装 devDependencies（见下文「开发」）。

### 方式 A：直接从 GitHub 安装（无需发布 npm，推荐）

仓库地址：`https://github.com/mimadiule/pi-roam-context-usage`

```sh
# 1) 确保 Pi 正在运行（裸 `pi-roam` 在部分版本上不会自动后台启动，用 start）
pi-roam start

# 2) 安装 git 源（短写法）
pi-roam plugin install git:github.com/mimadiule/pi-roam-context-usage --yes

# 或完整 git URL
pi-roam plugin install https://github.com/mimadiule/pi-roam-context-usage.git --yes

# 3) 固定到某个版本（tag）
pi-roam plugin install git:github.com/mimadiule/pi-roam-context-usage@v0.4.0 --yes
```

- `--yes` 用于非交互终端（不加会先展示找到的插件并询问确认）。
- 也可以打开 Pi 的 **Plugins** 页面 → **Add plugin** → 填入 `git:github.com/mimadiule/pi-roam-context-usage`（或上面的完整 URL）→ 确认 → **Apply**。
- 多 Pi 场景可加 `--pi <name>` 指定某个 Pi；默认是 `default`。

### 方式 B：从 npm 安装（发布到 npm 之后）

如果这个包已经发布到 npm（例如 `acme-context-usage`，或你自己的 scope `@you/pi-roam-context-usage`）：

```sh
pi-roam plugin install npm:acme-context-usage --yes
# 固定版本
pi-roam plugin install npm:acme-context-usage@0.4.0 --yes
```

或在 **Add plugin** 里填 `npm:acme-context-usage`。

> **Windows 提示**：`pi-roam plugin install` 在 Windows 上可能失败（Pi Roam 的已知 Windows 待办）：
> - 若报 `tar: Cannot connect to C: resolve failed`，说明 PATH 里 Git 的 GNU tar 排在 `C:\Windows\System32` 的 bsdtar 前面，把 `C:\Windows\System32` 放到 PATH 最前面后重启 Pi；
> - 若报 `staging ... failed: EPERM ... symlink`，说明当前账户没有创建符号链接的权限（需开启 Windows 开发者模式或以管理员运行）。
>
> 两条都不满足时，用下面的「方式 C（手动放置）」：`npm pack acme-context-usage`，解压后把文件夹放到 `%USERPROFILE%\.config\pi\server\default\plugins\context-usage\`，再 `pi-roam apply`。

发布自己的一份（维护者）：

```sh
# 1) 把 package.json 的 name 改成你想发布的 npm 名（可加 scope），version 与 plugin.json 保持一致
# 2) 登录并发布
npm login
npm publish --access public
```

> Pi Roam 只从 npm 下载你的包本身；它声明的 peer 依赖（`@earendil-works/pi-roam`）由运行中的 Pi 提供，devDependencies 不会安装。固定 source 版本只固定你的包，依赖仍按其范围解析。

### 方式 C：本地文件夹（离线 / 内网）

1. 把仓库克隆或复制到本机，例如 `D:\plugins\pi-roam-context-usage`（文件夹里要有 `plugin.json`）。
2. 把文件夹放进 Pi 的插件根目录（**方案 1**，`Apply` 或重启后加载）：
   - 或全机器所有 Pi 共用（**Windows 推荐，实测可加载**）：`<config>/pi/plugins/context-usage/`，即
     - macOS / Linux：`~/.config/pi/plugins/context-usage/`
     - Windows：`C:\Users\<你>\.config\pi\plugins\context-usage\`
   - 或某个 Pi 自己的：`<config>/pi/server/<name>/plugins/<任意文件夹名>/`，默认 Pi 即：
     - macOS / Linux：`~/.config/pi/server/default/plugins/context-usage/`
     - Windows：`C:\Users\<你>\.config\pi\server\default\plugins\context-usage\`
   - 同名时 Pi 自己的副本优先。
   - 放好后执行 `pi-roam apply`（或在 Plugins 页面点 **Apply**）。
3. 或者不复制，直接作为文件夹来源安装：

   ```sh
   pi-roam plugin install D:\plugins\pi-roam-context-usage --yes
   ```

   之后修改源码时，pi-roam 会监视该文件夹，改动后在 Plugins 页面点 **Apply**（或 `pi-roam apply`）即可生效。

### 更新、查看、卸载

```sh
pi-roam plugin list                       # 已装插件及其来源、状态
pi-roam plugin sources                    # 所有插件来源与版本
pi-roam plugin update git:github.com/mimadiule/pi-roam-context-usage   # 更新这个来源
pi-roam plugin check-updates              # 检查所有来源是否有新版
pi-roam plugin remove git:github.com/mimadiule/pi-roam-context-usage   # 移除来源（插件停用，数据保留）
pi-roam plugin retry <source>             # 安装/链接失败时重试
```

也可以全程在 Pi 的 **Plugins** 页面操作（Add plugin / Apply / 开关 / 更新 / 移除）。

---

## 使用

1. 打开任意一个已有消息的会话。
2. 看输入框底栏的 `上下文 NN%` 标签，点击它；或点会话区域「+」菜单里的 **上下文**；或 `Cmd/Ctrl+K` 搜 **上下文用量** / `/context`。
3. 面板里：
   - 鼠标悬停环形图的弧段、图例胶囊或分类行 → 高亮对应类别，概览里显示该类的 tokens 与占比。
   - 在「组成」里点分类行展开条目，点条目看正文/schema（右上角/底部有复制按钮）；切「地图」看矩形树图。
   - 在「变化」里点柱子看那一步的上下文组成与用量明细；点「实时」返回。
   - 在「事件」里查看压缩、重置、提示词变更、切换模型、请求异常。

关闭面板：点侧边面板的关闭按钮，或将「上下文」从侧边移除。

---

## 开发

```sh
cd context-usage          # 或你克隆的仓库目录
npm install --ignore-scripts
npm run format            # Biome 格式化
npm run check             # tsc + Biome --error-on-warnings + pi-roam plugin check
npm test                  # 单元测试（node:test，14 条）
```

> `npm run check` 里的 `pi-roam plugin check` 在 Windows 上可能因创建符号链接 `EPERM` 失败（Pi Roam 已知的 Windows 待办）；`tsc` 与 Biome 可通过。本机改动同步到已装副本后 `pi__control__plugins__apply` / `pi-roam apply` 生效。

### 目录结构

| 文件 | 作用 |
| --- | --- |
| `plugin.json` | 插件清单：名称 `acme.context-usage`、版本、标题、描述（版本需与 `package.json` 一致） |
| `plugin.ts` | `plugin("acme.context-usage")` 名字工厂 |
| `contract.web.ts` | 页面契约：`ShowContextCommand`（Cmd+K 命令）与 `ContextPane`（会话侧边入口） |
| `web.tsx` | web facet：注册翻译、命令、`SessionParts` 侧边面板、`composerPart` 底栏标签 |
| `messages.ts` | 文案：en / de / zh-Hans |
| `context-figures.ts` | 镜像 Pi Roam 内置 `conversation-figures`：上下文占用估算与 `pi.usage` 账本读取 |
| `context-analysis.ts` | 纯函数：`analyzeContext`（提示词/工具/消息回放与分类、skills 与 MCP 拆分）、`timelineOf`、`eventsOf`、`treemapOf` |
| `context-view.tsx` | 页面组件：`ContextChip`、`ContextDashboard`（概览/组成/变化/事件）、`ContextPaneView` |
| `context-view.module.css` | 样式（CSS Modules，全部走 Elanor 语义 token，明暗主题自适应） |
| `test/figures.test.ts`、`test/analysis.test.ts` | 单元测试 |

### 发布新版本

1. 修改代码并跑通 `npm run check`、`npm test`。
2. 同步版本号：`package.json` 的 `version` 与 `plugin.json` 的 `version` 相同，并在 `CHANGELOG.md` 加 `## [<version>]` 小节。
3. 提交并打 tag：`git commit -am "vX.Y.Z" && git tag vX.Y.Z && git push --follow-tags`。
4. 需要 npm 分发时：`npm publish --access public`。

---

## 已知限制

- 面板展示的是**当前会话**的上下文，不含跨会话的 Context Insights 总览、子代理/舰队图。
- 组成与时间线实时柱是字符估算（3.5 字符/token、图片 4800 字符），与 provider 实测值可能有出入；实测值看概览。
- 会话很长且没有压缩/重置标记时，最多向前加载 10 页（1000 条）记录，超出会在概览提示。
- 尚无文件活动/命令执行统计、时间线缩放/拖拽。
- `pi.debug` 的 `SessionDebug` 未在公共契约导出，组成分析基于会话 `view` 里已加载的 `entry.model` 消息回放，而不是调试接口。

## License

MIT，见 [LICENSE](./LICENSE)。
