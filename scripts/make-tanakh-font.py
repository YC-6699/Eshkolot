"""Build Tanakh Eshkolot, the program's font for text with teamim: Keter YG (Yoram Gnat, GPL v2 with the font
exception) with two added marks, drawn here from Keter YG's own dots:
  ss01: sheva -> shevana (two square dots), for sheva na
  ss02: dagesh (also inside the letters made with a dagesh) -> square dot, for dagesh chazak
Without them it draws exactly as Keter YG, so it serves every text with teamim;
the window turns them on only on span.sn / span.dh (the Tanakh of the eshkolot pack).
The original Keter YG files are kept, not shipped, in fonts-src/keter-yg.
"Keter YG" is a Reserved Font Name, so the result has a name of its own.
Run: python3 scripts/make-tanakh-font.py   (needs: pip install fonttools)
"""
import sys
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import otTables as ot
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib.tables._g_l_y_f import Glyph
import copy

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "fonts-src" / "keter-yg"
FONTS = ROOT / "ui" / "public" / "fonts"
FAMILY = "Tanakh Eshkolot"
SQUARE = {"sheva": 1.35, "dagesh": 1.3}  # a square's side = the dot's size × this
GAP = 0.45  # the space between the two squares of sheva na, × a square's side


def squares(font, name):
    """The glyph's dots (one contour each) as squares a little larger than them;
    the lower square of two moves down, so they never touch."""
    gs = font.getGlyphSet()
    rec = DecomposingRecordingPen(gs)
    gs[name].draw(rec)
    dots, pts = [], []
    for op, args in rec.value:
        pts += [p for p in args if p]
        if op in ("closePath", "endPath") and pts:
            xs = [p[0] for p in pts]
            ys = [p[1] for p in pts]
            size = max(max(xs) - min(xs), max(ys) - min(ys))
            dots.append([(min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2, size * SQUARE[name] / 2])
            pts = []
    dots.sort(key=lambda d: -d[1])  # from the top
    for a, b in zip(dots, dots[1:]):
        need = a[2] + b[2] + GAP * 2 * max(a[2], b[2])
        if a[1] - b[1] < need:
            b[1] = a[1] - need
    pen = TTGlyphPen(None)
    for cx, cy, h in dots:
        cx, cy, h = round(cx), round(cy), round(h)
        # clockwise: counter-clockwise is a hole in TrueType
        pen.moveTo((cx - h, cy - h))
        pen.lineTo((cx - h, cy + h))
        pen.lineTo((cx + h, cy + h))
        pen.lineTo((cx + h, cy - h))
        pen.closePath()
    return pen.glyph()


def build(src, dst, style):
    f = TTFont(src, recalcTimestamp=False)
    glyf, hmtx = f["glyf"], f["hmtx"]
    order = list(f.getGlyphOrder())
    new = {}  # new glyph -> the glyph it stands for
    ss01, ss02 = {}, {}

    def add(name, glyph, like):
        order.append(name)
        glyf.glyphs[name] = glyph
        hmtx.metrics[name] = hmtx.metrics[like]
        new[name] = like

    add("shevana", squares(f, "sheva"), "sheva")
    ss01["sheva"] = "shevana"
    add("dageshhazaq", squares(f, "dagesh"), "dagesh")
    ss02["dagesh"] = "dageshhazaq"
    for n in list(f.getGlyphOrder()):
        g = glyf[n]
        if g.isComposite() and any(c.glyphName == "dagesh" for c in g.components):
            h = copy.deepcopy(g)
            for c in h.components:
                if c.glyphName == "dagesh":
                    c.glyphName = "dageshhazaq"
            add(n + ".hazaq", h, n)
            ss02[n] = n + ".hazaq"
    f.setGlyphOrder(order)
    glyf.glyphOrder = order
    if "post" in f and hasattr(f["post"], "extraNames"):
        f["post"].extraNames = []
        f["post"].mapping = {}
    gid = {n: i for i, n in enumerate(order)}
    news = sorted(new, key=gid.get)  # appended in id order: coverages stay sorted

    # GDEF: same classes as the glyph each stands for
    gdef = f["GDEF"].table
    for cd in (gdef.GlyphClassDef, gdef.MarkAttachClassDef):
        if cd:
            for n in news:
                if new[n] in cd.classDefs:
                    cd.classDefs[n] = cd.classDefs[new[n]]
    if getattr(gdef, "MarkGlyphSetsDef", None):
        for cov in gdef.MarkGlyphSetsDef.Coverage:
            grow(cov, news, new)

    # GPOS: every place that names the old glyph names the new one alike
    for lk in f["GPOS"].table.LookupList.Lookup:
        for st in lk.SubTable:
            gpos_clone(st, lk.LookupType, news, new)

    # GSUB: ss01 / ss02, last, after the letters were composed
    gsub = f["GSUB"].table
    for tag, mapping in (("ss01", ss01), ("ss02", ss02)):
        lk = ot.Lookup()
        lk.LookupType, lk.LookupFlag = 1, 0
        st = ot.SingleSubst()
        st.mapping = mapping
        lk.SubTable = [st]
        lk.SubTableCount = 1
        gsub.LookupList.Lookup.append(lk)
        li = len(gsub.LookupList.Lookup) - 1
        fr = ot.FeatureRecord()
        fr.FeatureTag = tag
        fr.Feature = ot.Feature()
        fr.Feature.FeatureParams = None
        fr.Feature.LookupListIndex = [li]
        fr.Feature.LookupCount = 1
        recs = gsub.FeatureList.FeatureRecord
        at = sum(1 for r in recs if r.FeatureTag <= tag)
        recs.insert(at, fr)
        gsub.FeatureList.FeatureCount = len(recs)
        for sr in gsub.ScriptList.ScriptRecord:
            systems = [sr.Script.DefaultLangSys] + [r.LangSys for r in sr.Script.LangSysRecord]
            for ls in systems:
                if ls is None:
                    continue
                ls.FeatureIndex = [i + 1 if i >= at else i for i in ls.FeatureIndex] + [at]
                ls.FeatureIndex.sort()
                ls.FeatureCount = len(ls.FeatureIndex)
                if ls.ReqFeatureIndex != 0xFFFF and ls.ReqFeatureIndex >= at:
                    ls.ReqFeatureIndex += 1

    # the name: Keter YG is a Reserved Font Name
    name = f["name"]
    ps = FAMILY.replace(" ", "") + "-" + style
    for rec in list(name.names):
        if rec.nameID in (1, 16):
            rec.string = FAMILY
        elif rec.nameID in (4,):
            rec.string = FAMILY + ("" if style == "Medium" else " " + style)
        elif rec.nameID == 3:
            rec.string = ps + "; Keter YG with sheva na and dagesh chazak marks"
        elif rec.nameID == 6:
            rec.string = ps
    note = ("Modified by Eshkolot (Machon Ohalei Kedem), 2026, from Keter YG by Yoram Gnat: "
            "added square sheva na and dagesh chazak marks (features ss01, ss02). "
            "Licensed under the GNU General Public License version 2, with the font exception "
            "of the original. Not the original Keter YG.")
    name.setName(note, 10, 3, 1, 0x409)
    f["head"].checkSumAdjustment = 0
    f.save(dst)
    print(dst, len(news), "glyphs added")


def grow(cov, news, new):
    if cov is None:
        return
    s = set(cov.glyphs)
    for n in news:
        if new[n] in s and n not in s:
            cov.glyphs.append(n)
            s.add(n)


def grow_list(cov, arr, news, new):
    """A coverage and the list that goes with it, entry for entry."""
    idx = {g: i for i, g in enumerate(cov.glyphs)}
    for n in news:
        if new[n] in idx and n not in idx:
            cov.glyphs.append(n)
            arr.append(copy.deepcopy(arr[idx[new[n]]]))
            idx[n] = len(cov.glyphs) - 1


def grow_classes(cd, news, new):
    if cd is None:
        return
    for n in news:
        if new[n] in cd.classDefs:
            cd.classDefs[n] = cd.classDefs[new[n]]


def gpos_clone(st, t, news, new):
    if t == 1:
        if st.Format == 1:
            grow(st.Coverage, news, new)
        else:
            grow_list(st.Coverage, st.Value, news, new)
            st.ValueCount = len(st.Value)
    elif t == 2:
        if st.Format == 1:
            grow_list(st.Coverage, st.PairSet, news, new)
            st.PairSetCount = len(st.PairSet)
            for ps in st.PairSet:
                idx = {r.SecondGlyph: r for r in ps.PairValueRecord}
                for n in news:
                    if new[n] in idx:
                        r = copy.deepcopy(idx[new[n]])
                        r.SecondGlyph = n
                        ps.PairValueRecord.append(r)
                ps.PairValueCount = len(ps.PairValueRecord)
        else:
            grow(st.Coverage, news, new)
            grow_classes(st.ClassDef1, news, new)
            grow_classes(st.ClassDef2, news, new)
    elif t == 4:
        grow_list(st.MarkCoverage, st.MarkArray.MarkRecord, news, new)
        st.MarkArray.MarkCount = len(st.MarkArray.MarkRecord)
        grow_list(st.BaseCoverage, st.BaseArray.BaseRecord, news, new)
        st.BaseArray.BaseCount = len(st.BaseArray.BaseRecord)
    elif t == 6:
        grow_list(st.Mark1Coverage, st.Mark1Array.MarkRecord, news, new)
        st.Mark1Array.MarkCount = len(st.Mark1Array.MarkRecord)
        grow_list(st.Mark2Coverage, st.Mark2Array.Mark2Record, news, new)
        st.Mark2Array.Mark2Count = len(st.Mark2Array.Mark2Record)
    elif t == 8:
        if st.Format == 3:
            for cov in st.BacktrackCoverage + st.InputCoverage + st.LookAheadCoverage:
                grow(cov, news, new)
        elif st.Format == 2:
            grow(st.Coverage, news, new)
            for cd in (st.BacktrackClassDef, st.InputClassDef, st.LookAheadClassDef):
                grow_classes(cd, news, new)
        else:
            touched = set(st.Coverage.glyphs) & {new[n] for n in news}
            if touched:
                sys.exit("GPOS chain format 1 names " + ", ".join(sorted(touched)) + ": not handled")
    else:
        sys.exit(f"GPOS lookup type {t}: not handled")


if __name__ == "__main__":
    for style in ("Medium", "Bold"):
        build(SRC / f"KeterYG-{style}.ttf", FONTS / f"TanakhEshkolot-{style}.ttf", style)
