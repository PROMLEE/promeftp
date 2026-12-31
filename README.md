**English** · [한국어](docs/ko/README.md) · [日本語](docs/ja/README.md) · [简体中文](docs/zh-CN/README.md)

<div align="center">
  <h1>PromeFTP</h1>
  <p><strong>SSH terminals and SFTP file transfers in one workspace on Mac and Windows.</strong></p>
  <p><a href="https://github.com/PROMLEE/promeftp/releases/latest">Download for Mac and Windows</a> · <a href="docs/INSTALL.md">Install</a> · <a href="docs/USAGE.md">User guide</a></p>
  <p>macOS 13+ (Apple Silicon) · Windows x64 · MIT-licensed open source · Stable version 1.3.5</p>
</div>

**New in 1.3.5** · Save open workspaces from the sidebar. Windows restores missing alias addresses from matching bookmarks and reports update errors by stage.

![PromeFTP SFTP workspace showing sample local files on the left and a staging server on the right](docs/assets/sftp.png)

*PromeFTP connected to a test server with sample files.*

## What you can do

| Task | How PromeFTP handles it |
| --- | --- |
| Work across hosts | Keep SSH sessions in tabs, split right or down, and drag live panes into another layout. |
| Transfer files | Drag files between panes, track work in Transfers, and compare folders before queueing selected files. |
| Reuse OpenSSH settings | Search aliases and see the resolved destination, user, and port. Override individual values for a connection. |
| Organize repeat work | Keep bookmarks in folders, reopen recent hosts from History, and save selected tabs and pane layouts as a workspace. |
| Handle interactive login | Verify host fingerprints, respond to keyboard-interactive prompts, and manage saved answers or global PAM rules. |
| Make the terminal yours | Pick a font, preview it, set scrollback, open snippets with ⌘P, and manage terminal triggers from the SSH toolbar. |
| Work with AI agents | Grant local CLI access per client and bookmark, run approved SSH commands, browse authorized SFTP paths, and review activity history. |
| Sync settings | Share selected settings through an encrypted folder in your own cloud drive. Sync is off by default. |

## Install and connect

Choose a [1.3.5 release asset](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.5) and verify it against the matching SHA-256 file.

| Platform | Install | Update |
| --- | --- | --- |
| macOS 13+, Apple Silicon | Open the [DMG](https://github.com/PROMLEE/promeftp/releases/download/v1.3.5/PromeFTP-1.3.5-macos-arm64.dmg) and drag PromeFTP to **Applications**. The app is self-signed and has no Apple notarization. See [first launch](docs/INSTALL.md#first-launch-on-macos) if macOS blocks it. | Close active connections and choose **PromeFTP → Check for Updates…**. [Update guide](docs/UPDATES.md) |
| Windows 10 22H2 or Windows 11, x64 | Enable **OpenSSH Client** in Windows Optional Features. Run the [EXE installer](https://github.com/PROMLEE/promeftp/releases/download/v1.3.5/PromeFTP-1.3.5-windows-x64-setup.exe) or extract the [ZIP](https://github.com/PROMLEE/promeftp/releases/download/v1.3.5/PromeFTP-1.3.5-windows-x64.zip). Windows builds have no Authenticode signature. | The standard EXE installation supports automatic downloads from 1.3.3 onward. Check **Settings → About** for updates. Replace ZIP builds manually. |

Press **⌘N** on Mac or **Ctrl+N** on Windows, enter a host, and choose **SSH** or **SFTP**. To use an existing alias, open **OpenSSH Config** in the sidebar. Windows supports direct connections through ssh2 and rejects `ProxyJump`, `ProxyCommand`, `HostKeyAlias`, and `RemoteCommand`. See the [Windows guide](docs/WINDOWS.md) for setup and build instructions.

## Connect an AI agent

In **Settings → Agents**, you can install the [PromeFTP skill](skills/promeftp/SKILL.md) for Codex, Claude Code, Cursor, Gemini CLI, or GitHub Copilot CLI for your user account or a single project. Installing the skill gives the agent instructions only.

To grant access, enable local agent access, enter a client name of your choice, and register it. Save the token when shown or pass it through `PROMEFTP_AGENT_TOKEN`. Select the client and a saved bookmark, then grant the SSH commands or SFTP paths it needs. Keep PromeFTP running while the CLI connects. See the [agent guide](docs/AGENTS.md) for permissions, authentication, and activity history.

## Documentation

| Guide | Where to look |
| --- | --- |
| [Install](docs/INSTALL.md) | Verify downloads, install the app, approve first launch, and understand macOS prompts. |
| [Windows setup](docs/WINDOWS.md) | Choose the installer or portable ZIP and check Windows OpenSSH requirements. |
| [Updates](docs/UPDATES.md) | Check for updates on Mac and Windows. |
| [Cloud sync](docs/CLOUD-SYNC.md) | Share settings, convert a Mac OTP command and resolve conflicts. |
| [Agent access](docs/AGENTS.md) | Install skills, register clients and review folder grants. |
| [Use PromeFTP](docs/USAGE.md) | Connect to a host, transfer files, split terminals, save layouts, and configure PAM and Preferences. |
| [Features and limits](docs/FEATURES.md) | Check transfer behavior, workspace persistence, terminal support, and what requires a new login. |
| [Troubleshooting](docs/TROUBLESHOOTING.md) | Diagnose config, login, upload, font, and update issues. |
| [Privacy and security](SECURITY.md) | See what is stored locally, when the app contacts a service, and how to report a problem. |
| [Release notes](docs/releases/1.3.5.md) | Review the 1.3.5 changes and update instructions. |
| [Release runbook](docs/RELEASE.md) | Build, sign, publish, and verify a macOS release. |
| [Documentation index](llms.txt) | Find canonical plain-text and Markdown sources for assistants. |

## Keyboard shortcuts

On Windows, use Ctrl in place of ⌘ and Shift for ⇧.

| Keys | Action |
| --- | --- |
| ⌘N / ⌘T | New host / local login shell |
| ⌘⇧N | New window (each window keeps its own tabs) |
| ⌘D / ⌘⇧D | Split terminal right / down |
| ⌘P / ⌘F | Open snippets / find terminal output or filter the SFTP folder on screen |
| ⌘K | Clear the buffer and keep the cursor line |
| ⌘, | Open Preferences |

See **Preferences → Shortcuts** for the complete list. Report ordinary bugs through [GitHub Issues](https://github.com/PROMLEE/promeftp/issues).

## Roadmap

See [TODO.md](docs/TODO.md) for planned work.

## License

PromeFTP is open-source software under the [MIT License](LICENSE). Copyright © 2026 Promlee. The application source code is published in this repository. MIT permits personal and commercial use, modification, and redistribution when its copyright and permission notice are included. Third-party components have separate terms. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
