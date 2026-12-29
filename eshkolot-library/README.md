# The library אשכולות's own texts

Texts that the library "אשכולות" carries in place of the source's, kept as corrections (okcore `fixes.rs`) of
Otzaria's books, so each keeps Otzaria's work id and line division and every link stays. `library.yml` applies
`fixes/` to the pack `eshkolot` after it is made (`packtool subset … --like <work>`); a text that no longer fits
Otzaria's book is taken out of the pack, never left as Otzaria's text. They go into the pack only once the program's
release named latest holds the commit that brought `fixes/` in (an older program has no display for their markup, and its
lesson tool would take this text), and only then are they part of the pack's source version.

- `fixes/berakhot.json` – the Bavli of אשכולות, tractate Berakhot (Dec 2026): Vilna's text (Wikisource), niqqud,
  punctuation and paragraphs, abbreviations written out and the censors' changes given back. The markup
  (`span.es-*`) is read by `reader/src/85-eshkolot-shas.ts` and the styles in `reader/shell.html`; the engine
  resolves its quoted verses (`span.es-vs[data-r]`) with the book's references (`refs.rs`).

- `fixes/<tractate>.json` – the other 36 tractates, made the same way (Dec 2026) by a pipeline of rules learned from
  Berakhot: niqqud from Dicta's vocalized Bavli (CC BY-SA), checked against two other editions (a word
  is changed only where both agree against it), abbreviations written out only where sure, the censors' words given
  back where the manuscripts of the Friedberg synopsis read otherwise, and punctuation and paragraphs by a model trained
  on Berakhot as the owner corrected it. Every line strips back, letter for letter, to Wikisource's.

`library.yml` takes into the pack every tractate that has a file here (`--like` with each file's `work`).
Made with `packtool fix-make <otzaria pack> 'otzaria:תלמוד בבלי/סדר זרעים/ברכות' <corrected.txt> <note>`.

- `books/<bach|gra>-<tractate>.json` – books of our own (okcore `ownbooks.rs`, `packtool books`): הגהות הב"ח and הגהות הגר"א
  on the Bavli as printed on the daf, typed letter by letter from the page (Dec 2026), the words the glossator changes in
  bold. Each gloss is linked to its line, its letter stands before the very word it speaks of in the Gemara (`fixes/`), and in
  Otzaria's Rashi and Tosafot (corrections on the branch `library`), and the word anchors (`span.es-an`, `b` / `a`) name it by
  its line in the book: so a change of a book's lines must be made together with the anchors in `fixes/`.
