//! Notes in the log where Discord crashed: the address and what the stack of that thread points to in Discord and in
//! this loader. Discord's own report says nothing about the hooks.

use core::cell::Cell;
use core::ffi::c_void;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU32, Ordering};

#[link(name = "kernel32")]
unsafe extern "system" {
    fn AddVectoredExceptionHandler(first: u32, handler: extern "system" fn(*const Pointers) -> i32) -> *mut c_void;
    fn GetModuleHandleExW(flags: u32, address: *const c_void, module: *mut *mut c_void) -> i32;
}

#[repr(C)]
struct Pointers {
    record: *const Record,
    context: *const u8,
}

#[repr(C)]
struct Record {
    code: u32,
    flags: u32,
    next: *const Record,
    address: usize,
    parameters: u32,
    information: [usize; 15],
}

const ACCESS_VIOLATION: u32 = 0xC000_0005;
const ILLEGAL_INSTRUCTION: u32 = 0xC000_001D;
const CONTINUE_SEARCH: i32 = 0;
const RSP: usize = 0x98;
const STACK_READ: usize = 0x3000;
const MOST_FRAMES: usize = 40;
// An access violation can be caught by whoever caused it, so a few are noted and the rest are let through.
const MOST_NOTES: u32 = 4;

// CONTEXT keeps Rax, Rcx, Rdx, Rbx, Rsp, Rbp, Rsi, Rdi and R8 to R15 together.
const REGISTERS: usize = 0x78;
const NAMES: [&str; 16] = [
    "rax", "rcx", "rdx", "rbx", "rsp", "rbp", "rsi", "rdi", "r8", "r9", "r10", "r11", "r12", "r13", "r14", "r15",
];
const ELEMENT: usize = 40;

thread_local! {
    static DRAWN: Cell<([u8; ELEMENT], usize)> = const { Cell::new(([0; ELEMENT], 0)) };
}

/// Keeps the name of the last element this thread began to draw, for the note.
pub fn drawing(element: &str) {
    let len = element.len().min(ELEMENT);
    let mut name = [0; ELEMENT];
    name[..len].copy_from_slice(&element.as_bytes()[..len]);
    let _ = DRAWN.try_with(|drawn| drawn.set((name, len)));
}

fn drawn() -> String {
    let (name, len) = DRAWN.try_with(Cell::get).unwrap_or(([0; ELEMENT], 0));
    String::from_utf8_lossy(&name[..len]).into_owned()
}

static NOTES: AtomicU32 = AtomicU32::new(0);
static MODULES: OnceLock<[(&str, usize, usize); 2]> = OnceLock::new();

/// The name of the module an address is in, with the offset inside it.
fn place(modules: &[(&str, usize, usize)], address: usize) -> Option<String> {
    modules
        .iter()
        .find(|(_, base, size)| (*base..base + size).contains(&address))
        .map(|(name, base, _)| format!("{name}+{:#x}", address - base))
}

fn stack_base() -> usize {
    let base: usize;
    // SAFETY: gs:[8] is the StackBase of the running thread on x86-64 Windows.
    unsafe { core::arch::asm!("mov {}, gs:[8]", out(reg) base, options(nostack, readonly, preserves_flags)) };
    base
}

extern "system" fn note(pointers: *const Pointers) -> i32 {
    // SAFETY: Windows hands over valid records, and the stack is read only up to its base.
    unsafe {
        let record = &*(*pointers).record;
        if !matches!(record.code, ACCESS_VIOLATION | ILLEGAL_INSTRUCTION)
            || NOTES.fetch_add(1, Ordering::Relaxed) >= MOST_NOTES
        {
            return CONTINUE_SEARCH;
        }
        let Some(modules) = MODULES.get() else {
            return CONTINUE_SEARCH;
        };
        let rsp = (*pointers).context.add(RSP).cast::<usize>().read();
        let end = stack_base().min(rsp + STACK_READ);
        let frames: Vec<String> = (rsp..end.saturating_sub(7))
            .step_by(8)
            .filter_map(|at| place(modules, (at as *const usize).read()))
            .take(MOST_FRAMES)
            .collect();
        let registers: Vec<String> = NAMES
            .iter()
            .enumerate()
            .map(|(at, name)| {
                let value = (*pointers).context.add(REGISTERS + at * 8).cast::<usize>().read();
                format!(
                    "{name} {}",
                    place(modules, value).unwrap_or_else(|| format!("{value:#x}"))
                )
            })
            .collect();
        crate::log(&format!(
            "crash note: {:#x} at {}, target {:#x}, last element {:?}, {}, stack {}",
            record.code,
            place(modules, record.address).unwrap_or_else(|| format!("{:#x}", record.address)),
            record.information[1],
            drawn(),
            registers.join(", "),
            frames.join(" ")
        ));
    }
    CONTINUE_SEARCH
}

pub fn install(host: usize, host_size: usize) {
    const FROM_ADDRESS: u32 = 4;
    const UNCHANGED_COUNT: u32 = 2;
    let mut own = std::ptr::null_mut();
    // SAFETY: the address is inside this module, whose headers stay mapped. The handler lives as long as it does.
    unsafe {
        if GetModuleHandleExW(FROM_ADDRESS | UNCHANGED_COUNT, install as *const c_void, &mut own) == 0 {
            return;
        }
        let own = own as usize;
        let header = (own + 0x3C) as *const u32;
        let size = ((own + header.read_unaligned() as usize + 0x50) as *const u32).read_unaligned() as usize;
        if MODULES
            .set([("Discord", host, host_size), ("Mochicord", own, size)])
            .is_ok()
        {
            AddVectoredExceptionHandler(0, note);
        }
    }
}

#[cfg(test)]
#[test]
fn an_address_is_told_by_its_module() {
    let modules = [("Discord", 0x1000, 0x500), ("Mochicord", 0x9000, 0x100)];
    assert_eq!(place(&modules, 0x1010).as_deref(), Some("Discord+0x10"));
    assert_eq!(place(&modules, 0x90ff).as_deref(), Some("Mochicord+0xff"));
    assert_eq!(place(&modules, 0x1500), None);
}

#[cfg(test)]
#[test]
fn the_last_element_is_kept_even_when_its_name_is_long() {
    drawing("message-list");
    drawing("header");
    assert_eq!(drawn(), "header");
    drawing(&"ñ".repeat(60));
    assert!(drawn().starts_with("ññ"));
}
