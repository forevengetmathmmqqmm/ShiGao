
---

# 拾稿｜部署流程

> 目标环境：阿里云 ECS（Ubuntu 22.04.5 LTS，2 GiB 内存 / 40 GiB 磁盘）
> 架构：Next.js 15 应用 + PostgreSQL 14 + pgvector，应用与数据库同机部署，走 `127.0.0.1` 连接。
> 数据库存放全部脑洞草稿（`ideas`）与按脑洞隔离的设定向量（`documents`），不再依赖 localStorage。

## 一、服务器环境准备

### 1. 清理无关进程（可选，内存紧张时）

若服务器上有常驻的浏览器自动化容器占用内存，先停止并关闭自启：

```bash
docker ps                          # 查看运行中的容器
docker stop chaoxing-cruise        # 停止容器
docker update --restart=no chaoxing-cruise   # 禁止开机自启
docker container prune -f          # 只删已停止容器，保留镜像
sudo journalctl --vacuum-size=100M
sudo apt clean && sudo apt autoremove -y
```

### 2. 安装 PostgreSQL 14 与编译依赖

```bash
sudo DEBIAN_FRONTEND=noninteractive apt install -y postgresql-14 postgresql-server-dev-14 build-essential git
sudo systemctl enable --now postgresql
pg_isready
```

### 3. 编译安装 pgvector

Ubuntu 22.04 的 apt 源没有 `postgresql-14-pgvector` 包，需源码编译：

```bash
git clone --branch v0.8.0 https://github.com/pgvector/pgvector.git /tmp/pgvector
cd /tmp/pgvector
make
sudo make install
```

> GitHub 慢可用镜像：`git clone --branch v0.8.0 https://gitee.com/mirrors/pgvector.git /tmp/pgvector`

### 4. 安装 Node.js 20

不要用 `apt install nodejs`（Ubuntu 22.04 自带 Node 12，Next.js 15 需要 ≥18.18）：

```bash
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo DEBIAN_FRONTEND=noninteractive apt install -y nodejs
node -v && npm -v
```

> NodeSource 下载慢可用清华镜像：
> ```bash
> curl -fsSL https://mirrors.tuna.tsinghua.edu.cn/nodejs-release/v20.18.1/node-v20.18.1-linux-x64.tar.xz -o /tmp/node.tar.xz
> sudo tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1
> ```

### 5. 建库并启用向量扩展

密码换成自己的强密码：

```bash
sudo -u postgres psql -c "CREATE USER shigao WITH PASSWORD '你的强密码';"
sudo -u postgres psql -c "CREATE DATABASE shigao OWNER shigao;"
sudo -u postgres psql -d shigao -c "CREATE EXTENSION IF NOT EXISTS vector;"
sudo -u postgres psql -d shigao -c "SELECT extname FROM pg_extension;"
```

> `ideas` / `documents` 表由应用首次访问数据库时自动幂等创建，无需手动执行建表 SQL。
> 嵌入模型为 `BAAI/bge-m3`（1024 维），与 `documents.embedding vector(1024)` 对应。

## 二、本地打包并上传

本地 Mac 构建好 `.next` 后只打包运行必需文件，**排除 `node_modules`**（Mac 是 darwin 版 SWC 二进制，Linux 上不能用，服务器需 `npm ci` 重装 Linux 版依赖）：

```bash
cd /Users/admin/Documents/lc-file/project/ShiGao
npm ci && npm run build
tar -czf /tmp/shigao.tar.gz \
  .next package.json package-lock.json next.config.mjs tsconfig.json \
  postcss.config.mjs next-env.d.ts .env.local
```

上传前先确保服务器目标目录存在：

```bash
# 服务器上
sudo mkdir -p /var/www/shigao
```

```bash
# 本地 Mac
scp /tmp/shigao.tar.gz root@服务器公网IP:/var/www/
```

## 三、服务器解压、配置、启动

```bash
cd /var/www/shigao
sudo tar -xzf /var/www/shigao.tar.gz

# 追加数据库连接串（保留 .env.local 中原有的模型密钥）
echo "DATABASE_URL=postgresql://shigao:你的强密码@127.0.0.1:5432/shigao" | sudo tee -a .env.local

npm ci
sudo npm install -g pm2
pm2 start npm --name shigao -- start
pm2 save && pm2 startup
```

> 若 `pm2 startup` 提示一条 `sudo env PATH=... pm2 startup systemd -u root --hp /root`，照着执行一次以设置开机自启。
> `npm ci` 若因网络慢，可加 `--registry=https://registry.npmmirror.com`。
> `EBADENGINE`（@langchain/openai 建议 Node ≥22）只是警告，Node 20 可正常运行。

## 四、验证与放行

```bash
curl http://127.0.0.1:3000/api/ideas
```

返回 `{"drafts":[...]}` 即数据库连通、应用正常。再在阿里云安全组入方向放行 TCP `3000`（来源 `0.0.0.0/0`），浏览器访问：

- 创作助手：`http://服务器公网IP:3000`
- 脑洞集锦：`http://服务器公网IP:3000/ideas`

首次打开页面会自动建表；若浏览器留有旧版 localStorage 脑洞，也会自动迁移进数据库。

## 五、数据库可视化与本地调试（SSH 隧道）

PostgreSQL 只监听 `127.0.0.1`，不开放公网 5432，用 SSH 隧道连接最安全。

Navicat 新建连接选 **PostgreSQL**：

「常规」选项卡：
| 字段 | 值 |
|---|---|
| 连接名称 | 拾稿 |
| 主机 | `localhost` |
| 端口 | `5432` |
| 初始数据库 | `shigao` |
| 用户名 | `shigao` |
| 密码 | 数据库 shigao 用户的密码 |

「SSH」选项卡：勾选「使用 SSH 隧道」
| 字段 | 值 |
|---|---|
| 主机 | 服务器公网 IP |
| 端口 | `22` |
| 用户名 | `root` |
| 认证方式 | 密码 |
| 密码 | 服务器 root 登录密码 |

点「测试连接」成功后保存，即可查看 `ideas`、`documents` 两张表。

命令行查看（服务器上）：

```bash
sudo -u postgres psql -d shigao -c "SELECT id, title, phase, updated_at FROM ideas ORDER BY updated_at DESC;"
sudo -u postgres psql -d shigao -c "SELECT idea_id, count(*) FROM documents GROUP BY idea_id;"
```

### 本地调试连接服务器数据库（SSH 隧道）

本地 `npm run dev` 时，应用通过 `.env.local` 的 `DATABASE_URL=postgresql://shigao:密码@127.0.0.1:5432/shigao` 连库。要让本地接口直接读写服务器数据库，用 SSH 隧道把本地 `5432` 转发到服务器的 `127.0.0.1:5432`，`DATABASE_URL` 无需修改。

1. 配置 SSH 别名与免密（一次性，在本地 Mac 执行）：

```bash
# ~/.ssh/config
Host shigao-pg
  HostName 121.196.108.66
  User root
  ServerAliveInterval 60
  ServerAliveCountMax 3
  ExitOnForwardFailure yes
```

```bash
chmod 600 ~/.ssh/config
ssh-copy-id -i ~/.ssh/id_ed25519.pub root@121.196.108.66   # 输入一次服务器 root 密码
ssh shigao-pg 'echo SSH_OK; pg_isready -h 127.0.0.1 -p 5432'  # 验证免密与数据库
```

2. `package.json` 的 `dev` 脚本已集成隧道，一条命令同时拉起隧道与 Next.js 服务，按 `Ctrl+C` 时通过 `trap` 自动关闭隧道：

```json
"dev": "bash -c 'ssh -N -L 5432:127.0.0.1:5432 shigao-pg & TUNNEL_PID=$!; trap \"kill $TUNNEL_PID 2>/dev/null\" EXIT; next dev'"
```

单独开隧道（不跑 dev 时，如本地联调）：

```bash
ssh -N -L 5432:127.0.0.1:5432 shigao-pg
```

启动后 `curl http://127.0.0.1:3000/api/ideas` 返回 `{"drafts":[...]}` 即连通，页面点「重试加载」。

> 后台 `ssh` 拿不到密码输入终端，必须先配免密，否则隧道会认证失败退出、页面报「数据库连接失败」。
> Navicat 的 SSH 隧道只服务于 Navicat 自身（随机高位端口），不能给本地应用复用；需单独开上述隧道。
> 本地调试直连的是生产库，读写/自动迁移/删除都会直接作用在线上数据，建议仅在需要联调线上数据时使用，平时用本地独立 PostgreSQL 更安全。

## 六、后续代码更新

改动代码后，只需本地重新构建、重传 `.next`、重启服务，无需重装依赖：

```bash
# 本地 Mac
npm run build
tar -czf /tmp/shigao.tar.gz \
  .next package.json package-lock.json next.config.mjs tsconfig.json \
  postcss.config.mjs next-env.d.ts .env.local
scp /tmp/shigao.tar.gz root@服务器公网IP:/var/www/

# 服务器
cd /var/www/shigao && sudo tar -xzf /var/www/shigao.tar.gz
pm2 restart shigao
```

## 常用运维命令

```bash
pm2 status                 # 查看进程状态
pm2 logs shigao --lines 30 # 查看运行日志
pm2 restart shigao         # 重启
curl http://127.0.0.1:3000/api/ideas  # 检查数据库连通
```

---

# 项目结构说明

「拾稿」是一个基于 Next.js 15（App Router）+ TypeScript + Tailwind CSS v4 的小说创作引导助手：输入脑洞后由大模型直接扩展为一套完整的世界观 Markdown 文档，支持对话调整、手动编辑、完全否定重生成与 .md 文档下载；确认世界观后再通过人物/核心冲突访谈落地大纲与章节指引，并通过「脑洞集锦」管理所有历史脑洞。数据统一存于 PostgreSQL（含 pgvector 向量检索），LLM 调用基于 LangChain。

## 顶层目录

```
ShiGao/
├── src/                 # 应用源代码（见下文）
├── android/             # 无关的 Android 相关目录（打包时排除）
├── chroma_story/        # 早期的设定样本文件（story-setting.json）
├── markdown.md          # 本文档（脑洞 + 部署流程 + 结构说明）
├── .env.local           # 环境变量：模型密钥、嵌入配置、DATABASE_URL（不入库）
├── package.json         # 依赖与脚本：dev / build / start / typecheck
├── next.config.mjs      # @ 别名指向 src，项目根目录追踪
├── tsconfig.json        # TypeScript 配置，@/* → ./src/*
├── postcss.config.mjs   # Tailwind v4 PostCSS 插件
└── next-env.d.ts        # Next.js 类型声明
```

## src 目录树

```
src/
├── app/                         # Next.js 路由（页面 + API）
│   ├── layout.tsx               # 根布局：中文 lang、全局元信息与 globals.css
│   ├── page.tsx                 # 首页，直接渲染 story 页面
│   ├── globals.css              # 引入 Tailwind CSS v4
│   ├── story/page.tsx           # 创作助手主界面（仅 UI 渲染，逻辑在 useStoryChat）
│   ├── ideas/page.tsx           # 脑洞集锦：切换脑洞查看聊天记录与写作记录
│   └── api/
│       ├── ideas/route.ts       # 脑洞 CRUD：GET 列表 / POST 新建或导入 / PATCH 保存 / DELETE 删除
│       ├── models/route.ts      # 返回已配置密钥的模型列表
│       └── story/
│           ├── chat/route.ts             # 世界观生成/调整/否定重生成 + 后续阶段访谈（流式返回）
│           ├── worldview-md/route.ts     # 按 ideaId 返回世界观 Markdown 文档（inline 查看 / download=1 下载）
│           ├── generate-outline/route.ts # 按 ideaId 生成带理由的大纲
│           └── generate-chapter/route.ts # 按 ideaId 生成章节指导
│
├── hooks/
│   └── useStoryChat.ts          # 创作页请求编排：流式消费、加载/冷却/重试、世界观与访谈/生成动作
│
├── components/                  # 可复用的展示组件（两页面共用）
│   ├── ChatBubble.tsx           # 单条对话气泡（支持删除按钮、流式样式、紧凑回看样式）
│   ├── MarkdownDoc.tsx          # 世界观 Markdown 文档：预览/编辑/复制/下载 .md
│   └── WritingSections.tsx      # 写作记录分区卡片 + 一键复制全部
│
├── store/
│   └── storyStore.ts            # Zustand 全局状态：当前草稿/脑洞列表、串行保存队列、旧数据迁移
│
├── lib/                         # 服务端与共享逻辑
│   ├── db.ts                    # pg 连接池（懒加载单例）+ 幂等建表 + 事务封装
│   ├── idea-repo.ts             # 脑洞仓库：ideas 表增删改查、RAG 指纹读写
│   ├── story-schema.ts          # Zod Schema：BookDraft、Phase、Character、OutlineNode、ChapterGuide
│   ├── story-format.ts          # 共享展示格式化：阶段文案、大纲/章节指引转文本、写作分区与统计
│   ├── story-prompt.ts          # 四类提示词模板：start / interview / outline / chapterGuide
│   ├── story-rag.ts             # pgvector 向量入库与按 idea_id 隔离的语义召回
│   ├── model-catalog.ts         # 模型目录（前后端共用，不含密钥）
│   ├── model-registry.ts        # 服务端模型解析与 ChatOpenAI 实例创建
│   ├── llm-guard.ts             # 统一 LLM 入口：串行节流、限流重试、备用模型降级
│   ├── llm-stream.ts            # LangChain 流式块 → UTF-8 纯文本 ReadableStream
│   ├── structured-llm.ts        # 结构化生成：提取 JSON + Zod 校验
│   └── api-error.ts             # 统一错误分类（限流/Zod/5xx）与响应格式
│
└── global.d.ts                  # 全局类型声明
```

## 核心数据流

1. **创作流程**：`IDEA_INPUT`（输入脑洞）→ `WORLD_BUILD`（大模型直接扩展生成完整世界观 Markdown 文档，可对话调整、手动编辑、完全否定重生成，确认后推进）→ `CHARACTER`（人物）→ `CONFLICT`（核心冲突）→ `OUTLINE`（大纲）→ `CHAPTER_GUIDE`（章节指引）。阶段定义在 `story-schema.ts` 的 `PhaseEnum`，界面文案在 `story-format.ts`。世界观全文存于 `BookDraft.worldviewMd`，`/api/story/worldview-md?ideaId=...` 可直接打开或下载 `.md` 文档。
2. **数据权威源**：PostgreSQL 的 `ideas` 表以 `draft_json`（JSONB）存整份 `BookDraft`；前端 `storyStore.ts` 通过串行保存队列把每次草稿变更 `PATCH /api/ideas` 落库，并保留 `selectedModelId` / `activeId` 等偏好在 localStorage。首次打开页面时自动把旧版 localStorage 脑洞迁入数据库。
3. **RAG 向量**：`story-rag.ts` 将草稿中的设定字段（脑洞、世界观 Markdown 文档、人物、冲突、伏笔）切分、用 `BAAI/bge-m3` 向量化后存入 `documents` 表，严格按 `idea_id` 隔离；指纹存于 `ideas.rag_fingerprint`，设定未变则跳过重复嵌入。否定世界观或调整文档后指纹变化会自动重建向量。后续阶段访谈接口召回同脑洞最相关的设定片段注入提示词，仅作上下文增强，不代写正文。
4. **模型调用**：所有 LLM 请求经 `guardedLlm` 串行排队、最小间隔节流、限流指数退避重试，主模型持续失败时降级到备用模型；密钥从 `.env.local` 读取，`/api/models` 只返回已配置密钥的模型。

## 数据库表

| 表 | 字段 | 用途 |
|---|---|---|
| `ideas` | `id`, `title`, `phase`, `draft_json`(jsonb), `rag_fingerprint`, `created_at`, `updated_at` | 一个脑洞一条记录，存完整草稿 |
| `documents` | `id`, `idea_id`(外键 CASCADE), `chunk_index`, `page_content`, `embedding`(vector(1024)) | 按脑洞隔离的设定向量片段 |

## 扩展指引

- **加模型**：在 `model-catalog.ts` 增加一项，并在 `.env.local` 配置对应 `apiKeyEnv`；`/api/models` 与模型切换控件自动生效。
- **改提示词**：编辑 `story-prompt.ts` 的模板（`worldviewPrompt` / `worldviewAdjustPrompt` / `interviewPrompt` / `outlinePrompt` / `chapterGuidePrompt`），注意占位符与调用方 `format()` 参数保持一致。
- **加页面**：在 `app/` 下新建路由目录并放 `page.tsx`；页面通过 `useStoryStore()` 读写脑洞，记得在 `useEffect` 中调用 `hydrate()` 加载服务端数据。复杂的请求/交互逻辑抽到 `hooks/`，可复用的展示 UI 抽到 `components/`，让 `app/` 下的路由文件保持为薄入口。
