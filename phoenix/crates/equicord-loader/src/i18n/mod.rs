//! The language of Mochicord's own menus. Texts are written in English in the code and `es.tsv` holds their Spanish, one
//! per line as `English<tab>Spanish`. A `{}` stands for the part that changes. A text without a line stays in English.

pub mod native;

use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::api::settings_model;

pub const LANGUAGE_KEY: &str = "language";
// Discord's language is decoded from its settings, too slow to do for every text.
const CHECK_AGAIN: Duration = Duration::from_secs(2);

static CHECKED: Mutex<Option<(Instant, bool)>> = Mutex::new(None);

struct Table {
    exact: HashMap<&'static str, &'static str>,
    // What comes before and after the `{}`, in English and in Spanish.
    templates: Vec<[&'static str; 4]>,
}

fn unescape(text: &'static str) -> &'static str {
    if text.contains("\\n") {
        // Leaked once for each of the few lines with a line break.
        String::leak(text.replace("\\n", "\n"))
    } else {
        text
    }
}

fn table() -> &'static Table {
    static TABLE: OnceLock<Table> = OnceLock::new();
    TABLE.get_or_init(|| {
        let mut table = Table {
            exact: HashMap::new(),
            templates: Vec::new(),
        };
        for (english, spanish) in include_str!("es.tsv").lines().filter_map(|line| line.split_once('\t')) {
            let (english, spanish) = (unescape(english), unescape(spanish));
            table.exact.insert(english, spanish);
            // A short start such as "By ", or one in lowercase such as "left ", would also match what people write.
            if let (Some((before, after)), Some((start, end))) = (english.split_once("{}"), spanish.split_once("{}"))
                && before.len() > 3
                && !before.starts_with(char::is_lowercase)
            {
                table.templates.push([before, after, start, end]);
            }
        }
        table
    })
}

fn discord_is_spanish() -> bool {
    use crate::plugin_api::user_settings;
    if user_settings::get_proto().is_null() {
        return system_is_spanish();
    }
    user_settings::get_setting("localization", "locale")
        .as_str()
        .is_some_and(|locale| locale.starts_with("es"))
}

/// Before Discord signs in, the language of Windows.
#[cfg(all(windows, not(test)))]
fn system_is_spanish() -> bool {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetUserDefaultUILanguage() -> u16;
    }
    const SPANISH: u16 = 0x0a;
    // SAFETY: the call takes nothing and returns a language id, whose low ten bits are the language.
    unsafe { GetUserDefaultUILanguage() & 0x3ff == SPANISH }
}

#[cfg(not(all(windows, not(test))))]
fn system_is_spanish() -> bool {
    false
}

fn spanish() -> bool {
    let checked = *CHECKED.lock().unwrap_or_else(|err| err.into_inner());
    if let Some((at, spanish)) = checked
        && at.elapsed() < CHECK_AGAIN
    {
        return spanish;
    }
    let chosen = settings_model::value(LANGUAGE_KEY);
    let now = match chosen.as_ref().and_then(serde_json::Value::as_str) {
        Some("es") => true,
        Some("en") => false,
        _ => discord_is_spanish(),
    };
    *CHECKED.lock().unwrap_or_else(|err| err.into_inner()) = Some((Instant::now(), now));
    if checked.is_some_and(|(_, before)| before != now) {
        // The name of the section lives in Phoenix's own table.
        let _ = crate::plugin_api::notifications::run_on_app(|_| crate::components::settings::apply_section_location());
    }
    now
}

/// Look at the setting again for the next text.
pub fn refresh() {
    *CHECKED.lock().unwrap_or_else(|err| err.into_inner()) = None;
}

/// The Spanish of `text`, whatever language is chosen.
pub fn spanish_for(text: &str) -> Option<Cow<'static, str>> {
    let table = table();
    // Some button labels leave room for an icon with wide spaces.
    let core = text.trim();
    if core.is_empty() {
        return None;
    }
    let found = match table.exact.get(core) {
        Some(&spanish) => Cow::Borrowed(spanish),
        None => table.templates.iter().find_map(|[before, after, start, end]| {
            let middle = core.strip_prefix(before)?.strip_suffix(after)?;
            Some(Cow::Owned(format!("{start}{middle}{end}")))
        })?,
    };
    if core.len() == text.len() {
        return Some(found);
    }
    let start = text.len() - text.trim_start().len();
    let end = start + core.len();
    Some(Cow::Owned(format!("{}{found}{}", &text[..start], &text[end..])))
}

/// `text` in the chosen language.
pub fn tr(text: &str) -> Cow<'_, str> {
    if !spanish() {
        return Cow::Borrowed(text);
    }
    spanish_for(text).unwrap_or(Cow::Borrowed(text))
}

/// "10 minutes ago" or "in 2 hours" in the language of the menus.
pub fn tr_relative(text: &str) -> String {
    if !spanish() {
        return text.to_owned();
    }
    let (span, before) = match (text.strip_suffix(" ago"), text.strip_prefix("in ")) {
        (Some(span), _) => (span, "hace"),
        (_, Some(span)) => (span, "en"),
        _ => return text.to_owned(),
    };
    let span = [
        ("a few seconds", "unos segundos"),
        ("a minute", "un minuto"),
        ("an hour", "una hora"),
        ("a day", "un d\u{ed}a"),
        ("a month", "un mes"),
        ("a year", "un a\u{f1}o"),
        ("minutes", "minutos"),
        ("hours", "horas"),
        ("days", "d\u{ed}as"),
        ("months", "meses"),
        ("years", "a\u{f1}os"),
    ]
    .iter()
    .find_map(|(english, spanish)| Some(format!("{}{spanish}", span.strip_suffix(english)?)))
    .unwrap_or_else(|| span.to_owned());
    format!("{before} {span}")
}

/// `tr` for texts that a person may have written, where a word such as "now" stays as it is.
pub fn tr_shown(text: &str) -> Cow<'_, str> {
    if text.starts_with(char::is_lowercase) && !text.contains(char::is_whitespace) {
        return Cow::Borrowed(text);
    }
    tr(text)
}

/// `tr` for whole texts that Phoenix keeps by pointer.
pub fn tr_static(text: &'static str) -> &'static str {
    if !spanish() {
        return text;
    }
    table().exact.get(text).copied().unwrap_or(text)
}

/// How much wider `text` gets in the chosen language.
pub fn width_ratio(text: &str) -> f32 {
    let letters = |text: &str| text.trim().chars().count().max(1) as f32;
    letters(&tr(text)) / letters(text)
}

#[cfg(test)]
mod tests {
    use super::{spanish_for, table};

    #[test]
    fn every_line_has_both_languages_and_the_same_gaps() {
        let lines = include_str!("es.tsv").lines().count();
        assert_eq!(table().exact.len(), lines);
        for (english, spanish) in &table().exact {
            assert!(!english.is_empty() && !spanish.is_empty(), "{english:?}: {spanish:?}");
            assert_eq!(
                english.matches("{}").count(),
                spanish.matches("{}").count(),
                "{english}"
            );
        }
    }

    #[test]
    fn whole_texts_templates_and_wide_spaces_are_translated() {
        assert_eq!(spanish_for("Themes").as_deref(), Some("Temas"));
        assert_eq!(
            spanish_for("Settings for Streaks have been reset.").as_deref(),
            Some("Se restablecieron los ajustes de Streaks.")
        );
        assert_eq!(
            spanish_for("\u{2003}\u{2002}Notification Log").as_deref(),
            Some("\u{2003}\u{2002}Notificaciones")
        );
    }

    #[test]
    fn what_people_write_is_left_alone() {
        for text in ["", "  ", "hello there", "By the way", "left the house", "\u{2026}"] {
            assert_eq!(spanish_for(text), None, "{text:?}");
        }
    }
}
