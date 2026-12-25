; The installer. Our own script, so that building it never has to start a new unsigned program:
; Windows Smart App Control stops electron-builder's standard way. electron-builder fills in the ${...} values.
; Installs for this user only, without administrator rights.
Name "${PRODUCT_NAME}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\${PRODUCT_FILENAME}"
InstallDirRegKey HKCU "Software\${APP_GUID}" "InstallLocation"
SetCompress off
ShowInstDetails nevershow

!include "MUI2.nsh"
!include "FileFunc.nsh"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_GUID}"
!define EXE "${PRODUCT_FILENAME}.exe"

!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Open ${PRODUCT_NAME}"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; Only the copy in the install folder is closed, never another one.
; Sysnative: this installer is 32-bit, and a 32-bit PowerShell cannot see where a 64-bit app runs from.
!macro CLOSE_APP
  !define L ${__LINE__}
  nsExec::ExecToStack `"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -Command "if (Get-Process ${PRODUCT_FILENAME} -EA 0 | ? Path -eq '$INSTDIR\${EXE}') { exit 7 }"`
  Pop $0
  Pop $1
  StrCmp $0 7 0 done_${L}
  MessageBox MB_OKCANCEL|MB_ICONEXCLAMATION "${PRODUCT_NAME} is open and will be closed. If it is recording, stop the recording first." /SD IDOK IDOK close_${L}
  Abort
  close_${L}:
  nsExec::ExecToStack `"$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -Command "Get-Process ${PRODUCT_FILENAME} -EA 0 | ? Path -eq '$INSTDIR\${EXE}' | Stop-Process -Force; Start-Sleep 1"`
  Pop $0
  Pop $1
  done_${L}:
  !undef L
!macroend

Section
  !insertmacro CLOSE_APP
  RMDir /r "$INSTDIR\resources"
  SetOutPath "$INSTDIR"
  File /oname=$PLUGINSDIR\app.7z "${APP_64}"
  Nsis7z::Extract "$PLUGINSDIR\app.7z"
  IfFileExists "$INSTDIR\${EXE}" +3 0
  MessageBox MB_OK|MB_ICONSTOP "The files could not be unpacked. Free some disk space and try again." /SD IDOK
  Abort
  WriteUninstaller "$INSTDIR\Uninstall ${PRODUCT_FILENAME}.exe"
  CreateShortCut "$SMPROGRAMS\${PRODUCT_NAME}.lnk" "$INSTDIR\${EXE}"
  CreateShortCut "$DESKTOP\${PRODUCT_NAME}.lnk" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "Software\${APP_GUID}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "DisplayName" "${PRODUCT_NAME}"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "Publisher" "${COMPANY_NAME}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\${EXE}"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall ${PRODUCT_FILENAME}.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall ${PRODUCT_FILENAME}.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" $0
SectionEnd

Section "Uninstall"
  ; Never clear a folder that does not hold the app.
  IfFileExists "$INSTDIR\${EXE}" +2 0
  Abort
  !insertmacro CLOSE_APP
  RMDir /r "$INSTDIR"
  Delete "$SMPROGRAMS\${PRODUCT_NAME}.lnk"
  Delete "$DESKTOP\${PRODUCT_NAME}.lnk"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APP_ID}"
  DeleteRegKey HKCU "${KEY}"
  DeleteRegKey HKCU "Software\${APP_GUID}"
  ; The recordings are the user's. They go only on a clear yes, and never in a silent uninstall.
  IfFileExists "$APPDATA\${PRODUCT_NAME}\meetings\*.*" 0 keep
  MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Also delete your recordings, transcripts and saved keys from this laptop? This cannot be undone." /SD IDNO IDNO keep
  RMDir /r "$APPDATA\${PRODUCT_NAME}"
  keep:
SectionEnd
