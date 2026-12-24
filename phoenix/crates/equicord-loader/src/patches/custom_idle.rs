// Phoenix goes idle 10 minutes after the last input, for its own window and for the server alike, and comes back
// with the next input. The loop that watches for it takes the limit once, from the two functions that can start it,
// and every change goes through one setter: `set_idle(out, client, Option<bool>, from_input)`, where None (2) leaves
// the state as it is. CustomIdle gives the loop its own limit, and turns "not idle" into None until the user agrees.

use std::collections::BTreeSet;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use iced_x86::{Instruction, Mnemonic, OpKind, Register};
use serde_json::Value;

use super::locate::{functions_referencing, x86_code, x86_has_immediate};
use crate::api::settings_model;
use crate::plugins::natives;
use crate::utils::arguments;
use crate::utils::hook::Hook;
use crate::utils::image::{Bounded, Image};

/// Calls that start the idle loop, of which there are two.
const STARTS_MAX: u32 = 32;
const PHOENIX_LIMIT_MS: u64 = 600_000;
const DEVELOPER_LIMIT_MS: u64 = 10_000;
// Long enough to never pass, short enough to add to a clock.
const NEVER_MS: u64 = 100 * 365 * 24 * 3_600_000;
// Someone who stays idle on purpose is asked again after this long, so there is always a way back.
const ASK_AGAIN_MS: u64 = PHOENIX_LIMIT_MS;
const KEEP: usize = 2;
const BACK_EVENT: &str = "equicord:back-from-idle";

static LOOP_TRAMP: AtomicUsize = AtomicUsize::new(0);
static SET_TRAMP: AtomicUsize = AtomicUsize::new(0);
static HOLD: Hold = Hold::new();

struct Hold {
    idle: AtomicBool,
    agreed: AtomicBool,
    asked: AtomicU64,
}

#[derive(Debug, PartialEq, Eq)]
enum Step {
    Pass,
    Keep { ask: bool },
}

impl Hold {
    const fn new() -> Hold {
        Hold {
            idle: AtomicBool::new(false),
            agreed: AtomicBool::new(false),
            asked: AtomicU64::new(0),
        }
    }

    fn step(&self, idle: Option<bool>, now: u64, remain: impl FnOnce() -> bool) -> Step {
        match idle {
            None => return Step::Pass,
            Some(true) => {
                if !self.idle.swap(true, Ordering::AcqRel) {
                    self.agreed.store(false, Ordering::Release);
                    self.asked.store(0, Ordering::Release);
                }
                return Step::Pass;
            }
            Some(false) => {}
        }
        if !self.idle.load(Ordering::Acquire) {
            return Step::Pass;
        }
        if self.agreed.load(Ordering::Acquire) || !remain() {
            self.idle.store(false, Ordering::Release);
            return Step::Pass;
        }
        let asked = self.asked.load(Ordering::Acquire);
        let ask = (asked == 0 || now.saturating_sub(asked) >= ASK_AGAIN_MS)
            && self
                .asked
                .compare_exchange(asked, now.max(1), Ordering::AcqRel, Ordering::Acquire)
                .is_ok();
        Step::Keep { ask }
    }
}

fn enabled() -> bool {
    settings_model::get_or("plugins.CustomIdle.enabled", false)
}

fn limit(minutes: Option<f64>) -> u64 {
    match minutes {
        Some(minutes) if minutes <= 0.0 => NEVER_MS,
        Some(minutes) if minutes.is_finite() => ((minutes * 60_000.0) as u64).clamp(1, NEVER_MS),
        _ => PHOENIX_LIMIT_MS,
    }
}

type Loop = extern "C-unwind" fn(usize, u64, usize);
type Set = extern "C-unwind" fn(usize, usize, usize, usize) -> usize;

extern "C-unwind" fn loop_detour(client: usize, given: u64, developer: usize) {
    let chosen = if given == PHOENIX_LIMIT_MS && enabled() {
        limit(settings_model::value("plugins.CustomIdle.idleTimeout").and_then(|value| value.as_f64()))
    } else {
        given
    };
    if chosen != given {
        crate::log(&format!("CustomIdle: goes idle after {} minutes", chosen / 60_000));
    }
    // SAFETY: set before the entry is patched.
    let original: Loop = unsafe { std::mem::transmute(LOOP_TRAMP.load(Ordering::Acquire)) };
    original(client, chosen, developer);
}

extern "C-unwind" fn set_detour(out: usize, client: usize, idle: usize, from_input: usize) -> usize {
    let wanted = match idle as u8 {
        0 => Some(false),
        1 => Some(true),
        _ => None,
    };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |time| time.as_millis() as u64);
    let step = HOLD.step(wanted, now, || {
        enabled() && settings_model::get_or("plugins.CustomIdle.remainInIdle", true)
    });
    if step == (Step::Keep { ask: true }) {
        crate::bridge::dispatch_event(BACK_EVENT, Value::Null);
    }
    let idle = if step == Step::Pass { idle } else { KEEP };
    // SAFETY: set before the entry is patched.
    let original: Set = unsafe { std::mem::transmute(SET_TRAMP.load(Ordering::Acquire)) };
    original(out, client, idle, from_input)
}

#[derive(Debug, PartialEq, Eq)]
struct Sites {
    start_loop: usize,
    set_idle: usize,
}

fn direct_call(ins: &Instruction) -> Option<usize> {
    (ins.mnemonic() == Mnemonic::Call && ins.op0_kind() == OpKind::NearBranch64)
        .then(|| ins.near_branch_target() as usize)
}

fn one(found: BTreeSet<usize>, what: &str) -> Result<usize, String> {
    let mut all = found.into_iter();
    match (all.next(), all.next()) {
        (Some(only), None) => Ok(only),
        (None, _) => Err(format!("no {what}")),
        _ => Err(format!("more than one {what}")),
    }
}

fn locate(image: &Image) -> Result<Sites, String> {
    if image.arm64 {
        return Err("only the x64 build is known".to_owned());
    }
    let code = |function: usize| {
        image
            .function_bounds(function)
            .map(|(start, end)| x86_code(image, start, end))
            .unwrap_or_default()
    };
    let limits = |code: &[Instruction]| {
        [PHOENIX_LIMIT_MS, DEVELOPER_LIMIT_MS]
            .iter()
            .all(|&ms| code.iter().any(|ins| x86_has_immediate(ins, ms)))
    };
    // Applying a change logs it.
    let apply = one(
        functions_referencing(image, b"presence: afk")
            .into_iter()
            .flat_map(|log| image.callers(log))
            .filter_map(|site| image.function_start(site))
            .filter(|&caller| limits(&code(caller)))
            .collect(),
        "function that applies idle",
    )?;
    // Applying and input both start the loop, and are the only ones to.
    let starts = |function: usize| -> BTreeSet<usize> {
        code(function)
            .iter()
            .filter_map(direct_call)
            .filter(|&callee| {
                // What the whole app calls has too many callers to save, and finding them again at each launch is slow.
                let Bounded::Within(sites) = image.callers_within(callee, STARTS_MAX) else {
                    return false;
                };
                let callers: BTreeSet<usize> = sites
                    .into_iter()
                    .filter_map(|site| image.function_start(site))
                    .collect();
                callers.len() == 2 && callers.contains(&apply) && callers.iter().all(|&caller| limits(&code(caller)))
            })
            .collect()
    };
    let start_loop = one(starts(apply), "function that starts the idle loop")?;
    let input = one(
        image
            .callers(start_loop)
            .into_iter()
            .filter_map(|site| image.function_start(site))
            .filter(|&caller| caller != apply)
            .collect(),
        "function that takes input",
    )?;
    // Input sets Some(false) and says that it was input.
    let body = code(input);
    let set_idle = one(
        body.iter()
            .enumerate()
            .filter_map(|(at, ins)| Some((at, direct_call(ins)?)))
            .filter(|&(at, _)| {
                let before = &body[at.saturating_sub(4)..at];
                let not_idle = before.iter().any(|ins| {
                    ins.mnemonic() == Mnemonic::Xor
                        && ins.op0_register() == Register::R8D
                        && ins.op1_register() == Register::R8D
                });
                let by_input = before.iter().any(|ins| {
                    ins.mnemonic() == Mnemonic::Mov
                        && matches!(ins.op0_register(), Register::R9L | Register::R9D)
                        && x86_has_immediate(ins, 1)
                });
                not_idle && by_input
            })
            .map(|(_, callee)| callee)
            .filter(|&callee| {
                code(callee).iter().any(|ins| {
                    ins.mnemonic() == Mnemonic::Cmp
                        && ins.op0_kind() == OpKind::Register
                        && ins.op0_register().size() == 1
                        && x86_has_immediate(ins, KEEP as u64)
                })
            })
            .collect(),
        "function that sets idle",
    )?;
    for (target, count) in [(start_loop, 3), (set_idle, 4)] {
        arguments::forwards(image, target, count).map_err(|refusal| refusal.describe("entry"))?;
    }
    Ok(Sites { start_loop, set_idle })
}

pub fn install(image: &Image) -> String {
    let sites = match locate(image) {
        Ok(sites) => sites,
        Err(err) => return format!("CustomIdle: {err}, only what others see changes"),
    };
    // SAFETY: both detours forward every argument the functions take, which `locate` checked.
    let hooked = unsafe {
        Hook::install(sites.set_idle, set_detour as *const () as usize, &SET_TRAMP).and_then(|set| {
            std::mem::forget(set);
            Hook::install(sites.start_loop, loop_detour as *const () as usize, &LOOP_TRAMP)
        })
    };
    match hooked {
        Ok(hook) => {
            std::mem::forget(hook);
            natives::register("exitIdle", |_| {
                HOLD.agreed.store(true, Ordering::Release);
                Ok(Value::Null)
            });
            format!(
                "CustomIdle: hooked the loop at {:#x} and the state at {:#x}",
                sites.start_loop - image.base,
                sites.set_idle - image.base
            )
        }
        Err(err) => format!("CustomIdle: hook failed: {err}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::utils::image::testing::load;

    #[test]
    fn locates_the_sites() {
        let Some((_memory, image)) = load("EQUICORD_TEST_PE") else {
            return;
        };
        let sites = locate(&image).unwrap();
        assert_ne!(sites.start_loop, sites.set_idle);
        println!(
            "CustomIdle loop {:#x} set {:#x}",
            sites.start_loop - image.base,
            sites.set_idle - image.base
        );
    }

    #[test]
    fn stays_idle_until_the_user_agrees() {
        let hold = Hold::new();
        let step = |idle, now| hold.step(idle, now, || true);
        // Input while online changes nothing.
        assert_eq!(step(Some(false), 1), Step::Pass);
        assert_eq!(step(None, 1), Step::Pass);
        assert_eq!(step(Some(true), 2), Step::Pass);
        // Asked once, however much the mouse moves, and again after a while.
        assert_eq!(step(Some(false), 10), Step::Keep { ask: true });
        assert_eq!(step(Some(false), 11), Step::Keep { ask: false });
        assert_eq!(step(Some(true), 12), Step::Pass);
        assert_eq!(step(Some(false), 13), Step::Keep { ask: false });
        assert_eq!(step(Some(false), 10 + ASK_AGAIN_MS), Step::Keep { ask: true });
        // The button lets the next input through, and the next time away asks again.
        hold.agreed.store(true, Ordering::Release);
        assert_eq!(step(Some(false), 20 + ASK_AGAIN_MS), Step::Pass);
        assert_eq!(step(Some(false), 21 + ASK_AGAIN_MS), Step::Pass);
        assert_eq!(step(Some(true), 22 + ASK_AGAIN_MS), Step::Pass);
        assert_eq!(step(Some(false), 23 + ASK_AGAIN_MS), Step::Keep { ask: true });
        // Without the option, input is enough.
        assert_eq!(hold.step(Some(false), 24 + ASK_AGAIN_MS, || false), Step::Pass);
        assert_eq!(step(Some(false), 25 + ASK_AGAIN_MS), Step::Pass);
    }

    #[test]
    fn turns_minutes_into_a_limit() {
        assert_eq!(limit(None), PHOENIX_LIMIT_MS);
        assert_eq!(limit(Some(60.0)), 3_600_000);
        assert_eq!(limit(Some(0.5)), 30_000);
        assert_eq!(limit(Some(0.0)), NEVER_MS);
        assert_eq!(limit(Some(f64::NAN)), PHOENIX_LIMIT_MS);
    }
}
