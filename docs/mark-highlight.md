# 正文写作组件速查：高亮与折叠

用于在文章/系列正文中给**关键问题、结论**加背景色强调，以及用**折叠块**收纳长代码与次要内容。

- 高亮样式位置：`assets/css/custom.css`（搜索 `article-key-question`）
- 折叠样式位置：`assets/css/custom.css`（搜索 `details:not(.toc)`）
- 作用范围：所有 `.post-content`（articles 文章页）和 `.kt-markdown`（series 系列页）容器内的正文
- 背景色按浅色/深色主题各配一套，切主题自动生效

## 基础用法

```html
<mark class="article-key-question">**当 kubelet 请求 containerd 创建 Pod Sandbox 时，containerd 是如何完成网络初始化的**？</mark>
```

内部可以继续用 `**加粗**`、行内代码等 Markdown 语法，颜色和背景自动继承。

## 预设颜色（9 种）

修饰类与基础类叠加使用：

```html
<mark class="article-key-question article-key-question--blue">蓝色强调</mark>
```

| 修饰类 | 颜色 | 浅色背景 | 深色背景 | 来源 |
| --- | --- | --- | --- | --- |
| （默认，不加类） | 紫 | `rgba(124,77,255,.1)` | `rgba(196,181,253,.16)` | 站内 accent 主色 |
| `--blue` | 蓝 | `rgba(2,132,199,.08)` | `rgba(125,211,252,.12)` | tag 配色 4n+2 |
| `--teal` | 青绿 | `rgba(13,148,136,.08)` | `rgba(94,234,212,.12)` | tag 配色 4n+3 |
| `--amber` | 琥珀 | `rgba(217,119,6,.09)` | `rgba(252,211,77,.14)` | tag 配色 4n+4 |
| `--green` | 绿 | `rgba(16,185,129,.08)` | `rgba(110,231,183,.12)` | success 色（ecfdf5 系） |
| `--rose` | 玫红 | `rgba(236,64,122,.08)` | `rgba(253,164,175,.12)` | 旧 perspective 卡 pink 系（d81b60） |
| `--indigo` | 靛蓝 | `rgba(99,102,241,.08)` | `rgba(165,180,252,.12)` | 旧 perspective 卡 indigo 系（5c6bc0） |
| `--slate` | 中性灰 | `rgba(71,85,105,.07)` | `rgba(203,213,225,.1)` | 弱强调/注释 |
| `--orange` | 橙 | `rgba(249,115,22,.08)` | `rgba(253,186,116,.12)` | 警示图标琥珀近亲 |

选色建议：一篇正文里强调块控制在 2–3 个以内；多篇高频出现时优先紫/蓝/青三色，琥珀和橙留给真正的警示语义（与 `{{< warning-icon >}}` 呼应）。

## 自定义颜色（内联变量）

不想加 CSS 时，用内联变量覆盖，排版属性（圆角、内边距、换行克隆）全部继承基类：

```html
<mark class="article-key-question" style="--kq-bg: rgba(217,119,6,.09);">自定义琥珀背景</mark>
```

- `--kq-bg`：背景色（推荐用带透明度的 rgba，浅色主题透明度 0.07–0.1，深色 0.12–0.16）

注意：内联 `style` 无法跟随主题切换，两个主题想都好看就直接用预设类。

**想给个别高亮单独指定文字颜色**：基类是 `color: inherit`（跟随正文），某处想要彩色文字时在内联 style 里加 `color` 即可：

```html
<mark class="article-key-question" style="color: #925300;">紫色文字的强调</mark>
```

## 新增预设色的步骤

1. 在 `assets/css/custom.css` 中复制一组现有预设（浅色 + `html[data-theme="dark"]` 深色共两条规则），改修饰类名和 `--kq-bg` 值。
2. 回到本文件表格登记：类名、颜色名、两组背景色值、来源。
3. `hugo --gc` 重新构建，检查 `public/css/custom.min.*.css` 中新类已编译。

## 折叠块（collapse shortcode）

正文里收纳长代码、次要展开内容用 `collapse`，与高亮 `<mark>` 同属正文强调体系。

- shortcode 定义：来自 PaperMod 主题（`layouts/_shortcodes/collapse.html`，经 Hugo Modules 引入），本项目未覆写
- 样式位置：`assets/css/custom.css` 中 `details:not(.toc)` 相关规则（搜索 `details:not(.toc)`）
- 作用范围：与 `<mark>` 相同，`.post-content` 和 `.kt-markdown` 容器内

### 基础用法

```markdown
{{</* collapse summary="折叠条标题" >}}
默认折叠的内容，支持 **Markdown**、代码块、表格。

```go
fmt.Println("inner code")
```
{{< /collapse */>}}
```

- `summary`：**必填**，折叠条的标题；缺失时 Hugo 构建会 `warnf` 提示。支持 Markdown（内部经 `markdownify` 渲染），可放行内代码如 `` summary="`setupPodNetwork` 的 defer 逻辑" ``
- 内容：完整走 Markdown 渲染，代码块、mermaid 图、表格均可

### 默认展开

加 `openByDefault=true` 参数（精确等于 `true` 才生效）：

```markdown
{{</* collapse summary="默认展开的说明" openByDefault=true >}}
内容直接可见，读者可点击收起
{{< /collapse */>}}
```

当前内容库尚未用过该参数，仅少量必须一进来就看到的内容再使用。

### 渲染结果与样式

shortcode 渲染为 `<p><details><summary>…</summary>…</details></p>`，样式由本项目的 `custom.css` 提供：

- 外观：14px 圆角卡片、`--code-border` 描边、`--collapse-bg` 背景（浅色 `#eef2f7` / 深色 `#25364b`），与代码块同色系
- 折叠条：胶囊形 summary，右侧 `+` / `−` 指示符随开合切换
- 展开后内容左右 12px、上下 8–12px 内边距
- `details:not(.toc)` 选择器刻意排除了目录（TOC 也用 `<details>` 实现），互不干扰

### 使用约定

- 典型场景：源码原文、完整日志、函数调用链等「证明材料」——正文给结论与讲解，折叠块存证据（现有用例见 `part-cri.md` 的 defer 源码、环境变量清单）
- summary 要写成「内容索引」而不是「点我展开」：如「function call」「插件进程拿到的环境变量与 stdin」
- 折叠块内部不要嵌套另一个折叠块，避免点击目标嵌套
- 篇幅：一个折叠块内的内容超过两屏时，考虑拆成多个按小节折叠

## 样式实现要点

- 背景色通过 CSS 变量 `--kq-bg` 下发，预设类和内联 style 只覆盖变量，不重复排版属性。
- 文字颜色为 `color: inherit`，跟随正文（随主题自动切换）；`<strong>` 等内联元素同样继承。个别高亮想用彩色文字时，在使用处内联 `style="color: …"` 覆盖。
- `box-decoration-break: clone`：跨行时每一行都有独立背景，不会断色。
- 仅正文容器内生效；首页 hero、卡片摘要等位置的裸 `<mark>` 不会被染色（刻意边界）。
