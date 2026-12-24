// Mochicord, Copyright (c) 2026 ccrccne
// SPDX-License-Identifier: GPL-3.0-or-later

//! Colors that plugins give to the names in messages, the member list and the direct messages.

use std::collections::{BTreeMap, HashMap};
use std::ops::ControlFlow;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, PoisonError, RwLock};

use serde_json::Value;

use crate::api::state;
use crate::plugins::natives;
use crate::utils::flow::{self, Value as Flow};
use crate::utils::image::Image;
use crate::utils::ops::{Mem, Op, Operand};

pub type Hsla = [f32; 4];

/// Two names in one direct message are at least this many degrees apart.
const APART: u32 = 70;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Place {
    Message,
    MemberList,
}

/// Whether the member list gave these people a color.
static COLORED: Mutex<BTreeMap<u64, bool>> = Mutex::new(BTreeMap::new());
const MOST_KNOWN: usize = 4096;

/// Where a name is drawn.
#[derive(Clone, Copy, Debug)]
struct Spot {
    place: Place,
    in_server: bool,
    /// Discord gives it a color already.
    colored: bool,
}

/// A color for everybody, made from their ID.
#[derive(Clone, Debug, PartialEq)]
struct Everyone {
    seed: String,
    saturation: f32,
    lightness: f32,
}

#[derive(Clone, Debug, PartialEq)]
struct Rules {
    everyone: Option<Everyone>,
    users: HashMap<u64, Hsla>,
    in_servers: bool,
    in_member_list: bool,
    only_uncolored: bool,
}

static RULES: RwLock<BTreeMap<String, Rules>> = RwLock::new(BTreeMap::new());
static ANY: AtomicBool = AtomicBool::new(false);

fn hue_of(id: u64, seed: &str) -> u32 {
    let hash = id
        .to_string()
        .bytes()
        .chain(seed.bytes())
        .fold(0x811c_9dc5_u32, |hash, byte| {
            (hash ^ u32::from(byte)).wrapping_mul(0x0100_0193)
        });
    // The last digits of two IDs made one after another are alike, so their bits are mixed once more.
    let hash = (hash ^ (hash >> 15)).wrapping_mul(0x2c1b_3c6d);
    (hash ^ (hash >> 13)) % 360
}

impl Everyone {
    fn color(&self, user: u64, me: Option<u64>) -> Hsla {
        let mut hue = hue_of(user, &self.seed);
        if let Some(me) = me.filter(|&me| me != user) {
            let apart = hue.abs_diff(hue_of(me, &self.seed));
            if apart.min(360 - apart) < APART {
                hue = (hue + 180) % 360;
            }
        }
        [hue as f32 / 360.0, self.saturation, self.lightness, 1.0]
    }
}

fn hsla([r, g, b]: [u8; 3]) -> Hsla {
    let [r, g, b] = [r, g, b].map(|part| f32::from(part) / 255.0);
    let (max, min) = (r.max(g).max(b), r.min(g).min(b));
    let (lightness, spread) = (f32::midpoint(max, min), max - min);
    if spread == 0.0 {
        return [0.0, 0.0, lightness, 1.0];
    }
    let hue = if max == r {
        ((g - b) / spread).rem_euclid(6.0)
    } else if max == g {
        (b - r) / spread + 2.0
    } else {
        (r - g) / spread + 4.0
    };
    [
        hue / 6.0,
        spread / (1.0 - (2.0 * lightness - 1.0).abs()),
        lightness,
        1.0,
    ]
}

fn rgb(text: &str) -> Option<Hsla> {
    let text = text.strip_prefix('#').unwrap_or(text);
    let value = u32::from_str_radix(text, 16).ok().filter(|_| text.len() == 6)?;
    let [_, r, g, b] = value.to_be_bytes();
    Some(hsla([r, g, b]))
}

impl Rules {
    fn parse(value: &Value) -> Rules {
        let part = |value: &Value| value.as_f64().map_or(0.7, |part| (part / 100.0).clamp(0.0, 1.0) as f32);
        let everyone = &value["everyone"];
        Rules {
            everyone: everyone.is_object().then(|| Everyone {
                seed: everyone["seed"].as_str().unwrap_or_default().to_owned(),
                saturation: part(&everyone["saturation"]),
                lightness: part(&everyone["lightness"]),
            }),
            users: value["users"]
                .as_object()
                .into_iter()
                .flatten()
                .filter_map(|(id, color)| Some((id.parse().ok()?, rgb(color.as_str()?)?)))
                .collect(),
            in_servers: value["inServers"].as_bool().unwrap_or(true),
            in_member_list: value["inMemberList"].as_bool().unwrap_or(true),
            only_uncolored: value["onlyUncolored"].as_bool().unwrap_or(false),
        }
    }

    fn reach(&self, spot: Spot) -> bool {
        (self.in_servers || !spot.in_server)
            && (self.in_member_list || spot.place != Place::MemberList)
            && !(self.only_uncolored && spot.colored)
    }
}

/// A color picked for this person comes before the one that everybody gets.
fn pick(rules: &BTreeMap<String, Rules>, user: u64, spot: Spot, me: Option<u64>) -> Option<Hsla> {
    let reaching = || rules.values().filter(|rules| rules.reach(spot));
    reaching()
        .find_map(|rules| rules.users.get(&user).copied())
        .or_else(|| {
            let everyone = reaching().find_map(|rules| rules.everyone.as_ref())?;
            Some(everyone.color(user, me.filter(|_| !spot.in_server)))
        })
}

fn color_of(user: u64, spot: Spot) -> Option<Hsla> {
    if user == 0 || !ANY.load(Ordering::Acquire) {
        return None;
    }
    let me = state::me_id().and_then(|id| id.parse().ok());
    pick(&RULES.read().unwrap_or_else(PoisonError::into_inner), user, spot, me)
}

/// The color for the author of a message.
pub fn of_message(channel: u64, message: u64) -> Option<Hsla> {
    if message == 0 || !ANY.load(Ordering::Acquire) {
        return None;
    }
    let author = state::message_author(&channel.to_string(), &message.to_string())?
        .parse()
        .ok()?;
    let in_server = state::channel_guild_id(channel).is_some();
    // Only the member list says who has a color, so whoever it has not shown yet keeps theirs.
    let colored = in_server
        && COLORED
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .get(&author)
            .copied()
            .unwrap_or(true);
    color_of(
        author,
        Spot {
            place: Place::Message,
            in_server,
            colored,
        },
    )
}

/// The color for a row of the member list.
pub fn of_member(user: u64, colored: bool) -> Option<Hsla> {
    if ANY.load(Ordering::Acquire) {
        let mut known = COLORED.lock().unwrap_or_else(PoisonError::into_inner);
        if known.len() >= MOST_KNOWN {
            known.clear();
        }
        known.insert(user, colored);
    }
    color_of(
        user,
        Spot {
            place: Place::MemberList,
            in_server: true,
            colored,
        },
    )
}

/// Where `function` reads an optional color, a word that is 1 before its four floats, from what an argument points to.
pub fn color_read(image: &Image, function: usize, argument: u8) -> Option<i64> {
    let (from, to) = image.function_bounds(function).filter(|&(from, _)| from == function)?;
    let (mut asked, mut read) = (Vec::new(), Vec::new());
    flow::walk::<()>(image, from, to, |insn, state| {
        let within = |mem: Mem| {
            mem.base
                .filter(|&base| state.value(base) == Flow::Argument(argument))
                .map(|_| mem.accessed())
        };
        match insn.op {
            Op::Compare {
                lhs: Operand::Mem(mem),
                rhs: Operand::Imm(1),
            } => asked.extend(within(mem)),
            Op::Load { mem, size: 16, .. } => read.extend(within(mem)),
            _ => {}
        }
        ControlFlow::Continue(())
    });
    let mut found = asked.into_iter().filter(|&at| read.contains(&(at + 4)));
    found.next().filter(|_| found.next().is_none())
}

fn set(owner: &str, rules: Option<Rules>) {
    {
        let mut all = RULES.write().unwrap_or_else(PoisonError::into_inner);
        let before = match rules {
            Some(rules) if all.get(owner) == Some(&rules) => return,
            Some(rules) => all.insert(owner.to_owned(), rules).is_some(),
            None => all.remove(owner).is_some(),
        };
        if !before && !all.contains_key(owner) {
            return;
        }
        ANY.store(!all.is_empty(), Ordering::Release);
    }
    super::member_list_decorators::redraw();
}

pub fn clear_owner(owner: &str) {
    set(owner, None);
}

pub fn install() {
    natives::register("setNameColors", |args| {
        let owner = args[0].as_str().ok_or("setNameColors needs the name of the plugin")?;
        set(owner, args.get(1).filter(|rules| rules.is_object()).map(Rules::parse));
        Ok(Value::Null)
    });
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn spot(in_server: bool, place: Place) -> Spot {
        Spot {
            place,
            in_server,
            colored: true,
        }
    }

    #[test]
    fn a_picked_color_comes_before_the_one_everybody_gets() {
        let everyone = json!({ "everyone": { "seed": "", "saturation": 100, "lightness": 70 }, "inServers": false });
        let picked = json!({ "users": { "5": "#ff0000", "6": "red", "x": "#00ff00" }, "inMemberList": false });
        let rules = BTreeMap::from([
            ("a".to_owned(), Rules::parse(&everyone)),
            ("b".to_owned(), Rules::parse(&picked)),
        ]);
        let red = Some([0.0, 1.0, 0.5, 1.0]);
        assert_eq!(pick(&rules, 5, spot(true, Place::Message), None), red);
        assert_eq!(pick(&rules, 5, spot(false, Place::Message), None), red);
        assert_eq!(pick(&rules, 5, spot(true, Place::MemberList), None), None);
        assert_eq!(pick(&rules, 6, spot(true, Place::Message), None), None);
        let six = pick(&rules, 6, spot(false, Place::Message), None).unwrap();
        assert_eq!(six[1..], [1.0, 0.7, 1.0]);
        let uncolored = json!({ "everyone": {}, "onlyUncolored": true });
        let rules = BTreeMap::from([("a".to_owned(), Rules::parse(&uncolored))]);
        assert_eq!(pick(&rules, 6, spot(true, Place::Message), None), None);
        let plain = Spot {
            colored: false,
            ..spot(true, Place::Message)
        };
        assert!(pick(&rules, 6, plain, None).is_some());
    }

    #[test]
    fn the_other_person_of_a_direct_message_never_looks_like_me() {
        let everyone = Everyone {
            seed: String::new(),
            saturation: 1.0,
            lightness: 0.7,
        };
        let me = 390_884_143_749_136_386;
        let mine = everyone.color(me, Some(me))[0] * 360.0;
        for user in 1..2000 {
            let apart = (everyone.color(user, Some(me))[0] * 360.0 - mine).abs();
            assert!(apart.min(360.0 - apart) > APART as f32 - 1.0, "{user}");
        }
    }

    #[test]
    fn turns_rgb_into_the_colors_phoenix_draws() {
        for (text, expected) in [
            ("#00ff00", [1.0 / 3.0, 1.0, 0.5]),
            ("0000ff", [2.0 / 3.0, 1.0, 0.5]),
            ("#808080", [0.0, 0.0, 0.502]),
        ] {
            let color = rgb(text).unwrap();
            for (at, part) in expected.iter().enumerate() {
                assert!((color[at] - part).abs() < 0.001, "{text}: {color:?}");
            }
        }
        assert_eq!(rgb("#fff"), None);
    }
}
