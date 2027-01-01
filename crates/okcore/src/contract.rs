//! The contract between the window and the engine (the languages plan, stage 1).
//!
//! A command in [`TABLE`] takes its arguments and gives its answer as Rust types: one line names the command
//! and the function that serves it, and the function's own signature is the contract. The window's side of it,
//! `ui/types/engine.d.ts`, is made from these very types (the test `the_windows_types_are_up_to_date`), never
//! written by hand, and the window's code is checked against it (`npm run types`): a command that does not
//! exist, an argument left out or misspelt, a field of the answer that is not there — each fails the build.
//!
//! Every command of the engine is here (`api.rs` only looks it up): a new one is a line of the table and a
//! function. An answer still built as a tree of values is [`Untyped`] (`any` in the window) until it gets a
//! type of its own. The few commands that answer bytes are in [`BIN`].
//!
//! A hot path that builds compact rows by hand (the library's list, the line links, a PDF page) keeps its
//! form and gets a type that describes it: nothing is made slower for the sake of a type.

use crate::engine::Engine;
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::sync::Arc;

pub struct Cmd {
    pub name: &'static str,
    pub run: fn(&Arc<Engine>, &Value) -> Result<Value>,
    /// (the TypeScript of the arguments, of the answer), noting the named types they are made of
    #[cfg(test)]
    ts: fn(&mut ts::Types) -> (String, String),
}

/// What a command's function works on, its first parameter: the engine, or only the folder of the program's
/// data, for a tool that keeps files of its own there and needs nothing else of the engine (its tests then
/// need no engine either).
pub trait On<'a> {
    fn of(e: &'a Arc<Engine>) -> Self;
}
impl<'a> On<'a> for &'a Arc<Engine> {
    fn of(e: &'a Arc<Engine>) -> Self {
        e
    }
}
impl<'a> On<'a> for &'a Path {
    fn of(e: &'a Arc<Engine>) -> Self {
        &e.data_dir
    }
}

/// One line of the table: the command's name and the function that serves it,
/// `fn(&Arc<Engine>, Arguments) -> Result<Answer>` (or `fn(&Path, Arguments) -> …`, see [`On`]).
macro_rules! cmd {
    ($name:literal, $f:path) => {
        Cmd {
            name: $name,
            run: |e, a| answer($f(On::of(e), arguments(a)?)?),
            #[cfg(test)]
            ts: |t| ts::of($f, t),
        }
    };
}

/// The typed commands, by name (kept in the order of the alphabet: `find` looks one up by halving).
pub static TABLE: &[Cmd] = &[
    cmd!("added_info", crate::added::added_info),
    cmd!("added_mkdir", crate::added::added_mkdir),
    cmd!("added_move", crate::added::added_move),
    cmd!("added_put", crate::added::added_put),
    cmd!("added_remove", crate::added::added_remove),
    cmd!("added_take", crate::added::added_take),
    cmd!("ai_claude", crate::ai::install::ai_claude),
    cmd!("ai_set", crate::ai::install::ai_set),
    cmd!("ai_status", crate::ai::install::ai_status),
    cmd!("align_pars", crate::synopsis::align_pars_many),
    cmd!("align_rows", crate::synopsis::align_rows_many),
    cmd!("bad_files", crate::api::bad_files),
    cmd!("book_about", crate::api::book_about),
    cmd!("book_around", crate::bookmap::book_around),
    cmd!("book_lines", crate::bookmap::book_lines),
    cmd!("book_lines_many", crate::bookmap::book_lines_many),
    cmd!("book_map", crate::bookmap::book_map),
    cmd!("book_open", crate::api::book_open),
    cmd!("book_parse", crate::api::book_parse),
    cmd!("book_pic", crate::bookrich::book_pic),
    cmd!("book_refs", crate::api::book_refs),
    cmd!("book_text", crate::api::book_text),
    cmd!("cal_add", crate::calc::cal_add),
    cmd!("cal_diff", crate::calc::cal_diff),
    cmd!("cal_info", crate::calc::cal_info),
    cmd!("cal_months", crate::calc::cal_months),
    cmd!("cal_year", crate::calc::cal_year),
    cmd!("chat_ask", crate::ai::chat::chat_ask),
    cmd!("chat_del", crate::ai::chat::chat_del),
    cmd!("chat_key", crate::ai::chat::chat_key),
    cmd!("chat_list", crate::ai::chat::chat_list),
    cmd!("chat_live", crate::ai::chat::chat_live),
    cmd!("chat_model", crate::ai::chat::chat_model),
    cmd!("chat_open", crate::ai::chat::chat_open),
    cmd!("chat_own", crate::ai::chat::chat_own),
    cmd!("chat_status", crate::ai::chat::chat_status),
    cmd!("chat_stop", crate::ai::chat::chat_stop),
    cmd!("clear", crate::api::clear),
    cmd!("clip_image", crate::api::clip_image),
    cmd!("clip_read", crate::api::clip_read),
    cmd!("corpus_find", crate::corpus::corpus_find),
    cmd!("corpus_hits", crate::corpus::corpus_hits),
    cmd!("corpus_rows", crate::corpus::corpus_rows),
    cmd!("corpus_scan", crate::corpus::corpus_scan),
    cmd!("corpus_status", crate::corpus::corpus_status),
    cmd!("corpus_sync", crate::corpus::corpus_sync),
    cmd!("export", crate::api::export),
    cmd!("ext_search_line", crate::extsearch::ext_search_line),
    cmd!("ext_search_send", crate::extsearch::ext_search_send),
    cmd!("ext_search_status", crate::extsearch::ext_search_status),
    cmd!("feedback_flush", crate::api::feedback_flush),
    cmd!("feedback_list", crate::api::feedback_list),
    cmd!("feedback_pending", crate::api::feedback_pending),
    cmd!("feedback_send", crate::api::feedback_send),
    cmd!("fonts_list", crate::api::fonts_list),
    cmd!("fs_heads", crate::api::fs_heads),
    cmd!("fs_list", crate::api::fs_list),
    cmd!("fs_sig", crate::api::fs_sig),
    cmd!("fs_stat", crate::api::fs_stat),
    cmd!("fs_walk", crate::api::fs_walk),
    cmd!("garsinan_check", crate::garsinan::garsinan_check),
    cmd!("garsinan_export", crate::garsinan::garsinan_export),
    cmd!("garsinan_find", crate::garsinan::garsinan_find),
    cmd!("garsinan_import", crate::garsinan::garsinan_import),
    cmd!("garsinan_remove", crate::garsinan::garsinan_remove),
    cmd!("garsinan_search", crate::garsinan::garsinan_search),
    cmd!("garsinan_status", crate::garsinan::garsinan_status),
    cmd!("garsinan_toc", crate::garsinan::garsinan_toc),
    cmd!("garsinan_unit", crate::garsinan::garsinan_unit),
    cmd!("gem", crate::calc::gem_cmd),
    cmd!("gem_calc", crate::calc::gem_calc),
    cmd!("gem_find", crate::calc::gem_find),
    cmd!("gloss_links", crate::glosslinks::gloss_links),
    cmd!("has_word", crate::api::has_word),
    cmd!("hcal_convert", crate::hcal::hcal_convert),
    cmd!("hcal_days", crate::hcal::hcal_days),
    cmd!("hcal_diff", crate::hcal::hcal_diff),
    cmd!("hcal_hmonth", crate::hcal::hcal_hmonth),
    cmd!("hcal_places", crate::hcal::hcal_places),
    cmd!("hcal_year", crate::hcal::hcal_year),
    cmd!("hcal_zmanim", crate::hcal::hcal_zmanim),
    cmd!("history_add", crate::api::history_add),
    cmd!("info", crate::api::info),
    cmd!("last_crash", crate::api::last_crash),
    cmd!("lib_dates", crate::libscan::lib_dates),
    cmd!("lib_links", crate::libscan::lib_links),
    cmd!("lib_scan", crate::libscan::lib_scan),
    cmd!("limit_books", crate::limits::limit_books),
    cmd!("limit_state", crate::limits::limit_state),
    cmd!("limit_take", crate::limits::limit_take),
    cmd!("list", crate::api::list),
    cmd!("lock_open", crate::locks::lock_open),
    cmd!("lock_state", crate::locks::lock_state),
    cmd!("mark_ranges", crate::api::mark_ranges),
    cmd!("measure", crate::api::measure),
    cmd!("measures", crate::api::measures),
    cmd!("meta_find", crate::bookmeta::find),
    cmd!("mikdash_check", crate::mikdash::mikdash_check),
    cmd!("mikdash_remove", crate::mikdash::mikdash_remove),
    cmd!("mikdash_status", crate::mikdash::mikdash_status),
    cmd!("mine_ai_guide", crate::mine::docfile::mine_ai_guide),
    cmd!("mine_counts", crate::mine::docs::mine_counts),
    cmd!("mine_doc_append", crate::mine::docs::mine_doc_append),
    cmd!("mine_doc_bare", crate::mine::hollow::mine_doc_bare),
    cmd!("mine_doc_copy", crate::mine::docs::mine_doc_copy),
    cmd!("mine_doc_del", crate::mine::docs::mine_doc_del),
    cmd!("mine_doc_docx", crate::mine::docx::mine_doc_docx),
    cmd!("mine_doc_file", crate::mine::docs::mine_doc_file),
    cmd!("mine_doc_file_put", crate::mine::docs::mine_doc_file_put),
    cmd!("mine_doc_from_book", crate::mine::publish::mine_doc_from_book),
    cmd!("mine_doc_get", crate::mine::docs::mine_doc_get),
    cmd!("mine_doc_pack", crate::mine::publish::mine_doc_pack),
    cmd!("mine_doc_publish", crate::mine::publish::mine_doc_publish),
    cmd!("mine_doc_put", crate::mine::docs::mine_doc_put),
    cmd!("mine_doc_src", crate::mine::hollow::mine_doc_src),
    cmd!("mine_doc_texts", crate::mine::docx::mine_doc_texts),
    cmd!("mine_doc_unpublish", crate::mine::publish::mine_doc_unpublish),
    cmd!("mine_doc_ver", crate::mine::docs::mine_doc_ver),
    cmd!("mine_doc_vers", crate::mine::docs::mine_doc_vers),
    cmd!("mine_docs", crate::mine::docs::mine_docs),
    cmd!("mine_docs_all", crate::mine::docs::mine_docs_all),
    cmd!("mine_docs_find", crate::mine::docs::mine_docs_find),
    cmd!("mine_docs_import", crate::mine::docs::mine_docs_import),
    cmd!("mine_docs_keep", crate::mine::docs::mine_docs_keep),
    cmd!("mine_docs_published", crate::mine::publish::mine_docs_published),
    cmd!("mine_docx_read", crate::mine::docx_in::mine_docx_read),
    cmd!("mine_file_look", crate::mine::docfile::mine_file_look),
    cmd!("mine_file_off", crate::mine::docfile::mine_file_off),
    cmd!("mine_file_open", crate::mine::docfile::mine_file_open),
    cmd!("mine_file_save", crate::mine::docfile::mine_file_save),
    cmd!("mine_file_sync", crate::mine::docfile::mine_file_sync),
    cmd!("mine_mark_del", crate::mine::marks::mine_mark_del),
    cmd!("mine_mark_put", crate::mine::marks::mine_mark_put),
    cmd!("mine_marks", crate::mine::marks::mine_marks),
    cmd!("mine_marks_all", crate::mine::marks::mine_marks_all),
    cmd!("mine_marks_books", crate::mine::marks::mine_marks_books),
    cmd!("mine_marks_find", crate::mine::marks::mine_marks_find),
    cmd!("mine_marks_import", crate::mine::marks::mine_marks_import),
    cmd!("mine_marks_move", crate::mine::marks::mine_marks_move),
    cmd!("mine_marks_placed", crate::mine::marks::mine_marks_placed),
    cmd!("mine_nb", crate::mine::nb::mine_nb),
    cmd!("mine_nb_del", crate::mine::nb::mine_nb_del),
    cmd!("mine_nb_order", crate::mine::nb::mine_nb_order),
    cmd!("mine_nb_put", crate::mine::nb::mine_nb_put),
    cmd!("net_json", crate::api::net_json),
    cmd!("ocr_available", crate::api::ocr_available),
    cmd!("ocr_image", crate::api::ocr_image),
    cmd!("open", crate::api::open),
    cmd!("open_url", crate::api::open_url),
    cmd!("open_word", crate::api::open_word),
    cmd!("otz_lines", crate::bookmap::otz_lines),
    cmd!("otz_summary", crate::api::otz_summary),
    cmd!("otzdb_book", crate::api::otzdb_book),
    cmd!("otzdb_open", crate::api::otzdb_open),
    cmd!("pack_apply_delta", crate::api::pack_apply_delta),
    cmd!("pack_book", crate::api::pack_book),
    cmd!("pack_catalog", crate::api::pack_catalog),
    cmd!("pack_credits", crate::api::pack_credits),
    cmd!("pack_dir", crate::api::pack_dir),
    cmd!("pack_download", crate::api::pack_download),
    cmd!("pack_download_status", crate::api::pack_download_status),
    cmd!("pack_download_stop", crate::api::pack_download_stop),
    cmd!("pack_export", crate::api::pack_export),
    cmd!("pack_import", crate::api::pack_import),
    cmd!("pack_index_build", crate::api::pack_index_build),
    cmd!("pack_index_download", crate::api::pack_index_download),
    cmd!("pack_index_ensure", crate::api::pack_index_ensure),
    cmd!("pack_index_status", crate::api::pack_index_status),
    cmd!("pack_is_ours", crate::api::pack_is_ours),
    cmd!("pack_open", crate::api::pack_open),
    cmd!("pack_remove", crate::api::pack_remove),
    cmd!("pack_swap", crate::api::pack_swap),
    cmd!("pack_update_file", crate::api::pack_update_file),
    cmd!("pack_version", crate::api::pack_version),
    cmd!("pdf_available", crate::pdfview::pdf_available),
    cmd!("pdf_close", crate::pdfview::pdf_close),
    cmd!("pdf_export", crate::pdfview::pdf_export),
    cmd!("pdf_layer", crate::pdfview::pdf_layer),
    cmd!("pdf_meta", crate::pdfview::pdf_meta),
    cmd!("pdf_open", crate::pdfview::pdf_open),
    cmd!("pdf_outline", crate::pdfview::pdf_outline),
    cmd!("pdf_print", crate::pdfview::pdf_print),
    cmd!("pdf_print_state", crate::pdfview::pdf_print_state),
    cmd!("pdf_print_stop", crate::pdfview::pdf_print_stop),
    cmd!("place_move", crate::place::place_move),
    cmd!("place_status", crate::place::place_status),
    cmd!("place_stop", crate::place::place_stop),
    cmd!("qk_find", crate::library::qk_find),
    cmd!("qk_index", crate::library::qk_index),
    cmd!("read_text_file", crate::api::read_text_file),
    cmd!("rebuild", crate::api::rebuild),
    cmd!("refs_to", crate::api::refs_to),
    cmd!("reveal", crate::api::reveal),
    cmd!("save_settings", crate::api::save_settings),
    cmd!("save_text", crate::api::save_text),
    cmd!("scan", crate::api::scan),
    cmd!("scanned", crate::api::scanned),
    cmd!("screen_capture", crate::api::screen_capture),
    cmd!("search", crate::api::search),
    cmd!("search_forms", crate::squery::search_forms),
    cmd!("search_parse", crate::ssyntax::search_parse),
    cmd!("search_prep", crate::squery::search_prep),
    cmd!("search_write", crate::ssyntax::search_write),
    cmd!("set_text", crate::api::set_text),
    cmd!("settings", crate::api::settings),
    cmd!("settings_backup", crate::api::settings_backup),
    cmd!("settings_backup_read", crate::api::settings_backup_read),
    cmd!("settings_backup_remove", crate::api::settings_backup_remove),
    cmd!("settings_backups", crate::api::settings_backups),
    cmd!("stats", crate::api::stats),
    cmd!("status", crate::api::status),
    cmd!("stop", crate::api::stop),
    cmd!("text", crate::api::text),
    cmd!("text_grep", crate::grep::text_grep),
    cmd!("text_locate", crate::bookmap::text_locate),
    cmd!("texts_compare", crate::synopsis::texts_compare_cmd),
    cmd!("texts_compare_xlsx", crate::synopsis::texts_compare_xlsx),
    cmd!("touch", crate::api::touch),
    cmd!("user_all", crate::api::user_all),
    cmd!("user_put", crate::api::user_put),
    cmd!("user_text_del", crate::store::user_text_del),
    cmd!("user_text_put", crate::store::user_text_put),
    cmd!("user_texts", crate::store::user_texts),
    cmd!("who_cites", crate::whocites::who_cites),
    cmd!("wipe", crate::api::wipe),
    cmd!("word_links", crate::wordlinks::word_links),
    cmd!("work_all", crate::work::work_all),
    cmd!("work_beat", crate::work::work_beat),
    cmd!("work_cash", crate::work::money::work_cash),
    cmd!("work_days", crate::work::work_days),
    cmd!("work_export", crate::work::work_export),
    cmd!("work_gap", crate::work::clock::work_gap),
    cmd!("work_gap_done", crate::work::clock::work_gap_done),
    cmd!("work_goal_del", crate::work::work_goal_del),
    cmd!("work_goal_put", crate::work::work_goal_put),
    cmd!("work_goals", crate::work::work_goals),
    cmd!("work_hmonth", crate::work::month::work_hmonth),
    cmd!("work_import", crate::work::work_import),
    cmd!("work_job_del", crate::work::work_job_del),
    cmd!("work_job_put", crate::work::work_job_put),
    cmd!("work_jobs", crate::work::work_jobs),
    cmd!("work_kind_del", crate::work::work_kind_del),
    cmd!("work_kind_put", crate::work::work_kind_put),
    cmd!("work_kinds", crate::work::work_kinds),
    cmd!("work_list_del", crate::work::tasks::work_list_del),
    cmd!("work_list_put", crate::work::tasks::work_list_put),
    cmd!("work_money", crate::work::money::work_money),
    cmd!("work_month", crate::work::month::work_month),
    cmd!("work_now", crate::work::work_now),
    cmd!("work_pause", crate::work::work_pause),
    cmd!("work_pay_del", crate::work::money::work_pay_del),
    cmd!("work_pay_put", crate::work::money::work_pay_put),
    cmd!("work_pays", crate::work::money::work_pays),
    cmd!("work_quote", crate::work::money::work_quote),
    cmd!("work_rec_del", crate::work::work_rec_del),
    cmd!("work_rec_put", crate::work::work_rec_put),
    cmd!("work_report_del", crate::work::report::work_report_del),
    cmd!("work_report_put", crate::work::report::work_report_put),
    cmd!("work_reports", crate::work::report::work_reports),
    cmd!("work_seder_del", crate::work::tasks::work_seder_del),
    cmd!("work_seder_mark", crate::work::tasks::work_seder_mark),
    cmd!("work_seder_put", crate::work::tasks::work_seder_put),
    cmd!("work_seders", crate::work::tasks::work_seders),
    cmd!("work_start", crate::work::work_start),
    cmd!("work_stop", crate::work::work_stop),
    cmd!("work_task_del", crate::work::tasks::work_task_del),
    cmd!("work_task_put", crate::work::tasks::work_task_put),
    cmd!("work_tasks", crate::work::tasks::work_tasks),
    cmd!("work_tasks_order", crate::work::tasks::work_tasks_order),
    cmd!("xlsx_read", crate::api::xlsx_read),
    cmd!("yk_add_media", crate::yk::yk_add_media),
    cmd!("yk_backup", crate::ykbackup::yk_backup),
    cmd!("yk_exists", crate::yk::yk_exists),
    cmd!("yk_export", crate::ykbackup::yk_export),
    cmd!("yk_export_status", crate::ykbackup::yk_export_status),
    cmd!("yk_import", crate::yk::yk_import),
    cmd!("yk_import_status", crate::yk::yk_import_status),
    cmd!("yk_index", crate::yk::yk_index),
    cmd!("yk_list", crate::yk::yk_list),
    cmd!("yk_read", crate::yk::yk_read),
    cmd!("yk_remove", crate::yk::yk_remove),
    cmd!("yk_remove_media", crate::yk::yk_remove_media),
    cmd!("yk_remove_model", crate::yk::yk_remove_model),
    cmd!("yk_restore", crate::ykbackup::yk_restore),
    cmd!("yk_search", crate::yk::yk_search),
    cmd!("yk_write", crate::yk::yk_write),
    cmd!("yk_write_b64", crate::yk::yk_write_b64),
];

pub fn find(name: &str) -> Option<&'static Cmd> {
    TABLE.binary_search_by(|c| c.name.cmp(name)).ok().map(|i| &TABLE[i])
}

/// A command that answers bytes, as they are (a page of a PDF as a picture): never through JSON.
pub struct Bin {
    pub name: &'static str,
    pub run: fn(&Arc<Engine>, &Value) -> Result<Vec<u8>>,
    /// the TypeScript of the arguments
    #[cfg(test)]
    ts: fn(&mut ts::Types) -> String,
}

macro_rules! bin {
    ($name:literal, $f:path) => {
        Bin {
            name: $name,
            run: |e, a| $f(On::of(e), arguments(a)?),
            #[cfg(test)]
            ts: |t| ts::of_bin($f, t),
        }
    };
}

/// The commands that answer bytes, by name.
pub static BIN: &[Bin] = &[bin!("pdf_page", crate::pdfview::pdf_page)];

pub fn find_bin(name: &str) -> Option<&'static Bin> {
    BIN.iter().find(|c| c.name == name)
}

/// The arguments are read from the request where it is: nothing of it is copied but what the arguments' type
/// keeps as its own. A large text (a book's text, a file as base64) is a `&str` in that type, so it stays in
/// the request itself.
fn arguments<'a, A: Deserialize<'a>>(a: &'a Value) -> Result<A> {
    A::deserialize(a).map_err(|e| anyhow::anyhow!("הפרמטרים של הפקודה אינם תקינים: {e}"))
}

/// For a test of a command's function: its arguments as the window sends them.
#[cfg(test)]
pub fn args<A: serde::de::DeserializeOwned>(a: Value) -> A {
    arguments(&a).unwrap()
}

/// For a test of a command's function: the command as the window sends it, its answer as the window gets it.
#[cfg(test)]
pub fn run<'a, C, A: Deserialize<'a>, R: Serialize + 'static>(f: fn(C, A) -> Result<R>, on: C, a: &'a Value) -> Result<Value> {
    answer(f(on, arguments(a)?)?)
}

/// The answer as the value the window gets. One that is already a tree of values (`Untyped`), or a text, goes
/// out as it is, never copied: a library's catalog is tens of MB, a book's text several.
fn answer<R: Serialize + 'static>(r: R) -> Result<Value> {
    let mut r = Some(r);
    let it: &mut dyn std::any::Any = &mut r;
    if let Some(u) = it.downcast_mut::<Option<Untyped>>() {
        return Ok(u.take().map(|u| u.0).unwrap_or_default());
    }
    if let Some(t) = it.downcast_mut::<Option<String>>() {
        return Ok(t.take().map(Value::String).unwrap_or_default());
    }
    Ok(serde_json::to_value(r)?)
}

/// A command that takes nothing (the window sends `{}`, or nothing).
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Nothing {}

/// The file or folder a command is about.
#[derive(Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct OfPath {
    pub path: String,
}

/// A value that has no type yet: an answer, or a part of the arguments, as the code builds or reads it
/// (`any` in the window). Each one is to get its type.
#[derive(Serialize, Deserialize)]
#[serde(transparent)]
#[cfg_attr(test, derive(ts_rs::TS), ts(type = "any"))]
pub struct Untyped(pub Value);

/// A number as a box of the window gives it, or as the user's own data hold it: whatever came is kept, and
/// each command reads it by its own rule and says what it lacks when it is no number. (A field of one known
/// kind is read by [`lenient`] instead.)
#[derive(Default)]
#[cfg_attr(test, derive(ts_rs::TS), ts(type = "number | string | null"))]
pub struct Loose(pub Value);

impl<'de> Deserialize<'de> for Loose {
    fn deserialize<D: serde::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        Ok(Loose(Value::deserialize(d)?))
    }
}

impl Loose {
    /// A whole number: one written as a number (a fraction loses its part), or its digits as text.
    pub fn num(&self) -> Option<i64> {
        let v = &self.0;
        v.as_i64().or_else(|| v.as_f64().map(|f| f as i64)).or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
    }
    /// Only a whole number written as a number.
    pub fn int(&self) -> Option<i64> {
        self.0.as_i64()
    }
    /// Only a number written as a number.
    pub fn float(&self) -> Option<f64> {
        self.0.as_f64()
    }
    /// A field that was sent at all, whatever it holds (`null` too): for `deserialize_with`, on an `Option<Loose>`.
    pub fn sent<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<Loose>, D::Error> {
        Loose::deserialize(d).map(Some)
    }
}

/// Readers of a field as the commands always read one (`a.get(k).and_then(|v| v.as_str())`): a value of another
/// kind counts as none said, never as a mistake. For what comes from the user's own kept data (settings, tabs,
/// backups) or from window code that never promised its kind: data kept by an older version must not make a
/// command fail. On an `Option<…>` field, `#[serde(default, deserialize_with = "lenient::text")]`; the field has
/// its true type here and in the window's types.
pub mod lenient {
    use super::Untyped;
    use serde::de::DeserializeOwned;
    use serde::{Deserialize, Deserializer};
    use serde_json::Value;

    pub fn text<'de, D: Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
        Ok(match Value::deserialize(d)? {
            Value::String(s) => Some(s),
            _ => None,
        })
    }
    /// A whole number written as a number.
    pub fn int<'de, D: Deserializer<'de>>(d: D) -> Result<Option<i64>, D::Error> {
        Ok(Value::deserialize(d)?.as_i64())
    }
    /// A whole number, not below zero, written as a number.
    pub fn uint<'de, D: Deserializer<'de>>(d: D) -> Result<Option<u64>, D::Error> {
        Ok(Value::deserialize(d)?.as_u64())
    }
    pub fn float<'de, D: Deserializer<'de>>(d: D) -> Result<Option<f64>, D::Error> {
        Ok(Value::deserialize(d)?.as_f64())
    }
    pub fn flag<'de, D: Deserializer<'de>>(d: D) -> Result<Option<bool>, D::Error> {
        Ok(Value::deserialize(d)?.as_bool())
    }
    /// A list as it is, each item still without a type.
    pub fn list<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Vec<Untyped>>, D::Error> {
        Ok(match Value::deserialize(d)? {
            Value::Array(l) => Some(l.into_iter().map(Untyped).collect()),
            _ => None,
        })
    }
    /// The texts of a list (what is no text is left out).
    pub fn texts<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Vec<String>>, D::Error> {
        Ok(list(d)?.map(|l| {
            l.into_iter()
                .filter_map(|x| match x.0 {
                    Value::String(s) => Some(s),
                    _ => None,
                })
                .collect()
        }))
    }
    /// The whole numbers of a list (what is none is left out).
    pub fn uints<'de, D: Deserializer<'de>>(d: D) -> Result<Option<Vec<u64>>, D::Error> {
        Ok(list(d)?.map(|l| l.iter().filter_map(|x| x.0.as_u64()).collect()))
    }
    /// A value that is a `T` as a whole, when it is one.
    pub fn whole<'de, D: Deserializer<'de>, T: DeserializeOwned>(d: D) -> Result<Option<T>, D::Error> {
        Ok(T::deserialize(Value::deserialize(d)?).ok())
    }
    /// A list of `T`, an item that is no `T` being `None` in its place (none of them when it is no list): one
    /// bad item never spoils the others.
    pub fn each<'de, D: Deserializer<'de>, T: DeserializeOwned>(d: D) -> Result<Vec<Option<T>>, D::Error> {
        Ok(list(d)?.unwrap_or_default().into_iter().map(|x| T::deserialize(x.0).ok()).collect())
    }
}

#[cfg(test)]
mod ts {
    //! The TypeScript side, made in the tests only: the program itself carries none of this.
    use super::*;
    use std::any::TypeId;
    use std::collections::BTreeMap;
    use ts_rs::{Config, TypeVisitor, TS};

    /// The named types met so far, by name → declaration.
    pub struct Types {
        cfg: Config,
        seen: Vec<TypeId>,
        pub decls: BTreeMap<String, String>,
    }

    impl Types {
        pub fn new() -> Self {
            // the window's numbers are JavaScript's: an i64 crosses as a plain number
            Types { cfg: Config::new().with_large_int("number"), seen: vec![], decls: BTreeMap::new() }
        }
        /// How `T` is written where it is used, its named parts declared on the way.
        fn name<T: TS + 'static + ?Sized>(&mut self) -> String {
            self.visit::<T>();
            T::name(&self.cfg)
        }
    }

    impl TypeVisitor for Types {
        fn visit<T: TS + 'static + ?Sized>(&mut self) {
            let id = TypeId::of::<T>();
            if self.seen.contains(&id) {
                return;
            }
            self.seen.push(id);
            // a type with a file of its own in ts-rs's eyes is a named one (a struct, an enum): it is declared
            // once; a number, a string, a list … are written where they are used
            if T::output_path().is_some() {
                let decl = T::decl(&self.cfg);
                if let Some(was) = self.decls.insert(T::ident(&self.cfg), decl.clone()) {
                    assert_eq!(was, decl, "two different types of the contract have one name");
                }
            }
            T::visit_dependencies(self);
            T::visit_generics(self);
        }
    }

    pub fn of<C, A: TS + 'static, R: TS + 'static>(_: fn(C, A) -> Result<R>, t: &mut Types) -> (String, String) {
        (t.name::<A>(), t.name::<R>())
    }
    pub fn of_bin<C, A: TS + 'static>(_: fn(C, A) -> Result<Vec<u8>>, t: &mut Types) -> String {
        t.name::<A>()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn a_large_answer_or_argument_is_never_copied() {
        // an answer that is a tree of values, and one that is a text: the very same memory goes out
        let v = serde_json::json!({ "books": ["a".repeat(100)] });
        let at = v["books"][0].as_str().unwrap().as_ptr();
        assert_eq!(answer(Untyped(v)).unwrap()["books"][0].as_str().unwrap().as_ptr(), at);
        let t = "b".repeat(100);
        let at = t.as_ptr();
        assert_eq!(answer(t).unwrap().as_str().unwrap().as_ptr(), at);
        // an answer of another type is made into values as before
        assert_eq!(answer(Some(3)).unwrap(), serde_json::json!(3));
        assert_eq!(answer(()).unwrap(), Value::Null);
        // a text of the arguments stays in the request
        #[derive(Deserialize)]
        struct A<'a> {
            text: &'a str,
        }
        let req = serde_json::json!({ "text": "c".repeat(100) });
        let a: A = arguments(&req).unwrap();
        assert_eq!(a.text.as_ptr(), req["text"].as_str().unwrap().as_ptr());
    }

    /// The window's types, as the file must hold them.
    fn typescript() -> String {
        let mut t = ts::Types::new();
        // name → (arguments, answer)
        let cmds: BTreeMap<&str, (String, String)> = TABLE.iter().map(|c| (c.name, (c.ts)(&mut t))).collect();
        let bin: BTreeMap<&str, String> = BIN.iter().map(|c| (c.name, (c.ts)(&mut t))).collect();
        let mut s = String::from(
            "// The contract between the window and the engine: every command, what it takes and what it answers.\n\
             // MADE from the Rust types (crates/okcore/src/contract.rs), never edited by hand:\n\
             //   OK_CONTRACT_WRITE=1 cargo test -p okcore the_windows_types\n\
             // An answer that is `Untyped` (any) is still built as a tree of values, and is to get its type.\n\n\
             declare namespace Engine {\n",
        );
        for d in t.decls.values() {
            // (a field's own words come on lines of their own: each line is set in)
            for l in d.trim().lines() {
                s += &format!("  {}\n", l.trim_end());
            }
        }
        s += "\n  interface Commands {\n";
        for (name, (a, r)) in &cmds {
            s += &format!("    {name}: {{ args: {a}; answer: {r} }};\n");
        }
        s += "  }\n\n  /** The commands that answer bytes (`DESK.callBin`). */\n  interface BinCommands {\n";
        for (name, a) in &bin {
            s += &format!("    {name}: {{ args: {a} }};\n");
        }
        s += "  }\n\n";
        s += "  /** A call of the engine: the command's name decides the arguments it takes and the answer it gives. */\n";
        s += "  type Call = <K extends keyof Commands>(cmd: K, args?: Commands[K]['args']) => Promise<Commands[K]['answer']>;\n";
        s += "  type CallBin = <K extends keyof BinCommands>(cmd: K, args?: BinCommands[K]['args']) => Promise<ArrayBuffer>;\n}\n";
        s
    }

    #[test]
    fn the_table_is_in_order_and_names_each_command_once() {
        for w in TABLE.windows(2) {
            assert!(w[0].name < w[1].name, "{} must come before {}", w[0].name, w[1].name);
        }
        assert!(find("pack_dir").is_some() && find("no_such_command").is_none());
    }

    #[test]
    fn the_windows_types_are_up_to_date() {
        let file = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../ui/types/engine.d.ts");
        let now = typescript();
        if std::env::var_os("OK_CONTRACT_WRITE").is_some() {
            std::fs::write(&file, &now).unwrap();
            return;
        }
        let was = std::fs::read_to_string(&file).unwrap_or_default().replace("\r\n", "\n");
        assert!(was == now, "ui/types/engine.d.ts is not what the Rust types say now. Make it again:\n  OK_CONTRACT_WRITE=1 cargo test -p okcore the_windows_types");
    }

    #[test]
    fn a_command_reads_its_arguments_and_refuses_wrong_ones() {
        let a: OfPath = arguments(&serde_json::json!({ "path": "x", "more": 1 })).unwrap();
        assert_eq!(a.path, "x");
        assert!(arguments::<OfPath>(&serde_json::json!({})).is_err());
        assert!(arguments::<Nothing>(&serde_json::json!({})).is_ok());
    }
}
