**English** · [한국어](docs/ko/SECURITY.md) · [日本語](docs/ja/SECURITY.md) · [简体中文](docs/zh-CN/SECURITY.md)  |  [PromeFTP](README.md)

# Privacy and security

## Local data

PromeFTP stores bookmarks, connection history, workspace layouts, snippets, preferences, and saved authentication settings on your computer. macOS uses system OpenSSH. Windows uses ssh2 for connections and Windows OpenSSH Client for configuration. Workspace snapshots contain connection and layout details, including SFTP paths. Terminal output is held in memory during the session and is written to a file when you explicitly export a log.

On macOS, saved SSH passwords, PAM answers, and global rule values are stored as plain text in the local profiles file, protected only by local file permissions. Anyone with access to that user account or a copy of the file can read them. PromeFTP does not use Keychain to protect these saved values. Existing encrypted values from older builds are decrypted when first used and converted locally. Successful authentication is required before an answer saved from an authentication prompt is retained. A global rule may send its value to any matching connection, so reserve global rules for replies intended for those hosts.

Windows encrypts the profile and saved CLI token for the signed-in Windows account. Other processes running as that user may still access them. Built-in TOTP keys are encrypted locally on both platforms.

## Network and files

The app connects to the hosts you choose and checks for [updates](docs/UPDATES.md) manually or automatically. [Agent skills](docs/AGENTS.md#skills-and-activity) can also use a signed update feed.

Optional encrypted folder sync uses a folder you select. Your drive provider transfers the encrypted files. PromeFTP does not operate a cloud account service. Sync encryption does not protect plain-text values in the local profile. If you include both passwords and built-in TOTP keys, someone with the vault and its passphrase could obtain both factors. Review incoming commands and access rules before applying them.

Treat a saved local agent token as a credential. Review [client grants and folder rules](docs/AGENTS.md) before allowing access to new bookmarks.

A copy between remote SFTP panels stages the file contents in a temporary directory on your computer. The OS may ask to access protected local folders when you browse them.

## Reporting

For an ordinary bug, use [GitHub Issues](https://github.com/PROMLEE/promeftp/issues) with sample data. For a suspected vulnerability, use [GitHub’s private reporting form](https://github.com/PROMLEE/promeftp/security/advisories/new) if enabled. If private reporting is unavailable, ask for a private contact method without including sensitive details in the issue.
