# Comic Reader

> English version: [README.en.md](README.en.md)

自托管的漫画与小说阅读服务器。一个容器跑起来，浏览器、手机、平板都能读。

- 本地库：扫描 PDF / CBZ / CBR / EPUB，自动生成封面，记录阅读进度
- 加密 PDF：支持自动解密，口令在管理后台或环境变量配置
- EPUB 阅读器：目录、排版设置、批注与高亮、AI 章节总结（见 [ANNOTATIONS.md](ANNOTATIONS.md)）
- 多用户：账号登录、书架、收藏、继续阅读、阅读排行
- 可插拔在线源：搜索 / 在线阅读 / 下载入库，默认关闭（见 [ONLINE_SOURCES.md](ONLINE_SOURCES.md)）
- AstrBot 联动（可选）
- Android 客户端：Flutter 原生客户端（见 [client/README.md](client/README.md)），共享同一套鉴权 API 与 Wenku8 动效体验

## 快速开始

镜像发布在 GHCR，支持 linux/amd64 与 linux/arm64，由 GitHub Actions 在推送 `main` 分支与 `v*` 标签时自动构建：

```bash
docker run -d --name comic-reader \
  -p 3000:3000 \
  -e TZ=Asia/Shanghai \
  -v /path/to/comics:/comics \
  -v comic-data:/app/data \
  ghcr.io/youjin-a-lihua/comic-reader:latest
```

或者用 docker compose：

```bash
git clone https://github.com/youjin-a-lihua/comic-reader.git
cd comic-reader
mkdir comics
docker compose up -d      # 改过源码后想立即生效，加 --build
```

打开 `http://<服务器IP>:3000`，首次登录会自动创建管理员账号（无公开自助注册接口；后续用户由管理员在后台添加）。局域网外访问建议配合 HTTPS 反向代理，并在改密后自动吊销全端旧 Token（普通退出登录仅清理当前设备会话）。

## 配置

| 变量 | 默认值 | 说明 |
|---|---|---|
| `PORT` | `3000` | 监听端口 |
| `COMICS_DIR` | `/comics` | 本地漫画根目录（挂载卷） |
| `DATA_DIR` | `/app/data` | 运行时数据目录（挂卷持久化） |
| `JWT_SECRET` | 空 | 留空则首次启动自动生成并写入 `DATA_DIR/.jwt-secret`；也可填 ≥32 字符固定串 |
| `ONLINE_SOURCE` | 空（默认关闭） | 启用的在线源；留空则不启用任何在线源。可设为单个（`jm`）、逗号分隔的多个自定义源，或 `all` 启用清单里全部（见 `lib/sources/sources.json`） |
| `NOVEL_DIR` | 空 | 小说目录绝对路径；不设则不显示「小说」库 |
| `DECRYPT_PASSWORD` | 空 | 加密 PDF 的打开密码。也可在管理后台填写（存进 `DATA_DIR/settings.json`，优先于本变量）。两处都为空则不解密。口令不会回传前端，审计日志中脱敏为 `***` |

## 文件权限

容器以 uid/gid 1000 运行，需要对漫画目录有读权限、对数据目录有写权限：

```bash
sudo chown -R 1000:1000 ./data        # 数据目录（compose 用命名卷时可跳过）
sudo chmod -R a+rX /path/to/comics    # 漫画目录
```

也可以用 `user: "uid:gid"`（compose）或 `docker run --user` 换运行身份。
权限不符的典型表现：封面生成报 `EACCES`、进度保存失败、日志出现 `Permission denied`。

## 健康检查

镜像内置 `HEALTHCHECK`，探测 `GET /healthz`（不鉴权、不扫盘）：

```bash
curl -s http://127.0.0.1:3000/healthz
# {"ok":true,"version":"1.7.3","uptime":12,"scanReady":true,"online":false}
```

## 升级与备份

```bash
docker compose pull && docker compose up -d
```

数据都在 `DATA_DIR`（`comic-data` 卷）里，格式向后兼容，升级前备份一下即可：

```bash
docker run --rm -v comic-data:/d -v $PWD:/b alpine tar czf /b/data.tgz -C /d .
```

## 在线源（可插拔）

内置 `jm` 作为示例源，**默认关闭**：不设置 `ONLINE_SOURCE` 时在线模块完全关闭，纯本地使用。

启用后，前端「在线」页提供源切换器，搜索会跨所有已启用源聚合。图片经服务端代理还原（含反乱序、防盗链处理），并带 SSRF 防护与缓存。

新增一个源只需两步：在 `lib/sources/` 下实现统一接口的文件，再到 `lib/sources/sources.json` 清单里加一项。接口定义与示例见 [ONLINE_SOURCES.md](ONLINE_SOURCES.md)。

## 目录结构

```
server.js              Express 服务入口
lib/
  sources/              在线源：jm.js 示例实现、sources.json 源清单、index.js 注册表
  online-image.js       图片代理（SSRF 防护、下载、缓存、解码派发）
  scanner / cbz / epub / decrypt / thumbnail ...
  progress / auth / settings / jsonstore ...
public/                前端（index.html / app.js / reader.js / vendor/pdfjs ...）
client/                Flutter Android 客户端（见 client/README.md）
```

## 开发

```bash
npm install
npm start            # 或 npm run dev（热重载）；默认 http://localhost:3000
```

需要 Node.js ≥ 20（`sharp` 走预编译二进制，无需本机编译）。

## 合规与免责声明

`jm` 在线源仅作为「可插拔在线源」的一个示例实现。

- 在线源的可用性依赖第三方站点，可能随时失效或变更；本项目不保证、不维护任何站点的可达性。
- 请遵守你所在国家或地区的法律法规，仅访问你有权访问的内容。
- 使用在线源产生的任何版权、合规责任由使用者自行承担。
- 在线功能默认关闭，不设置 `ONLINE_SOURCE` 即为纯本地使用。

## 开源许可

- **服务端与 Web 前端**（除 `client/` 外的所有文件及 Docker 镜像）：**MIT License**，详见根目录 [LICENSE](LICENSE)。
- **Flutter Android 客户端（`client/`）**：复用并改造自 [Wenku8_Flutter](https://github.com/mikufoxxx/Wenku8_Flutter) 的 UI 与动效层，遵循 **GNU General Public License（GPL-2.0 / GPL-3.0）**，详见 [client/LICENSE](client/LICENSE)、[client/GPL-3.0.txt](client/GPL-3.0.txt) 与 [client/NOTICE](client/NOTICE)。

## 更新记录

### 1.7.3（2026-12-20）

新增

- **Android 自托管应用内在线更新**：服务端新增 `/api/client/latest` 与 `/api/client/download/:filename`（读取 `DATA_DIR/apk/latest.json`，支持多 ABI 匹配、严格文件名白名单与鉴权）；客户端支持启动静默检测 + 「我的 → 检查客户端更新」手动检测、流式下载进度条、SHA-256 完整性校验与原生 `FileProvider` 一键唤起覆盖安装，并附一键发布脚本 `scripts/publish-apk.sh`
- **Web 端安卓客户端下载入口**：服务端托管 APK 时，Web 端「我的」页自动展示最新 Android 安装包下载按钮

### 1.7.2（2026-12-20）

重构与修复

- **Android 阅读器重构（对齐网页端）**：移除存在多页崩溃隐患的 `pdfx` 依赖，改为 Android 原生 `PdfRenderer` 单线程串行通道（每页渲染完毕立即释放，彻底根治第 2 页起 `PdfRendererException`）；PDF 与 CBZ/CBR 默认采用与网页端一致的**卷轴连续竖向滚动**并支持一键切换单页翻页、全屏沉浸悬浮控制栏与双指缩放
- **零囤积单本临时缓冲**：阅读缓冲仅保留当前正在阅读的 1 本临时文件（`reader_tmp/`），切书立即清扫上一本与旧版 `pdf/` 囤积目录，支持退出中止下载与原子重命名；弱化加载提示为轻量化顶部细条
- **Android 动效与交互优化**：详情页路由改为原地纸面微升淡入（保留边缘右滑跟手返回），彻底消除与封面飞入动画的左右打架；首页改为常驻页签栈（保留滚动位置与页码，切页不再二次重建 3D 书架）；补齐进度上报断网恢复重试、2.0x 大字号零溢出、EPUB 卷目禁用态、搜索清空取消防抖与登出/401 全量清缓存
- **Web 与 CI 修复**：修复 `.github/workflows/docker.yml` YAML 换行语法错误以恢复 GHCR 多标签自动构建与 `latest` 同步；补齐根目录 MIT [LICENSE](LICENSE) 与 `client/GPL-3.0.txt`；修复深滚动切页短暂露白与 EPUB 退出后的浏览器后退循环

### 1.7.1（2026-12-20）

修复与加固

- **发布与 CI 修复**：修正 `.gitignore` 未锚定 `data` 规则导致 `client/lib/data/` 漏提交的问题；修复 `.github/workflows/docker.yml` 多 tag manifest 合并仅推送首个标签的缺陷，补齐全部标签（含 `latest`）digest 一致性校验；`.dockerignore` 排除本地审计文档
- **Flutter 客户端核心修复**：修复 PDF 阅读器回翻/重试因复用已关闭页导致的 `PdfPageAlreadyClosedException`；重构进度追踪为 `_dirty` 串行队列并支持退出前同步落库与后台暂停计时；修复首页切页结束重挂载整页导致书架二次入场及排行模式重置；默认「按最新」改为按入库时间排序避免返回漂移；补齐 CBZ 重试与 401 登出、封面 `coverV` 缓存失效、PDF 按服务端隔离缓存与 isolate 解析、大字号防溢出、EPUB/在线页如实提示与 `allowBackup=false`
- **Web 与服务端修复**：延迟重型页网格清理至 400ms 斜切转场结束（深滚动切 Tab 自动降级直切），消除切页旧页露白；修复 404 封面在 `_wireCoverArrival` 中永久隐身与监听叠加；修复 EPUB 阅读中浏览器后退残留 `epubState`；`/api/search` 补齐 `type` 筛选；保存进度时 `totalPages: 0` 不再覆盖已有总页数
- **合规与卫生**：补齐 `client/LICENSE`（GPL-2.0）与 `client/NOTICE`；替换 `testdata/` 版权教材为轻量自制合成 PDF/EPUB 样本

### 1.7.0（2026-12-14）

新增

- **双主题与 Wenku8 档案动效（Web）**：提供「Wenku8 档案风」与「Apple 流体玻璃」双主题，支持 6 套莫奈主色板、3D 波浪书架、斜切平面切页（`ArchivePlaneTransition`）、三段式封面飞入详情页（`PaperCoverFlight`）、底部 `GlassDock` 与手势跟手返回
- **书库体验增强**：服务端三层系列归并、`为你推荐` / `正在阅读` / `收藏` 书架源、疑似重复检测面板（`duplicates.html`）、目录分页与页码直达、排行榜周榜/总榜状态同步
- **Flutter Android 客户端（`client/`）**：原生 PDF / CBZ 阅读器、3D 波浪书架、Wenku8 细节动效、排行榜与 6 套莫奈明暗主题

安全与修复

- **审计全面加固**：图片代理严格两层 Content-Type 白名单（拦截 SVG/HTML 危险类型）、前端 HTML 属性 XSS 转义、ZIP/Sharp 输入尺寸与数量上限校验、PDF 解密原子写入、JSON 存储指数退避落盘与全局错误映射
- **阅读器修复**：修复滚动/卷轴模式进度停滞问题、非 PDF 格式卷轴模式自动降级、EPUB 阅读器输入焦点键盘冲突修复
- **移动端适配**：优化 iOS/Android 流体玻璃网格布局与 3D 书架触控跟手度

### 1.6.0（2026-10-25）

安全

- 会话改为 **HttpOnly Cookie**（`SameSite=Strict`）：token 不再存 localStorage，也不再拼进图片 URL —— 注入脚本读不到，浏览器历史和代理日志里也不会留下凭据。接口仍接受 `Authorization: Bearer`，方便脚本调用
- 新增 **CSRF 防护**：所有非 GET 请求必须带 `X-Requested-With` 头
- 新增 **JWT 吊销**：用户记录带 `tokenVersion`，改密、重置密码、变更角色、删除账号都会让此前签发的 token 立即失效（原本签 30 天，改密后旧 token 仍可用）
- 新增安全响应头：`Content-Security-Policy`、`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`
- EPUB 章节响应单独加严格 CSP（`script-src 'none'`），直接打开章节 URL 也无法执行脚本；章节序号越界改返回 404
- 审计日志改为保留 5 代轮转（原本只留 1 份，每次轮转都覆盖更早的记录）
- `uncaughtException` 现在会先落盘再退出，交给容器重启策略重建，不再带伤运行
- 启动时检测同一 `DATA_DIR` 上的并发实例并告警（两个进程写同一批 JSON 会互相覆盖）

修复

- 登录页的会话预检与登录请求补齐 CSRF 头，修复登录后跳转失败
- 应用启动改为向服务端确认会话，不再依赖本地标记（否则会与登录页互相跳转）
- 移除 pdf.js 请求里的 `Bearer null`（会覆盖有效的 Cookie 并被判 401）
- 搜索、在线搜索、个人页、页面切换增加请求序号，旧回包不再覆盖新结果
- 阅读器翻页热区不再同时切换控制栏

### 1.5.1（2026-10-25）

安全

- AstrBot 接口的内网判断此前写反，`192.168.x`/`127.0.0.1`/`::1`/Docker 网段等全部放行；现改为与图片代理同一套「先解析 DNS 再逐地址校验」的实现，并覆盖十进制 IP、IPv4-mapped 等形态
- AstrBot 的配置、指令、会话、附件接口收紧为管理员可用（配置是全局的，此前任意登录用户可覆盖）
- 登录限流不再信任客户端可伪造的 `X-Forwarded-For`（需要时设 `TRUST_PROXY=1` 显式开启）
- `users.json` 损坏或不可读时拒绝登录，不再把管理员权限交给第一个登录的人
- 用户名限定为字母、数字与 `._-@`（1–64 字符），并同步约束首跑建号
- 批注只能由创建者修改或删除
- 错误日志不再打印带 token 的完整 URL；启动日志不再打印 JWT 前缀
- 在线源的搜索排序、漫画 ID、章节 ID 改为编码后拼接
- 图片代理：连接固定为通过校验的那个 IP（防 DNS 重绑定）；缓存增加字节上限与 TTL

修复

- CBR 页面此前按 UTF-8 文本读取，二进制的每一页都是坏图；现按 Buffer 提取
- 在线「加载更多」改为追加结果，不再用第 2 页替换第 1 页
- 书库网格回收视口上方内容后，向上滚动会重建网格，不再留下永久空白
- 在线下载入库后书库立即刷新，此前最多 10 分钟看不到新文件
- 下载历史的上限开始生效（`update()` 忽略返回值导致此前无上限增长）
- 管理后台用户列表的用户名改走属性转义

### 1.5.0（2026-10-23）

新增

- 阅读时预加载相邻页：CBZ/CBR 预取后两页图片，PDF 预渲染下一页；更改缩放或旋转屏幕后自动失效
- `GET /healthz` 健康检查端点，镜像内置 Docker `HEALTHCHECK`
- GitHub Actions 自动构建 amd64 / arm64 镜像并发布到 GHCR
- docker-compose 补充 `TZ`、`DECRYPT_PASSWORD`，默认引用已发布的镜像

修复

- 部分 EPUB 打开后目录为空白：OPF manifest 解析此前依赖属性书写顺序，现按属性名解析
- 「自动解密」开关关闭后看门狗仍在运行，现尊重该开关，且只处理新增或改动的文件
- 删除漫画后兜底目录中的封面文件未被删除，长期使用会积累孤儿文件
- PDF 分段下载在客户端中断后未释放文件句柄，长时间阅读可能耗尽文件描述符
- 返回书架后立即打开另一本书时，阅读器可能被上一次的退出收尾隐藏

变更

- Docker 基础镜像换为 node:22-alpine，镜像体积从约 1.3GB 降到约 305MB
- 镜像内置 bsdtar；系统没有 unrar 时 CBR 自动改用 bsdtar 解压（此前容器内没有 unrar，CBR 无法阅读）
- 依赖安装改用 `npm ci`，构建结果可复现
- 书库接口的封面检查、扫描去重与 ETag 调整：库无变化时客户端不再重复下载整个书目

### 1.4.7（2026-10-01）

- 文件在应用之外被删除或改名后，阅读进度与收藏不再丢失，界面标记为「文件已不存在」
- 管理后台新增失效记录面板；删除漫画前可查看影响范围

### 1.4.6（2026-10-01）

- 修复中文等非 ASCII 用户名登录后书架等页面为空的问题（用户名进入 ETag 前先做哈希）

### 1.4.5（2026-09-30）

- 界面图标由字符改为内联 SVG，共替换 100 处，不新增文件与依赖

### 1.4.4（2026-09-30）

- 清理 README 与代码注释中的冗余内容

### 1.4.3（2026-09-29）

- 设置接口不再返回明文口令；口令输入框改用密码框；审计日志脱敏；新增「清除口令」

### 1.4.2（2026-09-29）

- 移除内置的默认解密口令，改为管理后台或 `DECRYPT_PASSWORD` 提供

### 1.4.1（2026-09-29）

- 精简代码注释；补充英文文档

### 1.4.0（2026-09-24）

- EPUB 批注 / 高亮：选中文字后四色高亮或写批注，按书存储、跨设备同步
- AI 章节总结
- 修复：翻页热区遮挡正文、无标签的漫画不可见、小说库 PDF 类型误判、EPUB 目录前缀匹配

### 1.3.0（2026-09-21）

- 操作审计日志（仅管理员可见）；在线漫画下载清单与下载历史
- 加密 PDF 检测改为只读文件尾部，不再把整本书读入内存
- 修复 CBZ/CBR 无法阅读、封面串档、设置不落盘等问题；图片代理 SSRF 加固
