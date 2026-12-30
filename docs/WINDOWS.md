**English** · [한국어](ko/WINDOWS.md) · [日本語](ja/WINDOWS.md) · [简体中文](zh-CN/WINDOWS.md)  |  [PromeFTP](../README.md)

# PromeFTP 1.3.3 · Windows x64

Use Windows 10 (22H2) or Windows 11 x64 with the Windows OpenSSH Client optional feature installed. PromeFTP calls System32/OpenSSH/ssh.exe for configuration and ssh-keygen.exe for known hosts. Install the optional feature from Windows Settings if either command is missing.

## Install

Choose one package from the [1.3.3 release](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.3) and download its matching `.sha256` file.

| Package | File | Updates |
| --- | --- | --- |
| Per-user installer | `PromeFTP-1.3.3-windows-x64-setup.exe` | In-app at the default location |
| Portable ZIP | `PromeFTP-1.3.3-windows-x64.zip` | Manual replacement |

Windows builds have no Authenticode signature. In PowerShell, open the download folder and run the following check. For the portable package, set `$file` to the ZIP filename instead.

```powershell
$file = 'PromeFTP-1.3.3-windows-x64-setup.exe'
$expected = ((Get-Content "$file.sha256" -Raw -ErrorAction Stop) -split '\s+')[0]
(Get-FileHash $file -Algorithm SHA256 -ErrorAction Stop).Hash -eq $expected
```

Continue only if the result is `True`. Quit any older version before installing.

- Run the installer for your Windows account and open PromeFTP from Start. Keep the default location (`%LOCALAPPDATA%\Programs\PromeFTP`) to enable future in-app updates.
- For the portable package, extract the entire ZIP and run `PromeFTP.exe` from its folder. Both builds use the same Windows profile.

## Update

The default per-user installation checks for updates 15 seconds after launch and every six hours. In **Settings → About**, turn off **Download updates automatically** or use **Check Now**. The updater verifies the Ed25519 signature of the Windows manifest and checks the installer size and SHA-256 digest. It rejects older releases.

Choose **Install and restart** when ready. Finish SSH, SFTP, local or agent sessions, transfers and pending saves first. **Later** leaves the downloaded installer in the local cache for the next check. The installer waits for PromeFTP to exit before replacing files and starting the app again. The profile directory remains separate.

For a ZIP or nonstandard location, **Check Now** offers a link to the release page when a newer version exists. Replace the extracted folder manually. The Mac edition continues to use Sparkle.

## Connections and agents

- Use direct SSH or SFTP bookmarks. HostName, User, Port and IdentityFile come from Windows OpenSSH configuration. The SSH transport is ssh2. ProxyJump, ProxyCommand, HostKeyAlias and RemoteCommand are rejected. The Windows backend does not reproduce all OpenSSH policy directives, external agents, hardware keys or keychain integration.
- Local terminals open Windows PowerShell. Built-in TOTP accepts a Base32 secret or a TOTP provisioning URI in Settings → Authentication. Select **Built-in TOTP keys** on both devices to share keys through encrypted sync. **OTP commands and global selection** also shares the default choice. External OTP commands use Windows PowerShell without loading a profile. Provide the full command path if necessary and print only the current code on the final line. Set the global default under Settings → Authentication.
- Choose an agent and folder under Settings → Agents. A new bookmark saved to that folder receives the configured grant. Review the grant before enabling saved authentication. Existing bookmarks and moves do not receive new grants.
- Use the CLI path shown in Settings. The default PowerShell invocation is `& "$env:LOCALAPPDATA\Programs\PromeFTP\bin\promeftp.exe" profiles list --json`. The CLI uses a local named pipe. Saved CLI tokens and profile data are encrypted for the signed-in Windows account. Processes running as that user may access them. Uninstalling leaves profile data under %APPDATA%\PromeFTP.
- Ctrl replaces Command for app shortcuts. Ctrl+C without a terminal selection sends an interrupt. In file panes, use drive paths such as C:/Users or select a folder using the picker.

## Build

Install Node 24, Go, NSIS and Windows OpenSSH Client. Add makensis to PATH. Run `npm ci --ignore-scripts` and `npm run build:windows`. Output goes to dist/windows-1.3.3. The same script runs on macOS with Go, makensis, unzip and zip. The Windows desktop workflow installs the package in a fresh Windows runner and exercises the GUI bridge and CLI.
