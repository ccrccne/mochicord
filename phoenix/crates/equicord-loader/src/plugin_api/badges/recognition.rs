#[cfg(windows)]
use core::ffi::c_void;
#[cfg(windows)]
use std::ffi::OsString;
#[cfg(windows)]
use std::os::windows::ffi::OsStringExt;

pub const EQUICORD_DONOR: u8 = 2;
pub const VENCORD_DONOR: u8 = 4;

#[cfg(windows)]
#[link(name = "urlmon")]
unsafe extern "system" {
    fn URLDownloadToCacheFileW(
        caller: *mut c_void,
        url: *const u16,
        path: *mut u16,
        len: u32,
        reserved: u32,
        callback: *mut c_void,
    ) -> i32;
}

#[cfg(windows)]
pub fn download(url: &str) -> Option<Vec<u8>> {
    let url: Vec<u16> = url.encode_utf16().chain([0]).collect();
    let mut path = [0u16; 1024];
    // SAFETY: URLMon fills the caller-owned UTF-16 path with its cached download.
    let result = unsafe {
        URLDownloadToCacheFileW(
            std::ptr::null_mut(),
            url.as_ptr(),
            path.as_mut_ptr(),
            path.len() as u32,
            0,
            std::ptr::null_mut(),
        )
    };
    if result < 0 {
        return None;
    }
    let len = path.iter().position(|&value| value == 0)?;
    std::fs::read(OsString::from_wide(&path[..len])).ok()
}

#[cfg(not(windows))]
pub fn download(url: &str) -> Option<Vec<u8>> {
    crate::api::rest::download_https(url)
}

fn fetch_donors(fresh: bool) -> Vec<(u8, Vec<u8>)> {
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |since| since.as_secs());
    [
        ("https://badge.equicord.org/badges.json", EQUICORD_DONOR),
        ("https://badges.vencord.dev/badges.json", VENCORD_DONOR),
    ]
    .into_iter()
    .filter_map(|(url, flag)| {
        let url = if fresh {
            format!("{url}?{stamp}")
        } else {
            url.to_owned()
        };
        #[cfg(feature = "quickjs")]
        let data = download(&url)?;
        #[cfg(not(feature = "quickjs"))]
        let data = {
            let response = crate::bridge::fetch_public(serde_json::json!({"method":"GET","path":url})).ok()?;
            if response.status != 200 {
                return None;
            }
            response.bytes
        };
        let ingested = if flag == EQUICORD_DONOR {
            crate::plugin_api::badges::ingest_equicord_donors(&data)
        } else {
            crate::plugin_api::badges::ingest_vencord_donors(&data)
        };
        ingested.then_some((flag, data))
    })
    .collect()
}

#[cfg_attr(not(windows), allow(dead_code))]
pub fn refetch() {
    std::thread::spawn(|| {
        let (text, variant) = if fetch_donors(true).len() == 2 {
            ("Successfully refetched badges!", "success")
        } else {
            ("Failed to refetch badges.", "danger")
        };
        let _ = crate::plugins::natives::call("showToast", &serde_json::json!([text, variant]));
    });
}
