//! Discord's own texts, back from the language on screen to English.
//!
//! Phoenix ships one block of zero-terminated texts per language, one after the other and all in the same order. The
//! distance in texts between two languages is therefore the same for every text, and the English of a text sits at the
//! same place of the English block.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::utils::image::Image;

const LOCALES: [&str; 30] = [
    "bg", "cs", "da", "de", "el", "en-GB", "es-419", "es-ES", "fi", "fr", "hi", "hr", "hu", "it", "ja", "ko", "lt",
    "nl", "no", "pl", "pt-BR", "ro", "ru", "sv-SE", "th", "tr", "uk", "vi", "zh-CN", "zh-TW",
];
const ENGLISH: usize = 5;
const ENGLISH_ANCHOR: &[u8] = b"\0Copy User ID\0Copy Image Link\0";
const SPANISH_ANCHOR: &[u8] = b"\0Copiar ID del usuario\0Copiar enlace de imagen\0";
// Far more than the texts of one language, so that a build with another layout is refused.
const MOST_TEXTS: usize = 20_000;
const LONGEST_LABEL: usize = 80;
const CHECK_AGAIN: Duration = Duration::from_secs(2);

struct Blocks {
    bytes: &'static [u8],
    // Of the anchor text in the English block.
    english: usize,
    // Texts per language.
    stride: usize,
}

type Labels = HashMap<&'static str, Vec<&'static str>>;

static BLOCKS: OnceLock<Blocks> = OnceLock::new();
static TABLES: Mutex<Vec<(usize, &'static Labels)>> = Mutex::new(Vec::new());
static CURRENT: Mutex<Option<(Instant, Option<usize>)>> = Mutex::new(None);

fn locate(image: &Image) -> Result<(usize, usize, usize), String> {
    let english = match image.find(ENGLISH_ANCHOR)[..] {
        [at] => at + 1,
        ref found => return Err(format!("{} English blocks", found.len())),
    };
    let spanish = image.find(SPANISH_ANCHOR);
    let [first, second] = spanish[..] else {
        return Err(format!("{} Spanish blocks", spanish.len()));
    };
    let texts = |from: usize, to: usize| {
        let bytes = image.read(from, to.checked_sub(from)?)?;
        Some(bytes.iter().filter(|&&byte| byte == 0).count())
    };
    let stride = texts(english, first + 1).ok_or("the blocks are in another order")?;
    if texts(first + 1, second + 1) != Some(stride) || !(100..MOST_TEXTS).contains(&stride) {
        return Err("the languages do not line up".to_owned());
    }
    Ok((english, second + 1, stride))
}

/// The start of the text `count` texts before (negative) or after `at`.
fn walk(bytes: &[u8], mut at: usize, count: isize) -> Option<usize> {
    for _ in 0..count.unsigned_abs() {
        at = if count < 0 {
            let end = at.checked_sub(1)?;
            bytes[..end].iter().rposition(|&byte| byte == 0)? + 1
        } else {
            at + bytes.get(at..)?.iter().position(|&byte| byte == 0)? + 1
        };
    }
    Some(at)
}

fn text(bytes: &[u8], at: usize) -> Option<&str> {
    let rest = bytes.get(at..)?;
    std::str::from_utf8(&rest[..rest.iter().position(|&byte| byte == 0)?]).ok()
}

fn read_table(blocks: &'static Blocks, locale: usize) -> Labels {
    let mut labels = Labels::new();
    let stride = blocks.stride as isize;
    // Where the blocks begin is not marked, so a whole stride to each side of the anchor is read. That runs into the
    // Greek before the English, which is told apart by its letters, and into the Spanish after it, which only adds a
    // later candidate.
    for direction in [-1, 1] {
        let mut english = Some(blocks.english);
        let mut local = walk(
            blocks.bytes,
            blocks.english,
            (locale as isize - ENGLISH as isize) * stride,
        );
        for _ in 0..stride {
            let (Some(en), Some(lo)) = (english, local) else { break };
            if let (Some(en), Some(lo)) = (text(blocks.bytes, en), text(blocks.bytes, lo))
                && !en.is_empty()
                && !lo.is_empty()
                && en.len() <= LONGEST_LABEL
                && !en.chars().any(|c| c.is_alphabetic() && !c.is_ascii())
            {
                let known = labels.entry(lo).or_default();
                if !known.contains(&en) {
                    known.push(en);
                }
            }
            english = walk(blocks.bytes, en, direction);
            local = walk(blocks.bytes, lo, direction);
        }
    }
    labels
}

fn table(locale: usize) -> Option<&'static Labels> {
    let blocks = BLOCKS.get()?;
    let mut tables = TABLES.lock().unwrap_or_else(|err| err.into_inner());
    if let Some((_, labels)) = tables.iter().find(|(known, _)| *known == locale) {
        return Some(labels);
    }
    // One per language that Discord is shown in while it runs.
    let labels: &'static Labels = Box::leak(Box::new(read_table(blocks, locale)));
    tables.push((locale, labels));
    Some(labels)
}

fn locale_index(locale: &str) -> Option<usize> {
    LOCALES.iter().position(|known| known.eq_ignore_ascii_case(locale))
}

#[cfg(all(windows, not(test)))]
fn system_locale() -> Option<usize> {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GetUserDefaultLocaleName(name: *mut u16, len: i32) -> i32;
    }
    let mut name = [0u16; 85];
    // SAFETY: the buffer has the documented length and the call returns how much of it is used, with its zero.
    let len = unsafe { GetUserDefaultLocaleName(name.as_mut_ptr(), name.len() as i32) };
    let name = String::from_utf16_lossy(&name[..usize::try_from(len).ok()?.checked_sub(1)?]);
    let language = name.split('-').next()?;
    locale_index(&name).or_else(|| match language {
        "en" => None,
        "es" => locale_index("es-419"),
        "nb" | "nn" => locale_index("no"),
        _ => LOCALES
            .iter()
            .position(|known| known.split('-').next() == Some(language)),
    })
}

#[cfg(not(all(windows, not(test))))]
fn system_locale() -> Option<usize> {
    None
}

fn current() -> Option<usize> {
    use crate::plugin_api::user_settings;
    let mut current = CURRENT.lock().unwrap_or_else(|err| err.into_inner());
    if let Some((at, locale)) = *current
        && at.elapsed() < CHECK_AGAIN
    {
        return locale;
    }
    let chosen = if user_settings::get_proto().is_null() {
        None
    } else {
        user_settings::get_setting("localization", "locale")
            .as_str()
            .map(str::to_owned)
    };
    let locale = match chosen.as_deref() {
        Some(locale) if !locale.is_empty() => locale_index(locale),
        _ => system_locale(),
    };
    *current = Some((Instant::now(), locale));
    locale
}

/// The English texts that Discord shows as `label` in the current language. Empty when it is shown in English.
pub fn english(label: &str) -> &'static [&'static str] {
    current()
        .and_then(table)
        .and_then(|labels| labels.get(label))
        .map_or(&[], Vec::as_slice)
}

fn same(a: &str, b: &str) -> bool {
    a.eq_ignore_ascii_case(b)
        || (a.to_ascii_lowercase().contains("our")
            && a.to_ascii_lowercase()
                .replace("favour", "favor")
                .replace("colour", "color")
                == b.to_ascii_lowercase())
}

/// Whether `label`, as Discord shows it, is the English text `needle`.
pub fn is(label: &str, needle: &str) -> bool {
    same(label, needle) || english(label).iter().any(|text| same(text, needle))
}

/// The code of the language Discord is shown in, such as `es-419`.
pub fn code() -> &'static str {
    current().map_or("en-US", |locale| LOCALES[locale])
}

/// What `label` says in English, or itself.
pub fn in_english(label: &str) -> &str {
    english(label).first().copied().unwrap_or(label)
}

pub fn install(image: &Image) -> String {
    match locate(image) {
        Ok((english, last, stride)) => {
            // SAFETY: the blocks are in the read-only data of Phoenix, which stays loaded while the process lives.
            let whole = unsafe { std::slice::from_raw_parts(image.base as *const u8, image.size) };
            // Two languages fit between both anchors. The longest alphabets take three times that room.
            let room = (last - english) / 2;
            let start = (english - image.base).saturating_sub(room * (ENGLISH + 2) * 2);
            let end = (english - image.base + room * LOCALES.len() * 3).min(image.size);
            let Some(bytes) = image.read(image.base + start, end - start).map(|_| &whole[start..end]) else {
                return "discord texts: the blocks are not readable".to_owned();
            };
            let _ = BLOCKS.set(Blocks {
                bytes,
                english: english - image.base - start,
                stride,
            });
            format!("discord texts: {} languages of {stride} texts", LOCALES.len())
        }
        Err(error) => format!("discord texts: only English menus are recognised, {error}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::utils::image::testing::load;

    #[test]
    fn menu_labels_come_back_to_english_from_every_language() {
        let Some((memory, image)) = load("EQUICORD_TEST_PE") else {
            return;
        };
        std::mem::forget(memory);
        let status = install(&image);
        assert!(status.contains("30 languages"), "{status}");
        for (locale, shown, english) in [
            ("es-ES", "Copiar ID del usuario", "Copy User ID"),
            ("es-ES", "Copiar texto", "Copy Text"),
            ("es-ES", "Marcar como leído", "Mark As Read"),
            ("es-419", "Copiar ID del servidor", "Copy Server ID"),
            ("de", "Nutzer-ID kopieren", "Copy User ID"),
            ("ja", "ユーザーIDをコピー", "Copy User ID"),
            ("bg", "Копиране на ID на потребител", "Copy User ID"),
            ("zh-TW", "複製使用者 ID", "Copy User ID"),
        ] {
            let labels = table(locale_index(locale).unwrap()).unwrap();
            assert!(
                labels
                    .get(shown)
                    .is_some_and(|texts| texts[0].eq_ignore_ascii_case(english)),
                "{locale}: {shown} is {:?}",
                labels.get(shown)
            );
        }
        for (locale, name) in LOCALES.iter().enumerate() {
            let labels = table(locale).unwrap();
            for english in ["Copy User ID", "Mark As Read", "Copy Text", "Leave Server", "Reply"] {
                assert!(
                    labels.values().flatten().any(|text| text.eq_ignore_ascii_case(english)),
                    "{name}: no {english}"
                );
            }
        }
    }

    #[test]
    fn british_spelling_is_the_same_label() {
        assert!(same("Unfavourite GIF", "Unfavorite GIF"));
        assert!(!same("Your GIF", "GIF"));
    }
}
