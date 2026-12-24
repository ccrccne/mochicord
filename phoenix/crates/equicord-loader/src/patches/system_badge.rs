//! `NoSystemBadge` on Windows: keeps the unread count off the taskbar button.

use std::ffi::c_void;
use std::ptr::null_mut;
use std::sync::atomic::{AtomicUsize, Ordering};

use crate::api::settings_model;
use crate::utils::hook::Hook;

type Method = usize;
type SetOverlayIcon = unsafe extern "system" fn(*mut TaskbarList, *mut c_void, *mut c_void, *const u16) -> i32;

const ENABLED: &str = "plugins.NoSystemBadge.enabled";
const IN_PROCESS: u32 = 1;

static SET_OVERLAY_ICON: AtomicUsize = AtomicUsize::new(0);
static WINDOW: AtomicUsize = AtomicUsize::new(0);

#[repr(C)]
struct Guid(u32, u16, u16, [u8; 8]);

const TASKBAR_LIST: Guid = Guid(
    0x56fdf344,
    0xfd6d,
    0x11d0,
    [0x95, 0x8a, 0x00, 0x60, 0x97, 0xc9, 0xa0, 0x90],
);
const ITASKBAR_LIST3: Guid = Guid(
    0xea1afb91,
    0x9e28,
    0x4b86,
    [0x90, 0xe9, 0x9e, 0x9f, 0x8a, 0x5e, 0xef, 0xaf],
);

#[repr(C)]
struct TaskbarList {
    methods: *const Methods,
}

#[repr(C)]
struct Methods {
    before: [Method; 18],
    set_overlay_icon: Method,
}

#[link(name = "ole32")]
unsafe extern "system" {
    fn CoInitializeEx(reserved: *mut c_void, flags: u32) -> i32;
    fn CoCreateInstance(
        class: *const Guid,
        outer: *mut c_void,
        context: u32,
        iid: *const Guid,
        object: *mut *mut c_void,
    ) -> i32;
}

/// The instance is kept for good, so the library with the hooked method stays loaded.
fn taskbar_list() -> Result<*mut TaskbarList, String> {
    let mut list: *mut c_void = null_mut();
    // SAFETY: called on a thread of ours, and `list` receives an ITaskbarList3 or stays null.
    let status = unsafe {
        CoInitializeEx(null_mut(), 2);
        CoCreateInstance(&TASKBAR_LIST, null_mut(), IN_PROCESS, &ITASKBAR_LIST3, &mut list)
    };
    if status < 0 || list.is_null() {
        return Err(format!("no taskbar list ({status:#x})"));
    }
    Ok(list.cast())
}

fn original() -> SetOverlayIcon {
    // SAFETY: set to the trampoline of SetOverlayIcon before its entry is patched.
    unsafe { std::mem::transmute(SET_OVERLAY_ICON.load(Ordering::Acquire)) }
}

unsafe extern "system" fn detour(
    list: *mut TaskbarList,
    window: *mut c_void,
    icon: *mut c_void,
    text: *const u16,
) -> i32 {
    WINDOW.store(window as usize, Ordering::Relaxed);
    let icon = if settings_model::get_or(ENABLED, false) {
        null_mut()
    } else {
        icon
    };
    // SAFETY: the caller's own arguments, and a null icon removes the overlay.
    unsafe { original()(list, window, icon, text) }
}

fn on_setting_change(path: &str) {
    let window = WINDOW.load(Ordering::Relaxed);
    if path != ENABLED || window == 0 || !settings_model::get_or(ENABLED, false) {
        return;
    }
    std::thread::spawn(move || {
        if let Ok(list) = taskbar_list() {
            // SAFETY: `list` is alive, a stale window only makes the call fail.
            unsafe { original()(list, window as *mut c_void, null_mut(), std::ptr::null()) };
        }
    });
}

pub fn install() {
    std::thread::spawn(|| {
        let hooked = taskbar_list().and_then(|list| {
            // SAFETY: `list` is a live ITaskbarList3, whose method 18 is SetOverlayIcon with the detour's signature.
            unsafe {
                let target = (*(*list).methods).set_overlay_icon;
                Hook::install(target, detour as *const () as usize, &SET_OVERLAY_ICON)
            }
        });
        match hooked {
            Ok(hook) => {
                std::mem::forget(hook);
                settings_model::on_change(on_setting_change);
                crate::log("NoSystemBadge: hooked the taskbar overlay icon");
            }
            Err(err) => crate::log(&format!("NoSystemBadge: {err}")),
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_overlay_icon_is_dropped_only_while_the_plugin_is_on() {
        static LAST: AtomicUsize = AtomicUsize::new(0);
        unsafe extern "system" fn record(_: *mut TaskbarList, _: *mut c_void, icon: *mut c_void, _: *const u16) -> i32 {
            LAST.store(icon as usize, Ordering::Relaxed);
            0
        }
        SET_OVERLAY_ICON.store(record as *const () as usize, Ordering::Release);
        for (on, seen) in [(false, 7), (true, 0)] {
            settings_model::set(ENABLED, on);
            // SAFETY: `record` only reads the icon as a number.
            unsafe {
                detour(
                    null_mut(),
                    std::ptr::without_provenance_mut(1),
                    std::ptr::without_provenance_mut(7),
                    std::ptr::null(),
                )
            };
            assert_eq!(LAST.load(Ordering::Relaxed), seen);
        }
        settings_model::set(ENABLED, false);
        SET_OVERLAY_ICON.store(0, Ordering::Release);
    }

    #[test]
    fn windows_gives_the_taskbar_list() {
        let list = std::thread::spawn(|| taskbar_list().map(|list| list as usize))
            .join()
            .unwrap();
        assert_ne!(list.expect("ITaskbarList3"), 0);
    }
}
