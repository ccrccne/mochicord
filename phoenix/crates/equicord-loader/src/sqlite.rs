use core::ffi::{CStr, c_char, c_void};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{RecvTimeoutError, Sender, SyncSender, channel, sync_channel};
use std::time::Duration;

#[cfg_attr(windows, link(name = "winsqlite3"))]
#[cfg_attr(
    target_os = "linux",
    link(name = "libsqlite3.so.0", kind = "dylib", modifiers = "+verbatim")
)]
#[cfg_attr(target_os = "macos", link(name = "sqlite3"))]
unsafe extern "C" {
    fn sqlite3_open_v2(path: *const c_char, db: *mut *mut c_void, flags: i32, vfs: *const c_char) -> i32;
    fn sqlite3_close(db: *mut c_void) -> i32;
    fn sqlite3_prepare_v2(
        db: *mut c_void,
        sql: *const c_char,
        len: i32,
        stmt: *mut *mut c_void,
        tail: *mut *const c_char,
    ) -> i32;
    fn sqlite3_bind_text(stmt: *mut c_void, index: i32, text: *const c_char, len: i32, destroy: *const c_void) -> i32;
    fn sqlite3_step(stmt: *mut c_void) -> i32;
    fn sqlite3_column_int64(stmt: *mut c_void, index: i32) -> i64;
    fn sqlite3_column_blob(stmt: *mut c_void, index: i32) -> *const u8;
    fn sqlite3_column_bytes(stmt: *mut c_void, index: i32) -> i32;
    fn sqlite3_finalize(stmt: *mut c_void) -> i32;
}

pub(crate) struct Db(*mut c_void);

impl Drop for Db {
    fn drop(&mut self) {
        // SAFETY: this wrapper owns the SQLite connection.
        unsafe { sqlite3_close(self.0) };
    }
}

impl Db {
    pub(crate) fn cache(user: u64) -> Option<Self> {
        let path = crate::phoenix_home()?
            .join("store")
            .join(user.to_string())
            .join("cache.sqlite");
        let path = std::ffi::CString::new(path.to_str()?).ok()?;
        Self::open(&path, 1)
    }

    pub(crate) fn open(path: &CStr, flags: i32) -> Option<Self> {
        let mut db = std::ptr::null_mut();
        // SAFETY: the SQLite output slot and NUL-terminated path live through the call.
        let result = unsafe { sqlite3_open_v2(path.as_ptr(), &mut db, flags, std::ptr::null()) };
        let connection = Self(db);
        (result == 0).then_some(connection)
    }

    pub(crate) fn texts(&self, sql: &CStr, args: &[&[u8]]) -> Option<Vec<String>> {
        let mut stmt = std::ptr::null_mut();
        let mut texts = Vec::new();
        // SAFETY: the arguments outlive the statement, and each column is copied before stepping.
        unsafe {
            if sqlite3_prepare_v2(self.0, sql.as_ptr(), -1, &mut stmt, std::ptr::null_mut()) != 0 {
                return None;
            }
            let bound = args.iter().enumerate().all(|(i, value)| {
                let Ok(len) = i32::try_from(value.len()) else {
                    return false;
                };
                sqlite3_bind_text(stmt, i as i32 + 1, value.as_ptr().cast(), len, std::ptr::null()) == 0
            });
            let mut status = if bound { sqlite3_step(stmt) } else { 1 };
            while status == 100 {
                let data = sqlite3_column_blob(stmt, 0);
                let len = usize::try_from(sqlite3_column_bytes(stmt, 0)).unwrap_or(0);
                if !data.is_null() {
                    texts.push(String::from_utf8_lossy(std::slice::from_raw_parts(data, len)).into_owned());
                }
                status = sqlite3_step(stmt);
            }
            sqlite3_finalize(stmt);
            (status == 101).then_some(texts)
        }
    }

    pub(crate) fn rows<const N: usize>(&self, sql: &CStr) -> Option<Vec<[u64; N]>> {
        let mut stmt = std::ptr::null_mut();
        let mut rows = Vec::new();
        // SAFETY: the connection outlives the statement and each row is copied before stepping.
        unsafe {
            if sqlite3_prepare_v2(self.0, sql.as_ptr(), -1, &mut stmt, std::ptr::null_mut()) != 0 {
                return None;
            }
            let mut status = sqlite3_step(stmt);
            while status == 100 {
                rows.push(std::array::from_fn(|i| sqlite3_column_int64(stmt, i as i32) as u64));
                status = sqlite3_step(stmt);
            }
            sqlite3_finalize(stmt);
            (status == 101).then_some(rows)
        }
    }
}

/// What a read of the cache of an account asks for.
struct Asked {
    user: u64,
    sql: &'static CStr,
    args: Vec<Vec<u8>>,
    answer: SyncSender<Option<Vec<String>>>,
}

/// Reads the caches of Phoenix in a thread of its own. SQLite tries again for seconds while Phoenix writes a lot, as
/// when it starts, and whoever asks here holds up every plugin.
pub(crate) struct Reader {
    asked: Sender<Asked>,
    late: Arc<AtomicBool>,
}

impl Reader {
    pub(crate) const PATIENCE: Duration = Duration::from_millis(250);

    pub(crate) fn start(open: impl Fn(u64) -> Option<Db> + Send + 'static) -> Option<Self> {
        let (asked, questions) = channel::<Asked>();
        let late = Arc::new(AtomicBool::new(false));
        let done = late.clone();
        std::thread::Builder::new()
            .name("mochicord-cache".to_owned())
            .spawn(move || {
                let mut cache: Option<(u64, Db)> = None;
                for Asked {
                    user,
                    sql,
                    args,
                    answer,
                } in questions
                {
                    if cache.as_ref().is_none_or(|(owner, _)| *owner != user) {
                        cache = open(user).map(|db| (user, db));
                    }
                    let args: Vec<&[u8]> = args.iter().map(Vec::as_slice).collect();
                    let _ = answer.send(cache.as_ref().and_then(|(_, db)| db.texts(sql, &args)));
                    done.store(false, Ordering::Release);
                }
            })
            .ok()?;
        Some(Self { asked, late })
    }

    /// `None` too when the answer takes long, and at once while an earlier one is still on its way.
    pub(crate) fn texts(&self, user: u64, sql: &'static CStr, args: Vec<Vec<u8>>) -> Option<Vec<String>> {
        if self.late.load(Ordering::Acquire) {
            return None;
        }
        // Holds one answer, so the reader never waits for somebody who left.
        let (answer, answered) = sync_channel(1);
        self.asked
            .send(Asked {
                user,
                sql,
                args,
                answer,
            })
            .ok()?;
        match answered.recv_timeout(Self::PATIENCE) {
            Ok(texts) => texts,
            Err(RecvTimeoutError::Disconnected) => None,
            Err(RecvTimeoutError::Timeout) => {
                self.late.store(true, Ordering::Release);
                // It may have arrived in between, and then nobody else takes the mark away.
                if let Ok(texts) = answered.try_recv() {
                    self.late.store(false, Ordering::Release);
                    return texts;
                }
                crate::log("cache: Phoenix's messages take long to read, plugins go on without them");
                None
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn a_cache_that_takes_long_does_not_hold_up_who_asks() {
        let (go, wait) = channel::<()>();
        let reader = Reader::start(move |_| {
            wait.recv().ok()?;
            Db::open(c":memory:", 6)
        })
        .unwrap();
        let ask = || reader.texts(1, c"SELECT ?1", vec![b"hi".to_vec()]);
        let start = Instant::now();
        assert_eq!(ask(), None);
        assert!(start.elapsed() >= Reader::PATIENCE);
        let again = Instant::now();
        assert_eq!(ask(), None);
        assert!(again.elapsed() < Reader::PATIENCE);
        go.send(()).unwrap();
        let answered = std::iter::repeat_with(|| {
            std::thread::sleep(Duration::from_millis(10));
            ask()
        })
        .take(200)
        .find_map(|texts| texts);
        assert_eq!(answered, Some(vec!["hi".to_owned()]));
    }
}
