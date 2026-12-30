# PromeFTP 인수인계 문서

- **기준**: 소스 `main` 696ceb9, 최신 릴리스 v1.1.23 (2026-12-03 공개, 태그 `v1.1.23` → b889689).
- **대상**: 이 프로젝트를 이어받는 개발자나 에이전트.
- **원칙**: 이 문서는 사실만 적는다. 확인하지 못한 내용은 "미확인"이라고 표시했다. 토큰, 키, 개인 경로, 연락처는 적지 않는다.
- **짝 문서**: 사용자 안내는 [README](../README.md), 에이전트 설정은 [AGENTS](AGENTS.md), 기능 한계는 [FEATURES](FEATURES.md), 릴리스 명령 전체는 [RELEASE](RELEASE.md)에 있다.

## 1. 현재 상태

| 항목 | 상태 |
| --- | --- |
| 최신 릴리스 | v1.1.23, GitHub Latest. 안정판과 베타 피드 모두 1.1.23을 가리킨다. |
| 기본 브랜치 | `main`, 696ceb9 |
| 열린 PR | 없음 (2026-12-03 확인) |
| 최근 병합 | #48 ~ #52 (모두 1.1.23에 포함) |
| 테스트 (클라우드 컨테이너) | 426개 중 422개 통과, 4개 실패. 실패 원인은 §4 참조 |
| 테스트 (CI, macOS) | `.github/workflows/test.yml`로 `main` push와 PR마다 실행 |

1.1.23 변경 사항은 [릴리스 노트](releases/1.1.23.md)에 있다. 요약하면 다음과 같다.

- Clear Buffer의 두 번째 기록 키 (#48)
- 전송 패널 높이 드래그 (#49)
- 폴더 트리의 펼침 버튼은 하위 폴더가 있을 때만 표시 (#51)
- SFTP 이름 필터(⌘F)가 폴더를 바꿔도 유지 (#52)
- 워크스페이스 탭을 닫기 전 확인, 워크스페이스 메뉴의 Close/Move Workspace (#50)

## 2. 제품 개요

PromeFTP는 macOS 13 이상, Apple Silicon 전용 Electron 앱이다. SSH 터미널, SFTP 파일 브라우저, 로컬 AI 에이전트 접근, 서명된 자동 업데이트를 한 앱에 담는다. 릴리스는 공증(notarization) 없이 배포하므로 첫 실행 때 승인이 필요하다 ([INSTALL](INSTALL.md)).

| 구성 요소 | 구현 | 비고 |
| --- | --- | --- |
| 앱 셸 | Electron 45.2.3 | `package.json` devDependencies |
| SSH 터미널 | 시스템 OpenSSH `ssh`, `node-pty` 1.1.0, xterm 6.0.0 | `src/ssh/openssh.cjs`, `src/main/main.cjs` |
| SFTP | `ssh2` 1.17.0 | 병렬 전송은 `src/sftp/sftp-parallel.cjs` |
| 에이전트 CLI | Swift (`native/agent-cli.swift`), 앱 번들의 `Contents/MacOS/promeftp` | `scripts/build-macos.sh`가 `swiftc`로 빌드 |
| 자동 업데이트 | Sparkle 2.10.1 (`native/update.mm`) | 피드는 `updates/` 폴더 |
| 번역 | 영어, 한국어, 일본어, 중국어 간체 | `src/renderer/localization.js` |

## 3. 저장소 구조

| 경로 | 역할 |
| --- | --- |
| `src/main/main.cjs` | 메인 프로세스 (약 2,600줄). 프로필, SSH·SFTP 연결, 전송 큐, 에이전트 서비스, 업데이트 브리지, 모든 `ipcMain.handle` 등록 |
| `src/main/preload.cjs` | `contextBridge`로 `window.promeftp`를 노출. `methods` 배열이 렌더러가 호출할 수 있는 IPC 목록이다 |
| `src/renderer/renderer.js` | 창 UI 전체 (약 5,900줄). 탭, 북마크, SFTP 패널, 메뉴, 대화상자 |
| `src/renderer/file-view.js` | SFTP 파일 목록의 도구 막대, 열 설정, 이름 필터 |
| `src/renderer/index.html`, `src/renderer/style.css`, `src/renderer/ui-controls.js` | 메인 창 마크업, 스타일, 공통 컨트롤 |
| `src/renderer/preferences.html`, `src/renderer/preferences.js`, `src/renderer/agent-preferences.js` | 설정 창. 에이전트 탭은 `src/renderer/agent-preferences.js` |
| `src/renderer/localization.js` | `t('…')`, `localized('…')` 번역 표 |
| `src/main/window-registry.cjs` | 여러 창 관리와 창 간 공유 상태 (`sharedStateKeys`) |
| `src/agent/agent-service.cjs` | 에이전트 세션, 권한, 명령 승인, 인증 요청, 활동 기록 |
| `src/agent/agent-transport.cjs` | CLI와 앱 사이의 요청 처리, SSH stderr 분류 (`sshOwnLine`) |
| `src/agent/agent-skills.cjs`, `skills/promeftp/SKILL.md` | 다섯 개 에이전트 도구에 스킬을 설치하는 코드와 스킬 원본 |
| `src/ssh/openssh.cjs` | `ssh -G`와 `Host`·`Include` 파싱, 별칭 해석 |
| `src/auth/host-key-trust.cjs`, `src/auth/saved-auth.cjs`, `src/auth/auth-rules.cjs`, `src/auth/auth-command.cjs`, `src/auth/askpass.cjs` | 호스트 키 신뢰, 저장된 인증 응답, 전역 규칙, OTP 명령(OTP 코드 출력 명령), `SSH_ASKPASS` 응답 |
| `src/ssh/terminal-triggers.cjs`, `src/main/state-rules.cjs` | 터미널 트리거와 상태 규칙 |
| `src/sftp/path-favorites.cjs`, `src/renderer/alias-search.js`, `src/renderer/backup-names.js` | SFTP 경로 즐겨찾기, 별칭 검색, 백업 이름 규칙 |
| `src/sftp/transfer-service.cjs`, `src/sftp/transfer-conflicts.cjs`, `src/sftp/directory-compare.cjs` | 전송 큐와 이력, 충돌 정책, 폴더 비교 |
| `src/sftp/remote-backup.cjs` | 원격 백업 (`cp -p`, 실패 시 SFTP 스트림 복사로 대체) |
| `scripts/build-macos.sh` | 앱 번들 빌드. 앱에 src/와 assets/ 디렉터리를 그대로 복사한다 |
| `scripts/` | 릴리스 서명과 키 관리 (§7) |
| `updates/` | `appcast-arm64.xml`(안정판), `beta/appcast-arm64.xml`(베타), `public-key.txt`, 스킬 매니페스트 |
| `docs/` | 사용자 문서, 릴리스 노트(`docs/releases/`), 설계 메모(`docs/design/`) |
| `test/` | `node --test` 테스트 (§5) |
| `native/update.mm` | Sparkle을 Node에서 쓰는 네이티브 브리지 (`PromeFTPUpdate.node`) |

### 상태 저장 위치

- **메인 프로세스 (Electron `userData` 폴더, macOS에서 `~/Library/Application Support` 아래)**
  - `profiles.json`: 프로필, 북마크, 워크스페이스, 연결 이력 등 창 간 공유 상태 (`sharedStateKeys`)
  - `sftp-transfer-queue.json`, `sftp-transfer-history.jsonl`: 전송 큐와 이력
  - `agent/`: 에이전트 소켓 `api.sock`(0600), 에이전트 전용 `known_hosts`, CLI 토큰 파일 `skill-token.json`(0600), 활동 기록
  - `logs/keys.log`: 키 진단 기능을 켰을 때만 쓰는 로그(0600)
- **렌더러 `localStorage`** (창마다 따로 저장된다)
  - `sftp-sort`: 파일 목록 정렬 열과 방향 (PR #31)
  - `sftp-columns`, `sidebar-width`, `sidebar-tab`, `terminal-preferences`, `remember-ssh-password`, `tab-group-filter`
  - `list-order:*`: 예전에는 창마다 있었다. 북마크 순서는 `src/renderer/renderer.js` 436행 이후 로직이 앱 상태로 옮긴다.

창 사이에서 공유가 필요한 상태는 `localStorage`가 아니라 앱 상태에 넣어야 한다.

## 4. 개발 환경

### 클라우드 컨테이너 (Linux)

```bash
npm ci --ignore-scripts   # node-pty 네이티브 빌드를 건너뛴다
npm test                  # node --test test/*.test.cjs
```

- Electron은 실행할 수 없다. macOS 바이너리이기 때문이다.
- `npm test` 결과는 426개 중 422개 통과, 4개 실패가 기준이다. 실패한 파일은 `agent-transport`, `alias-details`, `classify-ssh-failure`, `openssh`이며, `node-pty`가 macOS와 Windows용 prebuild만 제공하기 때문에 생긴다. 코드 문제가 아니다.
- `npm ci --ignore-scripts`를 하지 않으면 테스트가 실패한다. 이전 기록에서는 `auth-rules`, `saved-auth`, `terminal-triggers`가 `MODULE_NOT_FOUND`로, 렌더러 테스트가 `Terminal is not defined`로 실패했다.
- 클라우드 컨테이너의 기본 브랜치 체크아웃이 오래됐을 수 있다. 작업 전에 `git fetch origin`을 한다.

### Mac (개발과 릴리스)

- 준비: Apple Silicon Mac, Xcode Command Line Tools (`xcrun swiftc`, `iconutil`, `codesign`), Node.js 22 (CI와 같은 버전), Python 3.11 이상. GitHub CLI(`gh`)는 있으면 편하다.
- 실행: `npm start`. 이 스크립트는 `node-pty`의 `spawn-helper`에 실행 권한을 주고 `electron .`을 실행한다.
- 빌드: `./scripts/build-macos.sh /절대경로/PromeFTP.app`. 출력 경로는 존재하지 않아야 한다. Sparkle을 포함한 배포 빌드는 `SPARKLE_DIST`와 `NODE_INCLUDE` 환경 변수가 필요하다 (`docs/RELEASE.md` 3절).
- 검증: Electron 앱은 스크립트로 검증한다. 화면을 직접 조작하는 computer-use 대신 Playwright 스크립트를 Electron에 연결하거나, Remote Control 세션에서 Mac 쪽에 스크립트를 실행한다. 이전 작업 기록상 `device_bash`는 macOS가 아니라 Linux VM에서 실행되므로 Electron 실행에 쓰면 안 된다.
- 로컬 소스 폴더 주의: 개발자의 로컬 소스 체크아웃은 `main`이 아닌 브랜치에 있을 수 있고, 커밋되지 않은 파일이 있을 수 있다. 브랜치를 바꾸기 전에 상태를 확인하고, 필요하면 `git worktree`로 분리한다. 릴리스는 깨끗한 `origin/main`에서 한다.
- 산출물 관리 (사용자 기본 규칙): 빌드 산출물은 한 폴더(`outputs/`)에 모으고, 새 버전을 만든 뒤에는 이전 버전 빌드를 바로 지운다.

## 5. 테스트

`test/`에는 약 40개 파일이 있다. 종류별로 나누면 다음과 같다.

| 종류 | 예시 | 무엇을 막는가 |
| --- | --- | --- |
| 구조 계약 | `ipc-surface`, `window-registry`, `i18n-keys`, `doc-links`, `syntax` | IPC 핸들러와 `preload` 목록의 불일치, 공유 상태 목록, 번역 누락, 공개 문서의 깨진 링크, 문법 오류 |
| 단위 | `classify-ssh-failure`, `openssh`, `transfer-*`, `remote-backup`, `host-key-trust`, `auth-rules`, `saved-auth`, `path-favorites`, `agent-*` | 로직 자체. `classify-ssh-failure`는 실제 OpenSSH stderr 캡처(`test/fixtures/ssh-stderr/`)를 입력으로 쓴다 |
| 렌더러 UI | `renderer-reconnect`, `workspace-*`, `file-*`, `sftp-tree-*`, `transfer-drawer-resize`, `close-workspace-tab`, `move-tab-window`, `finder-drag-out` 등 | Playwright와 Chromium으로 렌더러를 띄우고 `window.promeftp`를 가짜로 바꿔 검사한다 |

- 렌더러 UI 테스트는 Playwright나 Chromium이 없으면 건너뛴다. CI(`macos-latest`)는 Playwright를 설치하지 않으므로 이 테스트는 CI에서 실행되지 않는다. UI를 바꿨다면 Mac에서 직접 실행하고 결과를 PR에 적는다.
- `ipc-surface.test.cjs`는 핸들러 개수(125개)를 고정한다. IPC 채널을 추가하거나 제거하면 이 숫자도 고친다.
- `window-registry.test.cjs`는 `sharedStateKeys` 배열의 텍스트와, `src/main/main.cjs`가 `require`하는 모든 로컬 모듈이 `scripts/build-macos.sh`에 복사되는지 검사한다.
- 테스트는 소스 텍스트를 읽는 방식이 많아서, 코드 위치를 옮기면 깨질 수 있다. 의도한 변경이면 테스트도 같이 고친다.

### CI

`.github/workflows/test.yml`은 `main`에 push되거나 PR이 열릴 때 실행된다. `macos-latest`, Node 22, `npm ci`(`ELECTRON_SKIP_BINARY_DOWNLOAD=1`), `npm test`, 제한 시간 15분이다.

## 6. 변경 시 함께 고칠 곳

| 하는 일 | 같이 고칠 곳 |
| --- | --- |
| IPC 채널 추가 | `src/main/main.cjs`의 `handle(...)` 또는 `ipcMain.on`, `src/main/preload.cjs`의 `methods`, 설정 창 허용 목록, `test/ipc-surface.test.cjs`의 개수 |
| 창 간 공유 상태 추가 | `src/main/window-registry.cjs` 또는 `src/main/main.cjs`의 `sharedStateKeys`, `test/window-registry.test.cjs`의 기대 문자열 |
| 새 로컬 모듈 추가 | src/ 아래에 추가하고 두 플랫폼에서 모듈 경로를 확인한다 |
| 문자열 추가 | `src/renderer/localization.js`에 ko, ja, zh 값을 모두 넣는다 (`i18n-keys` 테스트) |
| 공개 문서 링크 | 상대 경로 대상 파일이 있어야 한다 (`doc-links` 테스트) |
| 사용자에게 보이는 변경 | `docs/releases/<버전>.md`, `README.md`와 `docs/ko/README.md`, `docs/FEATURES.md`, `llms.txt`, `llms-full.txt`를 확인한다 |

## 7. 릴리스

전체 명령은 [docs/RELEASE.md](RELEASE.md)에 있다. 아래는 순서만 요약한다.

1. **버전**: `package.json`과 `package-lock.json`을 함께 올린다 (`npm version <버전> --no-git-tag-version`).
2. **릴리스 노트**: `docs/releases/<버전>.md`(영문)와 `<버전>.appcast.json`(Sparkle 업데이트 창 내용)을 쓴다. 한국어 노트 `.ko.md`는 필요할 때만 쓴다.
3. **Sparkle과 빌드**: Sparkle 2.10.1을 받아 `SPARKLE_DIST`로 지정하고 `scripts/build-macos.sh`를 실행한다. 번들의 버전, 피드 URL, Updater.app 존재를 확인한다.
4. **서명**: `python3 scripts/sign-from-keychain.py`가 Keychain 항목에서 서명 인증서와 Sparkle 개인 키를 읽어 `sign-release.py`를 실행한다. 결과는 DMG, ZIP, SHA-256 파일, `appcast-arm64.xml`이다. 서명 뒤에는 이 파일들을 편집하거나 다시 압축하지 않는다.
5. **GitHub 릴리스**: 공개 문서 커밋을 먼저 push한 뒤 초안 릴리스를 만들고, 첨부 다섯 개를 올리고, 확인하고, 공개(Latest)한다.
6. **업데이트 피드**: 릴리스를 공개하고 다운로드가 되는 것을 확인한 뒤에 `updates/appcast-arm64.xml`과 `updates/beta/appcast-arm64.xml`을 서명된 파일 그대로 복사해 push한다. 피드를 먼저 올리면 앱이 아직 없는 ZIP을 안내한다.
7. **검증**: 공개된 DMG와 ZIP을 내려받아 SHA-256을 대조하고, 공개 피드가 로컬 서명본과 바이트 단위로 같은지 확인한다.

규칙:

- **서명 키를 새로 만들지 않는다.** `scripts/init-release-identity.sh`는 최초 설정용이다. 키를 바꾸면 기존 사용자의 업데이트 신뢰가 끊어진다.
- 서명 키, P12 암호, Sparkle 개인 키를 출력하거나 로그에 남기지 않는다.
- 공증이 없으므로 릴리스 노트와 [INSTALL](INSTALL.md)의 첫 실행 안내를 바꾸지 않는다.
- 자동 설치(Sparkle)가 끝까지 동작하는지는 릴리스마다 확인하지 않았다 (기록상 1.1.x에서도 미확인). 필요하면 로컬 테스트 피드로 확인한다.

## 8. 작업 흐름과 PR

- 작업 브랜치에서 PR을 열고 `main`에 **squash 병합**한다. 최근 커밋 제목 끝의 `(#번호)`가 그 결과다.
- 커밋 제목은 영문 명령형 한 줄로 쓴다 (예: `Confirm before closing a workspace tab`).
- 클라우드 세션에서는 GitHub GraphQL이 막혀 있다. `gh pr create`가 실패하므로 REST를 쓴다.
  - 생성: `gh api -X POST repos/PROMLEE/promeftp/pulls -f title=... -f head=<브랜치> -f base=main -F body=@<파일>`
  - 담당자 지정: `gh api -X POST repos/PROMLEE/promeftp/issues/<번호>/assignees -f 'assignees[]=PROMLEE'`
  - 리뷰 요청은 작성자 본인에게 하면 422로 거부된다. 실패해도 진행한다.
  - `gh pr create`가 응답 뒤 `--jq`에서 실패해도 PR은 이미 만들어졌을 수 있다. 중복을 막으려면 `pulls?head=PROMLEE:<브랜치>&state=open`으로 먼저 확인한다.
- 검증이 끝난 PR은 지체하지 않고 병합한다. 사용자의 기본 방침이다.
- 원격 브랜치 삭제와 force push는 자동 모드에서 차단될 수 있다. 사용자가 그 동작을 이름으로 승인해야 한다.
- 릴리스 커밋(`Prepare …`, `chore: publish agent skill manifest …`, `Publish … update …`)은 `main`에 직접 올라간다. 릴리스 과정에서 이 커밋들이 PR 없이 만들어진 적이 있다.

## 9. 기능별 메모

각 항목은 구현 위치와 PR 번호만 적었다. 세부 동작은 코드와 테스트를 본다.

- **SFTP 경로 즐겨찾기** (`src/sftp/path-favorites.cjs`): 로컬 Mac에 저장된다. 색 이름 목록은 `src/sftp/path-favorites.cjs`의 `favoriteColors`이고, 렌더러의 `favoriteColorValue()`가 `--favorite-*` CSS 변수로 바꾼다 (`src/renderer/renderer.js` 1327행 부근). PR #32, #43.
- **워크스페이스**: 폴더로 정리하고, 자동 업데이트를 켤 수 있다. "Update with Open Tabs"는 선택 창을 띄워 고른 탭만 저장한다 (`src/renderer/renderer.js` 5214행 부근, PR #34). 탭을 닫을 때 확인하고 워크스페이스 전체를 닫거나 새 창으로 옮길 수 있다 (PR #50).
- **탭 메뉴**: 일괄 닫기와 Move to New Window (`src/renderer/renderer.js` 1804행, `moveTabToNewWindow`). 탭을 옮기면 연결을 새로 맺는다.
- **전송 이력 재전송**: `src/sftp/transfer-service.cjs`의 `canResend`가 판단하고, `src/main/main.cjs`의 `transfer-resend`가 현재 파일로 다시 보낸다. 1.1.21 이전 이력에는 연결 정보가 없어서 재전송 버튼이 없다 (PR #37).
- **Finder 드롭 업로드**: `src/main/preload.cjs`가 캡처 단계에서 `webUtils.getPathForFile`로 경로를 얻고, 렌더러가 `takeDroppedPaths()`로 가져온다 (`src/renderer/renderer.js` 4025행 부근, PR #36). 드래그 아웃은 `src/main/main.cjs`의 `drag-out` 핸들러가 임시 폴더 `promeftp-drag-out`을 거쳐 처리하며, `test/finder-drag-out.test.cjs`로 확인한다. 이 동작은 이번 문서 작성 중 코드로 확인했을 뿐 Mac에서 실행하지는 않았다.
- **원격 백업** (`src/sftp/remote-backup.cjs`): 먼저 원격 `cp -p`를 실행한다. 서버가 쉘을 막거나 `cp`가 없거나 두 번째 세션을 거부하면(`NO_SESSION`, MaxSessions 도달이 흔한 원인) 그 연결에서는 SFTP 스트림 복사로 바꾼다 (PR #39).
- **에이전트 명령 승인** (`src/main/main.cjs` 2216행 부근): 대화상자 버튼은 Deny, Run Command, Always Allow This Session이다. "이 세션 동안 허용"은 앱을 다시 열면 사라진다 (PR #29).
- **에이전트 탭 포커스**: 에이전트 세션이 시작하면 탭이 열리면서 선택되고 포커스를 받는다. 예전의 숨은 탭 점(dot)은 없다 (PR #28).
- **호스트 키 신뢰** (`src/auth/host-key-trust.cjs`): 신뢰 순서는 앱에서 신뢰한 키 → 에이전트 grant의 자동 신뢰 → `~/.ssh/known_hosts`와 `/etc/ssh/ssh_known_hosts`(읽기 전용)다. 자동 신뢰는 Off, New keys only, New and changed keys 중 하나이고 기본값은 Off다. 에이전트 연결은 자체 빈 known_hosts를 맨 앞에 두고 사용자의 ssh가 읽는 파일들(ssh -G의 UserKnownHostsFile, 읽기 전용)을 뒤에 붙여 OpenSSH가 직접 판정하게 하며, `@revoked` 키는 항상 거부하고 `@cert-authority` 줄은 무시하며 "다시 묻지 않음" 설정은 에이전트에도 적용한다. 자세한 내용은 [AGENTS](AGENTS.md)에 있다 (PR #22 병합).
- **SFTP 정렬 저장**: `localStorage`의 `sftp-sort` (PR #31).
- **북마크 순서**: 창마다 따로 두던 순서를 앱 상태로 옮기는 일회성 이관 로직이 있다 (`src/renderer/renderer.js` 436행 부근).
- **Clear Buffer 두 번째 키** (PR #48), **전송 패널 높이 드래그** (PR #49), **SFTP 트리 펼침 버튼** (PR #51), **⌘F 필터 유지** (PR #52): 모두 1.1.23에 포함됐다.

## 10. 알려진 문제와 함정

- **`posix_spawnp failed`**: `node-pty`의 `spawn-helper`에 실행 권한이 없을 때 생긴다. `npm start`와 `scripts/build-macos.sh`가 `chmod +x`를 하지만, 수동으로 설치한 뒤에는 직접 줘야 할 수 있다.
- **탭 닫기 버튼은 hover에서만 보인다** (`src/renderer/style.css` 202~203행의 `.tab:hover .tab-close`). UI 자동화 스크립트는 탭에 먼저 마우스를 올린 뒤 누른다.
- **한국어, 중국어, 일본어 글자 폭**: 기본 폰트 Menlo에서 넓게 보인다. 설정 → 터미널에서 해당 글자를 지원하는 고정폭 폰트를 고르게 안내한다 (1.1.23 알려진 문제).
- **일부 한국어, 중국어, 일본어 문구는 기계 번역**이라 어색할 수 있다.
- **ProxyJump 경로는 에이전트 연결에서 검증되지 않았다** ([AGENTS](AGENTS.md)). `ProxyCommand`는 로컬 프로세스를 실행할 수 있다.
- **자동 모드의 제약 (Claude 세션)**: 심볼릭 링크, `chmod`, 파일 편집과 삭제, 원격 브랜치 삭제, force push는 사용자가 해당 동작을 이름으로 승인해야 실행된다.
- **Sparkle 설치 실패**: 번들에 `Updater.app`이나 XPC 서비스가 없으면 설치가 실패한다. `scripts/build-macos.sh`가 빌드 시점에 이 파일들을 검사한다.

## 11. 남은 일

### TODO.md

- 서버가 강제하는 에이전트 정책: managed 배포, 검증된 jump host, 승인된 파일 변경.
- 스테이지드 SFTP 워크플로: 메인 프로세스가 소유한 경로 즐겨찾기, 전송 큐와 재시도, 폴더 비교, 검증된 재개와 SSH 통합. 전송 큐, 재시도, 폴더 비교, 경로 즐겨찾기는 이미 들어 있다. 나머지 범위는 이 문서 작성 때 확인하지 않았다.

### 1.1.8 인계서 항목 상태

이 문서를 쓰면서 코드로 확인한 결과다. 확인하지 않은 항목은 "미확인"이다. 원본 인계서는 삭제했다. 내용은 git 기록에서 볼 수 있다.

| ID | 항목 | 확인 결과 |
| --- | --- | --- |
| F-1 | 인증 요청 강조 카드, 남은 시간, `AUTH_TIMEOUT` | 구현 흔적이 있다 (`src/agent/agent-service.cjs`의 `authDeadline`, `src/renderer/renderer.js`의 `AUTH_TIMEOUT`). 완료 기준의 검증은 미확인 |
| F-2 | Dock 배지와 macOS 알림 | 코드에 없음 (`setBadge`, `Notification` 없음) |
| J-1 | 호스트별 그룹 헤더와 검색 | 미확인 |
| D1-1 | ssh-agent 키 옵션 (`useSshAgent`) | 코드에 없음 |
| D1-2 | ProxyJump 검증 | 미검증 (`AGENTS.md`에 그렇게 적혀 있다) |
| D3-1 | CLI 사람용 출력 | 미확인 |
| D3-2 | 호스트 키 변경 시 앱 알림 | 알림 호출이 없음 |
| R2 | 별칭 북마크의 잘못된 미신뢰 배너 | 미확인. `src/main/main.cjs`의 `profileTrusted`를 먼저 확인한다 |
| R3 | 진단 자동화 스크립트 | `scripts/agent-diagnostics-test.mjs`가 없음 |

## 12. 처음 시작하는 순서

1. [README](../README.md), [AGENTS](AGENTS.md), [FEATURES](FEATURES.md), [RELEASE](RELEASE.md)를 읽는다.
2. `npm ci --ignore-scripts && npm test`를 실행한다. 기대 결과는 §4의 4개 실패다.
3. Mac에서 `npm start`로 앱을 실행하고 설정 → Agents 화면을 본다.
4. 변경 작업을 하고, 테스트를 돌리고, PR을 연다. UI를 바꿨다면 Mac에서 Playwright 테스트나 검증 스크립트를 돌린 결과를 PR에 적는다.
5. 릴리스 전에는 Keychain의 서명 항목에 접근할 수 있는지 확인한다 (§7).

## 13. 관련 문서

- [사용자 가이드](USAGE.md), [설치](INSTALL.md), [문제 해결](TROUBLESHOOTING.md), [업데이트](UPDATES.md)
- [보안과 개인정보](../SECURITY.md), [기여 안내](../CONTRIBUTING.md), [로드맵](TODO.md)
- [에이전트 자율성 설계](design/AGENT-AUTONOMY.md)
- [GitHub 릴리스](https://github.com/PROMLEE/promeftp/releases), [이슈](https://github.com/PROMLEE/promeftp/issues)
