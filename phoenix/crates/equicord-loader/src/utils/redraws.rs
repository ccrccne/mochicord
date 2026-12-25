//! Counts who asks Phoenix to draw, and says so in the log when it draws without rest.

use std::{
    collections::HashMap,
    panic::Location,
    sync::Mutex,
    time::{Duration, Instant},
};

const SPAN: Duration = Duration::from_secs(10);
/// Drawing more than a fifth of the time is worth a line.
const BUSY: Duration = Duration::from_secs(2);
const MOST_LINES: u32 = 60;

#[derive(Default)]
struct Span {
    started: Option<Instant>,
    draws: u32,
    drawing: Duration,
    slowest: Duration,
    asked: HashMap<(&'static str, u32), u32>,
    because: HashMap<String, u32>,
    lines: u32,
}

/// Plugins ask from their own thread, so both are counted together.
static SPAN_NOW: Mutex<Option<Span>> = Mutex::new(None);

/// Notes the line that asked for a draw.
#[track_caller]
pub(crate) fn asked() {
    let caller = Location::caller();
    let mut span = SPAN_NOW.lock().unwrap_or_else(|error| error.into_inner());
    let asked = &mut span.get_or_insert_default().asked;
    *asked.entry((caller.file(), caller.line())).or_default() += 1;
}

/// Notes the plugin whose change needs a draw.
pub(crate) fn because(plugin: &str, slot: &str) {
    let mut span = SPAN_NOW.lock().unwrap_or_else(|error| error.into_inner());
    let because = &mut span.get_or_insert_default().because;
    *because.entry(format!("{plugin} {slot}")).or_default() += 1;
}

/// Notes one finished draw.
pub(crate) fn drew(took: Duration) {
    let line = SPAN_NOW
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .get_or_insert_default()
        .drew(took, Instant::now());
    if let Some(line) = line {
        crate::log(&line);
    }
}

impl Span {
    fn drew(&mut self, took: Duration, now: Instant) -> Option<String> {
        let started = *self.started.get_or_insert(now);
        self.draws += 1;
        self.drawing += took;
        self.slowest = self.slowest.max(took);
        let passed = now.duration_since(started);
        if passed < SPAN {
            return None;
        }
        let lines = self.lines;
        let span = std::mem::replace(
            self,
            Self {
                started: Some(now),
                lines,
                ..Self::default()
            },
        );
        // A span that began long ago was mostly at rest.
        if passed > SPAN * 2 || span.drawing < BUSY || lines >= MOST_LINES {
            return None;
        }
        self.lines += 1;
        let mut asked: Vec<_> = span.asked.into_iter().collect();
        asked.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        let asked: Vec<_> = asked
            .iter()
            .take(8)
            .map(|((file, line), times)| {
                let file = file.rsplit(['/', '\\']).next().unwrap_or(file);
                format!("{file}:{line} x{times}")
            })
            .collect();
        let mut because: Vec<_> = span.because.into_iter().collect();
        because.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(&b.0)));
        let because: Vec<_> = because
            .iter()
            .take(6)
            .map(|(plugin, times)| format!("{plugin} x{times}"))
            .collect();
        Some(format!(
            "drawing: {} draws in {:.1} s, {} ms drawing, slowest {} ms, asked by [{}], for [{}]",
            span.draws,
            passed.as_secs_f32(),
            span.drawing.as_millis(),
            span.slowest.as_millis(),
            asked.join(", "),
            because.join(", ")
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn says_who_asked_only_when_drawing_takes_too_long() {
        let start = Instant::now();
        let mut span = Span::default();
        span.asked.insert(("src/plugin_api/a.rs", 7), 3);
        assert_eq!(span.drew(Duration::from_millis(5), start), None);
        assert_eq!(span.drew(Duration::from_millis(5), start + SPAN), None, "a calm span");
        assert!(span.asked.is_empty(), "each span starts over");

        span.asked.insert(("src/plugin_api/a.rs", 7), 3);
        span.asked.insert(("src\\b.rs", 9), 40);
        assert_eq!(span.drew(BUSY, start + SPAN + SPAN / 2), None);
        let line = span.drew(Duration::from_millis(1), start + SPAN * 2).unwrap();
        assert!(
            line.contains("2 draws") && line.contains("[b.rs:9 x40, a.rs:7 x3]"),
            "{line}"
        );
    }
}
