/* 86-pack-files.js – a library file opened by a double click (the owner's wish, Dec 2026).
   The library files the user sees have one extension (app.json → packExt, ".eshkolot"), a whole library and an
   update alike; the installer tells Windows to open them with the program (tauri.conf.json → bundle.fileAssociations).
   The program, started with the file's path, keeps it (main.rs → OpenFile); a running copy gets it too
   (tray.rs → second_start, which calls window.packFileArg). The window takes it here, once the library is open or
   the welcome screen waits, and hands it to the places screen's own import (pksAddFile, 43-pack-setup.js), which
   imports a library and applies an update to the library it was made from. */
async function packFileArg(){
  if (!DESK.T) return;
  let p = null;
  try { p = await DESK.T.invoke('open_file_arg'); } catch(e) { return; }
  if (!p) return;
  for (let i = 0; i < 600 && !(LIB.ready || document.getElementById('pkAddFile')); i++) await new Promise(r => setTimeout(r, 200));
  if (typeof window.pksAddFile !== 'function') { toast('את קובץ הספרייה מוסיפים בהגדרות ← ספרייה ← קובץ ספרייה', 8000); return; }
  toast('קובץ ספרייה: ' + String(p).split(/[\\/]/).pop(), 4000);
  await window.pksAddFile(p);
}
window.packFileArg = packFileArg;
// a desk in another window (?ws=) leaves the file to the main window
if (DESK.T && !/[?&](ws|split)=/.test(location.search)) setTimeout(packFileArg, 300);
