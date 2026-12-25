//! What plugins add after a name in the rows of the Friends page.
//!
//! A row is one GPUI builder. Its entry tells whose row it is, and the call that puts the name into its line is
//! replaced, so the decorations go right behind it. When either is not found the rows stay as Phoenix draws them.

#[cfg(not(all(windows, target_arch = "x86_64")))]
pub fn install(_: &crate::utils::image::Image) -> String {
    "friend_decorators: unavailable on this platform".into()
}

#[cfg(all(windows, target_arch = "x86_64"))]
pub use native::install;

#[cfg(all(windows, target_arch = "x86_64"))]
mod native {
    use std::cell::Cell;
    use std::collections::HashMap;
    use std::ffi::c_void;
    use std::mem::{size_of, transmute};
    use std::sync::OnceLock;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use iced_x86::{Code, Decoder, DecoderOptions, OpKind, Register};

    use super::super::Row;
    use super::super::rows::{dm_item, shown};
    use crate::components::gpui::{self, Div, Gpui};
    use crate::utils::arguments;
    use crate::utils::flow;
    use crate::utils::hook::{Hook, replace_direct_call};
    use crate::utils::image::{Callees, Image};
    use crate::utils::ops::{self, Op};

    const GAP: f32 = 4.0;
    const LARGEST_CHILD: usize = 0x100;
    const LARGEST_PROPS: i64 = 0x400;

    #[derive(Clone, Copy, Debug)]
    pub(super) struct Targets {
        pub(super) row: usize,
        pub(super) site: usize,
        pub(super) child: usize,
        pub(super) user_id: usize,
    }

    type RowBuilder = extern "C-unwind" fn(usize, *const *const u8, *mut c_void, *mut c_void) -> usize;
    type AppendName = extern "C-unwind" fn(*mut Div, *mut Div, usize) -> *mut Div;

    static NATIVE: OnceLock<Targets> = OnceLock::new();
    static ROW: AtomicUsize = AtomicUsize::new(0);

    thread_local! {
        static BUILDING: Cell<Option<(u64, *mut c_void)>> = const { Cell::new(None) };
    }

    // `Div::child` turns its argument into an element, appends it and moves the parent out, whose size it gives.
    fn child_of(image: &Image, target: usize) -> Option<usize> {
        let (start, end) = image.function_bounds(target).filter(|&(start, _)| start == target)?;
        if end - start > LARGEST_CHILD || image.calls_in(start, end).len() != 3 {
            return None;
        }
        let third = flow::argument_registers(arguments::abi(image).ok()?)[2];
        let mut sizes = ops::code(image, start, end)
            .into_iter()
            .filter_map(|insn| match insn.op {
                Op::Immediate { dst, value } if dst == third => Some(value as usize),
                _ => None,
            });
        let size = sizes.next()?;
        sizes.next().is_none().then_some(size)
    }

    // The row copies the user id from its props to the frame, and passes it on right before the item's name.
    fn user_id(image: &Image, start: usize, item: usize) -> Option<usize> {
        let bytes = image.read(start, item - start)?;
        let mut loads: HashMap<Register, (Register, i64)> = HashMap::new();
        let mut slots: HashMap<i64, (Register, i64)> = HashMap::new();
        let mut passed = None;
        let mut props = None;
        for insn in &mut Decoder::with_ip(64, bytes, start as u64, DecoderOptions::NONE) {
            let offset = insn.memory_displacement64() as i64;
            let plain = insn.memory_index() == Register::None;
            if insn.code() == Code::Mov_rm64_r64
                && insn.op0_kind() == OpKind::Memory
                && insn.memory_base() == Register::RBP
                && plain
            {
                match loads.get(&insn.op1_register()) {
                    Some(&origin) => slots.insert(offset, origin),
                    None => slots.remove(&offset),
                };
                continue;
            }
            if insn.op0_kind() != OpKind::Register {
                continue;
            }
            let into = insn.op0_register();
            let load = insn.code() == Code::Mov_r64_rm64 && insn.op1_kind() == OpKind::Memory && plain;
            if load && into == Register::R9 && insn.memory_base() == Register::RBP {
                passed = Some(offset);
            }
            // The first pointer read through another one is the props behind the closure's reference.
            if load && offset == 0 && props.is_none() && insn.memory_base() != Register::RBP {
                props = Some(into);
            }
            if load && insn.memory_base() != Register::RBP {
                loads.insert(into, (insn.memory_base(), offset));
            } else {
                loads.remove(&into.full_register());
            }
        }
        let &(base, offset) = slots.get(&passed?)?;
        (Some(base) == props && (8..LARGEST_PROPS).contains(&offset) && offset % 8 == 0).then_some(offset as usize)
    }

    fn site_of(image: &Image, label: &[u8]) -> Result<usize, String> {
        let sites: Vec<usize> = image
            .find(label)
            .into_iter()
            .flat_map(|at| image.lea_refs(at))
            .collect();
        match sites[..] {
            [site] => Ok(site),
            _ => Err(format!("{} has {} uses", String::from_utf8_lossy(label), sites.len())),
        }
    }

    pub(super) fn locate(image: &Image) -> Result<Targets, String> {
        let name = site_of(image, b"friend-row-name")?;
        let item = site_of(image, b"friend-row-item")?;
        let (row, end) = image.function_bounds(name).ok_or("the row has no bounds")?;
        if image.function_start(item) != Some(row) {
            return Err("the row is split".into());
        }
        let calls = image.branches(name, end, Callees::DIRECT);
        let (site, child) = calls
            .windows(2)
            .find_map(|calls| {
                let [(_, inner), (site, outer)] = calls[..] else {
                    return None;
                };
                (child_of(image, inner)? > size_of::<Div>() && child_of(image, outer)? == size_of::<Div>())
                    .then_some((site, outer))
            })
            .ok_or("name line not found")?;
        let user_id = user_id(image, row, item).ok_or("user id not found")?;
        arguments::forwards(image, row, 4)
            .and(arguments::forwards(image, child, 3))
            .map_err(|refusal| refusal.describe("friend row"))?;
        Ok(Targets {
            row,
            site,
            child,
            user_id,
        })
    }

    extern "C-unwind" fn row_detour(
        out: usize,
        closure: *const *const u8,
        window: *mut c_void,
        app: *mut c_void,
    ) -> usize {
        // SAFETY: set before the entry is patched.
        let original: RowBuilder = unsafe { transmute(ROW.load(Ordering::Acquire)) };
        if let Some(targets) = NATIVE.get() {
            // SAFETY: the closure's first word is the row's props, which hold the user id at the offset read there.
            let user = unsafe { closure.read().add(targets.user_id).cast::<u64>().read() };
            BUILDING.set(Some((user, app)));
            Gpui::drew_rows(crate::components::gpui::Rows::Lists, window);
        }
        let built = original(out, closure, window, app);
        BUILDING.set(None);
        built
    }

    extern "C-unwind" fn append_name(out: *mut Div, line: *mut Div, name: usize) -> *mut Div {
        let targets = NATIVE.get().expect("set before the call is replaced");
        // SAFETY: the replaced call's own target, given the arguments it was called with.
        let original: AppendName = unsafe { transmute(targets.child) };
        let built = original(out, line, name);
        let Some((user, app)) = BUILDING.take() else {
            return built;
        };
        let decorations = shown(Row::Friend { user });
        if decorations.is_empty() {
            return built;
        }
        let g = Gpui;
        gpui::render_with_app(app, || {
            let mut items = g.style(g.flex(g.div()), |style| {
                style.flex_shrink(0.0);
                style.put(style.layout.align_items, 4u8);
                style.px::<2>(style.layout.gap, GAP);
                style.px::<1>(style.layout.padding + 24, GAP);
            });
            for (index, decoration) in decorations.iter().enumerate() {
                items = g.child(items, dm_item(&g, index, decoration));
            }
            // SAFETY: the call wrote its line to `out`, which gets the longer one instead.
            unsafe { out.write(g.child(out.read(), items)) };
        });
        built
    }

    pub fn install(image: &Image) -> String {
        let result = locate(image).and_then(|targets| {
            replace_direct_call(
                image,
                targets.site,
                targets.child,
                append_name as *const () as usize,
                || NATIVE.set(targets).map_err(|_| "already installed"),
            )?;
            // SAFETY: locate checked that the row reads four arguments, and the detour forwards them.
            let hook = unsafe { Hook::install(targets.row, row_detour as *const () as usize, &ROW) }?;
            std::mem::forget(hook);
            Ok(targets)
        });
        match result {
            Ok(targets) => format!("friend_decorators: ready at {:#x}", targets.row - image.base),
            Err(error) => format!("friend_decorators: {error}"),
        }
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn locates_the_friend_rows() {
            use crate::utils::pins::{Offset, Pins};
            let Some((_memory, image)) = crate::utils::image::testing::load("EQUICORD_TEST_PE") else {
                return;
            };
            let targets = super::locate(&image).expect("friend rows");
            let mut pins = Pins::open(&image, "friend_decorators");
            pins.address("row", targets.row);
            pins.address("site", targets.site);
            pins.address("child", targets.child);
            pins.pin("user_id_offset", Offset(targets.user_id));
        }
    }
}
