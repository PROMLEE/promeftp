**English** · [한국어](ko/INSTALL.md) · [日本語](ja/INSTALL.md) · [简体中文](zh-CN/INSTALL.md)  |  [PromeFTP](../README.md)

# Install and update PromeFTP

For Windows x64, see the [Windows guide](WINDOWS.md).

PromeFTP 1.3.5 for Mac requires macOS 13 or later on an Apple Silicon Mac. [GitHub release](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.5)

## Install

Use the DMG for a manual installation. Sparkle uses `PromeFTP-1.3.5-macos-arm64.zip` for in-app updates.

1. Download `PromeFTP-1.3.5-macos-arm64.dmg` from Assets. The matching `.sha256` file is available on the same release.
2. To verify the download, save both files in the same folder and run this command there. Continue only if the result is `OK`.

   ```sh
   shasum -a 256 -c PromeFTP-1.3.5-macos-arm64.dmg.sha256
   ```

3. Open the DMG and drag **PromeFTP** into **Applications**. Eject the disk image.
4. Launch PromeFTP from Applications.

## First launch on macOS

The release is signed with the persistent PromeFTP certificate. It has no Apple notarization. If macOS says it cannot verify the developer or check the app for malicious software, confirm you downloaded the official build before continuing.

1. Dismiss the alert, then open **System Settings → Privacy & Security**.
2. Under **Security**, click **Open Anyway** next to the PromeFTP message.
3. Confirm the app name and approve the launch. macOS may ask for your login password or Touch ID.

If the button is missing, launch PromeFTP from Applications again and return to Settings. If macOS reports the app as damaged or harmful, stop and check the download. Managed Macs may restrict this action. [Apple’s macOS instructions](https://support.apple.com/en-us/102445)

## Permissions and updates

SFTP can trigger normal macOS prompts when you browse protected local folders. New saved SSH passwords and PAM answers are stored in PromeFTP's local profile file and do not use **PromeFTP Safe Storage**. Values saved by older builds are converted when first read; that one-time migration may trigger a Keychain prompt. SSH private keys and OpenSSH-managed identities remain under OpenSSH management.

Open **PromeFTP → Check for Updates…** or **Preferences → About** to check manually. Automatic updates are optional and off by default on a fresh install. Close active SSH, SFTP, and local shell sessions before a manual update. Automatic installation waits for active sessions and pending writes. Sparkle verifies both the feed and the update archive before installing.

Version 0.0.9 can upgrade to 1.3.5 through its existing feed. Versions 1.0.0 and later read the stable feed. You can also quit the old app and replace it in Applications with the official DMG. The app continues using the same local settings and signing identity.

For update behavior and signature details, see [PromeFTP updates](UPDATES.md). If launch or download still fails, see [Troubleshooting](TROUBLESHOOTING.md#macos-blocks-launch-or-the-update-does-not-appear).
