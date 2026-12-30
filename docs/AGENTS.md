**English** · [한국어](ko/AGENTS.md) · [日本語](ja/AGENTS.md) · [简体中文](zh-CN/AGENTS.md)  |  [PromeFTP](../README.md)

# Use PromeFTP from an AI agent

![Enable local access in Settings → Agents. Enter a client name and choose Register & Copy Token.](assets/guide/en/agent.png)

*Enable local access in Settings → Agents. Enter a client name and choose Register & Copy Token.*

Open **Settings → Agents**, enable local agent access, and register a client.
In the one-time token window, choose **Save for installed skills** to store it
in PromeFTP's app data. On macOS this is a plain-text `0600` file. Windows encrypts the token for the signed-in account. The bundled CLI reads
that token automatically. **Forget saved token** removes it; revoking that
client also removes it. The token is never written into skill files. Or choose
**Copy Token** and provide it through `PROMEFTP_AGENT_TOKEN` in your agent
runtime. Closing the window clears the displayed value; PromeFTP cannot show it
again. The clipboard is not cleared on a timer. The app must be running for the
CLI to connect.

**Agent clients** lists clients you registered. Installing a CLI or a skill does not add a client. For example, enter `GitHub Copilot CLI` in **Client name** and choose **Register & Copy Token**. To install the corresponding skill, see [Skills and activity](#skills-and-activity).

Select the client and a saved bookmark. On macOS, agent connections follow that bookmark's
OpenSSH configuration, including aliases, configured SSH files, `Include`,
`ProxyJump`, and `ProxyCommand`. `ProxyCommand` can start a local process when
the agent opens a connection. Confirm aliases and proxy routes resolve to the
intended server. On [Windows](WINDOWS.md), use direct connections. ProxyJump, ProxyCommand, HostKeyAlias and RemoteCommand are unsupported.

Host keys are checked against the keys PromeFTP trusts. Trust comes from, in order: a key you trusted in PromeFTP, a key that an agent grant trusted automatically, and a matching key in the known_hosts files your own `ssh` reads (`~/.ssh/known_hosts`, any other `UserKnownHostsFile` in your ssh config, and `/etc/ssh/ssh_known_hosts`). PromeFTP only reads those files and never writes to them. Agent connections check the same files as your own `ssh`, so a key your `ssh` accepts is accepted for the agent, and a key your `ssh` would reject as changed or revoked is rejected. Each agent connection writes new keys only to its own empty known-hosts file, which is removed when the connection closes. A server you marked **Don't ask again** in PromeFTP is accepted for agents too. ProxyJump routes are not verified in this release.

By default a new or changed key is never accepted on the agent's word. PromeFTP shows a confirmation dialog with the new fingerprint and, when there is one, the previous fingerprint and where it came from. The agent connects only if you choose **Trust and Connect**. If you decline, or do not answer within 60 seconds, the session fails with `HOST_KEY_UNCONFIRMED`.

The bookmark's grant has a **Trust host keys automatically** setting that can skip that dialog. **Off (ask me)** is the default. **New keys only** accepts a key PromeFTP has never seen for that host, and asks about any other key. **New and changed keys** also accepts a key that differs from the trusted one. Both automatic settings can let a man-in-the-middle attack pass on the first connection, and saved passwords and answers can then be sent to the attacker. Automatic trust is kept in the agent's own trust list and never changes the keys PromeFTP trusts for your own connections. Each automatic trust is recorded as a `hostkey.autotrusted` event, visible in `promeftp events list` and in **Preferences → Agents**. An agent cannot change this setting.

Each failure response includes `error.next`, a list of steps the agent may take. A step with `action` set to `ask_user` means the user must act in PromeFTP, and the agent should not retry it on its own.

## Grant a bookmark

- Turn on **Allow SFTP browsing** and enter an absolute remote directory for
  listing and stat operations. Enable downloads separately. Downloads go to the
  app's private staging folder. **Largest file (MiB)** sets the per-file limit
  (1–1024, 16 by default) and **Staged files** sets how many files the folder
  may hold before downloads stop (1–256, 64 by default). Staging folders older
  than a day are cleared on subsequent downloads. Every download must still
  finish within the 30-second request limit, so a large file on a slow link
  can end the session with `TIMEOUT` even under the size limit.
- Set a task name and a fixed SSH command to expose a reusable operation.
  Enable **Allow SSH commands with approval** to let the agent request a
  different command. The app shows the client, server, and exact command before
  sending it. The approval lasts for that request only, within its timeout.
  An SSH command can change or delete files with the remote account's rights.
  Use an account with appropriate server-side restrictions.
- Select PAM rules and notification triggers individually. **Use saved
  authentication** authorizes existing host-scoped credentials where the
  effective endpoint matches. Unexpected prompts appear in the Agents tab.
  Trigger matches are reported as events. A trigger cannot send a reply or
  run another command on an agent's session.

## Automatically grant new bookmarks in a folder

![New bookmarks in Team allow browsing /srv/releases. Downloads and SSH commands are off.](assets/guide/en/folder.png)

*New bookmarks in Team allow browsing /srv/releases. Downloads and SSH commands are off.*

In **Preferences → Agents**, choose a client and a bookmark folder under
**Automatic access for new bookmarks**. Set the SFTP directory, choose
whether to allow downloads or SSH commands with approval, and save the folder
rule. Saved authentication is a separate option. OTP follows the bookmark's
OTP setting, including the global default.

When you create a bookmark in that folder, PromeFTP saves a grant for the
selected client with the bookmark's SSH endpoint and effective OpenSSH route.
Each automatic grant appears in **Activity** as `grant.auto`. If PromeFTP
cannot resolve the route, it saves the bookmark and reports the skipped grant.
Host key confirmation follows the usual rules.

Moving an existing bookmark into a folder leaves its permissions as they were.
Renaming a folder keeps its rule, and deleting the folder removes its rule.
Use **Bookmark access** to change or remove grants already created by a rule.

## Agent tabs

PromeFTP opens a tab for each agent session as soon as the agent asks for it,
whether the session uses SSH or SFTP and whether it is still authenticating
(PAM, OTP) or already connected. The first lines show the client, the bookmark,
the mode, and what the grant allows. Status lines follow: connecting, waiting for
an answer in **Preferences → Authentication requests**, and connected. SFTP
list, stat, and download operations are logged with their path and result, and a
denied path shows its reason code. The tab ends with the reason when the session
closes. Only SSH sessions open your own shell in the tab.

## CLI

Use the CLI path shown in Settings. For Windows, see the [PowerShell example](WINDOWS.md#connections-and-agents). The standard Mac installation uses
`/Applications/PromeFTP.app/Contents/MacOS/promeftp`.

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

When the bookmark has an OTP command that matches the question, PromeFTP answers the
OTP itself, and the session can reach `ready` without the user. Saved answers are tried
first, then the OTP command, then All-Host Rules. The code never appears in events, status, or the
activity history; the history records only `otp-command`.

A session can stay in `connecting` or `waiting_for_user` for a while when no OTP
command answers and the user must enter an OTP in PromeFTP. Keep it open and keep polling. `session wait`
returns within 25 seconds, or as soon as the status changes. A question from
PromeFTP extends the authentication deadline by three minutes, and never past
ten minutes after the session opened. `expires` in the status is a Unix time in
milliseconds: keep waiting until the status changes, or until the current time is
past `expires`. Do not close or reopen the session while it waits, because
reopening asks the user for a new OTP.

Open a session with `--mode sftp` for `sftp list`, `sftp stat`, and
`sftp download`. Each takes `--session` and `--path`. The SFTP API does
not accept file modification requests. `profiles list` returns
`downloadMaxMiB` for a profile that allows downloads.

The installed skill tells agents to inspect remote files over SSH first, with
read-only commands such as `ls -l`, `head`, or `grep`, and to download over
SFTP only when that inspection cannot answer the task. If a profile has no SSH
permission, the agent asks you before downloading. To let an agent inspect
files without asking for each command, register a fixed SSH task or allow SSH
commands with approval for the bookmark. Commands are single executions
with stdout, stderr, exit code, and truncation status. An arbitrary command
request waits up to 2 minutes for your approval. The 30-second budget for the
command starts after you approve it, so time spent on the dialog does not count.
If no answer comes in 2 minutes, the dialog closes, the request fails with
`APPROVAL_TIMEOUT`, and the session stays open.

Some servers sit behind an access-control gateway that refuses non-interactive
commands, with the message "Commands Access Control is enforced". When that happens,
PromeFTP runs the same command once through the bookmark's shell on the existing
connection, and keeps using that shell path for the host during the app run. The
command runs in `/bin/sh` whatever the login shell is, and `cd` carries over between
commands. Shell variables and exports do not carry over. A command with an unterminated
quote returns sh's error with exit code 2.
In that mode stdout and stderr are merged into stdout, and `stderr` is empty.
Full-screen programs such as `vi` or `top` are not supported.

The response contains `version`, `request`, and either `data` or an error
code. Local CLI errors can occur before a request ID is assigned.
Exit codes are 0 for success, 1 for API or transport errors, 2 for invalid
CLI arguments, 3 for missing credentials, 4 for app offline, and 5 for a
remote command failure or truncated output.

## Skills and activity

![Choose GitHub Copilot CLI under Install a skill, below Bookmark access. Register the client separately.](assets/guide/en/skill.png)

*Choose GitHub Copilot CLI under Install a skill, below Bookmark access. Register the client separately.*

In **Settings → Agents**, enable local agent access and scroll past **Bookmark access** to **Install a skill**, just above **Activity history**. The first menu lists Codex, Claude Code, Cursor, Gemini CLI and GitHub Copilot CLI. Detected tools appear first. You can select a tool even without the **Detected** label. Choose user or project scope and optionally enable automatic
updates. Outside the app, refresh the agent's skills or start a new session.
The app loads a signed compatible skill from the official feed when available,
or uses the bundled copy when offline or when the feed has no compatible entry.
Installation grants no bookmark access.

Activity history retains request IDs, authorization decisions, session events,
PAM and trigger rule IDs, and outcomes. Filter and export it from Settings.
The default retention is 30 days and can be set to 1–90 days. Credentials,
terminal output, and arbitrary SSH command text are excluded. An interrupted
operation may be recorded as an unknown result.

## Ship the CLI and skill

Build the app with `build-macos.sh`; the CLI is part of the app bundle.
The bundle must include the project `LICENSE` and `THIRD-PARTY-NOTICES.md`.
Publish those two files in the public source repository with the README so
the app and release page show the same license terms.
The production signing script also generates `skills/promeftp/SKILL.md` and
`agent-skills.json`. Copy the versioned skill to the public source and
documentation commit **before** tagging it. Publish the signed manifest as
`updates/agent-skills.json` after the release tag is accessible. Keep older
entries only if they are included in a newly signed manifest. A missing manifest
does not prevent the app from installing the bundled skill.
