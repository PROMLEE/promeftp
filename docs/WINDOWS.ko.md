[English](WINDOWS.md) · **한국어** · [日本語](WINDOWS.ja.md) · [简体中文](WINDOWS.zh-CN.md)  |  [PromeFTP](../README.ko.md)

# PromeFTP 1.3.3 · Windows x64

Windows 10 22H2 또는 Windows 11 x64에서 Windows OpenSSH 클라이언트를 설치해 사용하세요. PromeFTP는 설정을 해석할 때 `System32\OpenSSH\ssh.exe`를, 기존 호스트 키를 확인할 때 `ssh-keygen.exe`를 사용합니다. 둘 중 하나라도 없으면 Windows 설정의 **선택적 기능**에서 OpenSSH 클라이언트를 설치하세요.

## 설치

[1.3.3 릴리스](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.3)에서 아래 파일 중 하나와 이름이 같은 `.sha256` 파일을 함께 받으세요.

| 배포 방식 | 파일 | 업데이트 |
| --- | --- | --- |
| 사용자별 설치 | `PromeFTP-1.3.3-windows-x64-setup.exe` | 기본 경로에 설치하면 앱에서 업데이트 가능 |
| 포터블 ZIP | `PromeFTP-1.3.3-windows-x64.zip` | 직접 교체 |

Windows 배포 파일에는 Authenticode 서명이 없습니다. PowerShell에서 다운로드 폴더로 이동해 아래 명령을 실행하세요. ZIP을 받았다면 `$file`에 ZIP 파일 이름을 넣으세요.

```powershell
$file = 'PromeFTP-1.3.3-windows-x64-setup.exe'
$expected = ((Get-Content "$file.sha256" -Raw -ErrorAction Stop) -split '\s+')[0]
(Get-FileHash $file -Algorithm SHA256 -ErrorAction Stop).Hash -eq $expected
```

결과가 **`True`일 때만** 진행하세요. 이전 버전이 실행 중이면 먼저 종료하세요.

- 설치 파일을 실행한 뒤 시작 메뉴에서 PromeFTP를 엽니다. 앱에서 업데이트하려면 기본 설치 경로 `%LOCALAPPDATA%\Programs\PromeFTP`를 유지하세요.
- 포터블 버전은 ZIP 전체를 풀고 해당 폴더의 `PromeFTP.exe`를 실행합니다. 두 버전은 같은 Windows 프로필을 사용합니다.

## 업데이트

기본 경로에 설치한 앱은 실행 15초 후에 처음으로 업데이트를 확인하고 이후 6시간마다 확인합니다. **설정 → 앱 정보**에서 **업데이트 자동 다운로드**를 끄거나 **지금 확인**을 누를 수 있습니다. 앱은 Windows 매니페스트의 Ed25519 서명과 설치 파일의 크기, SHA-256 해시를 확인하며 이전 버전은 설치하지 않습니다.

전송과 저장이 끝나면 SSH, SFTP, 로컬 및 에이전트 세션을 닫고 **설치 후 재시작**을 선택하세요. **나중에**를 선택하면 다음 확인 때까지 설치 파일이 로컬 캐시에 남습니다. 설치 프로그램은 PromeFTP가 종료되면 파일을 교체하고 앱을 다시 실행합니다. 프로필은 별도 폴더에 유지됩니다.

ZIP을 사용하거나 기본 경로 외의 위치에 설치했다면 **지금 확인**을 눌렀을 때 새 버전이 있으면 릴리스 페이지 링크가 표시됩니다. 압축을 푼 폴더는 직접 교체하세요. Mac 버전은 Sparkle로 [업데이트](UPDATES.ko.md)합니다.

## 연결과 에이전트

- **SSH와 SFTP**는 직접 연결하는 북마크를 사용하세요. Windows OpenSSH 설정에서 `HostName`, `User`, `Port`, `IdentityFile`을 읽고 ssh2로 연결합니다. `ProxyJump`, `ProxyCommand`, `HostKeyAlias`, `RemoteCommand`가 있으면 연결을 거부합니다. 일부 OpenSSH 정책 지시문, 외부 에이전트, 하드웨어 키, 키체인 연동은 지원하지 않습니다.
- **내장 TOTP**는 **설정 → 인증**에서 Base32 비밀키 또는 TOTP 등록 URI로 설정합니다. [암호화 동기화](CLOUD-SYNC.ko.md)로 키를 공유하려면 양쪽 기기에서 **내장 TOTP 비밀키**를 켜세요. **OTP 명령 및 전역 선택**도 켜면 기본 선택까지 공유합니다.
- **외부 OTP 명령**은 프로필을 불러오지 않은 Windows PowerShell에서 실행합니다. 필요하면 명령의 전체 경로를 지정하고 마지막 줄에 현재 코드만 출력하세요. 전역 기본값은 **설정 → 인증**에서 선택합니다.
- **설정 → 에이전트**에서 클라이언트와 폴더를 선택해 권한을 지정하세요. 그 폴더에 새로 만든 북마크에만 적용됩니다. 기존 북마크를 옮겨도 권한은 그대로입니다. 저장된 인증 정보를 허용하기 전에 [접근 권한](AGENTS.ko.md)을 검토하세요.
- **로컬 터미널**은 Windows PowerShell을 엽니다. 앱 단축키에는 Command 대신 Ctrl을 사용합니다. 터미널에서 선택한 텍스트가 없을 때 Ctrl+C를 누르면 인터럽트를 보냅니다. 파일 창에서는 `C:/Users` 같은 경로를 입력하거나 폴더 선택기를 사용하세요.

CLI 경로는 설정에서 확인하세요. 기본 경로에 설치했다면 PowerShell에서 다음과 같이 실행합니다.

```powershell
& "$env:LOCALAPPDATA\Programs\PromeFTP\bin\promeftp.exe" profiles list --json
```

CLI는 로컬 명명된 파이프를 사용합니다. 저장된 CLI 토큰과 프로필 데이터는 로그인한 Windows 계정으로 암호화하며 같은 계정으로 실행되는 프로세스가 접근할 수 있습니다. 앱을 제거해도 `%APPDATA%\PromeFTP`에 프로필 데이터가 남습니다.

## 빌드

Node 24, Go, NSIS, Windows OpenSSH 클라이언트를 설치하고 `makensis`를 PATH에 추가하세요. `npm ci --ignore-scripts`와 `npm run build:windows`를 차례로 실행하면 `dist/windows-1.3.3`에 결과물이 생성됩니다. macOS에서도 Go, makensis, unzip, zip을 설치하면 같은 스크립트를 사용할 수 있습니다. Windows 데스크톱 워크플로는 새 Windows 실행 환경에 패키지를 설치한 뒤 GUI 브리지와 CLI를 테스트합니다.
