[English](README.md) · **한국어** · [日本語](README.ja.md) · [简体中文](README.zh-CN.md)

# PromeFTP

MIT 라이선스 기반 오픈 소스 SSH·SFTP 앱입니다. 1.3.3은 macOS 13 이상 Apple Silicon Mac과 Windows x64에서 사용할 수 있습니다.

[Mac·Windows 클라우드 설정 동기화](docs/CLOUD-SYNC.ko.md) · [다운로드](https://github.com/PROMLEE/promeftp/releases/latest) · [설치 가이드](docs/INSTALL.ko.md) · [사용 가이드](docs/USAGE.ko.md)

![로컬과 원격 샘플 파일을 나란히 보여주는 PromeFTP SFTP 화면](docs/assets/sftp.png)

## 설치와 첫 실행

[공식 릴리스](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.3)에서 운영체제에 맞는 파일을 받고, 같은 이름의 SHA-256 파일로 다운로드를 확인하세요.

### Windows 10 22H2 또는 Windows 11 x64

1. Windows 선택적 기능에서 **OpenSSH 클라이언트**를 설치합니다.
2. [EXE 설치 파일](https://github.com/PROMLEE/promeftp/releases/download/v1.3.3/PromeFTP-1.3.3-windows-x64-setup.exe)을 실행하거나 [ZIP](https://github.com/PROMLEE/promeftp/releases/download/v1.3.3/PromeFTP-1.3.3-windows-x64.zip)의 압축을 풉니다. Windows 배포본에는 Authenticode 서명이 없습니다.
3. 1.3.3 EXE를 한 번 수동으로 설치하면 이후 업데이트를 자동으로 내려받습니다. **설정 → 정보**에서 업데이트를 확인할 수 있습니다. ZIP은 직접 교체하세요.

Windows에서는 ssh2로 서버에 직접 연결합니다. `ProxyJump`, `ProxyCommand`, `HostKeyAlias`, `RemoteCommand`는 지원하지 않습니다. OTP 명령은 PowerShell에서 실행합니다. [Windows 설치 및 빌드 안내](docs/WINDOWS.ko.md)

### macOS 13 이상 Apple Silicon Mac

1. [Mac용 DMG](https://github.com/PROMLEE/promeftp/releases/download/v1.3.3/PromeFTP-1.3.3-macos-arm64.dmg)를 받습니다.
2. DMG를 열고 **PromeFTP**를 **Applications** 폴더로 드래그합니다.
3. Finder의 **응용 프로그램**에서 **PromeFTP**를 실행합니다.

### 첫 실행에서 macOS가 차단할 때

이 배포본은 자체 서명으로 배포되며 Apple 공증을 받지 않았습니다. 첫 실행 때 Apple이 PromeFTP에 악성 소프트웨어가 있는지 확인할 수 없다는 경고가 표시될 수 있습니다. 공식 릴리스에서 받은 DMG임을 확인한 뒤 아래 순서로 진행하세요.

1. 경고창에서 **완료**를 누릅니다.
2. ** → 시스템 설정 → 개인정보 보호 및 보안**을 열고 아래쪽 **보안**으로 이동합니다.
3. PromeFTP 실행이 차단되었다는 메시지 옆의 **그래도 열기**를 누릅니다.
4. 확인창에서 앱 이름이 **PromeFTP**인지 확인하고 **열기** 또는 **그래도 열기**를 누릅니다. macOS가 요청하면 Touch ID나 Mac 로그인 암호로 확인합니다.

**그래도 열기**가 보이지 않으면 Finder의 **응용 프로그램**에서 PromeFTP 실행을 다시 시도한 직후 설정을 확인하세요. macOS가 앱이 손상되었거나 컴퓨터를 손상시킨다고 표시하면 실행을 중단하세요. [Apple의 공식 실행 안내](https://support.apple.com/ko-kr/102445)

이 단계는 macOS에서 PromeFTP 실행을 허용하는 절차입니다. SFTP에서 데스크탑·문서·다운로드 같은 로컬 보호 폴더를 열 때는 macOS가 해당 폴더 접근을 따로 물을 수 있습니다.

Mac에서 업데이트하려면 연결을 종료한 뒤 **PromeFTP → 업데이트 확인…**을 선택하세요.

## 첫 연결

Mac에서는 **⌘N**, Windows에서는 **Ctrl+N**을 눌러 호스트를 입력하고 **SSH** 또는 **SFTP**를 선택하세요. 기존 별칭은 사이드바의 **OpenSSH Config**에서 찾을 수 있습니다.

## 주요 기능

아래 단축키에서 Windows는 ⌘ 대신 Ctrl을 사용합니다.

| 기능 | 사용 방법 |
| --- | --- |
| SSH | 탭을 열고 좌우 또는 상하로 분할합니다. ⌘P로 스니펫을 엽니다. 터미널 트리거는 SSH 도구막대에서 관리합니다. |
| SFTP | 왼쪽 로컬과 오른쪽 원격 사이에 파일을 끌어 놓습니다. 같은 탭에 원격 패널을 추가해 서버 간 복사도 할 수 있습니다. |
| 호스트 | 직접 접속하거나 OpenSSH 별칭을 고릅니다. 별칭과 실제 목적지, 사용자, 포트를 따로 확인합니다. |
| 워크스페이스 | 포함할 탭을 골라 저장합니다. 저장한 레이아웃을 열어도 기존 연결은 유지됩니다. |
| 인증 | 호스트 키 지문을 확인하고 연결별 저장 응답이나 전역 PAM 규칙을 관리합니다. |
| 설정 | ⌘,로 열어 테마, 글꼴, 무제한 스크롤백, 업데이트, 버전을 확인합니다. |
| 동기화 | 클라우드 드라이브의 암호화된 폴더를 통해 선택한 설정을 공유합니다. 기본값은 꺼짐입니다. |
| AI 에이전트 | 클라이언트·북마크별 권한을 부여해 SSH 명령, SFTP 조회, PAM·트리거, 활동 이력을 로컬 CLI에서 사용합니다. |

자세한 조작은 [한국어 사용 가이드](docs/USAGE.ko.md)를 참고하세요. [기능 및 제한](docs/FEATURES.ko.md) · [문제 해결](docs/TROUBLESHOOTING.ko.md) · [1.3.3 릴리스 노트](docs/releases/1.3.3.md)

## AI 에이전트 연결

**설정 → 에이전트**에서 Codex, Claude Code, Cursor, Gemini CLI, GitHub Copilot CLI용 [PromeFTP 스킬](skills/promeftp/SKILL.md)을 사용자 계정 또는 프로젝트 단위로 설치할 수 있습니다. 스킬에는 사용 지침만 담겨 있으며 서버 접근 권한은 별도로 부여합니다.

**에이전트 클라이언트** 목록에는 직접 등록한 이름만 표시됩니다. GitHub Copilot CLI를 찾으려면 **로컬 에이전트 접속 허용**을 켠 뒤 **북마크 접근 권한** 아래, **활동 이력** 바로 위의 **스킬 설치**에서 첫 번째 목록을 여세요. ‘감지됨’ 표시가 없어도 선택할 수 있습니다.

1. **클라이언트 이름**에 원하는 이름을 입력하고 **등록하고 토큰 복사**를 누릅니다.
2. 한 번만 표시되는 토큰을 앱에 저장하거나 `PROMEFTP_AGENT_TOKEN` 환경 변수로 전달합니다.
3. 클라이언트와 저장한 북마크를 선택해 필요한 SSH 명령이나 SFTP 경로를 허용합니다. CLI를 사용하는 동안 PromeFTP를 계속 실행해 두세요.

[에이전트 권한 및 인증 안내](docs/AGENTS.ko.md) · [개인정보 및 보안](SECURITY.ko.md) · [오류 신고](https://github.com/PROMLEE/promeftp/issues)

## 문서 안내

- [설치와 첫 실행](docs/INSTALL.ko.md) · [Windows 가이드](docs/WINDOWS.ko.md) · [업데이트](docs/UPDATES.ko.md)
- [사용 가이드](docs/USAGE.ko.md) · [기능과 제약 사항](docs/FEATURES.ko.md) · [문제 해결](docs/TROUBLESHOOTING.ko.md)
- [에이전트 권한과 인증](docs/AGENTS.ko.md) · [클라우드 동기화와 OTP 이전](docs/CLOUD-SYNC.ko.md) · [개인정보와 보안](SECURITY.ko.md)

## 로드맵

예정된 작업은 [TODO.md](TODO.md)에서 확인할 수 있습니다.

## 라이선스

PromeFTP 앱 소스는 이 저장소에서 공개하며 [MIT 라이선스](LICENSE)를 적용합니다. Copyright © 2026 Promlee. MIT 조건에 따라 저작권과 허가 고지를 포함하면 개인·상업적 사용, 수정, 재배포가 가능합니다. 외부 구성요소에는 별도 조건이 적용됩니다. [제3자 라이선스 고지](THIRD-PARTY-NOTICES.md)를 참고하세요.
