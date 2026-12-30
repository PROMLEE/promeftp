[English](UPDATES.md) · [한국어](UPDATES.ko.md) · [日本語](UPDATES.ja.md) · **简体中文**  |  [PromeFTP](../README.zh-CN.md)

# 更新 PromeFTP

[下载 1.3.3](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.3) · [发布说明](releases/1.3.3.md) · [Mac 安装](INSTALL.zh-CN.md) · [Windows 安装](WINDOWS.zh-CN.md)

| 当前版本 | 更新方式 |
| --- | --- |
| Mac，Apple 芯片 | 结束当前工作，选择 **PromeFTP → 检查更新…**。若失败，请退出应用，用校验通过的 DMG 替换“应用程序”里的旧版。 |
| Windows x64，早于 1.3.3 | 退出应用，手动运行一次 1.3.3 安装程序，使用默认路径以启用应用内更新。 |
| Windows x64，1.3.3 默认路径安装版 | 选择 **设置 → 关于 → 立即检查**，或保持自动下载开启。 |
| Windows x64，ZIP 版 | 手动检查后可打开发布页，下载并解压新 ZIP 或改用安装版。 |

## Windows

启用自动下载时，应用在启动后不久检查更新，此后每 6 小时检查一次。可在 **设置 → 关于** 中更改。更新程序验证 Windows 清单的签名和安装程序的 SHA-256 摘要。EXE 本身没有 Authenticode 签名。

应用忙碌时会推迟安装提示。请先完成传输、关闭会话并等待保存结束。选择安装并重启后，安装程序会等应用退出再更新。也可选择稍后安装。

## macOS

稳定版和测试版更新源都提供 1.3.3。全新安装默认关闭自动安装。开启后 Sparkle 会检查并下载更新，等会话结束且写入完成后，可在退出时安装。

Sparkle 会验证更新清单和 ZIP 包的签名。应用使用项目自己的签名证书，未经 Apple 公证。手动下载时请先用对应的 SHA-256 文件校验 DMG，再按[首次打开说明](INSTALL.zh-CN.md)操作。
