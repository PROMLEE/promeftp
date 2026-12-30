**English** · [한국어](ko/CLOUD-SYNC.md) · [日本語](ja/CLOUD-SYNC.md) · [简体中文](zh-CN/CLOUD-SYNC.md)  |  [PromeFTP](../README.md)

# Sync settings between Mac and Windows

PromeFTP writes encrypted settings to a folder you choose. OneDrive, Google Drive or another desktop sync client moves those files between computers. Sync is off by default.

## Connect two computers

![Choose Create in empty folder on the first device and Connect existing folder on the second.](assets/guide/en/sync.png)

*Choose Create in empty folder on the first device and Connect existing folder on the second.*

1. On the computer with the settings you want to share, create a dedicated empty folder in your cloud drive. Make it available offline on both devices. Never share the entire PromeFTP app data directory.
2. In **Settings → Sync**, enter a unique passphrase of at least 12 characters. Select the categories to share. Review SSH passwords and PAM answers, OTP commands, TOTP keys, agent folder rules and private keys separately.
3. Choose **Create in empty folder…** and select that folder. Wait until your drive client has uploaded `vault.json` and the device's `.pftp` file.
4. On the other computer, select the categories and enter the same passphrase. Choose **Connect existing folder…** and select the synced folder. Review commands, destinations and permissions before applying changes.
5. Use **Sync now** to check immediately. While open, the app writes changes after about 1.4 seconds and checks the folder every 30 seconds. The last check time tells you when PromeFTP read the local folder. Check the drive client to confirm upload.

To change categories, finish syncing, disconnect and reconnect to the existing folder with the new selection. Disconnecting leaves both local settings and cloud files in place.

## What needs attention on each computer

| Setting | What to check |
| --- | --- |
| Paths | Paths under your home folder are mapped relative to home for SSH keys and config, local SFTP favorites, comparisons and workspaces. Move machine-specific paths under home where possible. SSH config contents and SFTP files are separate. |
| Passwords and PAM | Direct connections need a matching host, user and port. Specify the login name in the bookmark. Check how broadly a global prompt rule matches before accepting it. |
| [Agent access](AGENTS.md) | Register clients separately using the same unique names. Approved folder rules apply to new bookmarks. Existing individual grants, tokens and host trust remain local. |
| Private keys | Enable the category and use **Add private key…** to select each file. Save it under a new name on the receiving computer and verify the bookmark path. Existing files are preserved. |
| External OTP commands | In **Settings → Authentication → OTP commands**, set each platform's command. Mac uses a login shell and Windows uses PowerShell. Install dependencies on each device. Secrets embedded in commands travel with the command text. |

## Share built-in TOTP

Select **Built-in TOTP keys** on both computers. To share the global choice too, enable **OTP commands and global selection** on both. Finish any pending reviews before editing. Set both system clocks to update automatically.

For a new entry, choose **Add OTP command → Built-in TOTP**. Enter the original Base32 key or an `otpauth://totp/` URI. A current one-time code alone cannot recreate the key. Defaults are SHA1, six digits and 30 seconds. URIs also support SHA256 or SHA512, eight digits and a 60-second period. HOTP is unsupported. Set a specific PAM prompt, especially for a global entry, and compare a test code with your authenticator.

### Convert a saved command

On version 1.3.1 or later, edit the existing entry under **Settings → Authentication → OTP commands** and select **Built-in TOTP**. If PromeFTP recognizes a key in an existing `oathtool` command, leave the key field empty. Otherwise supply the original key or URI and a current verification code, or use the Mac import below. Test and save.

The built-in key replaces both platforms' commands while preserving bookmark references, global selection and the PAM question. Earlier backups may retain the old command. Review and approve the change on the second computer. Each device encrypts its own copy and generates codes locally.

### Import from Mac Keychain

From 1.3.2, a command such as `otp code pam` can use a Mac Keychain generic password containing a Base32 key or TOTP URI.

1. On the original Mac, search Keychain Access for `pam`. Check the service and account without revealing the password. One field must contain the label.
2. Edit the entry and select **Built-in TOTP → Import from Mac Keychain**. Enter the exact service and verify the prefilled account.
3. Generate a current code with the existing command on the Mac. Enter it in PromeFTP, choose **Import TOTP**, review the item and sync scope, then authorize Keychain access if prompted.
4. Approve the change on Windows. No external OTP utility is needed there.

Import leaves the Keychain item in place and does not run the script. Cancellation or a code mismatch preserves the old command. Separately encrypted data is unsupported.

## Conflicts, recovery and privacy

Changes to different items merge. For conflicting edits to one item, choose the version to keep in **Sync**. Pending reviews pause application of changes. If the folder becomes unavailable, local settings remain accessible and the app retries on the next check.

Each device keeps up to ten local backups. Restoring one propagates changes in the selected categories to other devices. Sync files and backups use AES-256-GCM with a key derived using scrypt. Automatic unlock uses OS secure storage. Keep your passphrase safe. A lost passphrase cannot be recovered from the cloud files.

Anyone with the vault and passphrase can read or change the shared settings. Including passwords and TOTP keys together exposes both factors if the vault is compromised. Local storage still follows the [platform's privacy rules](../SECURITY.md), including plain-text credentials in the Mac profile.
