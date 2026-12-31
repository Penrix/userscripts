# Penrix Userscripts

个人自用油猴脚本（Tampermonkey / Violentmonkey）托管仓库。

在装有油猴扩展的电脑或手机浏览器（如手机 Edge）中，直接点击下方 **「一键安装」** 链接即可弹出安装页。后续修改代码只需递增 `@version` 并推送到 `main` 分支，油猴即可自动拉取更新。

## 脚本目录

| 脚本名称 | 适用站点 | 功能说明 | 版本 | 安装链接 |
| :--- | :--- | :--- | :--- | :--- |
| **Antigravity 文本图防变形** | `antigravity.google.com` | 精准修复手机端 `.md-code-surface / .line-content` 强制折行问题，内置代码块顶栏一键切换按钮（标准横滑 / 紧凑横滑 / 全览缩放 / 原版折行） | `1.1.0` | [一键安装 / 更新](https://raw.githubusercontent.com/Penrix/userscripts/main/scripts/antigravity-ascii-nowrap.user.js) |
| **Bluesky 媒体原图/视频下载器** | `bsky.app` | 帖子操作栏一键下载原图、原视频与 GIF（优先 AT Protocol `com.atproto.sync.getBlob`，图片自动回退 CDN `feed_fullsize`），适配桌面与手机 Edge 深浅色主题 | `1.0.0` | [一键安装 / 更新](https://raw.githubusercontent.com/Penrix/userscripts/main/scripts/bsky-media-downloader.user.js) |

## 自用维护约定

1. 所有脚本统一放在 `scripts/` 目录下，文件名必须以 `.user.js` 结尾。
2. 新脚本头部务必带上指向本仓库 Raw 直链的 `@updateURL` 与 `@downloadURL`。
3. 每次更新代码**必须递增 `@version`**（如 `1.1.0` -> `1.1.1`），`git push` 后约 3~5 分钟 GitHub CDN 刷新，油猴点「检查更新」即可无痛同步。
