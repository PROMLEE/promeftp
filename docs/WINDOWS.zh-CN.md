[English](WINDOWS.md) · [한국어](WINDOWS.ko.md) · [日本語](WINDOWS.ja.md) · **简体中文**  |  [PromeFTP](../README.zh-CN.md)

# PromeFTP 1.3.3 · Windows x64

支持 Windows 10 22H2 和 Windows 11 x64。请在 Windows 设置的“可选功能”中安装 **OpenSSH 客户端**。应用调用 `System32/OpenSSH/ssh.exe` 解析配置，并用 `ssh-keygen.exe` 检查已知主机。

## 安装

从 [1.3.3 发布页](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.3) 选择一个包，同时下载对应的 `.sha256` 文件。

| 类型 | 文件 | 更新方式 |
| --- | --- | --- |
| 当前用户安装版 | `PromeFTP-1.3.3-windows-x64-setup.exe` | 默认路径支持应用内更新 |
| 便携版 | `PromeFTP-1.3.3-windows-x64.zip` | 手动替换 |

Windows 版没有 Authenticode 签名。在下载目录打开 PowerShell 进行校验。便携版请将 `$file` 改为 ZIP 文件名。

```powershell
$file = 'PromeFTP-1.3.3-windows-x64-setup.exe'
$expected = ((Get-Content "$file.sha256" -Raw -ErrorAction Stop) -split '\s+')[0]
(Get-FileHash $file -Algorithm SHA256 -ErrorAction Stop).Hash -eq $expected
```

只有结果为 `True` 才可继续。先退出旧版。

- 运行 EXE，保留默认安装路径 `%LOCALAPPDATA%\Programs\PromeFTP`，然后从开始菜单打开。
- 便携版需完整解压 ZIP，再从解压目录运行 `PromeFTP.exe`。两个版本共用同一份 Windows 用户配置。

## 更新

默认路径安装版在启动 15 秒后检查更新，此后每 6 小时检查一次。在 **设置 → 关于** 可关闭自动下载或选择 **立即检查**。更新程序验证清单的 Ed25519 签名以及安装包大小和 SHA-256 摘要，并拒绝降级。

结束 SSH、SFTP、本地及智能体会话，等待传输和保存完成，再选择安装并重启。选择稍后安装会将文件保留在本地缓存中，供下次检查使用。安装程序等应用退出后才替换文件并重启，配置目录独立保留。

ZIP 版和非默认路径安装版可手动检查并打开新版发布页，需自行下载并替换程序目录。

## 连接与智能体

- Windows OpenSSH 配置提供 `HostName`、`User`、`Port` 和 `IdentityFile`。ssh2 只支持直连，拒绝 `ProxyJump`、`ProxyCommand`、`HostKeyAlias` 和 `RemoteCommand`。部分 OpenSSH 策略、外部身份代理、硬件密钥及钥匙串集成不受支持。
- 本地终端打开 Windows PowerShell。快捷键用 Ctrl 代替 ⌘，终端没有选区时 Ctrl+C 发送中断。文件窗格可输入 `C:/Users` 等路径或通过选择器打开文件夹。
- 在 **设置 → 身份验证** 输入 Base32 密钥或 TOTP URI，设置默认 OTP 方式。外部命令在不加载配置文件的 Windows PowerShell 中运行，必要时写完整路径，最后一行只输出当前验证码。跨设备共享时，两台设备均需选择内置 TOTP 密钥。要共享默认选择，还需同步 OTP 命令和全局选择。详见[云同步](CLOUD-SYNC.zh-CN.md)。
- 在 **设置 → 智能体** 选择客户端和文件夹。规则仅对在其中新建的书签授权。已有或移入的书签保持原权限。启用已保存的身份验证前请核对授权。
- CLI 通过本地命名管道通信。以设置中显示的路径为准，默认调用如下。

```powershell
& "$env:LOCALAPPDATA\Programs\PromeFTP\bin\promeftp.exe" profiles list --json
```

CLI 令牌和配置数据按当前登录账户加密，以该用户身份运行的进程可能访问这些数据。卸载后配置仍保留在 `%APPDATA%\PromeFTP`。

## 构建

安装 Node 24、Go、NSIS 和 Windows OpenSSH 客户端，将 `makensis` 加入 PATH，依次运行 `npm ci --ignore-scripts` 和 `npm run build:windows`。输出目录为 `dist/windows-1.3.3`。配有 Go、makensis、unzip 和 zip 的 macOS 也能运行该脚本。Windows 桌面工作流在全新的 Windows 运行环境安装程序包并测试 GUI 桥接和 CLI。
