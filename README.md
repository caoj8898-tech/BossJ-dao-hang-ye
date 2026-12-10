<div align="center">
  <h1>Boss J 个人导航页</h1>
  <p>
    一个部署在 Cloudflare 上的轻量化导航页
    <br />
    <i>⚡ 轻松创建属于自己的导航主页</i>
  </p>
</div>

> 界面、布局、功能与上游 [lineagett/cf-workers-nav](https://github.com/lineagett/cf-workers-nav) 最新版一模一样，只做了简化：**部署步骤从 5 步减到 3 步，配置变量从 6 个减到 1 个**；另外加了一个上游没有的功能：**网页内修改登录密码**。前端除标题改名和修改密码入口外未动，后端只改了配置与密码相关的部分，其余与上游一致。cf-workers-nav 导出的备份文件可直接导入本站正常使用（已实测）。

## ✨ 主要特性

*   **⚡️ Serverless 架构**：完全运行在 Cloudflare Workers 上，单文件 `workers.js`。
*   **💾 KV 存储**：数据存储在 Cloudflare KV 中。
*   **🎨 主题换肤**：内置 9 款主题 + 无限扩展的 tweakcn 社区主题，支持管理员一键发布全局主题。
*   **🌗 深色模式**：手动开关 + 跟随设备系统设置，每个访客的偏好独立保存在本地。
*   **🖱️ 拖拽排序**：支持 PC 端鼠标拖拽和移动端长按拖拽来整理分类与卡片顺序。
*   **🔒 私密保护**：支持设置“私密链接”，仅在管理员登录后可见。
*   **📂 数据管理**：支持在线添加/编辑/删除链接，支持导入 Chrome / Edge 的 HTML 书签，支持 JSON 格式的数据导入/导出及自动备份。
*   **🔍 聚合搜索**：内置多款搜索引擎（Google, Bing, Baidu）及站内快捷搜索。
*   **📱 响应式设计**：卡片视图 / APP 视图两种布局自由切换，适配 PC 与移动端。
*   **📶 站点检测**：一键检测全部站点的存活与延迟。
*   **🔑 修改密码**：登录后在右上角设置 → 修改密码，不用去 Cloudflare 后台改环境变量。

## 🎨 主题换肤

入口：右上角「设置 → 主题皮肤」。**访客也能换肤**（仅对自己生效，保存在浏览器本地），**管理员**登录后切换主题会发布为**全局主题**，所有访客打开页面即是这套配色。

在弹窗底部的输入框粘贴 [tweakcn](https://tweakcn.com) 社区主题的 **ID 或完整链接**（`themes/xxx`），点击「应用」即可换肤。[更多主题 ↗](https://tweakcn.com/community)

![主题选择面板](images/theme-panel.webp)

## 界面预览

### 卡片视图
| default | claude |
|---|---|
| ![default](images/default.webp) | ![claude](images/claude.webp) |

### APP视图
| amethyst-haze | graphite |
|---|---|
| ![amethyst-haze](images/app_amethyst-haze.webp) | ![graphite](images/app_edit_graphite.webp) |

## 部署方式（3 步）

### 1. 创建 Worker

登录 [Cloudflare](https://www.cloudflare.com)，创建一个 Worker，把仓库里 `workers.js` 的代码完整粘贴进 Worker 编辑器，点击部署。

### 2. 创建并绑定 KV

新建一个名为 `CARD_ORDER` 的 KV 命名空间，然后在 Worker 的「设置 → 变量」中添加绑定：变量名称填 `CARD_ORDER`，绑定到上一步创建的 `CARD_ORDER` 命名空间。

### 3. 只填 1 个环境变量

在 Worker 的「设置 → 变量」中添加环境变量：

| 变量名 | 说明 |
|---|---|
| `ADMIN_PASSWORD` | 管理员登录密码，至少 **8 个字符** |

点「保存并部署」，完成。自定义域名在 Worker 的「设置 → 域和路由」中添加，或直接用 `*.workers.dev` 子域。

### 简化说明（相对上游）

| 上游要求 | Boss J 简化版 |
|---|---|
| `ADMIN_PASSWORD`（必填） | ✅ 保留，唯一必填项 |
| `JWT_SECRET`（必填，≥32 字符） | ❌ 不用填。由 `ADMIN_PASSWORD` 经 SHA-256 自动派生（64 位），登录 Token 照常签发与校验 |
| `DEFAULT_USER` / `ICON_API` / `PREFER_ICON_API` / `ALLOWED_ORIGINS`（可选） | ❌ 不用填。已写死为上游默认值：`testUser` / xinac 图标 API / 优先图标 API / 仅同源 |
| 密码修改（上游没有，改密码要去 Cloudflare 改环境变量） | ✅ 网页内修改：登录后右上角设置 → 修改密码 |

### 修改密码（网页内，不用改环境变量）

登录后点右上角设置 → **修改密码**，输入当前密码和新密码（至少 8 个字符），点确认修改。改完后自动退出登录，用新密码重新登录即可。

*   新密码以加盐 SHA-256 哈希存在 KV 里（键 `__admin_password_v1__`），不存明文。
*   改密码后之前签发的所有登录 Token 自动失效。
*   **忘掉新密码怎么办**：在 Cloudflare 后台把 `ADMIN_PASSWORD` 改成一个新密码，再去 KV 命名空间里删掉 `__admin_password_v1__` 这条记录，就能用环境变量里的密码登录了。

### 兼容性

*   **旧数据直接沿用**：数据键名仍是 `testUser`，绑定同一个 `CARD_ORDER` KV 就能看到原来的分类和链接。
*   **旧部署升级**：如果你原来的 Worker 还留着 `JWT_SECRET`，不用删，代码会继续沿用它，旧登录 Token 不失效；删掉它也没关系，会自动改用派生密钥（改后需重新登录一次）。
*   **改密码的影响**：`ADMIN_PASSWORD` 改了之后，之前签发的登录 Token 自动失效，需要重新登录；数据不受影响。

### 可选：用 Wrangler 部署

```bash
# 先把 wrangler.toml 里的 REPLACE_WITH_KV_ID 换成你的 KV 命名空间 ID
npx wrangler deploy
# 再在 Cloudflare 后台给这个 Worker 设置 ADMIN_PASSWORD 环境变量
```

## 🙏 致谢

原项目 **[lineagett/cf-workers-nav](https://github.com/lineagett/cf-workers-nav)**；特别感谢 **[Cloudflare](https://www.cloudflare.com/)**、**[Tailwind CSS](https://tailwindcss.com/)**、**[tweakcn](https://tweakcn.com/)**（主题库与社区主题）、**[hmhm2022](https://github.com/hmhm2022)**、**[xinac](https://api.xinac.net/)**。
