//! Starts a reply to a message, or its edit, the way Phoenix's own hover bar buttons do.
//!
//! Each button sends a `MessagesMsg` with the message id and the button's kind to the handler of its chat pane. The
//! bar under the mouse routes messages to that handler on every frame, so the hook keeps the last one, and `run`
//! routes it the message the button would send.

use std::ffi::c_void;
use std::ops::ControlFlow;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, OnceLock};

use crate::plugin_api::message_popover;
use crate::utils::flow::{self, Value};
use crate::utils::image::{Callees, Image};
use crate::utils::ops::{Op, Reg, Target};

const MESSAGE_TYPE: &[u8] = b"discord_desktop_app_api::ui::message_row::MessagesMsg";
// The strong and the weak count of an Rc.
const RC_COUNTS: usize = 16;
// Enough that nothing Phoenix drops frees a message that lives on the stack.
const STRONG: u64 = 1 << 32;
const MOST_WORDS: usize = 64;

pub const REPLY: u8 = 4;
pub const EDIT: u8 = 8;

static ROUTE_TRAMPS: [AtomicUsize; 2] = [const { AtomicUsize::new(0) }; 2];
static SITES: OnceLock<Sites> = OnceLock::new();
static KEPT: Mutex<Option<Kept>> = Mutex::new(None);

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Sites {
    /// Hand a message to its handler. Phoenix compiles the same function twice.
    routers: [usize; 2],
    /// Frees an `Rc<dyn _>` that nothing holds any more.
    free: usize,
    /// The vtable of a boxed `MessagesMsg`.
    vtable: usize,
    size: usize,
    /// The first two words of the message a hover bar button sends.
    words: [u64; 2],
    reply: u8,
    edit: u8,
}

#[derive(Clone, Copy)]
struct Kept {
    handler: [usize; 2],
    message: u64,
}

fn bounds(image: &Image, at: usize, what: &str) -> Result<(usize, usize), String> {
    image.function_bounds(at).ok_or_else(|| format!("{what} has no bounds"))
}

/// The kind each button passes to the bar's button builder, in the order of the bar.
fn button_kinds(image: &Image, render: usize, primitive: usize) -> Result<Vec<(usize, u8)>, String> {
    let mut kinds = Vec::new();
    for (_, builder) in image.branches_of(render, Callees::DIRECT_AND_SLOT_CALLS) {
        if !image.callees(builder, Callees::DIRECT).contains(&primitive) {
            continue;
        }
        let (start, end) = bounds(image, builder, "a hover bar button")?;
        let mut bytes = Vec::new();
        let kind = flow::walk(image, start, end, |insn, state| {
            match insn.op {
                Op::Store { src, mem, size: 1, .. } => {
                    if let (Value::Stack(at), Value::Constant(byte)) = (state.address(mem, 0), state.operand(src)) {
                        bytes.push((at, byte as u8));
                    }
                }
                Op::Call(Target::Direct(callee)) if callee == primitive => {
                    let Value::Stack(sp) = state.value(Reg::SP) else {
                        return ControlFlow::Break(None);
                    };
                    let at = sp + 0x28;
                    return ControlFlow::Break(bytes.iter().rev().find(|(to, _)| *to == at).map(|&(_, byte)| byte));
                }
                _ => {}
            }
            ControlFlow::Continue(())
        })
        .flatten();
        kinds.push((builder, kind.unwrap_or(0)));
    }
    Ok(kinds)
}

type Stores = Vec<(i64, u8, Value)>;

/// The function that attaches a button's message, and the two words the message starts with.
fn button_message(image: &Image, primitive: usize) -> Result<(usize, [u64; 2]), String> {
    let (start, end) = bounds(image, primitive, "the hover bar button builder")?;
    let mut stores: Stores = Vec::new();
    flow::walk(image, start, end, |insn, state| {
        match insn.op {
            Op::Store { src, mem, size, .. } => {
                if let Value::Stack(at) = state.address(mem, 0) {
                    stores.push((at, size, state.operand(src)));
                }
            }
            Op::Call(Target::Direct(callee)) => {
                let last = |at, size| stores.iter().rev().find(|&&(to, len, _)| (to, len) == (at, size));
                if let Value::Stack(at) = state.argument(2)
                    && let Some(&(_, _, Value::Constant(tag))) = last(at, 8)
                    && let Some(&(_, _, Value::Constant(niche))) = last(at + 8, 8)
                    && last(at + 0x10, 8).is_some()
                    && last(at + 0x18, 1).is_some()
                {
                    return ControlFlow::Break((callee, [tag, niche]));
                }
            }
            _ => {}
        }
        ControlFlow::Continue(())
    })
    .ok_or_else(|| "the hover bar buttons send no message".to_owned())
}

/// The vtable the message is boxed with, which starts with its drop, size, alignment and first method.
fn message_vtable(image: &Image, attach: usize) -> Result<(usize, usize), String> {
    let (start, end) = bounds(image, attach, "the message attacher")?;
    flow::walk(image, start, end, |insn, state| {
        if let Op::Call(_) = insn.op
            && let Value::Address(at) = state.argument(1)
            && let Some(size) = image.read_uint(at + 8, 8)
            && image.read_uint(at + 16, 8) == Some(8)
            && (0x20..=MOST_WORDS * 8).contains(&size)
            && size.is_multiple_of(8)
        {
            return ControlFlow::Break((at, size));
        }
        ControlFlow::Continue(())
    })
    .ok_or_else(|| "the button message is not boxed".to_owned())
}

/// The functions that hand a message to its handler, and the one that frees an `Rc<dyn _>` nothing holds any more.
fn routers(image: &Image, attach: usize) -> Result<([usize; 2], usize), String> {
    let mut casts: Vec<usize> = image
        .find(MESSAGE_TYPE)
        .into_iter()
        .flat_map(|at| image.lea_refs(at))
        .filter_map(|site| image.function_start(site))
        .collect();
    casts.sort_unstable();
    casts.dedup();
    let mut found = Vec::new();
    for &cast in &casts {
        for router in image
            .callers(cast)
            .into_iter()
            .filter_map(|site| image.function_start(site))
        {
            let (start, end) = bounds(image, router, "a message router")?;
            let routes = flow::walk(image, start, end, |insn, state| match insn.op {
                Op::Call(Target::Direct(callee)) if callee == cast => {
                    ControlFlow::Break(state.argument(0) == Value::Argument(3))
                }
                _ => ControlFlow::Continue(()),
            });
            if routes == Some(true) {
                found.push(router);
            }
        }
    }
    found.sort_unstable();
    found.dedup();
    let sites = match found[..] {
        [one] => [one, 0],
        [one, other] => [one, other],
        _ => return Err(format!("{} functions route the messages, expected 2", found.len())),
    };
    let attached = image.callees(attach, Callees::DIRECT);
    let mut frees: Vec<usize> = found
        .iter()
        .flat_map(|&router| image.callers(router))
        .filter_map(|site| image.function_start(site))
        .filter(|&listener| !image.pointer_refs(listener).is_empty())
        .flat_map(|listener| image.callees(listener, Callees::DIRECT))
        .filter(|callee| attached.contains(callee) && !found.contains(callee))
        .collect();
    frees.sort_unstable();
    frees.dedup();
    let [free] = frees[..] else {
        return Err(format!(
            "the release of a handler is not unique ({} matches)",
            frees.len()
        ));
    };
    Ok((sites, free))
}

pub fn locate(image: &Image) -> Result<Sites, String> {
    if image.arm64 {
        return Err("only known on x86-64".to_owned());
    }
    let render = message_popover::locate_hover_bar_render(image)?;
    let primitive = message_popover::locate_hover_bar_buttons(image, render)?.primitive;
    let kinds = button_kinds(image, render, primitive)?;
    let replies: Vec<usize> = image
        .find(b"hover-bar-reply")
        .into_iter()
        .flat_map(|at| image.lea_refs(at))
        .filter_map(|site| image.function_start(site))
        .collect();
    let at = kinds
        .iter()
        .position(|(builder, _)| replies.contains(builder))
        .ok_or("the bar has no reply button")?;
    // Edit is the button before Reply.
    let edit = at.checked_sub(1).map_or(0, |before| kinds[before].1);
    let reply = kinds[at].1;
    if reply == 0 || edit == 0 || reply == edit {
        return Err(format!("the reply and edit buttons send {reply} and {edit}"));
    }
    let (attach, words) = button_message(image, primitive)?;
    let (vtable, size) = message_vtable(image, attach)?;
    let (routers, free) = routers(image, attach)?;
    Ok(Sites {
        routers,
        free,
        vtable,
        size,
        words,
        reply,
        edit,
    })
}

type Route = extern "C-unwind" fn(*mut c_void, *mut c_void, *const [usize; 2], *const [usize; 2]);

/// The value of an `Rc<dyn _>`, which its counts and its alignment come before.
unsafe fn value([rc, vtable]: [usize; 2]) -> *const u64 {
    // SAFETY: the third word of a vtable is the alignment.
    let align = unsafe { *((vtable + 16) as *const usize) };
    (rc + RC_COUNTS.next_multiple_of(align.max(1))) as *const u64
}

extern "C-unwind" fn route<const N: usize>(
    window: *mut c_void,
    app: *mut c_void,
    handler: *const [usize; 2],
    message: *const [usize; 2],
) {
    // SAFETY: Phoenix passes its handler and message by reference, and every `MessagesMsg` is larger than five words.
    unsafe {
        if let Some(sites) = SITES.get()
            && let words = value(*message)
            && *words == sites.words[0]
            && super::message_decorations::is_row(*words.add(2))
        {
            keep(*handler, *words.add(2), sites);
        }
    }
    // SAFETY: set before the entry is patched.
    let original: Route = unsafe { std::mem::transmute(ROUTE_TRAMPS[N].load(Ordering::Acquire)) };
    original(window, app, handler, message);
}

/// Keeps the handler of the message under the mouse, whose hover bar sends one on every frame. Other messages of the
/// pane carry sizes or pointers where these carry the id.
///
/// # Safety
/// Only on Phoenix's main thread, which is the only one that uses its `Rc`s.
unsafe fn keep(handler: [usize; 2], message: u64, sites: &Sites) {
    let Ok(mut kept) = KEPT.lock() else { return };
    if let Some(kept) = kept.as_mut()
        && kept.handler == handler
    {
        kept.message = message;
        return;
    }
    // SAFETY: the strong count comes first in an Rc.
    unsafe { *(handler[0] as *mut usize) += 1 };
    let old = kept.replace(Kept { handler, message });
    drop(kept);
    if let Some(Kept { handler, .. }) = old {
        // SAFETY: this is the count taken above, and `free` is what Phoenix calls when the last one goes.
        unsafe {
            let count = handler[0] as *mut usize;
            *count -= 1;
            if *count == 0 {
                let free: extern "C-unwind" fn(*const [usize; 2]) = std::mem::transmute(sites.free);
                free(&handler);
            }
        }
    }
}

/// Starts what `flags` asks for on the message, from inside a click on it.
///
/// # Safety
/// `window` and `app` must be the ones gpui passed to the listener that is running.
pub(crate) unsafe fn run(flags: u8, message: u64, window: *mut c_void, app: *mut c_void) -> bool {
    let Some(sites) = SITES.get() else { return false };
    let kind = match flags & (REPLY | EDIT) {
        REPLY => sites.reply,
        EDIT => sites.edit,
        _ => return false,
    };
    let handler = match KEPT.lock().ok().and_then(|kept| *kept) {
        Some(kept) if kept.message == message => kept.handler,
        _ => return false,
    };
    let mut boxed = [0u64; 2 + MOST_WORDS];
    boxed[0] = STRONG;
    boxed[1] = STRONG;
    boxed[2..4].copy_from_slice(&sites.words);
    boxed[4] = message;
    boxed[5] = u64::from(kind);
    let payload = [boxed.as_ptr() as usize, sites.vtable];
    let tramp = ROUTE_TRAMPS
        .iter()
        .map(|tramp| tramp.load(Ordering::Acquire))
        .find(|&at| at != 0);
    let Some(tramp) = tramp else { return false };
    // The handler may route more messages, so this holds a count of its own while it runs.
    // SAFETY: both routers take the same handler and message. The message has the layout and the words of the one a
    // button sends and owns nothing, and the handler only borrows it.
    unsafe {
        *(handler[0] as *mut usize) += 1;
        let route: Route = std::mem::transmute(tramp);
        route(window, app, &handler, &payload);
        let count = handler[0] as *mut usize;
        *count -= 1;
        if *count == 0 {
            let free: extern "C-unwind" fn(*const [usize; 2]) = std::mem::transmute(sites.free);
            free(&handler);
        }
    }
    true
}

pub fn install(image: &Image) -> String {
    use crate::utils::hook::Hook;
    let sites = match locate(image) {
        Ok(sites) => sites,
        Err(err) => return format!("message_actions: {err}"),
    };
    let _ = SITES.set(sites);
    let mut msg = format!("message_actions: reply {}, edit {}", sites.reply, sites.edit);
    let detours = [route::<0> as *const () as usize, route::<1> as *const () as usize];
    for ((site, detour), tramp) in sites.routers.into_iter().zip(detours).zip(&ROUTE_TRAMPS) {
        if site == 0 {
            continue;
        }
        // SAFETY: a router takes the window, the app, the handler and the message, and the detour passes all four.
        match unsafe { Hook::install(site, detour, tramp) } {
            Ok(hook) => {
                std::mem::forget(hook);
                msg.push_str(&format!(", hooked the router at {:#x}", site - image.base));
            }
            Err(err) => msg.push_str(&format!(", hook failed at {:#x}: {err}", site - image.base)),
        }
    }
    msg
}

#[cfg(test)]
mod tests {
    use crate::utils::image::testing::load;

    #[test]
    fn locates_the_reply_and_edit_messages() {
        let Some((_memory, image)) = load("EQUICORD_TEST_PE") else {
            return;
        };
        let sites = super::locate(&image).unwrap();
        println!(
            "routers {:x?} free {:#x}",
            sites.routers.map(|at| at.saturating_sub(image.base)),
            sites.free - image.base
        );
        assert_ne!(sites.reply, sites.edit);
        assert!(sites.size >= 0x20);
    }
}
