**English** · [한국어](ko/USAGE.md) · [日本語](ja/USAGE.md) · [简体中文](zh-CN/USAGE.md)  |  [PromeFTP](../README.md)

# PromeFTP user guide

[Install](INSTALL.md) · [Features and limits](FEATURES.md) · [Troubleshooting](TROUBLESHOOTING.md)

[Connect](#start-with-one-host) · [SFTP](#sftp) · [Workspaces](#tabs-splits-and-workspaces) · [Terminal](#ssh-and-terminal-settings) · [Snippets](#snippets-guide) · [PAM rules](#host-keys-and-pam) · [OTP](#built-in-totp-and-otp-commands) · [Backup & restore](#back-up-selected-settings) · [Sync](#cloud-sync) · [Agents](AGENTS.md)

Screens show macOS 1.3.4 with sample data. Use Ctrl for ⌘ on Windows. Open Settings with the sliders at the bottom left.

## Start with one host

![Replace web.example.com, port 22 and alex with your connection details, then choose SSH or SFTP.](assets/guide/en/connect.png)

*Replace web.example.com, port 22 and alex with your connection details, then choose SSH or SFTP.*

1. Press **⌘N** and set a hostname, username, and port if your server uses a nondefault port.
2. Choose **SSH** to open a terminal. Choose **SFTP** to open a local and a remote browser.
3. Use the bookmark button if you will return to this host. An authenticated connection also appears in **History**.

For a command such as `ssh -p 2222 user@host`, enter `2222` in the connection's **Port** field (or use the local terminal with the full command). Enter an account password in the connection form before choosing **SSH** or **SFTP**. Select **Remember password** to save it after authentication succeeds. The entered value stays in the form, and the status reports whether it was saved. If SSH asks for the password again, the original entry is kept in the form but won't be saved. To save a corrected password, enter it in the connection form and connect again. macOS stores passwords in plain text in `profiles.json` with user-only file permissions. Windows encrypts `profiles.dat` using Electron safeStorage. It is kept separately from bookmarks and workspaces. Leave the field empty to use a saved password, or use **Forget saved** to remove it. PAM or keyboard-interactive questions appear in PromeFTP's authentication prompt.
The same account password can answer up to three identical OpenSSH password prompts during one connection. A different PAM question still needs its own response.

If an SSH or SFTP connection drops, choose **Reconnect** in that pane's status line. PromeFTP reuses the pane and connection settings; authentication may be requested again. A pane that hangs in any state (connecting, waiting for a reply, or unresponsive) can be restarted at any time with **Force Reconnect** from its right-click menu or ⌘⇧R; only that pane restarts, and it asks first if a connected shell or running transfer would end. A local shell that exits is not a remote session and cannot be reconnected.

## Connect and organize hosts

Choose a bookmark or use **+** to create a connection. Set a display name, hostname or IP, and optional user, port, or identity file. Choose **SSH** or **SFTP**. **Save Changes** updates the selected bookmark; **Save as New Bookmark** always creates a separate bookmark. Use the sidebar’s **Bookmarks** tab to create folders, drag bookmarks into folders, or open, duplicate, copy the name of, and delete them from the context menu. Drag a folder by its name to change the folder order, and drag a bookmark above or below another one to place it there, in the same folder or another. The order is saved, stays after restarting, and appears in every window. **History** records successful connections and keeps the latest entry per alias within each config file.

Open **OpenSSH Config** from the sidebar or Preferences. Search aliases, move with the arrow keys, and press Return. Register another config file, then use **Edit directives** to add, change, or remove global settings, `Host` sections, and their directives in the app. `Match` sections and comments are preserved. Selecting an alias fills **Name** with the alias and **Hostname / IP**, **User**, **Port**, and **Key** with resolved values in editable fields while retaining the alias for OpenSSH rules. Edit any value directly if needed. Choose **Use address** to move the resolved address into the connection field. Clear a value to use the OpenSSH setting again. On macOS, PromeFTP follows OpenSSH’s settings for keys, known hosts, jump hosts, and proxy commands. Windows requires the OpenSSH Client to resolve configuration and uses ssh2 for direct connections. Use a bookmark without `ProxyJump`, `ProxyCommand`, `HostKeyAlias` or `RemoteCommand` on Windows. Port forwarding is disabled.

If a server reports `no matching key exchange method found`, PromeFTP offers **Configure SSH**. The editor opens a matching `Host` section. **Add KEX compatibility** adds the offered SHA-1 algorithm only to that host; save the config and reconnect. The algorithm is appended to OpenSSH’s defaults where possible, so stronger algorithms remain preferred. Legacy SHA-1 algorithms are weaker and should be enabled only for servers that require them.

Only a configured identity file that exists on this computer is copied into the **Key** field. If OpenSSH reports a missing default key such as `~/.ssh/id_rsa`, the field stays empty and OpenSSH can continue with its configured identities or agent. Correct the path in SSH config if that file is meant to be used.

When a gateway login contains multiple `@` characters, **Split address** separates the destination at the last `@` and preserves the rest as the username. Use the format your gateway administrator provides.

## SSH and terminal settings

![Preview the font and size under Settings → Terminal before saving.](assets/guide/en/terminal.png)

*Preview the font and size under Settings → Terminal before saving.*

Use **⌘T** for a local login shell on macOS or Windows PowerShell on Windows. Remote SSH uses the account’s shell and server-side configuration. A Zsh account loads its own Oh My Zsh configuration when installed and configured. Install a compatible font on your computer to render its prompt glyphs.

Open **Preferences → Terminal** to choose System Monospace, select an installed font family, or enter a custom family, preview it, set size, adjust terminal opacity, and configure Option as Meta on macOS. Lower opacity reveals the desktop wallpaper through the active terminal. Scrollback defaults to 20,000 lines. **Unlimited scrollback** keeps output in memory for the current session without a configured line limit. Long sessions can use substantial memory, and xterm.js imposes its own buffer ceiling. Enabling it cannot restore already discarded output. **Clear Buffer** keeps the current cursor line. Use **⌘F** to search output, **Copy Screen** in the pane toolbar or terminal menu to copy the rows on screen (what you scrolled to), **Copy All Output** in the terminal menu to copy the whole buffer, and **⌘+**, **⌘−**, or **⌘0** to change text size.

<a id="snippets-guide"></a>

### Snippets

![Choose Add to save a command or the pencil to edit it. The example df -h shows disk usage.](assets/guide/en/snippets.png)

*Choose Add to save a command or the pencil to edit it. The example df -h shows disk usage.*

Open **Snippets** from the sidebar to manage saved commands. Use the pencil button to edit a saved snippet and **Save Changes** to replace it. Save a command for all terminals or **This connection**, then search and press Return to paste it. Review the command in the terminal before running it. **⌘P** (or **⌘⇧P**) opens Snippets in the focused terminal, including while a non-Latin input source such as Korean is active. Terminal Triggers open from their toolbar button. **Preferences → Shortcuts** lists the available bindings.

See [Agent setup](AGENTS.md) to give a local AI agent access to selected bookmarks. Agent access is off by default. SFTP listing and downloads are separate grants; SSH commands run with the remote account's permissions.

For a selected client, **Automatic access for new bookmarks** applies when you create a bookmark in the chosen folder. Manage existing grants under **Bookmark access**.

In the one-time token window, choose **Save for installed skills** to let the CLI read a local token automatically. macOS stores it in a plain-text `0600` file. Windows protects it with the Windows user account. The token is never written into skill files. **Forget saved token** removes it, and revoking its client also removes it. Otherwise, choose **Copy Token** and provide it to your agent runtime as `PROMEFTP_AGENT_TOKEN`. PromeFTP cannot show the token after the window closes. The clipboard does not clear on a timer.

## Terminal triggers

Select text in a local or SSH terminal, then right-click and choose **Create Trigger from Selection…**. PromeFTP turns the selection into an RE2 pattern by escaping punctuation and representing line breaks with `\n`. Edit the pattern if you want to match a variable part of the output. Use **This connection** to apply the rule to terminals opened with the same connection, or **All sessions** to share it across terminals.

Triggers watch new output after authentication, including prompts without a final newline. For each trigger, choose **Notify only**, **Ask me for input**, or **Send saved response**. Ask mode shows a single-line input field in the matching terminal pane. Send mode accepts multiple lines and sends Return after each line when the pattern matches, including on completed lines such as login banners. Test patterns with **Notify only** first. A printed file can also trigger a response. Use the trigger toggle in the manager popup to pause or resume a rule. Choose **This connection** or **All sessions** as the scope. A match appears in the pane's **Triggers** activity. Open the manager with the trigger button next to Snippets or from the terminal context menu; selected text pre-fills the pattern. Rules are stored locally. Recent matches belong to the open pane.

## SFTP

![Drag inventory.csv from Local on the left to Staging on the right to upload it.](assets/guide/en/sftp.png)

*Drag inventory.csv from Local on the left to Staging on the right to upload it.*

The left panel opens your local home directory. The remote panel opens the server’s initial directory after authentication. Click a breadcrumb or the blank part of the path bar to navigate. Use the star to save the current folder, the bookmark button to open saved folders, and the clock for recent paths. Local favorites are shared across local panels; remote favorites are saved per connection on this computer. Right-click a favorite to rename it, change its color (gray by default), or edit its path; a favorite folder shows its color as a bar in the file list and the folder tree. The tree button opens folder navigation. When the tree is open, it opens the current folder's branch and scrolls to it; the **Show current folder in tree** button at the top of the tree does the same and also moves keyboard focus there. **..** moves to the parent folder. The mouse Back and Forward buttons revisit paths in the panel under the pointer; local and remote histories are separate. Hidden files show by default. Add folders from either local or remote toolbar; use **Refresh** or a folder’s context menu to refresh it. Shift selects a range and ⌘ adds or removes individual selections. Click unused space in a file list to clear its selection.

Press **⌘F** or the magnifier in a panel to filter the folder on screen by name. Every word must appear in the name, case does not matter, and `*` or `?` match a whole name, as in `*.log`. The count shows how many items match. Esc clears the filter, and Esc again closes it. The filter stays when you open another folder, and it applies to that folder's rows. The filter only hides rows; it does not search subfolders.

Each panel shows its most used buttons. The others are in the **More** menu (…). To choose the buttons, right-click a panel's title bar and check or uncheck them, or choose **Customize Toolbar…** from the More menu to also change their order. Local and remote panels each have their own setting, and every panel of that kind follows it. **Restore Defaults** brings back the original set. By default, new folders, splits, hidden files and folder comparison are in the More menu; splits are also in the right-click menu of a local panel's empty space.

Each panel can show size, modification time, and file type beside each item. Use the column chooser or right-click a heading to show or hide optional columns. Select a column heading to sort by it; select the same heading again to reverse the order. Folders stay grouped before files. Right-click a file for actions: local files can be opened, edited in the text editor (Notepad on Windows), revealed in Finder or File Explorer, copied, renamed, moved to Trash, or inspected. Remote files can be downloaded, edited in the text editor (Notepad on Windows) and uploaded back after you close the editor app, renamed, deleted, or inspected. Right-click a file or folder and choose **Copy Path** to copy its full path.

Drag a selection to another panel or use the transfer arrows. Split the remote area to open more remote connections with one shared local browser. Drag between remote panels in the same tab to copy through a temporary directory on your computer. The source stays in place. File operations reuse the authenticated SFTP connection. A new connection or reconnect can require authentication again.

When uploading to an existing remote file, choose **Skip**, **Replace**, **Keep Both** or **Replace if Newer**. Replacement happens after the new file has transferred. The server may reject the replacement. Replace if Newer skips files when either timestamp is missing or both fall in the same second. The connection status displays transfer progress and errors.

## Tabs, splits, and workspaces

![Use + to save the layout. Select Web team to reopen a saved workspace.](assets/guide/en/workspace.png)

*Use + to save the layout. Select Web team to reopen a saved workspace.*

Right-click a tab to rename it, group it, or color it. **Tab Color…** opens a swatch dialog with Default, 12 colors, and a custom color swatch. **Workspace Color…** (shown for a tab in a workspace) opens the same dialog and applies the color to every tab in that workspace. Right-click a group label to rename it or ungroup its tabs. Use the compact group selector at the right of the tab bar to show all tabs, ungrouped tabs, or only one named group. Return saves an edited name and Escape cancels. Drag tabs to reorder or group them. Drop a terminal on an edge to split it. Use the pane handle to move a live pane, or use **⌘D** and **⌘⇧D** to open a new connection to the right or below. The split picker starts with **New Connection**, followed by searchable saved hosts and aliases.

Choose **Workspaces** in the sidebar to filter and open saved layouts. Select the **+** button there (or the Workspaces button in the title bar) and select tabs or an entire tab group before saving. A workspace stores tab names, groups, colors, order, pane sizes and directions, connection settings, and SFTP paths. Opening a saved workspace appends its layout while your current connections continue running, and its tabs open as one tab group named after the workspace. Group saved workspaces into folders from the **+** folder button: right-click a folder to rename or remove it (removing it moves its workspaces to the top level), drag a workspace onto a folder, or right-click a workspace and choose **Move to**. Restored connections authenticate again. Terminal output and running processes are outside the saved layout. Right-click a workspace and choose **Update with Open Tabs…** to replace the snapshot, or enable **Auto-Update** to track changes in the linked window. Right-click a tab and select **Duplicate Tab** to reopen its pane layout and connections.

## Host keys and PAM

![Under Authentication, use Add Rule for a fixed reply and Add OTP for a rotating code.](assets/guide/en/pam.png)

*Under Authentication, use Add Rule for a fixed reply and Add OTP for a rotating code.*

**Preferences → Authentication** controls whether saved PAM answers are loaded. On macOS it also controls OpenSSH Keychain access. On macOS, PromeFTP stores newly saved SSH passwords and PAM answers as plain text in its local profile file, protected by macOS user file permissions only. Anyone with access to your account or a copy of that file can read them. Older encrypted values are converted when first used; that one-time migration may ask for Keychain access. OpenSSH identities, agents, and external jump-host configurations may independently use Keychain.

When OpenSSH requests host verification, compare the displayed fingerprint with one supplied by your administrator before trusting it. **Don’t ask again for this server, even if its key changes** remembers the address and port. PromeFTP then accepts that server's key without asking, even when the key differs from the one you trusted, and the tab shows that a changed key was accepted. Leave it unchecked to verify each new key yourself. A changed key can be a sign of a man-in-the-middle attack. On macOS, if `~/.ssh/known_hosts` still holds an older key for the server, OpenSSH itself stops the connection before PromeFTP is asked.

OpenSSH keyboard-interactive authentication can show password, OTP, or other PAM questions. Respond when the input appears. **Save answer** stores a reusable response after successful authentication. Its checkbox remembers your last choice. In **Preferences → Authentication**, manage saved answers, control whether they send automatically, or move an answer to **Global PAM Rules**. Turn off **Send saved answers automatically** if you want to review a filled response before sending.

Global rules use exact questions or RE2 regular expressions. For example, `^Password:$` matches that whole prompt, and `\n` matches a line break inside a question. Rules send a fixed reply once per matching question per connection. Connection-specific rules and saved replies take priority. Use global rules only for answers appropriate across the hosts you connect to. Leave one-time codes unsaved. **Authentication Activity** shows the question, time, and rule source for automatic replies.

## Built-in TOTP and OTP commands

![Select Built-in TOTP. Enable Use for all hosts only when those hosts use the same authenticator.](assets/guide/en/otp.png)

*Select Built-in TOTP. Enable Use for all hosts only when those hosts use the same authenticator.*

In **Preferences → Authentication → OTP Commands → Add OTP…**, choose **Built-in TOTP**. Enter a Base32 key or `otpauth://totp` URI and a current code from the original authenticator. Set the question pattern and save. PromeFTP protects the key with system storage. For supported Mac Keychain entries, import on the original Mac. Converting a saved command to built-in TOTP removes both platform commands.

For a one-time code question, you can save commands that print the current code, such as `otp code pam` from a local OTP tool. Add them in **Preferences → Authentication → OTP Commands**. Each has a name, the command, and the question it answers, matched exactly or with a regular expression. **Test** runs the command once and shows the code so you can compare it with your phone app. To write the question pattern, paste the question the server shows into **Test question** and choose **Make Pattern from Sample**; the live result shows whether it matches. For a step-by-step setup, see the [OTP setup guide](https://www.promleeblog.com/blog/post/514-oathtool-totp-macos).

Choose a command for a bookmark in its **Options → OTP**: the all-host command (the one marked **All hosts**), a specific command, or **Off**. When a bookmark connects and its question matches, PromeFTP runs the chosen command and answers. If no bookmark choice applies, the all-host command is used. Saved answers are tried first, then OTP commands, then **All-Host Rules**, then the prompt.

When a question appears in the authentication prompt, choose **Use OTP…** to pick a saved command or create one. The question is filled in; **Save and Answer** sets this bookmark to that command and answers the prompt. Agents use the bookmark's OTP command too, with the same choice and the same codes. For an agent, saved answers are tried first, then the OTP command, then All-Host Rules. If the command cannot answer (no matching command, the command fails, or no new code comes in time), the question goes to you as before.

Several tabs of the same host can share one code: PromeFTP answers each tab in turn with the current code. If the server refuses a code that was already used, PromeFTP waits for a new code for each tab in turn (about 30 seconds per tab).

Windows uses Windows PowerShell with `-NoProfile -NonInteractive`. Use **Optional sync command** for the other platform. On macOS, commands run in an interactive login shell (`-ilc`), as in Terminal, so tools on your `PATH` and functions from your shell startup files are found. The command gets no input. The code must be the last non-empty line of its output, 4 to 10 digits; earlier lines, such as shell banners, are ignored. It has 10 seconds. A failed command, a timeout, or other output leaves the question to you. If the same code comes back right after it was used, PromeFTP runs the command again every 2 seconds for up to 35 seconds. On macOS, commands are saved as plain text in your local profile file, so keep secrets out of them. PromeFTP never stores a code: the last code per command lives in memory only. Codes and command output are not written to logs, history or activity; only the reply goes to the server.

## Back up selected settings

In 1.3.4, **Settings → Backup** works without a cloud account or sync folder.

| To transfer | Select on export and restore |
| --- | --- |
| All-host rules and saved answers | **SSH passwords and PAM** |
| External OTP commands and global selection | **OTP commands and global selection** |
| Global built-in TOTP | **OTP commands and global selection** + **Built-in TOTP keys** |

![This example includes both all-host rules and global OTP. The three options above start unchecked.](assets/guide/en/backup.png)

*This example includes both all-host rules and global OTP. The three options above start unchecked.*

1. Select the categories to save. Bookmarks, workspaces, favorites and comparison presets, appearance and shortcuts, and snippets and triggers are selected by default. Review scripts and snippets for embedded secrets.
2. Opt in separately to SSH passwords and PAM, OTP commands and global selection, built-in TOTP keys, and agent folder rules. To carry a global built-in OTP to another device, include both OTP categories when saving and restoring.
3. Enter and confirm a unique password (12–512 characters). Choose **Save backup…** to write a single encrypted `.pftpbackup` file. Keep the password separately. There is no password recovery.
4. Under **Restore from file**, enter the password and choose **Preview backup…**. Open a trusted file, review the counts, select categories and choose **Restore selected**. The preview expires after five minutes or when settings change.

![Check additions and replacements. Select only the categories you need, then choose Restore selected.](assets/guide/en/restore.png)

*Check additions and replacements. Select only the categories you need, then choose Restore selected.*

Matching IDs are replaced. Items absent from the file stay in place. Back up the destination first if you may need to undo a restore. Active sync can propagate restored settings. New bookmarks can receive automatic agent access under folder rules.

SSH private key files, CLI tokens, individual grants, host trust and history are excluded. Check local paths. Saved SSH credentials require matching direct connections. Register agents with the same unique names before restoring their folder rules. If the backup contains both passwords and TOTP keys, anyone with the file and its password could obtain both factors.

## Cloud sync

![Choose Create in empty folder on the first device and Connect existing folder on the second.](assets/guide/en/sync.png)

*Choose Create in empty folder on the first device and Connect existing folder on the second.*

See [Cloud sync and OTP migration](CLOUD-SYNC.md) for per-device settings, conflicts and recovery.

1. In **Preferences → Sync**, enter a sync password of at least 12 characters. Prepare a dedicated empty OneDrive or Google Drive folder. Keep it available offline on every device. PromeFTP encrypts data before the drive client syncs it.
2. Choose categories and select the folder with **Create in empty folder…**. The defaults cover bookmarks, workspaces, favorites, comparison presets, appearance, shortcuts, snippets and triggers. SSH passwords and PAM, OTP commands, built-in TOTP keys, agent folder rules and selected private keys require separate choices. Agent tokens and trusted host keys stay local.
3. After the drive client finishes syncing, use the same password and **Connect existing folder…** on the other device. Choose **Sync now** to run a check. Review incoming commands and permissions, choose a version for each conflict and click **Apply reviewed changes**. To recover a local snapshot, select it under **Local backups** and choose **Restore**.

## Preferences and About

On macOS, Sparkle supports automatic installation. Installed Windows builds offer **Download updates automatically** and ask before restarting. Updates wait for sessions, transfers and saves. For a Windows ZIP build, quit the app and replace the extracted folder with the new ZIP contents.

Open **PromeFTP → Preferences…** or press **⌘,**. General contains language, appearance, and SSH config. Terminal contains font and buffer options. Authentication manages PAM answers and Shortcuts lists key bindings. Open **About** for the version, build, update controls and last check, and license notices.

Use **Preferences → General → Language** to select English, Korean, Japanese, Simplified Chinese, or the system language. Click **Save** to apply the language while your connections stay open. Server output and prompts remain in their original language.

## SFTP transfer queue and folder comparison

Open **Compare folders** from a remote pane to compare the current folders. Choose the direction or another connected remote pane, select files, and queue them. Files only at the destination are preserved. The **Transfers** drawer opens when you queue work and lists only running, paused, failed, and interrupted transfers, with pause, cancel, and retry controls. Finished transfers leave the list and are kept for 30 days in the drawer's **History** tab, which you can search. The drawer closes by itself when everything succeeds; the Transfers toolbar button shows a count, in red when something failed. If transfers were interrupted when the app last quit, a notice appears at startup. Reconnect to the matching endpoint before retrying interrupted work. Remote Keep Both requires the OpenSSH hard-link extension.
