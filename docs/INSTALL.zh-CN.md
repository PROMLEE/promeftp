[English](INSTALL.md) · [한국어](INSTALL.ko.md) · [日本語](INSTALL.ja.md) · **简体中文**  |  [PromeFTP](../README.zh-CN.md)

# 安装和更新 PromeFTP

Mac 版 1.3.3 需要搭载 Apple 芯片且运行 macOS 13 或更高版本的 Mac。Windows x64 用户请参阅 [Windows 指南](WINDOWS.zh-CN.md)。

## 安装

1. 从 [1.3.3 发布页](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.3) 的 Assets 下载 `PromeFTP-1.3.3-macos-arm64.dmg` 和同名的 `.sha256` 文件。`PromeFTP-1.3.3-macos-arm64.zip` 供 Sparkle 在应用内更新时使用。
2. 将两个文件放在同一文件夹，在该目录运行下列命令。只有结果为 `OK` 时才继续。

   ```sh
   shasum -a 256 -c PromeFTP-1.3.3-macos-arm64.dmg.sha256
   ```

3. 打开 DMG，把 **PromeFTP** 拖到 **应用程序**，推出磁盘映像。
4. 从“应用程序”打开 PromeFTP。

## 首次打开

应用使用 PromeFTP 长期使用的自签名证书签名，未经 Apple 公证。如果 macOS 提示无法验证开发者或检查恶意软件，请先确认已下载并校验官方版本。

1. 关闭提示，进入 **系统设置 → 隐私与安全性**。
2. 在安全性区域找到 PromeFTP 旁的 **仍要打开**。
3. 确认应用名称后批准打开。系统可能要求输入登录密码或使用触控 ID。

若没有按钮，请再次从“应用程序”启动后返回设置。若系统提示应用已损坏或会危害电脑，请停止操作并检查下载文件。受管理的 Mac 可能限制此操作。参阅 [Apple 说明](https://support.apple.com/zh-cn/102445)。

## 权限与更新

通过 SFTP 浏览受保护的本地文件夹时，macOS 可能请求访问权限。新保存的 SSH 密码和 PAM 回答以明文写入本地配置文件，仅靠用户文件权限保护。首次读取旧版保存的值时，迁移可能触发一次钥匙串提示。SSH 私钥和 OpenSSH 身份仍由 OpenSSH 管理。

从 **PromeFTP → 检查更新…** 或 **设置 → 关于** 手动检查。手动更新前请结束 SSH、SFTP 和本地终端会话。全新安装默认关闭自动更新。启用后，Sparkle 会验证更新源和压缩包，并等待会话结束、写入完成后再安装。

0.0.9 可通过原更新源升级到 1.3.3，1.0.0 及以后版本使用稳定更新源。也可退出旧版，用官方 DMG 替换应用，保留本地设置和签名身份。

[更新指南](UPDATES.zh-CN.md) · [故障排查](TROUBLESHOOTING.zh-CN.md)
