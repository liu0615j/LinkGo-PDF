# 链行离线 PDF 工具箱

Windows 免费小工具，版本 0.1.0。PDF 合并、拆分、图片转 PDF、PDF 转图片，
**全部在你自己电脑上处理：不联网、不上传、无水印、不用注册。**

## 下载

Windows 电脑下载 `LinkGo-PDF-Windows-0.1.0.exe`，双击打开（免安装，不会自己上桌面；第一次可能弹未签名提示，点「更多信息」→「仍要运行」）。处理好的文件在浏览器下载位置找（Edge 改过下载位置的在改过的地方）。

下载页：https://github.com/liu0615j/LinkGo-PDF/releases/tag/v0.1.0

## 怎么用

双击 `LinkGo-PDF-Windows-0.1.0.exe`，会自动在浏览器打开中文面板。
处理好的文件会下载到浏览器下载文件夹。用完点面板右上角「退出软件」
（只关页面软件还在后台，再双击图标会打开同一个面板）。

这是免安装单文件，**不会自己出现在桌面上**。想放桌面：
右键点这个 exe →「发送到」→「桌面快捷方式」，以后双击桌面图标打开。
注意快捷方式指着哪个文件就打开哪个版本，换新版后记得把快捷方式
改指到新文件（或删掉旧的重新建）。

第一次打开时 Windows 可能弹「Windows 已保护你的电脑」（未签名软件都会弹）：
点「更多信息」→「仍要运行」即可。

## 四个功能

1. **PDF 合并**：选 2 个或更多 PDF（可拖放），用「上移 / 下移」排顺序，
   点「开始合并」，下载「合并后的PDF.pdf」。
2. **PDF 拆分**：选一个 PDF。可「每页拆成一个 PDF」（打包成 ZIP 下载，
   解压后每页一个），或「只提取这几页」填页码如 `1-3,5`，提取成一个 PDF。
3. **图片转 PDF**：选 JPG / PNG 图片（可拖放、可调顺序），每张一页、
   保持原比例不拉伸。页面大小可选「A4 纸（适合打印）」或「原图尺寸」。
4. **PDF 转图片**：选一个 PDF，每页导出一张图，全部打包成一个 ZIP 下载。
   格式可选 PNG / JPG，清晰度可选普通 150 dpi / 高清 300 dpi。

说明与限制：

- 加密的 PDF（有打开密码）处理不了，会明确提示；损坏的 PDF、
  不是 PDF 的文件、不是 JPG/PNG 的图片也会给中文报错，不会生成假文件。
- 文件只在你电脑的浏览器里处理，软件只在本机 127.0.0.1 开面板，不对外联网。
- 页数很多或选高清时处理要等一会儿，面板会显示进度，处理中按钮会锁住防重复点。

## 依赖与许可证

本工具源码与成品包含以下开源组件，许可证全文在 `assets/` 里：

| 组件 | 用途 | 版本 | 许可证 |
|---|---|---|---|
| [pdf-lib](https://github.com/Hopding/pdf-lib) | PDF 合并 / 拆分 / 图片转 PDF | 1.17.1 | MIT（`assets/LICENSE-pdf-lib.txt`） |
| [PDF.js](https://github.com/mozilla/pdf.js)（pdfjs-dist，含 cmaps 与 standard_fonts） | PDF 转图片渲染 | 3.11.174 | Apache License 2.0（`assets/LICENSE-pdfjs.txt`） |

没有使用 AGPL 组件。Go 部分只用标准库。

## 开发与自测

- 结构：`main.go` 本机面板服务（只监听 127.0.0.1、单实例、面板退出）；
  `panel.html` / `panel.js` 面板界面；`core.js` 核心逻辑（浏览器与自测共用）；
  `assets/` 内嵌的 pdf-lib / PDF.js。
- 核心自测：`node tests/core.test.mjs`（合成文件覆盖合并顺序/页数、拆分每页与
  范围提取、图片转 PDF 页数与比例、ZIP 中文名、加密/损坏/非 PDF 报错；
  加密夹具需要 Python 的 pypdf 与 Pillow，仅自测用、不进成品）。
- 面板端到端自测：先构建 Linux 版到 `/tmp/linkgo-pdf-linux`，再
  `NODE_PATH=<playwright-core 所在 node_modules> node tests/e2e.mjs`
  （无头 Chromium 实测四个功能下载结果、150/300 dpi 尺寸、报错、退出）。
- 打包：`packaging/build-windows.sh`（跑核心自测 + vet，产出 GUI 子系统
  单文件 exe，无控制台黑框；成品未签名）。

## 许可证

MIT License，见 [LICENSE](LICENSE)。

## 联系方式

- GitHub：https://github.com/liu0615j
- Telegram：https://t.me/liu0615l
- 客服机器人：https://t.me/lianxing0615bot
- 免费工具箱：https://lianxing-tools-0615.pages.dev/
- 邮箱：0615liuj@gmail.com
