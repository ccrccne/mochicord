//! Takes the marks of ShowHiddenChannels out of what Phoenix keeps on this computer.
//!
//! The plugin shows a hidden channel by adding two permission overwrites and a lock to its name, and Phoenix saves the
//! channel that way. Without this, the locks would stay after turning the plugin off or uninstalling Mochicord.

use core::ffi::{CStr, c_char, c_void};
use std::{ffi::CString, path::Path};

#[cfg_attr(windows, link(name = "winsqlite3"))]
#[cfg_attr(
    target_os = "linux",
    link(name = "libsqlite3.so.0", kind = "dylib", modifiers = "+verbatim")
)]
#[cfg_attr(target_os = "macos", link(name = "sqlite3"))]
unsafe extern "C" {
    fn sqlite3_open_v2(path: *const c_char, db: *mut *mut c_void, flags: i32, vfs: *const c_char) -> i32;
    fn sqlite3_close(db: *mut c_void) -> i32;
    fn sqlite3_busy_timeout(db: *mut c_void, ms: i32) -> i32;
    fn sqlite3_exec(
        db: *mut c_void,
        sql: *const c_char,
        row: *const c_void,
        arg: *mut c_void,
        error: *mut *mut c_char,
    ) -> i32;
}

const OPEN_READWRITE: i32 = 2;

/// Restores the channels of every account under `home`, the data folder of Phoenix. Channels without marks stay as they
/// are, and so does the database when any step fails.
pub fn restore(home: &Path) {
    for account in std::fs::read_dir(home.join("store")).into_iter().flatten().flatten() {
        let id = account.file_name();
        let Some(id) = id.to_str().filter(|id| id.bytes().all(|byte| byte.is_ascii_digit())) else {
            continue;
        };
        let file = account.path().join("cache.sqlite");
        if let (true, Some(path)) = (file.is_file(), file.to_str().and_then(|path| CString::new(path).ok())) {
            restore_file(&path, id);
        }
    }
}

fn restore_file(path: &CStr, id: &str) -> bool {
    // The plugin adds these last. Role 1 does not exist, and tells whether the name got a lock: role 2 when it had one.
    let marks = |role: u8| {
        format!(
            r#"{{"id":"{id}","type":1,"allow":"1024","deny":"0"}},{{"id":"{role}","type":0,"allow":"0","deny":"0"}}"#
        )
    };
    let without = |role: u8| {
        let marks = marks(role);
        format!("replace(replace(CAST(v AS TEXT),',{marks}',''),'{marks}','')")
    };
    let marked = |role: u8| format!("instr(CAST(v AS TEXT),'{}')>0", marks(role));
    let mut named = without(1);
    for (from, to) in [
        (r#""name":"🔒-"#, r#""name":""#),
        (r#"-🔒","position""#, r#"","position""#),
        (r#"-👁","position""#, r#"","position""#),
    ] {
        named = format!("replace({named},'{from}','{to}')");
    }
    let sql = format!(
        "BEGIN IMMEDIATE;\
         DELETE FROM channel_access WHERE substr(k,1,20) IN \
         (SELECT substr(k,1,20) FROM channels WHERE {} OR {});\
         UPDATE channels SET v=CAST({named} AS BLOB) WHERE {};\
         UPDATE channels SET v=CAST({} AS BLOB) WHERE {};\
         COMMIT;",
        marked(1),
        marked(2),
        marked(1),
        without(2),
        marked(2),
    );
    let Ok(sql) = CString::new(sql) else { return false };
    let mut db = std::ptr::null_mut();
    // SAFETY: the path and the statements are NUL-terminated and outlive the calls, and the connection is closed once.
    // Closing in the middle of a transaction rolls it back.
    unsafe {
        let done = sqlite3_open_v2(path.as_ptr(), &mut db, OPEN_READWRITE, std::ptr::null()) == 0
            && sqlite3_busy_timeout(db, 500) == 0
            && sqlite3_exec(
                db,
                sql.as_ptr(),
                std::ptr::null(),
                std::ptr::null_mut(),
                std::ptr::null_mut(),
            ) == 0;
        sqlite3_close(db);
        done
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_channels_get_their_name_and_permissions_back() {
        let home = std::env::temp_dir().join(format!("mochicord-hidden-{}", std::process::id()));
        let account = home.join("store").join("42");
        std::fs::create_dir_all(&account).unwrap();
        let file = account.join("cache.sqlite");
        let _ = std::fs::remove_file(&file);
        let path = CString::new(file.to_str().unwrap()).unwrap();
        let channel = |name: &str, overwrites: &str| {
            format!(r#"{{"id":"7","type":0,"name":"{name}","position":1,"permission_overwrites":[{overwrites}]}}"#)
        };
        let own = r#"{"id":"42","type":1,"allow":"1024","deny":"0"}"#;
        let mark = |role: u8| format!(r#"{own},{{"id":"{role}","type":0,"allow":"0","deny":"0"}}"#);
        let denied = r#"{"id":"5","type":0,"allow":"0","deny":"1024"}"#;
        let before = [
            channel("🔒-staff", &format!("{denied},{}", mark(1))),
            channel("staff-👁", &mark(1)),
            channel("🔒-closed", &format!("{denied},{}", mark(2))),
            channel("🔒-ticket", &format!("{denied},{own}")),
        ];
        let after = [
            channel("staff", denied),
            channel("staff", ""),
            channel("🔒-closed", denied),
            before[3].clone(),
        ];
        let mut sql = "CREATE TABLE channels (k TEXT PRIMARY KEY, v BLOB);\
             CREATE TABLE channel_access (k TEXT PRIMARY KEY, v BLOB);\
             INSERT INTO channel_access VALUES ('00000000000000000005.inputs','x'),('00000000000000000006.inputs','x');"
            .to_owned();
        for (index, row) in before.iter().enumerate() {
            sql += &format!("INSERT INTO channels VALUES ('00000000000000000005:{index}',CAST('{row}' AS BLOB));");
        }
        let sql = CString::new(sql).unwrap();
        let mut db = std::ptr::null_mut();
        // SAFETY: the texts outlive the calls, 6 creates the file.
        unsafe {
            assert_eq!(sqlite3_open_v2(path.as_ptr(), &mut db, 6, std::ptr::null()), 0);
            let null = std::ptr::null_mut();
            assert_eq!(
                sqlite3_exec(db, sql.as_ptr(), std::ptr::null(), null, std::ptr::null_mut()),
                0
            );
            sqlite3_close(db);
        }

        restore(&home);
        let db = crate::sqlite::Db::open(&path, 1).unwrap();
        let rows = db
            .texts(c"SELECT CAST(v AS TEXT) FROM channels ORDER BY k", &[])
            .unwrap();
        assert_eq!(rows, after);
        let access = db.texts(c"SELECT k FROM channel_access", &[]).unwrap();
        assert_eq!(access, ["00000000000000000006.inputs"]);
        drop(db);
        let _ = std::fs::remove_dir_all(&home);
    }
}
