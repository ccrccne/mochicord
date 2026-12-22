//! BetterFolders' sidebar. The rail asks one set of expanded folder ids both for a folder's height and for its
//! drawing, so hiding that set while the rail draws keeps its folders closed there, and the open ones are drawn with
//! the rail's own item renderer in a column next to it.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock, PoisonError};
use std::time::Duration;

use iced_x86::{Instruction, Mnemonic, OpKind, Register};

use crate::api::settings_model;
use crate::components::gpui::{self, Div, Gpui};
use crate::utils::image::Image;

/// Where the rail keeps its folders, read from the loop that looks for open ones.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Folders {
    /// The expanded folder ids, a hash set inside the rail.
    pub open: usize,
    /// How many ids that set holds, from its start.
    pub count: usize,
    /// The rail's entries, a pointer and then its length.
    pub entries: usize,
    pub stride: usize,
    /// The folder id inside an entry.
    pub id: usize,
    /// The rail item kind of a server or folder.
    pub kind: u32,
    /// `contains(&set, &id)`.
    pub contains: usize,
}

static FOLDERS: OnceLock<Folders> = OnceLock::new();
/// The rail's items, a pointer and then its length, and its item renderer's trampoline.
static ITEMS: OnceLock<(usize, &'static AtomicUsize)> = OnceLock::new();
/// How far a folder has opened, as the native renderer reads it.
type Motion = unsafe extern "C" fn(*mut u8, usize, usize, usize, usize, usize) -> usize;
static MOTION_TRAMP: AtomicUsize = AtomicUsize::new(0);
/// Set while the column draws an item.
static DRAWING: AtomicBool = AtomicBool::new(false);
/// Records how far a folder has opened, for the painter of its servers' icons.
type Record = unsafe extern "C" fn(*mut u8, usize, usize, usize, *const u64, *const Progress) -> usize;
static RECORD_TRAMP: AtomicUsize = AtomicUsize::new(0);
/// The folders in the column.
static OPEN: Mutex<Vec<u64>> = Mutex::new(Vec::new());
static WIDTH: AtomicUsize = AtomicUsize::new(0);
static SHOWN: AtomicBool = AtomicBool::new(false);

/// What the motion function answers with.
#[repr(C)]
struct Progress {
    folder: f32,
    servers: f32,
    settled: u8,
    open: u8,
    rest: [u8; 2],
}

const HEADER: f32 = 56.0;
/// The account panel with a banner on top of it.
const PANEL: f32 = 124.0;

fn code(image: &Image, start: usize) -> Option<Vec<Instruction>> {
    gpui::surface_resolver::x64_function(image, start)
}

fn plain(ins: &Instruction, op: u32) -> Option<(Register, usize)> {
    (ins.op_kind(op) == OpKind::Memory && ins.memory_index() == Register::None)
        .then(|| (ins.memory_base(), ins.memory_displacement64() as usize))
}

/// Reads the set's length from `contains`, which starts by leaving an empty set.
fn count_field(image: &Image, contains: usize) -> Option<usize> {
    let code = code(image, contains)?;
    let at = code.iter().take(16).position(|ins| {
        ins.mnemonic() == Mnemonic::Cmp
            && plain(ins, 0).is_some_and(|(base, _)| base == Register::RCX || base == Register::RDI)
            && ins.op1_kind() != OpKind::Register
            && ins.immediate(1) == 0
    })?;
    (code.get(at + 1)?.mnemonic() == Mnemonic::Je).then(|| plain(&code[at], 0).map(|(_, offset)| offset))?
}

pub(super) fn locate(image: &Image, rail_render: usize, items: usize) -> Result<Folders, String> {
    if image.arm64 {
        return Err("unsupported architecture".to_owned());
    }
    let code = code(image, rail_render).ok_or("rail render unreadable")?;
    let mut found = Vec::new();
    for (site, call) in code.iter().enumerate() {
        let Some(contains) = gpui::locate::call_target(image, call) else {
            continue;
        };
        let before = &code[site.saturating_sub(32)..site];
        // entry = entries + index * 9 * 8
        let Some(scaled) = before.windows(2).position(|pair| {
            let [lea, shl] = pair else { return false };
            lea.mnemonic() == Mnemonic::Lea
                && lea.memory_base() == lea.memory_index()
                && lea.memory_index_scale() == 8
                && shl.mnemonic() == Mnemonic::Shl
                && shl.op0_register() == lea.op0_register()
                && shl.op1_kind() != OpKind::Register
        }) else {
            continue;
        };
        let entry = before[scaled].op0_register();
        let stride = 9usize << before[scaled + 1].immediate(1);
        let after = &before[scaled..];
        let Some(entries) = after.iter().find_map(|ins| {
            (ins.mnemonic() == Mnemonic::Add && ins.op0_register() == entry)
                .then(|| plain(ins, 1))
                .flatten()
                .map(|(_, offset)| offset)
        }) else {
            continue;
        };
        let Some(id) = after.iter().find_map(|ins| {
            (ins.mnemonic() == Mnemonic::Lea)
                .then(|| plain(ins, 1))
                .flatten()
                .and_then(|(base, offset)| (base == entry).then_some(offset))
        }) else {
            continue;
        };
        let Some(kind) = before[..scaled].iter().rev().find_map(|ins| {
            (ins.mnemonic() == Mnemonic::Cmp
                && ins.op0_kind() == OpKind::Memory
                && ins.memory_size().size() == 4
                && ins.op1_kind() != OpKind::Register)
                .then(|| ins.immediate(1) as u32)
        }) else {
            continue;
        };
        if let Some(count) = count_field(image, contains) {
            found.push((contains, count, entries, stride, id, kind));
        }
    }
    found.dedup();
    let [(contains, count, entries, stride, id, kind)] = found[..] else {
        return Err(format!("open folder check not unique ({} matches)", found.len()));
    };
    if entries <= items || id + 8 > stride {
        return Err("folder entries do not fit".to_owned());
    }
    // A folder's click handler asks the same set in the rail and passes the answer on.
    let mut sets: Vec<usize> = image
        .callers(contains)
        .into_iter()
        .filter_map(|site| {
            let start = image.function_start(site)?;
            let code = self::code(image, start)?;
            let at = code.iter().position(|ins| ins.ip() as usize == site)?;
            code[..at].iter().rev().take(4).find_map(|ins| {
                (ins.mnemonic() == Mnemonic::Lea && matches!(ins.op0_register(), Register::RCX | Register::RDI))
                    .then(|| plain(ins, 1))
                    .flatten()
                    .filter(|&(base, offset)| base != Register::RBP && base != Register::RSP && offset > entries)
                    .map(|(_, offset)| offset)
            })
        })
        .collect();
    sets.sort_unstable();
    let agreed = sets.len();
    sets.dedup();
    let [open] = sets[..] else {
        return Err(format!("open folder set not unique ({} matches)", sets.len()));
    };
    if agreed < 2 {
        return Err("open folder set read once".to_owned());
    }
    Ok(Folders {
        open,
        count,
        entries,
        stride,
        id,
        kind,
        contains,
    })
}

/// Finds the function that animates a folder open: it answers with two progress floats, whether they
/// settled, and the open flag it was given.
fn locate_motion(image: &Image) -> Result<(usize, usize), String> {
    let mut found: Vec<(usize, usize)> = image
        .find(b"{}-motion")
        .into_iter()
        .flat_map(|text| image.lea_refs(text))
        .filter_map(|site| {
            let code = code(image, image.function_start(site)?)?;
            let at = code.iter().position(|ins| ins.ip() as usize == site)?;
            let (call, target) = code
                .iter()
                .enumerate()
                .skip(at)
                .take(32)
                .find_map(|(index, ins)| gpui::locate::call_target(image, ins).map(|target| (index, target)))?;
            let moved = |ins: &Instruction, to: Register| {
                (ins.mnemonic() == Mnemonic::Mov && ins.op0_register() == to && ins.op1_kind() == OpKind::Register)
                    .then(|| ins.op1_register())
            };
            let out = code[..call]
                .iter()
                .rev()
                .take(12)
                .find_map(|ins| moved(ins, Register::RCX))?;
            // The next function takes the answer as its last argument.
            let passed = (call + 1..code.len().min(call + 40)).find(|&index| {
                plain(&code[index], 0) == Some((Register::RSP, 0x28))
                    && code[index].mnemonic() == Mnemonic::Mov
                    && code[index].op1_kind() == OpKind::Register
                    && code[index].op1_register() == out
            })?;
            let record = code[passed..]
                .iter()
                .take(12)
                .find_map(|ins| gpui::locate::call_target(image, ins))?;
            let body = self::code(image, target)?;
            let stores = |mnemonic, offset| {
                body.iter().any(|ins| {
                    ins.mnemonic() == mnemonic
                        && ins.op1_kind() == OpKind::Register
                        && plain(ins, 0)
                            .is_some_and(|(base, at)| at == offset && base != Register::RBP && base != Register::RSP)
                })
            };
            (stores(Mnemonic::Movss, 0)
                && stores(Mnemonic::Movss, 4)
                && stores(Mnemonic::Mov, 8)
                && stores(Mnemonic::Mov, 9))
            .then_some((target, record))
        })
        .collect();
    found.sort_unstable();
    found.dedup();
    match found[..] {
        [motion] if image.callers(motion.1).len() == 1 => Ok(motion),
        _ => Err(format!("folder motion not unique ({} matches)", found.len())),
    }
}

/// The rail and the column share one animation per folder. The rail's says closed, so the column leaves it there
/// and draws its own folder as fully open.
unsafe extern "C" fn motion_detour(
    out: *mut u8,
    id: usize,
    open: usize,
    window: usize,
    cx: usize,
    caller: usize,
) -> usize {
    // SAFETY: the trampoline is stored before the function is patched, and the arguments are the native ones.
    let native: Motion = unsafe { std::mem::transmute(MOTION_TRAMP.load(Ordering::Acquire)) };
    let column = DRAWING.load(Ordering::Relaxed);
    // SAFETY: as above, and the located function fills these ten bytes of `out`.
    unsafe {
        let result = native(out, id, if column { 0 } else { open }, window, cx, caller);
        if column {
            out.cast::<[f32; 2]>().write_unaligned([1.0; 2]);
            out.add(8).cast::<[u8; 2]>().write_unaligned([1; 2]);
        }
        result
    }
}

/// The painter keeps one progress per folder, and the rail, which draws after the column, would leave it closed.
unsafe extern "C" fn record_detour(
    out: *mut u8,
    window: usize,
    view: usize,
    cx: usize,
    id: *const u64,
    progress: *const Progress,
) -> usize {
    static WHOLE: Progress = Progress {
        folder: 1.0,
        servers: 1.0,
        settled: 1,
        open: 1,
        rest: [0; 2],
    };
    // SAFETY: the trampoline is stored before the function is patched, and `id` is the folder's own.
    unsafe {
        let native: Record = std::mem::transmute(RECORD_TRAMP.load(Ordering::Acquire));
        let shown = OPEN.lock().unwrap_or_else(PoisonError::into_inner).contains(&id.read());
        native(
            out,
            window,
            view,
            cx,
            id,
            if shown { &raw const WHOLE } else { progress },
        )
    }
}

pub(super) fn install(image: &Image, rail_render: usize, items: usize, item: &'static AtomicUsize) -> String {
    if !cfg!(all(windows, target_arch = "x86_64")) {
        return "folder column unavailable here".to_owned();
    }
    let found = locate(image, rail_render, items).and_then(|folders| {
        let (motion, record) = locate_motion(image)?;
        let hooks = [
            (motion, motion_detour as *const () as usize, &MOTION_TRAMP),
            (record, record_detour as *const () as usize, &RECORD_TRAMP),
        ];
        // SAFETY: the located functions have these ABIs, and the trampolines are set before they are patched.
        unsafe { crate::utils::hook::Hook::install_all(&hooks) }.map_err(|(_, error)| error)?;
        Ok(folders)
    });
    match found {
        Ok(folders) => {
            let _ = ITEMS.set((items, item));
            let _ = FOLDERS.set(folders);
            "folder column ready".to_owned()
        }
        Err(err) => format!("folder column: {err}"),
    }
}

fn setting(name: &str, default: bool) -> bool {
    settings_model::get_or(&format!("plugins.BetterFolders.{name}"), default)
}

/// Whether open folders go to the column.
fn active() -> Option<Folders> {
    let folders = *FOLDERS.get()?;
    // The renderer is not hooked when its trampoline is empty.
    (ITEMS.get()?.1.load(Ordering::Acquire) != 0
        && gpui::is_ready()
        && setting("enabled", false)
        && setting("sidebar", true))
    .then_some(folders)
}

/// Empties the rail's set of open folders until it is dropped.
pub(super) struct Closed(Option<(*mut usize, usize)>);

pub(super) fn close(rail: usize) -> Closed {
    let Some(folders) = active().filter(|_| !setting("keepIcons", false)) else {
        return Closed(None);
    };
    let count = (rail + folders.open + folders.count) as *mut usize;
    // SAFETY: the rail is borrowed by the render that called us, and an empty set only ends lookups early.
    unsafe {
        let open = count.read();
        count.write(0);
        Closed(Some((count, open)))
    }
}

impl Drop for Closed {
    fn drop(&mut self) {
        if let Some((count, open)) = self.0.take() {
            // SAFETY: still inside the same render. An id added meanwhile stays counted.
            unsafe { count.write(open + count.read()) };
        }
    }
}

/// The rail items that are open folders, how many servers each holds, and its id.
fn open_folders(rail: usize, folders: Folders) -> Vec<(usize, usize, u64)> {
    let Some(&(items, _)) = ITEMS.get() else {
        return Vec::new();
    };
    // SAFETY: the offsets come from the rail's own render of this build.
    unsafe {
        if ((rail + folders.open + folders.count) as *const usize).read() == 0 {
            return Vec::new();
        }
        let read = |at: usize| ((rail + at) as *const usize).read();
        let (item, items) = (read(items), read(items + 8));
        let (entry, entries) = (read(folders.entries), read(folders.entries + 8));
        let contains: extern "C" fn(usize, usize) -> bool = std::mem::transmute(folders.contains);
        (0..items)
            .filter_map(|index| {
                let at = item + index * 16;
                if (at as *const u32).read() != folders.kind {
                    return None;
                }
                let which = ((at + 8) as *const usize).read();
                if which >= entries {
                    return None;
                }
                let entry = entry + which * folders.stride;
                // A lone server has no vector.
                if (entry as *const usize).read() == usize::MAX {
                    return None;
                }
                contains(rail + folders.open, entry + folders.id).then(|| {
                    let servers = ((entry + 0x10) as *const usize).read();
                    (index, servers, ((entry + folders.id) as *const u64).read())
                })
            })
            .collect()
    }
}

/// The room the column takes next to the rail.
pub(crate) fn extra_width(rail: f32) -> f32 {
    WIDTH.store(rail.to_bits() as usize, Ordering::Relaxed);
    if SHOWN.load(Ordering::Relaxed) { rail } else { 0.0 }
}

pub(crate) fn animated() -> bool {
    setting("sidebarAnim", true)
}

fn show(shown: bool) {
    if SHOWN.swap(shown, Ordering::Relaxed) != shown {
        // The rail's width belongs to the window around it, which this frame has already laid out.
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_millis(15));
            crate::plugin_api::surface_classes::redraw();
        });
    }
}

/// Puts the column next to the rail that was just drawn into `out`.
#[cfg(target_arch = "x86_64")]
pub(super) fn attach(out: *mut u8, rail: usize, window: usize, cx: usize) {
    let folders = active().map(|folders| open_folders(rail, folders)).unwrap_or_default();
    let width = f32::from_bits(WIDTH.load(Ordering::Relaxed) as u32);
    let shown = !folders.is_empty() && width > 0.0;
    show(shown);
    *OPEN.lock().unwrap_or_else(PoisonError::into_inner) = if shown {
        folders.iter().map(|&(_, _, id)| id).collect()
    } else {
        Vec::new()
    };
    let Some(&(_, item)) = ITEMS.get() else {
        return;
    };
    let g = Gpui;
    if !shown {
        return;
    }
    // SAFETY: set before the renderer was patched, and it is the renderer the rail itself uses.
    let draw: super::server_list::Item = unsafe { std::mem::transmute(item.load(Ordering::Acquire)) };
    let header = match settings_model::value("plugins.BetterFolders.showFolderIcon").and_then(|value| value.as_i64()) {
        Some(0) => false,
        Some(2) => folders.len() > 1,
        _ => true,
    };
    let px = |value: f32| u64::from(value.to_bits()) << 32;
    let mut column = g.flex_col(g.flex(g.div()));
    for (index, servers, _) in folders {
        let mut drawn = [0u64; 4];
        DRAWING.store(true, Ordering::Relaxed);
        draw(&mut drawn, rail, index, 0, 0, 0, window, cx);
        DRAWING.store(false, Ordering::Relaxed);
        let tile = g.push_any(g.div(), drawn);
        let tile = g.style(tile, |style| {
            style.put(style.layout.size, px(width));
            style.flex_shrink(0.0);
        });
        column = g.child(
            column,
            if header {
                tile
            } else {
                let tile = g.style(tile, |style| {
                    style.put(style.layout.position, 1u8);
                    style.px::<1>(style.layout.inset, -HEADER);
                    style.px::<1>(style.layout.inset + 24, 0.0);
                });
                g.style(g.child(g.div(), tile), |style| {
                    style.put(style.layout.size, px(width));
                    style.px::<1>(style.layout.size + 8, servers as f32 * 48.0);
                    style.put(style.layout.overflow, [2u8; 2]);
                    style.flex_shrink(0.0);
                })
            },
        );
    }
    // Room to scroll the last servers out from under the account panel, which covers the end of the column.
    let room = g.style(g.div(), |style| {
        style.px::<1>(style.layout.size + 8, PANEL);
        style.flex_shrink(0.0);
    });
    let column = g.child(column, room);
    let column = g.style(column, |style| {
        style.put(style.layout.size, px(width));
        style.flex_shrink(0.0);
    });
    let column = g.scroll_box("mochicord-folders", None, None, None, false, column);
    // SAFETY: the rail returned a Div, which moves into the row and leaves `out` free for it.
    unsafe {
        let native = g.style(out.cast::<Div>().read(), |style| {
            style.put(style.layout.size, px(width));
            style.flex_shrink(0.0);
        });
        let row = g.style(g.flex(g.div()), |style| {
            style.width(1.0);
            style.put(style.layout.size + 8, (u64::from(1f32.to_bits()) << 32) | 2);
            style.put(style.layout.overflow, [2u8; 2]);
        });
        out.cast::<Div>().write(g.child(g.child(row, native), column));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::utils::image::testing::load;

    #[test]
    fn finds_where_the_rail_keeps_its_open_folders() {
        let Some((_memory, image)) = load("EQUICORD_TEST_PE") else {
            return;
        };
        let render = crate::plugin_api::server_list::locate_rail_render(&image).unwrap();
        let folders = locate(&image, render, 0x380).unwrap();
        assert_eq!(folders.count, 0x18);
        assert_eq!(folders.stride % 8, 0);
        assert!(folders.open > folders.entries && folders.entries > 0x380);
        assert!(locate_motion(&image).is_ok());
        assert!(folders.id >= 0x20 && folders.id + 8 <= folders.stride);
    }

    #[test]
    fn a_closed_rail_gets_its_open_folders_back() {
        let mut open = 3usize;
        let count = &raw mut open;
        // SAFETY: `count` is this test's own variable.
        unsafe {
            count.write(0);
            let closed = Closed(Some((count, 3)));
            {
                let again = Closed(Some((count, 0)));
                drop(again);
            }
            assert_eq!(count.read(), 0);
            drop(closed);
            assert_eq!(count.read(), 3);
        }
    }
}
