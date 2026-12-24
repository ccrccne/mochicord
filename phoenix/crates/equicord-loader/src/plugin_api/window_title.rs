// Mochicord, Copyright (c) 2026 ccrccne
// SPDX-License-Identifier: GPL-3.0-or-later

//! Puts another name where Phoenix's window title says Discord, and keeps it there as Phoenix changes the title.

use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::{Mutex, Once, PoisonError};

use serde_json::Value;

use crate::plugins::natives;
use crate::taskbar_icon::Message;

type Handle = *mut c_void;
type Event = extern "system" fn(Handle, u32, Handle, i32, i32, u32, u32);

const NAME_CHANGE: u32 = 0x800C;
const TITLE_MAX: usize = 512;

#[link(name = "user32")]
unsafe extern "system" {
    fn EnumWindows(callback: extern "system" fn(Handle, isize) -> i32, data: isize) -> i32;
    fn GetAncestor(window: Handle, kind: u32) -> Handle;
    fn GetMessageW(message: *mut Message, window: Handle, first: u32, last: u32) -> i32;
    fn GetWindowTextW(window: Handle, text: *mut u16, max: i32) -> i32;
    fn GetWindowThreadProcessId(window: Handle, process: *mut u32) -> u32;
    fn IsWindowVisible(window: Handle) -> i32;
    fn SetWindowTextW(window: Handle, text: *const u16) -> i32;
    fn SetWinEventHook(
        first: u32,
        last: u32,
        module: Handle,
        event: Event,
        process: u32,
        thread: u32,
        flags: u32,
    ) -> Handle;
}

#[derive(Default)]
struct Titles {
    name: Option<String>,
    /// What Phoenix wrote and what replaced it, by window.
    replaced: HashMap<usize, (String, String)>,
}

static TITLES: Mutex<Option<Titles>> = Mutex::new(None);

fn titled(name: &str, title: &str) -> String {
    match title.strip_prefix("Discord") {
        Some(rest) if !rest.starts_with(char::is_alphanumeric) => format!("{name}{rest}"),
        _ => format!("{name} | {title}"),
    }
}

impl Titles {
    /// The title that the window should have instead of `current`, if any.
    fn change(&mut self, window: usize, current: &str) -> Option<String> {
        let native = match self.replaced.get(&window) {
            Some((native, ours)) if ours == current => native.clone(),
            _ => current.to_owned(),
        };
        let wanted = match &self.name {
            Some(name) => titled(name, &native),
            None => native.clone(),
        };
        if self.name.is_some() {
            self.replaced.insert(window, (native, wanted.clone()));
        } else {
            self.replaced.remove(&window);
        }
        (wanted != current).then_some(wanted)
    }
}

extern "system" fn refresh(window: Handle, _: isize) -> i32 {
    let (mut process, mut text) = (0, [0u16; TITLE_MAX]);
    // SAFETY: these calls only read the live window that Windows passed, into locals of the given size.
    let len = unsafe {
        GetWindowThreadProcessId(window, &mut process);
        if process != std::process::id() || IsWindowVisible(window) == 0 {
            return 1;
        }
        GetWindowTextW(window, text.as_mut_ptr(), TITLE_MAX as i32)
    };
    // Phoenix's helper windows have no title.
    if len <= 0 {
        return 1;
    }
    let current = String::from_utf16_lossy(&text[..len as usize]);
    let wanted = TITLES
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .as_mut()
        .and_then(|titles| titles.change(window as usize, &current));
    if let Some(wanted) = wanted {
        let wanted: Vec<u16> = wanted.encode_utf16().take(TITLE_MAX - 1).chain([0]).collect();
        // SAFETY: the text ends in a zero and outlives the call.
        unsafe { SetWindowTextW(window, wanted.as_ptr()) };
    }
    1
}

extern "system" fn renamed(_: Handle, _: u32, window: Handle, object: i32, child: i32, _: u32, _: u32) {
    // SAFETY: Windows passes the window whose name changed, and 2 asks for its top window.
    if object == 0 && child == 0 && !window.is_null() && unsafe { GetAncestor(window, 2) } == window {
        refresh(window, 0);
    }
}

fn set(name: Option<String>) {
    static WATCH: Once = Once::new();
    {
        let mut titles = TITLES.lock().unwrap_or_else(PoisonError::into_inner);
        if name.is_none() && titles.is_none() {
            return;
        }
        titles.get_or_insert_default().name = name;
    }
    WATCH.call_once(|| {
        std::thread::spawn(|| {
            // SAFETY: Windows delivers these events on this thread while it takes messages.
            unsafe {
                let hook = SetWinEventHook(
                    NAME_CHANGE,
                    NAME_CHANGE,
                    std::ptr::null_mut(),
                    renamed,
                    std::process::id(),
                    0,
                    0,
                );
                if hook.is_null() {
                    return crate::log("window title: Windows does not tell when the title changes");
                }
                let mut message = std::mem::MaybeUninit::uninit();
                while GetMessageW(message.as_mut_ptr(), std::ptr::null_mut(), 0, 0) > 0 {}
            }
        });
    });
    // Changing a title waits for the thread that owns the window, which the caller must not do.
    std::thread::spawn(|| {
        // SAFETY: Windows passes each top window to the callback.
        unsafe { EnumWindows(refresh, 0) }
    });
}

pub fn install() {
    natives::register("setWindowName", |args| {
        set(args[0]
            .as_str()
            .map(str::trim)
            .filter(|name| !name.is_empty())
            .map(|name| name.chars().filter(|char| !char.is_control()).take(100).collect()));
        Ok(Value::Null)
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn puts_the_name_in_place_of_discord_and_gives_the_title_back() {
        assert_eq!(titled("Mochi", "Discord"), "Mochi");
        assert_eq!(titled("Mochi", "Discord | #chat"), "Mochi | #chat");
        assert_eq!(titled("Mochi", "Discords | #chat"), "Mochi | Discords | #chat");
        assert_eq!(titled("Mochi", "#chat - Discord"), "Mochi | #chat - Discord");

        let mut titles = Titles {
            name: Some("Mochi".to_owned()),
            ..Titles::default()
        };
        assert_eq!(titles.change(1, "Discord | a").as_deref(), Some("Mochi | a"));
        // The event of its own change asks for nothing more.
        assert_eq!(titles.change(1, "Mochi | a"), None);
        assert_eq!(titles.change(1, "Discord | b").as_deref(), Some("Mochi | b"));
        titles.name = Some("Star".to_owned());
        assert_eq!(titles.change(1, "Mochi | b").as_deref(), Some("Star | b"));
        titles.name = None;
        assert_eq!(titles.change(1, "Star | b").as_deref(), Some("Discord | b"));
        assert_eq!(titles.change(1, "Discord | b"), None);
    }
}
