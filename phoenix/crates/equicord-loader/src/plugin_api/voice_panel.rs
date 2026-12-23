//! Plugin text beside "Voice Connected" in the panel at the bottom left.
//!
//! The panel puts its status and the channel under it into a box named "rtc-label-wrapper". The call that adds the
//! status goes through here, which hands over a row with the status and the text in its place.

use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};

use crate::components::gpui::{self, Gpui};
use crate::plugin_api::extensions;
use crate::plugin_api::message_decorations::{append_text, empty_box, is_empty_box};
use crate::utils::image::{Callees, Image};

pub const SLOT: &str = "voice_panel";
const LONGEST: usize = 40;

type Append = extern "C-unwind" fn(usize, usize) -> usize;
type Style = extern "C-unwind" fn(usize) -> usize;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Target {
    /// The call that adds the status to its box.
    site: usize,
    append: usize,
    /// What Phoenix makes its own row of the status with: laid out in a line, centered.
    row: [usize; 2],
    empty_box: usize,
}

static TARGET: OnceLock<Target> = OnceLock::new();
static VIEW: AtomicU64 = AtomicU64::new(0);

fn locate(image: &Image) -> Result<Target, String> {
    let referencing = |needle: &[u8]| crate::patches::locate::functions_referencing(image, needle);
    let wrapper: &[u8] = b"rtc-label-wrapper";
    let line: &[u8] = b"rtc-status-line";
    let both: Vec<usize> = referencing(wrapper).intersection(&referencing(line)).copied().collect();
    let [panel] = both[..] else {
        return Err(format!("voice panel not unique ({} matches)", both.len()));
    };
    let (start, end) = image.function_bounds(panel).ok_or("no bounds of the voice panel")?;
    let calls = image.branches(start, end, Callees::DIRECT);
    let named = |text: &[u8]| -> Result<usize, String> {
        let sites: Vec<usize> = image
            .find(text)
            .into_iter()
            .flat_map(|at| image.lea_refs(at))
            .filter(|at| (start..end).contains(at))
            .collect();
        let [site] = sites[..] else {
            return Err(format!(
                "{} not unique ({} matches)",
                String::from_utf8_lossy(text),
                sites.len()
            ));
        };
        calls
            .iter()
            .position(|&(at, _)| at > site)
            .ok_or_else(|| "nothing is called after it".to_owned())
    };
    // Each is made empty, named, styled and then filled.
    let (named_wrapper, named_line) = (named(wrapper)?, named(line)?);
    let callee = |index: usize| {
        calls
            .get(index)
            .map(|&(_, target)| target)
            .ok_or("the panel ends early")
    };
    let empty_box = callee(named_wrapper.checked_sub(1).ok_or("nothing makes the box")?)?;
    if callee(named_line.checked_sub(1).ok_or("nothing makes the row")?)? != empty_box
        || callee(named_wrapper)? != callee(named_line)?
    {
        return Err("the box and the row are not made the same way".to_owned());
    }
    let first = (named_wrapper + 1..calls.len())
        .find(|&index| callee(index).is_ok() && callee(index) == callee(index + 1))
        .filter(|&first| first - named_wrapper <= 10)
        .ok_or("nothing is added to the box")?;
    Ok(Target {
        site: calls[first].0,
        append: calls[first].1,
        row: [callee(named_line + 1)?, callee(named_line + 2)?],
        empty_box,
    })
}

fn text() -> Option<String> {
    let entry = extensions::visible_by_priority(SLOT).into_iter().next()?;
    let label = entry.meta["label"].as_str()?.trim();
    (!label.is_empty()).then(|| label.chars().take(LONGEST).collect())
}

fn beside(status: usize) -> Option<usize> {
    let target = TARGET.get()?;
    if status == 0 || !gpui::is_ready() || !extensions::has_visible_slot(SLOT) {
        return None;
    }
    let view = Gpui::rendered_view_id(Gpui::main_window() as *mut core::ffi::c_void);
    if view != 0 {
        VIEW.store(view, Ordering::Relaxed);
    }
    let text = text()?;
    let row = target.row.iter().fold(empty_box()?, |row, &style| {
        // SAFETY: install checked that these take the box and return it.
        unsafe { std::mem::transmute::<usize, Style>(style)(row) }
    });
    // SAFETY: the native append takes both boxes and returns the first one.
    let row = unsafe { std::mem::transmute::<usize, Append>(target.append)(row, status) };
    Some(append_text(row, text))
}

extern "C-unwind" fn add_status(wrapper: usize, status: usize) -> usize {
    let Some(target) = TARGET.get() else { return wrapper };
    let status = beside(status).unwrap_or(status);
    // SAFETY: this is the call the panel was making.
    unsafe { std::mem::transmute::<usize, Append>(target.append)(wrapper, status) }
}

pub fn redraw() {
    let _ = crate::plugin_api::notifications::on_app(|app| Gpui::notify_view(app, VIEW.load(Ordering::Relaxed)));
}

pub fn install(image: &Image) -> String {
    match try_install(image) {
        Ok(site) => format!("voice panel: text beside the status at {:#x}", site - image.base),
        Err(err) => format!("voice panel: {err}"),
    }
}

fn check(image: &Image, target: &Target) -> Result<(), String> {
    use crate::utils::arguments::forwards;
    for (function, count) in [(target.append, 2), (target.row[0], 1), (target.row[1], 1)] {
        forwards(image, function, count).map_err(|refusal| refusal.describe("voice panel"))?;
    }
    Ok(())
}

fn try_install(image: &Image) -> Result<usize, String> {
    let target = locate(image)?;
    check(image, &target)?;
    if !is_empty_box(image, target.empty_box) {
        return Err("the panel is made of other boxes".to_owned());
    }
    crate::utils::hook::replace_direct_call(
        image,
        target.site,
        target.append,
        add_status as *const () as usize,
        || TARGET.set(target).map_err(|_| "already installed"),
    )?;
    Ok(target.site)
}

#[cfg(test)]
#[test]
fn locates_where_the_status_is_added() {
    let Some((_memory, image)) = crate::utils::image::testing::load("EQUICORD_TEST_PE") else {
        return;
    };
    let target = locate(&image).unwrap_or_else(|error| panic!("{error}"));
    check(&image, &target).unwrap_or_else(|error| panic!("{error}"));
    println!(
        "voice panel {:#x} {:#x?}",
        target.site - image.base,
        target.row.map(|at| at - image.base)
    );
    assert!(crate::plugin_api::message_decorations::makes_the_same_box(
        &image,
        target.empty_box
    ));
}
