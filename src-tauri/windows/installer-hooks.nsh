; Written by scripts/apply-name.mjs from app.json – do not edit by hand.
; After installing: remove a copy of the program that was installed under a former name.

; Every shortcut in the places a user keeps them whose target is OLD is pointed at the program's file instead.
; Tauri itself moves only the shortcuts it made (by the product name); this covers our Start menu entry,
; shortcuts the user made, and pins on the taskbar and on Start (Windows keeps those as .lnk files too).
!macro OK_RETARGET_DIR DIR OLD
  FindFirst $R4 $R5 "${DIR}\*.lnk"
  ${DoWhile} $R5 != ""
    !insertmacro IsShortcutTarget "${DIR}\$R5" "${OLD}"
    Pop $R3
    ${If} $R3 = 1
      !insertmacro SetShortcutTarget "${DIR}\$R5" "$INSTDIR\${MAINBINARYNAME}.exe"
      DetailPrint "קיצור הדרך $R5 מפנה עכשיו אל ${MAINBINARYNAME}.exe"
    ${EndIf}
    FindNext $R4 $R5
  ${Loop}
  FindClose $R4
!macroend
!macro OK_RETARGET OLD
  !insertmacro OK_RETARGET_DIR "$DESKTOP" "${OLD}"
  !insertmacro OK_RETARGET_DIR "$SMPROGRAMS" "${OLD}"
  !insertmacro OK_RETARGET_DIR "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar" "${OLD}"
  !insertmacro OK_RETARGET_DIR "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\StartMenu" "${OLD}"
!macroend

!macro OK_REMOVE_FORMER DIR NAME
  ; the location is written with quotes in the registry
  StrCpy $R1 ${DIR} 1
  ${If} $R1 == '"'
    StrCpy $R2 ${DIR} -1 1
  ${Else}
    StrCpy $R2 ${DIR}
  ${EndIf}
  ; never the folder that was just installed
  ${If} $R2 != $INSTDIR
  ${AndIf} ${FileExists} "$R2\uninstall.exe"
    DetailPrint "מסיר את העותק שהותקן בשם ${NAME}: $R2"
    ; silent, and waits until it is done (_?= keeps the uninstaller in place); the settings are kept
    ExecWait '"$R2\uninstall.exe" /S _?=$R2'
    Delete "$R2\uninstall.exe"
    RMDir "$R2"
    ; its shortcuts and pins opened the file in that folder
    !insertmacro OK_RETARGET "$R2\ohalei-kedem-search.exe"
  ${EndIf}
!macroend

; The Hebrew date in the taskbar (src-tauri/src/tray.rs): the program's own file runs as a small helper (--tray)
; that starts with Windows. It is closed before the program's file is replaced or removed (it keeps its process
; number in the program's data folder; only that process, and only when it is this program's file), and started
; again after an update.
!macro OK_CLOSE_DATE
  ClearErrors
  FileOpen $R7 "$APPDATA\org.aholeikedem.search\calendar\tray.pid" r
  ${IfNot} ${Errors}
    FileRead $R7 $R8
    FileClose $R7
    ${If} $R8 != ""
      nsExec::Exec 'taskkill /F /FI "PID eq $R8" /FI "IMAGENAME eq ${MAINBINARYNAME}.exe"'
      Sleep 400
    ${EndIf}
  ${EndIf}
!macroend

; The bridge of the user's AI program (src-tauri/src/bin/ai-bridge.rs) may be running, and closing it would show the
; user an error there. Windows lets a running file be renamed, so it is moved aside and goes on; what was moved
; aside before and is not running any more is deleted. One that could not be moved (another program holds the file)
; is closed, or the new file could not take its place.
!macro OK_BRIDGE_CLOSE
  nsExec::Exec 'taskkill /F /IM ai-bridge.exe'
  Sleep 400
  Delete "$INSTDIR\ai-bridge-*.old"
!macroend
!macro OK_BRIDGE_ASIDE
  Delete "$INSTDIR\ai-bridge-*.old"
  ${If} ${FileExists} "$INSTDIR\ai-bridge.exe"
    System::Call 'kernel32::GetTickCount() i .R7'
    Rename "$INSTDIR\ai-bridge.exe" "$INSTDIR\ai-bridge-$R7.old"
    Delete "$INSTDIR\ai-bridge-*.old"
    ${If} ${FileExists} "$INSTDIR\ai-bridge.exe"
      !insertmacro OK_BRIDGE_CLOSE
    ${EndIf}
  ${EndIf}
!macroend

; Before installing: a program file of a former name (the same folder, an update) may still be open.
; Tauri checks only the new file, so the old one is closed here in the same way (asked, or closed by itself
; in an update), else Tauri could not delete it.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro OK_CLOSE_DATE
  !insertmacro OK_BRIDGE_ASIDE
  ; while this file is there the bridge starts no program (okcore's ai/mod.rs, updating)
  ${If} ${FileExists} "$APPDATA\org.aholeikedem.search\ai\*.*"
    FileOpen $R7 "$APPDATA\org.aholeikedem.search\ai\updating" w
    FileClose $R7
  ${EndIf}
  !insertmacro CheckIfAppIsRunning "$INSTDIR\ohalei-kedem-search.exe" "${PRODUCTNAME}"
!macroend

!macro NSIS_HOOK_POSTINSTALL
  StrCpy $R6 0
  ; ---- "Ohalei Kedem Search"
  ; (installations for the current user, as this installer makes; one for all users would need administrator rights)
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Ohalei Kedem Search" "InstallLocation"
  ${If} $R0 != ""
    ; it had a shortcut on the desktop: the new name gets one too
    ${If} ${FileExists} "$DESKTOP\Ohalei Kedem Search.lnk"
      StrCpy $R6 1
    ${EndIf}
    !insertmacro OK_REMOVE_FORMER "$R0" "Ohalei Kedem Search"
  ${EndIf}
  ; ---- "Aholei Kedem"
  ; (installations for the current user, as this installer makes; one for all users would need administrator rights)
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Aholei Kedem" "InstallLocation"
  ${If} $R0 != ""
    ; it had a shortcut on the desktop: the new name gets one too
    ${If} ${FileExists} "$DESKTOP\Aholei Kedem.lnk"
      StrCpy $R6 1
    ${EndIf}
    !insertmacro OK_REMOVE_FORMER "$R0" "Aholei Kedem"
  ${EndIf}
  ; the program's file had another name (Tauri deleted it): shortcuts and pins that opened it open the new one
  Delete "$INSTDIR\ohalei-kedem-search.exe"
  !insertmacro OK_RETARGET "$INSTDIR\ohalei-kedem-search.exe"
  ; the Start menu entry holds the Hebrew and the English name, so that a search in Windows finds the
  ; program in either language (Windows searches the names of the Start menu's shortcuts)
  ${If} ${FileExists} "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    Delete "$SMPROGRAMS\אשכולות - Eshkolot.lnk"
    Rename "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$SMPROGRAMS\אשכולות - Eshkolot.lnk"
  ${EndIf}
  ; an update, or a copy under a former name that was just replaced, makes no shortcut by itself
  ${IfNot} ${FileExists} "$SMPROGRAMS\אשכולות - Eshkolot.lnk"
    CreateShortcut "$SMPROGRAMS\אשכולות - Eshkolot.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\אשכולות - Eshkolot.lnk"
  ${EndIf}
  ${If} $R6 = 1
  ${AndIfNot} ${FileExists} "$DESKTOP\${PRODUCTNAME}.lnk"
    CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
  ${EndIf}
  ; a new icon: Windows keeps the old picture of a shortcut pinned to the taskbar in its icon cache,
  ; so it is told that icons changed and asked to read them again
  ; links to a book (eshkolot://…, 87-book-links.ts) open the program; it writes the same at every start
  WriteRegStr HKCU "Software\Classes\eshkolot" "" "URL:Eshkolot"
  WriteRegStr HKCU "Software\Classes\eshkolot" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\eshkolot\DefaultIcon" "" '"$INSTDIR\${MAINBINARYNAME}.exe",0'
  WriteRegStr HKCU "Software\Classes\eshkolot\shell\open\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  nsExec::Exec '"$SYSDIR\ie4uinit.exe" -show'
  ; the date in the taskbar was on: it starts with Windows from the new file, and again now
  ReadRegStr $R7 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "EshkolotHebrewDate"
  ${If} $R7 != ""
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "EshkolotHebrewDate" '"$INSTDIR\${MAINBINARYNAME}.exe" --tray'
    Exec '"$INSTDIR\${MAINBINARYNAME}.exe" --tray'
  ${EndIf}
  Delete "$APPDATA\org.aholeikedem.search\ai\updating"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro OK_CLOSE_DATE
  ; the program leaves the list of the AI program it was connected to (okcore's ai/install.rs), while its file is here
  ${If} $UpdateMode <> 1
    nsExec::Exec '"$INSTDIR\${MAINBINARYNAME}.exe" --ai-remove'
    ; nothing is left for a running bridge to ask, and its file would keep the folder from being deleted
    ; (an installer run by hand over a copy, with "uninstall first" chosen, comes here too: nothing tells it apart, so
    ; the AI program reports one disconnection then; the program's own update never runs the uninstaller)
    !insertmacro OK_BRIDGE_CLOSE
  ${Else}
    !insertmacro OK_BRIDGE_ASIDE
  ${EndIf}
!macroend

; the uninstaller removes the Start menu entry made above (not on an update)
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    Delete "$SMPROGRAMS\אשכולות - Eshkolot.lnk"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "EshkolotHebrewDate"
    DeleteRegKey HKCU "Software\Classes\eshkolot"
    ; Windows' own clock, when the date stood in its place (src-tauri/src/win_clock.rs): its switch as it was (2 = never touched)
    ClearErrors
    ReadRegDWORD $R7 HKCU "Software\org.aholeikedem.search" "WindowsClockBefore"
    ${IfNot} ${Errors}
      ${If} $R7 = 2
        DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced" "ShowSystrayDateTimeValueName"
      ${Else}
        WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced" "ShowSystrayDateTimeValueName" $R7
      ${EndIf}
      DeleteRegValue HKCU "Software\org.aholeikedem.search" "WindowsClockBefore"
    ${EndIf}
    ; the clock made wider for the text over it (win_clock.rs space_reserve): the long time format and the seconds as they were
    ClearErrors
    ReadRegStr $R7 HKCU "Software\org.aholeikedem.search" "ClockFormatBefore"
    ${IfNot} ${Errors}
      ; only while the format still ends with our fillers ('⠀⠀'): one the user set himself meanwhile is not written over
      ReadRegStr $R6 HKCU "Control Panel\International" "sTimeFormat"
      StrCpy $R6 $R6 1 -2
      ${If} $R6 == "${U+2800}"
        WriteRegStr HKCU "Control Panel\International" "sTimeFormat" "$R7"
      ${EndIf}
      DeleteRegValue HKCU "Software\org.aholeikedem.search" "ClockFormatBefore"
    ${EndIf}
    ClearErrors
    ReadRegDWORD $R7 HKCU "Software\org.aholeikedem.search" "ClockSecondsBefore"
    ${IfNot} ${Errors}
      ${If} $R7 = 2
        DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced" "ShowSecondsInSystemClock"
      ${Else}
        WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced" "ShowSecondsInSystemClock" $R7
      ${EndIf}
      DeleteRegValue HKCU "Software\org.aholeikedem.search" "ClockSecondsBefore"
    ${EndIf}
  ${EndIf}
!macroend
