use std::cell::Cell;
use std::ops::ControlFlow;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};

use crate::components::gpui;
use crate::plugin_api::extensions;
use crate::utils::flow::{self, Holder, Value};
use crate::utils::hook::Hook;
use crate::utils::image::{Image, Slots, Survivors, choose};
use crate::utils::ops::{Op, Target};
use crate::utils::sys::is_plausible_ptr;

use super::native_accessories::runtime::{decorations_box, empty_box};
use super::{HEADER_DECORATIONS, RowKind, header_decorations, rendered_channel};

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct HeaderTarget {
    pub assembler: usize,
    pub append: usize,
    pub styles: Vec<usize>,
    pub compact: usize,
    pub tag: usize,
    pub compact_slot: usize,
    pub message: usize,
}

type Assemble = extern "C-unwind" fn(usize, *mut u8) -> usize;
type Append = extern "C-unwind" fn(usize, usize) -> usize;
type Style = extern "C-unwind" fn(usize) -> usize;

static ASSEMBLE: AtomicUsize = AtomicUsize::new(0);
static TARGET: OnceLock<HeaderTarget> = OnceLock::new();

fn called(image: &Image, target: Target) -> Option<usize> {
    match target {
        Target::Direct(at) => Some(at),
        Target::Slot(slot) => image.slot(slot, Slots::InImage),
        Target::Register(_) | Target::Memory(_) => None,
    }
}

pub fn locate(image: &Image) -> Result<HeaderTarget, String> {
    let referencing = |needle: &[u8]| crate::patches::locate::functions_referencing(image, needle);
    let both = |first: &[u8], second: &[u8]| -> Vec<usize> {
        referencing(first).intersection(&referencing(second)).copied().collect()
    };
    let builder =
        choose(both(b"\x0fmessage-author-", b"username-badges"), Survivors::One, Ok).named("message header builder")?;
    let assembler =
        choose(both(b"message-time-line", b"name-colon"), Survivors::One, Ok).named("message header assembler")?;
    let template =
        choose(image.find(b"\x0fmessage-author-"), Survivors::One, Ok).named("message author id template")?;

    let (from, to) = image
        .function_bounds(builder)
        .ok_or("message header builder bounds missing")?;
    let mut formatted = None;
    let mut message = None;
    flow::walk::<()>(image, from, to, |insn, state| {
        let Op::Call(target) = insn.op else {
            return ControlFlow::Continue(());
        };
        if let Some(at) = (0..4).position(|n| state.argument(n) == Value::Address(template))
            && let Value::Stack(arguments) = state.argument(at + 1)
            && let Value::Stack(id) = state.pointee(Value::Stack(arguments))
        {
            formatted = Some(id);
        }
        if called(image, target) == Some(assembler)
            && let Value::Stack(parts) = state.argument(1)
            && let Some(id) = formatted
        {
            let found: Vec<usize> = (0..0x100)
                .step_by(8)
                .filter(|&offset| state.pointee(Value::Stack(parts + offset as i64)) == Value::Stack(id))
                .collect();
            message = Some(found);
        }
        ControlFlow::Continue(())
    });
    let message = match message.as_deref() {
        Some(&[offset]) => offset,
        Some(found) => {
            return Err(format!(
                "message id in the header parts not unique ({} matches)",
                found.len()
            ));
        }
        None => return Err("message header builder never calls the assembler with the formatted id".to_owned()),
    };

    let (from, to) = image
        .function_bounds(assembler)
        .filter(|&(from, _)| from == assembler)
        .ok_or("message header assembler bounds missing")?;
    let formed = flow::addresses(image, from, to);
    let site = |text: &[u8], name: &str| {
        let strings = image.find(text);
        choose(
            formed
                .iter()
                .filter(|(_, target)| strings.contains(target))
                .map(|&(at, _)| at),
            Survivors::One,
            Ok,
        )
        .named(name)
    };
    let time_line = site(b"message-time-line", "message-time-line node")?;
    let colon = site(b"name-colon", "name-colon text")?;
    let mut compact = Vec::new();
    let mut styles: Vec<usize> = Vec::new();
    let mut styling = false;
    let mut tag = None;
    let mut compact_slot = None;
    flow::walk::<()>(image, from, to, |insn, state| {
        if compact.is_empty()
            && matches!(insn.op, Op::Load { size: 1, .. } | Op::Compare { .. })
            && let Some(mem) = insn.mem
            && mem.accessed() == 0
            && let Some(base) = mem.base
            && let Value::Loaded {
                from: Holder::Argument(1),
                offset,
                size: 8,
            } = state.value(base)
        {
            compact.push(offset as usize);
            styling = true;
        }
        let Op::Call(target) = insn.op else {
            return ControlFlow::Continue(());
        };
        let callee = called(image, target);
        if styling {
            let chained = match state.argument(0) {
                Value::Argument(0) => styles.is_empty(),
                Value::Returned(previous) => previous.is_some() && previous == styles.last().copied(),
                _ => false,
            };
            match callee.filter(|_| chained) {
                Some(style) => styles.push(style),
                None => styling = false,
            }
        }
        if let Value::Loaded {
            from: Holder::Argument(1),
            offset,
            size: 8,
        } = state.argument(1)
            && let Some(callee) = callee
        {
            if insn.at < time_line {
                tag = Some((offset as usize, callee));
            }
            if insn.at < colon {
                compact_slot = Some((offset as usize, callee));
            }
        }
        ControlFlow::Continue(())
    });
    let [compact] = compact[..] else {
        return Err("compact flag of the message header parts not found".to_owned());
    };
    let (Some((tag, append)), Some((compact_slot, compact_append))) = (tag, compact_slot) else {
        return Err("message header tag or compact slot not found".to_owned());
    };
    if append != compact_append || tag == compact_slot || styles.is_empty() {
        return Err("message header slots are not appended the same way".to_owned());
    }
    Ok(HeaderTarget {
        assembler,
        append,
        styles,
        compact,
        tag,
        compact_slot,
        message,
    })
}

/// The other way Phoenix puts a header together: its layout draws the whole line, and this function names it after
/// the message.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LineTarget {
    pub named: usize,
    /// Where its first argument keeps the message.
    pub owner: usize,
    /// The id inside that message.
    pub message: usize,
}

type Named = extern "C-unwind" fn(usize, usize, usize, usize, usize) -> usize;
static NAMED: AtomicUsize = AtomicUsize::new(0);
static LINE: OnceLock<LineTarget> = OnceLock::new();

pub fn locate_line(image: &Image) -> Result<LineTarget, String> {
    const TEMPLATE: &[u8] = b"\x0fmessage-header-";
    let templates = image.find(TEMPLATE);
    let lines: Vec<LineTarget> = crate::patches::locate::functions_referencing(image, TEMPLATE)
        .into_iter()
        .filter_map(|function| line_target(image, function, &templates))
        .collect();
    match lines[..] {
        [line] => Ok(line),
        _ => Err(format!("message header line not unique ({} matches)", lines.len())),
    }
}

fn line_target(image: &Image, named: usize, templates: &[usize]) -> Option<LineTarget> {
    let (from, to) = image.function_bounds(named).filter(|&(from, _)| from == named)?;
    let mut found = Vec::new();
    flow::walk::<()>(image, from, to, |insn, state| {
        if matches!(insn.op, Op::Call(_))
            && let Some(at) =
                (0..3).position(|n| matches!(state.argument(n), Value::Address(at) if templates.contains(&at)))
            && let Value::Stack(arguments) = state.argument(at + 1)
            && let Value::Offset {
                from:
                    Holder::Loaded {
                        from: flow::Root::Argument(0),
                        offset: owner,
                    },
                offset: message,
            } = state.pointee(Value::Stack(arguments))
        {
            found.push((owner as usize, message as usize));
        }
        ControlFlow::Continue(())
    });
    found.sort_unstable();
    found.dedup();
    match found[..] {
        [(owner, message)] => Some(LineTarget { named, owner, message }),
        _ => None,
    }
}

/// The message whose row is drawn now, and whether its decorations are in the line already.
#[derive(Clone, Copy, Default)]
struct Drawn {
    message: u64,
    channel: u64,
    placed: bool,
}

thread_local! {
    static DRAWN: Cell<Drawn> = const { Cell::new(Drawn { message: 0, channel: 0, placed: false }) };
}

/// Notes the message a row draws until it is dropped.
pub(super) struct DrawnRow(Drawn);

impl DrawnRow {
    pub(super) fn enter((message, channel): (u64, u64)) -> Self {
        Self(DRAWN.with(|drawn| {
            drawn.replace(Drawn {
                message,
                channel,
                placed: false,
            })
        }))
    }
}

impl Drop for DrawnRow {
    fn drop(&mut self) {
        DRAWN.with(|drawn| drawn.set(self.0));
    }
}

type Time = extern "C-unwind" fn(usize, usize) -> usize;
static TIME: AtomicUsize = AtomicUsize::new(0);

/// Finds the function that draws the time of a message. Everything that builds a header line draws the name and the
/// time right after it, so it is the first function called after the name in all of them.
pub fn locate_time(image: &Image, line: &LineTarget) -> Result<usize, String> {
    let names = crate::patches::locate::functions_referencing(image, b"\x05name-");
    let mut builders: Vec<(usize, usize)> = image
        .callers(line.named)
        .into_iter()
        .filter_map(|at| image.function_bounds(at))
        .collect();
    builders.sort_unstable();
    builders.dedup();
    let mut times = Vec::new();
    for &(from, to) in &builders {
        let calls = image.calls_in(from, to);
        let after: Vec<usize> = calls
            .windows(2)
            .filter(|pair| names.contains(&pair[0].1))
            .map(|pair| pair[1].1)
            .collect();
        let [time] = after[..] else {
            return Err(format!("message name drawn {} times in a header", after.len()));
        };
        times.push(time);
    }
    times.dedup();
    match times[..] {
        [time] if builders.len() > 1 => Ok(time),
        _ => Err(format!(
            "message time not unique ({} matches in {} headers)",
            times.len(),
            builders.len()
        )),
    }
}

extern "C-unwind" fn message_time(header: usize, compact: usize) -> usize {
    // SAFETY: the trampoline is stored before the entry is patched.
    let original: Time = unsafe { std::mem::transmute(TIME.load(Ordering::Acquire)) };
    let time = original(header, compact);
    let drawn = DRAWN.with(Cell::get);
    if drawn.message == 0
        || drawn.placed
        || !gpui::is_ready()
        || !extensions::has_visible_slot(RowKind::Decoration.slot())
    {
        return time;
    }
    let Some(target) = TARGET.get() else {
        return time;
    };
    let styled = |node: usize| {
        target.styles.iter().fold(node, |node, &style| {
            // SAFETY: the locator read these one-argument box styles from the assembler.
            unsafe { std::mem::transmute::<usize, Style>(style)(node) }
        })
    };
    let Some(decorations) = header_decorations(drawn.channel, drawn.message, false)
        .and_then(|decorations| decorations_box(decorations, styled))
    else {
        return time;
    };
    DRAWN.with(|row| row.set(Drawn { placed: true, ..drawn }));
    if time == 0 {
        return decorations;
    }
    let Some(row) = empty_box() else {
        return time;
    };
    // SAFETY: the native append takes ownership of both boxes and returns the first one.
    unsafe {
        let append: Append = std::mem::transmute(target.append);
        append(append(styled(row), decorations), time)
    }
}

extern "C-unwind" fn name_line(context: usize, line: usize, a: usize, b: usize, c: usize) -> usize {
    // SAFETY: the trampoline is stored before the entry is patched.
    let original: Named = unsafe { std::mem::transmute(NAMED.load(Ordering::Acquire)) };
    let mut line = line;
    if let (Some(target), Some(at)) = (TARGET.get(), LINE.get())
        && line != 0
        && !DRAWN.with(Cell::get).placed
        && gpui::is_ready()
        && extensions::has_visible_slot(RowKind::Decoration.slot())
    {
        // SAFETY: the locator read both offsets from this function, whose arguments are live.
        let message = unsafe {
            let owner = ((context + at.owner) as *const usize).read();
            is_plausible_ptr(owner).then(|| ((owner + at.message) as *const u64).read())
        };
        if let Some(message) = message
            && let Some(channel) = rendered_channel(message)
            && let Some(decorations) = header_decorations(channel, message, false)
            && let Some(node) = decorations_box(decorations, |node| node)
        {
            // SAFETY: the line is an owned box, and the native append takes both and returns the line.
            line = unsafe { std::mem::transmute::<usize, Append>(target.append)(line, node) };
        }
    }
    original(context, line, a, b, c)
}

extern "C-unwind" fn assemble(header: usize, parts: *mut u8) -> usize {
    // SAFETY: the trampoline is stored before the entry is patched.
    let original: Assemble = unsafe { std::mem::transmute(ASSEMBLE.load(Ordering::Acquire)) };
    if let Some(target) = TARGET.get()
        && gpui::is_ready()
        && extensions::has_visible_slot(RowKind::Decoration.slot())
    {
        // SAFETY: the locator decoded these parts offsets from this build's builder and assembler.
        unsafe { decorate(target, parts) };
    }
    original(header, parts)
}

unsafe fn decorate(target: &HeaderTarget, parts: *mut u8) {
    // SAFETY: the parts struct is live for the assembler call and holds these pointer words.
    let word = |offset: usize| unsafe { parts.add(offset).cast::<usize>().read() };
    let (flag, id) = (word(target.compact), word(target.message));
    if !is_plausible_ptr(flag) || !is_plausible_ptr(id) {
        return;
    }
    // SAFETY: both point into the builder's frame, a bool and the message id it formatted.
    let (compact, message) = unsafe { (*(flag as *const u8) != 0, *(id as *const u64)) };
    let Some(channel) = rendered_channel(message) else {
        return;
    };
    let Some(decorations) = header_decorations(channel, message, compact) else {
        return;
    };
    // SAFETY: the slot is an `Option<Node>` the assembler consumes. Its old node moves into the box
    // and the box takes its place, so the assembler still owns exactly one node there.
    unsafe {
        let slot = parts
            .add(if compact { target.compact_slot } else { target.tag })
            .cast::<usize>();
        let append: Append = std::mem::transmute(target.append);
        let built = decorations_box(decorations, |node| {
            let node = target
                .styles
                .iter()
                .fold(node, |node, &style| std::mem::transmute::<usize, Style>(style)(node));
            append(node, slot.read())
        });
        if let Some(node) = built {
            slot.write(node);
        }
    }
}

pub(super) fn install(image: &Image) -> Result<(), String> {
    use crate::utils::arguments::forwards;
    let target = locate(image)?;
    let line = locate_line(image).and_then(|line| {
        forwards(image, line.named, 5).map_err(|refusal| refusal.describe("message header line"))?;
        Ok(line)
    });
    for (function, count) in [(target.assembler, 2), (target.append, 2)]
        .into_iter()
        .chain(target.styles.iter().map(|&style| (style, 1)))
    {
        forwards(image, function, count).map_err(|refusal| refusal.describe("message header"))?;
    }
    let assembler = target.assembler;
    TARGET
        .set(target)
        .map_err(|_| "message header already prepared".to_owned())?;
    // SAFETY: the assembler takes the header node and the parts pointer and returns the node, checked above.
    let hook = unsafe { Hook::install(assembler, assemble as *const () as usize, &ASSEMBLE) }?;
    std::mem::forget(hook);
    match line {
        Ok(line) => {
            let time = locate_time(image, &line).and_then(|time| {
                forwards(image, time, 2).map_err(|refusal| refusal.describe("message time"))?;
                // SAFETY: it takes these two arguments, checked above, and returns a box or null.
                unsafe { Hook::install(time, message_time as *const () as usize, &TIME) }
            });
            match time {
                Ok(hook) => std::mem::forget(hook),
                Err(err) => crate::log(&format!(
                    "message time not hooked, decorations go under the name: {err}"
                )),
            }
            let _ = LINE.set(line);
            // SAFETY: it takes these five arguments, checked above, and returns the line.
            match unsafe { Hook::install(line.named, name_line as *const () as usize, &NAMED) } {
                Ok(hook) => std::mem::forget(hook),
                Err(err) => crate::log(&format!("message header line not hooked: {err}")),
            }
        }
        Err(err) => crate::log(&format!("message header line unavailable: {err}")),
    }
    HEADER_DECORATIONS.store(true, Ordering::Release);
    Ok(())
}

#[cfg(test)]
#[test]
fn locates_the_message_header_slots() {
    use crate::utils::pins::{Address, Offset, Pins};
    for fixture in ["EQUICORD_TEST_PE", "EQUICORD_TEST_ELF", "EQUICORD_TEST_MACHO"] {
        let Some((_memory, image)) = crate::utils::image::testing::load(fixture) else {
            continue;
        };
        let found = locate(&image).unwrap_or_else(|error| panic!("{fixture}: {error}"));
        for (function, count) in [(found.assembler, 2), (found.append, 2)]
            .into_iter()
            .chain(found.styles.iter().map(|&style| (style, 1)))
        {
            crate::utils::arguments::forwards(&image, function, count)
                .unwrap_or_else(|refusal| panic!("{fixture}: {}", refusal.describe("message header")));
        }
        if fixture == "EQUICORD_TEST_PE" {
            let line = locate_line(&image).unwrap_or_else(|error| panic!("{fixture}: {error}"));
            assert_eq!(line.owner, 8);
            crate::utils::arguments::forwards(&image, line.named, 5)
                .unwrap_or_else(|refusal| panic!("{fixture}: {}", refusal.describe("message header line")));
            let time = locate_time(&image, &line).unwrap_or_else(|error| panic!("{fixture}: {error}"));
            crate::utils::arguments::forwards(&image, time, 2)
                .unwrap_or_else(|refusal| panic!("{fixture}: {}", refusal.describe("message time")));
            println!("message time at {:#x}", time - image.base);
        }
        let mut pins = Pins::open(&image, "message_header");
        pins.pin("assembler", Address(found.assembler - image.base));
        pins.pin("append", Address(found.append - image.base));
        pins.list("styles", found.styles.iter().map(|style| Address(style - image.base)));
        pins.pin("compact_offset", Offset(found.compact));
        pins.pin("tag_offset", Offset(found.tag));
        pins.pin("compact_slot_offset", Offset(found.compact_slot));
        pins.pin("message_offset", Offset(found.message));
    }
}
