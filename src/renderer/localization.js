const supportedLocale = locale => {
  const language = String(locale || '').split(/[-_]/)[0].toLowerCase();
  return ({ ko: 'ko', ja: 'ja', zh: 'zh-Hans' })[language] || 'en';
};

const messages = Object.fromEntries(`
Settings restored. Restart the app to refresh.|복원이 완료되었습니다. 변경 사항을 보려면 앱을 다시 시작하세요.|設定を復元しました。アプリを再起動してください。|设置已恢复。请重启应用以刷新。
Use a backup password of 12–512 characters.|백업 암호는 12~512자로 입력하세요.|バックアップのパスワードは12〜512文字で入力してください。|请输入 12 到 512 个字符的备份密码。
Select valid backup categories.|백업할 항목을 선택하세요.|バックアップする項目を選択してください。|请选择有效的备份类别。
Cannot export settings backup.|설정 백업을 저장할 수 없습니다. 저장 경로와 선택 항목을 확인하세요.|バックアップを保存できません。保存先と選択項目を確認してください。|无法保存备份，请检查目标路径和所选类别。
Incorrect backup password or invalid backup file.|백업 암호가 틀렸거나 올바른 백업 파일이 아닙니다.|パスワードが間違っているか、バックアップファイルが無効です。|备份密码错误或备份文件无效。
Preview the backup again.|백업 미리보기를 다시 열어 주세요.|バックアップをもう一度プレビューしてください。|请重新预览备份。
Cannot restore selected settings.|선택한 설정을 복원할 수 없습니다. 북마크와 에이전트 등록 상태를 확인하세요.|選択した設定を復元できません。ブックマークとエージェントの登録を確認してください。|无法恢复所选设置，请检查书签和智能体注册情况。
Backup operation in progress.|백업 작업이 진행 중입니다.|バックアップ操作の処理中です。|正在处理备份操作。
Invalid backup operation.|지원하지 않는 백업 작업입니다.|無効なバックアップ操作です。|无效的备份操作。
No settings to back up.|선택한 항목에 백업할 설정이 없습니다.|選択した項目にバックアップする設定がありません。|所选类别没有可备份的设置。
Use the .pftpbackup file extension.|파일 확장자는 .pftpbackup을 사용하세요.|拡張子に .pftpbackup を使用してください。|请使用 .pftpbackup 文件扩展名。
Download updates automatically|업데이트 자동 다운로드|更新を自動ダウンロード|自动下载更新
Confirm before restarting. Updates wait for sessions, transfers and saves.|설치 전 확인을 요청하며 세션, 전송, 저장이 끝날 때까지 기다립니다.|セッション・転送・保存の終了を待ち、再起動前に確認します。|等待会话、传输和保存结束，重启前会询问。
Download the new ZIP and replace the extracted folder.|새 ZIP 파일을 내려받아 압축을 푼 폴더를 교체하세요.|新しい ZIP をダウンロードし、展開したフォルダーを置き換えてください。|请下载新 ZIP 并替换解压后的文件夹。
PromeFTP is up to date.|최신 버전의 PromeFTP를 사용 중입니다.|PromeFTP は最新です。|PromeFTP 已是最新版本。
Update ready. Finish sessions, transfers and pending saves first.|업데이트가 준비됐습니다. 세션과 전송, 저장 작업이 끝난 뒤 설치할 수 있습니다.|更新の準備ができました。セッション、転送、保存を先に終了してください。|更新已就绪。请先结束会话、传输和保存。
Cannot reach the update feed. Check network and proxy settings.|업데이트 목록을 받을 수 없습니다. 네트워크와 프록시 설정을 확인하세요.|更新情報を取得できません。ネットワークとプロキシの設定を確認してください。|无法获取更新列表。请检查网络和代理设置。
The update feed could not be verified.|업데이트 목록의 형식 또는 서명을 확인할 수 없습니다.|更新情報の形式または署名を確認できません。|无法验证更新列表的格式或签名。
Could not download or save the installer.|설치 파일을 다운로드하거나 저장할 수 없습니다.|インストーラーをダウンロードまたは保存できません。|无法下载或保存安装程序。
Installer verification failed. Installation cancelled.|설치 파일 검증에 실패해 설치를 취소했습니다.|インストーラーの検証に失敗したため、インストールを中止しました。|安装程序验证失败，已取消安装。
Could not start the installer.|설치 프로그램을 시작할 수 없습니다.|インストーラーを起動できません。|无法启动安装程序。
The update is verified. Quit PromeFTP, install and restart?|업데이트 검증을 마쳤습니다. PromeFTP를 종료하고 설치한 뒤 다시 시작할까요?|検証済みです。PromeFTP を終了し、更新後に再起動しますか？|更新已验证。退出 PromeFTP 并安装后重新启动？
Later|나중에|後で|稍后
Install and restart|설치 후 재시작|インストールして再起動|安装并重启
Update ready|업데이트 준비 완료|更新の準備完了|更新已就绪
Checking for updates…|업데이트 확인 중…|更新を確認中…|正在检查更新…
Import from Mac Keychain|Mac 키체인에서 가져오기|Mac のキーチェーンから読み込む|从 Mac 钥匙串导入
Import TOTP|TOTP 가져오기|TOTP を読み込む|导入 TOTP
Import this entry on the original Mac.|기존 OTP를 사용하던 Mac에서 가져오세요.|元の Mac でこの項目を読み込んでください。|请在原 Mac 上导入此项。
Keychain service|키체인 서비스 이름|キーチェーンのサービス名|钥匙串服务名称
Keychain account|키체인 계정|キーチェーンのアカウント|钥匙串账户
Use the service and account shown in Keychain Access. Run the original command for a current code. Saving verifies it before replacing both commands.|키체인 접근 앱에서 서비스 이름과 계정을 확인하세요. 기존 명령의 현재 코드를 입력하면 일치 여부를 확인한 뒤 두 OS의 명령을 대체합니다.|キーチェーンアクセスでサービス名とアカウントを確認してください。元のコマンドの現在のコードを検証して両方のコマンドを置き換えます。|请在钥匙串访问中确认服务和账户。验证原命令的当前验证码后会替换两个系统的命令。
Import this Keychain item as built-in TOTP?|이 키체인 항목을 내장 TOTP로 가져올까요?|この項目を内蔵 TOTP として読み込みますか？|将此钥匙串项目导入内置 TOTP？
This key will sync to connected devices.|이 키는 연결된 기기에 동기화됩니다.|接続済み端末に鍵を同期します。|此密钥将同步到已连接的设备。
This key will stay on this Mac.|이 키는 이 Mac에만 저장됩니다.|この Mac にのみ保存します。|此密钥仅保存在本机。
Saving replaces both commands. The original Keychain item stays intact.|저장 시 두 OS의 명령을 대체하며 키체인 원본은 유지합니다.|両方のコマンドを置き換え、元の項目は保持します。|保存将替换两条命令并保留原钥匙串项目。
Enable Built-in TOTP keys on both devices before importing a synced command.|동기화 중인 명령을 가져오려면 양쪽 기기에서 내장 TOTP 비밀키 동기화를 먼저 켜세요.|両方の端末で内蔵 TOTP 秘密鍵の同期を有効にしてください。|请先在两台设备上启用内置 TOTP 密钥同步。
Check the service, account and current OTP. The label must appear in the service or account.|서비스, 계정, 현재 코드를 확인하세요. 서비스나 계정에 OTP 라벨이 포함되어야 합니다.|サービス名またはアカウントにラベルを含め、現在のコードを確認してください。|请检查服务、账户和当前验证码。服务或账户必须包含 OTP 标签。
Import cancelled.|가져오기를 취소했습니다.|読み込みをキャンセルしました。|已取消导入。
Cannot read this TOTP item. Check the service, account and Keychain access.|이 TOTP 항목을 읽을 수 없습니다. 서비스, 계정, 키체인 접근 권한을 확인하세요.|サービス名、アカウントとキーチェーンの権限を確認してください。|请检查服务、账户和钥匙串访问权限。
Cannot protect the TOTP key on this Mac.|이 Mac에서 TOTP 키를 암호화할 수 없습니다.|この Mac で TOTP 鍵を暗号化できません。|无法在此 Mac 上加密 TOTP 密钥。
Loading SSH config…|SSH 설정을 읽는 중…|SSH 設定を読み込み中…|正在读取 SSH 配置…
SSH config timed out. Check Include paths and retry.|SSH 설정 읽기 시간이 초과됐습니다. Include 경로를 확인하고 다시 시도하세요.|SSH 設定の読み込みがタイムアウトしました。Include パスを確認してください。|读取 SSH 配置超时。请检查 Include 路径并重试。
Current code from the original authenticator|기존 인증기의 현재 코드|元の認証アプリの現在のコード|原验证器的当前验证码
Leave the key empty to convert the saved oathtool command. Saving removes both shell commands.|키를 비우면 저장된 oathtool 명령을 변환합니다. 저장하면 양쪽 OS의 명령이 삭제됩니다.|鍵を空欄にすると保存済みの oathtool 設定を変換します。保存すると両方のコマンドが削除されます。|留空密钥可转换已保存的 oathtool 命令。保存后将删除两个系统的命令。
Enter the original TOTP key or URI and a current code.|기존 TOTP 비밀키 또는 주소와 현재 인증 코드를 입력하세요.|元の TOTP 鍵または URI と現在のコードを入力してください。|请输入原 TOTP 密钥或 URI 和当前验证码。
The original OTP does not match. Check the key and time.|기존 OTP와 일치하지 않습니다. 키와 시간을 확인하세요.|元の OTP と一致しません。鍵と時刻を確認してください。|原 OTP 不匹配。请检查密钥和时间。
No OTP command for this device. Edit the entry or switch to built-in TOTP.|이 기기의 OTP 명령이 없습니다. 항목을 편집하거나 내장 TOTP로 전환하세요.|この端末の OTP コマンドがありません。編集するか内蔵 TOTP に切り替えてください。|此设备没有 OTP 命令。请编辑或切换到内置 TOTP。
Cannot open the local TOTP key.|이 기기에서 TOTP 비밀키를 열 수 없습니다.|この端末の TOTP 鍵を開けません。|无法打开本机 TOTP 密钥。
OTP source|OTP 방식|OTP の種類|OTP 类型
Built-in TOTP|내장 TOTP|内蔵 TOTP|内置 TOTP
Built-in TOTP keys|내장 TOTP 비밀키|内蔵 TOTP 秘密鍵|内置 TOTP 密钥
Base32 key or otpauth://totp URI|Base32 비밀키 또는 otpauth://totp 주소|Base32 秘密鍵または otpauth://totp URI|Base32 密钥或 otpauth://totp 地址
Leave blank to keep the current key.|비우면 기존 키를 유지합니다.|空欄の場合は現在の鍵を保持します。|留空保留当前密钥。
Delete this TOTP key? This cannot be undone.|이 TOTP 비밀키를 삭제할까요? 되돌릴 수 없습니다.|この TOTP 秘密鍵を削除しますか？元に戻せません。|删除此 TOTP 密钥？此操作无法撤销。
Invalid TOTP key or URI.|TOTP 비밀키 또는 주소를 확인하세요.|TOTP 秘密鍵または URI が無効です。|TOTP 密钥或地址无效。
Sync|동기화|同期|同步
Create encrypted backup|암호화 백업 만들기|暗号化バックアップを作成|创建加密备份
Save one .pftpbackup file. SSH private keys are excluded. Keep the password safe. It cannot be recovered.|SSH 개인 키를 제외하고 .pftpbackup 파일 하나로 저장합니다. 암호는 복구할 수 없으니 안전하게 보관하세요.|SSH 秘密鍵を除き、1 つの .pftpbackup ファイルに保存します。パスワードは復旧できないため、安全に保管してください。|保存为一个 .pftpbackup 文件，不含 SSH 私钥。密码无法找回，请妥善保管。
Backup password|백업 암호|バックアップパスワード|备份密码
Confirm password|암호 확인|パスワードの確認|确认密码
12–512 characters|12~512자|12～512 文字|12–512 个字符
Save backup…|백업 저장…|バックアップを保存…|保存备份…
Restore from file|파일에서 복원|ファイルから復元|从文件恢复
Preview backup…|백업 미리보기…|バックアップをプレビュー…|预览备份…
Review changes|변경 사항 검토|変更内容を確認|查看更改
Restore only trusted files. Check commands and agent permissions. Existing folder rules apply to new bookmarks.|신뢰하는 파일만 복원하세요. 명령과 에이전트 권한을 확인하세요. 새 북마크에도 기존 폴더 규칙이 적용됩니다.|信頼できるファイルのみ復元し、コマンドとエージェントの権限を確認してください。新しいブックマークにも既存のフォルダルールが適用されます。|请仅恢复可信文件，并检查命令和代理权限。现有文件夹规则也适用于新书签。
Matching items will be replaced. Other items will stay. Active sync may send changes to other devices.|일치하는 항목만 교체하고 나머지는 유지합니다. 동기화가 켜져 있으면 변경 사항이 다른 기기로 전송될 수 있습니다.|一致する項目のみ置き換え、他の項目は残します。同期が有効な場合、変更が他の端末に送信されることがあります。|仅替换匹配的项目，保留其他项目。开启同步后，更改可能会发送到其他设备。
Restore selected|선택 항목 복원|選択項目を復元|恢复所选项目
Add {add} · Replace {update}|추가 {add} · 교체 {update}|追加 {add} · 置換 {update}|新增 {add} · 替换 {update}
No changes to restore.|복원할 변경 사항이 없습니다.|復元する変更はありません。|没有可恢复的更改。
Working…|처리 중…|処理中…|正在处理…
Items backed up: {count}|백업한 항목 {count}개|バックアップ済み {count} 件|已备份 {count} 项
Items restored: {count}|복원한 항목 {count}개|復元済み {count} 件|已恢复 {count} 项
Use a password of 12–512 characters.|암호는 12~512자로 입력하세요.|パスワードは 12～512 文字で入力してください。|请输入 12–512 个字符的密码。
Passwords do not match.|암호가 일치하지 않습니다.|パスワードが一致しません。|密码不一致。
Cloud sync|클라우드 동기화|クラウド同期|云同步
Disconnect|연결 해제|接続解除|断开连接
Restore|복원|復元|恢复
Save as…|다른 이름으로 저장…|名前を付けて保存…|另存为…
Include bookmarks to sync authentication.|인증을 동기화하려면 북마크도 선택하세요.|認証を同期するにはブックマークを選択してください。|同步身份验证时请选择书签。
Choose an empty folder for a new vault.|새 동기화 폴더는 비어 있어야 합니다.|新規作成には空のフォルダーを選択してください。|请选择空文件夹。
Sync password|동기화 암호|同期パスワード|同步密码
Choose a dedicated folder in OneDrive or Google Drive. Keep the folder available offline on each device.|OneDrive나 Google Drive에 전용 폴더를 만드세요. 각 기기에서 폴더를 오프라인으로도 사용할 수 있게 설정하세요.|OneDrive または Google Drive の専用フォルダーを各端末でオフラインでも使用できるようにしてください。|在 OneDrive 或 Google Drive 中选择专用文件夹，并在每台设备上保留离线副本。
At least 12 characters|12자 이상|12文字以上|至少 12 个字符
Remember on this device|이 기기에서 자동 잠금 해제|この端末に保存|在此设备上记住
What to sync|동기화할 항목|同期する項目|同步内容
Bookmarks and folders|북마크 및 폴더|ブックマークとフォルダー|书签和文件夹
Favorites and compare presets|즐겨찾기 및 비교 프리셋|お気に入りと比較プリセット|收藏和比较预设
Appearance and shortcuts|화면 설정 및 단축키|外観とショートカット|外观和快捷键
Snippets and triggers|스니펫 및 트리거|スニペットとトリガー|片段和触发器
SSH passwords and PAM|SSH 비밀번호 및 PAM|SSH パスワードと PAM|SSH 密码和 PAM
OTP commands and global selection|OTP 명령 및 전역 선택|OTP コマンドと全体設定|OTP 命令和全局选择
OTP commands|OTP 명령|OTP コマンド|OTP 命令
Agent folder rules|에이전트 폴더 권한 규칙|エージェントのフォルダールール|代理文件夹规则
Selected SSH private keys|직접 선택한 SSH 개인키|選択した SSH 秘密鍵|选定的 SSH 私钥
Encrypted before upload. Keep your sync password safe. Agent tokens and trusted server keys stay on this device.|파일은 업로드 전에 암호화됩니다. 동기화 암호는 별도로 보관하세요. 에이전트 토큰과 서버 신뢰 기록은 기기에만 남습니다.|アップロード前に暗号化します。同期パスワードは安全に保管してください。トークンと信頼した鍵は端末に残ります。|上传前加密。请保管好同步密码。代理令牌和受信任的服务器密钥仅保存在本机。
Create in empty folder…|빈 폴더에 새로 만들기…|空のフォルダーに作成…|在空文件夹中创建…
Connect existing folder…|기존 폴더 연결…|既存のフォルダーに接続…|连接现有文件夹…
Unlock|잠금 해제|ロック解除|解锁
Sync now|지금 동기화|今すぐ同期|立即同步
Review incoming changes|가져올 변경 사항 검토|変更を確認|检查传入更改
Check commands and permissions before applying. Choose a version for each conflict.|명령과 권한을 확인하세요. 충돌이 있으면 각 항목에서 유지할 버전을 선택하세요.|コマンドと権限を確認し、競合ごとにバージョンを選択してください。|请核对命令和权限，并为每个冲突选择版本。
Apply reviewed changes|검토한 변경 사항 적용|変更を適用|应用已检查的更改
Devices|연결된 기기|端末|设备
Synced categories|동기화 중인 항목|同期項目|同步类别
Add private key…|개인키 추가…|秘密鍵を追加…|添加私钥…
Local backups|이 기기의 백업|ローカルバックアップ|本地备份
Optional sync command|다른 OS의 OTP 명령 (선택)|同期コマンド（任意）|同步命令（可选）
Set a command for this device.|이 기기에서 사용할 명령을 입력하세요.|この端末のコマンドを入力してください。|请为此设备设置命令。
Syncing…|동기화 중…|同期中…|正在同步…
Locked|잠김|ロック中|已锁定
Check sync|동기화 오류|同期エラー|同步错误
Review required|검토 필요|要確認|需要检查
Automatic sync on|자동 동기화 켜짐|自動同期オン|自动同步已开启
Not connected|연결 안 됨|未接続|未连接
Last folder check|마지막 폴더 확인|前回の確認|上次检查文件夹
This device|이 기기|この端末|此设备
Other device|다른 기기|他の端末|其他设备
Choose a version|유지할 버전 선택|バージョンを選択|选择版本
Choose a version for every conflict.|충돌한 항목마다 버전을 선택하세요.|各競合のバージョンを選択してください。|请为每个冲突选择版本。
Use a sync password of 12–512 characters.|동기화 암호를 12~512자로 입력하세요.|同期パスワードを12～512文字で入力してください。|同步密码应为 12 至 512 个字符。
Incorrect sync password or damaged encrypted data.|동기화 암호가 틀리거나 파일이 손상되었습니다.|パスワードが違うかデータが破損しています。|密码错误或文件损坏。
Remove this key from sync? Local key files will remain.|이 키를 동기화에서 제거할까요? 로컬 파일은 유지됩니다.|この鍵の同期を停止しますか？ローカルファイルは残ります。|从同步中移除此密钥吗？本地文件将保留。
Disconnect this device? Local settings and encrypted cloud files will remain.|연결을 끊을까요? 로컬 설정과 클라우드의 암호화 파일은 유지됩니다.|接続を解除しますか？設定と暗号化ファイルは残ります。|断开此设备？本地设置和加密文件将保留。
Restore selected settings and sync them to other devices?|선택한 백업을 복원하고 다른 기기에도 동기화할까요?|設定を復元して他の端末にも同期しますか？|还原设置并同步至其他设备吗？
Saved credentials are encrypted for your Windows account.|저장된 인증 정보는 Windows 계정으로 암호화됩니다.|保存した認証情報は Windows アカウントで暗号化されます。|保存的凭据使用 Windows 帐户加密。
OTP commands run in Windows PowerShell without a profile. Print the code on the last line.|OTP 명령은 프로필 없이 Windows PowerShell에서 실행됩니다. 마지막 줄에 코드를 출력하세요.|OTP コマンドはプロファイルなしの Windows PowerShell で実行されます。最終行にコードを出力してください。|OTP 命令在不加载配置文件的 Windows PowerShell 中运行。请在最后一行输出验证码。
Preferences|설정|設定|设置
Preferences…|설정…|設定…|设置…
Preferences (⌘,)|설정 (⌘,)|設定 (⌘,)|设置 (⌘,)
General|일반|一般|通用
Terminal|터미널|ターミナル|终端
Authentication|인증|認証|身份验证
Shortcuts|단축키|ショートカット|快捷键
No shortcut|단축키 없음|ショートカットなし|无快捷键
Lets AI agents on this Mac connect through the PromeFTP CLI.|이 Mac의 AI 에이전트가 PromeFTP CLI로 연결할 수 있게 합니다.|この Mac の AI エージェントが PromeFTP CLI で接続できるようにします。|允许此 Mac 上的 AI 代理通过 PromeFTP CLI 连接。
Each client gets its own token. The token is shown only once.|에이전트마다 별도 토큰을 발급합니다. 토큰은 한 번만 표시됩니다.|クライアントごとに専用のトークンを発行します。トークンは一度だけ表示されます。|每个客户端都会获得独立的令牌，且令牌只显示一次。
Deletes the local token file that the CLI reads automatically.|CLI가 자동으로 읽던 로컬 토큰 파일을 삭제합니다.|CLI が自動で読み取るローカルのトークンファイルを削除します。|删除 CLI 自动读取的本地令牌文件。
Revokes this client's token and all of its bookmark permissions.|이 클라이언트의 토큰과 모든 북마크 권한을 취소합니다.|このクライアントのトークンとすべてのブックマーク権限を取り消します。|撤销此客户端的令牌及其所有书签权限。
Connects with this bookmark's OpenSSH settings, including aliases and ProxyJump. ProxyCommand may start a local process.|이 북마크의 OpenSSH 설정(alias, ProxyJump 포함)으로 연결합니다. ProxyCommand는 로컬 프로세스를 시작할 수 있습니다.|このブックマークの OpenSSH 設定（エイリアスと ProxyJump を含む）で接続します。ProxyCommand はローカルプロセスを起動する場合があります。|使用此书签的 OpenSSH 设置（包括别名和 ProxyJump）连接。ProxyCommand 可能会启动本地进程。
Allows listing and file information only, inside the folder you choose. Files cannot be changed.|지정한 폴더 아래에서만 목록 조회와 파일 정보 확인을 허용합니다. 파일은 수정할 수 없습니다.|選んだフォルダー内でのみ一覧表示とファイル情報の確認を許可します。ファイルの変更はできません。|仅允许在所选文件夹内列出文件和查看文件信息，不能修改文件。
The top folder the agent can see. It must start with /.|에이전트가 볼 수 있는 최상위 폴더입니다. /로 시작해야 합니다.|エージェントが参照できる最上位のフォルダーです。/ で始まる必要があります。|代理可以查看的顶层文件夹，必须以 / 开头。
Downloads files into PromeFTP's private staging folder, within the limits below.|아래 한도 안에서 PromeFTP 전용 임시 폴더로 파일을 내려받습니다.|下記の上限内で、PromeFTP 専用の一時フォルダーにファイルをダウンロードします。|在下方限制内，将文件下载到 PromeFTP 的专用暂存文件夹。
Largest file (MiB)|최대 파일 크기(MiB)|最大ファイルサイズ (MiB)|最大文件大小 (MiB)
Files larger than this are refused. 1–1024 MiB, 16 by default. A download must still finish within the 30-second request limit.|이보다 큰 파일은 거부합니다. 1–1024 MiB, 기본값 16. 다운로드는 여전히 요청당 30초 안에 끝나야 합니다.|これより大きいファイルは拒否します。1–1024 MiB、既定値は 16。ダウンロードは 1 リクエスト 30 秒以内に終わる必要があります。|大于此大小的文件将被拒绝。1–1024 MiB，默认 16。下载仍须在每个请求 30 秒内完成。
Staged files|임시 보관 파일 수|一時保管ファイル数|暂存文件数
Downloads stop while the staging folder holds this many files. Files older than a day are cleared. 1–256, 64 by default.|임시 폴더의 파일이 이 개수에 이르면 다운로드를 멈춥니다. 하루 지난 파일은 지워집니다. 1–256, 기본값 64.|一時フォルダーのファイルがこの数に達するとダウンロードを止めます。1 日以上前のファイルは削除されます。1–256、既定値は 64。|暂存文件夹中的文件达到此数量时停止下载。超过一天的文件会被清除。1–256，默认 64。
Enter a whole number from 1 to 1024.|1에서 1024 사이의 정수를 입력하세요.|1 から 1024 までの整数を入力してください。|请输入 1 到 1024 之间的整数。
Enter a whole number from 1 to 256.|1에서 256 사이의 정수를 입력하세요.|1 から 256 までの整数を入力してください。|请输入 1 到 256 之间的整数。
Uses the saved PAM responses for this host and all-host PAM rules when the agent connects. The PAM rules list is ignored while this is on.|에이전트가 연결할 때 이 호스트의 저장된 PAM 응답과 전역 인증 규칙을 사용합니다. 이 옵션이 켜져 있으면 PAM 규칙 목록은 무시됩니다.|エージェントの接続時に、このホストの保存済み PAM 応答と全ホスト向け PAM ルールを使用します。このオプションが有効な間、PAM ルールの一覧は無視されます。|代理连接时使用此主机已保存的 PAM 应答和所有主机的 PAM 规则。开启此选项时将忽略 PAM 规则列表。
Each command the agent requests runs only after you approve it in a confirmation window.|에이전트가 요청한 명령은 확인 창에서 승인해야 실행됩니다.|エージェントが要求したコマンドは、確認ウィンドウで承認された場合にのみ実行されます。|代理请求的每条命令都必须在确认窗口中审批后才会执行。
One command that can run without approval, identified by a name the agent uses.|승인 없이 실행할 수 있는 명령 하나를 에이전트가 쓰는 이름으로 등록합니다.|承認なしで実行できるコマンドを 1 つ、エージェントが使う名前で登録します。|注册一条无需审批即可运行的命令，并为其指定代理使用的名称。
Choose the host-wide PAM rules the agent connection may use. Ignored while saved authentication is on.|에이전트 연결에서 사용할 수 있는 모든 호스트 PAM 규칙을 고릅니다. 저장된 인증 사용이 켜져 있으면 무시됩니다.|エージェント接続で使用できる全ホスト向け PAM ルールを選びます。保存済みの認証を使用中は無視されます。|选择代理连接可以使用的全局主机 PAM 规则。开启已保存的身份验证时将忽略此设置。
Reports matching output to the agent as an event. It never sends an automatic reply.|일치하는 출력을 이벤트로 에이전트에 알립니다. 자동 응답은 보내지 않습니다.|一致した出力をイベントとしてエージェントに通知します。自動応答は送信しません。|将匹配的输出以事件形式通知代理，且从不自动回复。
Keeps activity for 1–90 days. Commands and passwords are never recorded.|활동 기록을 1–90일 보관합니다. 명령 내용과 비밀번호는 기록하지 않습니다.|アクティビティを 1～90 日間保存します。コマンドとパスワードは記録しません。|活动记录保留 1–90 天。从不记录命令和密码。
More information|자세히 보기|詳細|更多信息
SFTP|SFTP|SFTP|SFTP
SSH commands|SSH 명령|SSH コマンド|SSH 命令
Authentication and triggers|인증과 트리거|認証とトリガー|身份验证和触发器
Automatic access for new bookmarks|새 북마크 권한 자동 부여|新規ブックマークへのアクセスを自動付与|自动授予新书签访问权限
Choose a folder for the selected client. The rule applies when a bookmark is created there. Existing access is managed under Bookmark access.|선택한 에이전트에 적용할 폴더를 고르세요. 이 폴더에 새 북마크를 만들면 권한이 부여됩니다. 이미 부여한 권한은 북마크 접근 권한에서 관리합니다.|選択したクライアントのフォルダーを指定します。そのフォルダーに新しいブックマークを作成したときにルールが適用されます。付与済みの権限は「ブックマークへのアクセス」で管理します。|为选中的客户端选择文件夹。在该文件夹中创建新书签时会应用规则。已授予的权限可在“书签访问权限”中管理。
Bookmark folder|북마크 폴더|ブックマークフォルダー|书签文件夹
Choose a bookmark folder|북마크 폴더 선택|ブックマークフォルダーを選択|选择书签文件夹
Folder no longer exists.|폴더가 더 이상 존재하지 않습니다.|フォルダーはすでに存在しません。|文件夹已不存在。
SSH commands and authentication|SSH 명령 및 인증|SSH コマンドと認証|SSH 命令和身份验证
OTP follows the bookmark’s OTP setting, including the global default.|OTP는 북마크의 설정을 따릅니다. 북마크에서 전역 기본값을 사용할 수도 있습니다.|OTP はブックマークの設定に従います。ブックマークで全体の既定値を使用することもできます。|OTP 遵循书签的设置，包括全局默认设置。
Save Folder Rule|폴더 규칙 저장|フォルダールールを保存|保存文件夹规则
Remove Folder Rule|폴더 규칙 삭제|フォルダールールを削除|删除文件夹规则
Automatic access on|자동 권한 부여 켜짐|自動付与オン|已启用自动授权
Folder rule saved|폴더 규칙을 저장했습니다|フォルダールールを保存しました|已保存文件夹规则
Folder rule removed|폴더 규칙을 삭제했습니다|フォルダールールを削除しました|已删除文件夹规则
Choose SFTP browsing or approved SSH commands for the folder rule.|폴더 규칙에 SFTP 탐색 또는 승인 후 SSH 명령 실행을 선택하세요.|フォルダールールに SFTP 閲覧または承認付き SSH コマンドを選択してください。|请为文件夹规则选择 SFTP 浏览或经审批的 SSH 命令。
Bookmark saved. Automatic agent access could not be granted for %s client(s).|북마크를 저장했지만 에이전트 %s개에 권한을 자동으로 부여하지 못했습니다.|ブックマークは保存されましたが、%s 件のクライアントにアクセス権限を自動付与できませんでした。|书签已保存，但无法为 %s 个客户端自动授予访问权限。
This key is fixed for|이 키는 다음 기능에 고정되어 있습니다:|このキーは次の機能に固定されています：|此按键固定用于：
PAM rules and triggers are per bookmark and were left out here.|PAM 규칙과 트리거는 북마크마다 다르므로 여기서는 제외했습니다.|PAM ルールとトリガーはブックマークごとに異なるため、ここでは除外しました。|PAM 规则和触发器因书签而异，此处已省略。
Press keys…|키를 누르세요…|キーを押してください…|请按下按键…
Press keys… (Esc cancels, Delete clears)|키를 누르세요… (Esc 취소, Delete 해제)|キーを押してください…（Esc でキャンセル、Delete で解除）|请按下按键…（Esc 取消，Delete 清除）
Shortcut saved|단축키를 저장했습니다|ショートカットを保存しました|快捷键已保存
Mode|모드|モード|模式
Access|권한|アクセス|权限
connecting…|연결 중…|接続中…|正在连接…
Close disconnected agent tabs|연결이 끊긴 에이전트 탭 모두 닫기|切断されたエージェントタブをすべて閉じる|关闭所有已断开的代理标签页
SFTP browsing|SFTP 탐색|SFTP 閲覧|SFTP 浏览
downloads|다운로드|ダウンロード|下载
SSH task|SSH 작업|SSH タスク|SSH 任务
approval|승인 필요|承認が必要|需要确认
auto-approved|자동 승인|自動承認|自动批准
saved authentication|저장된 인증|保存済みの認証|已保存的身份验证
triggers|트리거|トリガー|触发器
No access|접근 권한 없음|アクセス権なし|无访问权限
Waiting for an authentication answer. Answer it in Preferences → Authentication requests.|인증 응답을 기다리는 중입니다. 설정 → 인증 요청에서 답하세요.|認証への回答を待機中です。設定 → 認証リクエストで回答してください。|正在等待身份验证回答。请在“设置 → 身份验证请求”中回复。
Signed in with a saved|저장된|保存済みの|已保存的
password|비밀번호|パスワード|密码
PAM answer|PAM 응답|PAM の回答|PAM 回答
Host key|호스트 키|ホストキー|主机密钥
trusted automatically|자동으로 신뢰함|自動的に信頼|已自动信任
trusted by you|직접 신뢰함|ユーザーが信頼|已由您信任
Change|변경|変更|更改
Reset|기본값|初期値に戻す|恢复默认
Reset All to Defaults|모두 기본값으로|すべて初期値に戻す|全部恢复默认
Fixed|고정|固定|固定
This shortcut is used for editing. Use it anyway?|편집에 쓰는 단축키입니다. 그래도 사용할까요?|編集に使われるショートカットです。それでも使用しますか？|此快捷键用于编辑。仍要使用吗？
This key is already used by|이 키는 이미 다음 동작에 쓰입니다:|このキーは次の操作で使用されています：|此按键已被以下操作使用：
Replace it?|바꿀까요?|置き換えますか？|要替换吗？
macOS reserves this shortcut.|macOS가 예약한 단축키입니다.|macOS が予約しているショートカットです。|此快捷键由 macOS 保留。
A shortcut needs a modifier key.|단축키에는 modifier 키가 하나 이상 필요합니다.|ショートカットには修飾キーが必要です。|快捷键需要一个修饰键。
This key cannot be used.|이 키는 사용할 수 없습니다.|このキーは使用できません。|无法使用此按键。
Key diagnostics|키 진단|キー診断|按键诊断
If a shortcut does nothing, another app may use the same key globally. Turn on key diagnostics to see whether PromeFTP receives the key.|단축키가 동작하지 않으면 다른 앱이 같은 키를 전역으로 쓰고 있을 수 있습니다. 키 진단을 켜면 PromeFTP가 키를 받는지 확인할 수 있습니다.|ショートカットが動作しない場合、別のアプリが同じキーをグローバルに使っている可能性があります。キー診断をオンにすると、PromeFTP がキーを受け取っているか確認できます。|如果快捷键没有反应，可能是其他应用全局占用了同一个按键。开启按键诊断可查看 PromeFTP 是否收到该按键。
View log|로그 보기|ログを表示|查看日志
No key events recorded yet.|아직 기록된 키 이벤트가 없습니다.|まだキーイベントは記録されていません。|尚未记录按键事件。
Move to All Hosts|모든 호스트로 이동|すべてのホストへ移動|移到所有主机
Undo|실행 취소|取り消す|撤销
Deleted|삭제했습니다|削除しました|已删除
Edit Rule|규칙 편집|ルールを編集|编辑规则
Edit Saved Answer|저장된 응답 편집|保存済みの応答を編集|编辑已保存的应答
Matches|일치|一致|匹配
Does not match|일치하지 않음|一致しません|不匹配
Invalid regular expression|올바르지 않은 정규식|無効な正規表現|无效的正则表达式
OTP setup guide|OTP 설정 가이드|OTP 設定ガイド|OTP 设置指南
Paste the question the server shows, e.g. "Verification code: "|서버가 보여 주는 질문을 붙여넣으세요. 예: "Verification code: "|サーバーが表示する質問を貼り付けてください。例: "Verification code: "|粘贴服务器显示的问题，例如 "Verification code: "
Make Pattern from Sample|샘플로 패턴 만들기|サンプルからパターンを作成|根据示例生成模式
Common OTP prompts|일반적인 OTP 질문|一般的な OTP の質問|常见 OTP 提示
Enter OTP or code|OTP 또는 code 입력|OTP または code の入力|输入 OTP 或 code
Any question with OTP or code|OTP 또는 code가 들어간 질문|OTP または code を含む質問|包含 OTP 或 code 的问题
Prompt with a counter, such as [3/3]|[3/3] 같은 횟수가 있는 질문|[3/3] のような回数を含む質問|带次数的提示，例如 [3/3]
Test question|테스트할 질문|テストする質問|测试问题
More actions|더 보기|その他の操作|更多操作
No saved answers. After a successful sign-in, choose Save Answer to add one here.|저장된 응답이 없습니다. 로그인에 성공한 뒤 '응답 저장'을 누르면 여기에 추가됩니다.|保存済みの応答はありません。サインイン成功後に「応答を保存」を選ぶとここに追加されます。|暂无已保存的应答。登录成功后，选择“保存应答”即可在此添加。
No rules yet. Add a rule to answer a question on every connection.|아직 규칙이 없습니다. 규칙을 추가하면 모든 연결에서 질문에 답합니다.|まだルールがありません。ルールを追加すると、すべての接続で質問に応答します。|暂无规则。添加规则后，每次连接都会应答问题。
Permission preset|권한 프리셋|権限プリセット|权限预设
Choose a preset|프리셋 선택|プリセットを選択|选择预设
Read-only: browse the root|읽기 전용: 루트 둘러보기|読み取り専用: ルートを閲覧|只读：浏览根目录
Browse and download|둘러보기와 다운로드|閲覧とダウンロード|浏览和下载
Browse, download, and approved commands|둘러보기, 다운로드, 승인된 명령|閲覧、ダウンロード、承認済みコマンド|浏览、下载和已批准的命令
Maximum allowed (review first)|최대 허용 (먼저 검토)|最大許可（先に確認）|最大允许（请先检查）
Apply to All Eligible Bookmarks|사용 가능한 모든 북마크에 적용|対象となるすべてのブックマークに適用|应用到所有符合条件的书签
Give this client every permission?|이 클라이언트에 모든 권한을 줄까요?|このクライアントにすべての権限を与えますか？|要授予此客户端所有权限吗？
bookmark(s)|북마크|ブックマーク|书签
Skipped|건너뜀|スキップ|已跳过
I understand the risks|위험을 이해했습니다|リスクを理解しました|我已了解风险
Commands still need approval each time. SFTP writes and commands without approval are not available through this API.|명령은 매번 승인이 필요합니다. SFTP 쓰기와 승인 없는 명령은 이 API로 열 수 없습니다.|コマンドは毎回承認が必要です。SFTP の書き込みと承認なしのコマンドはこの API では利用できません。|命令每次仍需审批。此 API 不提供 SFTP 写入和无需审批的命令。
Turn On|켜기|オンにする|开启
Register an agent client first.|먼저 에이전트 클라이언트를 등록하세요.|まずエージェントクライアントを登録してください。|请先注册代理客户端。
Register Client|클라이언트 등록|クライアントを登録|注册客户端
Choose the client that will receive this access.|이 권한을 받을 클라이언트를 선택하세요.|このアクセス権を受け取るクライアントを選んでください。|请选择要接收此访问权限的客户端。
Choose Client|클라이언트 선택|クライアントを選択|选择客户端
This server's host key is not trusted yet. Connect to it once in PromeFTP to trust it.|이 서버의 호스트 키를 아직 신뢰하지 않았습니다. PromeFTP에서 한 번 연결해 신뢰하세요.|このサーバーのホストキーはまだ信頼されていません。PromeFTPで一度接続して信頼してください。|此服务器的主机密钥尚未受信任。请先在 PromeFTP 中连接一次以信任它。
Show log|로그 보기|ログを表示|显示日志
No log is kept for this session.|이 세션의 로그는 보관되지 않았습니다.|このセッションのログは保存されていません。|此会话未保留日志。
Shows a question from a server that an agent session is waiting for you to answer. This section appears only when a request is waiting.|에이전트 세션이 서버 질문에 답을 기다릴 때 여기에 표시됩니다. 대기 중인 요청이 있을 때만 이 섹션이 보입니다.|エージェントセッションがサーバーの質問への回答を待っているときに表示されます。待機中のリクエストがあるときだけこのセクションが表示されます。|代理会话等待您回答服务器问题时会在此显示。仅在有待处理请求时显示此部分。
Transfers finished|전송 완료|転送完了|传输完成
Auth|인증|認証|认证
Auth response rule|인증 응답 규칙|認証応答ルール|认证应答规则
Authentication settings|인증 설정|認証設定|身份验证设置
No matching snippets.|일치하는 스니펫이 없습니다.|一致するスニペットがありません。|没有匹配的代码片段。
No snippets yet. Click Add to create one.|아직 스니펫이 없습니다. 추가를 눌러 새 스니펫을 만드세요.|まだスニペットがありません。追加を押して新規作成してください。|暂无代码片段。点击“添加”创建一个。
Snippet|스니펫|スニペット|代码片段
Master switch. Turns on both all-host rules and per-host answers for connections. When it is off, neither is used.|마스터 스위치입니다. 켜면 모든 호스트 규칙과 호스트별 응답을 연결에 사용하고, 끄면 둘 다 사용하지 않습니다.|マスタースイッチです。オンにすると全ホスト向けルールとホストごとの応答を接続に使用し、オフにすると両方とも使用しません。|总开关。开启后连接会同时使用全局主机规则和按主机保存的应答；关闭后两者都不使用。
Rules that answer prompts on every SSH and SFTP connection. Match the exact text or a regular expression.|모든 SSH·SFTP 연결의 질문에 응답하는 규칙입니다. 질문 문장을 정확히 일치시키거나 정규식을 사용합니다.|すべての SSH・SFTP 接続でプロンプトに応答するルールです。質問文を完全一致させるか、正規表現を使います。|在每个 SSH 和 SFTP 连接中应答提示的规则。可按完整文本或正则表达式匹配。
Answers saved after a successful sign-in on one connection. They are used only for that host.|한 연결에서 로그인에 성공한 뒤 저장된 응답입니다. 해당 호스트에서만 사용합니다.|1 つの接続でサインインに成功した後に保存された応答です。そのホストにのみ使用します。|某个连接成功登录后保存的应答，仅用于该主机。
On: send the saved answer right away. Off: fill the field and wait for you to press Send.|켜면 저장된 응답을 바로 보냅니다. 끄면 입력란만 채우고 보내기를 기다립니다.|オン：保存済みの応答をすぐに送信します。オフ：入力欄に入れて送信ボタンを待ちます。|开启：立即发送已保存的应答。关闭：仅填入输入框，等待您点击发送。
Output is never discarded, so memory keeps growing while a session stays open.|출력을 버리지 않으므로 세션을 열어 두는 동안 메모리 사용량이 계속 늘어납니다.|出力を破棄しないため、セッションを開いたままにするとメモリ使用量が増え続けます。|输出不会被丢弃，因此会话保持打开时内存会持续增长。
Keeps the newest lines in memory. Older lines are discarded at the limit. Output is cleared when the session closes.|최근 줄을 메모리에 보관합니다. 한도를 넘으면 오래된 줄부터 버립니다. 세션을 닫으면 출력이 지워집니다.|最新の行をメモリに保持します。上限に達すると古い行から破棄します。セッションを閉じると出力は消去されます。|在内存中保留最新的行。达到上限时丢弃最旧的行。关闭会话后输出会被清除。
All-Host Rules|모든 호스트 규칙|全ホスト向けルール|全局主机规则
Per-Host Answers|호스트별 응답|ホストごとの応答|按主机的应答
Limit|제한|制限|限制
Unlimited|무제한|無制限|无限制
Copied|복사됨|コピーしました|已复制
Check Now|지금 확인|今すぐ確認|立即检查
MIT License|MIT 라이선스|MIT ライセンス|MIT 许可证
Open source notices|오픈소스 고지|オープンソースの告知|开源许可声明
SSH and SFTP in one macOS workspace.|SSH와 SFTP를 하나의 macOS 작업 공간에서|SSH と SFTP を 1 つの macOS ワークスペースで|在一个 macOS 工作区中使用 SSH 和 SFTP
Updates|업데이트|アップデート|更新
transfers finished|전송 완료|件の転送が完了|个传输已完成
Active|진행 중|進行中|进行中
Failed|실패|失敗|失败
Clear failed|실패 항목 지우기|失敗を消去|清除失败项
Hide transfers|전송 목록 접기|転送リストを隠す|隐藏传输列表
Search history|기록 검색|履歴を検索|搜索历史记录
Dismiss|닫기|閉じる|关闭
Interrupted transfers|중단된 전송|中断された転送|已中断的传输
Unfinished transfers|완료되지 않은 전송|未完了の転送|未完成的传输
Output stays in memory while the session is open and is never discarded. Closing the session clears it.|세션을 여는 동안 출력이 메모리에 남고 버려지지 않습니다. 세션을 닫으면 출력이 지워집니다.|セッションを開いている間、出力はメモリに保持され、破棄されません。セッションを閉じると出力は消去されます。|会话打开期间输出保留在内存中且不会被丢弃。关闭会话后输出会被清除。
Reconnect SFTP, then retry.|SFTP를 다시 연결한 뒤 재시도하세요.|SFTP に再接続してから再試行してください。|请重新连接 SFTP 后重试。
Force Reconnect|강제 다시 연결|強制再接続|强制重新连接
Reconnect this connection? The running shell will end.|이 연결을 다시 연결할까요? 실행 중인 셸이 종료됩니다.|この接続を再接続しますか？実行中のシェルは終了します。|重新连接此连接？正在运行的 shell 将结束。
Reconnect this SFTP connection? Running and queued transfers will be interrupted and stay in the queue to retry.|이 SFTP 연결을 다시 연결할까요? 진행 중이거나 대기 중인 전송은 중단되며 재시도를 위해 큐에 남습니다.|この SFTP 接続を再接続しますか？実行中と待機中の転送は中断され、再試行のためキューに残ります。|重新连接此 SFTP 连接？正在进行和排队中的传输将中断，并保留在队列中以便重试。
No transfers yet.|아직 전송 기록이 없습니다.|まだ転送の履歴はありません。|暂无传输记录。
Send latest version again|최신본 다시 보내기|最新版をもう一度送信|重新发送最新版本
Open the SFTP connection for this transfer, then resend.|이 전송의 SFTP 연결을 연 뒤 다시 보내세요.|この転送の SFTP 接続を開いてから再送信してください。|请先打开此传输对应的 SFTP 连接，然后重新发送。
The local file no longer exists.|로컬 파일이 더 이상 없습니다.|ローカルのファイルがもうありません。|本地文件已不存在。
The remote file no longer exists.|원격 파일이 더 이상 없습니다.|リモートのファイルがもうありません。|远程文件已不存在。
This transfer cannot be sent again from history.|이 전송은 기록에서 다시 보낼 수 없습니다.|この転送は履歴から再送信できません。|此传输无法从历史记录重新发送。
This transfer is no longer in the history.|이 전송은 더 이상 기록에 없습니다.|この転送はもう履歴にありません。|此传输已不在历史记录中。
No matching transfers.|일치하는 전송이 없습니다.|一致する転送はありません。|没有匹配的传输。
Pause transfer|전송 일시 정지|転送を一時停止|暂停传输
Resume transfer|전송 계속|転送を再開|继续传输
Access saved|접근 권한을 저장했습니다|アクセス権を保存しました|访问权限已保存
Access removed|접근 권한을 삭제했습니다|アクセス権を削除しました|已移除访问权限
Save failed|저장 실패|保存に失敗しました|保存失败
To allow SFTP browsing, enter a remote path that starts with /.|SFTP를 허용하려면 /로 시작하는 경로를 입력하세요.|SFTP 参照を許可するには、/ で始まるリモートパスを入力してください。|要允许 SFTP 浏览，请输入以 / 开头的远程路径。
Use lowercase letters, numbers, hyphens, and underscores, up to 64 characters.|소문자·숫자·-·_만 사용하고 64자 이내로 입력하세요.|小文字、数字、-、_ のみを使い、64 文字以内で入力してください。|仅可使用小写字母、数字、- 和 _，最多 64 个字符。
Enter a task name and a fixed command together.|작업 이름과 고정 명령을 함께 입력하세요.|タスク名と固定コマンドを両方入力してください。|请同时输入任务名称和固定命令。
Enter an absolute remote path that starts with /.|/로 시작하는 원격 경로를 입력하세요.|/ で始まるリモートパスを入力してください。|请输入以 / 开头的远程路径。
This bookmark can't be used by agents. Check its SSH settings.|이 북마크는 에이전트에 사용할 수 없습니다. SSH 설정을 확인하세요.|このブックマークはエージェントで使用できません。SSH 設定を確認してください。|此书签无法供代理使用，请检查其 SSH 设置。
The bookmark changed after this page loaded. Choose it again and save.|이 페이지를 연 뒤 북마크가 바뀌었습니다. 북마크를 다시 고른 뒤 저장하세요.|このページを開いた後にブックマークが変わりました。もう一度選んで保存してください。|打开此页面后书签已更改。请重新选择后保存。
Choose at least one permission: SFTP browsing, approved SSH commands, or a task.|권한을 하나 이상 고르세요: SFTP 탐색, 승인 후 SSH 명령, 또는 작업.|少なくとも 1 つの権限を選んでください：SFTP 参照、承認済み SSH コマンド、またはタスク。|请至少选择一项权限：SFTP 浏览、需审批的 SSH 命令或任务。
Snippets (alternate key)|스니펫 (대체 키)|スニペット (代替キー)|代码片段（备用键）
Clear Buffer (alternate key)|버퍼 지우기 (대체 키)|バッファを消去 (代替キー)|清除缓冲区（备用键）
About PromeFTP|PromeFTP 정보|PromeFTP について|关于 PromeFTP
Guide|가이드|ガイド|指南
Quick Guide|빠른 가이드|クイックガイド|快速指南
Search guide|가이드 검색|ガイドを検索|搜索指南
No guide results|일치하는 가이드가 없습니다|一致するガイドはありません|没有匹配的指南
Connect|연결|接続|连接
OpenSSH config|OpenSSH 설정|OpenSSH 設定|OpenSSH 配置
SFTP files|SFTP 파일|SFTP ファイル|SFTP 文件
File navigation|파일 탐색|ファイル移動|文件导航
Use the star to save the current folder and the bookmark button to open saved paths. Local favorites are shared across local panels; remote favorites are saved per server account (host, port and user) on this Mac and shared by every bookmark, window and workspace that connects to it. Use the clock for recent paths. Mouse Back and Forward navigate visited paths. Right-click any file or folder and choose Copy Path to copy its full path.|별표로 현재 폴더를 저장하고 북마크 버튼으로 저장한 경로를 엽니다. 로컬 즐겨찾기는 모든 로컬 패널에서 공유하고, 원격 즐겨찾기는 이 Mac에서 서버 계정(호스트·포트·사용자)별로 저장되어 그 서버에 접속하는 모든 북마크·창·워크스페이스가 함께 씁니다. 시계 버튼으로 최근 경로를 엽니다. 마우스 뒤로/앞으로 버튼으로 방문한 경로를 이동합니다. 파일이나 폴더를 우클릭하고 경로 복사를 선택하면 전체 경로를 복사합니다.|星で現在のフォルダを保存し、ブックマークボタンから保存したパスを開きます。ローカルのお気に入りはすべてのローカルペインで共有し、リモートのお気に入りはこの Mac でサーバーアカウント（ホスト・ポート・ユーザー）ごとに保存され、そのサーバーに接続するすべてのブックマーク・ウインドウ・ワークスペースで共有します。時計ボタンで最近のパスを開きます。マウスの戻る／進むボタンで訪問したパスを移動します。ファイルやフォルダを右クリックして「パスをコピー」を選ぶと、フルパスをコピーします。|点击星标可保存当前文件夹，点击书签按钮可打开已保存的路径。本地收藏在所有本地面板间共享，远程收藏按服务器账户（主机、端口和用户）保存在此 Mac 上，连接到该服务器的所有书签、窗口和工作区共享。点击时钟按钮可打开最近的路径。鼠标后退/前进按钮可切换访问过的路径。右键点击文件或文件夹并选择“复制路径”，即可复制完整路径。
Tabs and splits|탭과 분할 화면|タブと分割|标签页与分屏
Workspaces|워크스페이스|ワークスペース|工作区
Workspace auto-update|워크스페이스 자동 업데이트|ワークスペースの自動更新|工作区自动更新
Transfer queue and folder compare|전송 큐와 폴더 비교|転送キューとフォルダ比較|传输队列与文件夹比较
Open Compare folders from a remote pane to compare the current folders. Select files and queue them for transfer. The Transfers drawer shows progress with pause, cancel, and retry controls. Reconnect this SFTP session before retrying interrupted work.|원격 패널에서 폴더 비교를 열어 현재 폴더를 비교합니다. 파일을 선택해 전송 큐에 넣습니다. 전송 드로어에서 진행률을 보고 일시정지, 취소, 재시도를 할 수 있습니다. 중단된 작업을 다시 시도하기 전에 이 SFTP 세션을 다시 연결하세요.|リモートペインから「フォルダを比較」を開いて現在のフォルダを比較します。ファイルを選んで転送キューに追加します。転送ドロワーで進行状況を確認し、一時停止、キャンセル、再試行ができます。中断された作業を再試行する前に、この SFTP セッションを再接続してください。|从远程窗格打开“比较文件夹”以比较当前文件夹。选择文件并加入传输队列。“传输”抽屉可查看进度，并提供暂停、取消和重试控制。重试被中断的任务前，请先重新连接此 SFTP 会话。
PAM authentication|PAM 인증|PAM 認証|PAM 身份验证
Snippets and search|스니펫과 검색|スニペットと検索|代码片段与搜索
Preferences and shortcuts|설정과 단축키|設定とショートカット|设置与快捷键
Use + or ⌘N to enter a host. Choose SSH for a terminal or SFTP for file transfer. Select an OpenSSH alias to inherit its hostname, user, port, and identity.|+ 또는 ⌘N으로 호스트를 입력합니다. 터미널은 SSH, 파일 전송은 SFTP를 선택합니다. OpenSSH 별칭을 선택하면 hostname, 사용자, 포트, 키 설정을 가져옵니다.|+ または ⌘N でホストを入力します。ターミナルには SSH、ファイル転送には SFTP を選びます。OpenSSH エイリアスを選ぶと hostname、ユーザー、ポート、鍵の設定を引き継ぎます。|使用 + 或 ⌘N 输入主机。终端请选择 SSH，文件传输请选择 SFTP。选择 OpenSSH 别名可继承 hostname、用户、端口和密钥设置。
Local files are on the left and remote files are on the right. Drag files between panels to transfer. Use the grip in a remote panel toolbar to move that panel within the same tab. Shift selects a range; ⌘ toggles individual items. Right-click files for actions. Remote-to-remote copies work between remote panels in the same tab.|왼쪽은 로컬, 오른쪽은 원격 파일입니다. 패널 사이에 끌어 파일을 전송하세요. 원격 패널 도구 막대의 잡기 아이콘을 끌면 같은 탭 안에서 패널을 이동할 수 있습니다. Shift는 범위 선택, ⌘는 개별 항목 선택입니다. 파일을 우클릭하면 동작 메뉴가 열립니다. 원격 간 복사는 같은 탭 안의 원격 패널 사이에서 가능합니다.|左側がローカル、右側がリモートです。パネル間でドラッグして転送します。リモートパネルのツールバーにあるグリップをドラッグすると、同じタブ内でパネルを移動できます。Shift で範囲選択、⌘ で個別選択します。ファイルを右クリックすると操作メニューが開きます。同じタブ内のリモートパネル間でリモートコピーできます。|左侧是本地文件，右侧是远程文件。在面板间拖动文件即可传输。拖动远程面板工具栏中的抓手，可在同一标签页内移动面板。Shift 选择范围；⌘ 切换单项选择。右键文件可打开操作菜单。同一标签页中的远程面板之间支持远程复制。
Drag tabs to reorder, put them in a workspace, or drop a terminal on an edge to split. Right-click a tab to rename it, set its tab color, duplicate it, put it in a workspace, or close it. Right-click a workspace name to rename it or set its separate workspace color. ⌘D splits right; ⌘⇧D splits down.|탭을 끌어 순서를 바꾸거나 워크스페이스에 넣고, 터미널 가장자리에 놓아 분할하세요. 탭 우클릭으로 이름·탭 색상을 바꾸거나 복제·워크스페이스 지정·닫기를 할 수 있습니다. 워크스페이스 이름 우클릭으로 이름을 바꾸거나 탭 색상과 별개인 워크스페이스 색상을 설정합니다. ⌘D는 오른쪽, ⌘⇧D는 아래로 분할합니다.|タブをドラッグして並べ替えたりワークスペースに入れたりし、ターミナルの端にドロップして分割します。タブを右クリックすると名前やタブ色の変更、複製、ワークスペースへの指定、閉じるができます。ワークスペース名を右クリックすると名前変更やタブ色とは別のワークスペース色の設定ができます。⌘D は右、⌘⇧D は下に分割します。|拖动标签页可排序或放入工作区，将终端拖到边缘可分屏。右键标签页可重命名、设置标签颜色、复制、放入工作区或关闭。右键工作区名称可重命名，或设置独立于标签颜色的工作区颜色。⌘D 向右分屏；⌘⇧D 向下分屏。
Save selected open tabs or entire open workspaces, including split layout and SFTP paths. Opening a workspace adds its tabs as one open workspace named after it, and keeps current sessions open. That open workspace stays linked to the saved one: right-click it to update the saved workspace with its tabs, or to save an unsaved open workspace as a new one. Organize saved workspaces into folders: right-click a folder to rename or remove it, drag a workspace onto a folder, or right-click a workspace and choose Move to. To update a saved workspace, right-click it and choose Update with Open Tabs, or save the selected tabs under its existing name. Restored connections authenticate again. Right-click a saved workspace to rename or delete it.|열린 탭 또는 열린 워크스페이스를 선택해 분할 구조와 SFTP 경로까지 저장합니다. 워크스페이스를 열면 저장된 탭이 워크스페이스 이름을 단 열린 워크스페이스 하나로 추가되고 기존 세션은 유지됩니다. 이 열린 워크스페이스는 저장한 워크스페이스와 연결된 상태로 유지됩니다. 우클릭해 저장한 워크스페이스를 이 탭들로 업데이트하거나, 연결되지 않은 열린 워크스페이스를 새 워크스페이스로 저장할 수 있습니다. 저장한 워크스페이스는 폴더로 정리할 수 있습니다. 폴더를 우클릭해 이름을 바꾸거나 삭제하고, 워크스페이스를 폴더 위로 끌어 놓거나 우클릭해 이동을 선택하세요. 저장한 워크스페이스를 우클릭해 현재 열린 탭으로 업데이트하거나, 같은 이름으로 저장하면 선택한 탭으로 업데이트합니다. 복원한 연결은 다시 인증해야 합니다. 저장한 워크스페이스를 우클릭해 이름을 바꾸거나 삭제하세요.|開いているタブまたは開いているワークスペースを選択し、分割構成と SFTP パスを保存します。ワークスペースを開くと、保存したタブがワークスペース名の開いたワークスペース 1 つとして追加され、現在のセッションは維持されます。この開いたワークスペースは保存済みワークスペースと連携したままになります。右クリックすると、連携先の保存済みワークスペースをこのタブで更新したり、連携していない開いたワークスペースを新しいワークスペースとして保存したりできます。保存済みワークスペースはフォルダにまとめられます。フォルダを右クリックして名前変更・削除したり、ワークスペースをフォルダへドラッグしたり、右クリックして「移動」を選んだりできます。保存済みワークスペースを右クリックして開いているタブで更新するか、同じ名前で保存すると選択したタブで更新します。復元した接続では再認証が必要です。保存済みワークスペースを右クリックして名前変更・削除できます。|选择已打开的标签页或整个已打开的工作区，可保存分屏布局和 SFTP 路径。打开工作区时，已保存的标签页会作为一个以工作区名称命名的已打开工作区加入，并保留当前会话。该已打开工作区会保持与已保存工作区的关联。右键它可用其中的标签页更新已保存的工作区，或把未关联的已打开工作区保存为新工作区。已保存的工作区可以放入文件夹：右键文件夹可重命名或删除，把工作区拖到文件夹上，或右键工作区选择移动。右键已保存工作区可用当前打开的标签页更新，或以相同名称保存即可用所选标签页更新。恢复的连接需要重新验证。右键已保存工作区可重命名或删除。
Turn on Auto-Update from a saved workspace's right-click menu. A window that opens an auto-update workspace saves its tabs to it after a short pause: tabs you add, close or move, and folder changes. Tabs that were already open are not saved into it. Saving waits while a tab is still connecting, and only one window can auto-update a workspace at a time.|저장한 워크스페이스를 우클릭해 자동 업데이트를 켜세요. 자동 업데이트 워크스페이스를 연 창은 잠시 뒤 탭 변화를 그 워크스페이스에 저장합니다. 추가·닫기·이동한 탭과 폴더 변경이 대상입니다. 워크스페이스를 열기 전부터 열려 있던 탭은 저장되지 않습니다. 탭이 연결 중이면 저장을 기다리며, 한 번에 한 창만 워크스페이스를 자동 업데이트할 수 있습니다.|保存済みワークスペースを右クリックして自動更新をオンにします。自動更新のワークスペースを開いたウィンドウは、少し経ってからタブの変更をそのワークスペースに保存します。追加・終了・移動したタブとフォルダの変更が対象です。ワークスペースを開く前から開いていたタブは保存されません。タブが接続中の間は保存を待ち、一度に自動更新できるウィンドウは 1 つだけです。|右键已保存的工作区并开启自动更新。打开自动更新工作区的窗口会在短暂停顿后，将标签页的变化保存到该工作区，包括新增、关闭、移动的标签页以及文件夹变化。打开工作区前已经打开的标签页不会保存进去。标签页仍在连接时会等待保存，且同一时间只有一个窗口可以自动更新该工作区。
Keyboard-interactive questions appear in the session. Save reusable answers after a successful login, or create global exact-match and regular-expression rules in Preferences → Authentication. Saved values are plain text in the local profile file. Turn off automatic sending if you want to review answers first.|Keyboard-interactive 질문은 세션에 표시됩니다. 로그인 성공 후 재사용할 응답을 저장하거나 설정 → 인증에서 전역 완전 일치·정규식 규칙을 만드세요. 저장값은 로컬 프로필 파일에 평문으로 보관됩니다. 응답을 확인한 뒤 보내려면 자동 전송을 끄세요.|Keyboard-interactive の質問はセッションに表示されます。ログイン成功後に回答を保存するか、設定 → 認証で完全一致・正規表現のグローバルルールを作成します。保存値はローカルプロファイルに平文で保存されます。確認してから送信するには自動送信をオフにします。|Keyboard-interactive 问题会显示在会话中。成功登录后可保存可重用回答，也可在设置 → 身份验证中创建全局精确匹配和正则规则。已保存的值以明文存储在本地配置文件中。若要先检查回答，请关闭自动发送。
Select recent terminal output and right-click to create a trigger. Choose notify, ask for input in the matching pane, or send a saved response when new output matches. Saved responses can contain multiple lines; each line is sent with Return. Enable or disable rules in the manager beside Snippets.|최근 터미널 출력을 선택하고 우클릭해 트리거를 만드세요. 새 출력이 일치하면 알림, 해당 창에서 입력 요청, 저장 응답 전송 중 동작을 선택합니다. 저장 응답은 여러 줄로 입력할 수 있고 각 줄 끝에 Return을 보냅니다. Snippets 옆 트리거 관리창에서 규칙을 켜거나 끌 수 있습니다.|最近のターミナル出力を選択して右クリックし、トリガーを作成します。新しい出力が一致したとき、通知、ペインでの入力要求、保存済み応答の送信を選べます。保存済み応答は複数行にでき、各行の末尾に Return を送ります。Snippets の横の管理画面でルールを有効・無効にできます。|选择最近的终端输出并右键创建触发器。匹配新输出时，可选择提醒、在对应窗格请求输入或发送已保存回答。已保存回答可包含多行，每行末尾发送 Return。可在 Snippets 旁的管理器中启用或停用规则。
⌘P opens snippets; choose one to paste it into the focused terminal. ⌘F searches terminal output. Return moves to the next match and Shift+Return moves to the previous match.|⌘P로 스니펫을 열고 선택한 명령을 포커스된 터미널에 붙여넣습니다. ⌘F로 터미널 출력을 검색합니다. Return은 다음 결과, Shift+Return은 이전 결과입니다.|⌘P でスニペットを開き、選択した内容をフォーカス中のターミナルに貼り付けます。⌘F で出力を検索します。Return は次、Shift+Return は前の結果へ移動します。|⌘P 打开代码片段并粘贴到当前终端。⌘F 搜索终端输出。Return 转到下一个结果，Shift+Return 转到上一个结果。
Open Preferences with ⌘,. Choose installed terminal fonts, theme, transparency, and scrollback behavior. ⌘+ and ⌘− adjust terminal text; ⌘0 resets its size. Preferences → Shortcuts lists available key bindings.|⌘,로 설정을 엽니다. 설치된 터미널 글꼴, 테마, 투명도와 스크롤백을 설정할 수 있습니다. ⌘+와 ⌘−는 글자 크기를 조절하고 ⌘0은 초기화합니다. 설정 → 단축키에서 키 목록을 확인하세요.|⌘, で設定を開きます。インストール済みフォント、テーマ、透明度、スクロールバックを設定できます。⌘+ と ⌘− で文字サイズを変更し、⌘0 で戻します。設定 → ショートカットでキー一覧を確認できます。|按 ⌘, 打开设置。可设置已安装字体、主题、透明度和回滚缓冲区。⌘+ 和 ⌘− 调整终端文字大小，⌘0 恢复默认值。设置 → 快捷键可查看按键列表。
About|앱 정보|情報|关于
Language and appearance|언어 및 모양|言語と外観|语言和外观
Language|언어|言語|语言
Appearance|모양|外観|外观
Theme|테마|テーマ|主题
System|시스템 설정|システム設定|跟随系统
Light|라이트|ライト|浅色
Dark|다크|ダーク|深色
Connections|연결|接続|连接
SSH configuration files|SSH 설정 파일|SSH 設定ファイル|SSH 配置文件
OpenSSH Config…|OpenSSH 설정…|OpenSSH 設定…|OpenSSH 配置…
Software Updates|소프트웨어 업데이트|ソフトウェアアップデート|软件更新
Install updates automatically|업데이트 자동 설치|アップデートを自動でインストール|自动安装更新
Install Updates Automatically|업데이트 자동 설치|アップデートを自動でインストール|自动安装更新
Check for a new version|새 버전 확인|新しいバージョンを確認|检查新版本
Check for Updates…|업데이트 확인…|アップデートを確認…|检查更新…
Support Development…|개발 후원…|開発を支援…|赞助开发…
Agents|에이전트|エージェント|智能体
Enable local agent access|로컬 에이전트 접속 허용|ローカルエージェントのアクセスを許可|允许本地智能体访问
Authentication requests|인증 요청|認証リクエスト|身份验证请求
Agent clients|에이전트 클라이언트|エージェントクライアント|智能体客户端
Token is shown once.|토큰은 한 번만 표시됩니다.|トークンは一度だけ表示されます。|令牌仅显示一次。
Token help|토큰 도움말|トークンのヘルプ|令牌帮助
Save for installed skills|설치된 스킬에 저장|インストール済みスキル用に保存|保存供已安装技能使用
Forget saved token|저장된 토큰 삭제|保存済みトークンを削除|删除已保存的令牌
Saved token for installed skills. The CLI reads it automatically.|설치된 스킬용 토큰이 저장되어 CLI가 자동으로 사용합니다.|インストール済みスキル用のトークンを保存しました。CLI が自動的に読み込みます。|已保存供已安装技能使用的令牌。CLI 会自动读取。
Token saved for installed skills.|설치된 스킬용 토큰을 저장했습니다.|インストール済みスキル用のトークンを保存しました。|已保存供已安装技能使用的令牌。
Token removed.|저장된 토큰을 삭제했습니다.|保存済みトークンを削除しました。|已删除已保存的令牌。
This token is shown only once. Save it for installed skills or copy it before closing. After this window closes, PromeFTP cannot show it again.|이 토큰은 한 번만 표시됩니다. 설치된 스킬용으로 저장하거나 닫기 전에 복사하세요. 창을 닫으면 PromeFTP에서 다시 볼 수 없습니다.|このトークンは一度だけ表示されます。インストール済みスキル用に保存するか、閉じる前にコピーしてください。ウィンドウを閉じると再表示できません。|此令牌仅显示一次。请保存供已安装技能使用，或在关闭前复制。窗口关闭后 PromeFTP 无法再次显示。
Saving stores the plain-text token in a local 0600 file. PromeFTP CLI reads it automatically; the token is never written into skill files.|토큰은 권한이 제한된 0600 로컬 파일에 평문으로 저장되고 PromeFTP CLI가 자동으로 읽습니다. 스킬 파일에는 토큰을 기록하지 않습니다.|トークンはアクセス制限された 0600 のローカルファイルに平文で保存され、PromeFTP CLI が自動的に読み込みます。スキルファイルには書き込みません。|令牌以明文保存在权限受限的本地 0600 文件中，PromeFTP CLI 会自动读取；令牌不会写入技能文件。
Forget saved token removes the local copy. Revoking its client also removes the saved token.|저장된 토큰 삭제로 로컬 사본을 지울 수 있습니다. 해당 클라이언트를 해지해도 토큰이 삭제됩니다.|保存済みトークンを削除するとローカルコピーが消去されます。対応するクライアントを無効化した場合も削除されます。|删除已保存令牌可移除本地副本。撤销其客户端也会删除该令牌。
Without saving, copy the token before closing and provide it as|저장하지 않으면 창을 닫기 전에 토큰을 복사해 다음 변수로 전달하세요.|保存しない場合は閉じる前にトークンをコピーし、次の環境変数として渡してください。|如果不保存，请在关闭前复制令牌，并将其作为以下变量提供：
. If lost, revoke and register the client again.|. 토큰을 잃어버리면 클라이언트를 해지한 뒤 다시 등록하세요.|。紛失した場合はクライアントを無効化して再登録してください。|。如果令牌丢失，请撤销客户端并重新注册。
Client name|클라이언트 이름|クライアント名|客户端名称
Register & Copy Token|등록하고 토큰 복사|登録してトークンをコピー|注册并复制令牌
Revoke Client|클라이언트 권한 철회|クライアントを無効化|撤销客户端
Registering a client opens a one-time token window. Copy the token before closing; it cannot be shown again. Set it as PROMEFTP_AGENT_TOKEN in your agent runtime. If it is lost, revoke this client and register it again. Do not paste the token into chat or shell history.|클라이언트를 등록하면 토큰이 한 번 표시되는 창이 열립니다. 창을 닫기 전에 복사하고 에이전트 실행 환경에서 PROMEFTP_AGENT_TOKEN으로 설정하세요. 닫은 뒤에는 다시 볼 수 없습니다. 토큰을 잃어버리면 해당 클라이언트를 해지하고 다시 등록하세요. 채팅이나 셸 명령 기록에 토큰을 붙여 넣지 마세요.|クライアントを登録すると、トークンを一度だけ表示するウィンドウが開きます。閉じる前にコピーし、エージェントの実行環境で PROMEFTP_AGENT_TOKEN に設定してください。閉じた後は再表示できません。紛失した場合はクライアントを無効化して再登録してください。チャットやシェルの履歴に貼り付けないでください。|注册客户端后会打开一次性令牌窗口。请在关闭前复制，并将其设置为智能体运行环境中的 PROMEFTP_AGENT_TOKEN。窗口关闭后无法再次查看。如果令牌丢失，请撤销客户端并重新注册。请勿将令牌粘贴到聊天或 shell 历史记录中。
This token is shown only once. Copy it before closing and set it as PROMEFTP_AGENT_TOKEN in your agent runtime. After this window closes, PromeFTP cannot show it again.|此令牌只显示一次。请在关闭前复制，并在智能体运行环境中将其设为 PROMEFTP_AGENT_TOKEN。窗口关闭后 PromeFTP 无法再次显示。|このトークンは一度だけ表示されます。閉じる前にコピーし、エージェントの実行環境で PROMEFTP_AGENT_TOKEN に設定してください。ウィンドウを閉じると、PromeFTP では再表示できません。|此令牌仅显示一次。请在关闭前复制，并将其设置为智能体运行环境中的 PROMEFTP_AGENT_TOKEN。窗口关闭后 PromeFTP 无法再次显示。
Agent token|에이전트 토큰|エージェントトークン|智能体令牌
Copy Token|토큰 복사|トークンをコピー|复制令牌
Token copied to clipboard.|토큰을 클립보드에 복사했습니다.|トークンをクリップボードにコピーしました。|令牌已复制到剪贴板。
Token hidden. Revoke and register a new client if you need another token.|토큰 창을 닫았습니다. 새 토큰이 필요하면 클라이언트를 해지한 뒤 다시 등록하세요.|トークンウィンドウを閉じました。新しいトークンが必要な場合はクライアントを無効化して再登録してください。|令牌窗口已关闭。如需新令牌，请撤销客户端并重新注册。
Skill installed. Reload skills or start a new agent session.|스킬을 설치했습니다. 에이전트에서 스킬을 새로 고치거나 새 세션을 시작하세요.|スキルをインストールしました。エージェントのスキルを再読み込みするか、新しいセッションを開始してください。|技能已安装。请重新加载智能体技能或开始新的智能体会话。
The installed app provides the CLI.|설치된 앱에 CLI가 포함되어 있습니다.|インストール済みアプリに CLI が含まれています。|已安装的应用包含 CLI。
Save access again after a bookmark change.|북마크를 변경한 뒤 접근 권한을 다시 저장하세요.|ブックマークを変更した後、アクセス権を再度保存してください。|书签更改后请重新保存访问权限。
Enter a client name.|클라이언트 이름을 입력하세요.|クライアント名を入力してください。|请输入客户端名称。
No matching activity.|일치하는 활동이 없습니다.|一致するアクティビティはありません。|没有匹配的活动。
Client|클라이언트|クライアント|客户端
Bookmark|북마크|ブックマーク|书签
SSH target|SSH 대상|SSH 接続先|SSH 目标
Jump host|점프 호스트|踏み台ホスト|跳板主机
Allow this SSH command?|이 SSH 명령을 실행하도록 허용할까요?|この SSH コマンドの実行を許可しますか？|是否允许执行此 SSH 命令？
Always Allow This Session|이 세션에서는 항상 허용|このセッションでは常に許可|本次会话始终允许
Deny|거부|拒否|拒绝
Run Command|명령 실행|コマンドを実行|运行命令
Agent client|에이전트 클라이언트|エージェントクライアント|智能体客户端
Default SSH user|기본 SSH 사용자|既定の SSH ユーザー|默认 SSH 用户
Register an agent client?|에이전트 클라이언트를 등록할까요?|エージェントクライアントを登録しますか？|要注册智能体客户端吗？
Register|등록|登録|注册
Close|닫기|閉じる|关闭
allowed|허용|許可|已允许
denied|거부|拒否|已拒绝
success|성공|成功|成功
failed|실패|失敗|失败
unknown|알 수 없음|不明|未知
waiting_for_user|사용자 응답 대기|ユーザー応答待ち|等待用户
closed|종료|終了|已关闭
Bookmark access|북마크 접근 권한|ブックマークへのアクセス|书签访问权限
Uses this bookmark's SSH settings.|이 북마크의 SSH 설정을 사용합니다.|このブックマークの SSH 設定を使用します。|使用此书签的 SSH 设置。
SSH connection help|SSH 연결 도움말|SSH 接続のヘルプ|SSH 连接帮助
OpenSSH aliases, Include, ProxyJump, and ProxyCommand are honored.|OpenSSH 별칭, Include, ProxyJump, ProxyCommand 설정을 적용합니다.|OpenSSH のエイリアス、Include、ProxyJump、ProxyCommand を適用します。|支持 OpenSSH 别名、Include、ProxyJump 和 ProxyCommand。
Target and jump host keys must be trusted. ProxyCommand may start a local process.|대상과 점프 호스트의 키를 미리 신뢰해야 합니다. ProxyCommand는 로컬 프로세스를 실행할 수 있습니다.|接続先と踏み台ホストの鍵を事前に信頼する必要があります。ProxyCommand はローカルプロセスを起動する場合があります。|目标主机和跳板主机的密钥必须已受信任。ProxyCommand 可能会启动本地进程。
PAM login strings like account@host@account@host are accepted as SSH usernames.|account@host@account@host 형태의 PAM 로그인 문자열을 SSH 사용자명으로 사용할 수 있습니다.|account@host@account@host のような PAM ログイン文字列を SSH ユーザー名として使用できます。|可将 account@host@account@host 格式的 PAM 登录字符串用作 SSH 用户名。
Showing the 5 most recent activities.|최근 활동 5건을 표시합니다.|最近のアクティビティ 5 件を表示しています。|显示最近 5 条活动记录。
Use a valid SSH host name or alias.|유효한 SSH 호스트명 또는 별칭을 입력하세요.|有効な SSH ホスト名またはエイリアスを指定してください。|请输入有效的 SSH 主机名或别名。
Use a valid SSH username.|유효한 SSH 사용자 이름을 입력하세요.|有効な SSH ユーザー名を指定してください。|请输入有效的 SSH 用户名。
Use an absolute path for the identity file.|개인 키 파일은 절대 경로로 지정하세요.|秘密鍵ファイルには絶対パスを指定してください。|请为身份文件使用绝对路径。
Remote directory|원격 디렉터리|リモートディレクトリ|远程目录
Allow SFTP browsing|SFTP 탐색 허용|SFTP の参照を許可|允许浏览 SFTP
Allow downloads|다운로드 허용|ダウンロードを許可|允许下载
Use saved authentication|저장된 인증 정보 사용|保存済みの認証情報を使用|使用已保存的身份验证信息
Allow SSH commands with approval|승인 후 SSH 명령 허용|承認した SSH コマンドを許可|批准后允许运行 SSH 命令
Optional task name|등록 작업 이름|タスク名（任意）|任务名称（可选）
Fixed SSH command|등록할 SSH 명령|固定 SSH コマンド|预设 SSH 命令
PAM rules|PAM 규칙|PAM ルール|PAM 规则
Notification triggers|알림 트리거|通知トリガー|通知触发器
Save Access|접근 권한 저장|アクセス権を保存|保存访问权限
Remove Access|접근 권한 제거|アクセス権を削除|移除访问权限
Install a skill|스킬 설치|スキルをインストール|安装技能
Install or Update|설치 또는 업데이트|インストールまたは更新|安装或更新
Remove Skill|스킬 제거|スキルを削除|移除技能
Update this skill automatically|이 스킬 자동 업데이트|スキルを自動更新|自动更新此技能
Activity history|활동 이력|アクティビティ履歴|活动记录
Retention (days)|보관 기간(일)|保持期間（日）|保留天数
Save Retention|보관 기간 저장|保持期間を保存|保存保留期限
Register a client to create an agent token.|에이전트 토큰을 만들려면 클라이언트를 등록하세요.|エージェントトークンを作成するにはクライアントを登録してください。|注册客户端以创建智能体令牌。
Choose client|클라이언트 선택|クライアントを選択|选择客户端
All|전체|すべて|全部
Detected|감지됨|検出済み|已检测
Automatic updates|자동 업데이트|自動更新|自动更新
From|시작일|開始日|开始日期
Result|결과|結果|结果
Operation|작업|操作|操作
Request ID|요청 ID|リクエスト ID|请求 ID
Session ID|세션 ID|セッション ID|会话 ID
Agent|에이전트|エージェント|智能体
waiting for approval|승인 대기|承認待ち|等待批准
denied by user|사용자가 거부함|ユーザーが拒否|用户已拒绝
timed out|시간 초과|タイムアウト|已超时
Shell closed. The agent session stays open.|셸이 종료되었습니다. 에이전트 세션은 유지됩니다.|シェルが終了しました。エージェントセッションは維持されます。|Shell 已退出，智能体会话保持打开。
Agent session ended|에이전트 세션 종료|エージェントセッション終了|智能体会话已结束
The server closed the connection|서버가 연결을 종료했습니다|サーバーが接続を閉じました|服务器已关闭连接
Idle for 10 minutes|10분 동안 사용 없음|10 分間操作なし|闲置 10 分钟
A request took too long|요청이 너무 오래 걸렸습니다|リクエストに時間がかかりすぎました|请求耗时过长
The agent closed the session|에이전트가 세션을 닫았습니다|エージェントがセッションを閉じました|智能体已关闭会话
Agent permissions changed|에이전트 권한이 변경되었습니다|エージェントの権限が変更されました|智能体权限已更改
Agent access turned off|에이전트 접근이 꺼졌습니다|エージェントのアクセスがオフになりました|智能体访问已关闭
Agent service stopped|에이전트 서비스가 중지되었습니다|エージェントサービスが停止しました|智能体服务已停止
You closed this tab|이 탭을 닫았습니다|このタブを閉じました|您关闭了此标签页
Authentication was not finished in time|인증이 시간 안에 끝나지 않았습니다|認証が時間内に完了しませんでした|未在规定时间内完成认证
Authentication was cancelled|인증이 취소되었습니다|認証がキャンセルされました|认证已取消
User|사용자|ユーザー|用户
Project|프로젝트|プロジェクト|项目
Save as New Bookmark|새 북마크로 저장|新しいブックマークとして保存|另存为新书签
Refresh History|이력 새로고침|履歴を更新|刷新记录
Export JSON|JSON으로 내보내기|JSON をエクスポート|导出 JSON
Include paths|경로 포함|パスを含める|包含路径
Show session timeline|세션 타임라인 보기|セッションの履歴を表示|查看会话时间线
Close active sessions before updating.|업데이트하기 전에 실행 중인 세션을 닫아 주세요.|更新する前に実行中のセッションを閉じてください。|更新前请关闭正在运行的会话。
Text|텍스트|テキスト|文本
Font family|글꼴|フォント|字体
Font size|글꼴 크기|フォントサイズ|字体大小
Scrollback|스크롤백|スクロールバック|回滚缓冲区
Unlimited scrollback|무제한 스크롤백|スクロールバックを無制限にする|无限回滚
Line limit|최대 줄 수|最大行数|行数上限
Keeps output in memory for the current session. Long sessions can use more memory.|현재 세션의 출력을 메모리에 보관합니다. 세션이 길어지면 메모리 사용량이 늘어날 수 있습니다.|現在のセッションの出力をメモリに保持します。長時間のセッションではメモリ使用量が増えることがあります。|在内存中保留当前会话的输出。长时间运行的会话可能占用更多内存。
Keyboard|키보드|キーボード|键盘
Use Option as Meta|Option 키를 Meta로 사용|Option キーを Meta として使う|将 Option 键用作 Meta
Global PAM Rules|전역 PAM 규칙|グローバル PAM ルール|全局 PAM 规则
Add Rule|규칙 추가|ルールを追加|添加规则
Rules apply to all SSH and SFTP connections.|모든 SSH 및 SFTP 연결에 적용됩니다.|すべての SSH および SFTP 接続に適用されます。|适用于所有 SSH 和 SFTP 连接。
Regex examples|정규식 예제|正規表現の例|正则表达式示例
matches the whole question.|는 질문 전체와 일치합니다.|は質問全体に一致します。|匹配整条提示。
matches a line break in one question.|은 한 질문 안의 줄바꿈과 일치합니다.|は質問内の改行に一致します。|匹配一条提示内的换行。
ignores case.|는 대소문자를 구분하지 않습니다.|は大文字と小文字を区別しません。|忽略大小写。
Authentication Storage|인증 정보 저장|認証情報の保存|认证信息存储
Allow OpenSSH to use Keychain|OpenSSH 키체인 사용 허용|OpenSSH にキーチェーンの使用を許可|允许 OpenSSH 使用钥匙串
Load saved PAM answers on connect|연결 시 저장된 PAM 응답 불러오기|接続時に保存済み PAM 応答を読み込む|连接时加载已保存的 PAM 回答
Saved passwords and answers are stored unencrypted in your local profile file. macOS account permissions restrict access.|저장된 암호와 응답은 로컬 프로필 파일에 암호화 없이 보관됩니다. macOS 계정 권한으로 접근을 제한합니다.|保存したパスワードと回答はローカルのプロファイルファイルに暗号化せず保存されます。macOS アカウント権限でアクセスを制限します。|保存的密码和回答以未加密形式存储在本地配置文件中。macOS 账户权限会限制访问。
Saved Answers|저장된 응답|保存済みの応答|已保存的回答
Send saved answers automatically|저장된 응답 자동 전송|保存済みの応答を自動送信|自动发送已保存的回答
No saved answers|저장된 응답이 없습니다|保存済みの応答はありません|没有已保存的回答
New answer (optional)|새 응답 (선택 사항)|新しい応答（任意）|新回答（可选）
New answer|새 응답|新しい応答|新回答
Use this answer across all SSH and SFTP connections?|이 응답을 모든 SSH 및 SFTP 연결에 사용할까요?|この応答をすべての SSH と SFTP 接続で使いますか？|要在所有 SSH 和 SFTP 连接中使用此回答吗？
Move to Global|전역으로 이동|グローバルに移動|移至全局
Moved to Global PAM Rules|전역 PAM 규칙으로 이동했습니다|グローバル PAM ルールに移動しました|已移至全局 PAM 规则
Answer removed|응답을 삭제했습니다|応答を削除しました|已删除回答
Answer updated|응답을 수정했습니다|応答を更新しました|已更新回答
New global rule|새 전역 규칙|新しいグローバルルール|新建全局规则
Question matching|질문 매칭 방식|質問の照合方法|提示匹配方式
Exact match|정확히 일치|完全一致|完全匹配
Regular expression|정규식|正規表現|正则表达式
PAM question or pattern|PAM 질문 또는 패턴|PAM の質問またはパターン|PAM 提示或匹配模式
Question pattern, e.g. ^OTP code.*:$|질문 패턴. 예: ^OTP code.*:$|質問パターン。例: ^OTP code.*:$|提示匹配模式，例如 ^OTP code.*:$
Exact PAM question|정확한 PAM 질문|PAM の質問全文|完整的 PAM 提示
Answer|응답|応答|回答
Global PAM answer|전역 PAM 응답|グローバル PAM 応答|全局 PAM 回答
Global rule saved|전역 규칙을 저장했습니다|グローバルルールを保存しました|已保存全局规则
Show answer|응답 보기|応答を表示|显示回答
Hide answer|응답 숨기기|応答を隠す|隐藏回答
Show saved answer|저장된 응답 보기|保存済みの応答を表示|显示已保存的回答
Hide saved answer|저장된 응답 숨기기|保存済みの応答を隠す|隐藏已保存的回答
Could not read the saved answer.|저장된 응답을 읽을 수 없습니다.|保存済みの応答を読み込めませんでした。|无法读取已保存的回答。
Build|빌드|ビルド|构建
Last update check|마지막 업데이트 확인|前回のアップデート確認|上次检查更新
No update checks yet|업데이트 확인 기록이 없습니다|アップデートの確認履歴がありません|尚未检查更新
Installation waits for active sessions and pending writes.|실행 중인 세션과 저장 작업이 끝나면 설치합니다.|実行中のセッションと書き込みの完了後にインストールします。|活动会话与写入任务结束后再安装。
Licenses|라이선스|ライセンス|许可证
PromeFTP © Promlee. Sparkle, Electron, and xterm.js are MIT licensed.|PromeFTP © Promlee. Sparkle, Electron, xterm.js는 MIT 라이선스를 사용합니다.|PromeFTP © Promlee。Sparkle、Electron、xterm.js は MIT ライセンスです。|PromeFTP © Promlee。Sparkle、Electron 和 xterm.js 使用 MIT 许可证。
System Monospace|시스템 고정폭 글꼴|システムの等幅フォント|系统等宽字体
Custom font|사용자 지정 글꼴|カスタムフォント|自定义字体
Custom font…|사용자 지정 글꼴…|カスタムフォント…|自定义字体…
Version|버전|バージョン|版本
SSH and SFTP for macOS, by Promlee.|Promlee의 macOS용 SSH 및 SFTP 앱입니다.|Promlee による macOS 用 SSH・SFTP アプリ。|由 Promlee 开发的 macOS SSH 和 SFTP 应用。
Release Notes|릴리스 노트|リリースノート|发行说明
User Guide|사용 가이드|ユーザーガイド|使用指南
Report an Issue|문제 신고|問題を報告|报告问题
Save|저장|保存|保存
Apply|적용|適用|应用
Remove|삭제|削除|移除
Remove saved workspace?|저장된 워크스페이스를 제거할까요?|保存済みワークスペースを削除しますか?|移除已保存的工作区?
Cancel|취소|キャンセル|取消
OK|확인|OK|确定
Quit with open sessions?|연결된 세션이 있습니다. 종료할까요?|接続中のセッションがあります。終了しますか？|有已连接的会话，要退出吗？
Quitting closes every open session and agent tab.|종료하면 열려 있는 모든 세션과 에이전트 탭이 닫힙니다.|終了すると、開いているすべてのセッションとエージェントタブが閉じます。|退出会关闭所有已打开的会话和智能体标签页。
Quit|종료|終了|退出
Send|전송|送信|发送
Done|완료|完了|完成
App|앱|アプリ|应用
File|파일|ファイル|文件
Edit|편집|編集|编辑
Window|창|ウインドウ|窗口
New Host|새 호스트|新規ホスト|新建主机
New Window|새 창|新規ウインドウ|新建窗口
Local Shell|로컬 셸|ローカルシェル|本地 Shell
Close Tab|탭 닫기|タブを閉じる|关闭标签页
Close Pane|패널 닫기|ペインを閉じる|关闭窗格
Close Tabs to the Right|오른쪽 탭 닫기|右側のタブを閉じる|关闭右侧标签页
Close Tabs to the Left|왼쪽 탭 닫기|左側のタブを閉じる|关闭左侧标签页
Close Other Tabs|다른 탭 모두 닫기|他のタブをすべて閉じる|关闭其他标签页
Close All Tabs|모든 탭 닫기|すべてのタブを閉じる|关闭所有标签页
Move to New Window|새 창으로 이동|新規ウインドウへ移動|移到新窗口
Close Tab in Workspace?|워크스페이스의 탭을 닫을까요?|ワークスペースのタブを閉じますか？|关闭工作区中的标签页？
Closing the entire workspace closes all of its tabs.|워크스페이스 전체를 닫으면 그 안의 모든 탭이 닫힙니다.|ワークスペース全体を閉じると、その中のすべてのタブが閉じられます。|关闭整个工作区会关闭其中的所有标签页。
{queued} of {total} items were queued before the error.|{total}개 중 {queued}개가 오류 전에 큐에 들어갔습니다.|エラーの前に {total} 件中 {queued} 件がキューに追加されました。|出错前已有 {queued} / {total} 项加入队列。
Closing this tab interrupts its running and queued transfers.|이 탭을 닫으면 진행 중이거나 대기 중인 전송이 중단됩니다.|このタブを閉じると、実行中と待機中の転送が中断されます。|关闭此标签页会中断其正在进行和排队中的传输。
Closing this workspace disconnects its live sessions.|워크스페이스를 닫으면 실행 중인 세션의 연결이 끊어집니다.|このワークスペースを閉じると、接続中のセッションが切断されます。|关闭此工作区会断开其中正在使用的会话。
Auto-update is on, so the saved workspace also loses this tab.|자동 업데이트가 켜져 있어 저장된 워크스페이스에서도 이 탭이 빠집니다.|自動更新がオンのため、保存済みのワークスペースからもこのタブが削除されます。|已开启自动更新，因此已保存的工作区也会失去此标签页。
Close This Tab|이 탭만 닫기|このタブだけを閉じる|仅关闭此标签页
Close Entire Workspace|워크스페이스 전체 닫기|ワークスペース全体を閉じる|关闭整个工作区
Close Workspace|워크스페이스 닫기|ワークスペースを閉じる|关闭工作区
Move Workspace to New Window|워크스페이스 새 창으로 이동|ワークスペースを新規ウインドウへ移動|将工作区移到新窗口
Snippets|스니펫|スニペット|代码片段
Find|찾기|検索|查找
Split Right|오른쪽으로 분할|右に分割|向右拆分
Split Down|아래로 분할|下に分割|向下拆分
Clear Buffer|버퍼 지우기|バッファを消去|清除缓冲区
Clear Scrollback|스크롤백 지우기|スクロールバックを消去|清除滚动缓冲区
Increase Font Size|글꼴 키우기|フォントサイズを拡大|增大字号
Decrease Font Size|글꼴 줄이기|フォントサイズを縮小|减小字号
Reset Font Size|글꼴 크기 초기화|フォントサイズをリセット|重置字号
Copy selection|선택 영역 복사|選択範囲をコピー|复制选区
Run|실행|実行|运行
Paste|붙여넣기|ペースト|粘贴
Previous prompt mark|이전 프롬프트 표시|前のプロンプトマーク|上一提示标记
Next prompt mark|다음 프롬프트 표시|次のプロンプトマーク|下一提示标记
Toggle sidebar|사이드바 전환|サイドバーを切り替え|切换侧边栏
Local shell (⌘T)|로컬 셸 (⌘T)|ローカルシェル (⌘T)|本地 Shell (⌘T)
Local shell|로컬 셸|ローカルシェル|本地 Shell
New SFTP connection|새 SFTP 연결|新規 SFTP 接続|新建 SFTP 连接
Bookmarks|북마크|ブックマーク|书签
History|기록|履歴|历史记录
Filter|필터|絞り込み|筛选
Filter bookmarks|북마크 필터|ブックマークを絞り込む|筛选书签
Filter connection history|연결 기록 필터|接続履歴を絞り込む|筛选连接历史
New folder|새 폴더|新規フォルダ|新建文件夹
New bookmark folder|새 북마크 폴더|新規ブックマークフォルダ|新建书签文件夹
New host|새 호스트|新規ホスト|新建主机
New host (⌘N)|새 호스트 (⌘N)|新規ホスト (⌘N)|新建主机 (⌘N)
No bookmarks|북마크가 없습니다|ブックマークはありません|没有书签
No recent connections|최근 연결이 없습니다|最近の接続はありません|没有最近连接
PAM authentication settings|PAM 인증 설정|PAM 認証設定|PAM 身份验证设置
Snippets (⌘P)|스니펫 (⌘P)|スニペット (⌘P)|代码片段 (⌘P)
Resize sidebar|사이드바 크기 조절|サイドバーの幅を変更|调整侧边栏宽度
Sessions|세션|セッション|会话
Scroll tabs left|왼쪽으로 탭 스크롤|タブを左にスクロール|向左滚动标签页
Scroll tabs right|오른쪽으로 탭 스크롤|タブを右にスクロール|向右滚动标签页
SSH alias|SSH 별칭|SSH エイリアス|SSH 别名
Use address|주소 사용|アドレスを使用|使用地址
Hostname or IP|호스트명 또는 IP|ホスト名または IP|主机名或 IP
Hostname / IP|호스트명 / IP|ホスト名 / IP|主机名 / IP
Port|포트|ポート|端口
From SSH config|SSH 설정 사용|SSH 設定を使用|使用 SSH 配置
Leave blank to use SSH config|SSH 설정을 사용하려면 비워 두세요|空欄にすると SSH 設定を使用します|留空以使用 SSH 配置
SSH host|SSH 호스트|SSH ホスト|SSH 主机
Login string|로그인 문자열|ログイン文字列|登录字符串
Split at the last @|마지막 @에서 분리|最後の @ で分割|在最后一个 @ 处拆分
Split address|주소 분리|アドレスを分割|拆分地址
Clear the User field to use this login string.|이 로그인 문자열을 사용하려면 사용자 필드를 비워 주세요.|このログイン文字列を使うにはユーザ欄を空にしてください。|清空用户字段以使用此登录字符串。
Key|키|鍵|密钥
Default|기본값|デフォルト|默认
Choose private key|개인 키 선택|秘密鍵を選択|选择私钥
Options|옵션|オプション|选项
Name|이름|名前|名称
Folder|폴더|フォルダ|文件夹
Optional|선택 사항|任意|可选
SSH config|SSH 설정|SSH 設定|SSH 配置
Global options|전역 옵션|グローバルオプション|全局选项
Add directive|지시어 추가|ディレクティブを追加|添加指令
Add Host|Host 추가|Host を追加|添加 Host
Host patterns|호스트 패턴|ホストパターン|主机模式
Remove Host section|Host 섹션 삭제|Host セクションを削除|移除 Host 区块
Match section · preserved|Match 섹션 · 유지됨|Match セクション · 保持|Match 区块 · 保留
Add KEX compatibility|KEX 호환성 추가|KEX 互換性を追加|添加 KEX 兼容项
Added for this Host section. Save to apply.|이 Host 섹션에 추가했습니다. 저장하면 적용됩니다.|この Host セクションに追加しました。保存すると適用されます。|已添加到此 Host 区块。保存后生效。
Finish the new directive or Host entry before saving.|새 지시어나 Host 항목을 완성한 다음 저장하세요.|新しいディレクティブまたは Host 項目を完成させてから保存してください。|请先完成新指令或 Host 项再保存。
This KEX list uses an advanced operator; edit it manually in the directive field.|이 KEX 목록은 고급 연산자를 사용합니다. 지시어 입력란에서 직접 수정하세요.|この KEX リストは高度な演算子を使用しています。ディレクティブ欄で直接編集してください。|此 KEX 列表使用了高级运算符，请在指令栏中手动编辑。
A global KexAlgorithms setting takes precedence. Edit that directive to change it for every host.|전역 KexAlgorithms 설정이 우선 적용됩니다. 모든 호스트의 설정을 바꾸려면 해당 지시어를 수정하세요.|グローバルの KexAlgorithms 設定が優先されます。全ホストの設定を変更するには、そのディレクティブを編集してください。|全局 KexAlgorithms 设置优先。若要更改所有主机，请编辑该指令。
Saved. OpenSSH will use these settings on the next connection.|저장했습니다. 다음 연결부터 OpenSSH가 이 설정을 사용합니다.|保存しました。次回の接続から OpenSSH がこの設定を使用します。|已保存。OpenSSH 将在下次连接时使用这些设置。
Legacy key exchange offered|레거시 키 교환 방식이 제안되었습니다|旧式の鍵交換方式が提示されました|服务器提供了旧式密钥交换算法
Configure SSH…|SSH 설정…|SSH を設定…|配置 SSH…
Use Edit directives to manage global options and Host sections in the app. Match sections are preserved. If a server offers a legacy key exchange, use Configure SSH and add the suggested KEX to that host only.|지시어 편집에서 전역 옵션과 Host 항목을 관리할 수 있습니다. Match 항목은 보존됩니다. 서버가 레거시 키 교환 방식을 제공하면 SSH 설정을 열어 해당 호스트에만 제안된 KEX를 추가하세요.|「ディレクティブを編集」からグローバル設定と Host セクションを管理できます。Match セクションは保持されます。サーバーが旧式の鍵交換を提示した場合は、SSH 設定を開いて該当ホストにのみ推奨 KEX を追加します。|使用“编辑指令”在应用中管理全局选项和 Host 区块。Match 区块会保留。如果服务器提供旧式密钥交换，请使用“配置 SSH”仅为该主机添加建议的 KEX。
Choose SSH config|SSH 설정 파일 선택|SSH 設定を選択|选择 SSH 配置
Enable keyboard-interactive|키보드 대화형 인증 사용|キーボード対話認証を使用|启用键盘交互式验证
Enable SSH prompts for passwords, OTP, or PAM challenges. When off, use the SSH config setting.|비밀번호, OTP, PAM 질문을 받습니다. 끄면 SSH 설정을 따릅니다.|パスワード、OTP、PAM の SSH プロンプトを表示します。オフの場合は SSH 設定に従います。|启用密码、OTP 或 PAM 的 SSH 提示。关闭时遵循 SSH 配置。
Effective config|적용된 설정|有効な設定|生效配置
PAM rule|PAM 규칙|PAM ルール|PAM 规则
Cancel Split|분할 취소|分割をキャンセル|取消拆分
Save host|호스트 저장|ホストを保存|保存主机
Config file|설정 파일|設定ファイル|配置文件
Add config file|설정 파일 추가|設定ファイルを追加|添加配置文件
Open in text editor|텍스트 편집기에서 열기|テキストエディタで開く|在文本编辑器中打开
Remove from list|목록에서 제거|リストから削除|从列表移除
Refresh aliases|별칭 새로고침|エイリアスを更新|刷新别名
Find alias, host, or IP|별칭, 호스트, IP 검색|エイリアス、ホスト、IPを検索|搜索别名、主机或 IP
Split Connection|분할 연결|分割接続|拆分连接
New Connection…|새 연결…|新規接続…|新建连接…
Find a host|호스트 검색|ホストを検索|查找主机
Find a split host|분할 연결 호스트 검색|分割先のホストを検索|查找拆分主机
Workspace name|워크스페이스 이름|ワークスペース名|工作区名称
New workspace folder|새 워크스페이스 폴더|新規ワークスペースフォルダ|新建工作区文件夹
Rename folder|폴더 이름 변경|フォルダ名を変更|重命名文件夹
Rename Folder…|폴더 이름 변경…|フォルダ名を変更…|重命名文件夹…
Remove Folder|폴더 삭제|フォルダを削除|删除文件夹
Move to Top Level|최상위로 이동|最上位に移動|移到顶层
Tabs to include|저장할 탭|保存するタブ|要保存的标签页
Save Layout|레이아웃 저장|レイアウトを保存|保存布局
Open Tabs|탭 열기|タブを開く|打开标签页
Edit snippet|스니펫 수정|スニペットを編集|编辑代码片段
Cancel Edit|수정 취소|編集をキャンセル|取消编辑
Save Changes|변경 사항 저장|変更を保存|保存修改
Terminal Triggers|터미널 트리거|ターミナルトリガー|终端触发器
Terminal Triggers…|터미널 트리거…|ターミナルトリガー…|终端触发器…
Create Trigger from Selection…|선택한 텍스트로 트리거 만들기…|選択テキストからトリガーを作成…|从选中文字创建触发器…
Matches new terminal output. Choose whether to notify, ask for a reply, or send a saved response. Uses RE2 regular expressions.|새 터미널 출력과 일치할 때 알림, 직접 입력 또는 저장된 응답 전송 중 동작을 선택합니다. RE2 정규식을 사용합니다.|新しいターミナル出力に一致したとき、通知・入力の要求・保存済み応答の送信を選べます。RE2 正規表現を使います。|匹配新的终端输出时，可选择提醒、请求输入或发送已保存的回答。使用 RE2 正则表达式。
Action|동작|アクション|操作
Notify only|알림만|通知のみ|仅提醒
Ask me for input|직접 입력 요청|入力を求める|请求输入
Send saved response|저장된 응답 전송|保存済みの応答を送信|发送已保存的回答
Response to send|전송할 응답|送信する応答|要发送的回答
Type a response|응답 입력|応答を入力|输入回答
Trigger response sent|트리거 응답을 전송했습니다|トリガー応答を送信しました|已发送触发器回答
Trigger matched|트리거가 일치했습니다|トリガーに一致しました|触发器已匹配
Response sent|응답 전송됨|応答を送信しました|已发送回答
Input requested|입력 요청|入力を要求しました|已请求输入
Matched|일치함|一致しました|已匹配
Triggers|트리거|トリガー|触发器
New Rule|새 규칙|新規ルール|新建规则
Recent Matches|최근 일치 내역|最近の一致|最近匹配
Edit trigger|트리거 수정|トリガーを編集|编辑触发器
Remove trigger|트리거 삭제|トリガーを削除|移除触发器
Trigger saved|트리거를 저장했습니다|トリガーを保存しました|已保存触发器
On|켜짐|オン|开启
Off|꺼짐|オフ|关闭
Enable trigger|트리거 켜기|トリガーを有効化|启用触发器
Disable trigger|트리거 끄기|トリガーを無効化|停用触发器
Trigger enabled|트리거를 켰습니다|トリガーを有効にしました|已启用触发器
Trigger disabled|트리거를 껐습니다|トリガーを無効にしました|已停用触发器
Match terminal output and choose an action.|터미널 출력과 맞으면 실행할 동작을 고르세요.|ターミナルの出力に一致したときの動作を選びます。|匹配终端输出并选择操作。
Add Trigger|트리거 추가|トリガーを追加|添加触发器
Edit Trigger|트리거 편집|トリガーを編集|编辑触发器
Trigger name|트리거 이름|トリガー名|触发器名称
Match text or regular expression|일치시킬 텍스트 또는 정규식|一致させるテキストまたは正規表現|匹配的文本或正则表达式
Apply to|적용 대상|適用先|应用到
Run once per session|세션당 1회만 실행|セッションごとに1回のみ実行|每个会话仅运行一次
Send line by line|한 줄씩 전송|1行ずつ送信|逐行发送
Line by line|한 줄씩|1行ずつ|逐行
Once|1회|1回|单次
Save Trigger|트리거 저장|トリガーを保存|保存触发器
OTP command|OTP 명령|OTP コマンド|OTP 命令
Password saved for this host|이 호스트의 비밀번호를 저장했습니다|このホストのパスワードを保存しました|已保存此主机的密码
Will save after successful login|로그인에 성공하면 저장합니다|ログイン成功後に保存します|登录成功后保存
This password will not be saved|이 비밀번호는 저장되지 않습니다|このパスワードは保存されません|此密码不会保存
Password not saved (server did not ask)|서버가 비밀번호를 요청하지 않아 저장하지 않았습니다|サーバーがパスワードを要求しなかったため保存されませんでした|服务器未请求密码，因此未保存
Saving after authentication…|인증이 끝나면 저장합니다…|認証の完了後に保存します…|认证完成后保存…
Entered password was not saved. SSH asked again.|SSH가 비밀번호를 다시 요청해 입력값을 저장하지 않았습니다.|SSH がパスワードを再度要求したため、入力した値は保存されませんでした。|SSH 再次请求密码，输入的密码未保存。
Password was not saved. Connection did not complete.|연결이 완료되지 않아 비밀번호를 저장하지 않았습니다.|接続が完了しなかったため、パスワードは保存されませんでした。|连接未完成，密码未保存。
Could not save the SSH password.|SSH 비밀번호를 저장하지 못했습니다.|SSH パスワードを保存できませんでした。|无法保存 SSH 密码。
Select a shorter excerpt or enter a pattern.|더 짧은 텍스트를 선택하거나 패턴을 입력하세요.|短い範囲を選択するか、パターンを入力してください。|请选择更短的文本或输入模式。
Find a snippet|스니펫 검색|スニペットを検索|查找代码片段
Command|명령|コマンド|命令
Scope|범위|適用範囲|适用范围
All sessions|모든 세션|すべてのセッション|所有会话
This connection|이 연결|この接続|此连接
Authentication Activity|인증 활동|認証アクティビティ|身份验证活动
Hosts|호스트|ホスト|主机
Saved|저장했습니다|保存しました|已保存
No matching hosts|일치하는 호스트가 없습니다|一致するホストはありません|没有匹配的主机
Already sent automatically. Check the answer and retry.|이미 자동 전송했습니다. 응답을 확인한 뒤 다시 시도하세요.|自動送信済みです。応答を確認して再試行してください。|已自动发送。请检查回答后重试。
One reply per match. This connection only.|일치할 때 한 번 응답합니다. 이 연결에만 적용됩니다.|一致するたびに一度応答します。この接続にのみ適用します。|每次匹配仅回答一次。仅用于此连接。
Tab options|탭 옵션|タブのオプション|标签页选项
Close tab|탭 닫기|タブを閉じる|关闭标签页
Drag pane|패널 끌기|ペインをドラッグ|拖动窗格
Drag remote pane to rearrange|원격 패널을 끌어 재배치|リモートペインをドラッグして並べ替え|拖动远程窗格以重新排列
Close pane|패널 닫기|ペインを閉じる|关闭窗格
Find (⌘F)|찾기 (⌘F)|検索 (⌘F)|查找 (⌘F)
Find…|찾기…|検索…|查找…
Previous match|이전 결과|前の一致項目|上一匹配项
Next match|다음 결과|次の一致項目|下一匹配项
Close find|검색 닫기|検索を閉じる|关闭查找
Export session log|세션 로그 내보내기|セッションログを出力|导出会话日志
Only the last part of this session's output was kept, so the export is cut.|이 세션 출력은 뒷부분만 보관되어 내보내기 내용이 잘렸습니다.|このセッションの出力は末尾の部分だけを保持しているため、エクスポートは途中から始まります。|此会话的输出只保留了最后一部分，因此导出内容已被截断。
Waiting for connection|연결 대기 중|接続を待機中|正在等待连接
Folder unavailable|폴더에 접근할 수 없습니다|フォルダを開けません|无法访问文件夹
Empty folder|빈 폴더|空のフォルダ|空文件夹
Recent folders|최근 폴더|最近のフォルダ|最近的文件夹
Add path to favorites|경로 즐겨찾기에 추가|パスをお気に入りに追加|将路径添加到收藏夹
Remove path from favorites|경로 즐겨찾기에서 제거|パスをお気に入りから削除|从收藏夹中移除路径
Favorite folders|즐겨찾는 폴더|お気に入りのフォルダ|收藏的文件夹
Transfers|전송|転送|传输
Edit Path|경로 편집|パスを編集|编辑路径
Rename Favorite|즐겨찾기 이름 변경|お気に入り名を変更|重命名收藏
Change Color…|색상 변경…|色を変更…|更改颜色…
Favorite Color|즐겨찾기 색상|お気に入りの色|收藏颜色
Custom Color|사용자 지정 색상|カスタムカラー|自定义颜色
Charcoal|차콜|チャコール|炭黑
Graphite|흑연|グラファイト|石墨
Gray|회색|グレー|灰色
Silver|은색|シルバー|银色
Pearl|진주|パール|珍珠
Red|빨강|レッド|红色
Orange|주황|オレンジ|橙色
Yellow|노랑|イエロー|黄色
Green|초록|グリーン|绿色
Blue|파랑|ブルー|蓝色
Purple|보라|パープル|紫色
Pink|분홍|ピンク|粉色
Cyan|청록|シアン|青色
Indigo|남색|インディゴ|靛蓝色
Teal|틸|ティール|蓝绿色
Lime|라임|ライム|青柠色
Brown|갈색|茶色|棕色
Move Up|위로 이동|上へ移動|上移
Move Down|아래로 이동|下へ移動|下移
Remove from Favorites|즐겨찾기에서 제거|お気に入りから削除|从收藏夹移除
Retry|재시도|再試行|重试
Clear|지우기|クリア|清除
Folder comparison batch|폴더 비교 전송|フォルダ比較の転送|文件夹比较传输
Pause batch|묶음 일시 정지|バッチを一時停止|暂停批次
Cancel batch|묶음 취소|バッチをキャンセル|取消批次
Retry failed|실패 항목 재시도|失敗項目を再試行|重试失败项
Resume batch|묶음 재개|バッチを再開|恢复批次
Create folder|폴더 생성|フォルダを作成|创建文件夹
items|개 항목|件|项
source-only|원본에만 있음|ソースのみ|仅来源存在
destination-only|대상에만 있음|宛先のみ|仅目标存在
different|다름|異なる|不同
probably-equal|같을 가능성이 높음|同じ可能性が高い|可能相同
type-conflict|항목 유형 충돌|項目タイプが競合|类型冲突
path-conflict|대소문자 또는 유니코드 이름 충돌|大文字小文字またはUnicode名の競合|大小写或 Unicode 名称冲突
link|심볼릭 링크 (전송 안 함)|シンボリックリンク（転送しない）|符号链接（不传输）
Folders are probably equal.|폴더가 같은 것으로 보입니다.|フォルダは同じようです。|文件夹可能相同。
items selected|개 항목 선택|件選択|项已选
Transfer progress|전송 진행률|転送の進行状況|传输进度
Details|세부 정보|詳細|详情
Files and empty folders can be selected; needed parent folders are created. Destination-only items are preserved.|파일과 빈 폴더를 선택할 수 있으며 필요한 상위 폴더는 자동 생성됩니다. 대상에만 있는 항목은 유지됩니다.|ファイルと空のフォルダを選択できます。必要な親フォルダは自動作成され、宛先だけの項目は保持されます。|可选择文件和空文件夹；必要时会创建父文件夹。仅存在于目标位置的项目会保留。
Folder comparison|폴더 비교|フォルダを比較|文件夹比较
Compare with|비교 대상|比較対象|比较对象
Destination-only items are preserved.|대상에만 있는 항목은 유지됩니다.|宛先にのみある項目は保持されます。|保留仅存在于目标中的项目。
Replace the remote file?|원격 파일을 덮어쓸까요?|リモートファイルを置き換えますか？|覆盖远程文件？
The remote file changed after you opened it.|열어 둔 뒤 원격 파일이 변경되었습니다.|開いた後にリモートファイルが変更されました。|打开后远程文件已更改。
Overwrite Remote File|원격 파일 덮어쓰기|リモートファイルを上書き|覆盖远程文件
{count} symbolic links or special files skipped|심볼릭 링크 또는 특수 파일 {count}개를 건너뛰었습니다|シンボリックリンクまたは特殊ファイル {count} 件をスキップしました|已跳过 {count} 个符号链接或特殊文件
Replace the local file?|로컬 파일을 덮어쓸까요?|ローカルファイルを置き換えますか？|覆盖本地文件？
Comparing folders|폴더 비교 중|フォルダを比較中|正在比较文件夹
Cancel comparison|비교 취소|比較をキャンセル|取消比较
items scanned|개 항목 확인|件を確認|项已扫描
When a destination file exists|대상 파일이 이미 있을 때|宛先ファイルが存在する場合|目标文件已存在时
Ask each time|매번 확인|毎回確認|每次询问
Skip existing|기존 파일 건너뛰기|既存ファイルをスキップ|跳过现有文件
Replace existing|기존 파일 덮어쓰기|既存ファイルを置き換え|替换现有文件
Keep both|두 파일 모두 유지|両方のファイルを保持|保留两个文件
Queue selected|선택 항목 전송|選択項目を転送|传输所选项
Show details|세부 정보 펼치기|詳細を表示|显示详情
Hide details|세부 정보 접기|詳細を隠す|隐藏详情
Select all|전체 선택|すべて選択|全选
Checking for changes|변경 사항 확인 중|変更を確認中|正在检查更改
Compare folders|폴더 비교|フォルダを比較|比较文件夹
Difference|차이|差分|差异
Source and destination|원본 및 대상|ソースと宛先|来源和目标
Source|원본|ソース|来源
Destination|대상|宛先|目标
Cancel transfer|전송 취소|転送をキャンセル|取消传输
Pause|일시 정지|一時停止|暂停
Resume|계속|再開|继续
queued|대기 중|待機中|排队中
running|전송 중|転送中|传输中
waiting-conflict|응답 대기 중|応答待ち|等待响应
paused|일시 정지됨|一時停止中|已暂停
interrupted|중단됨|中断|已中断
cancelled|취소됨|キャンセル済み|已取消
completed|완료|完了|已完成
skipped|건너뜀|スキップ|已跳过
files to copy or update|개 파일 복사 또는 업데이트|件をコピーまたは更新|个文件待复制或更新
Files only; parent folders are created as needed. Destination-only files are preserved.|파일을 선택하세요. 필요한 상위 폴더는 자동 생성하며 대상에만 있는 파일은 유지합니다.|ファイルを選択してください。必要な親フォルダを作成し、宛先だけにあるファイルは保持します。|请选择文件。必要时会创建父文件夹，并保留仅存在于目标位置的文件。
No favorite folders|즐겨찾는 폴더 없음|お気に入りのフォルダはありません|没有收藏的文件夹
Could not save folder favorite.|폴더 즐겨찾기를 저장할 수 없습니다.|フォルダのお気に入りを保存できません。|无法保存文件夹收藏。
Rename|이름 변경|名前を変更|重命名
Delete|삭제|削除|删除
Delete remote item?|원격 항목을 삭제할까요?|リモートの項目を削除しますか?|删除远程项目?
Delete {count} remote items?|원격 항목 {count}개를 삭제할까요?|リモートの項目 {count} 件を削除しますか?|删除 {count} 个远程项目?
Toggle folder tree|폴더 트리 전환|フォルダツリーを切り替え|切换文件夹树
Show current folder in tree|트리에서 현재 폴더 보기|ツリーで現在のフォルダを表示|在文件夹树中显示当前文件夹
Refresh|새로고침|更新|刷新
Download selection|선택 항목 다운로드|選択項目をダウンロード|下载选中项
Upload to selected remote|선택한 원격으로 업로드|選択したリモートにアップロード|上传到选中的远程窗格
Show hidden files|숨김 파일 표시|隠しファイルを表示|显示隐藏文件
Mouse back and forward buttons in file panes|파일 패널에서 마우스 뒤로/앞으로 버튼|ファイルペインでマウスの戻る／進むボタン|文件面板中的鼠标后退/前进按钮
Back|뒤로|戻る|后退
Forward|앞으로|進む|前进
Show hidden folders|숨은 상위 폴더 보기|非表示のフォルダを表示|显示隐藏的文件夹
Parent folder · Double-click to open|상위 폴더 · 더블클릭하여 열기|親フォルダ · ダブルクリックで開く|上级文件夹 · 双击打开
Choose local folder|로컬 폴더 선택|ローカルフォルダを選択|选择本地文件夹
New remote folder|새 원격 폴더|新規リモートフォルダ|新建远程文件夹
Close remote panel|원격 패널 닫기|リモートペインを閉じる|关闭远程窗格
No tabs open|열린 탭이 없습니다|開いているタブはありません|没有打开的标签页
No saved workspaces|저장된 워크스페이스가 없습니다|保存済みのワークスペースはありません|没有已保存的工作区
No matching workspaces|일치하는 워크스페이스가 없습니다|一致するワークスペースはありません|没有匹配的工作区
Filter workspaces|워크스페이스 필터|ワークスペースを絞り込む|筛选工作区
Save workspace layout|워크스페이스 레이아웃 저장|ワークスペースのレイアウトを保存|保存工作区布局
Select at least one tab.|탭을 하나 이상 선택하세요.|タブを一つ以上選択してください。|请至少选择一个标签页。
Layout saved|레이아웃을 저장했습니다|レイアウトを保存しました|已保存布局
Workspace updated|워크스페이스를 업데이트했습니다|ワークスペースを更新しました|已更新工作区
Update saved workspace with the current tabs?|저장된 워크스페이스를 현재 탭으로 업데이트할까요?|保存済みワークスペースを現在のタブで更新しますか？|要用当前标签页更新已保存的工作区吗？
Update|업데이트|更新|更新
Update Workspace|워크스페이스 업데이트|ワークスペースを更新|更新工作区
Selected tabs|선택한 탭|選択したタブ|已选择的标签页
Entire group|그룹 전체|グループ全体|整个分组
Open Workspace|워크스페이스 열기|ワークスペースを開く|打开工作区
Update with Open Tabs…|현재 열린 탭으로 업데이트…|開いているタブで更新…|用打开的标签页更新…
Turn On Auto-Update|자동 업데이트 켜기|自動更新をオンにする|开启自动更新
Turn Off Auto-Update|자동 업데이트 끄기|自動更新をオフにする|关闭自动更新
Auto-update on|자동 업데이트 켜짐|自動更新オン|自动更新已开启
Another window is already auto-updating this workspace.|다른 창이 이 워크스페이스를 이미 자동 업데이트하고 있습니다.|別のウィンドウがこのワークスペースをすでに自動更新しています。|另一个窗口已在自动更新此工作区。
Rename Workspace…|워크스페이스 이름 변경…|ワークスペース名を変更…|重命名工作区…
Delete Workspace|워크스페이스 삭제|ワークスペースを削除|删除工作区
Local|로컬|ローカル|本地
Home|홈|ホーム|主目录
Desktop|데스크탑|デスクトップ|桌面
Documents|문서|書類|文稿
Downloads|다운로드|ダウンロード|下载
Folder shortcuts|폴더 바로가기|フォルダーのショートカット|文件夹快捷方式
Preparing for Finder.|Finder용으로 준비 중입니다.|Finder 用に準備しています。|正在为访达准备文件。
Drag selected files to Finder|선택한 파일을 Finder로 끌기|選択したファイルを Finder にドラッグ|将所选文件拖到访达
Drag this button to Finder.|이 버튼을 Finder로 끌어 가세요.|このボタンを Finder にドラッグしてください。|拖动此按钮到访达。
Select files to drag to Finder.|Finder로 끌 파일을 선택하세요.|Finder にドラッグするファイルを選択してください。|请选择要拖到访达的文件。
Drag to Finder cancelled.|Finder로 끌기를 취소했습니다.|Finder へのドラッグをキャンセルしました。|已取消拖到访达。
Ready to drag to Finder.|Finder로 끌어 놓을 준비가 되었습니다.|Finder にドラッグできる状態になりました。|已准备好拖到访达。
Could not read the dropped files. Drop them from Finder again.|끌어 놓은 파일을 읽지 못했습니다. Finder에서 다시 끌어 놓으세요.|ドロップしたファイルを読み取れませんでした。Finder からもう一度ドロップしてください。|无法读取拖放的文件，请从访达重新拖放。
Remote|원격|リモート|远程
Connected|연결됨|接続済み|已连接
Disconnected|연결 종료|切断済み|已断开
Reconnect|다시 연결|再接続|重新连接
Modified|수정일|更新日時|修改时间
Size|크기|サイズ|大小
Permissions|권한|アクセス権|权限
Owner|소유자|所有者|所有者
Path|경로|パス|路径
bytes|바이트|バイト|字节
Type|종류|種類|类型
Link|링크|リンク|链接
Other|기타|その他|其他
Choose columns|표시 열 선택|表示列を選択|选择列
Open Folder|폴더 열기|フォルダを開く|打开文件夹
Refresh Folder|폴더 새로고침|フォルダを更新|刷新文件夹
New local folder|로컬 폴더 추가|ローカルフォルダを追加|新建本地文件夹
Hide hidden files|숨김 파일 숨기기|隠しファイルを隠す|隐藏隐藏文件
Duplicate Tab|탭 복제|タブを複製|复制标签页
Rename Tab…|탭 이름 변경…|タブ名を変更…|重命名标签页…
Tab Color|탭 색상|タブの色|标签页颜色
Workspace Color|워크스페이스 색상|ワークスペースの色|工作区颜色
Tab Color…|탭 색상…|タブの色…|标签页颜色…
Workspace Color…|워크스페이스 색상…|ワークスペースの色…|工作区颜色…
Background|배경|背景|背景
Terminal opacity|터미널 불투명도|ターミナルの不透明度|终端不透明度
Lower values reveal your desktop wallpaper through the terminal.|값을 낮추면 터미널 뒤로 데스크톱 배경화면이 비칩니다.|値を下げるとターミナル越しにデスクトップの壁紙が見えます。|值越低，桌面壁纸越能透过终端显示。
Password|비밀번호|パスワード|密码
Show password|비밀번호 보기|パスワードを表示|显示密码
Hide password|비밀번호 숨기기|パスワードを隠す|隐藏密码
Remember password|비밀번호 저장|パスワードを保存|保存密码
Forget saved|저장된 비밀번호 삭제|保存済みパスワードを削除|忘记已保存的密码
Leave blank to use saved password|비워 두면 저장된 비밀번호를 사용합니다|空欄の場合は保存済みパスワードを使用します|留空则使用已保存的密码
Saved password removed|저장된 비밀번호를 삭제했습니다|保存済みパスワードを削除しました|已删除保存的密码
Connecting…|연결 중…|接続中…|正在连接…
Connection failed|연결에 실패했습니다|接続に失敗しました|连接失败
Starting…|시작 중…|起動中…|正在启动…
Replied automatically|자동으로 응답함|自動で応答しました|已自动回答
Canceled|취소됨|キャンセル済み|已取消
Reply|응답|応答する|发送回答
Save answer|응답 저장|応答を保存|保存回答
Send automatically|자동 전송|自動送信|自动发送
Verify SSH host key|SSH 호스트 키 확인|SSH ホスト鍵を確認|验证 SSH 主机密钥
Trust and Connect|신뢰하고 연결|信頼して接続|信任并连接
The server host key changed|서버 호스트 키가 바뀌었습니다|サーバーのホスト鍵が変更されました|服务器主机密钥已更改
New fingerprint|새 지문|新しいフィンガープリント|新指纹
Previous fingerprint|이전 지문|以前のフィンガープリント|之前的指纹
Trust this key only after you verify its fingerprint with the server administrator.|서버 관리자에게 지문을 확인한 뒤에만 이 키를 신뢰하세요.|サーバー管理者にフィンガープリントを確認した後にのみ、この鍵を信頼してください。|只有在与服务器管理员核对指纹后才信任此密钥。
Trust host keys automatically|호스트 키 자동 신뢰|ホストキーを自動的に信頼|自动信任主机密钥
Off (ask me)|끔 (매번 확인)|オフ(毎回確認)|关闭(每次确认)
New keys only|처음 보는 키만|初めてのキーのみ|仅首次出现的密钥
New and changed keys|처음 보는 키와 바뀐 키|初めてのキーと変更されたキー|首次出现和已更改的密钥
PromeFTP will trust a server key it has not seen before without asking. If the first connection is intercepted (man-in-the-middle), saved passwords and answers can be sent to the attacker automatically. You are responsible for this choice.|PromeFTP가 처음 보는 서버 키를 묻지 않고 신뢰합니다. 첫 연결이 중간자 공격을 받으면 저장된 비밀번호와 응답이 공격자에게 자동으로 전송될 수 있습니다. 이 선택의 책임은 사용자에게 있습니다.|PromeFTP は初めて見るサーバーキーを確認せずに信頼します。最初の接続が中間者攻撃を受けた場合、保存されたパスワードと応答が攻撃者に自動送信される可能性があります。この選択の責任はユーザーにあります。|PromeFTP 将不经询问信任首次出现的服务器密钥。如果首次连接遭到中间人攻击,已保存的密码和应答可能会被自动发送给攻击者。此选择的责任由您承担。
PromeFTP will also trust a key that differs from the one you trusted, without asking. A changed key is the main sign of a man-in-the-middle attack. Saved passwords and answers can be sent to the attacker automatically. You are responsible for this choice.|PromeFTP가 신뢰했던 키와 다른 키도 묻지 않고 신뢰합니다. 키가 바뀐 것은 중간자 공격의 대표적인 징후입니다. 저장된 비밀번호와 응답이 공격자에게 자동으로 전송될 수 있습니다. 이 선택의 책임은 사용자에게 있습니다.|PromeFTP は信頼済みのキーと異なるキーも確認せずに信頼します。キーの変更は中間者攻撃の主な兆候です。保存されたパスワードと応答が攻撃者に自動送信される可能性があります。この選択の責任はユーザーにあります。|PromeFTP 也将不经询问信任与您已信任密钥不同的密钥。密钥变更是中间人攻击的主要迹象。已保存的密码和应答可能会被自动发送给攻击者。此选择的责任由您承担。
Trust changed host keys automatically?|바뀐 호스트 키를 자동으로 신뢰할까요?|変更されたホストキーを自動的に信頼しますか?|要自动信任已更改的主机密钥吗?
Host key trusted automatically|호스트 키 자동 신뢰됨|ホストキーを自動的に信頼しました|已自动信任主机密钥
Don’t ask again for this server, even if its key changes|이 서버는 키가 바뀌어도 다시 묻지 않기|このサーバーは鍵が変わっても再確認しない|此服务器即使密钥更改也不再询问
Verified saved host key|저장된 호스트 키를 확인했습니다|保存済みのホスト鍵を確認しました|已验证保存的主机密钥
Accepted a changed host key: Don’t ask again is on for this server|바뀐 호스트 키를 승인했습니다: 이 서버는 다시 묻지 않기로 설정되어 있습니다|変更されたホスト鍵を承認しました: このサーバーは再確認しない設定です|已接受更改的主机密钥: 此服务器已设为不再询问
Host key changed|호스트 키가 바뀌었습니다|ホストキーが変わりました|主机密钥已更改
Accepted because Don’t ask again is on.|‘다시 묻지 않기’가 켜져 있어 승인했습니다.|「再確認しない」が有効なため承認しました。|因已开启“不再询问”，已接受。
Linked to a saved workspace|저장된 워크스페이스와 연결됨|保存済みワークスペースと連携中|已关联已保存的工作区
Rename…|이름 변경…|名前を変更…|重命名…
Open|열기|開く|打开
Edit…|편집…|編集…|编辑…
Download|다운로드|ダウンロード|下载
Copy|복사|コピー|复制
Copy Path|경로 복사|パスをコピー|复制路径
Copy Screen|화면 복사|画面をコピー|复制屏幕
Copy All Output|전체 출력 복사|すべての出力をコピー|复制全部输出
Select All|모두 선택|すべてを選択|全选
Copy Bookmark Name|북마크 이름 복사|ブックマーク名をコピー|复制书签名称
Reveal in Finder|Finder에서 보기|Finderで表示|在 Finder 中显示
Save your changes in the editor before uploading.|업로드하기 전에 편집기에서 변경 내용을 저장하세요.|アップロードする前に、エディタで変更を保存してください。|上传前请先在编辑器中保存更改。
Keep Local Copy|로컬 사본 유지|ローカルのコピーを保持|保留本地副本
Upload|업로드|アップロード|上传
The remote file was not updated.|원격 파일이 업데이트되지 않았습니다.|リモートのファイルは更新されませんでした。|远程文件未更新。
Your edited copy is saved at:|편집한 사본이 다음 위치에 저장되었습니다:|編集したコピーは次の場所に保存されています:|编辑后的副本已保存到:
Reveal Copy|사본 보기|コピーを表示|显示副本
Move to Trash|휴지통으로 이동|ゴミ箱に入れる|移到废纸篓
Move item to Trash?|항목을 휴지통으로 이동할까요?|項目をゴミ箱に入れますか?|将项目移到废纸篓?
Move {count} items to Trash?|항목 {count}개를 휴지통으로 이동할까요?|{count} 件の項目をゴミ箱に入れますか?|将 {count} 个项目移到废纸篓?
Get Info|정보 가져오기|情報を見る|显示简介
..|..|..|..
Authentication response|인증 응답|認証への応答|身份验证响应
Bookmark changes saved|북마크 변경 사항을 저장했습니다|ブックマークの変更を保存しました|已保存书签更改
Local to Remote|로컬 → 원격|ローカルからリモートへ|本地到远程
New bookmark created|새 북마크를 만들었습니다|新しいブックマークを作成しました|已创建新书签
Paste into terminal|터미널에 붙여넣기|ターミナルに貼り付け|粘贴到终端
Reconnect the SFTP session before comparing.|비교하기 전에 SFTP를 다시 연결하세요.|比較する前に SFTP に再接続してください。|比较前请重新连接 SFTP。
Remote to Local|원격 → 로컬|リモートからローカルへ|远程到本地
Agent service could not start.|에이전트 서비스를 시작하지 못했습니다.|エージェントサービスを開始できませんでした。|无法启动智能体服务。
Another PromeFTP is still using the agent socket.|다른 PromeFTP가 아직 에이전트 소켓을 사용 중입니다.|別の PromeFTP がまだエージェントのソケットを使用しています。|另一个 PromeFTP 仍在使用智能体套接字。
Try Again|다시 시도|再試行|重试
Run commands without asking|명령을 묻지 않고 실행|確認なしでコマンドを実行|无需询问即可运行命令
Commands the agent sends run immediately without a confirmation window. Every command is still recorded in Activity.|에이전트가 보낸 명령이 확인 창 없이 바로 실행됩니다. 모든 명령은 활동 기록에 남습니다.|エージェントが送信したコマンドは、確認ウィンドウなしですぐに実行されます。すべてのコマンドはアクティビティに記録されます。|智能体发送的命令将立即运行，不再显示确认窗口。所有命令仍会记录在活动中。
Saved authentication is turned off in Authentication settings, so the agent will ask you for answers.|인증 설정에서 저장된 인증 사용이 꺼져 있어 에이전트가 응답을 물어봅니다.|認証設定で保存済みの認証がオフになっているため、エージェントが応答を尋ねます。|“身份验证”设置中已关闭已保存的身份验证，因此智能体会向您询问应答。
Open Authentication Settings|인증 설정 열기|認証設定を開く|打开身份验证设置
Access allowed|허용됨|許可済み|已允许
Save again|다시 저장 필요|再保存が必要|需要重新保存
Renew Access for Changed Bookmarks|변경된 북마크 권한 다시 저장|変更されたブックマークのアクセス権を再保存|为已更改的书签重新保存访问权限
Turn on local agent access to change these settings.|이 설정을 바꾸려면 로컬 에이전트 접속을 켜세요.|これらの設定を変更するには、ローカルのエージェントアクセスをオンにしてください。|如需更改这些设置，请先开启本地智能体访问。
This client gets browsing, downloads, commands that run without asking, automatic trust of new host keys, saved authentication and every rule and trigger, for %s bookmark(s).|이 클라이언트는 탐색, 다운로드, 묻지 않는 명령 실행, 새 호스트 키 자동 신뢰, 저장된 인증, 모든 규칙과 트리거를 북마크 %s개에 대해 받습니다.|このクライアントは、閲覧、ダウンロード、確認なしで実行されるコマンド、新しいホストキーの自動信頼、保存済み認証、すべてのルールとトリガーを %s 件のブックマークに対して得ます。|此客户端将获得 %s 个书签的浏览、下载、无需询问即可运行的命令、新主机密钥的自动信任、已保存认证以及所有规则和触发器。
Choose a bookmark.|북마크를 선택하세요.|ブックマークを選んでください。|请选择书签。
Add an SSH bookmark first.|먼저 SSH 북마크를 추가하세요.|先に SSH ブックマークを追加してください。|请先添加 SSH 书签。
Backup|백업|バックアップ|备份
Backing up…|백업 중…|バックアップ中…|正在备份…
Backed up as|다음 이름으로 백업됨:|次の名前でバックアップしました:|已备份为
items backed up|개 항목 백업됨|項目をバックアップしました|个项目已备份
This server doesn't allow shell commands. Copying through PromeFTP instead.|이 서버는 셸 명령을 허용하지 않아 PromeFTP를 거쳐 복사합니다.|このサーバーはシェルコマンドを許可していないため、PromeFTP 経由でコピーします。|此服务器不允许 shell 命令，将通过 PromeFTP 复制。
Split local pane right|로컬 패널을 오른쪽으로 분할|ローカルパネルを右に分割|向右拆分本地面板
Split local pane down|로컬 패널을 아래로 분할|ローカルパネルを下に分割|向下拆分本地面板
Close local pane|로컬 패널 닫기|ローカルパネルを閉じる|关闭本地面板
Backup failed|백업 실패|バックアップに失敗しました|备份失败
You don't have permission to write in this folder.|이 폴더에 쓸 권한이 없습니다.|このフォルダーに書き込む権限がありません。|您没有在此文件夹中写入的权限。
The server is out of disk space.|서버 디스크 공간이 부족합니다.|サーバーのディスク容量が不足しています。|服务器磁盘空间不足。
Links can't be backed up. Back up the original instead.|링크는 백업할 수 없습니다. 원본을 백업하세요.|リンクはバックアップできません。元のファイルをバックアップしてください。|无法备份链接。请改为备份原始项目。
Backup took too long and was stopped. Check the folder before retrying.|백업이 너무 오래 걸려 중단했습니다. 다시 시도하기 전에 폴더를 확인하세요.|バックアップに時間がかかりすぎたため中止しました。再試行する前にフォルダーを確認してください。|备份耗时过长已停止。重试前请先检查文件夹。
Too many backups with this name were made in the same second.|같은 초에 만든 같은 이름의 백업이 너무 많습니다.|同じ秒に同じ名前のバックアップが多すぎます。|同一秒内创建的同名备份过多。
Existing|기존 파일|既存のファイル|已有文件
Incoming|새 파일|新しいファイル|新文件
Newer|더 최신|より新しい|更新
Remember this choice|이 선택 기억|この選択を記憶|记住此选择
You can change this in Settings > General.|설정 > 일반에서 바꿀 수 있습니다.|設定 > 一般で変更できます。|可以在“设置 > 通用”中更改。
Replace if newer|더 최신이면 덮어쓰기|新しい場合は置き換え|较新时替换
File Transfers|파일 전송|ファイル転送|文件传输
When a file already exists|같은 이름의 파일이 있을 때|同じ名前のファイルがある場合|存在同名文件时
PromeFTP uses this choice without asking. Choose Ask each time to see the question again.|PromeFTP가 묻지 않고 이 선택을 사용합니다. 다시 확인하려면 "매번 확인"을 고르세요.|PromeFTP はこの選択を確認せずに使用します。再度確認するには「毎回確認」を選んでください。|PromeFTP 将不再询问并使用此选择。若要再次询问，请选择“每次询问”。
Skip|건너뛰기|スキップ|跳过
Replace|덮어쓰기|置き換え|替换
Apply to the rest of this transfer|이번 전송의 나머지 항목에도 적용|この転送の残りの項目にも適用|应用于本次传输的其余项目
{count} transfer job queued.|전송 작업 {count}개를 대기열에 추가했습니다.|転送ジョブを {count} 件キューに追加しました。|已排队 {count} 个传输任务。
{count} transfer jobs queued.|전송 작업 {count}개를 대기열에 추가했습니다.|転送ジョブを {count} 件キューに追加しました。|已排队 {count} 个传输任务。
Authentication activity|인증 활동|認証アクティビティ|身份验证活动
Automatic reply|자동 응답|自動応答|自动回复
Close effective config|적용된 설정 닫기|有効な設定を閉じる|关闭生效配置
Create a separate bookmark from these details|이 정보로 별도 북마크 만들기|この内容で別のブックマークを作成|用这些详细信息创建单独书签
Edit config directives|설정 지시문 편집|設定ディレクティブを編集|编辑配置指令
Edit folder path|폴더 경로 편집|フォルダーのパスを編集|编辑文件夹路径
Exact prompt|정확한 프롬프트|完全一致のプロンプト|完整的提示
Find in terminal|터미널에서 찾기|ターミナルで検索|在终端中查找
Links|링크|リンク|链接
OpenSSH alias|OpenSSH 별칭|OpenSSH エイリアス|OpenSSH 别名
Parent folder|상위 폴더|親フォルダー|上级文件夹
Parent folder (..)|상위 폴더 (..)|親フォルダー (..)|上级文件夹 (..)
Remove directive|지시문 삭제|ディレクティブを削除|移除指令
Remove rule|규칙 삭제|ルールを削除|移除规则
Remove snippet|스니펫 삭제|スニペットを削除|移除代码片段
Resize local file pane|로컬 파일 패널 크기 조절|ローカルファイルパネルの幅を変更|调整本地文件面板大小
Resize folder tree|폴더 트리 크기 조절|フォルダツリーの幅を変更|调整文件夹树大小
Resize panes|패널 크기 조절|パネルのサイズを変更|调整面板大小
Resize transfer panel|전송 패널 높이 조절|転送パネルの高さを変更|调整传输面板高度
SSH config directive|SSH 설정 지시문|SSH 設定ディレクティブ|SSH 配置指令
Save changes to the selected bookmark|선택한 북마크의 변경 사항 저장|選択したブックマークへの変更を保存|保存对所选书签的更改
Save reusable answers on this Mac. Leave off for one-time codes.|이 Mac에 재사용할 응답을 저장합니다. 일회용 코드는 끄세요.|この Mac に再利用できる応答を保存します。一回限りのコードの場合はオフにしてください。|在此 Mac 上保存可重复使用的回答。一次性验证码请关闭。
Split SFTP down|SFTP 아래로 분할|SFTP を下に分割|向下拆分 SFTP
Split SFTP right|SFTP 오른쪽으로 분할|SFTP を右に分割|向右拆分 SFTP
Split down (⌘⇧D)|아래로 분할 (⌘⇧D)|下に分割 (⌘⇧D)|向下拆分 (⌘⇧D)
Split right (⌘D)|오른쪽으로 분할 (⌘D)|右に分割 (⌘D)|向右拆分 (⌘D)
Trigger response|트리거 응답|トリガー応答|触发器回答
Type a path and press Return|경로를 입력하고 Return을 누르세요|パスを入力して Return キーを押してください|输入路径后按 Return 键
Use a regular expression|정규식 사용|正規表現を使用|使用正则表达式
e.g. Password prompt|예: 비밀번호 프롬프트|例: パスワードプロンプト|例如：密码提示
Collapse {name}|{name} 접기|{name} を折りたたむ|折叠 {name}
Expand {name}|{name} 펼치기|{name} を展開|展开 {name}
Filter by name|이름으로 필터|名前で絞り込み|按名称筛选
Words, or a pattern such as *.log|단어 또는 *.log 같은 패턴|単語、または *.log のようなパターン|单词，或 *.log 这样的模式
Close filter|필터 닫기|絞り込みを閉じる|关闭筛选
No items match the filter|필터와 일치하는 항목이 없습니다|絞り込みに一致する項目はありません|没有与筛选条件匹配的项目
Customize Toolbar…|도구 막대 사용자화…|ツールバーをカスタマイズ…|自定义工具栏…
Restore Default Toolbar|기본 도구 막대로 되돌리기|ツールバーを既定に戻す|恢复默认工具栏
Restore Defaults|기본값으로 되돌리기|既定に戻す|恢复默认
Local Pane Buttons|로컬 창 버튼|ローカルパネルのボタン|本地窗格按钮
Remote Pane Buttons|원격 창 버튼|リモートパネルのボタン|远程窗格按钮
Title bar|제목 줄|タイトルバー|标题栏
Path bar|경로 줄|パスバー|路径栏
Left of the name|이름 왼쪽|名前の左側|名称左侧
Right of the name|이름 오른쪽|名前の右側|名称右侧
Unchecked buttons move to the More menu (…). Changes apply to every pane of this kind.|체크를 끈 버튼은 더 보기 메뉴(…)로 옮겨집니다. 같은 종류의 모든 창에 적용됩니다.|チェックを外したボタンはその他のメニュー（…）に移ります。同じ種類のすべてのパネルに適用されます。|取消勾选的按钮会移到“更多”菜单（…）中。更改会应用到所有同类窗格。
Show workspace|워크스페이스 표시|ワークスペースを表示|显示工作区
All Workspaces|모든 워크스페이스|すべてのワークスペース|所有工作区
No Workspace|워크스페이스 없음|ワークスペースなし|无工作区
Update Saved Workspace…|저장된 워크스페이스 업데이트…|保存済みワークスペースを更新…|更新已保存的工作区…
Save Workspace…|워크스페이스 저장…|ワークスペースを保存…|保存工作区…
Open · Not saved|열림 · 저장 안 됨|開いています · 未保存|已打开 · 未保存
Save Workspace|워크스페이스 저장|ワークスペースを保存|保存工作区
Rename Workspace|워크스페이스 이름 변경|ワークスペース名を変更|重命名工作区
Tab name (blank to reset)|탭 이름 (비우면 기본값으로)|タブ名（空欄でリセット）|标签页名称（留空则重置）
Remove Tabs from Workspace|워크스페이스에서 탭 빼기|ワークスペースからタブを外す|从工作区移除标签页
Set Workspace…|워크스페이스 지정…|ワークスペースを設定…|设置工作区…
Tab workspace (blank to remove from workspace)|탭의 워크스페이스(비우면 워크스페이스에서 뺌)|タブのワークスペース（空欄でワークスペースから外す）|标签页所属工作区（留空则从工作区移除）
Entire workspace|워크스페이스 전체|ワークスペース全体|整个工作区
The authenticator code did not change in time.|인증 코드가 제때 바뀌지 않았습니다.|認証コードが時間内に変わりませんでした。|验证码未在时限内更新。
Authenticator command failed.|인증 명령이 실패했습니다.|認証コマンドが失敗しました。|验证命令执行失败。
This question can no longer use an authenticator command.|이 질문에는 더 이상 인증 명령을 사용할 수 없습니다.|この質問では認証コマンドをもう使用できません。|此问题已无法使用验证命令。
This question is no longer waiting for an answer.|이 질문은 더 이상 응답을 기다리지 않습니다.|この質問はもう応答を待っていません。|此问题已不再等待回答。
Authenticator command no longer exists.|인증 명령이 더 이상 없습니다.|認証コマンドはもうありません。|验证命令已不存在。
Waiting for a new authenticator code…|새 인증 코드를 기다리는 중…|新しい認証コードを待っています…|正在等待新的验证码…
Waiting for a new authenticator code… (%s ahead)|새 인증 코드를 기다리는 중… (앞에 %s명)|新しい認証コードを待っています…（前に%s件）|正在等待新的验证码…（前面还有%s个）
Could not save the authenticator state.|인증 상태를 저장하지 못했습니다.|認証の状態を保存できませんでした。|无法保存验证状态。
Enter a single-line command.|한 줄짜리 명령을 입력하세요.|1行のコマンドを入力してください。|请输入单行命令。
Code|코드|コード|代码
Test|테스트|テスト|测试
Save and Answer|저장하고 응답|保存して応答|保存并回答
All hosts|모든 호스트|すべてのホスト|所有主机
All-host OTP|모든 호스트 OTP|全ホスト用 OTP|所有主机 OTP
All-host OTP (none)|모든 호스트 OTP (없음)|全ホスト用 OTP（なし）|所有主机 OTP（无）
Create new OTP command…|새 OTP 명령 만들기…|新しい OTP コマンドを作成…|新建 OTP 命令…
OTP command no longer exists.|OTP 명령이 더 이상 없습니다.|OTP コマンドはもうありません。|OTP 命令已不存在。
Question|질문|質問|问题
This question can no longer use an OTP command.|이 질문에는 더 이상 OTP 명령을 사용할 수 없습니다.|この質問ではもう OTP コマンドを使用できません。|此问题已无法使用 OTP 命令。
Use OTP…|OTP 사용…|OTP を使用…|使用 OTP…
Answer with OTP|OTP로 응답|OTP で応答|使用 OTP 回答
e.g. otp code pam|예: otp code pam|例: otp code pam|例如 otp code pam
Commands that print the current one-time code for a question. A bookmark picks one in its Options, or the one for all hosts is used.|질문에 대해 현재 일회용 코드를 출력하는 명령입니다. 북마크는 옵션에서 하나를 고르며, 지정하지 않으면 모든 호스트용 명령을 씁니다.|質問に対して現在のワンタイムコードを出力するコマンドです。ブックマークは「オプション」で選び、未指定の場合は全ホスト用のコマンドを使います。|为某个问题输出当前一次性验证码的命令。书签可在“选项”中选择一个；未指定时使用所有主机的命令。
The command runs in your login shell, as Terminal does, and must print the code as its last line. Agents use it too when the question matches.|명령은 터미널과 같이 로그인 셸에서 실행되며, 코드를 마지막 줄에 출력해야 합니다. 질문이 맞으면 에이전트도 이 명령을 씁니다.|コマンドはターミナルと同じくログインシェルで実行され、コードを最後の行に出力する必要があります。質問が一致すればエージェントもこのコマンドを使います。|命令与终端一样在登录 shell 中运行，并且必须在最后一行输出验证码。问题匹配时，代理也会使用此命令。
OTP Commands|OTP 명령|OTP コマンド|OTP 命令
Add OTP…|OTP 추가…|OTP を追加…|添加 OTP…
Add|추가|追加|添加
No OTP commands yet. Add one here, then choose it for a bookmark or for all hosts.|아직 OTP 명령이 없습니다. 여기서 추가한 뒤 북마크나 모든 호스트에 지정하세요.|OTP コマンドはまだありません。ここで追加してから、ブックマークまたは全ホスト用に選んでください。|暂无 OTP 命令。在此添加后，可为书签或所有主机选择它。
Edit OTP Command|OTP 명령 편집|OTP コマンドを編集|编辑 OTP 命令
Add OTP Command|OTP 명령 추가|OTP コマンドを追加|添加 OTP 命令
Use for All Hosts|모든 호스트에 사용|全ホストに使用|用于所有主机
Stop Using for All Hosts|모든 호스트 사용 중지|全ホストでの使用を停止|停止用于所有主机
Use for all hosts|모든 호스트에 사용|全ホストに使用|用于所有主机
PromeFTP runs the command in your login shell on this Mac, as Terminal does. It must print the current code as its last line.|PromeFTP는 이 Mac의 로그인 셸에서 터미널과 같이 명령을 실행합니다. 명령은 마지막 줄에 현재 코드를 출력해야 합니다.|PromeFTP はこの Mac のログインシェルで、ターミナルと同じようにコマンドを実行します。コマンドは最後の行に現在のコードを出力する必要があります。|PromeFTP 会像终端一样在这台 Mac 的登录 shell 中运行命令。命令必须在最后一行输出当前验证码。
Which saved OTP command answers one-time code questions for this bookmark.|이 북마크의 일회용 코드 질문에 응답할 저장된 OTP 명령입니다.|このブックマークの一回限りのコード質問に答える保存済み OTP コマンドです。|为此书签回答一次性验证码问题的已保存 OTP 命令。
Enter a name of 1 to 40 characters.|이름은 1~40자로 입력하세요.|名前は 1〜40 文字で入力してください。|请输入 1 到 40 个字符的名称。
Enter a question or pattern.|질문 또는 패턴을 입력하세요.|質問またはパターンを入力してください。|请输入问题或模式。
That name is already used by another OTP command.|이 이름은 다른 OTP 명령이 이미 사용 중입니다.|この名前は別の OTP コマンドで使用されています。|该名称已被其他 OTP 命令使用。
Target|대상|対象|目标
Snippet scope|스니펫 범위|スニペットの範囲|代码片段范围
Current connection|현재 연결|現在の接続|当前连接
All snippets|모든 스니펫|すべてのスニペット|所有代码片段
Global|전역|グローバル|全局
Connection|연결|接続|连接
Paste into {target}|{target}에 붙여넣기|{target} に貼り付け|粘贴到 {target}
Open a connection to use connection snippets.|연결을 열면 연결 스니펫을 사용할 수 있습니다.|接続を開くと接続スニペットを使用できます。|打开连接后即可使用连接代码片段。
Connection snippets are shown here. Copy, edit, or remove them from this list. Open an SSH terminal to paste directly.|이 연결의 스니펫이 여기에 표시됩니다. 목록에서 복사, 편집 또는 삭제할 수 있습니다. 직접 붙여넣으려면 SSH 터미널을 여세요.|この接続のスニペットがここに表示されます。この一覧から複製、編集、削除できます。直接貼り付けるには SSH ターミナルを開いてください。|此处显示此连接的代码片段。可以在此列表中复制、编辑或移除。要直接粘贴，请打开 SSH 终端。
Copy Command|명령 복사|コマンドをコピー|复制命令
Edit Snippet…|스니펫 편집…|スニペットを編集…|编辑代码片段…
Duplicate Snippet…|스니펫 복제…|スニペットを複製…|复制代码片段…
Copy to Bookmark…|북마크로 복사…|ブックマークにコピー…|复制到书签…
Move to Bookmark…|북마크로 이동…|ブックマークに移動…|移动到书签…
Copy to…|북마크로 복사…|ブックマークへコピー…|复制到书签…
Remove Snippet|스니펫 삭제|スニペットを削除|移除代码片段
Duplicate Snippet|스니펫 복제|スニペットを複製|复制代码片段
Copy Snippet|스니펫 복사|スニペットをコピー|复制代码片段
Move Snippet|스니펫 이동|スニペットを移動|移动代码片段
Snippet duplicated.|스니펫을 복제했습니다.|スニペットを複製しました。|已复制代码片段。
Snippet copied to|스니펫 복사 위치|スニペットのコピー先|代码片段已复制到
Snippet moved to|스니펫 이동 위치|スニペットの移動先|代码片段已移动到
Command copied.|명령을 복사했습니다.|コマンドをコピーしました。|命令已复制。
A copy keeps the same command and scope.|복사본은 같은 명령과 범위를 유지합니다.|コピーは同じコマンドと適用範囲を保持します。|副本保留相同的命令和范围。
Choose where to save the copied snippet.|복사한 스니펫을 저장할 위치를 선택하세요.|コピーしたスニペットの保存先を選択してください。|选择复制后的代码片段的保存位置。
Choose where to move the snippet. Its scope changes to the selected target.|스니펫을 이동할 위치를 선택하세요. 범위가 선택한 대상으로 바뀝니다.|スニペットの移動先を選択してください。適用範囲は選択した対象に変わります。|选择代码片段的移动目标。其范围将变为所选目标。
Duplicate|복제|複製|复制
Copy All|모두 복사|すべてコピー|全部复制
Move|이동|移動|移动
Enter a name.|이름을 입력하세요.|名前を入力してください。|请输入名称。
Duplicate Favorite…|즐겨찾기 복제…|お気に入りを複製…|复制收藏…
Duplicate Favorite|즐겨찾기 복제|お気に入りを複製|复制收藏
Copy Favorite to Bookmark|즐겨찾기를 북마크로 복사|お気に入りをブックマークにコピー|复制收藏到书签
Move Favorite to Bookmark|즐겨찾기를 북마크로 이동|お気に入りをブックマークに移動|移动收藏到书签
Copy All Favorites to Bookmark…|모든 즐겨찾기를 북마크로 복사…|すべてのお気に入りをブックマークにコピー…|复制所有收藏到书签…
Copy All Favorites to Bookmark|모든 즐겨찾기를 북마크로 복사|すべてのお気に入りをブックマークにコピー|复制所有收藏到书签
Choose a name and a different path in this bookmark.|이 북마크에서 이름과 다른 경로를 입력하세요.|このブックマーク内の別のパスと名前を入力してください。|请在此书签中输入名称和不同的路径。
Choose the bookmark or local shell to copy the favorite to.|즐겨찾기를 복사할 북마크나 로컬 셸을 선택하세요.|お気に入りのコピー先のブックマークまたはローカルシェルを選択してください。|选择要复制收藏到的书签或本地 Shell。
Choose the bookmark or local shell to move the favorite to.|즐겨찾기를 이동할 북마크나 로컬 셸을 선택하세요.|お気に入りの移動先のブックマークまたはローカルシェルを選択してください。|选择要移动收藏到的书签或本地 Shell。
Choose where to copy every favorite. Paths already saved in the target are skipped.|모든 즐겨찾기를 복사할 위치를 선택하세요. 대상에 이미 저장된 경로는 건너뜁니다.|すべてのお気に入りのコピー先を選択してください。コピー先にすでにあるパスはスキップされます。|选择复制所有收藏的目标。目标中已有的路径将被跳过。
Copied {copied} favorites ({skipped} skipped).|즐겨찾기 {copied}개를 복사했습니다({skipped}개 건너뜀).|お気に入りを {copied} 件コピーしました（{skipped} 件スキップ）。|已复制 {copied} 个收藏（跳过 {skipped} 个）。
The target favorite limit was reached.|대상 즐겨찾기 한도에 도달했습니다.|コピー先のお気に入りの上限に達しました。|已达到目标收藏数量上限。
Favorite duplicated.|즐겨찾기를 복제했습니다.|お気に入りを複製しました。|已复制收藏。
Favorite copied.|즐겨찾기를 복사했습니다.|お気に入りをコピーしました。|已复制收藏。
Favorite moved.|즐겨찾기를 이동했습니다.|お気に入りを移動しました。|已移动收藏。
Favorite path must be absolute.|즐겨찾기 경로는 절대 경로여야 합니다.|お気に入りのパスは絶対パスである必要があります。|收藏路径必须是绝对路径。
Favorite no longer exists.|즐겨찾기가 더 이상 없습니다.|お気に入りはもうありません。|收藏已不存在。
This path is already in the target favorites.|이 경로는 대상 즐겨찾기에 이미 있습니다.|このパスはコピー先のお気に入りにすでにあります。|该路径已在目标收藏中。
Target favorite limit reached.|대상 즐겨찾기 한도에 도달했습니다.|コピー先のお気に入りの上限に達しました。|已达到目标收藏数量上限。
Bookmark no longer exists.|북마크가 더 이상 없습니다.|ブックマークはもうありません。|书签已不存在。
Snippet no longer exists.|스니펫이 더 이상 없습니다.|スニペットはもうありません。|代码片段已不存在。
Enter a name and command.|이름과 명령을 입력하세요.|名前とコマンドを入力してください。|请输入名称和命令。
Choose a valid target.|올바른 대상을 선택하세요.|有効なコピー先を選択してください。|请选择有效的目标。
Unsupported favorite action.|지원하지 않는 즐겨찾기 작업입니다.|サポートされていないお気に入り操作です。|不支持的收藏操作。
A folder can only be saved once.|폴더는 한 번만 저장할 수 있습니다.|フォルダは一度しか保存できません。|每个文件夹只能保存一次。
Choose an SSH or local terminal.|SSH 또는 로컬 터미널을 선택하세요.|SSH またはローカルターミナルを選択してください。|请选择 SSH 或本地终端。
Switch Session…|세션 전환…|セッションを切り替え…|切换会话…
Switch Session|세션 전환|セッションを切り替え|切换会话
Search tabs, workspaces, hosts, paths…|탭, 워크스페이스, 호스트, 경로 검색…|タブ、ワークスペース、ホスト、パスを検索…|搜索标签页、工作区、主机、路径…
No matching sessions.|일치하는 세션이 없습니다.|一致するセッションはありません。|没有匹配的会话。
Stop|중지|停止|停止
Sending|보내는 중|送信中|正在发送
line|줄|行|行
lines|줄|行|行
Preview with sample output|샘플 출력으로 미리보기|サンプル出力でプレビュー|用示例输出预览
Sample terminal output|샘플 터미널 출력|サンプルのターミナル出力|示例终端输出
Paste sample terminal output…|샘플 터미널 출력을 붙여넣으세요…|サンプルのターミナル出力を貼り付けてください…|粘贴示例终端输出…
Simulate chunks separated by ---|---로 구분된 청크로 시뮬레이션|--- で区切られたチャンクとして再現|按 --- 分隔的块进行模拟
Run preview|미리보기 실행|プレビューを実行|运行预览
Checking preview…|미리보기 확인 중…|プレビューを確認中…|正在检查预览…
Preview failed.|미리보기에 실패했습니다.|プレビューに失敗しました。|预览失败。
Matched {count} times · Would fire {fire} times|{count}회 일치 · {fire}회 실행 예정|{count} 回一致 · {fire} 回実行予定|匹配 {count} 次 · 将触发 {fire} 次
{count} skipped (once)|{count}회 건너뜀(한 번만)|{count} 回スキップ（1回のみ）|已跳过 {count} 次（仅一次）
Matched line:|일치한 줄:|一致した行:|匹配行：
Single write: {payload}|단일 전송: {payload}|1 回で送信: {payload}|单次写入：{payload}
{count} lines ({delay} ms apart): {lines}|{count}줄 ({delay} ms 간격): {lines}|{count} 行（{delay} ms 間隔）: {lines}|{count} 行（间隔 {delay} ms）：{lines}
No text will be sent.|텍스트가 전송되지 않습니다.|テキストは送信されません。|不会发送任何文本。
Compare preset|비교 프리셋|比較プリセット|比较预设
Custom|사용자 지정|カスタム|自定义
Save preset…|프리셋 저장…|プリセットを保存…|保存预设…
Delete preset|프리셋 삭제|プリセットを削除|删除预设
Re-scan|다시 검사|再スキャン|重新扫描
Local folder|로컬 폴더|ローカルフォルダー|本地文件夹
Remote folder|원격 폴더|リモートフォルダー|远程文件夹
Excludes|제외|除外|排除
Exclude globs (one per line)|제외 글롭(한 줄에 하나씩)|除外グロブ（1行に1つ）|排除通配符（每行一个）
Save compare preset|비교 프리셋 저장|比較プリセットを保存|保存比较预设
Choose a bookmark to save a compare preset.|비교 프리셋을 저장하려면 북마크를 선택하세요.|比較プリセットを保存するにはブックマークを選択してください。|请选择书签以保存比较预设。
node_modules&#10;*.log&#10;.DS_Store|node_modules&#10;*.log&#10;.DS_Store|node_modules&#10;*.log&#10;.DS_Store|node_modules&#10;*.log&#10;.DS_Store
`.trim().split('\n').map(line => {
  const [key, ko, ja, zh] = line.split('|');
  return [key, { ko, ja, 'zh-Hans': zh }];
}));
function translate(locale, key) {
  const windows = typeof window !== 'undefined' ? window.promeftp?.windows === true : typeof process !== 'undefined' && process.platform === 'win32';
  if (windows && key.startsWith('Saved passwords and answers are stored unencrypted')) key = 'Saved credentials are encrypted for your Windows account.';
  if (windows && key.includes('in your login shell')) key = 'OTP commands run in Windows PowerShell without a profile. Print the code on the last line.';
  const translated = Object.hasOwn(messages, key) ? messages[key][locale] || key : key;
  return windows && Object.hasOwn(messages, key) ? translated.replaceAll('macOS', 'Windows').replaceAll('Mac', 'PC')
    .replaceAll('Finder', 'Explorer').replaceAll('⌘', 'Ctrl+') : translated;
}

let locale = 'en';
const t = key => translate(locale, key);
const staticStrings = [];
if (typeof document !== 'undefined') {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const original = node.nodeValue;
    if (Object.hasOwn(messages, original.trim())) {
      staticStrings.push(() => { node.nodeValue = original.replace(original.trim(), t(original.trim())); });
    }
  }
  for (const node of document.body.querySelectorAll('[title], [aria-label], [placeholder]')) {
    for (const attr of ['title', 'aria-label', 'placeholder']) {
      const original = node.getAttribute(attr);
      if (Object.hasOwn(messages, original)) staticStrings.push(() => node.setAttribute(attr, t(original)));
    }
  }
}
function setLocale(next) {
  locale = supportedLocale(next);
  document.documentElement.lang = locale;
  for (const apply of staticStrings) apply();
}
if (typeof module !== 'undefined') module.exports = { translate, supportedLocale };
