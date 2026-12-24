/* משבצת (the owner's wish, Dec 24 2026): a program of his own for the household's money, entirely apart from this
   one and not installed with it. The settings' list of tools offers it for download (`download`, 70-tools.js);
   it is not in the menu of כלים and has no shortcut. */
const MISHBETSET_SITE = 'https://mishbetset.vercel.app/';
TOOLS.add({
  id: 'mishbetset', icon: 'wallet', name: 'משבצת',
  about: 'ניהול כספי הבית ומעשר כספים. תוכנה נפרדת, שאינה מותקנת עם התוכנה: הכפתור פותח את אתר ההורדה',
  download: MISHBETSET_SITE,
  open: () => okOpenUrl(MISHBETSET_SITE),
});
