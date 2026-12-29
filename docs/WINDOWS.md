# PromeFTP 1.3.0 · Windows x64

Use Windows 10 (22H2) or Windows 11 x64 with the Windows OpenSSH Client optional feature installed. PromeFTP calls System32/OpenSSH/ssh.exe for configuration and ssh-keygen.exe for known hosts. Install the optional feature from Windows Settings if either command is missing.

## Install

1. Download the installer or ZIP and its checksum from the [1.3.0 release](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.0).
2. Compare the SHA-256 from PowerShell `Get-FileHash .\PromeFTP-1.3.0-windows-x64-setup.exe` with the included checksum. Windows builds have no Authenticode signature.
3. Run the installer for your Windows account and open PromeFTP from Start. Alternatively, extract the portable ZIP and run PromeFTP.exe from its folder. Both builds use the same Windows profile.
4. Close the app before installing a newer build. Install updates manually. Sparkle updates remain macOS-only.

## Connections and agents

- Use direct SSH or SFTP bookmarks. HostName, User, Port and IdentityFile come from Windows OpenSSH configuration. The SSH transport is ssh2. ProxyJump, ProxyCommand, HostKeyAlias and RemoteCommand are rejected. The Windows backend does not reproduce all OpenSSH policy directives, external agents, hardware keys or keychain integration.
- Local terminals open Windows PowerShell. Built-in TOTP accepts a Base32 secret or a TOTP provisioning URI in Settings → Authentication. Select **Built-in TOTP keys** on both devices to share keys through encrypted sync. **OTP commands and global selection** also shares the default choice. External OTP commands use Windows PowerShell without loading a profile. Provide the full command path if necessary and print only the current code on the final line. Set the global default under Settings → Authentication.
- Choose an agent and folder under Settings → Agents. A new bookmark saved to that folder receives the configured grant. Review the grant before enabling saved authentication. Existing bookmarks and moves do not receive new grants.
- Use the CLI path shown in Settings. The default PowerShell invocation is `& "$env:LOCALAPPDATA\Programs\PromeFTP\bin\promeftp.exe" profiles list --json`. The CLI uses a local named pipe. Saved CLI tokens and profile data are encrypted for the signed-in Windows account. Processes running as that user may access them. Uninstalling leaves profile data under %APPDATA%\PromeFTP.
- Ctrl replaces Command for app shortcuts. Ctrl+C without a terminal selection sends an interrupt. In file panes, use drive paths such as C:/Users or select a folder using the picker.

## Build

Install Node 24, Go, NSIS and Windows OpenSSH Client. Add makensis to PATH. Run `npm ci --ignore-scripts` and `npm run build:windows`. Output goes to dist/windows-1.3.0. The same script runs on macOS with Go, makensis, unzip and zip. The Windows desktop workflow installs the package in a fresh Windows runner and exercises the GUI bridge and CLI.
