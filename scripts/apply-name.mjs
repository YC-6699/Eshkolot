// The program's name lives in ONE place: app.json at the top of the repository.
// Everything else takes it from there:
//   - the reader and the search window: the text @@APP_NAME@@ / @@APP_SITE@@ in their sources is filled in when they are built
//   - the desktop program (src-tauri/build.rs) reads app.json when it is compiled
//   - this script writes the name into src-tauri/tauri.conf.json (installer name, window title, publisher),
//     and writes src-tauri/windows/installer-hooks.nsh: the installer removes a copy installed under one of
//     the former names ("formerNamesEn"), so a change of name reaches users as an ordinary update
// Run after changing app.json:   node scripts/apply-name.mjs      (the build workflows run it too)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

export function appInfo() {
  const a = JSON.parse(readFileSync(join(root, 'app.json'), 'utf8'));
  for (const k of ['name', 'nameEn', 'site']) if (!a[k] || typeof a[k] !== 'string') throw new Error(`app.json: "${k}" is missing`);
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(a.nameEn)) throw new Error('app.json: "nameEn" may hold only English letters, digits, spaces, dots and hyphens (Windows uses it for the installation folder)');
  // the name of the installer file: lower case, hyphens
  a.formerNamesEn = (a.formerNamesEn || []).filter(n => n !== a.nameEn);
  for (const n of a.formerNamesEn) if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/.test(n)) throw new Error('app.json: a former name may hold only English letters, digits, spaces, dots and hyphens: ' + n);
  a.slug = a.nameEn.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  // the program's file is <slug>.exe; the files it had before (formerBinaries) are replaced by it on update
  a.formerBinaries = (a.formerBinaries || []).filter(n => n.toLowerCase() !== a.slug + '.exe');
  for (const n of a.formerBinaries) if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.exe$/.test(n)) throw new Error('app.json: a former program file must be a plain name ending in .exe: ' + n);
  return a;
}
/** fills the name into a text of the user interface */
export function fillName(text, a = appInfo()) {
  return text.split('@@APP_MAKER_EN@@').join(a.makerEn || a.nameEn).split('@@APP_MAKER@@').join(a.maker || a.name).split('@@APP_NAME_EN@@').join(a.nameEn).split('@@APP_NAME@@').join(a.name).split('@@APP_SITE_SHORT@@').join(a.site.replace(/^https?:\/\//, '').replace(/\/$/, '')).split('@@APP_SITE@@').join(a.site).split('@@APP_MAIL@@').join(a.mail || '');
}

/** the name of the Start menu shortcut: both names, so that Windows search finds either */
export function startMenuName(a) {
  return (a.name && a.name !== a.nameEn ? `${a.name} - ${a.nameEn}` : a.nameEn).replace(/["$`\\/:*?<>|]/g, '');
}

/** NSIS steps run by the installer after it has installed the program (Tauri's NSIS_HOOK_POSTINSTALL).
 *  A copy installed under a former English name is another program for Windows (its own folder, shortcuts and
 *  entry in "Apps"). Its own uninstaller is run silently; the user's settings and index are kept, because they
 *  live under the identifier, which never changes. */
// the value of HKCU\\…\\Run that starts the date helper (src-tauri/src/tray.rs → AUTORUN)
const AUTORUN = 'EshkolotHebrewDate';
function installerHooks(a, ident) {
  const q = s => s.replace(/["$`\\]/g, '');
  const sc = startMenuName(a);
  const scheme = (a.linkScheme || 'eshkolot').toLowerCase().replace(/[^a-z0-9+.-]/g, '');
  const D = '$'; // NSIS variables start with $, which is special in these JS templates
  const one = n => `
  ; ---- "${q(n)}"
  ; (installations for the current user, as this installer makes; one for all users would need administrator rights)
  ReadRegStr ${D}R0 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\${q(n)}" "InstallLocation"
  ${D}{If} ${D}R0 != ""
    ; it had a shortcut on the desktop: the new name gets one too
    ${D}{If} ${D}{FileExists} "${D}DESKTOP\\${q(n)}.lnk"
      StrCpy ${D}R6 1
    ${D}{EndIf}
    !insertmacro OK_REMOVE_FORMER "${D}R0" "${q(n)}"
  ${D}{EndIf}`;
  // shortcuts (desktop, Start menu, pinned to the taskbar or to Start) that open a file which is no longer there
  const retarget = b => `
  !insertmacro OK_RETARGET "${D}INSTDIR\\${b}"`;
  const fb = a.formerBinaries;
  // a copy under a former name kept its file in its own folder ($R2 of OK_REMOVE_FORMER)
  const retargetFormer = fb.map(b => `
    !insertmacro OK_RETARGET "${D}R2\\${b}"`).join('');
  return `; Written by scripts/apply-name.mjs from app.json – do not edit by hand.
; After installing: remove a copy of the program that was installed under a former name.

; Every shortcut in the places a user keeps them whose target is OLD is pointed at the program's file instead.
; Tauri itself moves only the shortcuts it made (by the product name); this covers our Start menu entry,
; shortcuts the user made, and pins on the taskbar and on Start (Windows keeps those as .lnk files too).
!macro OK_RETARGET_DIR DIR OLD
  FindFirst ${D}R4 ${D}R5 "${D}{DIR}\\*.lnk"
  ${D}{DoWhile} ${D}R5 != ""
    !insertmacro IsShortcutTarget "${D}{DIR}\\${D}R5" "${D}{OLD}"
    Pop ${D}R3
    ${D}{If} ${D}R3 = 1
      !insertmacro SetShortcutTarget "${D}{DIR}\\${D}R5" "${D}INSTDIR\\${D}{MAINBINARYNAME}.exe"
      DetailPrint "קיצור הדרך ${D}R5 מפנה עכשיו אל ${D}{MAINBINARYNAME}.exe"
    ${D}{EndIf}
    FindNext ${D}R4 ${D}R5
  ${D}{Loop}
  FindClose ${D}R4
!macroend
!macro OK_RETARGET OLD
  !insertmacro OK_RETARGET_DIR "${D}DESKTOP" "${D}{OLD}"
  !insertmacro OK_RETARGET_DIR "${D}SMPROGRAMS" "${D}{OLD}"
  !insertmacro OK_RETARGET_DIR "${D}APPDATA\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\TaskBar" "${D}{OLD}"
  !insertmacro OK_RETARGET_DIR "${D}APPDATA\\Microsoft\\Internet Explorer\\Quick Launch\\User Pinned\\StartMenu" "${D}{OLD}"
!macroend

!macro OK_REMOVE_FORMER DIR NAME
  ; the location is written with quotes in the registry
  StrCpy ${D}R1 ${D}{DIR} 1
  ${D}{If} ${D}R1 == '"'
    StrCpy ${D}R2 ${D}{DIR} -1 1
  ${D}{Else}
    StrCpy ${D}R2 ${D}{DIR}
  ${D}{EndIf}
  ; never the folder that was just installed
  ${D}{If} ${D}R2 != ${D}INSTDIR
  ${D}{AndIf} ${D}{FileExists} "${D}R2\\uninstall.exe"
    DetailPrint "מסיר את העותק שהותקן בשם ${D}{NAME}: ${D}R2"
    ; silent, and waits until it is done (_?= keeps the uninstaller in place); the settings are kept
    ExecWait '"${D}R2\\uninstall.exe" /S _?=${D}R2'
    Delete "${D}R2\\uninstall.exe"
    RMDir "${D}R2"
    ; its shortcuts and pins opened the file in that folder${retargetFormer}
  ${D}{EndIf}
!macroend

; The Hebrew date in the taskbar (src-tauri/src/tray.rs): the program's own file runs as a small helper (--tray)
; that starts with Windows. It is closed before the program's file is replaced or removed (it keeps its process
; number in the program's data folder; only that process, and only when it is this program's file), and started
; again after an update.
!macro OK_CLOSE_DATE
  ClearErrors
  FileOpen ${D}R7 "${D}APPDATA\\${ident}\\calendar\\tray.pid" r
  ${D}{IfNot} ${D}{Errors}
    FileRead ${D}R7 ${D}R8
    FileClose ${D}R7
    ${D}{If} ${D}R8 != ""
      nsExec::Exec 'taskkill /F /FI "PID eq ${D}R8" /FI "IMAGENAME eq ${D}{MAINBINARYNAME}.exe"'
      Sleep 400
    ${D}{EndIf}
  ${D}{EndIf}
!macroend

; The bridge of the user's AI program (src-tauri/src/bin/ai-bridge.rs) may be running, and closing it would show the
; user an error there. Windows lets a running file be renamed, so it is moved aside and goes on; what was moved
; aside before and is not running any more is deleted. One that could not be moved (another program holds the file)
; is closed, or the new file could not take its place.
!macro OK_BRIDGE_CLOSE
  nsExec::Exec 'taskkill /F /IM ai-bridge.exe'
  Sleep 400
  Delete "${D}INSTDIR\\ai-bridge-*.old"
!macroend
!macro OK_BRIDGE_ASIDE
  Delete "${D}INSTDIR\\ai-bridge-*.old"
  ${D}{If} ${D}{FileExists} "${D}INSTDIR\\ai-bridge.exe"
    System::Call 'kernel32::GetTickCount() i .R7'
    Rename "${D}INSTDIR\\ai-bridge.exe" "${D}INSTDIR\\ai-bridge-${D}R7.old"
    Delete "${D}INSTDIR\\ai-bridge-*.old"
    ${D}{If} ${D}{FileExists} "${D}INSTDIR\\ai-bridge.exe"
      !insertmacro OK_BRIDGE_CLOSE
    ${D}{EndIf}
  ${D}{EndIf}
!macroend

; Before installing: a program file of a former name (the same folder, an update) may still be open.
; Tauri checks only the new file, so the old one is closed here in the same way (asked, or closed by itself
; in an update), else Tauri could not delete it.
!macro NSIS_HOOK_PREINSTALL
  !insertmacro OK_CLOSE_DATE
  !insertmacro OK_BRIDGE_ASIDE
  ; while this file is there the bridge starts no program (okcore's ai/mod.rs, updating)
  ${D}{If} ${D}{FileExists} "${D}APPDATA\\${ident}\\ai\\*.*"
    FileOpen ${D}R7 "${D}APPDATA\\${ident}\\ai\\updating" w
    FileClose ${D}R7
  ${D}{EndIf}${fb.map(b => `
  !insertmacro CheckIfAppIsRunning "${D}INSTDIR\\${b}" "${D}{PRODUCTNAME}"`).join('')}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  StrCpy ${D}R6 0${a.formerNamesEn.map(one).join('')}
  ; the program's file had another name (Tauri deleted it): shortcuts and pins that opened it open the new one${fb.map(b => `
  Delete "${D}INSTDIR\\${b}"`).join('')}${fb.map(retarget).join('')}
  ; the Start menu entry holds the Hebrew and the English name, so that a search in Windows finds the
  ; program in either language (Windows searches the names of the Start menu's shortcuts)
  ${D}{If} ${D}{FileExists} "${D}SMPROGRAMS\\${D}{PRODUCTNAME}.lnk"
    Delete "${D}SMPROGRAMS\\${sc}.lnk"
    Rename "${D}SMPROGRAMS\\${D}{PRODUCTNAME}.lnk" "${D}SMPROGRAMS\\${sc}.lnk"
  ${D}{EndIf}
  ; an update, or a copy under a former name that was just replaced, makes no shortcut by itself
  ${D}{IfNot} ${D}{FileExists} "${D}SMPROGRAMS\\${sc}.lnk"
    CreateShortcut "${D}SMPROGRAMS\\${sc}.lnk" "${D}INSTDIR\\${D}{MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "${D}SMPROGRAMS\\${sc}.lnk"
  ${D}{EndIf}
  ${D}{If} ${D}R6 = 1
  ${D}{AndIfNot} ${D}{FileExists} "${D}DESKTOP\\${D}{PRODUCTNAME}.lnk"
    CreateShortcut "${D}DESKTOP\\${D}{PRODUCTNAME}.lnk" "${D}INSTDIR\\${D}{MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "${D}DESKTOP\\${D}{PRODUCTNAME}.lnk"
  ${D}{EndIf}
  ; a new icon: Windows keeps the old picture of a shortcut pinned to the taskbar in its icon cache,
  ; so it is told that icons changed and asked to read them again
  ; links to a book (${scheme}://…, 87-book-links.ts) open the program; it writes the same at every start
  WriteRegStr HKCU "Software\\Classes\\${scheme}" "" "URL:${q(a.nameEn)}"
  WriteRegStr HKCU "Software\\Classes\\${scheme}" "URL Protocol" ""
  WriteRegStr HKCU "Software\\Classes\\${scheme}\\DefaultIcon" "" '"${D}INSTDIR\\${D}{MAINBINARYNAME}.exe",0'
  WriteRegStr HKCU "Software\\Classes\\${scheme}\\shell\\open\\command" "" '"${D}INSTDIR\\${D}{MAINBINARYNAME}.exe" "%1"'
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
  nsExec::Exec '"${D}SYSDIR\\ie4uinit.exe" -show'
  ; the date in the taskbar was on: it starts with Windows from the new file, and again now
  ReadRegStr ${D}R7 HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "${AUTORUN}"
  ${D}{If} ${D}R7 != ""
    WriteRegStr HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "${AUTORUN}" '"${D}INSTDIR\\${D}{MAINBINARYNAME}.exe" --tray'
    Exec '"${D}INSTDIR\\${D}{MAINBINARYNAME}.exe" --tray'
  ${D}{EndIf}
  Delete "${D}APPDATA\\${ident}\\ai\\updating"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro OK_CLOSE_DATE
  ; the program leaves the list of the AI program it was connected to (okcore's ai/install.rs), while its file is here
  ${D}{If} ${D}UpdateMode <> 1
    nsExec::Exec '"${D}INSTDIR\\${D}{MAINBINARYNAME}.exe" --ai-remove'
    ; nothing is left for a running bridge to ask, and its file would keep the folder from being deleted
    ; (an installer run by hand over a copy, with "uninstall first" chosen, comes here too: nothing tells it apart, so
    ; the AI program reports one disconnection then; the program's own update never runs the uninstaller)
    !insertmacro OK_BRIDGE_CLOSE
  ${D}{Else}
    !insertmacro OK_BRIDGE_ASIDE
  ${D}{EndIf}
!macroend

; the uninstaller removes the Start menu entry made above (not on an update)
!macro NSIS_HOOK_POSTUNINSTALL
  ${D}{If} ${D}UpdateMode <> 1
    Delete "${D}SMPROGRAMS\\${sc}.lnk"
    DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Run" "${AUTORUN}"
    DeleteRegKey HKCU "Software\\Classes\\${scheme}"
    ; Windows' own clock, when the date stood in its place (src-tauri/src/win_clock.rs): its switch as it was (2 = never touched)
    ClearErrors
    ReadRegDWORD ${D}R7 HKCU "Software\\${ident}" "WindowsClockBefore"
    ${D}{IfNot} ${D}{Errors}
      ${D}{If} ${D}R7 = 2
        DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced" "ShowSystrayDateTimeValueName"
      ${D}{Else}
        WriteRegDWORD HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced" "ShowSystrayDateTimeValueName" ${D}R7
      ${D}{EndIf}
      DeleteRegValue HKCU "Software\\${ident}" "WindowsClockBefore"
    ${D}{EndIf}
    ; the clock made wider for the text over it (win_clock.rs space_reserve): the long time format and the seconds as they were
    ClearErrors
    ReadRegStr ${D}R7 HKCU "Software\\${ident}" "ClockFormatBefore"
    ${D}{IfNot} ${D}{Errors}
      ; only while the format still ends with our fillers ('⠀⠀'): one the user set himself meanwhile is not written over
      ReadRegStr ${D}R6 HKCU "Control Panel\\International" "sTimeFormat"
      StrCpy ${D}R6 ${D}R6 1 -2
      ${D}{If} ${D}R6 == "${D}{U+2800}"
        WriteRegStr HKCU "Control Panel\\International" "sTimeFormat" "${D}R7"
      ${D}{EndIf}
      DeleteRegValue HKCU "Software\\${ident}" "ClockFormatBefore"
    ${D}{EndIf}
    ClearErrors
    ReadRegDWORD ${D}R7 HKCU "Software\\${ident}" "ClockSecondsBefore"
    ${D}{IfNot} ${D}{Errors}
      ${D}{If} ${D}R7 = 2
        DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced" "ShowSecondsInSystemClock"
      ${D}{Else}
        WriteRegDWORD HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced" "ShowSecondsInSystemClock" ${D}R7
      ${D}{EndIf}
      DeleteRegValue HKCU "Software\\${ident}" "ClockSecondsBefore"
    ${D}{EndIf}
  ${D}{EndIf}
!macroend
`;
}

/** The installer's own texts in Hebrew (Tauri's NSIS installer, `languages: ["Hebrew"]` with this file as its
 *  `customLanguageFiles.Hebrew`). Included right after NSIS's own Hebrew language (right to left), so that:
 *  - the windows show the Hebrew name (`Name`: the title "התקנת אשכולות", every $(^NameDA) of the pages); the
 *    product name itself (the English one) still names the installation folder and the entry in "Apps";
 *  - the line at the bottom of the window (`BrandingText`, by default the copyright) is the program's name;
 *  - Tauri's own messages (another version installed, the program is running, WebView2…) are in plain Hebrew;
 *  - the texts of NSIS's pages that the installer shows are said again in one voice (plural, like
 *    "ברוכים הבאים"), without the mistakes of the stock translation.
 *  makensis warns that Name and these strings are "specified multiple times": the later one is the one used. */
function installerHebrew(a) {
  const N = a.name.replace(/["$`\\]/g, '');
  const L = '${LANG_HEBREW}';
  const D = '$';
  const nl = `${D}\\r${D}\\n`;
  const t = {
    // Tauri's messages
    addOrReinstall: 'הוספה או התקנה מחדש',
    alreadyInstalled: 'כבר מותקן',
    alreadyInstalledLong: `${N} בגרסה ${D}{VERSION} כבר מותקנת במחשב. בחרו מה לעשות ולחצו על "הבא".`,
    appRunning: `${N} פתוחה כעת. סגרו אותה ונסו שוב.`,
    noPermissionToCloseApp: `אין הרשאה לסגור את ${N}. סגרו אותה בעצמכם ונסו שוב.`,
    appRunningOkKill: `${N} פתוחה כעת.${D}\\nלחצו על "אישור" כדי לסגור אותה.`,
    chooseMaintenanceOption: 'בחרו את הפעולה הרצויה.',
    chooseHowToInstall: `בחרו כיצד להתקין את ${N}.`,
    createDesktop: 'יצירת קיצור דרך בשולחן העבודה',
    dontUninstall: 'לא להסיר',
    dontUninstallDowngrade: 'לא להסיר (אי אפשר להתקין גרסה ישנה יותר בלי להסיר קודם את הנוכחית)',
    failedToKillApp: `לא ניתן היה לסגור את ${N}. סגרו אותה בעצמכם ונסו שוב.`,
    installingWebview2: 'מתקין את WebView2...',
    newerVersionInstalled: `במחשב מותקנת גרסה חדשה יותר של ${N}. לא מומלץ להתקין גרסה ישנה יותר; אם בכל זאת רוצים בכך, מוטב להסיר קודם את הגרסה הנוכחית. בחרו מה לעשות ולחצו על "הבא".`,
    older: 'ישנה יותר',
    olderOrUnknownVersionInstalled: `במחשב מותקנת גרסה ${D}ExistingVersionKind של ${N}. מומלץ להסיר אותה לפני ההתקנה (ההגדרות והספרים שלכם נשמרים). בחרו מה לעשות ולחצו על "הבא".`,
    silentDowngrades: `אי אפשר להתקין גרסה ישנה יותר בהתקנה שקטה. הפעילו את ההתקנה בחלון הרגיל.${D}\\n`,
    unableToUninstall: 'ההסרה לא הצליחה.',
    uninstallApp: `הסרת ${N}`,
    uninstallBeforeInstalling: 'הסרת הגרסה הנוכחית לפני ההתקנה',
    unknown: 'שאינה ידועה',
    webview2AbortError: `התקנת WebView2 נכשלה, ו${N} אינה יכולה לפעול בלעדיו. הפעילו את ההתקנה שוב.`,
    webview2DownloadError: `שגיאה: הורדת WebView2 נכשלה (${D}Webview2DownloadResult)`,
    webview2DownloadSuccess: 'תוכנת ההתקנה של WebView2 הורדה',
    webview2Downloading: 'מוריד את תוכנת ההתקנה של WebView2...',
    webview2InstallError: `שגיאה: התקנת WebView2 נכשלה (קוד ${D}Webview2InstallExitCode)`,
    webview2InstallSuccess: 'WebView2 הותקן',
    deleteAppData: 'מחיקת ההגדרות ונתוני התוכנה',
    // NSIS's pages
    MUI_TEXT_WELCOME_INFO_TITLE: `ברוכים הבאים להתקנת ${N}`,
    MUI_TEXT_WELCOME_INFO_TEXT: `אשף זה יתקין את ${N} במחשב.${nl}${nl}מומלץ לסגור תוכנות אחרות לפני ההתקנה.${nl}${nl}${D}_CLICK`,
    MUI_TEXT_DIRECTORY_TITLE: 'מיקום ההתקנה',
    MUI_TEXT_DIRECTORY_SUBTITLE: `בחרו את התיקייה שבה תותקן ${N}.`,
    MUI_TEXT_INSTALLING_TITLE: 'מתקין',
    MUI_TEXT_INSTALLING_SUBTITLE: `נא להמתין עד שהתקנת ${N} תסתיים.`,
    MUI_TEXT_FINISH_TITLE: 'ההתקנה הסתיימה',
    MUI_TEXT_FINISH_SUBTITLE: 'ההתקנה הושלמה בהצלחה.',
    MUI_TEXT_ABORT_TITLE: 'ההתקנה בוטלה',
    MUI_TEXT_ABORT_SUBTITLE: 'ההתקנה לא הושלמה.',
    MUI_TEXT_FINISH_INFO_TITLE: `התקנת ${N} הסתיימה`,
    MUI_TEXT_FINISH_INFO_TEXT: `${N} הותקנה במחשב בהצלחה.${nl}${nl}לחצו על "סיום" כדי לסגור את האשף.`,
    MUI_TEXT_FINISH_INFO_REBOOT: `כדי לסיים את התקנת ${N} יש להפעיל מחדש את המחשב. להפעיל אותו מחדש עכשיו?`,
    MUI_TEXT_FINISH_REBOOTNOW: 'הפעלה מחדש עכשיו',
    MUI_TEXT_FINISH_REBOOTLATER: 'אפעיל מחדש מאוחר יותר',
    MUI_TEXT_FINISH_RUN: `&פתיחת ${N}`,
    MUI_BUTTONTEXT_FINISH: '&סיום',
    MUI_TEXT_ABORTWARNING: `לצאת מהתקנת ${N}?`,
    MUI_UNTEXT_CONFIRM_TITLE: `הסרת ${N}`,
    MUI_UNTEXT_CONFIRM_SUBTITLE: `הסרת ${N} מהמחשב.`,
    MUI_UNTEXT_UNINSTALLING_TITLE: 'מסיר',
    MUI_UNTEXT_UNINSTALLING_SUBTITLE: `נא להמתין עד שהסרת ${N} תסתיים.`,
    MUI_UNTEXT_FINISH_TITLE: 'ההסרה הסתיימה',
    MUI_UNTEXT_FINISH_SUBTITLE: 'ההסרה הושלמה בהצלחה.',
    MUI_UNTEXT_ABORT_TITLE: 'ההסרה בוטלה',
    MUI_UNTEXT_ABORT_SUBTITLE: 'ההסרה לא הושלמה.',
    MUI_UNTEXT_ABORTWARNING: `לצאת מהסרת ${N}?`,
    // NSIS's own buttons and lines
    '^ClickNext': 'לחצו על "הבא" כדי להמשיך.',
    '^ClickInstall': 'לחצו על "התקנה" כדי להתחיל.',
    '^ClickUninstall': 'לחצו על "הסרה" כדי להתחיל.',
    '^BackBtn': '< ה&קודם',
    '^NextBtn': 'ה&בא >',
    '^InstallBtn': '&התקנה',
    '^UninstallBtn': '&הסרה',
    '^CloseBtn': '&סגירה',
    '^BrowseBtn': '&עיון...',
    '^ShowDetailsBtn': 'הצגת &פרטים',
    '^Completed': 'הסתיים',
    '^DirText': `${N} תותקן בתיקייה שלהלן. כדי להתקין בתיקייה אחרת, לחצו על "עיון" ובחרו אותה. ${D}_CLICK`,
    '^DirBrowseText': `בחרו תיקייה להתקנת ${N}:`,
    '^UninstallingText': `${N} תוסר מהתיקייה שלהלן. ${D}_CLICK`,
    '^UninstallingSubText': 'מסיר מ:',
    '^SpaceAvailable': 'מקום פנוי: ',
    '^SpaceRequired': 'מקום נדרש: ',
    '^CreateFolder': 'יצירת תיקייה: ',
    '^CopyTo': 'העתקה אל ',
  };
  const q = s => s.replace(/"/g, `${D}\\"`);
  return `; Written by scripts/apply-name.mjs from app.json – do not edit by hand.
; The installer in Hebrew (tauri.conf.json → bundle.windows.nsis.customLanguageFiles.Hebrew).
Name "${N}"
BrandingText "${N}"
` + Object.entries(t).map(([k, v]) => `LangString ${k} ${L} "${q(v)}"`).join('\n') + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const a = appInfo();
  const p = join(root, 'src-tauri/tauri.conf.json');
  const c = JSON.parse(readFileSync(p, 'utf8'));
  c.productName = a.nameEn;
  c.mainBinaryName = a.slug;
  c.app.windows[0].title = a.name;
  c.bundle.publisher = a.makerEn || a.nameEn;
  c.bundle.copyright = a.makerEn || a.nameEn;
  c.bundle.shortDescription = `${a.nameEn} - Torah library reader and Hebrew full-text search`;
  c.bundle.windows.nsis.installerHooks = './windows/installer-hooks.nsh';
  // a library file (app.json → packExt) opens in the program with a double click: Windows starts it with the file's path
  // (main.rs → OpenFile; a running copy gets it through the single-instance plugin) and the window imports it
  const ext = (a.packExt || '').replace(/^\./, '');
  if (ext && !/^[a-z0-9]+$/.test(ext)) throw new Error('app.json: "packExt" may hold only lower-case English letters and digits');
  if (ext) c.bundle.fileAssociations = [{ ext: [ext], name: `${a.nameEn} Library`, description: `${a.nameEn} library`, role: 'Viewer' }];
  else delete c.bundle.fileAssociations;
  // the installer speaks Hebrew, right to left, with our own texts (installerHebrew above)
  c.bundle.windows.nsis.languages = ['Hebrew'];
  c.bundle.windows.nsis.customLanguageFiles = { Hebrew: './windows/hebrew.nsh' };
  writeFileSync(p, JSON.stringify(c, null, 2) + '\n');
  // with a byte order mark: NSIS reads the file as UTF-8 only so (the Hebrew name of the shortcut)
  writeFileSync(join(root, 'src-tauri/windows/installer-hooks.nsh'), '\ufeff' + installerHooks(a, c.identifier));
  // without a byte order mark: Tauri copies a language file and puts one in front itself (two would break it)
  writeFileSync(join(root, 'src-tauri/windows/hebrew.nsh'), installerHebrew(a));
  console.log(`name: ${a.name} / ${a.nameEn} (installer file: ${a.slug}_<version>_x64-setup.exe)`);
}
