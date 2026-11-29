#![cfg(unix)]

use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::Engine as _;
use kodade_lib::pty::{ExitSink, OutputSink, PtyManager};

type TestSinks = (
    OutputSink,
    ExitSink,
    Arc<Mutex<Vec<u8>>>,
    Receiver<Option<i32>>,
);

fn sinks() -> TestSinks {
    let buf = Arc::new(Mutex::new(Vec::<u8>::new()));
    let out_buf = buf.clone();
    let on_output: OutputSink = Arc::new(move |_id, data| {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(data.as_bytes())
            .unwrap();
        out_buf.lock().unwrap().extend_from_slice(&bytes);
    });

    let (tx, rx): (Sender<Option<i32>>, Receiver<Option<i32>>) = channel();
    let on_exit: ExitSink = Arc::new(move |_id, code| {
        let _ = tx.send(code);
    });

    (on_output, on_exit, buf, rx)
}

fn use_bash() {
    std::env::set_var("SHELL", "/bin/bash");
}

fn cwd() -> String {
    std::env::temp_dir().to_string_lossy().to_string()
}

fn output_contains(buf: &Arc<Mutex<Vec<u8>>>, needle: &str) -> bool {
    let guard = buf.lock().unwrap();
    String::from_utf8_lossy(&guard).contains(needle)
}

fn wait_for_output(buf: &Arc<Mutex<Vec<u8>>>, needle: &str) -> bool {
    for _ in 0..60 {
        if output_contains(buf, needle) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    false
}

#[test]
fn spawn_write_command_output_reaches_sink() {
    use_bash();
    let mgr = PtyManager::new();
    let (on_output, on_exit, buf, _rx) = sinks();

    mgr.spawn("t1".into(), cwd(), 80, 24, on_output, on_exit)
        .expect("spawn should succeed");

    std::thread::sleep(Duration::from_millis(300));
    mgr.write("t1", b"printf 'kodade-%s\\n' OK\n")
        .expect("write ok");

    assert!(
        wait_for_output(&buf, "kodade-OK"),
        "command output should reach the output sink"
    );

    let _ = mgr.kill("t1");
}

#[test]
fn duplicate_id_is_rejected_and_first_session_survives() {
    use_bash();
    let mgr = PtyManager::new();
    let (on_output, on_exit, buf, _rx) = sinks();

    mgr.spawn("dup".into(), cwd(), 80, 24, on_output, on_exit)
        .expect("first spawn ok");

    let (o2, e2, _b2, _r2) = sinks();
    let err = mgr
        .spawn("dup".into(), cwd(), 80, 24, o2, e2)
        .expect_err("second spawn with a live id must error");
    assert!(err.contains("already in use"), "err was: {err}");

    std::thread::sleep(Duration::from_millis(300));
    mgr.write("dup", b"printf 'kodade-%s\\n' FIRST\n")
        .expect("first session still writable");
    assert!(
        wait_for_output(&buf, "kodade-FIRST"),
        "first session should still produce output after rejected duplicate"
    );

    let _ = mgr.kill("dup");
}

#[test]
fn kill_right_after_spawn_leaves_no_session_entry() {
    use_bash();
    let mgr = PtyManager::new();
    let (on_output, on_exit, _buf, rx) = sinks();

    mgr.spawn("t2".into(), cwd(), 80, 24, on_output, on_exit)
        .expect("spawn ok");
    mgr.kill("t2").expect("kill ok");

    rx.recv_timeout(Duration::from_secs(5))
        .expect("exit event should fire after kill");
    assert!(
        mgr.resize("t2", 80, 24).is_err(),
        "session entry should be gone after exit"
    );
}

#[test]
fn resize_does_not_error() {
    use_bash();
    let mgr = PtyManager::new();
    let (on_output, on_exit, _buf, _rx) = sinks();

    mgr.spawn("t3".into(), cwd(), 80, 24, on_output, on_exit)
        .expect("spawn ok");

    std::thread::sleep(Duration::from_millis(200));
    mgr.resize("t3", 120, 40).expect("resize should not error");

    let _ = mgr.kill("t3");
}

#[test]
fn kill_emits_exit_event() {
    use_bash();
    let mgr = PtyManager::new();
    let (on_output, on_exit, _buf, rx) = sinks();

    mgr.spawn("t4".into(), cwd(), 80, 24, on_output, on_exit)
        .expect("spawn ok");

    std::thread::sleep(Duration::from_millis(200));
    mgr.kill("t4").expect("kill ok");

    let _code = rx
        .recv_timeout(Duration::from_secs(5))
        .expect("exit event should fire after kill");
}

#[test]
fn final_output_arrives_before_exit_event() {
    use_bash();
    let mgr = PtyManager::new();
    let (on_output, on_exit, buf, rx) = sinks();

    mgr.spawn("t5".into(), cwd(), 80, 24, on_output, on_exit)
        .expect("spawn ok");

    std::thread::sleep(Duration::from_millis(300));
    mgr.write("t5", b"printf 'kodade-%s\\n' LAST; exit\n")
        .expect("write ok");

    rx.recv_timeout(Duration::from_secs(5))
        .expect("exit event should fire after shell exits");
    assert!(
        output_contains(&buf, "kodade-LAST"),
        "final output must be delivered before the exit event"
    );
}

#[test]
fn exit_fires_even_when_a_stray_process_holds_the_pty_open() {
    use_bash();
    let mgr = PtyManager::new();
    let (on_output, on_exit, _buf, rx) = sinks();

    mgr.spawn("t6".into(), cwd(), 80, 24, on_output, on_exit)
        .expect("spawn ok");

    std::thread::sleep(Duration::from_millis(300));
    mgr.write("t6", b"(sleep 10 &); exit\n").expect("write ok");

    rx.recv_timeout(Duration::from_secs(6))
        .expect("exit event must fire within the drain bound despite the held slave");
    assert!(
        mgr.resize("t6", 80, 24).is_err(),
        "session entry must be removed despite the held slave"
    );
}

#[test]
fn resize_unknown_pty_errors() {
    let mgr = PtyManager::new();
    assert!(mgr.resize("does-not-exist", 80, 24).is_err());
}

#[test]
fn kill_all_terminates_every_session_and_empties_the_map() {
    use_bash();
    let mgr = PtyManager::new();

    let ids = ["k1", "k2", "k3"];
    let mut rxs = Vec::new();
    for id in ids {
        let (on_output, on_exit, _buf, rx) = sinks();
        mgr.spawn(id.to_string(), cwd(), 80, 24, on_output, on_exit)
            .expect("spawn ok");
        rxs.push(rx);
    }
    std::thread::sleep(Duration::from_millis(300));
    for id in ids {
        mgr.write(id, b"sleep 30 &\n").expect("write ok");
    }
    std::thread::sleep(Duration::from_millis(200));

    mgr.kill_all();

    for rx in &rxs {
        rx.recv_timeout(Duration::from_secs(5))
            .expect("each killed session must emit an exit event");
    }
    for id in ids {
        assert!(
            mgr.resize(id, 80, 24).is_err(),
            "session {id} must be gone after kill_all"
        );
    }
}

#[test]
fn kill_all_on_empty_manager_is_a_noop() {
    let mgr = PtyManager::new();
    mgr.kill_all();
    mgr.kill_all();
}

fn wait_for_foreground(mgr: &PtyManager, id: &str, needle: &str) -> bool {
    for _ in 0..80 {
        if mgr.foreground(id).as_deref() == Some(needle) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    false
}

#[test]
fn foreground_of_idle_shell_is_the_shell() {
    use_bash();
    let mgr = PtyManager::new();
    let (on_output, on_exit, _buf, _rx) = sinks();

    mgr.spawn("fg1".into(), cwd(), 80, 24, on_output, on_exit)
        .expect("spawn ok");

    assert!(
        wait_for_foreground(&mgr, "fg1", "bash"),
        "idle shell should report its own name in the foreground; got {:?}",
        mgr.foreground("fg1")
    );

    let _ = mgr.kill("fg1");
}

#[test]
fn foreground_reports_the_running_command() {
    use_bash();
    let mgr = PtyManager::new();
    let (on_output, on_exit, _buf, _rx) = sinks();

    mgr.spawn("fg2".into(), cwd(), 80, 24, on_output, on_exit)
        .expect("spawn ok");

    std::thread::sleep(Duration::from_millis(300));
    mgr.write("fg2", b"exec sleep 30\n").expect("write ok");

    assert!(
        wait_for_foreground(&mgr, "fg2", "sleep"),
        "running command should be the foreground process; got {:?}",
        mgr.foreground("fg2")
    );

    let _ = mgr.kill("fg2");
}

#[test]
fn foreground_of_unknown_id_is_none() {
    let mgr = PtyManager::new();
    assert!(mgr.foreground("nope").is_none());
}

#[cfg(target_os = "macos")]
#[test]
fn foreground_resolves_when_group_leader_has_exited() {
    use_bash();
    let mgr = PtyManager::new();
    let (on_output, on_exit, _buf, _rx) = sinks();

    mgr.spawn("fg3".into(), cwd(), 80, 24, on_output, on_exit)
        .expect("spawn ok");

    std::thread::sleep(Duration::from_millis(300));
    mgr.write("fg3", b"true | sleep 30\n").expect("write ok");

    assert!(
        wait_for_foreground(&mgr, "fg3", "sleep"),
        "foreground must resolve a live group member when the leader has exited; got {:?}",
        mgr.foreground("fg3")
    );

    let _ = mgr.kill("fg3");
}
