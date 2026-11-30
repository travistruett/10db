//! One switch of host at a time, and none once Quit has begun.
//!
//! A switch stops or starts this Mac's daemon and writes the selection. Quit waits for a running one to end,
//! so the app never exits between its stop and its write, then turns away any switch still waiting: none can
//! start a daemon that Quit has already stopped.

use std::sync::{Mutex, PoisonError};

#[derive(Default)]
pub struct SwitchGate {
    /// Held for the whole of a switch, and by Quit; `true` once Quit holds it.
    quitting: Mutex<bool>,
}

impl SwitchGate {
    /// Runs `switch` once no other switch runs. `None` once Quit has begun, and `switch` is not run.
    pub fn run<T>(&self, switch: impl FnOnce() -> T) -> Option<T> {
        let quitting = self.quitting.lock().unwrap_or_else(PoisonError::into_inner);
        if *quitting {
            return None;
        }
        Some(switch())
    }

    /// Waits for a running switch to end, refuses every later one, then runs `last`.
    pub fn quit(&self, last: impl FnOnce()) {
        let mut quitting = self.quitting.lock().unwrap_or_else(PoisonError::into_inner);
        *quitting = true;
        last();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc;
    use std::thread;
    use std::time::Duration;

    const DEADLINE: Duration = Duration::from_secs(5);

    // Value: protects=Quit never exits between a switch's daemon stop and its selection write;
    // fails_when=Quit stops the daemon without waiting for a running switch, or a queued switch runs after it;
    // why_new=escaped bug merged in #1064; no_claim=the switch's own steps leave a whole state.
    #[test]
    fn quit_waits_for_a_running_switch_and_refuses_later_ones() {
        let gate = Arc::new(SwitchGate::default());
        let finished = Arc::new(AtomicBool::new(false));
        let (started_tx, started) = mpsc::channel();
        let (finish, finish_rx) = mpsc::channel::<()>();
        let switching = {
            let gate = Arc::clone(&gate);
            let finished = Arc::clone(&finished);
            thread::spawn(move || {
                gate.run(|| {
                    started_tx.send(()).expect("the test is waiting");
                    finish_rx.recv().expect("the test lets it finish");
                    finished.store(true, Ordering::SeqCst);
                })
            })
        };
        started.recv_timeout(DEADLINE).expect("the switch starts");

        let (quitting_tx, quitting) = mpsc::channel();
        let (quit_tx, quit) = mpsc::channel();
        {
            let gate = Arc::clone(&gate);
            let finished = Arc::clone(&finished);
            thread::spawn(move || {
                quitting_tx.send(()).expect("the test is waiting");
                gate.quit(|| {
                    quit_tx
                        .send(finished.load(Ordering::SeqCst))
                        .expect("the test is waiting");
                });
            });
        }
        quitting.recv_timeout(DEADLINE).expect("Quit begins");
        finish.send(()).expect("let the switch finish");
        assert_eq!(switching.join().expect("the switch"), Some(()));
        assert!(
            quit.recv_timeout(DEADLINE).expect("Quit runs"),
            "Quit ran before the switch finished"
        );
        assert_eq!(gate.run(|| ()), None);
    }
}
