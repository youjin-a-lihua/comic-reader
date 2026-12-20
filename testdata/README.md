# testdata —— 部署验收样本

> English version: [README.en.md](README.en.md)

本目录提供两份轻量、无版权限制的自制合成样本，用于在部署 Comic Reader 后快速验证 PDF 与 EPUB 链路是否正常：

| 文件 | 说明 | 对应接口 |
|---|---|---|
| `sample-reader-test.pdf` | 3 页自制测试 PDF | `GET /api/comic/:id/file`（Range）、封面生成与进度保存 |
| `sample-reader-test.epub` | 2 章简体中文自制测试 EPUB | `GET /api/comic/:id/epub/toc`、`/epub/chapter/:index`、批注高亮 |

## 使用方式

1. 将上述样本复制到你的漫画库或小说库目录（如需测试大体积书籍或加密 PDF，请使用你自备的合法样本）。
2. 触发扫描后在前端打开，验证目录解析、翻页、批注与进度保存均正常工作。
