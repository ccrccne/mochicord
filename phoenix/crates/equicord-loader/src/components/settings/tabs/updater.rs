use std::borrow::Cow;
#[cfg(windows)]
use std::ffi::c_void;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde_json::Value;

use super::REPO_URL;
use crate::api::{rest, settings_model};
use crate::components::gpui::interned;
use crate::components::gpui::{Div, Gpui, SharedString};
use crate::log;
use crate::patches::relaunch;
use crate::plugin_api::notifications::{self, card::Click};

const REPO: &str = "ccrccne/mochicord";
const HASH: &str = env!("EQUICORD_GIT_HASH");
const BUILD_URL: &str = concat!(
    "https://github.com/ccrccne/mochicord/commit/",
    env!("EQUICORD_GIT_HASH")
);
const SOURCE: &str = env!("EQUICORD_SOURCE_DIR");
#[cfg(windows)]
const ASSET: &str = "mochicord.dll";
#[cfg(target_os = "macos")]
const ASSET: &str = "libequicord.dylib";
#[cfg(target_os = "linux")]
const ASSET: &str = "libequicord.so";
const RELEASES: &str = "https://github.com/ccrccne/mochicord/releases/latest";
// The app, regular Discord and Phoenix are one download, so they share its number.
const VERSION: &str = env!("CARGO_PKG_VERSION");
const EVERY: Duration = Duration::from_secs(6 * 60 * 60);
const RETRY: Duration = Duration::from_secs(10 * 60);
const SURFACE: [f32; 4] = [0.65, 0.08, 0.52, 0.05];
const TEXT: [f32; 4] = [0.0, 0.0, 1.0, 1.0];
const LINK: [f32; 4] = [0.6, 0.85, 0.62, 1.0];
const RED: [f32; 4] = [0.0, 0.8, 0.65, 1.0];

// Mana button variants and size.
const PRIMARY: u8 = 0;
const SECONDARY: u8 = 1;
const SMALL: u8 = 1;

#[derive(Clone)]
struct Commit {
    short: String,
    url: String,
    by: String,
    message: String,
}

type Commits = Vec<Commit>;

#[derive(Clone)]
enum State {
    Idle,
    Checking,
    UpToDate,
    Newer(Commits),
    Outdated(String, Commits),
    Updating(&'static str),
    Updated,
    Failed(Cow<'static, str>),
}

static STATE: Mutex<State> = Mutex::new(State::Idle);
static AUTO: AtomicBool = AtomicBool::new(false);
// The version already announced since Discord opened.
static TOLD: Mutex<String> = Mutex::new(String::new());

#[cfg(windows)]
#[link(name = "kernel32")]
unsafe extern "system" {
    fn GetModuleHandleExW(flags: u32, address: *const c_void, module: *mut *mut c_void) -> i32;
    fn GetModuleFileNameW(module: *mut c_void, name: *mut u16, size: u32) -> u32;
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
#[repr(C)]
struct DlInfo {
    file: *const core::ffi::c_char,
    base: *mut core::ffi::c_void,
    symbol: *const core::ffi::c_char,
    address: *mut core::ffi::c_void,
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
#[link(name = "dl")]
unsafe extern "C" {
    fn dladdr(address: *const core::ffi::c_void, info: *mut DlInfo) -> i32;
}

fn set(state: State) {
    let notify = match state {
        State::Updated | State::Failed(_) => AUTO.swap(false, Ordering::Relaxed) && matches!(state, State::Updated),
        _ => false,
    };
    *STATE.lock().unwrap_or_else(|err| err.into_inner()) = state;
    if notify && settings_model::get("autoUpdateNotification") {
        notifications::show("Mochicord has been updated!");
    }
}

#[cfg(windows)]
pub(crate) fn module() -> Result<PathBuf, &'static str> {
    use std::os::windows::ffi::OsStringExt;
    const FROM_ADDRESS: u32 = 0x4;
    const UNCHANGED_REFCOUNT: u32 = 0x2;
    let mut handle = std::ptr::null_mut();
    let mut name = [0u16; 1024];
    // SAFETY: the address is in this module, and the name buffer outlives the call.
    let len = unsafe {
        match GetModuleHandleExW(FROM_ADDRESS | UNCHANGED_REFCOUNT, module as *const c_void, &mut handle) {
            0 => 0,
            _ => GetModuleFileNameW(handle, name.as_mut_ptr(), name.len() as u32) as usize,
        }
    };
    match len {
        1..1024 => Ok(PathBuf::from(OsString::from_wide(&name[..len]))),
        _ => Err("Could not find the loaded equicord.dll."),
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(crate) fn module() -> Result<PathBuf, &'static str> {
    use std::os::unix::ffi::OsStringExt;
    let mut info = DlInfo {
        file: std::ptr::null(),
        base: std::ptr::null_mut(),
        symbol: std::ptr::null(),
        address: std::ptr::null_mut(),
    };
    // SAFETY: the address is in this library, and its name stays valid while the library is loaded.
    let file = unsafe {
        match dladdr(module as *const core::ffi::c_void, &mut info) {
            0 => None,
            _ if info.file.is_null() => None,
            _ => Some(core::ffi::CStr::from_ptr(info.file).to_bytes().to_vec()),
        }
    };
    file.map(|file| PathBuf::from(OsString::from_vec(file)))
        .filter(|path| path.is_absolute())
        .ok_or(if cfg!(target_os = "macos") {
            "Could not find the loaded libequicord.dylib."
        } else {
            "Could not find the loaded libequicord.so."
        })
}

fn aside(path: &Path) -> std::io::Result<PathBuf> {
    let mut moved = path.as_os_str().to_owned();
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    moved.push(format!(".old-{stamp}"));
    fs::rename(path, &moved).map(|()| PathBuf::from(moved))
}

// A loaded module can be renamed but not overwritten.
fn replace(live: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut staged = live.as_os_str().to_owned();
    staged.push(".new");
    fs::write(&staged, bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&staged, fs::Permissions::from_mode(0o755))?;
    }
    let moved = aside(live).ok();
    fs::rename(&staged, live).inspect_err(|_| {
        let _ = fs::remove_file(&staged);
        if let Some(moved) = &moved {
            let _ = fs::rename(moved, live);
        }
    })
}

fn run(dir: &Path, argv: &[&str]) -> Result<String, Cow<'static, str>> {
    let name = argv
        .iter()
        .filter(|arg| !matches!(**arg, "cmd" | "/C"))
        .take(2)
        .copied()
        .collect::<Vec<_>>()
        .join(" ");
    let mut command = Command::new(argv[0]);
    command
        .args(&argv[1..])
        .current_dir(dir)
        .env("GIT_TERMINAL_PROMPT", "0")
        .env_remove("LD_PRELOAD")
        .env_remove("DYLD_INSERT_LIBRARIES")
        .stdin(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut command, 0x0800_0000);
    let output = command.output().map_err(|err| format!("Could not run {name}: {err}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    if output.status.success() {
        return Ok(stdout);
    }
    let stderr = String::from_utf8_lossy(&output.stderr);
    log(&format!("updater: {name} failed\n{stderr}{stdout}"));
    let reason = stderr
        .lines()
        .chain(stdout.lines())
        .map(str::trim)
        .rfind(|line| !line.is_empty())
        .unwrap_or("no output");
    Err(format!("{name} failed: {reason}").into())
}

fn failure(result: Result<rest::Response, String>) -> State {
    State::Failed(match result {
        Ok(response) => format!("GitHub returned status {}.", response.status).into(),
        Err(err) => {
            log(&format!("updater: {err}"));
            format!("Could not reach GitHub: {err}").into()
        }
    })
}

fn outdated(commits: Commits) -> State {
    let text = match commits.len() {
        1 => "There is 1 update available.".to_owned(),
        count => format!("There are {count} updates available."),
    };
    State::Outdated(text, commits)
}

fn finish(state: State) {
    let outdated = matches!(state, State::Outdated(..));
    set(state);
    if AUTO.swap(false, Ordering::Relaxed) && outdated {
        notifications::show("A new version of Mochicord is available!");
    }
}

fn numbers(version: &str) -> Option<Vec<u32>> {
    let version = version.trim().trim_start_matches('v');
    version.split('.').map(|part| part.parse().ok()).collect()
}

/// The version in `tag`, when it is newer than `current`.
fn newer<'a>(tag: &'a str, current: &str) -> Option<&'a str> {
    (numbers(tag)? > numbers(current)?).then(|| tag.trim().trim_start_matches('v'))
}

/// True once for each version, so a Discord left open is not told twice.
fn first_time(told: &Mutex<String>, version: &str) -> bool {
    let mut told = told.lock().unwrap_or_else(|err| err.into_inner());
    let first = *told != version;
    version.clone_into(&mut told);
    first
}

fn announce(version: &str) {
    if !first_time(&TOLD, version) {
        return;
    }
    log(&format!("updater: version {version} is out, this is {VERSION}"));
    notice(
        &format!("Mochicord {version} is available"),
        "Click here to update. Discord closes and opens again on its own.",
        Click::Update,
    );
}

fn notice(title: &str, body: &str, click: Click) {
    let notice = serde_json::json!({
        "title": crate::i18n::tr(title),
        "body": crate::i18n::tr(body),
        "permanent": true,
    });
    notifications::show_clicking(&notice, click);
}

/// The Mochicord app, which downloads the new version, checks it, puts it in place and opens Discord again.
#[cfg(windows)]
fn app() -> Option<PathBuf> {
    let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from)?;
    Some(local.join("Mochicord").join("Mochicord.exe")).filter(|app| app.is_file())
}

/// Updates from inside Discord. Phoenix is closed by the app once everything is downloaded, so this only goes on
/// when the update failed.
#[cfg(windows)]
fn update_with(app: &Path) -> Result<(), String> {
    let status = Command::new(app)
        .args(["--silencio", "--actualizar", "--phoenix"])
        .current_dir(app.parent().unwrap_or(app))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|err| err.to_string())?;
    status
        .success()
        .then_some(())
        .ok_or_else(|| format!("the app ended with {status}"))
}

/// What a click on the notice, or on the button in the settings, does.
pub(crate) fn install_update() {
    #[cfg(windows)]
    if let Some(app) = app() {
        {
            let mut state = STATE.lock().unwrap_or_else(|err| err.into_inner());
            if matches!(*state, State::Updating(_)) {
                return;
            }
            *state = State::Updating("Updating...");
        }
        notifications::show("Downloading the new version. Discord closes and opens again on its own.");
        std::thread::spawn(move || match update_with(&app) {
            Ok(()) => set(State::Idle),
            Err(err) => {
                log(&format!("updater: could not update, {err}"));
                set(State::Failed("The update could not be installed.".into()));
                notice(
                    "Mochicord could not be updated",
                    "Check your internet and click here to try again.",
                    Click::Update,
                );
            }
        });
        return;
    }
    super::equicord::open(OsStr::new(RELEASES));
}

// An installed update waits for its restart, a check then would compare the
// build that still runs and offer the same update again.
fn may_check(state: &State) -> bool {
    match state {
        State::Checking | State::Updating(_) | State::Updated => false,
        State::Idle | State::UpToDate | State::Newer(_) | State::Outdated(..) | State::Failed(_) => true,
    }
}

fn latest_release() -> Value {
    serde_json::json!({
        "method": "GET",
        "path": format!("https://api.github.com/repos/{REPO}/releases/latest"),
        "headers": {
            "Accept": "application/vnd.github+json",
            "User-Agent": "Mochicord",
        },
    })
}

fn check() {
    let mut state = STATE.lock().unwrap_or_else(|err| err.into_inner());
    if !may_check(&state) {
        return;
    }
    *state = State::Checking;
    drop(state);
    if cfg!(feature = "dev") {
        std::thread::spawn(|| {
            let root = Path::new(SOURCE);
            let commits = |range: &str| {
                run(root, &["git", "log", range, "--pretty=format:%H%x00%an%x00%s"]).map(|out| {
                    out.lines()
                        .filter_map(|line| {
                            let mut fields = line.splitn(3, '\0');
                            let (sha, author, message) = (fields.next()?, fields.next()?, fields.next()?);
                            let short = sha.get(..7).unwrap_or(sha);
                            Some(Commit {
                                short: short.to_owned(),
                                url: format!("https://github.com/{REPO}/commit/{sha}"),
                                by: format!("by {author}"),
                                message: message.to_owned(),
                            })
                        })
                        .collect::<Commits>()
                })
            };
            let found = run(root, &["git", "fetch"]).and_then(|_| Ok((commits("@{u}..HEAD")?, commits("HEAD..@{u}")?)));
            finish(match found {
                Ok((newer, _)) if !newer.is_empty() => State::Newer(newer),
                Ok((_, behind)) if behind.is_empty() => State::UpToDate,
                Ok((_, behind)) => outdated(behind),
                Err(err) => State::Failed(err),
            });
        });
        return;
    }
    rest::public_get(latest_release(), |result| {
        let auto = AUTO.swap(false, Ordering::Relaxed);
        let state = match result {
            Ok(response) if response.status == 200 => match serde_json::from_str::<Value>(&response.text) {
                Ok(release) => match newer(release["tag_name"].as_str().unwrap_or_default(), VERSION) {
                    Some(version) => {
                        if auto {
                            announce(version);
                        }
                        State::Outdated(format!("Mochicord {version} is available"), Vec::new())
                    }
                    None => State::UpToDate,
                },
                Err(_) => State::Failed("GitHub returned unreadable release data.".into()),
            },
            Ok(response) if response.status == 404 => State::Failed("No release found on GitHub.".into()),
            other => failure(other),
        };
        set(state);
    });
}

fn update() {
    if !cfg!(feature = "dev") {
        return install_update();
    }
    let mut state = STATE.lock().unwrap_or_else(|err| err.into_inner());
    if !matches!(&*state, State::Outdated(..)) {
        return;
    }
    *state = State::Updating("Updating...");
    drop(state);
    std::thread::spawn(rebuild);
}

fn rebuild() {
    let root = Path::new(SOURCE);
    let plugins = root.join("plugins");
    let output = root.join("target").join("release").join(ASSET);
    let live = match module() {
        Ok(live) => live,
        Err(err) => return set(State::Failed(err.into())),
    };
    // Loaded straight from the build output. Windows locks it, and cargo hard-links it to deps.
    let moved: Vec<(PathBuf, PathBuf)> = match fs::canonicalize(&live).ok() == fs::canonicalize(&output).ok() {
        true => [
            output.clone(),
            root.join("target").join("release").join("deps").join(ASSET),
        ]
        .into_iter()
        .filter_map(|path| Some((aside(&path).ok()?, path)))
        .collect(),
        false => Vec::new(),
    };
    let pnpm: &[&str] = if cfg!(windows) {
        &["cmd", "/C", "pnpm"]
    } else {
        &["pnpm"]
    };
    let steps = [
        ("Pulling...", root, vec!["git", "pull"]),
        (
            "Installing dependencies...",
            plugins.as_path(),
            [pnpm, &["install"]].concat(),
        ),
        (
            "Bundling plugins...",
            plugins.as_path(),
            [pnpm, &["run", "bundle"]].concat(),
        ),
        (
            "Building...",
            root,
            vec![
                "cargo",
                "build",
                "--release",
                "-p",
                "equicord-loader",
                "--features",
                "dev",
            ],
        ),
    ];
    let built = steps.iter().try_for_each(|(status, dir, argv)| {
        set(State::Updating(status));
        run(dir, argv).map(drop)
    });
    let installed = built.and_then(|()| match moved.is_empty() {
        true => fs::read(&output)
            .and_then(|bytes| replace(&live, &bytes))
            .map_err(|err| format!("Could not install the build: {err}").into()),
        false => Ok(()),
    });
    if installed.is_err() {
        for (moved, path) in &moved {
            if !path.exists() {
                let _ = fs::rename(moved, path);
            }
        }
    }
    set(match installed {
        Ok(()) => State::Updated,
        Err(err) => State::Failed(err),
    });
}

pub fn start() {
    if let Ok(live) = module() {
        let prefix = format!("{}.old-", live.file_name().unwrap_or_default().to_string_lossy());
        for entry in live
            .parent()
            .and_then(|dir| fs::read_dir(dir).ok())
            .into_iter()
            .flatten()
            .flatten()
        {
            if entry.file_name().to_string_lossy().starts_with(&prefix) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    if cfg!(feature = "dev") && !settings_model::get("autoUpdate") {
        return;
    }
    if cfg!(feature = "dev") {
        AUTO.store(true, Ordering::Relaxed);
        return check();
    }
    std::thread::spawn(|| {
        // Phoenix's HTTP client is not ready this early.
        std::thread::sleep(Duration::from_secs(60));
        loop {
            AUTO.store(true, Ordering::Relaxed);
            check();
            std::thread::sleep(Duration::from_secs(30));
            let failed = matches!(
                *STATE.lock().unwrap_or_else(|err| err.into_inner()),
                State::Failed(_) | State::Checking
            );
            std::thread::sleep(if failed { RETRY } else { EVERY });
        }
    });
}

pub fn render(g: &Gpui) -> Div {
    if matches!(*STATE.lock().unwrap_or_else(|err| err.into_inner()), State::Idle) {
        check();
    }
    let page = g.stack(16.0);
    let page = if cfg!(feature = "dev") {
        let page = g.child(
            page,
            g.switch_row(
                "autoUpdate",
                "Automatically update",
                "When enabled, Mochicord checks for new commits when Discord starts. Dev builds are never rebuilt automatically.",
                settings_model::get("autoUpdate"),
                settings_model::set,
            ),
        );
        g.child(page, g.divider())
    } else {
        page
    };
    let (hash, commit) = match HASH {
        "" => (
            format!("(v{})", VERSION),
            interned(&format!("commit\x1f{REPO_URL}")).ok(),
        ),
        hash => (format!("({})", hash.get(..7).unwrap_or(hash)), Some(BUILD_URL)),
    };
    let source = match cfg!(feature = "dev") {
        true => (SOURCE, None),
        false => (REPO, Some(REPO_URL)),
    };
    let page = g.child(
        page,
        g.heading(
            SharedString::label("Repository"),
            SharedString::label(if cfg!(feature = "dev") {
                "This is the source checkout Mochicord rebuilds from."
            } else {
                "This is the GitHub repository where Mochicord fetches updates from."
            }),
        ),
    );
    let open_url = |arg: &'static str| {
        let url = arg.split_once('\x1f').map_or(arg, |(_, url)| url);
        super::equicord::open(OsStr::new(url));
    };
    let page = g.child(page, g.rich_text(&[source, (&hash, commit)], 14.0, LINK, open_url));
    let page = g.child(page, g.divider());
    let state = STATE.lock().unwrap_or_else(|err| err.into_inner()).clone();
    let status = match &state {
        State::Idle | State::Checking => "Checking for updates...",
        State::UpToDate => "You're running the latest version of Mochicord.",
        State::Newer(_) => {
            "Your local copy has more recent commits than the remote repository. This usually happens when you've made local changes. Please stash or reset them before updating."
        }
        State::Outdated(text, ..) => text,
        State::Updating(status) => status,
        State::Updated => "Successfully updated. Restart now to apply the changes?",
        State::Failed(_) => "Something went wrong with the update.",
    };
    let page = g.child(
        page,
        g.heading(SharedString::label("Updates"), SharedString::label(status)),
    );
    let page = if let State::Failed(message) = &state {
        let notice = g.rich_text(&[(message, None)], 14.0, RED, open_url);
        g.child(page, g.notice("icons/Warning.svg", RED, notice))
    } else {
        page
    };
    let row = g.style(g.flex(g.div()), |style| style.px::<2>(style.layout.gap, 8.0));
    let page = match &state {
        State::Idle | State::Checking => g.child(
            page,
            g.button_with(row, "Checking...", PRIMARY, SMALL, false, None, true, check),
        ),
        State::Updating(label) => {
            let row = g.button_with(row, "Check for Updates", SECONDARY, SMALL, false, None, true, check);
            g.child(
                page,
                g.button_with(row, label, PRIMARY, SMALL, false, None, true, update),
            )
        }
        State::Updated => g.child(
            page,
            g.button_with(row, "Restart", PRIMARY, SMALL, false, None, false, relaunch::request),
        ),
        State::Outdated(..) => {
            let row = g.button_with(row, "Check for Updates", SECONDARY, SMALL, false, None, false, check);
            g.child(
                page,
                g.button_with(row, "Update Now", PRIMARY, SMALL, false, None, false, update),
            )
        }
        _ => g.child(
            page,
            g.button_with(row, "Check for Updates", PRIMARY, SMALL, false, None, false, check),
        ),
    };
    let page = match &state {
        State::Newer(commits) | State::Outdated(_, commits) => {
            let list = commits.iter().fold(g.stack(8.0), |list, entry| {
                let target = super::LOG_IDS.get(&format!("commit\x1f{}", entry.url)).ok();
                let header = g.rich_text(&[(&entry.short, target), (&entry.by, None)], 12.0, LINK, open_url);
                let card = g.child(g.card(4.0, 12.0, SURFACE, true), header);
                g.child(list, g.child(card, g.text(&entry.message, 14.0, 0.0, TEXT)))
            });
            g.child(page, list)
        }
        _ => page,
    };
    g.center(page)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LoadLibraryW(name: *const u16) -> *mut c_void;
        fn FreeLibrary(module: *mut c_void) -> i32;
    }

    #[cfg(windows)]
    #[test]
    fn a_loaded_dll_is_replaced_and_its_leftover_kept_aside() {
        use std::os::windows::ffi::OsStrExt;
        let dir = std::env::temp_dir().join(format!("eq-updater-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let live = dir.join("version.dll");
        let system = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32");
        fs::copy(system.join("version.dll"), &live).unwrap();
        let name: Vec<u16> = live.as_os_str().encode_wide().chain([0]).collect();
        // SAFETY: a copy of a system DLL with no side effects on load, freed below.
        let handle = unsafe { LoadLibraryW(name.as_ptr()) };
        assert!(!handle.is_null());
        assert!(fs::write(&live, b"MZ new").is_err());

        replace(&live, b"MZ new").unwrap();
        assert_eq!(fs::read(&live).unwrap(), b"MZ new");
        let left: Vec<_> = fs::read_dir(&dir)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .filter(|name| name != "version.dll")
            .collect();
        assert_eq!(left.len(), 1);
        assert!(left[0].starts_with("version.dll.old-"));

        replace(&live, b"MZ newer").unwrap();
        assert_eq!(fs::read(&live).unwrap(), b"MZ newer");
        // SAFETY: the handle came from LoadLibraryW above.
        unsafe { FreeLibrary(handle) };
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn no_check_runs_while_one_is_under_way_or_an_update_waits_for_its_restart() {
        for state in [State::Checking, State::Updating("Downloading"), State::Updated] {
            assert!(!may_check(&state));
        }
        for state in [
            State::Idle,
            State::UpToDate,
            State::Newer(Vec::new()),
            State::Outdated("1 update available".to_owned(), Vec::new()),
            State::Failed("made-up failure".into()),
        ] {
            assert!(may_check(&state));
        }
    }

    #[test]
    fn only_a_higher_version_counts_as_new() {
        assert_eq!(newer("v1.10.0", "1.9.0"), Some("1.10.0"));
        assert_eq!(newer("1.0.1", "1.0.0"), Some("1.0.1"));
        for same_or_unknown in ["v1.0.0", "v0.9.9", "", "beta", "v1.x"] {
            assert_eq!(newer(same_or_unknown, "1.0.0"), None, "{same_or_unknown}");
        }
    }

    #[test]
    #[ignore = "asks GitHub"]
    fn github_answers_with_a_version() {
        let response = crate::api::fetch::send(&latest_release(), None, crate::api::fetch::Mode::External).unwrap();
        assert_eq!(response.status, 200, "{}", response.text);
        let release: Value = serde_json::from_str(&response.text).unwrap();
        assert!(newer(release["tag_name"].as_str().unwrap(), "0.9.0").is_some());
    }

    #[test]
    fn each_version_is_announced_once() {
        let told = Mutex::new(String::new());
        assert!(first_time(&told, "1.0.1"));
        assert!(!first_time(&told, "1.0.1"));
        assert!(first_time(&told, "1.0.2"));
    }

    #[test]
    fn phoenix_and_the_app_have_the_same_version() {
        let app = include_str!("../../../../../../../programa/src/Instalacion.cs");
        assert!(
            app.contains(&format!("const string Version = \"{VERSION}\"")),
            "{VERSION}"
        );
    }

    #[test]
    fn a_failed_command_reports_its_last_line() {
        let dir = std::env::temp_dir().join(format!("eq-updater-run-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let err = run(&dir, &["git", "rev-parse", "--is-inside-work-tree"]).unwrap_err();
        assert!(
            err.starts_with("git rev-parse failed: fatal: not a git repository"),
            "{err}"
        );
        assert!(run(&dir, &["git", "--version"]).unwrap().starts_with("git version"));
        assert!(run(&dir, &["equicord-no-such-program"]).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_loaded_module_is_found() {
        let live = module().unwrap();
        assert!(live.is_absolute() && live.is_file(), "{}", live.display());
    }
}
