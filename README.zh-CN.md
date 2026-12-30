[English](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md) · **简体中文**

<div align="center">
  <h1>PromeFTP</h1>
  <p><strong>在 Mac 和 Windows 上用同一个工作区管理 SSH 终端和 SFTP 文件传输。</strong></p>
  <p><a href="https://github.com/PROMLEE/promeftp/releases/latest">下载 Mac 和 Windows 版</a> · <a href="docs/INSTALL.zh-CN.md">安装</a> · <a href="docs/USAGE.zh-CN.md">使用指南</a></p>
  <p>macOS 13+（Apple 芯片） · Windows x64 · MIT 开源许可 · 稳定版 1.3.3</p>
</div>

![SFTP 工作区左侧显示本地示例文件，右侧显示测试服务器](docs/assets/sftp.png)

## 主要功能

- 在多个标签页中连接不同主机，向右或向下拆分终端，拖动正在运行的窗格调整布局。
- 拖放文件，在传输队列中查看进度，或先比较文件夹再选择要传输的文件。
- 搜索 OpenSSH 别名，查看解析出的主机、用户和端口，按需覆盖单个字段。
- 用文件夹整理书签，从历史记录重新连接，将标签页和窗格布局保存为工作区。
- 核对主机指纹，处理交互式登录，管理已保存的回答和全局 PAM 规则。
- 预览字体、设置回滚行数，用 ⌘P 打开代码片段，在 SSH 工具栏管理触发器。
- 按客户端和书签授权本地 AI 智能体执行 SSH 命令、浏览指定 SFTP 目录，并查看活动记录。
- 通过自己的云盘同步加密设置。同步默认关闭。

## 安装并连接

从 [1.3.3 发布页](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.3) 下载安装包和对应的 SHA-256 校验文件，校验通过后再安装。

| 平台 | 安装 | 更新 |
| --- | --- | --- |
| macOS 13 及以上，Apple 芯片 | 打开 [DMG](https://github.com/PROMLEE/promeftp/releases/download/v1.3.3/PromeFTP-1.3.3-macos-arm64.dmg)，将应用拖到“应用程序”。应用使用自签名证书，未经 Apple 公证。首次打开受阻时请参阅[安装指南](docs/INSTALL.zh-CN.md)。 | 结束连接后选择 **PromeFTP → 检查更新…**。 |
| Windows 10 22H2 或 Windows 11 x64 | 启用 OpenSSH 客户端，运行 [EXE 安装程序](https://github.com/PROMLEE/promeftp/releases/download/v1.3.3/PromeFTP-1.3.3-windows-x64-setup.exe) 或解压 [ZIP](https://github.com/PROMLEE/promeftp/releases/download/v1.3.3/PromeFTP-1.3.3-windows-x64.zip)。Windows 版没有 Authenticode 签名。 | 将 1.3.3 手动安装到默认位置后即可自动下载更新。在 **设置 → 关于** 中检查更新。ZIP 版需手动替换。 |

按 **⌘N**（Windows 用 **Ctrl+N**），输入主机地址，选择 **SSH** 或 **SFTP**。已有别名可从侧栏的 **OpenSSH 配置** 中选择。Windows 使用 ssh2 直连，不支持 `ProxyJump`、`ProxyCommand`、`HostKeyAlias` 和 `RemoteCommand`。

## 连接 AI 智能体

在 **设置 → 智能体** 中，可为当前用户或单个项目安装 [PromeFTP 技能](skills/promeftp/SKILL.md)，支持 Codex、Claude Code、Cursor、Gemini CLI 和 GitHub Copilot CLI。技能只提供操作说明。

启用本地智能体访问，输入客户端名称并注册。在令牌显示时保存，或通过 `PROMEFTP_AGENT_TOKEN` 提供。选中客户端和书签，仅授予需要的 SSH 命令或 SFTP 路径权限。使用 CLI 期间请保持 PromeFTP 运行。详见[智能体指南](docs/AGENTS.zh-CN.md)。

## 文档

- [Mac 安装](docs/INSTALL.zh-CN.md) · [Windows 指南](docs/WINDOWS.zh-CN.md) · [更新](docs/UPDATES.zh-CN.md)
- [使用指南](docs/USAGE.zh-CN.md) · [功能与限制](docs/FEATURES.zh-CN.md) · [云同步](docs/CLOUD-SYNC.zh-CN.md) · [故障排查](docs/TROUBLESHOOTING.zh-CN.md)
- [智能体权限](docs/AGENTS.zh-CN.md) · [隐私与安全](SECURITY.zh-CN.md) · [1.3.3 发布说明](docs/releases/1.3.3.md) · [发布流程](docs/RELEASE.md) · [文档索引](llms.txt) · [开发计划](TODO.md)

## 快捷键

Windows 用 Ctrl 代替 ⌘，⇧ 表示 Shift。

| 按键 | 操作 |
| --- | --- |
| ⌘N / ⌘T | 新建主机连接 / 打开本地终端 |
| ⌘⇧N | 新建窗口，各窗口独立管理标签页 |
| ⌘D / ⌘⇧D | 向右 / 向下拆分终端 |
| ⌘P / ⌘F | 打开代码片段 / 搜索终端输出或筛选当前 SFTP 目录 |
| ⌘K | 清空缓冲区，保留光标所在行 |
| ⌘, | 打开设置 |

完整列表见 **设置 → 快捷键**。普通问题可通过 [GitHub Issues](https://github.com/PROMLEE/promeftp/issues) 反馈。

## 许可证

Copyright © 2026 Promlee。本仓库公开应用源代码。按 [MIT 许可证](LICENSE) 保留版权和许可声明后，可供个人及商业使用、修改和再分发。第三方组件另有许可条款，详见 [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md)。
