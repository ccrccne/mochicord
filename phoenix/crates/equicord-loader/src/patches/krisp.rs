// Our load-config patch breaks Discord.exe's Authenticode signature, which Krisp
// checks. wintrust memory-maps the file to hash it, so we map that view copy-on-
// write and restore the original flags in the copy: hash matches, file untouched.
// Discord asks more than once and other code reads the file too, so every view that
// covers the flags gets them.

use std::collections::HashSet;
use std::ffi::{OsString, c_void};
use std::os::windows::ffi::OsStringExt;
use std::sync::atomic::{AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::sync::{OnceLock, RwLock};

use crate::utils::hook::Hook;

#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetModuleHandleW(name: *const u16) -> *mut c_void;
    fn GetProcAddress(module: *mut c_void, name: *const u8) -> *const c_void;
    fn GetFinalPathNameByHandleW(h: *mut c_void, buf: *mut u16, len: u32, flags: u32) -> u32;
}

use super::repatch::load_config::{DependentFlags, FileOffset};
const PAGE_READONLY: u32 = 0x02;
const PAGE_WRITECOPY: u32 = 0x08;
const SEC_IMAGE: u32 = 0x0100_0000;

type NtCreateSectionFn =
    unsafe extern "system" fn(*mut *mut c_void, u32, *mut c_void, *mut i64, u32, u32, *mut c_void) -> i32;
type NtMapViewFn = unsafe extern "system" fn(
    *mut c_void,
    *mut c_void,
    *mut *mut c_void,
    usize,
    usize,
    *mut i64,
    *mut usize,
    u32,
    u32,
    u32,
) -> i32;

static CS_TRAMP: AtomicUsize = AtomicUsize::new(0);
static MV_TRAMP: AtomicUsize = AtomicUsize::new(0);
static FLAGS_OFFSET: AtomicU64 = AtomicU64::new(0);
static ORIGINAL_FLAGS: AtomicU32 = AtomicU32::new(0);
static SECTIONS: RwLock<Option<HashSet<usize>>> = RwLock::new(None);
static EXE_NAME: OnceLock<String> = OnceLock::new();

// DependentLoadFlags file offset in Discord.exe and its value before our patch, or
// None if the file is not patched (signature intact, nothing to spoof).
fn original_flags(exe: &std::path::Path) -> Option<(FileOffset, DependentFlags)> {
    let flags = super::repatch::load_config::load_flags(exe)?;
    flags
        .value
        .allows_app_dir()
        .then_some((flags.offset, flags.value.without_app_dir()))
}

fn is_discord_exe(handle: *mut c_void) -> bool {
    let mut buf = [0u16; 600];
    // SAFETY: a valid buffer; a failed query returns 0 and we treat as not-Discord.
    let n = unsafe { GetFinalPathNameByHandleW(handle, buf.as_mut_ptr(), buf.len() as u32, 0) };
    if n == 0 || n as usize >= buf.len() {
        return false;
    }
    let path = OsString::from_wide(&buf[..n as usize]).to_string_lossy().to_lowercase();
    EXE_NAME.get().is_some_and(|name| path.ends_with(name.as_str()))
}

fn is_tagged(section: usize) -> bool {
    SECTIONS
        .read()
        .unwrap_or_else(|e| e.into_inner())
        .as_ref()
        .is_some_and(|sections| sections.contains(&section))
}

fn untag(section: usize) {
    if let Some(sections) = SECTIONS.write().unwrap_or_else(|e| e.into_inner()).as_mut() {
        sections.remove(&section);
    }
}

extern "system" fn create_section_detour(
    section_handle: *mut *mut c_void,
    access: u32,
    object_attributes: *mut c_void,
    maximum_size: *mut i64,
    protect: u32,
    allocation: u32,
    file: *mut c_void,
) -> i32 {
    // Only an upgraded read-only Discord.exe section is tagged, so the later write
    // can only land on a copy-on-write page, never read-only or file-backed shared.
    let upgrade =
        protect & 0xFF == PAGE_READONLY && allocation & SEC_IMAGE == 0 && !file.is_null() && is_discord_exe(file);
    let protect = if upgrade {
        protect & !0xFF | PAGE_WRITECOPY
    } else {
        protect
    };
    let orig: NtCreateSectionFn = unsafe { std::mem::transmute(CS_TRAMP.load(Ordering::Acquire)) };
    let status = unsafe {
        orig(
            section_handle,
            access,
            object_attributes,
            maximum_size,
            protect,
            allocation,
            file,
        )
    };
    if status >= 0 && !section_handle.is_null() {
        let section = unsafe { *section_handle } as usize;
        if upgrade {
            SECTIONS
                .write()
                .unwrap_or_else(|e| e.into_inner())
                .get_or_insert_with(HashSet::new)
                .insert(section);
        } else if is_tagged(section) {
            // Windows gave the handle of a closed section to another one.
            untag(section);
        }
    }
    status
}

extern "system" fn map_view_detour(
    section: *mut c_void,
    process: *mut c_void,
    base: *mut *mut c_void,
    zero_bits: usize,
    commit: usize,
    section_offset: *mut i64,
    view_size: *mut usize,
    inherit: u32,
    allocation: u32,
    protect: u32,
) -> i32 {
    // Copy-on-write only the one view that will cover our byte; wintrust maps the
    // file in hundreds of chunks and upgrading them all makes the hash crawl.
    let off = FLAGS_OFFSET.load(Ordering::Relaxed);
    let start = if section_offset.is_null() {
        0
    } else {
        (unsafe { *section_offset }) as u64
    };
    let want = if view_size.is_null() {
        0
    } else {
        (unsafe { *view_size }) as u64
    };
    let covers = protect & 0xFF == PAGE_READONLY
        && start <= off
        && (want == 0 || off + 2 <= start.saturating_add(want))
        && is_tagged(section as usize);
    let orig: NtMapViewFn = unsafe { std::mem::transmute(MV_TRAMP.load(Ordering::Acquire)) };
    let map = |protect: u32| unsafe {
        orig(
            section,
            process,
            base,
            zero_bits,
            commit,
            section_offset,
            view_size,
            inherit,
            allocation,
            protect,
        )
    };
    if !covers {
        return map(protect);
    }
    let status = map(protect & !0xFF | PAGE_WRITECOPY);
    if status < 0 {
        // Another section by now, or no memory for a copy: the caller gets what it asked for.
        untag(section as usize);
        return map(protect);
    }
    if !base.is_null() {
        let start = if section_offset.is_null() {
            0
        } else {
            (unsafe { *section_offset }) as u64
        };
        let size = if view_size.is_null() {
            0
        } else {
            (unsafe { *view_size }) as u64
        };
        if start <= off && off + 2 <= start.saturating_add(size) {
            let addr = unsafe { *base } as usize + (off - start) as usize;
            let original = DependentFlags(ORIGINAL_FLAGS.load(Ordering::Relaxed) as u16);
            // Verify the mapped bytes match the patched host flags before modifying copy-on-write memory.
            let current = unsafe { (addr as *const u16).read_unaligned() };
            if current == original.with_app_dir().0 {
                let bytes = original.0.to_le_bytes();
                // SAFETY: the view is copy-on-write, so this restores the original flags
                // in a private page copy; both bytes are inside the view.
                unsafe { std::ptr::copy_nonoverlapping(bytes.as_ptr(), addr as *mut u8, 2) };
            }
        }
    }
    status
}

pub fn install() -> String {
    match std::env::current_exe() {
        Ok(exe) => install_for(&exe),
        Err(err) => format!("krisp: no host exe: {err}"),
    }
}

fn install_for(exe: &std::path::Path) -> String {
    let Some((off, orig)) = original_flags(exe) else {
        return "krisp: host signature intact; spoof not needed".to_owned();
    };
    let Some(name) = exe
        .file_name()
        .map(|name| format!("\\{}", name.to_string_lossy().to_lowercase()))
    else {
        return "krisp: could not name the host exe".to_owned();
    };
    let _ = EXE_NAME.set(name);
    FLAGS_OFFSET.store(off.0, Ordering::Relaxed);
    ORIGINAL_FLAGS.store(u32::from(orig.0), Ordering::Relaxed);

    let nt: Vec<u16> = "ntdll.dll".encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: a null-terminated module name; ntdll is always loaded.
    let ntdll = unsafe { GetModuleHandleW(nt.as_ptr()) };
    if ntdll.is_null() {
        return "krisp: ntdll unavailable".to_owned();
    }
    // SAFETY: GetProcAddress for known ntdll exports.
    let create = unsafe { GetProcAddress(ntdll, c"NtCreateSection".as_ptr().cast()) as usize };
    let map = unsafe { GetProcAddress(ntdll, c"NtMapViewOfSection".as_ptr().cast()) as usize };
    if create == 0 || map == 0 {
        return "krisp: section calls not found".to_owned();
    }
    // SAFETY: both have relocatable syscall-stub prologues; detours match their ABI.
    match unsafe {
        Hook::install_all(&[
            (create, create_section_detour as *const () as usize, &CS_TRAMP),
            (map, map_view_detour as *const () as usize, &MV_TRAMP),
        ])
    } {
        Ok(()) => {
            format!(
                "krisp: section-hash spoof installed (flags {:#06x} at {:#x})",
                orig.0, off.0
            )
        }
        Err((idx, err)) => format!("krisp: hook {idx} failed: {err}"),
    }
}

const MEDIA_LIBRARY: &str = "discord_media_core.dll";
static ON_MEDIA_LIBRARY: OnceLock<fn(usize, usize) -> String> = OnceLock::new();

#[repr(C)]
struct UnicodeString {
    length: u16,
    _maximum_length: u16,
    buffer: *const u16,
}

#[repr(C)]
struct LoadedDll {
    _flags: u32,
    _full_name: *const UnicodeString,
    base_name: *const UnicodeString,
    base: usize,
    size: u32,
}

type DllNotificationFn = unsafe extern "system" fn(u32, *const LoadedDll, *mut c_void);
type LdrRegisterDllNotificationFn =
    unsafe extern "system" fn(u32, DllNotificationFn, *mut c_void, *mut *mut c_void) -> i32;

unsafe extern "system" fn media_library_loaded(reason: u32, data: *const LoadedDll, _context: *mut c_void) {
    const LOADED: u32 = 1;
    let Some(on_load) = ON_MEDIA_LIBRARY.get().filter(|_| reason == LOADED && !data.is_null()) else {
        return;
    };
    // SAFETY: the loader passes a valid record whose name buffer holds `length` bytes.
    let (name, base, size) = unsafe {
        let data = &*data;
        let name = &*data.base_name;
        let units = std::slice::from_raw_parts(name.buffer, usize::from(name.length / 2));
        (OsString::from_wide(units), data.base, data.size as usize)
    };
    if name.to_string_lossy().eq_ignore_ascii_case(MEDIA_LIBRARY) {
        crate::log(&format!("BlockKrisp: {}", on_load(base, size)));
    }
}

// The media engine may load its library after startup, so `on_load` runs now or when it maps.
pub fn watch_media_library(on_load: fn(usize, usize) -> String) -> String {
    let name: Vec<u16> = MEDIA_LIBRARY.encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: a null-terminated module name.
    let module = unsafe { GetModuleHandleW(name.as_ptr()) } as usize;
    if module != 0 {
        // SAFETY: a loaded module's headers are mapped; SizeOfImage sits 0x50 past the PE signature.
        let size = unsafe {
            let pe = std::ptr::read_unaligned((module + 0x3c) as *const u32) as usize;
            std::ptr::read_unaligned((module + pe + 0x50) as *const u32) as usize
        };
        return on_load(module, size);
    }
    if ON_MEDIA_LIBRARY.set(on_load).is_err() {
        return format!("{MEDIA_LIBRARY} is already watched");
    }
    let nt: Vec<u16> = "ntdll.dll".encode_utf16().chain(std::iter::once(0)).collect();
    // SAFETY: a null-terminated module name; ntdll is always loaded.
    let ntdll = unsafe { GetModuleHandleW(nt.as_ptr()) };
    if ntdll.is_null() {
        return "ntdll unavailable".to_owned();
    }
    // SAFETY: GetProcAddress for a known ntdll export.
    let register = unsafe { GetProcAddress(ntdll, c"LdrRegisterDllNotification".as_ptr().cast()) } as usize;
    if register == 0 {
        return "LdrRegisterDllNotification not found".to_owned();
    }
    // SAFETY: the export has this signature, the callback lives for the whole process.
    let register: LdrRegisterDllNotificationFn = unsafe { std::mem::transmute(register) };
    let mut cookie = std::ptr::null_mut();
    // SAFETY: valid callback and out pointer; the registration is never removed.
    let status = unsafe { register(0, media_library_loaded, std::ptr::null_mut(), &mut cookie) };
    if status < 0 {
        return format!("DLL notification refused ({status:#x})");
    }
    format!("waiting for {MEDIA_LIBRARY}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::ffi::OsStrExt;

    #[repr(C)]
    struct FileInfo {
        size: u32,
        path: *const u16,
        file: *mut c_void,
        subject: *const c_void,
    }

    #[repr(C)]
    struct TrustData {
        size: u32,
        policy: *mut c_void,
        sip: *mut c_void,
        ui: u32,
        revocation: u32,
        choice: u32,
        file: *const FileInfo,
        action: u32,
        state: *mut c_void,
        url: *const u16,
        flags: u32,
        context: u32,
        signature: *mut c_void,
    }

    #[link(name = "wintrust")]
    unsafe extern "system" {
        fn WinVerifyTrust(window: isize, action: *const [u32; 4], data: *mut TrustData) -> i32;
    }

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn CreateFileMappingW(
            file: *mut c_void,
            security: *mut c_void,
            protect: u32,
            high: u32,
            low: u32,
            name: *const u16,
        ) -> *mut c_void;
        fn MapViewOfFile(section: *mut c_void, access: u32, high: u32, low: u32, bytes: usize) -> *mut c_void;
        fn UnmapViewOfFile(view: *const c_void) -> i32;
        fn CloseHandle(handle: *mut c_void) -> i32;
    }

    fn verify(exe: &std::path::Path) -> i32 {
        // WINTRUST_ACTION_GENERIC_VERIFY_V2
        const ACTION: [u32; 4] = [0x00AA_C56B, 0x11D0_CD44, 0xC000_C28C, 0xEE95_C24F];
        let path: Vec<u16> = exe.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let info = FileInfo {
            size: size_of::<FileInfo>() as u32,
            path: path.as_ptr(),
            file: std::ptr::null_mut(),
            subject: std::ptr::null(),
        };
        let mut data = TrustData {
            size: size_of::<TrustData>() as u32,
            policy: std::ptr::null_mut(),
            sip: std::ptr::null_mut(),
            ui: 2,
            revocation: 0,
            choice: 1,
            file: &info,
            action: 0,
            state: std::ptr::null_mut(),
            url: std::ptr::null(),
            // Only what is on this computer: no revocation, nothing downloaded.
            flags: 0x10 | 0x1000,
            context: 0,
            signature: std::ptr::null_mut(),
        };
        // SAFETY: the records are laid out as wintrust.h says and outlive the call.
        unsafe { WinVerifyTrust(-1, &ACTION, &mut data) }
    }

    /// What reading the icon of the host does.
    fn map_whole(exe: &std::path::Path) {
        use std::os::windows::io::AsRawHandle;
        let file = std::fs::File::open(exe).unwrap();
        // SAFETY: an open file, and the view is only made and dropped.
        unsafe {
            let section = CreateFileMappingW(
                file.as_raw_handle(),
                std::ptr::null_mut(),
                PAGE_READONLY,
                0,
                0,
                std::ptr::null(),
            );
            assert!(!section.is_null());
            let view = MapViewOfFile(section, 4, 0, 0, 0);
            assert!(!view.is_null());
            UnmapViewOfFile(view);
            CloseHandle(section);
        }
    }

    #[test]
    #[ignore = "needs EQUICORD_PATCHED_HOST, the path of a Discord.exe that loads Mochicord"]
    fn the_host_stays_signed_after_something_else_read_it() {
        let exe = std::path::PathBuf::from(std::env::var_os("EQUICORD_PATCHED_HOST").unwrap());
        assert_ne!(verify(&exe), 0, "this host is not patched");
        assert!(install_for(&exe).contains("installed"));
        for round in 0..3 {
            map_whole(&exe);
            assert_eq!(verify(&exe), 0, "round {round}");
        }
    }
}
