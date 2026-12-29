//! Google's Gemini, asked over its plain HTTP interface (`streamGenerateContent`, server-sent events) with the
//! user's own key. What is sent: the conversation, the guidance (`chat.md`) and the tools' list; nothing of the
//! user or of the computer.

use super::Run;
use anyhow::{anyhow, Result};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader};
use std::time::Duration;

/// A model the key may use.
#[derive(serde::Serialize, serde::Deserialize, Clone, PartialEq, Debug)]
#[cfg_attr(test, derive(ts_rs::TS), ts(rename = "ChatModel"))]
pub struct Model {
    pub id: String,
    pub name: String,
    /// it does not answer a free key (`paid`; said anew each time the list is offered)
    #[serde(default)]
    pub paid: bool,
}

/// Why an answer did not come.
#[derive(Debug)]
pub enum Fail {
    /// the user stopped it
    Stopped,
    /// asked too often, or the service is overloaded: asked again after this many seconds
    Wait(u64),
    /// the words told to the user
    Told(String),
}
fn told(s: impl Into<String>) -> Fail {
    Fail::Told(s.into())
}

/// Where the service is; the tests name a pretend one.
fn base() -> String {
    std::env::var("OK_GEMINI_URL").ok().filter(|u| !u.trim().is_empty()).unwrap_or_else(|| "https://generativelanguage.googleapis.com".into())
}

/// As `packget::agent` (the system's own certificates, for a filter that inspects connections), but a model may
/// think for minutes before its first word.
fn agent() -> ureq::Agent {
    ureq::Agent::config_builder()
        .tls_config(ureq::tls::TlsConfig::builder().root_certs(ureq::tls::RootCerts::PlatformVerifier).build())
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(Some(Duration::from_secs(300)))
        .http_status_as_error(false)
        .build()
        .into()
}

const NO_NET: &str = "אין חיבור לשירות של Google. יש לבדוק את החיבור לאינטרנט, ואם יש סינון, שהכתובת generativelanguage.googleapis.com פתוחה בו.";

/// What an error of the service means for the user.
fn refused(status: u16, body: &str) -> Fail {
    let v: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    // (the stream's errors come as a list of one)
    let e = if v.is_array() { &v[0]["error"] } else { &v["error"] };
    if !e.is_object() {
        // no answer of the service: a page of a filter or of a proxy
        return if matches!(status, 500..=599) { Fail::Wait(5) } else { told(format!("{NO_NET} (התקבלה תשובה {status})")) };
    }
    let msg = e["message"].as_str().unwrap_or("");
    let details = e["details"].to_string();
    match status {
        400 | 401 if details.contains("API_KEY_INVALID") || msg.contains("API key") || status == 401 => told("המפתח אינו תקף. אפשר להחליף אותו בהגדרות ← חיפוש ← חיבור ל־AI."),
        403 => told(format!("Google אינו מאפשר להשתמש במפתח הזה: {msg}")),
        404 => told("המודל שנבחר אינו זמין יותר. אפשר לבחור מודל אחר בהגדרות ← חיפוש ← חיבור ל־AI."),
        // a free key's ration for this model is none at all: waiting does not help
        429 if no_free_ration(&e["details"], msg) => told("המודל שנבחר פתוח רק למפתח בתשלום, והמפתח שלך חינמי. אפשר לבחור בהגדרות ← חיפוש ← חיבור ל־AI מודל שאינו מסומן \"בתשלום\"."),
        429 => {
            let day = details.contains("PerDay");
            let secs = e["details"].as_array().into_iter().flatten().find_map(|d| d["retryDelay"].as_str()).and_then(|s| s.trim_end_matches('s').parse::<f64>().ok()).map(|s| s.ceil() as u64);
            match secs {
                _ if day => told("נגמרה המכסה היומית של המודל הזה במפתח שלך. אפשר לבחור מודל אחר בהגדרות, או להמשיך מחר."),
                Some(s) if s > 90 => told("נגמרה המכסה של המודל הזה במפתח שלך. אפשר לבחור מודל אחר בהגדרות, או לנסות מאוחר יותר."),
                s => Fail::Wait(s.unwrap_or(20).max(1)),
            }
        }
        500..=599 => Fail::Wait(5),
        _ => told(format!("Google החזיר שגיאה {status}: {msg}")),
    }
}

/// Whether the ration that ran out is a free key's ration of nothing.
fn no_free_ration(details: &Value, msg: &str) -> bool {
    let none = |v: &Value| v["quotaMetric"].as_str().is_some_and(|m| m.contains("free_tier")) && (v["quotaValue"] == "0" || v["quotaValue"] == 0);
    details.as_array().into_iter().flatten().filter_map(|d| d["violations"].as_array()).flatten().any(none) || (msg.contains("free_tier") && msg.split("limit: ").skip(1).any(|r| r.split(|c: char| !c.is_ascii_digit()).next() == Some("0")))
}

/// The models the key may use for a conversation, the newest first as the service lists them.
pub fn models(key: &str) -> Result<Vec<Model>> {
    let mut res = agent().get(format!("{}/v1beta/models?pageSize=1000", base())).header("x-goog-api-key", key).call().map_err(|_| anyhow!(NO_NET))?;
    let status = res.status().as_u16();
    let text = res.body_mut().with_config().limit(4 * 1024 * 1024).read_to_string().map_err(|_| anyhow!(NO_NET))?;
    if status != 200 {
        return Err(match refused(status, &text) {
            Fail::Told(t) => anyhow!(t),
            _ => anyhow!("השירות של Google עמוס כרגע. אפשר לנסות שוב בעוד רגע."),
        });
    }
    let v: Value = serde_json::from_str(&text).map_err(|_| anyhow!(NO_NET))?;
    Ok(chat_models(&v))
}

/// Of the service's whole list, the models that hold a conversation in words (never those of pictures, voice …, nor
/// Argon, which Google closed and serves with Carbon).
fn chat_models(v: &Value) -> Vec<Model> {
    const OTHER: &[&str] = &["image", "tts", "live", "audio", "embedding", "robotics", "computer-use", "deep-research", "customtools", "omni", "transcribe", "banana", "argon"];
    let mut out: Vec<Model> = v["models"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|m| m["supportedGenerationMethods"].as_array().is_some_and(|a| a.iter().any(|x| x == "generateContent")))
        .filter_map(|m| {
            let id = m["name"].as_str()?.strip_prefix("models/")?;
            let words = id.starts_with("gemini-") && !OTHER.iter().any(|o| id.contains(o));
            words.then(|| Model { id: id.to_string(), name: m["displayName"].as_str().unwrap_or(id).to_string(), paid: false })
        })
        .collect();
    // a picture model may be named so only for the user ("Nano Banana 3")
    out.retain(|m| !["banana", "transcribe"].iter().any(|o| m.name.to_lowercase().contains(o)));
    out.sort_by(|a, b| order(b).cmp(&order(a)).then_with(|| a.id.cmp(&b.id)));
    out
}
/// The number of a model, "gemini-3.8-flash" → (3, 8); none = a name that has no number.
fn number(id: &str) -> Option<(u32, u32)> {
    let n = id.strip_prefix("gemini-")?.split('-').next()?;
    let (a, b) = n.split_once('.').unwrap_or((n, "0"));
    Some((a.parse().ok()?, b.parse().ok()?))
}
/// The service's own names for its newest first, then a name with no number, then by the number.
fn order(m: &Model) -> (bool, (u32, u32)) {
    (m.id.ends_with("-latest"), number(&m.id).unwrap_or((u32::MAX, 0)))
}

/// Whether a model answers only a key that pays. The service's list does not tell, so it is by the family's name, as
/// Google's price list has it (aistudio.google.com/docs/pricing, read Dec 29 2026): Pro, Neon and Carbon have no free
/// ration; Flash, Flash-Lite, Helium and Hydrogen have one.
fn paid(id: &str) -> bool {
    id.split('-').any(|w| matches!(w, "pro" | "neon" | "carbon"))
}

/// Of these, the ones worth choosing between (the owner's wish, Dec 29 2026: a short list, nothing old): the
/// service's own names for its newest, the models of the newest generation, and of the ones before it only the newest
/// quick model and the newest light one. The one the user chose stays, whatever it is. By the names' form alone, so a
/// new generation takes the place of the one before by itself.
pub fn worth(all: &[Model], chosen: &str) -> Vec<Model> {
    let numbered = |m: &&Model| !m.id.contains("preview") && number(&m.id).is_some();
    let top = all.iter().filter(numbered).filter_map(|m| number(&m.id)).map(|n| n.0).max();
    let newest = |end: &str| all.iter().filter(numbered).filter(|m| m.id.ends_with(end)).max_by_key(|m| number(&m.id)).map(|m| m.id.as_str());
    let (quick, light) = (newest("-flash"), newest("-flash-lite"));
    let keep = |m: &Model| {
        let id = m.id.as_str();
        // "gemini-4-helium" beside "gemini-helium": one model under two names
        let twice = || id.strip_prefix("gemini-").and_then(|r| r.split_once('-')).is_some_and(|(_, name)| all.iter().any(|o| o.id.strip_prefix("gemini-") == Some(name)));
        match number(id) {
            _ if id == chosen => true,
            _ if id.contains("preview") => false,
            None => true,
            Some(_) if quick == Some(id) || light == Some(id) => true,
            Some(n) => Some(n.0) == top && !id.contains("flash") && !id.ends_with(|c: char| c.is_ascii_digit()) && !twice(),
        }
    };
    all.iter().filter(|m| keep(m)).map(|m| Model { paid: paid(&m.id), ..m.clone() }).collect()
}

/// The model used until the user chooses: the service's own name for its newest quick one, which is also of the
/// free ones; else the newest quick one it lists.
pub fn usual(models: &[Model]) -> String {
    let is = |f: &dyn Fn(&str) -> bool| models.iter().find(|m| f(&m.id)).map(|m| m.id.clone());
    is(&|i| i == "gemini-flash-latest").or_else(|| is(&|i| i.contains("flash") && !i.contains("lite") && !i.contains("preview"))).or_else(|| is(&|i| i.contains("flash"))).or_else(|| is(&|_| true)).unwrap_or_default()
}

/// The tools as this service takes them: a tool with no arguments has no `parameters` at all.
fn declarations(tools: &Value) -> Value {
    let one = |t: &Value| {
        let mut d = json!({ "name": t["name"], "description": t["description"] });
        if t["inputSchema"]["properties"].as_object().is_some_and(|p| !p.is_empty()) {
            d["parameters"] = t["inputSchema"].clone();
        }
        d
    };
    tools.as_array().into_iter().flatten().map(one).collect()
}

/// One question to the model, with everything said so far: the parts of its answer, exactly as they came (the
/// service asks for them back so, their signatures in their places). `tools`: none = it must answer in words now.
pub(super) fn ask(key: &str, model: &str, system: &str, contents: &[Value], tools: Option<&Value>, run: &Run) -> std::result::Result<Vec<Value>, Fail> {
    let mut body = json!({ "systemInstruction": { "parts": [{ "text": system }] }, "contents": contents });
    if let Some(t) = tools {
        body["tools"] = json!([{ "functionDeclarations": declarations(t) }]);
    }
    let res = agent().post(format!("{}/v1beta/models/{model}:streamGenerateContent?alt=sse", base())).header("x-goog-api-key", key).header("Content-Type", "application/json").send(body.to_string());
    if run.stopped() {
        return Err(Fail::Stopped);
    }
    let mut res = res.map_err(|_| told(NO_NET))?;
    let status = res.status().as_u16();
    if status != 200 {
        let text = res.body_mut().with_config().limit(1024 * 1024).read_to_string().unwrap_or_default();
        return Err(refused(status, &text));
    }
    let mut parts: Vec<Value> = vec![];
    let mut finish = String::new();
    for line in BufReader::new(res.into_body().into_reader()).lines() {
        if run.stopped() {
            return Err(Fail::Stopped);
        }
        let line = line.map_err(|_| told("החיבור נותק באמצע התשובה. אפשר לשאול שוב."))?;
        let Some(data) = line.strip_prefix("data:") else { continue };
        let Ok(v) = serde_json::from_str::<Value>(data.trim()) else { continue };
        if v["error"].is_object() {
            return Err(refused(v["error"]["code"].as_u64().unwrap_or(500) as u16, data));
        }
        if let Some(b) = v["promptFeedback"]["blockReason"].as_str() {
            return Err(told(format!("Google סירב לענות על השאלה ({b}).")));
        }
        let c = &v["candidates"][0];
        for p in c["content"]["parts"].as_array().into_iter().flatten() {
            if let (Some(t), false) = (p["text"].as_str(), p["thought"] == true) {
                run.say(t);
            }
            parts.push(p.clone());
        }
        if let Some(f) = c["finishReason"].as_str() {
            finish = f.to_string();
        }
    }
    let some = parts.iter().any(|p| p["functionCall"].is_object() || p["text"].as_str().is_some_and(|t| !t.trim().is_empty() && p["thought"] != true));
    match finish.as_str() {
        _ if some => Ok(parts),
        // a call it did not manage to write, or nothing at all: asked again
        "MALFORMED_FUNCTION_CALL" | "UNEXPECTED_TOOL_CALL" | "STOP" | "" => Err(Fail::Wait(1)),
        "MAX_TOKENS" => Err(told("התשובה ארוכה מדי למודל. אפשר לשאול שאלה ממוקדת יותר.")),
        f => Err(told(format!("Google הפסיק את התשובה ({f})."))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_offered_is_short_and_new() {
        let name = |id: &str| match id {
            "gemini-pic-3" => "Nano Banana 3".to_string(),
            _ => id.replace('-', " "),
        };
        let ids = [
            "gemini-pro-latest", "gemini-flash-lite-latest", "gemini-flash-latest", "gemini-transcribe-1", "gemini-pic-3", "gemini-helium", "gemini-4-neon", "gemini-4-hydrogen", "gemini-4-helium", "gemini-4-carbon", "gemini-4-argon",
            "gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.5-transcribe", "gemini-3.5-flash-lite", "gemini-3.5-flash", "gemini-3.1-pro-preview", "gemini-3.1-flash-lite", "gemini-2.5-pro",
        ];
        let v = json!({ "models": ids.map(|id| json!({ "name": format!("models/{id}"), "displayName": name(id), "supportedGenerationMethods": ["generateContent"] })) });
        let all = chat_models(&v);
        let got = |chosen: &str| worth(&all, chosen).into_iter().map(|m| m.id).collect::<Vec<_>>();
        let short = ["gemini-flash-latest", "gemini-flash-lite-latest", "gemini-pro-latest", "gemini-helium", "gemini-4-carbon", "gemini-4-hydrogen", "gemini-4-neon", "gemini-3.8-flash", "gemini-3.5-flash-lite"];
        assert_eq!(got("gemini-flash-latest"), short);
        let pay: Vec<String> = worth(&all, "").into_iter().filter(|m| m.paid).map(|m| m.id).collect();
        assert_eq!(pay, ["gemini-pro-latest", "gemini-4-carbon", "gemini-4-neon"]);
        // an older one the user chose stays until he chooses another
        assert_eq!(got("gemini-2.5-pro").last().unwrap(), "gemini-2.5-pro");
        assert_eq!(got("gemini-2.5-pro").len(), short.len() + 1);
    }

    #[test]
    fn the_models_of_a_conversation_and_the_usual_one() {
        let m = |id: &str, how: &str| json!({ "name": format!("models/{id}"), "displayName": id, "supportedGenerationMethods": [how] });
        let v = json!({ "models": [m("gemini-3.5-flash-lite", "generateContent"), m("gemini-3.8-flash", "generateContent"), m("gemini-3-pro-image", "generateContent"), m("gemini-embedding-1", "embedContent"), m("gemma-4", "generateContent")] });
        let got = chat_models(&v);
        assert_eq!(got.iter().map(|m| m.id.as_str()).collect::<Vec<_>>(), ["gemini-3.8-flash", "gemini-3.5-flash-lite"]);
        assert_eq!(usual(&got), "gemini-3.8-flash");
        let mut more = got.clone();
        more.push(Model { id: "gemini-flash-latest".into(), name: "x".into(), paid: false });
        assert_eq!(usual(&more), "gemini-flash-latest");
        assert_eq!(usual(&[]), "");
    }

    #[test]
    fn what_a_refusal_means() {
        let e = |status: u16, details: Value| refused(status, &json!({ "error": { "code": status, "message": "m", "details": details } }).to_string());
        assert!(matches!(e(400, json!([{ "reason": "API_KEY_INVALID" }])), Fail::Told(t) if t.contains("אינו תקף")));
        assert!(matches!(e(429, json!([{ "retryDelay": "12.4s" }])), Fail::Wait(13)));
        assert!(matches!(e(429, json!([{ "violations": [{ "quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier" }] }, { "retryDelay": "12s" }])), Fail::Told(t) if t.contains("היומית")));
        // a free key with a model that has no free ration: told, never waited for
        let none = |n: &str| json!([{ "violations": [{ "quotaMetric": "generativelanguage.googleapis.com/generate_content_free_tier_requests", "quotaValue": n }] }, { "retryDelay": "12s" }]);
        assert!(matches!(e(429, none("0")), Fail::Told(t) if t.contains("בתשלום")));
        assert!(matches!(e(429, none("10")), Fail::Wait(12)));
        let said = |n: &str| refused(429, &json!({ "error": { "message": format!("* Quota exceeded for metric: x/generate_content_free_tier_requests, limit: {n}, model: m") } }).to_string());
        assert!(matches!(said("0"), Fail::Told(_)));
        assert!(matches!(said("20"), Fail::Wait(_)));
        assert!(matches!(e(503, json!([])), Fail::Wait(_)));
        // a filter's page is no answer of the service
        assert!(matches!(refused(418, "<html>"), Fail::Told(t) if t.contains("סינון")));
    }

    #[test]
    fn a_tool_with_no_arguments_has_no_parameters() {
        let d = declarations(&super::super::tools());
        let d = d.as_array().unwrap();
        assert_eq!(d.len(), 9);
        for t in d {
            assert!(t.get("parameters").is_none_or(|p| !p["properties"].as_object().unwrap().is_empty()), "{t}");
        }
    }
}
