Unicode true
RequestExecutionLevel user
!include "MUI2.nsh"
!include "x64.nsh"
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
SectionEnd
Section "Uninstall"
  Delete "$SMPROGRAMS\PromeFTP.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\PromeFTP"
  RMDir /r "$LOCALAPPDATA\Programs\PromeFTP"
SectionEnd
