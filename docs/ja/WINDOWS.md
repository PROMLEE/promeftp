[English](../WINDOWS.md) · [한국어](../ko/WINDOWS.md) · **日本語** · [简体中文](../zh-CN/WINDOWS.md)  |  [PromeFTP](README.md)

# PromeFTP 1.3.5 を Windows x64 で使う

Windows 10（22H2）または Windows 11 の x64 版が必要です。設定の解決には `System32/OpenSSH/ssh.exe`、既知のホストの確認には `ssh-keygen.exe` を使用します。いずれかがなければ、Windows の設定でオプション機能の OpenSSH クライアントを追加します。

## インストール

[1.3.5 の配布ページ](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.5)から次のいずれかと、対応する `.sha256` を取得します。Windows 版に Authenticode 署名はありません。

- ユーザー別インストーラーは `PromeFTP-1.3.5-windows-x64-setup.exe` です。
- ポータブル版は `PromeFTP-1.3.5-windows-x64.zip` です。

PowerShell で保存先に移動して照合します。ポータブル版では `$file` を ZIP のファイル名に変更します。

```powershell
$file = 'PromeFTP-1.3.5-windows-x64-setup.exe'
$expected = ((Get-Content "$file.sha256" -Raw -ErrorAction Stop) -split '\s+')[0]
(Get-FileHash $file -Algorithm SHA256 -ErrorAction Stop).Hash -eq $expected
```

`True` の場合だけ続行します。旧版を終了してインストーラーを実行し、スタートから起動します。今後アプリ内で更新するには既定の場所（`%LOCALAPPDATA%\Programs\PromeFTP`）を使います。ZIP 版は全体を展開し、その中の `PromeFTP.exe` を実行します。どちらも同じプロファイルを使用します。

## 更新

既定の場所に導入した版は、自動ダウンロードが有効なら起動 15 秒後と以降 6 時間ごとに更新を確認します。**設定 → 情報** で自動ダウンロードを無効にしたり、**今すぐ確認** を選んだりできます。マニフェストの Ed25519 署名とインストーラーのサイズ、SHA-256 を検証し、旧版への更新は拒否します。

SSH、SFTP、ローカルシェル、エージェントのセッション、転送、保存を終えて **インストールして再起動** を選びます。終了後にファイルが置き換わり、アプリが再起動します。プロファイルは別に保持されます。**後で** を選ぶと次の確認までインストーラーをキャッシュします。

ZIP 版や既定以外の場所では、新版があると手動確認から配布ページを開けます。展開先を手動で置き換えてください。

## 接続とエージェント

- Windows OpenSSH から `HostName`、`User`、`Port`、`IdentityFile` を取得し、ssh2 で直接接続します。`ProxyJump`、`ProxyCommand`、`HostKeyAlias`、`RemoteCommand` は拒否されます。OpenSSH のポリシー、外部エージェント、ハードウェア鍵、キーチェーン連携には一部対応していません。
- ローカル端末は Windows PowerShell です。ショートカットでは ⌘ の代わりに Ctrl を使います。端末で選択範囲がないときの Ctrl+C は割り込みです。ファイルペインでは `C:/Users` のようなパスを入力するか、フォルダーを選びます。
- **設定 → 認証** で内蔵 TOTP に Base32 鍵か TOTP URI を登録し、全体の既定値を選べます。共有するには両端末で **内蔵 TOTP 秘密鍵** を選び、既定値も共有する場合は **OTP コマンドと全体設定** を有効にします。外部コマンドはプロファイルを読み込まず PowerShell で実行します。必要に応じて絶対パスを指定し、最終行には現在のコードだけを出力します。
- **設定 → エージェント** でクライアントとフォルダーを選ぶと、そのフォルダーで新規作成したブックマークに権限を付与できます。既存のものや移動したものは対象外です。保存済み認証の使用を許可する前に権限を確認してください。
- CLI は設定に表示されるパスから実行します。既定の例は次のとおりです。

```powershell
& "$env:LOCALAPPDATA\Programs\PromeFTP\bin\promeftp.exe" profiles list --json
```

CLI はローカルの名前付きパイプで通信します。保存したトークンとプロファイルはサインイン中のアカウント用に暗号化されます。同じユーザーで動くプロセスからはアクセスできる場合があります。アンインストール後も `%APPDATA%\PromeFTP` にプロファイルが残ります。

## ビルド

Node 24、Go、NSIS、Windows OpenSSH クライアントを導入し、`makensis` に PATH を通します。`npm ci --ignore-scripts`、`npm run build:windows` の順で実行します。出力先は `dist/windows-1.3.5` です。macOS でも Go、makensis、unzip、zip を用意して同じスクリプトを実行できます。Windows デスクトップのワークフローは新しい Windows 環境でインストールし、GUI ブリッジと CLI をテストします。
