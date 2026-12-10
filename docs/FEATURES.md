# Features and limits

| Area | Supported in current source | Practical limits |
| --- | --- | --- |
| Platform | macOS 13 and later on Apple Silicon | Distribution is arm64. Preferences and major interface controls support English, Korean, Japanese, and Simplified Chinese. |
| SSH and local shell | System OpenSSH, interactive terminal, search, resize, split panes, prompt navigation, and output export | Port forwarding is disabled. Prompt navigation needs OSC 133 markers. iTerm2 profile import and tmux integration mode are outside scope. |
| OpenSSH config | Concrete aliases from `Host` and `Include`, effective settings, alternate config files, structured editing of global and `Host` directives, and a per-host legacy KEX shortcut | `Match` sections are preserved as read-only text. Add only legacy algorithms a server requires; SHA-1 KEX is weaker than modern defaults. |
| SFTP | Shared local browser with one or more remote panes in a tab, folder trees, recent paths, local and per-connection path favorites, drag and drop, and selection with Shift and ⌘ | SFTP must be enabled on the server. Transfer permissions depend on both the local filesystem and the remote account. Path favorites are stored locally on this Mac. |
| Remote-to-remote | Copy between remote panes in the same tab | The copy stages on your Mac, uses local disk space, and keeps the source. A failure can leave completed items at the destination. |
| Conflicts | Skip or replace an existing remote file on upload | Existing download targets and same-name folders are protected. Folder copies skip symlinks. Remote folder deletion requires an empty directory. |
| Layouts | Tab names, colors, groups, splits, and selected-tab workspace snapshots | Restoring a layout appends tabs and opens fresh connections. It does not resume remote processes or restore terminal output. To change a saved snapshot, delete and recreate it. |
| Authentication | Interactive prompts, saved replies, exact or RE2 global rules, answers from saved OTP commands (per bookmark or for all hosts, for app tabs and agents), and authentication activity | New connections can prompt again. RE2 rules match a prompt and send a fixed single-line answer. Jump-host prompts are answered manually. |
| Terminal triggers | Selection-to-RE2, connection or global scope, ask for input, multiline saved responses, per-rule enable/disable, and match history per pane | Auto-send transmits each configured line followed by Return. |
| AI agent CLI | Per-client and per-bookmark grants, OpenSSH aliases/config/Include/ProxyJump/ProxyCommand, fixed SSH tasks, one-time approval for arbitrary commands, read-only SFTP listing/stat, optional downloads, selected PAM/trigger access, activity history, and installable skills for five agents | Disabled by default. PromeFTP must be open. Agents accept host keys you trusted in PromeFTP or in OpenSSH known_hosts. Configured ProxyCommand may start a local process. SSH commands run with remote account permissions. |
| Scrollback | Finite setting or optional unlimited mode in session memory | Long output uses memory. The terminal library has a buffer ceiling. Session log export uses a separate, bounded capture. |
| Updates | Signed arm64 archive and feed, manual checks, and opt-in automatic installation | First launch can require approval because the release is not Apple notarized. |

[User guide](USAGE.md) · [Troubleshooting](TROUBLESHOOTING.md)
