**English** · [한국어](ko/UPDATES.md) · [日本語](ja/UPDATES.md) · [简体中文](zh-CN/UPDATES.md)  |  [PromeFTP](../README.md)

# Updating PromeFTP

[Download 1.3.5](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.5) · [Release notes](releases/1.3.5.md) · [Mac installation](INSTALL.md) · [Windows installation](WINDOWS.md)

| Current installation | Next step |
| --- | --- |
| Mac, Apple Silicon | Finish active work and choose **PromeFTP → Check for Updates…**. If the update fails, quit and replace the app in Applications using the verified DMG. |
| Windows x64, before 1.3.3 | Quit and run the 1.3.5 setup EXE manually once to enable in-app updates. |
| Windows x64, installed with the 1.3.3 EXE | Choose **Settings → About → Check Now** or leave automatic downloads enabled. |
| Windows x64, extracted ZIP | A manual check can open the release page. Download and extract the new ZIP manually or switch to the installer. |

## Windows

The installed app checks shortly after launch and every six hours when automatic downloads are enabled. Change this setting under **Settings → About**. PromeFTP verifies the signed Windows manifest and checks the downloaded installer's SHA-256 digest. The EXE has no Authenticode signature.

Finish transfers, close active sessions and let pending saves complete. PromeFTP delays the prompt while busy. Choose **Install and restart** to let the installer update the app after it exits, or **Later** to keep working.

## macOS

Both stable and beta feeds offer 1.3.5. **Install updates automatically** is off by default on a fresh Mac install. Enable it to let Sparkle check and download updates. A ready update can install on quit once sessions and pending writes have finished.

Sparkle validates the signed appcast and ZIP archive. The app uses a separate project signing certificate and has no Apple notarization. For a manual download, verify the DMG against its matching SHA-256 file before following the [first-launch instructions](INSTALL.md#first-launch-on-macos).
