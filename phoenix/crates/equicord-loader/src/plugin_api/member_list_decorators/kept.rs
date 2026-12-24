//! The rows a long list keeps.
//!
//! Phoenix builds a row of a long list once and keeps it until the row's own data or its width changes, so what a
//! plugin answers later is not drawn. Every kept row stores the width it was built at. Once an answer changes, the
//! lists that hold rows of ours get a width no list has, which builds their rows again the next time they are drawn.

use std::cell::Cell;
use std::collections::HashMap;
use std::mem::transmute;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};

use crate::utils::arguments;
use crate::utils::hook::Hook;
use crate::utils::image::Image;

const ARGUMENTS: usize = 4;
const NO_WIDTH: f32 = -1.0;
const MOST_LISTS: usize = 64;
// More rows than a list keeps. Anything above means the table was misread.
const MOST_SLOTS: usize = 1 << 20;

// lea rcx, [state + table]; mov r13, rax; shr r13, 0x39; mov rbx, [state + table]; mov rax, [state + mask]
const TABLE: &str = "49 8d 8b ?? ?? ?? ?? 49 89 c5 49 c1 ed 39 49 8b 9b ?? ?? ?? ?? 49 8b 83 ?? ?? ?? ??";
// neg r10; imul r10, r10, size; cmp [rbx + r10 - size], rsi
const SIZE: &str = "49 f7 da 4d 69 d2 ?? ?? ?? ?? 4a 39 b4 13 ?? ?? ?? ??";
// mov rax, [list + bounds]; mov rbx, [list + state]; mov rsi, [rsi]
const STATE: &str = "48 8b 47 ?? 48 8b 5f ?? 48 8b 36";
// movss xmm0, [rbx - width]; ucomiss xmm0, xmm7
const WIDTH: &str = "f3 0f 10 43 ?? 0f 2e c7";

static ROW: AtomicUsize = AtomicUsize::new(0);
static LAYOUT: OnceLock<Layout> = OnceLock::new();
static CHANGES: AtomicU64 = AtomicU64::new(0);
// The lists with rows of ours, and the change each was last built for.
static LISTS: Mutex<Option<HashMap<usize, u64>>> = Mutex::new(None);

thread_local! {
    static DRAWING: Cell<usize> = const { Cell::new(0) };
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Layout {
    /// Where the list holds its state.
    state: usize,
    /// Where the state holds the table's control bytes, followed by its mask.
    table: usize,
    size: usize,
    /// Back from the end of an entry.
    width: usize,
}

fn pattern(text: &str) -> (Vec<u8>, Vec<bool>) {
    text.split(' ')
        .map(|byte| u8::from_str_radix(byte, 16).map_or((0, false), |byte| (byte, true)))
        .unzip()
}

fn only(image: &Image, text: &str, within: Option<(usize, usize)>) -> Result<usize, String> {
    let (needle, mask) = pattern(text);
    let matches = |at: usize| {
        image.read(at, needle.len()).is_some_and(|code| {
            code.iter()
                .zip(&needle)
                .zip(&mask)
                .all(|((a, b), &fixed)| !fixed || a == b)
        })
    };
    let found: Vec<usize> = match within {
        Some((start, end)) => (start..end).filter(|&at| matches(at)).collect(),
        None => {
            // The answer to a search for fixed bytes is saved for the next launch.
            let fixed = mask.iter().take_while(|&&fixed| fixed).count();
            let starts = image.find_code(&needle[..fixed]).unwrap_or_default();
            starts.into_iter().filter(|&at| matches(at)).collect()
        }
    };
    match found[..] {
        [one] => Ok(one),
        _ => Err(format!("{} matches of {text}", found.len())),
    }
}

fn locate(image: &Image) -> Result<(usize, Layout), String> {
    let size_at = only(image, SIZE, None)?;
    let bounds = image.function_bounds(size_at).ok_or("no function around the table")?;
    let within = Some(bounds);
    let table_at = only(image, TABLE, within)?;
    let state_at = only(image, STATE, within)?;
    let width_at = only(image, WIDTH, within)?;
    let byte = |at: usize| image.read_uint(at, 1).ok_or("unreadable code");
    let table = image.read_i32(table_at + 3);
    let size = image.read_i32(size_at + 6);
    if image.read_i32(table_at + 17) != table
        || image.read_i32(table_at + 24) != table + 8
        || image.read_i32(size_at + 14) != -size
        || !(16..4096).contains(&size)
        || !(24..0x10000).contains(&table)
    {
        return Err("the table is read in another way".to_owned());
    }
    let width = 0x100 - byte(width_at + 4)?;
    if !(4..=0x80).contains(&width) || width > size as usize {
        return Err("the width is not in the entry".to_owned());
    }
    let layout = Layout {
        state: byte(state_at + 7)?,
        table: table as usize,
        size: size as usize,
        width,
    };
    Ok((bounds.0, layout))
}

/// Has every list with rows of ours build them again when it is drawn next.
pub(super) fn changed() {
    CHANGES.fetch_add(1, Ordering::Relaxed);
}

/// The list being drawn has a row of ours.
pub(super) fn drew() {
    let list = DRAWING.get();
    if list == 0 {
        return;
    }
    let mut lists = LISTS.lock().unwrap_or_else(|err| err.into_inner());
    let lists = lists.get_or_insert_default();
    if lists.len() >= MOST_LISTS && !lists.contains_key(&list) {
        lists.clear();
    }
    lists.entry(list).or_insert_with(|| CHANGES.load(Ordering::Relaxed));
}

/// Gives every kept row a width no list has.
///
/// # Safety
/// `state` is the live state of a list laid out as `layout` says, on the thread that draws it.
unsafe fn forget_widths(state: *mut u8, layout: &Layout) {
    unsafe {
        // The state is an `Rc<RefCell<_>>`: two counts, then whether it is borrowed.
        if state.add(16).cast::<usize>().read() != 0 {
            return;
        }
        let control = state.add(layout.table).cast::<*mut u8>().read();
        let mask = state.add(layout.table + 8).cast::<usize>().read();
        if control.is_null() || mask >= MOST_SLOTS {
            return;
        }
        for slot in 0..=mask {
            // A control byte with its top bit set is an empty slot.
            if control.add(slot).read() & 0x80 == 0 {
                control
                    .sub(slot * layout.size + layout.width)
                    .cast::<f32>()
                    .write_unaligned(NO_WIDTH);
            }
        }
    }
}

extern "C-unwind" fn row_detour(closure: usize, list: *const u8, window: usize, app: usize) -> usize {
    if let Some(layout) = LAYOUT.get()
        && !list.is_null()
    {
        // SAFETY: the builder reads the list's state from the same place before anything else.
        let state = unsafe { list.add(layout.state).cast::<*mut u8>().read() };
        DRAWING.set(state as usize);
        let now = CHANGES.load(Ordering::Relaxed);
        let stale = LISTS
            .lock()
            .unwrap_or_else(|err| err.into_inner())
            .as_mut()
            .and_then(|lists| lists.get_mut(&(state as usize)))
            .is_some_and(|seen| std::mem::replace(seen, now) != now);
        if stale && !state.is_null() {
            // SAFETY: as above, with the offsets the builder itself uses.
            unsafe { forget_widths(state, layout) };
        }
    }
    // SAFETY: set before the entry is patched.
    let original: extern "C-unwind" fn(usize, *const u8, usize, usize) -> usize =
        unsafe { transmute(ROW.load(Ordering::Acquire)) };
    original(closure, list, window, app)
}

pub fn install(image: &Image) -> String {
    let result = locate(image).and_then(|(row, layout)| {
        arguments::forwards(image, row, ARGUMENTS).map_err(|refusal| refusal.describe("kept row"))?;
        let _ = LAYOUT.set(layout);
        // SAFETY: the check above read that the builder takes what the detour passes on.
        let hook = unsafe { Hook::install(row, row_detour as *const () as usize, &ROW) }?;
        std::mem::forget(hook);
        Ok(row)
    });
    match result {
        Ok(row) => format!("kept_rows: ready at {:#x}", row - image.base),
        Err(error) => format!("kept_rows: {error}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::utils::image::testing::load;

    #[test]
    fn finds_the_builder_of_kept_rows() {
        let Some((_memory, image)) = load("EQUICORD_TEST_PE") else {
            return;
        };
        let (row, layout) = locate(&image).unwrap();
        assert!(arguments::forwards(&image, row, ARGUMENTS).is_ok());
        assert_eq!(
            layout,
            Layout {
                state: 0x60,
                table: 0x640,
                size: 0xa8,
                width: 8
            }
        );
    }

    #[test]
    fn only_kept_rows_lose_their_width() {
        let layout = Layout {
            state: 0,
            table: 24,
            size: 16,
            width: 8,
        };
        // Four entries, which lie before the control bytes in reverse.
        let mut table = [5f32; 17];
        let control = unsafe { table.as_mut_ptr().add(16).cast::<u8>() };
        unsafe { control.copy_from_nonoverlapping([0x11, 0xff, 0x22, 0x80].as_ptr(), 4) };
        let mut state = [1usize, 1, 0, control as usize, 3];
        unsafe { forget_widths(state.as_mut_ptr().cast(), &layout) };
        let changed: Vec<usize> = (0..16).filter(|&at| table[at] == NO_WIDTH).collect();
        assert_eq!(changed, [6, 14]);

        table[14] = 5.0;
        state[2] = 1;
        unsafe { forget_widths(state.as_mut_ptr().cast(), &layout) };
        assert_eq!(table[14], 5.0, "a borrowed list is left alone");
    }
}
