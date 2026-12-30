[English](../AGENTS.md) · [한국어](../ko/AGENTS.md) · [日本語](../ja/AGENTS.md) · **简体中文**  |  [PromeFTP](README.md)

# 通过 AI 智能体使用 PromeFTP

## 注册客户端

![在设置中启用本地智能体访问，输入客户端名称并注册。](../assets/guide/zh-CN/agent.png)

*在设置中启用本地智能体访问，输入客户端名称并注册。*

在 **设置 → 智能体** 启用本地访问，输入客户端名称（如 `GitHub Copilot CLI`），选择注册并复制令牌。客户端列表只显示已注册的名称，安装 CLI 或技能不会自动注册。使用 CLI 时请保持 PromeFTP 运行。

令牌只显示一次。可选择 **保存供已安装技能使用**，让随附的 CLI 自动读取。macOS 在应用数据目录中用权限为 `0600` 的明文文件保存令牌，Windows 为当前登录账户加密。忘记令牌或撤销客户端会删除保存的令牌。令牌不会写入技能文件。也可以复制令牌，通过智能体运行环境的 `PROMEFTP_AGENT_TOKEN` 提供。关闭窗口后无法再次查看，剪贴板不会定时清空。

## 确认目标和主机密钥

选中客户端和已有书签。macOS 沿用书签的 OpenSSH 配置，包括别名、指定配置文件、`Include`、`ProxyJump` 和 `ProxyCommand`。最后一项可能启动本地进程，请核对解析后的服务器和代理路径。本版尚未验证 ProxyJump 路由。[Windows](WINDOWS.md) 只支持直连，拒绝 ProxyJump、ProxyCommand、HostKeyAlias 和 RemoteCommand。

应用依次检查你在 PromeFTP 信任的密钥、智能体授权自动信任的密钥，以及本机 SSH 使用的 `~/.ssh/known_hosts`、其他 `UserKnownHostsFile` 和 `/etc/ssh/ssh_known_hosts`。这些文件只读。检查时会拒绝 OpenSSH 判定已变更或已撤销的密钥。每个连接仅将新密钥写入自己的临时 known-hosts 文件，断开即删除。对某台服务器选择“不再询问”也会影响智能体连接。

默认遇到新密钥或密钥变化时，应用显示新指纹，以及已有的旧指纹和来源。请向管理员核实后再选择信任并连接。拒绝或 60 秒内未回答会返回 `HOST_KEY_UNCONFIRMED`。

书签授权可设置是否自动信任主机密钥。默认关闭。仅信任新密钥时，已知主机更换密钥仍需确认。允许新密钥和变更后的密钥时，两种情况都跳过确认。**两种自动模式在首次连接时都可能遭遇中间人攻击，导致已保存的密码和回答发给攻击者。** 自动信任记录独立保存，不影响个人连接，智能体无权修改设置。可在 `promeftp events list` 或智能体活动中查阅 `hostkey.autotrusted` 事件。

## 按书签授权

- **SFTP**　启用浏览后填写远程目录绝对路径，允许列目录和读取属性。下载需单独授权，文件保存在应用专用暂存目录。单文件上限为 1–1024 MiB，默认 16 MiB。暂存数量上限为 1–256，默认 64，达到上限后暂停下载。后续下载会清理超过一天的暂存目录。单次请求仍限 30 秒，慢速连接即使文件较小也可能因 `TIMEOUT` 而结束会话。
- **SSH**　填写任务名和固定命令以便重复调用。若允许审批其他命令，应用会显示客户端、服务器及完整命令。批准只对本次请求有效。命令可按远程账户权限更改或删除文件，请在服务器端限制账户权限。
- **身份验证和触发器**　逐项选择 PAM 规则和通知触发器。启用已保存的身份验证后，仅在实际连接目标一致时使用对应凭据。意外提示会显示在智能体页。触发器只能报告匹配事件，不能回复或执行其他命令。

## 为文件夹中的新书签自动授权

![示例仅允许浏览 Team 文件夹中新书签的 /srv/releases，未启用下载或 SSH 命令。](../assets/guide/zh-CN/folder.png)

*示例仅允许浏览 Team 文件夹中新书签的 /srv/releases，未启用下载或 SSH 命令。*

在智能体设置中选择客户端和书签文件夹，设置 SFTP 目录、下载权限和需审批的 SSH 命令权限，保存规则。已保存的身份验证需单独开启。OTP 采用书签设置或全局默认值。

在该文件夹新建书签时，应用按 SSH 目标和生效的 OpenSSH 路由保存授权，并记录 `grant.auto`。若路由解析失败，仍会保存书签，并提示已跳过授权。主机密钥仍按原规则确认。

将已有书签移入文件夹不会改动权限。重命名文件夹会保留规则，删除文件夹会移除规则。已生成的授权请在 **书签访问权限** 中修改或撤销。

## 会话与 CLI

请求发出时即打开智能体标签页，显示客户端、书签、模式、权限、连接进度和结束原因。需要回答时进入 **设置 → 身份验证请求**。SFTP 操作记录路径、结果和拒绝原因码。只有 SSH 会话会在标签页中打开 shell。

以设置显示的路径为准。Mac 默认路径为 `/Applications/PromeFTP.app/Contents/MacOS/promeftp`，Windows 请参阅 [PowerShell 示例](WINDOWS.md)。以下示例假设 CLI 已在 PATH 中，请替换书签 ID、会话 ID 和任务名。

```sh
promeftp profiles list --json
promeftp session open --profile PROFILE_ID --mode ssh --json
promeftp session status --session SESSION_ID --json
promeftp session wait --session SESSION_ID --json
promeftp ssh run --session SESSION_ID --task service-status --json
promeftp ssh command --session SESSION_ID --command 'uptime' --json
promeftp events list --session SESSION_ID --after 0 --json
promeftp session close --session SESSION_ID --json
```

应用依次尝试已保存回答、OTP 命令和所有主机规则。匹配成功可直接进入 `ready`。活动中仅记录 `otp-command`，验证码不会出现在事件、状态和历史中。

若仍处于 `connecting` 或 `waiting_for_user`，请保持会话并继续轮询。`session wait` 在状态变化时返回，最长等待 25 秒。初始验证期限为两分钟，每次提问延长三分钟，从打开起最多十分钟。`expires` 为 Unix 毫秒时间戳。等待状态变化或到期，重开会话会让用户重新输入 OTP。错误响应的 `error.next` 列出后续步骤，若 `action` 为 `ask_user`，必须由用户在应用内操作，智能体不应自行重试。

以 `--mode sftp` 打开会话，使用 `sftp list`、`sftp stat` 或 `sftp download`，都需传入 `--session` 和 `--path`。SFTP API 不接受修改文件的请求。允许下载时，`profiles list` 返回 `downloadMaxMiB`。

技能要求先用 `ls -l`、`head`、`grep` 等只读 SSH 命令检查文件，无法完成任务时再下载。没有 SSH 权限时先询问用户。重复操作可配置固定任务。单次命令返回标准输出、标准错误、退出码及截断状态。临时命令最多等待审批两分钟，批准后开始计算 30 秒执行期限。审批超时返回 `APPROVAL_TIMEOUT`，会话保持打开。

若网关只返回 `Commands Access Control is enforced` 等拒绝信息，应用会在同一连接通过书签的 shell 再执行一次，并在本次应用运行期间对该主机沿用此模式。命令使用 `/bin/sh`，工作目录变化会保留，变量和导出值不会保留。引号未闭合返回退出码 2。标准错误并入标准输出，`stderr` 为空。不支持 `vi`、`top` 等全屏程序。

响应包含 `version`、`request` 和 `data` 或错误码。本地错误可能发生在分配请求 ID 之前。CLI 退出码 0 表示成功，1 表示 API 或传输错误，2 表示参数无效，3 表示缺少凭据，4 表示应用离线，5 表示远程命令失败或输出被截断。

## 技能与活动历史

![在书签访问权限下方的技能安装列表中选择 GitHub Copilot CLI。客户端需要另行注册。](../assets/guide/zh-CN/skill.png)

*在书签访问权限下方的技能安装列表中选择 GitHub Copilot CLI。客户端需要另行注册。*

在 **设置 → 智能体** 的书签访问权限下方找到安装技能选项。支持 Codex、Claude Code、Cursor、Gemini CLI 和 GitHub Copilot CLI。检测到的工具优先显示，也可手动选择其他工具。选择用户或项目范围，可开启自动更新。安装后刷新智能体技能或新建会话。应用优先使用官方源中签名且兼容的技能，离线或无兼容项时使用内置副本。安装技能不会授予书签权限。

活动历史可筛选和导出，默认保留 30 天，可设为 1–90 天。记录请求 ID、授权决定、会话事件、PAM 和触发器规则 ID 及结果，排除凭据、终端输出和临时 SSH 命令正文。中断操作的结果可能显示为未知。

## 发布 CLI 和技能

通过 `build-macos.sh` 构建包含 CLI、`LICENSE` 和 `THIRD-PARTY-NOTICES.md` 的应用。公开仓库应同时发布许可文件和 README。正式签名脚本生成 `skills/promeftp/SKILL.md` 和 `agent-skills.json`。打标签前将对应版本的技能提交到公开源码和文档中，标签可访问后再发布签名清单 `updates/agent-skills.json`。仅保留已纳入新签名清单的旧条目。缺少清单时仍可安装内置技能。
