// Phoenix keeps every added account connected at once. Plugins and the client state follow only the account its
// window shows, the others are kept aside until they are shown.

use std::collections::BTreeMap;
use std::sync::Mutex;

use serde_json::value::RawValue;

use super::{gateway, state};
use crate::log;

const READY_LIMIT: usize = 64 << 20;
const HIDER: &str = "HideOtherAccounts";
/// The presence an account has while it is hidden.
const HIDDEN: &str = r#"{"op":3,"d":{"status":"invisible","since":0,"activities":[],"afk":true}}"#;

struct Account {
    user: u64,
    session: usize,
    ready: Option<Vec<u8>>,
    // The last presence Phoenix sent for it, to go back to.
    presence: Option<String>,
    hidden: bool,
}

struct Accounts {
    first: usize,
    shown: u64,
    list: Vec<Account>,
}

static ACCOUNTS: Mutex<Accounts> = Mutex::new(Accounts::new());

impl Accounts {
    const fn new() -> Self {
        Accounts {
            first: 0,
            shown: 0,
            list: Vec::new(),
        }
    }

    // The window's own account connects first, the others sign in behind it.
    fn connected(&mut self, session: usize) {
        if self.first == 0 {
            self.first = session;
        }
    }

    fn ready(&mut self, session: usize, user: u64) {
        let others_ready = self.list.iter().any(|a| a.user != user);
        self.list.retain(|a| a.user != user && a.session != session);
        self.list.push(Account {
            user,
            session,
            ready: None,
            presence: None,
            hidden: false,
        });
        let known = self.list.iter().any(|a| a.user == self.shown);
        if !known && (self.shown != 0 || session == self.first || others_ready) {
            self.shown = user;
        }
    }

    fn user(&self, session: usize) -> Option<u64> {
        self.list.iter().find(|a| a.session == session).map(|a| a.user)
    }

    fn is_shown(&self, session: usize) -> bool {
        self.user(session).is_none_or(|user| user == self.shown)
    }

    // Unlike `is_shown`, a session whose account isn't known yet doesn't count.
    fn takes_sends(&self, session: usize) -> bool {
        self.list.len() > 1 && self.user(session) == Some(self.shown)
    }

    // Only an account that isn't the one shown is hidden, and never the only one there is.
    fn hides(&self, session: usize) -> bool {
        self.list.len() > 1 && self.user(session).is_some_and(|user| user != self.shown)
    }

    // What goes out instead of a presence Phoenix sends on this session, or None to leave it.
    fn sent(&mut self, session: usize, frame: &str, hiding: bool) -> Option<&'static str> {
        let hide = hiding && self.hides(session);
        let account = self.list.iter_mut().find(|a| a.session == session)?;
        if frame == HIDDEN {
            return None;
        }
        account.presence = Some(frame.to_owned());
        account.hidden = hide;
        hide.then_some(HIDDEN)
    }

    // The presence this session still has to send because its account was shown, left or the plugin changed.
    fn due(&mut self, session: usize, hiding: bool) -> Option<String> {
        let hide = hiding && self.hides(session);
        let account = self.list.iter_mut().find(|a| a.session == session)?;
        let presence = account.presence.clone()?;
        if account.hidden == hide {
            return None;
        }
        account.hidden = hide;
        Some(if hide { HIDDEN.to_owned() } else { presence })
    }

    // The account shown before and the READY of the new one, or None when nothing changes.
    fn show(&mut self, user: u64) -> Option<(u64, Option<Vec<u8>>)> {
        if user == self.shown {
            return None;
        }
        let ready = self.list.iter().find(|a| a.user == user)?.ready.clone();
        Some((std::mem::replace(&mut self.shown, user), ready))
    }
}

fn with<R>(f: impl FnOnce(&mut Accounts) -> R) -> R {
    f(&mut ACCOUNTS.lock().unwrap_or_else(|err| err.into_inner()))
}

fn payload(frame: &[u8]) -> Option<&str> {
    let envelope: BTreeMap<&str, &RawValue> = serde_json::from_slice(frame).ok()?;
    envelope.get("d").map(|data| data.get())
}

fn ready_user(data: &str) -> Option<u64> {
    let fields: BTreeMap<&str, &RawValue> = serde_json::from_str(data).ok()?;
    let user: serde_json::Value = serde_json::from_str(fields.get("user")?.get()).ok()?;
    user["id"].as_str()?.parse().ok()
}

/// Notes a frame of a gateway session and says whether its account is the one shown.
pub fn arrived(session: usize, frame: &[u8]) -> bool {
    with(|accounts| accounts.connected(session));
    if gateway::peek_top_level_event(frame) == Some(Some("READY"))
        && let Some(data) = payload(frame)
        && let Some(user) = ready_user(data)
    {
        let count = with(|accounts| {
            accounts.ready(session, user);
            accounts.list.len()
        });
        log(&format!(
            "accounts: {count} connected, this one is {}",
            if is_shown(session) {
                "shown"
            } else {
                "in the background"
            }
        ));
        let data = data.to_owned();
        std::thread::spawn(move || {
            #[cfg(any(windows, target_os = "macos", target_os = "linux"))]
            super::rest::identify(user);
            let packed = miniz_oxide::deflate::compress_to_vec(data.as_bytes(), 1);
            with(|accounts| {
                if let Some(account) = accounts.list.iter_mut().find(|a| a.user == user) {
                    account.ready = Some(packed);
                }
            });
        });
    }
    is_shown(session)
}

pub fn is_shown(session: usize) -> bool {
    with(|accounts| accounts.is_shown(session))
}

/// The user whose account the window shows, or 0 before any is known.
pub fn shown() -> u64 {
    with(|accounts| accounts.shown)
}

/// Keeps the state of an account that isn't shown up to date.
pub fn background(session: usize, frame: &[u8]) {
    let Some(Some(event)) = gateway::peek_top_level_event(frame) else {
        return;
    };
    if state::interested(event)
        && let Some(user) = with(|accounts| accounts.user(session))
        && let Some(data) = payload(frame)
    {
        state::ingest_parked(user, event, data);
    }
}

/// Whether plugin frames have to wait for the shown account's own session, because another one is connected too.
pub fn sends_apart() -> bool {
    with(|accounts| accounts.list.len() > 1)
}

/// Whether plugin frames that wait can go out on this session.
pub fn takes_sends(session: usize) -> bool {
    with(|accounts| accounts.takes_sends(session))
}

fn hiding() -> bool {
    crate::plugins::is_enabled(HIDER, false, false)
}

/// What to send instead of an outgoing frame of this session, when its account is hidden.
pub fn outgoing(session: usize, frame: &[u8]) -> Option<&'static str> {
    if gateway::outbound_op(frame) != Some(gateway::GatewayOp::PresenceUpdate as u8) {
        return None;
    }
    let frame = std::str::from_utf8(frame).ok()?;
    let hiding = hiding();
    with(|accounts| {
        if hiding && accounts.user(session).is_none() {
            log("accounts: a presence went out on a session that isn't known");
        }
        let hidden = accounts.sent(session, frame, hiding);
        if hidden.is_some() {
            log("accounts: one that isn't shown stays offline");
        }
        hidden
    })
}

/// The presence frame this session has to send now, if any.
pub fn due_presence(session: usize) -> Option<String> {
    let several = with(|accounts| accounts.list.len() > 1);
    let due = several.then(|| with(|accounts| accounts.due(session, hiding())))??;
    log(if due == HIDDEN {
        "accounts: one that isn't shown went offline"
    } else {
        "accounts: one got its own status back"
    });
    Some(due)
}

/// The users signed in, when there is more than one to tell apart.
#[cfg(windows)]
pub fn several() -> Option<Vec<u64>> {
    with(|accounts| (accounts.list.len() > 1).then(|| accounts.list.iter().map(|a| a.user).collect()))
}

/// Moves plugins and the client state to the account the window shows now.
#[cfg(windows)]
pub fn show(user: u64) {
    let Some((before, ready)) = with(|accounts| {
        let change = accounts.show(user)?;
        state::switch_account(change.0, user);
        Some(change)
    }) else {
        return;
    };
    log(&format!(
        "accounts: the window shows another account (had one: {})",
        before != 0
    ));
    std::thread::spawn(move || {
        let Some(data) = ready
            .and_then(|packed| miniz_oxide::inflate::decompress_to_vec_with_limit(&packed, READY_LIMIT).ok())
            .and_then(|data| String::from_utf8(data).ok())
        else {
            log("accounts: the shown account has no saved READY, plugins see it from its next event");
            return;
        };
        state::ingest_account_settings(&data);
        gateway::emit("READY", &data);
        gateway::emit("READY_SUPPLEMENTAL", &state::friend_presences());
    });
}

#[cfg(test)]
mod tests {
    use super::{Accounts, HIDDEN, payload, ready_user};

    #[test]
    fn the_first_account_to_connect_is_shown_even_when_another_is_ready_before() {
        let mut accounts = Accounts::new();
        accounts.connected(0x10);
        accounts.connected(0x20);
        accounts.ready(0x20, 2);
        assert!(!accounts.is_shown(0x20));
        accounts.ready(0x10, 1);
        assert!(accounts.is_shown(0x10) && !accounts.is_shown(0x20));
        // A session that never sent READY is not held back.
        assert!(accounts.is_shown(0x30));
    }

    #[test]
    fn showing_another_account_swaps_which_session_plugins_see() {
        let mut accounts = Accounts::new();
        accounts.connected(0x10);
        accounts.ready(0x10, 1);
        accounts.ready(0x20, 2);
        assert!(accounts.show(1).is_none() && accounts.show(9).is_none());
        assert_eq!(accounts.show(2).map(|(before, _)| before), Some(1));
        assert!(accounts.is_shown(0x20) && !accounts.is_shown(0x10));
        assert!(accounts.takes_sends(0x20) && !accounts.takes_sends(0x10) && !accounts.takes_sends(0x30));
        // The background account connects again on a new session.
        accounts.ready(0x30, 1);
        assert!(!accounts.is_shown(0x30));
    }

    #[test]
    fn hides_the_accounts_that_are_not_shown_and_brings_them_back() {
        const DND: &str = r#"{"op":3,"d":{"status":"dnd"}}"#;
        const ONLINE: &str = r#"{"op":3,"d":{"status":"online"}}"#;
        let mut accounts = Accounts::new();
        accounts.connected(0x10);
        accounts.ready(0x10, 1);
        // The only account is never hidden.
        assert_eq!(accounts.sent(0x10, ONLINE, true), None);
        accounts.ready(0x20, 2);
        assert_eq!(accounts.sent(0x20, DND, true), Some(HIDDEN));
        assert_eq!(accounts.sent(0x10, ONLINE, true), None);
        assert!(accounts.due(0x10, true).is_none() && accounts.due(0x20, true).is_none());
        // Its own hidden frame is not taken for the presence to go back to.
        assert_eq!(accounts.sent(0x20, HIDDEN, true), None);
        // Showing the other account swaps them, once.
        accounts.show(2);
        assert_eq!(accounts.due(0x20, true).as_deref(), Some(DND));
        assert_eq!(accounts.due(0x10, true).as_deref(), Some(HIDDEN));
        assert!(accounts.due(0x10, true).is_none() && accounts.due(0x20, true).is_none());
        // Turning the plugin off brings back what was hidden.
        assert_eq!(accounts.due(0x10, false).as_deref(), Some(ONLINE));
        assert_eq!(accounts.sent(0x10, DND, false), None);
        // A session that isn't known is left alone.
        assert_eq!(accounts.sent(0x30, ONLINE, true), None);
    }

    #[test]
    fn an_account_that_takes_over_the_session_is_shown() {
        let mut accounts = Accounts::new();
        accounts.connected(0x10);
        accounts.ready(0x10, 1);
        accounts.ready(0x10, 2);
        assert!(accounts.is_shown(0x10));
        assert_eq!((accounts.shown, accounts.list.len()), (2, 1));
    }

    #[test]
    fn reads_the_user_of_a_ready_frame() {
        let frame = br#"{"t":"READY","s":1,"op":0,"d":{"v":9,"user":{"id":"42","username":"no\"body"},"guilds":[]}}"#;
        assert_eq!(payload(frame).and_then(ready_user), Some(42));
    }
}
