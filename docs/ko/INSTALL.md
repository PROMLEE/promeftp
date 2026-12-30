[English](../INSTALL.md) · **한국어** · [日本語](../ja/INSTALL.md) · [简体中文](../zh-CN/INSTALL.md)  |  [PromeFTP](README.md)

# PromeFTP 설치 가이드

Mac 버전은 macOS 13 이상 Apple Silicon Mac에서 사용할 수 있습니다. Windows x64는 [Windows 설치 가이드](WINDOWS.md)를 참고하세요.

## Windows 설치

1. Windows 10 22H2 또는 Windows 11 x64에서 **설정 → 선택적 기능**을 검색해 **OpenSSH 클라이언트**가 설치되어 있는지 확인하세요.
2. [공식 릴리스](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.4)에서 `PromeFTP-1.3.4-windows-x64-setup.exe`와 같은 이름의 `.sha256` 파일을 받으세요. Windows 빌드에는 Authenticode 서명이 없습니다. 다운로드 폴더에서 PowerShell을 열고 다음 명령을 실행하세요.

   ```powershell
   $file = 'PromeFTP-1.3.4-windows-x64-setup.exe'
   $expected = ((Get-Content "$file.sha256" -Raw -ErrorAction Stop) -split '\s+')[0]
   (Get-FileHash $file -Algorithm SHA256 -ErrorAction Stop).Hash -eq $expected
   ```

3. 결과가 `True`일 때만 설치 파일을 실행하세요. 1.3.3 이전 버전은 앱을 종료하고 1.3.4를 기본 경로에 한 번 수동 설치하세요. 이후 앱에서 업데이트할 수 있습니다. **설정 → 정보**에서 업데이트를 확인하거나 자동 다운로드를 끌 수 있습니다.
4. 설치 없이 사용하려면 `PromeFTP-1.3.4-windows-x64.zip`과 해당 `.sha256` 파일을 받으세요. 위 명령의 파일명을 ZIP 이름으로 바꿔 확인하고 전체 압축을 푼 뒤 `PromeFTP.exe`를 실행하세요. ZIP 버전은 새 버전을 직접 내려받아 교체해야 합니다.

## DMG로 설치

1. [공식 GitHub 릴리스](https://github.com/PROMLEE/promeftp/releases/tag/v1.3.4)의 **Assets**에서 `PromeFTP-1.3.4-macos-arm64.dmg`를 받습니다.
2. 같은 릴리스에서 `PromeFTP-1.3.4-macos-arm64.dmg.sha256`을 받아 DMG와 같은 폴더에 저장합니다. 터미널에서 해당 폴더로 이동한 뒤 아래 명령을 실행하고 결과가 `OK`인지 확인합니다.

   ```sh
   shasum -a 256 -c PromeFTP-1.3.4-macos-arm64.dmg.sha256
   ```

3. DMG를 열고 **PromeFTP**를 **Applications** 폴더로 드래그합니다.
4. 디스크 이미지를 추출한 뒤 Finder의 **응용 프로그램**에서 **PromeFTP**를 실행합니다.

## 첫 실행에서 macOS가 차단할 때

이 배포본은 자체 서명으로 배포되며 Apple 공증을 받지 않았습니다. 첫 실행 때 Apple이 PromeFTP에 악성 소프트웨어가 있는지 확인할 수 없다는 경고가 표시될 수 있습니다. 공식 릴리스에서 받은 DMG임을 확인한 뒤 아래 순서로 진행하세요.

1. 경고창에서 **완료**를 누릅니다.
2. ** → 시스템 설정 → 개인정보 보호 및 보안**을 열고 아래쪽 **보안**으로 이동합니다.
3. PromeFTP 실행이 차단되었다는 메시지 옆의 **그래도 열기**를 누릅니다.
4. 확인창에서 앱 이름이 **PromeFTP**인지 확인하고 **열기** 또는 **그래도 열기**를 누릅니다. macOS가 요청하면 Touch ID나 Mac 로그인 암호로 확인합니다.

**그래도 열기**가 보이지 않으면 Finder의 **응용 프로그램**에서 PromeFTP 실행을 다시 시도한 직후 설정을 확인하세요. macOS가 앱이 손상되었거나 컴퓨터를 손상시킨다고 표시하면 실행을 중단하세요. [Apple의 공식 실행 안내](https://support.apple.com/ko-kr/102445)

이 단계는 macOS에서 PromeFTP 실행을 허용하는 절차입니다. SFTP에서 데스크탑·문서·다운로드 같은 로컬 보호 폴더를 열 때는 macOS가 해당 폴더 접근을 따로 물을 수 있습니다.

## 업데이트

SSH, SFTP, 로컬 셸 세션을 종료한 뒤 **PromeFTP → 업데이트 확인…** 또는 **설정 → 앱 정보 → 지금 확인**을 선택합니다. 0.0.9 베타 버전과 1.0.0 이상 정식 버전 모두 기존 업데이트 경로로 1.3.4를 설치할 수 있습니다.

**업데이트 자동 설치**는 처음 설치할 때 꺼져 있습니다. 자동 설치를 켜면 사용 중인 세션이나 저장할 내용이 있을 때 설치를 미룹니다. Sparkle은 수동 및 자동 업데이트 모두에서 업데이트 목록과 `PromeFTP-1.3.4-macos-arm64.zip` 같은 업데이트 파일의 서명을 확인합니다.

직접 업데이트하려면 PromeFTP를 종료하고 위의 DMG 설치 절차에 따라 **응용 프로그램** 폴더의 기존 앱을 교체합니다. 기존 설정은 그대로 유지됩니다. [업데이트 안내](UPDATES.md)
