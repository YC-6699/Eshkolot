//! The calendar against known calendars: `testdata.json` was made with pyluach (dates, portions, molad) and with
//! hebcal (@hebcal/core: festivals and the times of the day; @hebcal/learning: the cycles of learning).
use super::*;

fn fx() -> Value {
    serde_json::from_str(include_str!("testdata.json")).unwrap()
}
fn n(v: &Value) -> i64 {
    v.as_i64().unwrap()
}
fn opts(israel: bool) -> Opts {
    Opts { israel, ashkenaz: true, learn: vec![], events: vec![], hide: vec![], walled: false, plain_day: false }
}

#[test]
fn dates_both_ways() {
    for r in fx()["dates"].as_array().unwrap() {
        let rd = fixed_from_greg(n(&r[0]), n(&r[1]), n(&r[2]));
        assert_eq!(greg_from_fixed(rd), (n(&r[0]), n(&r[1]), n(&r[2])));
        assert_eq!(hebrew_from_fixed(rd), (n(&r[3]), n(&r[4]), n(&r[5])), "{r}");
        assert_eq!(fixed_from_hebrew(n(&r[3]), n(&r[4]), n(&r[5])), rd);
    }
    assert_eq!(hebrew_text(fixed_from_greg(2026, 12, 15)), "ה' טבת תשפ\"ז");
    assert_eq!(dow(fixed_from_greg(2026, 12, 15)), 2);
}

#[test]
fn hebrew_dates_in_letters() {
    let rd = |t: &str| parse_hebrew(t, 5787).map(|(y, m, d)| fixed_from_hebrew(y, m, d)).map(iso);
    assert_eq!(rd("כ״ד כסלו תשפ״ז").as_deref(), Some("2026-12-04"));
    assert_eq!(rd("כד בכסלו ה'תשפ\"ז").as_deref(), Some("2026-12-04"));
    assert_eq!(rd("ט\"ו שבט").as_deref(), rd("15 שבט 5787").as_deref());
    assert_eq!(rd("א אדר ב תשפ\"ו"), None); // 5786 is not a leap year
    assert_eq!(rd("א אדר ב תשפ\"ז").as_deref(), Some("2027-03-10"));
}

#[test]
fn portions() {
    let names = super::partable::NAMES;
    for r in fx()["par"].as_array().unwrap() {
        let rd = fixed_from_greg(n(&r[0]), n(&r[1]), n(&r[2]));
        let want = r[4].as_str().map(|s| s.split('-').map(|i| names[i.parse::<usize>().unwrap()]).collect::<Vec<_>>().join("-"));
        assert_eq!(parasha::of(rd, n(&r[3]) == 1), want, "{r}");
    }
}

#[test]
fn molad() {
    for r in fx()["molad"].as_array().unwrap() {
        let m = super::molad(n(&r[0]), n(&r[1]));
        // pyluach counts the hours of the Hebrew day, from 6 PM of the evening before
        let (wd, h) = if m.hour >= 18 { (dow(m.rd) + 1, m.hour - 18) } else { (dow(m.rd), m.hour + 6) };
        assert_eq!((wd % 7 + 1, h, m.minute * 18 + m.chalakim), (n(&r[2]), n(&r[3]), n(&r[4])), "{r}");
    }
}

#[test]
fn festivals_against_hebcal() {
    let map: &[(&str, &str)] = &[
        ("Rosh Hashana II", "ראש השנה (יום ב')"),
        ("Rosh Hashana", "ראש השנה"),
        ("Tzom Gedaliah", "צום גדליה"),
        ("Shabbat Shuva", "שבת שובה"),
        ("Yom Kippur", "יום הכיפורים"),
        ("Sukkot I", "סוכות"),
        ("Sukkot II", "סוכות (יום ב')"),
        ("Sukkot VII (Hoshana Raba)", "הושענא רבה"),
        ("Shmini Atzeret", "שמיני עצרת"),
        ("Simchat Torah", "שמחת תורה"),
        ("Chanukah: 8th Day", "חנוכה – נר ח'"),
        ("Asara B'Tevet", "עשרה בטבת"),
        ("Tu BiShvat", "ט\"ו בשבט"),
        ("Purim Katan", "פורים קטן"),
        ("Shabbat Shekalim", "שבת שקלים"),
        ("Ta'anit Esther", "תענית אסתר"),
        ("Shabbat Zachor", "שבת זכור"),
        ("Purim", "פורים"),
        ("Shushan Purim", "שושן פורים"),
        ("Shabbat Parah", "שבת פרה"),
        ("Shabbat HaChodesh", "שבת החודש"),
        ("Shabbat HaGadol", "שבת הגדול"),
        ("Ta'anit Bechorot", "תענית בכורות"),
        ("Pesach I", "פסח"),
        ("Pesach II", "פסח (יום ב')"),
        ("Pesach VII", "שביעי של פסח"),
        ("Pesach VIII", "אחרון של פסח"),
        ("Pesach Sheni", "פסח שני"),
        ("Lag BaOmer", "ל\"ג בעומר"),
        ("Shavuot I", "שבועות"),
        ("Shavuot II", "שבועות (יום ב')"),
        ("Tzom Tammuz", "שבעה עשר בתמוז"),
        ("Shabbat Chazon", "שבת חזון"),
        ("Tish'a B'Av", "תשעה באב"),
        ("Shabbat Nachamu", "שבת נחמו"),
        ("Tu B'Av", "ט\"ו באב"),
        ("Erev Rosh Hashana", "ערב ראש השנה"),
        ("Rosh Chodesh", "ראש חודש"),
    ];
    let mut yc = [holidays::YearCache::default(), holidays::YearCache::default()];
    let mut checked = 0;
    for r in fx()["hol"].as_array().unwrap() {
        let il = r[0].as_bool().unwrap();
        let desc = r[1].as_str().unwrap();
        // "Shushan Purim Katan" is a later name of the same day; Ta'anit Esther may be on Thursday (both give it so)
        if desc.starts_with("Shushan Purim Katan") || desc == "Chanukah: 8th Day" && false {
            continue;
        }
        let Some((_, he)) = map.iter().find(|(e, _)| desc == *e || (*e == "Rosh Hashana" && desc.starts_with("Rosh Hashana 5")) || (*e == "Rosh Chodesh" && desc.starts_with("Rosh Chodesh "))) else { continue };
        let rd = fixed_from_greg(n(&r[2]), n(&r[3]), n(&r[4]));
        let o = opts(il);
        let items = yc[il as usize].items(rd, &o);
        let ok = items.iter().any(|(t, _)| t == he || t.starts_with(&format!("{he} ")) || (he.ends_with("גדליה") || he.ends_with("אסתר") || he.ends_with("בתמוז") || he.ends_with("באב") || he.ends_with("בכורות")) && t.starts_with(he));
        assert!(ok, "{} {} {}: {:?}", if il { "IL" } else { "חו\"ל" }, desc, iso(rd), items);
        checked += 1;
    }
    assert!(checked > 1500, "{checked}");
}

#[test]
fn tal_umatar_in_the_diaspora() {
    // from the evening of 4 December, or of 5 December when the next civil year is a leap year (1900–2099)
    for gy in 1950..2099 {
        let want = if greg_leap(gy + 1) { 5 } else { 4 };
        let rd = fixed_from_greg(gy, 12, want);
        let (hy, _, _) = hebrew_from_fixed(rd);
        let items = holidays::year(hy, &opts(false));
        assert!(items.iter().any(|(d, t, _)| *d == rd && t.contains("ותן טל ומטר")), "{gy}: {:?}", items.iter().filter(|x| x.1.contains("טל") || x.1.contains("תקופת")).map(|x| (iso(x.0), x.1.clone())).collect::<Vec<_>>());
    }
    // ברכת החמה: 8 April 2009, 8 April 2037
    let y = hebrew_from_fixed(fixed_from_greg(2037, 4, 8)).0;
    assert!(holidays::year(y, &opts(true)).iter().any(|(d, t, _)| *d == fixed_from_greg(2037, 4, 8) && t == "ברכת החמה"));
}

#[test]
fn what_the_user_left_out_and_purim_in_a_walled_city() {
    let day = |y: i64, d: i64, o: &Opts| -> Vec<String> {
        let rd = fixed_from_hebrew(y, if is_leap(y) { ADAR2 } else { ADAR }, d);
        holidays::YearCache::default().items(rd, o).into_iter().map(|x| x.0).collect()
    };
    let walled = Opts { walled: true, ..opts(true) };
    assert_eq!(day(5787, 15, &walled), ["פורים (בערים המוקפות חומה)"]);
    assert!(day(5787, 14, &opts(true)).iter().any(|t| t == "פורים"));
    // 5785: the 15th of Adar on Shabbat
    assert!(day(5785, 14, &walled)[0].ends_with("יום א'") && day(5785, 15, &walled).iter().any(|t| t.ends_with("יום ב'")) && day(5785, 16, &walled)[0].ends_with("יום ג'"));
    // every group left out: only the festivals, chol hamoed, Chanuka and Purim are told
    let bare = Opts { hide: holidays::GROUPS.iter().map(|g| g.0.to_string()).collect(), ..opts(true) };
    for (_, t, k) in holidays::year(5787, &bare) {
        assert!(matches!(k, "yt" | "chol") || t.starts_with("חנוכה") || t.contains("פורים"), "{t}");
    }
    // one group alone
    let no_mev = Opts { hide: vec!["mev".into()], ..opts(true) };
    let all = holidays::year(5787, &no_mev);
    assert!(!all.iter().any(|x| x.1.contains("מולד")) && all.iter().any(|x| x.1 == "שבת שקלים") && all.iter().any(|x| x.2 == "fast"));
}

#[test]
fn learning_against_hebcal() {
    let o = opts(true);
    let _ = o;
    for r in fx()["learn"].as_array().unwrap() {
        let d = &r["date"];
        let rd = fixed_from_greg(n(&d[0]), n(&d[1]), n(&d[2]));
        let (m, daf) = learn::daf_yomi(rd).unwrap();
        assert_eq!((m.as_str(), daf), (r["daf"][0].as_str().unwrap(), n(&r["daf"][1])), "{d}");
        let mi = learn::mishna(rd).unwrap();
        assert_eq!(format!("{} {}:{}", mi[0].0, mi[0].1, mi[0].2), format!("{} {}", r["mishna"][0].as_str().unwrap(), r["mishna"][1].as_str().unwrap()));
        assert_eq!(format!("{} {}:{}", mi[1].0, mi[1].1, mi[1].2), format!("{} {}", r["mishna"][2].as_str().unwrap(), r["mishna"][3].as_str().unwrap()));
        let num = |s: &str| s.split(['-', '–']).next().unwrap().parse::<i64>().ok();
        let r1 = learn::rambam(rd, 1).unwrap();
        assert_eq!(r1[0].0, r["r1"][0].as_str().unwrap());
        if let Some(k) = num(r["r1"][1].as_str().unwrap()) {
            if !r1[0].1.starts_with('(') {
                assert_eq!(crate::hebnum::gem(r1[0].1.split('–').next().unwrap()).unwrap() as i64, k);
            }
        }
        let r3 = learn::rambam(rd, 3).unwrap();
        for (i, x) in r3.iter().enumerate() {
            assert_eq!(x.0, r["r3"][i][0].as_str().unwrap(), "{d}");
        }
        let (b, c) = learn::nach(rd).unwrap();
        assert_eq!((b.as_str(), c), (r["nach"][0].as_str().unwrap(), n(&r["nach"][1])));
        match (learn::yerushalmi(rd), r["yeru"].as_array()) {
            (Some((m, daf)), Some(w)) => assert_eq!((m.as_str(), daf), (w[0].as_str().unwrap(), n(&w[1])), "{d}"),
            (None, None) => {}
            (a, b) => panic!("{d}: {a:?} {b:?}"),
        }
        assert_eq!(learn::kitzur(rd).is_some(), r["kitzur"].is_array(), "{d}");
    }
    for r in fx()["avot"].as_array().unwrap() {
        let rd = fixed_from_greg(n(&r[0]), n(&r[1]), n(&r[2]));
        let want = r[4].as_array().map(|a| a.iter().map(n).collect::<Vec<_>>());
        assert_eq!(learn::avot(rd, r[3].as_bool().unwrap()), want, "{r}");
    }
}

#[test]
fn zmanim_against_hebcal() {
    let p = zmanim::Place { lat: 31.778, lon: 35.2354, elev: 754.0 };
    for r in fx()["zm"].as_array().unwrap() {
        let d = &r["date"];
        let rd = fixed_from_greg(n(&d[0]), n(&d[1]), n(&d[2]));
        let t = zmanim::times(rd, &p);
        let ms = |id: &str| t.iter().find(|x| x.0 == id).unwrap().3.map(|m| ((rd - 719163) as f64 * 86400000.0 + m * 60000.0) as i64).unwrap();
        // hebcal's sunrise/sunset with "useElevation" are the visible ones; within a minute
        for (mine, theirs) in [("netz", "netz"), ("shkia", "shkia"), ("alot72", "alot72"), ("chatzot", "chatzot"), ("tzeit85", "tzeit85"), ("misheyakir115", "mish115")] {
            let diff = (ms(mine) - n(&r[theirs])).abs();
            assert!(diff < 60_000, "{d} {mine}: {diff} ms");
        }
    }
}

#[test]
fn personal_days() {
    let ev = |cal: &str, y: i64, m: i64, d: i64| vec![json!({ "kind": "yahrzeit", "name": "פלוני", "cal": cal, "y": y, "m": m, "d": d })];
    // 30 Cheshvan in a year where Cheshvan has 29 days: on 29 Cheshvan
    let y = (5780..5800).find(|y| month_len(*y, 8) == 29).unwrap();
    assert_eq!(holidays::personal(fixed_from_hebrew(y, 8, 29), &ev("h", 5770, 8, 30)).len(), 1);
    // Adar of a common year falls on Adar II in a leap year
    let leap = (5780..5800).find(|y| is_leap(*y)).unwrap();
    assert_eq!(holidays::personal(fixed_from_hebrew(leap, 13, 7), &ev("h", 5781, 12, 7)).len(), 1);
    assert_eq!(holidays::personal(fixed_from_hebrew(leap, 12, 7), &ev("h", 5781, 12, 7)).len(), 0);
    let t = holidays::personal(fixed_from_greg(2030, 3, 1), &ev("g", 2020, 3, 1));
    assert_eq!(t[0]["t"], "יום פטירת פלוני (10 שנים)");
}

#[test]
fn the_icon() {
    // in the program's own font (Noto Sans Hebrew Bold, kept in the engine): every day of the month, on any computer
    for d in 1..=30 {
        let px = icon::day_icon(&day_label(d), 32).unwrap_or_else(|| panic!("day {d}"));
        assert_eq!(px.len(), 32 * 32 * 4);
        let white = px.chunks(4).filter(|p| p[0] > 200 && p[1] > 200 && p[3] > 200).count();
        assert!(white > 15, "day {d}: {white}");
    }
    // י (10) keeps its true small height, but is not lost: about half of ב's, and ב fills the tile's height
    let rows = |d: i64| {
        let px = icon::day_icon(&day_label(d), 32).unwrap();
        (0..32).filter(|y| (0..32).any(|x| px[(y * 32 + x) * 4] > 200)).count()
    };
    assert!(rows(10) * 4 < rows(2) * 3, "י {} rows, ב {} rows", rows(10), rows(2));
    assert!(rows(10) >= 14, "י {} rows", rows(10));
    assert!(rows(2) >= 20, "ב {} rows", rows(2));
}

#[test]
fn omer_words() {
    assert_eq!(holidays::omer_text(1, true), "היום יום אחד לעומר");
    assert_eq!(holidays::omer_text(23, true), "היום שלושה ועשרים יום, שהם שלושה שבועות ושני ימים, לעומר");
    assert_eq!(holidays::omer_text(33, false), "היום שלושה ושלושים יום, שהם ארבעה שבועות וחמישה ימים, בעומר");
    assert_eq!(holidays::omer_text(49, true), "היום תשעה וארבעים יום, שהם שבעה שבועות, לעומר");
}

#[test]
fn zmanim_opinions_against_hebcal() {
    // the opinions' times at sea level (hebcal without elevation), every 9 days of a year, within a minute
    let p = zmanim::Place { lat: 31.778, lon: 35.2354, elev: 0.0 };
    let mut n_checked = 0;
    for r in fx()["zm2"].as_array().unwrap() {
        let d = &r["date"];
        let rd = fixed_from_greg(n(&d[0]), n(&d[1]), n(&d[2]));
        let t = zmanim::times(rd, &p);
        for (k, v) in r.as_object().unwrap() {
            let Some(theirs) = v.as_i64() else { continue };
            let Some(z) = t.iter().find(|x| x.0 == k) else { continue };
            let mine = ((rd - 719163) as f64 * 86400000.0 + z.3.unwrap() * 60000.0) as i64;
            assert!((mine - theirs).abs() <= 60000, "{k} on {d}: {} s apart", (mine - theirs) / 1000);
            n_checked += 1;
        }
    }
    assert!(n_checked > 700, "{n_checked}");
}
