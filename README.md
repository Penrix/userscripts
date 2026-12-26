# Penrix Userscripts

个人自用油猴脚本（Tampermonkey / Violentmonkey）托管仓库。

在装有油猴扩展的电脑或手机浏览器（如手机 Edge）中，直接点击下方 **「一键安装」** 链接即可弹出安装页。后续修改代码只需递增 `@version` 并推送到 `main` 分支，油猴即可自动拉取更新。

## 脚本目录

| 脚本名称 | 适用站点 | 功能说明 | 版本 | 安装链接 |
| :--- | :--- | :--- | :--- | :--- |
| **Antigravity 文本图防变形** | `antigravity.google.com` | 禁止手机端 ASCII 文本图与代码块强制折行，改为横向平滑滚动，支持 Shadow DOM 穿透与多档字号切换 | `1.0.1` | [一键安装 / 更新](https://raw.githubusercontent.com/Penrix/userscripts/main/scripts/antigravity-ascii-nowrap.user.js) |

## 自用维护约定

1. 所有脚本统一放在 `scripts/` 目录下，文件名必须以 `.user.js` 结尾。
2. 新脚本头部务必带上指向本仓库 Raw 直链的 `@updateURL` 与 `@downloadURL`。
3. 每次更新代码**必须递增 `@version`**（如 `1.0.1` -> `1.0.2`），`git push` 后约 3~5 分钟 GitHub CDN 刷新，油猴点「检查更新」即可无痛同步。
