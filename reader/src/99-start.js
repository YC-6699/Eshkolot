
/* everything is defined: the program starts */
// the user's data is made one with the engine's copy first (98-user-store.js)
// (the split view's pane leaves that to the window, 57-split-view.ts)
(WIN.split ? Promise.resolve() : USTORE.sync()).then(start);
