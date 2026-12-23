//! Plugin tabs after Phoenix's own ones in the Friends page header.
//!
//! The header is built from Leyline boxes. The call that appends the native tabs to `friends-header-bar` is
//! replaced, so the buttons with `location: "friends"` go in the same row, and their clicks reach the page's
//! message listener, which hands ours to the plugin. While this is not in place they stay in the title bar.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

static ACTIVE: AtomicBool = AtomicBool::new(false);

static VIEW: AtomicU64 = AtomicU64::new(0);

/// The page whose header holds the tabs, 0 until it is drawn.
pub(super) fn view() -> u64 {
    VIEW.load(Ordering::Relaxed)
}

pub(super) fn active() -> bool {
    ACTIVE.load(Ordering::Relaxed)
        && crate::patches::better_activities::native().is_some()
        && crate::patches::clickable_roles::can_click()
}

#[cfg(not(all(windows, target_arch = "x86_64")))]
pub fn install(_: &crate::utils::image::Image) -> String {
    "friends tabs: unavailable on this platform".into()
}

#[cfg(all(windows, target_arch = "x86_64"))]
pub use native::install;

#[cfg(all(windows, target_arch = "x86_64"))]
mod native {
    use std::ffi::c_void;
    use std::sync::OnceLock;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use iced_x86::{Code, Decoder, DecoderOptions};

    use super::ACTIVE;
    use crate::api::SharedString;
    use crate::components::gpui::{self, Gpui};
    use crate::patches::better_activities::{self, Child};
    use crate::patches::clickable_roles;
    use crate::utils::arguments;
    use crate::utils::flow;
    use crate::utils::hook::{Hook, replace_direct_call};
    use crate::utils::image::{Callees, Image};

    const LISTENER_CALLS: usize = 4;
    const THUNK: usize = 0x20;
    const POINTER: u8 = 5;

    static NATIVE: OnceLock<Targets> = OnceLock::new();
    static LISTENER: AtomicUsize = AtomicUsize::new(0);

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    pub(super) struct Targets {
        pub(super) site: usize,
        pub(super) append_tabs: usize,
        pub(super) append: usize,
        pub(super) set_id: usize,
        pub(super) listener: usize,
    }

    type AppendTabs = extern "C-unwind" fn(usize, *mut c_void) -> usize;
    type Append = extern "C-unwind" fn(usize, usize) -> usize;
    type SetId = extern "C-unwind" fn(usize, *const u8, usize) -> usize;
    type Listener = extern "C-unwind" fn(usize, *mut c_void, usize, *const [usize; 2]);

    fn label(image: &Image, text: &[u8]) -> Result<usize, String> {
        let mut sites: Vec<usize> = image.find(text).into_iter().flat_map(|at| image.lea_refs(at)).collect();
        sites.sort_unstable();
        sites
            .first()
            .copied()
            .ok_or_else(|| format!("{} not found", String::from_utf8_lossy(text)))
    }

    fn calls_after(image: &Image, site: usize) -> Result<Vec<(usize, usize)>, String> {
        let (_, end) = image.function_bounds(site).ok_or("no function bounds")?;
        Ok(image.branches(site, end, Callees::DIRECT))
    }

    // The page wraps its header with a listener for the messages of the boxes in it: an `Rc<dyn Fn>` whose call
    // reorders its arguments and jumps to the function that reads the message.
    fn listener(image: &Image) -> Result<usize, String> {
        let tree = label(image, b"friends-header-tree")?;
        for (_, wrapper) in calls_after(image, tree)?.into_iter().take(LISTENER_CALLS) {
            let Some((start, end)) = image.function_bounds(wrapper) else {
                continue;
            };
            for (_, vtable) in flow::addresses(image, start, end) {
                let slot = |index: usize| image.read_uint(vtable + 8 * index, 8);
                let Some(call) = slot(5).filter(|_| slot(1) == Some(16) && slot(2) == Some(8) && slot(4) == slot(5))
                else {
                    continue;
                };
                let Some(bytes) = image.read(call, THUNK) else {
                    continue;
                };
                let jump = Decoder::with_ip(64, bytes, call as u64, DecoderOptions::NONE)
                    .into_iter()
                    .find(|insn| insn.code() == Code::Jmp_rel32_64);
                if let Some(jump) = jump {
                    return Ok(jump.near_branch_target() as usize);
                }
            }
        }
        Err("page listener not found".into())
    }

    pub(super) fn locate(image: &Image) -> Result<Targets, String> {
        let calls = calls_after(image, label(image, b"friends-header-divider")?)?;
        let &(_, set_id) = calls.first().ok_or("no calls after the divider")?;
        let (append, site, append_tabs) = calls
            .windows(3)
            .find_map(|calls| {
                let [(_, before), (site, tabs), (_, after)] = calls[..] else {
                    return None;
                };
                (before == after && tabs != before).then_some((before, site, tabs))
            })
            .ok_or("native tabs call not found")?;
        let targets = Targets {
            site,
            append_tabs,
            append,
            set_id,
            listener: listener(image)?,
        };
        arguments::forwards(image, append_tabs, 2)
            .and(arguments::forwards(image, append, 2))
            .and(arguments::forwards(image, set_id, 3))
            .and(arguments::forwards(image, targets.listener, 4))
            .map_err(|refusal| refusal.describe("Friends header"))?;
        Ok(targets)
    }

    fn tabs(targets: &Targets, bar: usize) -> usize {
        let Some(native) = better_activities::native().filter(|_| super::active() && gpui::is_ready()) else {
            return bar;
        };
        let view = Gpui::rendered_view_id(Gpui::main_window() as *mut c_void);
        if view != 0 {
            super::VIEW.store(view, Ordering::Relaxed);
        }
        let entries = crate::plugin_api::extensions::visible_by_priority("header_bar");
        super::super::ask_factories(&entries);
        // SAFETY: both come from the header's own builder, which takes and hands back owned boxes.
        let (append, set_id): (Append, SetId) = unsafe {
            (
                std::mem::transmute::<usize, Append>(targets.append),
                std::mem::transmute::<usize, SetId>(targets.set_id),
            )
        };
        let mut bar = bar;
        for entry in entries
            .iter()
            .filter(|entry| entry.meta["location"] == "friends" && entry.meta["visible"] != false)
        {
            let Ok(arg) = gpui::interned(&format!("header_bar\x1f{}\x1f{}", entry.owner, entry.id)) else {
                continue;
            };
            let (color, ..) = Gpui::slot_icon_colors(&entry.meta);
            let label = SharedString::owned(&super::super::short_label(entry, 24));
            // SAFETY: the builders are Leyline's own, `line` gives an owned box and each call hands it back.
            bar = unsafe {
                let tab = native.push(native.line(0.0), &Child::text(label));
                let mut tab = native.styled(set_id(tab, arg.as_ptr(), arg.len()), |style| {
                    let layout = style.layout;
                    style.px::<4>(layout.padding, 2.0);
                    style.px::<1>(layout.padding + 8, 8.0);
                    style.px::<1>(layout.padding + 24, 8.0);
                    style.px::<4>(layout.corner_radii, 8.0);
                    style.px::<1>(layout.font_size, 16.0);
                    style.px::<1>(layout.line_height, 24.0);
                    style.put(layout.font_weight, 1u32);
                    style.put(layout.font_weight + 4, 500.0f32);
                    style.put(layout.text_color, 1u32);
                    style.put(layout.text_color + 4, color);
                    style.put(layout.mouse_cursor, POINTER);
                    style.flex_shrink(0.0);
                });
                clickable_roles::make_tab_clickable(&mut tab, arg);
                append(bar, tab)
            };
        }
        bar
    }

    extern "C-unwind" fn append_tabs(bar: usize, native_tabs: *mut c_void) -> usize {
        let targets = NATIVE.get().expect("set before the call is replaced");
        // SAFETY: the replaced call's own target, given the arguments it was called with.
        let original: AppendTabs = unsafe { std::mem::transmute(targets.append_tabs) };
        tabs(targets, original(bar, native_tabs))
    }

    extern "C-unwind" fn on_message(window: usize, app: *mut c_void, handler: usize, message: *const [usize; 2]) {
        if let Some(arg) = clickable_roles::clicked_tab(message) {
            super::super::dispatch("equicord:extension-click", arg);
            return;
        }
        // SAFETY: set before the entry is patched.
        let original: Listener = unsafe { std::mem::transmute(LISTENER.load(Ordering::Acquire)) };
        original(window, app, handler, message);
    }

    pub fn install(image: &Image) -> String {
        let result = locate(image).and_then(|targets| {
            // SAFETY: locate checked that the listener reads four arguments, and on_message forwards them.
            let hook = unsafe { Hook::install(targets.listener, on_message as *const () as usize, &LISTENER) }?;
            std::mem::forget(hook);
            replace_direct_call(
                image,
                targets.site,
                targets.append_tabs,
                append_tabs as *const () as usize,
                || NATIVE.set(targets).map_err(|_| "already installed"),
            )?;
            Ok(targets)
        });
        match result {
            Ok(targets) => {
                ACTIVE.store(true, Ordering::Relaxed);
                format!("friends tabs: ready at {:#x}", targets.site - image.base)
            }
            Err(error) => format!("friends tabs: {error}"),
        }
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn locates_the_friends_header() {
            use crate::utils::pins::Pins;
            let Some((_memory, image)) = crate::utils::image::testing::load("EQUICORD_TEST_PE") else {
                return;
            };
            let targets = super::locate(&image).expect("Friends header");
            let mut pins = Pins::open(&image, "friends_tabs");
            pins.address("site", targets.site);
            pins.address("append_tabs", targets.append_tabs);
            pins.address("append", targets.append);
            pins.address("set_id", targets.set_id);
            pins.address("listener", targets.listener);
        }
    }
}
