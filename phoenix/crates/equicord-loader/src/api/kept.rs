//! What Phoenix kept of an account on this computer.
//!
//! Discord sends only what changed since then with READY, so servers come without their channels, roles and emojis, and
//! the account without its settings. The rest is in the cache database of Phoenix.

use std::collections::{HashMap, HashSet};

use serde_json::Value;

use super::state::{ClientState, compact, put_channel};
use crate::sqlite::Db;

#[derive(Default)]
pub(super) struct Kept {
    pub(super) guilds: HashMap<String, Value>,
    pub(super) lists: [(&'static str, HashMap<String, Value>); 2],
    pub(super) channels: Vec<Value>,
}

fn by_guild(rows: Option<Vec<String>>) -> HashMap<String, Value> {
    rows.unwrap_or_default()
        .iter()
        .filter_map(|row| {
            let mut row: Value = serde_json::from_str(row).ok()?;
            Some((row["id"].as_str()?.to_owned(), row["kept"].take()))
        })
        .collect()
}

/// Whether Discord left out what it had sent before.
fn is_partial(guild: &Value) -> bool {
    guild["data_mode"] == "partial" && !guild["channels"].is_array()
}

impl Kept {
    pub(super) fn read(ready: &Value) -> Option<Self> {
        if !ready["guilds"].as_array()?.iter().any(is_partial) {
            return None;
        }
        Self::from_db(&Db::cache(ready["user"]["id"].as_str()?.parse().ok()?)?)
    }

    fn from_db(db: &Db) -> Option<Self> {
        Some(Self {
            guilds: by_guild(db.texts(
                c"SELECT '{\"id\":\"'||ltrim(k,'0')||'\",\"kept\":'||CAST(v AS TEXT)||'}' FROM guilds",
                &[],
            )),
            lists: [
                (
                    "emojis",
                    by_guild(db.texts(
                        c"SELECT '{\"id\":\"'||ltrim(k,'0')||'\",\"kept\":'||CAST(v AS TEXT)||'}' FROM guild_emojis",
                        &[],
                    )),
                ),
                (
                    "stickers",
                    by_guild(db.texts(
                        c"SELECT '{\"id\":\"'||ltrim(k,'0')||'\",\"kept\":'||CAST(v AS TEXT)||'}' FROM guild_stickers",
                        &[],
                    )),
                ),
            ],
            channels: db
                .texts(
                    c"SELECT CASE WHEN t.v IS NULL THEN CAST(c.v AS TEXT) \
                      ELSE '{\"topic\":'||CAST(t.v AS TEXT)||','||substr(CAST(c.v AS TEXT),2) END \
                      FROM channels c LEFT JOIN channel_topics t ON t.k=c.k \
                      WHERE c.k NOT LIKE '00000000000000000000:%'",
                    &[],
                )
                // Without the table of the topics.
                .or_else(|| {
                    db.texts(
                        c"SELECT CAST(v AS TEXT) FROM channels WHERE k NOT LIKE '00000000000000000000:%'",
                        &[],
                    )
                })?
                .iter()
                .filter_map(|row| serde_json::from_str(row).ok())
                .collect(),
        })
    }

    /// Adds what READY left out. What READY did send is newer and stays.
    pub(super) fn fill(mut self, state: &mut ClientState, ready: &Value) {
        let mut channels: HashMap<String, Vec<Value>> = HashMap::new();
        for channel in self.channels {
            if let Some(guild) = channel["guild_id"].as_str() {
                channels.entry(guild.to_owned()).or_default().push(channel);
            }
        }
        for sent in ready["guilds"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|guild| is_partial(guild))
        {
            let Some(id) = sent["id"].as_str() else { continue };
            let Some(mut guild) = state
                .guilds
                .get(id)
                .and_then(|raw| serde_json::from_str::<Value>(raw).ok())
            else {
                continue;
            };
            let gone = |key: &str| -> HashSet<&str> {
                sent["partial_updates"][key]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(Value::as_str)
                    .collect()
            };
            let mut kept = self.guilds.remove(id).unwrap_or_default();
            for (key, list) in &mut self.lists {
                kept[*key] = list.remove(id).unwrap_or_default();
            }

            for (key, deleted) in [
                ("roles", "deleted_role_ids"),
                ("emojis", "deleted_emoji_ids"),
                ("stickers", "deleted_sticker_ids"),
            ] {
                let deleted = gone(deleted);
                let Value::Array(old) = kept[key].take() else { continue };
                let Some(now) = guild[key].as_array_mut() else { continue };
                let known: HashSet<String> = now
                    .iter()
                    .filter_map(|item| item["id"].as_str().map(str::to_owned))
                    .collect();
                now.extend(old.into_iter().filter(|item| {
                    item["id"]
                        .as_str()
                        .is_some_and(|id| !known.contains(id) && !deleted.contains(id))
                }));
            }
            for key in ["name", "icon", "owner_id", "features", "member_count"] {
                let missing = match &guild[key] {
                    Value::Null => true,
                    Value::String(text) => text.is_empty(),
                    Value::Array(list) => list.is_empty(),
                    _ => false,
                };
                if missing {
                    let from = if key == "member_count" {
                        &mut kept
                    } else {
                        &mut kept["properties"]
                    };
                    guild[key] = from.get_mut(key).map(Value::take).unwrap_or_default();
                }
            }

            let deleted = gone("deleted_channel_ids");
            if let Some(ids) = guild["channel_ids"].as_array_mut() {
                ids.retain(|channel| channel.as_str().is_some_and(|channel| !deleted.contains(channel)));
                let mut known: HashSet<String> = ids.iter().filter_map(|id| id.as_str().map(str::to_owned)).collect();
                for channel in channels.remove(id).unwrap_or_default() {
                    let Some(channel_id) = channel["id"].as_str().filter(|channel| !deleted.contains(channel)) else {
                        continue;
                    };
                    if !state.channels.contains_key(channel_id) {
                        put_channel(state, &channel, Some(id));
                    }
                    if known.insert(channel_id.to_owned()) {
                        ids.push(channel["id"].clone());
                    }
                }
            }
            for channel in deleted {
                state.channels.remove(channel);
            }
            if let (Ok(id), Some(owner)) = (id.parse(), guild["owner_id"].as_str().and_then(|o| o.parse().ok())) {
                state.guild_owners.insert(id, owner);
            }
            state.guilds.insert(id.to_owned(), compact(&guild));
        }
    }
}

/// The settings of the account as Discord encodes them, which READY leaves out when Phoenix has the latest.
pub(super) fn settings(ready: &Value) -> Option<Vec<u8>> {
    settings_from(&Db::cache(ready["user"]["id"].as_str()?.parse().ok()?)?)
}

fn settings_from(db: &Db) -> Option<Vec<u8>> {
    let hex = db
        .texts(
            c"SELECT hex(v) FROM user_settings_proto WHERE k='settings.preloaded' AND length(v)>0",
            &[],
        )?
        .pop()?;
    (0..hex.len() / 2)
        .map(|at| u8::from_str_radix(&hex[at * 2..at * 2 + 2], 16).ok())
        .collect()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn kept() -> Kept {
        Kept {
            guilds: HashMap::from([(
                "10".to_owned(),
                json!({ "properties": { "name": "Old", "icon": "i", "owner_id": "7", "features": ["A"] }, "member_count": 5,
                        "roles": [{ "id": "10", "name": "everyone" }, { "id": "11", "name": "old" }, { "id": "12" }] }),
            )]),
            lists: [
                (
                    "emojis",
                    HashMap::from([("10".to_owned(), json!([{ "id": "20", "name": "hi" }, { "id": "21" }]))]),
                ),
                ("stickers", HashMap::from([("10".to_owned(), json!([{ "id": "30" }]))])),
            ],
            channels: vec![
                json!({ "id": "40", "guild_id": "10", "type": 0, "name": "general" }),
                json!({ "id": "41", "guild_id": "10", "type": 0, "name": "gone" }),
                json!({ "id": "42", "guild_id": "10", "type": 0, "name": "before" }),
                json!({ "id": "50", "guild_id": "99", "type": 0, "name": "of a server left since" }),
            ],
        }
    }

    #[test]
    fn a_partial_server_gets_back_what_ready_left_out() {
        let mut state = ClientState::default();
        let ready = json!({ "user": { "id": "1" }, "guilds": [{
            "id": "10", "data_mode": "partial", "properties": { "name": "New" },
            "partial_updates": {
                "roles": [{ "id": "11", "name": "new" }], "channels": [{ "id": "42", "type": 0, "name": "after" }],
                "deleted_role_ids": ["12"], "deleted_emoji_ids": ["21"], "deleted_channel_ids": ["41"],
            },
        }] });
        crate::api::state::apply(&mut state, "READY", &ready);
        kept().fill(&mut state, &ready);

        let guild: Value = serde_json::from_str(state.guilds.get("10").unwrap()).unwrap();
        assert_eq!(guild["name"], "New");
        assert_eq!(guild["icon"], "i");
        assert_eq!(guild["member_count"], 5);
        assert_eq!(
            guild["roles"],
            json!([{ "id": "11", "name": "new" }, { "id": "10", "name": "everyone" }])
        );
        assert_eq!(guild["emojis"], json!([{ "id": "20", "name": "hi" }]));
        assert_eq!(guild["stickers"], json!([{ "id": "30" }]));
        assert_eq!(guild["channel_ids"], json!(["42", "40"]));
        assert_eq!(state.guild_owners[&10], 7);
        assert!(state.channels["42"].1.contains("after"));
        assert!(state.channels["40"].1.contains("general"));
        assert!(!state.channels.contains_key("41") && !state.channels.contains_key("50"));
    }

    #[test]
    fn a_whole_server_stays_as_ready_sent_it() {
        let mut state = ClientState::default();
        let ready = json!({ "user": { "id": "1" }, "guilds": [{
            "id": "10", "data_mode": "full", "properties": { "name": "New" }, "roles": [], "channels": [],
        }] });
        crate::api::state::apply(&mut state, "READY", &ready);
        let before = state.guilds.get("10").unwrap().to_owned();
        kept().fill(&mut state, &ready);
        assert_eq!(state.guilds.get("10").unwrap(), before);
        assert!(state.channels.is_empty());
    }

    #[test]
    fn the_database_of_phoenix_is_read() {
        let db = Db::open(c":memory:", 6).unwrap();
        for sql in [
            c"CREATE TABLE guilds (k TEXT PRIMARY KEY NOT NULL, v BLOB NOT NULL) WITHOUT ROWID",
            c"CREATE TABLE guild_emojis (k TEXT PRIMARY KEY NOT NULL, v BLOB NOT NULL) WITHOUT ROWID",
            c"CREATE TABLE guild_stickers (k TEXT PRIMARY KEY NOT NULL, v BLOB NOT NULL) WITHOUT ROWID",
            c"CREATE TABLE channels (k TEXT PRIMARY KEY NOT NULL, v BLOB NOT NULL) WITHOUT ROWID",
            c"CREATE TABLE channel_topics (k TEXT PRIMARY KEY NOT NULL, v BLOB NOT NULL) WITHOUT ROWID",
            c"INSERT INTO channel_topics VALUES ('00000000000000000010:00000000000000000040', CAST('\"hi\"' AS BLOB))",
            c"CREATE TABLE user_settings_proto (k TEXT PRIMARY KEY NOT NULL, v BLOB NOT NULL) WITHOUT ROWID",
            c"INSERT INTO guilds VALUES ('00000000000000000010', CAST('{\"properties\":{\"name\":\"A\"}}' AS BLOB))",
            c"INSERT INTO guild_emojis VALUES ('00000000000000000010', CAST('[{\"id\":\"20\"}]' AS BLOB))",
            c"INSERT INTO channels VALUES ('00000000000000000010:00000000000000000040', CAST('{\"id\":\"40\",\"guild_id\":\"10\"}' AS BLOB))",
            c"INSERT INTO channels VALUES ('00000000000000000000:00000000000000000041', CAST('{\"id\":\"41\"}' AS BLOB))",
            c"INSERT INTO user_settings_proto VALUES ('settings.preloaded', x'0a03180aff')",
        ] {
            db.texts(sql, &[]).unwrap();
        }
        let kept = Kept::from_db(&db).unwrap();
        assert_eq!(kept.guilds["10"]["properties"]["name"], "A");
        assert_eq!(kept.lists[0].1["10"], json!([{ "id": "20" }]));
        assert_eq!(kept.channels, [json!({ "id": "40", "guild_id": "10", "topic": "hi" })]);
        assert_eq!(settings_from(&db).unwrap(), [0x0a, 3, 0x18, 0x0a, 0xff]);
    }
}
