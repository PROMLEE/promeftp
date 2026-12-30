[English](README.md) · [한국어](README.ko.md) · **日本語** · [简体中文](README.zh-CN.md)

<div align="center">
  <h1>PromeFTP</h1>
  <p><strong>Mac と Windows で SSH ターミナルと SFTP ファイル転送を一つの画面に。</strong></p>
  <p><a href="https://github.com/PROMLEE/promeftp/releases/latest">ダウンロード</a> · <a href="docs/INSTALL.ja.md">インストール</a> · <a href="docs/USAGE.ja.md">使い方</a></p>
  <p>macOS 13 以降（Apple Silicon） · Windows x64 · MIT ライセンス · 安定版 1.3.3</p>
</div>

![左にローカルファイル、右にテストサーバーのファイルを表示した SFTP 画面](docs/assets/sftp.png)

## できること

- 複数の SSH 接続をタブで切り替え、上下左右に分割できます。接続中のペインもドラッグで移動できます。
- フォルダーを比較し、必要なファイルだけを転送キューに追加できます。ペイン間のドラッグにも対応しています。
- OpenSSH の別名を検索し、実際の接続先、ユーザー、ポートを確認して個別に変更できます。
- ブックマークをフォルダーに整理し、履歴から再接続できます。タブやペインの配置はワークスペースに保存できます。
- ホスト鍵を照合し、対話認証の質問に回答できます。保存した回答や全ホスト共通の PAM ルールも管理できます。
- フォントや出力の保持行数を調整し、⌘P でスニペットを呼び出せます。SSH ツールバーからトリガーも設定できます。
- AI エージェントごとに SSH コマンドと SFTP のアクセス範囲を指定し、操作履歴を確認できます。
- 自分のクラウドドライブを使って設定を暗号化して同期できます。初期状態では無効です。

## インストールと初回接続

[1.3.3 の配布ページ](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.3)から本体と対応する SHA-256 ファイルを取得し、照合してください。

- **Apple Silicon 搭載 Mac（macOS 13 以降）** では [DMG](https://github.com/PROMLEE/promeftp/releases/download/v1.3.3/PromeFTP-1.3.3-macos-arm64.dmg) を開き、アプリケーションにドラッグします。自己署名版で Apple の公証は受けていません。[初回起動の手順](docs/INSTALL.ja.md)を確認してください。
- **Windows 10 22H2 または Windows 11（x64）** では OpenSSH クライアントを有効にして、[EXE](https://github.com/PROMLEE/promeftp/releases/download/v1.3.3/PromeFTP-1.3.3-windows-x64-setup.exe) を実行するか [ZIP](https://github.com/PROMLEE/promeftp/releases/download/v1.3.3/PromeFTP-1.3.3-windows-x64.zip) を展開します。Authenticode 署名はありません。自動ダウンロードを利用するには 1.3.3 の EXE を一度手動でインストールします。ZIP 版は手動更新です。

Mac では **⌘N**、Windows では **Ctrl+N** を押し、ホストを入力して **SSH** または **SFTP** を選びます。既存の別名はサイドバーの OpenSSH 設定から選べます。Windows は ssh2 による直接接続に対応し、`ProxyJump`、`ProxyCommand`、`HostKeyAlias`、`RemoteCommand` は使用できません。

## AI エージェントを接続する

**設定 → エージェント** から Codex、Claude Code、Cursor、Gemini CLI、GitHub Copilot CLI 向けの[スキル](skills/promeftp/SKILL.md)をユーザー単位またはプロジェクト単位で導入できます。スキルに含まれるのは操作手順のみです。

ローカルアクセスを有効にし、任意の名前でクライアントを登録します。一度だけ表示されるトークンを保存するか、`PROMEFTP_AGENT_TOKEN` で渡します。クライアントとブックマークを選び、必要なコマンドやパスだけを許可します。CLI の使用中はアプリを起動しておきます。

## ガイド

- [Mac へのインストール](docs/INSTALL.ja.md) · [Windows の導入とビルド](docs/WINDOWS.ja.md) · [更新](docs/UPDATES.ja.md)
- [使い方](docs/USAGE.ja.md) · [機能と制限](docs/FEATURES.ja.md) · [トラブルシューティング](docs/TROUBLESHOOTING.ja.md)
- [エージェントの権限と認証](docs/AGENTS.ja.md) · [クラウド同期](docs/CLOUD-SYNC.ja.md) · [プライバシーとセキュリティ](SECURITY.ja.md)
- [変更点](docs/releases/1.3.3.md) · [リリース手順](docs/RELEASE.md) · [文書索引](llms.txt) · [開発予定](TODO.md) · [不具合の報告](https://github.com/PROMLEE/promeftp/issues)

## キーボードショートカット

Windows では ⌘ を Ctrl、⇧ を Shift に読み替えてください。全一覧は **設定 → ショートカット** にあります。

| キー | 操作 |
| --- | --- |
| ⌘N / ⌘T | 新規ホスト / ローカルシェル |
| ⌘⇧N | 独立したタブを持つ新規ウインドウ |
| ⌘D / ⌘⇧D | 右 / 下に分割 |
| ⌘P / ⌘F | スニペット / ターミナル出力の検索または SFTP 一覧の絞り込み |
| ⌘K | カーソル行を残してバッファを消去 |
| ⌘, | 設定を開く |

## ライセンス

Copyright © 2026 Promlee。ソースコードはこのリポジトリで公開しています。[MIT ライセンス](LICENSE)に従い、著作権表示と許諾文を含めれば、個人利用、商用利用、改変、再配布が可能です。第三者のコンポーネントには[個別の条件](THIRD-PARTY-NOTICES.md)が適用されます。
