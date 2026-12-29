Unicode true
RequestExecutionLevel user
!include "MUI2.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
Var UpdatePID
Name "PromeFTP"
OutFile "${OUT}\PromeFTP-${VERSION}-windows-x64-setup.exe"
InstallDir "$LOCALAPPDATA\Programs\PromeFTP"
Icon "..\native\PromeFTP.ico"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "PromeFTP"
VIAddVersionKey "FileDescription" "PromeFTP Installer"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Promlee"
SetCompressor zlib
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"
!insertmacro MUI_LANGUAGE "Korean"
Function .onInit
  ${IfNot} ${RunningX64}
    Abort "64-bit Windows required"
  ${EndIf}
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/PROMEUPDATE=" $UpdatePID
  ${If} ${Errors}
    StrCpy $UpdatePID ""
  ${Else}
    System::Call 'kernel32::OpenProcess(i 0x00100000, i 0, i $UpdatePID) p.r1'
    ${If} $1 P<> 0
      System::Call 'kernel32::WaitForSingleObject(p r1, i 60000) i.r2'
      System::Call 'kernel32::CloseHandle(p r1)'
      ${If} $2 != 0
        Abort
      ${EndIf}
    ${EndIf}
    Sleep 1200
  ${EndIf}
FunctionEnd
Section
  SetOutPath "$INSTDIR"
  File /r "${OUT}\PromeFTP\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\PromeFTP.lnk" "$INSTDIR\PromeFTP.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PromeFTP" "DisplayName" "PromeFTP"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PromeFTP" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PromeFTP" "DisplayIcon" "$INSTDIR\PromeFTP.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PromeFTP" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  ${If} $UpdatePID != ""
    Exec '"$INSTDIR\PromeFTP.exe"'
  ${EndIf}
SectionEnd
Section "Uninstall"
  Delete "$SMPROGRAMS\PromeFTP.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PromeFTP"
  RMDir /r "$LOCALAPPDATA\Programs\PromeFTP"
SectionEnd
