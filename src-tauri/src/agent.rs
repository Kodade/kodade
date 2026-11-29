use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use crate::process_tree::{prepare_spawn, terminate_child, ProcessTree};
use crate::shell::ShellEnvironment;

pub type LineSink = Arc<dyn Fn(String, String) + Send + Sync>;
pub type ExitSink = Arc<dyn Fn(String, Option<i32>, String) + Send + Sync>;

pub const STDOUT_CAP: usize = 32 * 1024 * 1024;
pub const LINE_CAP: usize = 4 * 1024 * 1024;
pub const STDERR_CAP: usize = 64 * 1024;

static NEXT_TOKEN: AtomicU64 = AtomicU64::new(1);

struct AgentRun {
    tree: Option<Arc<ProcessTree>>,
    cancelled: bool,
    stdin: Arc<Mutex<Option<std::process::ChildStdin>>>,
    token: u64,
}

#[derive(Clone, Default)]
pub struct AgentManager {
    runs: Arc<Mutex<HashMap<String, AgentRun>>>,
}

pub struct AgentSpawn {
    pub id: String,
    pub cwd: String,
    pub bin: String,
    pub args: Vec<String>,
    pub stdin: Option<String>,
}

impl AgentManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn start(
        &self,
        spawn: AgentSpawn,
        on_line: LineSink,
        on_exit: ExitSink,
    ) -> Result<(), String> {
        self.start_with_shell(spawn, &ShellEnvironment::current(), on_line, on_exit)
    }

    fn start_with_shell(
        &self,
        spawn: AgentSpawn,
        shell: &ShellEnvironment,
        on_line: LineSink,
        on_exit: ExitSink,
    ) -> Result<(), String> {
        let token = NEXT_TOKEN.fetch_add(1, Ordering::Relaxed);
        {
            let mut runs = self.runs.lock().unwrap();
            if runs.contains_key(&spawn.id) {
                return Err(format!("agent run id already in use: {}", spawn.id));
            }
            runs.insert(
                spawn.id.clone(),
                AgentRun {
                    tree: None,
                    cancelled: false,
                    stdin: Arc::new(Mutex::new(None)),
                    token,
                },
            );
        }
        let result = self.start_reserved(&spawn, shell, token, on_line, on_exit);
        if result.is_err() {
            let mut runs = self.runs.lock().unwrap();
            if runs
                .get(&spawn.id)
                .is_some_and(|run| run.token == token && run.tree.is_none())
            {
                runs.remove(&spawn.id);
            }
        }
        result
    }

    fn start_reserved(
        &self,
        spawn: &AgentSpawn,
        shell: &ShellEnvironment,
        token: u64,
        on_line: LineSink,
        on_exit: ExitSink,
    ) -> Result<(), String> {
        let (executable, login_path) = shell
            .resolve_executable_with_login_path(&spawn.bin)
            .ok_or_else(|| format!("{} is not installed or not on PATH", spawn.bin))?;

        let dir = if spawn.cwd.is_empty() {
            shell.home().to_path_buf()
        } else {
            std::path::PathBuf::from(&spawn.cwd)
        };

        let mut cmd = Command::new(&executable);
        cmd.args(&spawn.args)
            .current_dir(&dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(path) = login_path {
            cmd.env("PATH", path);
        }
        cmd.env("NO_COLOR", "1");
        cmd.env("TERM", "dumb");
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }

        prepare_spawn()?;
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("start {}: {e}", spawn.bin))?;
        let tree = Arc::new(ProcessTree::attach_child(&child));

        let mut prompt_stdin = child.stdin.take();
        let stdin = Arc::new(Mutex::new(if spawn.stdin.is_none() {
            prompt_stdin.take()
        } else {
            None
        }));

        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| format!("capture {} stdout", spawn.bin))?;
        let stderr = child
            .stderr
            .take()
            .ok_or_else(|| format!("capture {} stderr", spawn.bin))?;

        let cancelled = {
            let mut runs = self.runs.lock().unwrap();
            let run = runs.get_mut(&spawn.id).expect("reserved run");
            run.tree = Some(tree.clone());
            run.stdin = stdin;
            run.cancelled
        };
        let reader = spawn_line_reader(spawn.id.clone(), stdout, on_line, tree.clone());
        let errors = spawn_stderr_reader(stderr);
        let result = if cancelled {
            Err(format!("agent run {} cancelled during startup", spawn.id))
        } else if let Some(prompt) = spawn.stdin.as_ref() {
            prompt_stdin
                .as_mut()
                .ok_or_else(|| format!("capture {} stdin", spawn.bin))
                .and_then(|handle| {
                    handle
                        .write_all(prompt.as_bytes())
                        .and_then(|()| handle.flush())
                        .map_err(|e| format!("write to agent run {}: {e}", spawn.id))
                })
        } else {
            Ok(())
        };
        drop(prompt_stdin);
        if result.is_err() {
            let _ = tree.terminate();
        }
        self.spawn_waiter(spawn.id.clone(), token, child, reader, errors, on_exit);
        result
    }

    pub fn send(&self, id: &str, data: &str) -> Result<(), String> {
        let handle = {
            let runs = self.runs.lock().unwrap();
            let run = runs
                .get(id)
                .ok_or_else(|| format!("unknown agent run: {id}"))?;
            run.stdin.clone()
        };
        let mut guard = handle.lock().unwrap();
        let stdin = guard
            .as_mut()
            .ok_or_else(|| format!("agent run {id} does not accept input"))?;
        stdin
            .write_all(data.as_bytes())
            .and_then(|()| stdin.flush())
            .map_err(|e| format!("write to agent run {id}: {e}"))
    }

    pub fn end_input(&self, id: &str) -> Result<(), String> {
        let handle = {
            let runs = self.runs.lock().unwrap();
            let run = runs
                .get(id)
                .ok_or_else(|| format!("unknown agent run: {id}"))?;
            run.stdin.clone()
        };
        handle.lock().unwrap().take();
        Ok(())
    }

    pub fn cancel(&self, id: &str) -> Result<(), String> {
        let tree = {
            let mut runs = self.runs.lock().unwrap();
            match runs.get_mut(id) {
                Some(run) => {
                    run.cancelled = true;
                    run.tree.clone()
                }
                None => return Ok(()),
            }
        };
        tree.map_or(Ok(()), |tree| tree.terminate())
    }

    pub fn cancel_all(&self) {
        let trees: Vec<Arc<ProcessTree>> = {
            let mut runs = self.runs.lock().unwrap();
            runs.values_mut()
                .filter_map(|run| {
                    run.cancelled = true;
                    run.tree.clone()
                })
                .collect()
        };
        for tree in trees {
            let _ = tree.terminate();
        }
    }

    pub fn is_live(&self, id: &str) -> bool {
        self.runs.lock().unwrap().contains_key(id)
    }

    pub fn live_ids(&self) -> Vec<String> {
        self.runs.lock().unwrap().keys().cloned().collect()
    }

    fn spawn_waiter(
        &self,
        id: String,
        token: u64,
        mut child: Child,
        reader: thread::JoinHandle<()>,
        errors: thread::JoinHandle<String>,
        on_exit: ExitSink,
    ) {
        let runs = self.runs.clone();
        thread::spawn(move || {
            let status = child.wait().ok();
            let _ = reader.join();
            let stderr = errors.join().unwrap_or_default();
            {
                let mut map = runs.lock().unwrap();
                if map.get(&id).is_some_and(|run| run.token == token) {
                    map.remove(&id);
                }
            }
            on_exit(id, status.and_then(|s| s.code()), stderr);
        });
    }
}

fn spawn_line_reader<R: Read + Send + 'static>(
    id: String,
    reader: R,
    on_line: LineSink,
    tree: Arc<ProcessTree>,
) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        let mut buffered = BufReader::new(reader);
        let mut used = 0_usize;
        let mut line = Vec::new();
        loop {
            line.clear();
            match buffered.read_until(b'\n', &mut line) {
                Ok(0) | Err(_) => break,
                Ok(count) => {
                    used = used.saturating_add(count);
                    if used > STDOUT_CAP {
                        let _ = tree.terminate();
                        break;
                    }
                    if line.len() > LINE_CAP {
                        continue;
                    }
                    let text = String::from_utf8_lossy(&line);
                    let trimmed = text.trim_end_matches(['\n', '\r']);
                    if trimmed.is_empty() {
                        continue;
                    }
                    on_line(id.clone(), trimmed.to_string());
                }
            }
        }
    })
}

fn spawn_stderr_reader<R: Read + Send + 'static>(mut reader: R) -> thread::JoinHandle<String> {
    thread::spawn(move || {
        let mut kept: Vec<u8> = Vec::new();
        let mut chunk = [0_u8; 8192];
        loop {
            match reader.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(count) => {
                    if kept.len() < STDERR_CAP {
                        let room = STDERR_CAP - kept.len();
                        kept.extend_from_slice(&chunk[..count.min(room)]);
                    }
                }
            }
        }
        String::from_utf8_lossy(&kept).trim().to_string()
    })
}

#[allow(dead_code, reason = "only tests and future shutdown paths call it")]
pub fn kill_child(tree: &ProcessTree, child: &mut Child) {
    terminate_child(tree, child);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    use crate::shell::ShellKind;
    use std::sync::mpsc;
    #[cfg(unix)]
    use std::time::Duration;

    #[cfg(unix)]
    type StartedScript = (
        mpsc::Receiver<Result<(), String>>,
        mpsc::Receiver<(String, String)>,
        mpsc::Receiver<(String, Option<i32>, String)>,
    );

    #[cfg(unix)]
    fn write_executable(path: &std::path::Path, contents: &str) {
        use std::os::unix::fs::PermissionsExt;

        std::fs::write(path, contents).unwrap();
        let mut permissions = std::fs::metadata(path).unwrap().permissions();
        permissions.set_mode(0o755);
        std::fs::set_permissions(path, permissions).unwrap();
    }

    type SinkHarness = (
        LineSink,
        ExitSink,
        mpsc::Receiver<(String, String)>,
        mpsc::Receiver<(String, Option<i32>, String)>,
    );

    fn sinks() -> SinkHarness {
        let (line_tx, line_rx) = mpsc::channel();
        let (exit_tx, exit_rx) = mpsc::channel();
        let on_line: LineSink = Arc::new(move |id, line| {
            let _ = line_tx.send((id, line));
        });
        let on_exit: ExitSink = Arc::new(move |id, code, stderr| {
            let _ = exit_tx.send((id, code, stderr));
        });
        (on_line, on_exit, line_rx, exit_rx)
    }

    #[cfg(unix)]
    fn start_script(manager: &AgentManager, script: &str) -> StartedScript {
        let manager = manager.clone();
        let script = script.to_string();
        let (on_line, on_exit, lines, exits) = sinks();
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let shell = ShellEnvironment::new("/bin/sh".into(), ShellKind::Posix, "/tmp".into());
            let result = manager.start_with_shell(
                AgentSpawn {
                    id: "large-input".into(),
                    cwd: "/tmp".into(),
                    bin: "sh".into(),
                    args: vec!["-c".into(), script],
                    stdin: Some("p".repeat(2 * 1024 * 1024)),
                },
                &shell,
                on_line,
                on_exit,
            );
            let _ = tx.send(result);
        });
        (rx, lines, exits)
    }

    #[test]
    #[cfg(unix)]
    fn cancellation_during_shell_resolution_is_not_lost() {
        let fixture = tempfile::tempdir().unwrap();
        let marker = fixture.path().join("resolving");
        let release = fixture.path().join("release");
        let wrapper = fixture.path().join("shell");
        write_executable(&wrapper, &format!(
            "#!/bin/sh\ntouch '{}'\nwhile [ ! -f '{}' ]; do sleep 0.01; done\n[ \"$1\" = -l ] && shift\nexec /bin/sh \"$@\"\n",
            marker.display(), release.display()));
        let manager = AgentManager::new();
        let worker = manager.clone();
        let (on_line, on_exit, _, exits) = sinks();
        let (tx, rx) = mpsc::channel();
        thread::spawn(move || {
            let shell = ShellEnvironment::new(wrapper, ShellKind::Posix, "/tmp".into());
            let _ = tx.send(worker.start_with_shell(
                AgentSpawn {
                    id: "resolving".into(),
                    cwd: "/tmp".into(),
                    bin: "sh".into(),
                    args: vec!["-c".into(), "sleep 30".into()],
                    stdin: None,
                },
                &shell,
                on_line,
                on_exit,
            ));
        });
        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while !marker.exists() && std::time::Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        assert!(marker.exists());
        assert!(manager.is_live("resolving"));
        manager.cancel_all();
        std::fs::write(release, "").unwrap();
        assert!(rx
            .recv_timeout(Duration::from_secs(10))
            .unwrap()
            .unwrap_err()
            .contains("cancelled"));
        exits.recv_timeout(Duration::from_secs(10)).unwrap();
        assert!(!manager.is_live("resolving"));
    }

    #[test]
    #[cfg(unix)]
    fn drains_both_pipes_before_writing_large_prompt() {
        let manager = AgentManager::new();
        let (started, lines, exits) = start_script(&manager,
            "dd if=/dev/zero bs=1048576 count=1 2>/dev/null; printf '\n'; dd if=/dev/zero bs=1048576 count=1 >&2 2>/dev/null; wc -c");
        let result = started.recv_timeout(Duration::from_secs(10));
        if result.is_err() {
            manager.cancel_all();
        }
        result.expect("start must not deadlock").unwrap();
        assert_eq!(
            exits.recv_timeout(Duration::from_secs(10)).unwrap().1,
            Some(0)
        );
        let output: Vec<_> = lines.try_iter().collect();
        assert_eq!(output.last().unwrap().1.trim(), "2097152");
    }

    #[test]
    #[cfg(unix)]
    fn failed_prompt_write_is_reported_and_child_is_reaped() {
        let manager = AgentManager::new();
        let (started, _, exits) = start_script(&manager, "exec 0<&-; exec sleep 30");
        let result = started.recv_timeout(Duration::from_secs(10));
        if result.is_err() {
            manager.cancel_all();
        }
        assert!(result.unwrap().unwrap_err().contains("write to agent run"));
        exits.recv_timeout(Duration::from_secs(10)).unwrap();
        assert!(!manager.is_live("large-input"));
    }

    #[test]
    #[cfg(unix)]
    fn blocked_prompt_can_be_cancelled_and_duplicate_start_is_rejected() {
        let manager = AgentManager::new();
        let (started, lines, exits) = start_script(&manager, "echo ready; exec sleep 30");
        assert_eq!(
            lines.recv_timeout(Duration::from_secs(10)).unwrap().1,
            "ready"
        );
        let (on_line, on_exit, _, _) = sinks();
        let error = manager
            .start(
                AgentSpawn {
                    id: "large-input".into(),
                    cwd: "/tmp".into(),
                    bin: "sh".into(),
                    args: vec![],
                    stdin: None,
                },
                on_line,
                on_exit,
            )
            .unwrap_err();
        assert!(error.contains("already in use"));
        manager.cancel("large-input").unwrap();
        assert!(started
            .recv_timeout(Duration::from_secs(10))
            .unwrap()
            .is_err());
        exits.recv_timeout(Duration::from_secs(10)).unwrap();
        assert!(!manager.is_live("large-input"));
    }

    #[test]
    #[cfg(unix)]
    fn streams_stdout_line_by_line_then_reports_exit() {
        let manager = AgentManager::new();
        let (on_line, on_exit, lines, exits) = sinks();
        manager
            .start(
                AgentSpawn {
                    id: "run-1".into(),
                    cwd: "/tmp".into(),
                    bin: "sh".into(),
                    args: vec!["-c".into(), "printf 'a\\nb\\n'".into()],
                    stdin: Some(String::new()),
                },
                on_line,
                on_exit,
            )
            .expect("start");

        let first = lines.recv_timeout(Duration::from_secs(10)).unwrap();
        let second = lines.recv_timeout(Duration::from_secs(10)).unwrap();
        assert_eq!(first, ("run-1".to_string(), "a".to_string()));
        assert_eq!(second, ("run-1".to_string(), "b".to_string()));

        let (id, code, _stderr) = exits.recv_timeout(Duration::from_secs(10)).unwrap();
        assert_eq!(id, "run-1");
        assert_eq!(code, Some(0));
        assert!(!manager.is_live("run-1"));
    }

    #[test]
    #[cfg(unix)]
    fn prompt_reaches_the_child_over_stdin() {
        let manager = AgentManager::new();
        let (on_line, on_exit, lines, _exits) = sinks();
        manager
            .start(
                AgentSpawn {
                    id: "run-stdin".into(),
                    cwd: "/tmp".into(),
                    bin: "cat".into(),
                    args: Vec::new(),
                    stdin: Some("hello from kodchat\n".into()),
                },
                on_line,
                on_exit,
            )
            .expect("start");
        assert_eq!(
            lines.recv_timeout(Duration::from_secs(10)).unwrap().1,
            "hello from kodchat"
        );
    }

    #[test]
    #[cfg(unix)]
    fn provider_can_launch_a_secondary_executable_from_its_login_profile_path() {
        let fixture = tempfile::tempdir().unwrap();
        let bin_dir = fixture.path().join("profile-bin");
        std::fs::create_dir(&bin_dir).unwrap();
        write_executable(
            &bin_dir.join("profile-secondary"),
            "#!/bin/sh\nprintf 'secondary launched\\n'\n",
        );
        write_executable(
            &bin_dir.join("profile-provider"),
            "#!/bin/sh\n\
             [ -z \"${KODADE_PROFILE_SECRET-}\" ] || { echo 'secret leaked' >&2; exit 9; }\n\
             [ \"$1\" = 'literal;$(not-executed)' ] || { echo 'argument changed' >&2; exit 8; }\n\
             exec env profile-secondary\n",
        );

        let shell = fixture.path().join("profile-shell");
        write_executable(
            &shell,
            &format!(
                "#!/bin/sh\nexport PATH=\"{}:$PATH\"\nexport KODADE_PROFILE_SECRET=must-not-leak\n[ \"$1\" = -l ] && shift\nexec /bin/sh \"$@\"\n",
                bin_dir.display()
            ),
        );

        let shell = ShellEnvironment::new(shell, ShellKind::Posix, fixture.path().into());
        let manager = AgentManager::new();
        let (on_line, on_exit, lines, exits) = sinks();
        manager
            .start_with_shell(
                AgentSpawn {
                    id: "run-profile-path".into(),
                    cwd: fixture.path().to_string_lossy().into_owned(),
                    bin: "profile-provider".into(),
                    args: vec!["literal;$(not-executed)".into()],
                    stdin: Some(String::new()),
                },
                &shell,
                on_line,
                on_exit,
            )
            .expect("provider should resolve through the login profile");

        let (_, code, stderr) = exits.recv_timeout(Duration::from_secs(10)).unwrap();
        assert_eq!(code, Some(0), "provider failed: {stderr}");
        assert_eq!(
            lines.recv_timeout(Duration::from_secs(1)).unwrap().1,
            "secondary launched"
        );
    }

    #[test]
    #[cfg(unix)]
    fn stderr_rides_along_on_the_exit_event() {
        let manager = AgentManager::new();
        let (on_line, on_exit, _lines, exits) = sinks();
        manager
            .start(
                AgentSpawn {
                    id: "run-err".into(),
                    cwd: "/tmp".into(),
                    bin: "sh".into(),
                    args: vec!["-c".into(), "echo boom >&2; exit 3".into()],
                    stdin: Some(String::new()),
                },
                on_line,
                on_exit,
            )
            .expect("start");
        let (_, code, stderr) = exits.recv_timeout(Duration::from_secs(10)).unwrap();
        assert_eq!(code, Some(3));
        assert_eq!(stderr, "boom");
    }

    #[test]
    #[cfg(unix)]
    fn cancel_kills_the_run_and_still_reports_exit() {
        let manager = AgentManager::new();
        let (on_line, on_exit, _lines, exits) = sinks();
        manager
            .start(
                AgentSpawn {
                    id: "run-cancel".into(),
                    cwd: "/tmp".into(),
                    bin: "sleep".into(),
                    args: vec!["30".into()],
                    stdin: Some(String::new()),
                },
                on_line,
                on_exit,
            )
            .expect("start");
        manager.cancel("run-cancel").expect("cancel");
        let (id, _code, _stderr) = exits.recv_timeout(Duration::from_secs(10)).unwrap();
        assert_eq!(id, "run-cancel");
        assert!(manager.cancel("run-cancel").is_ok());
    }

    #[test]
    #[cfg(unix)]
    fn live_ids_remain_authoritative_until_the_process_exits() {
        let manager = AgentManager::new();
        let (on_line, on_exit, _lines, exits) = sinks();
        manager
            .start(
                AgentSpawn {
                    id: "run-live".into(),
                    cwd: "/tmp".into(),
                    bin: "sleep".into(),
                    args: vec!["30".into()],
                    stdin: Some(String::new()),
                },
                on_line,
                on_exit,
            )
            .unwrap();
        assert_eq!(manager.live_ids(), vec!["run-live"]);
        manager.cancel("run-live").unwrap();
        exits.recv_timeout(Duration::from_secs(2)).unwrap();
        assert!(manager.live_ids().is_empty());
    }

    #[test]
    fn unresolvable_and_unsafe_binaries_are_rejected_before_spawn() {
        let manager = AgentManager::new();
        let (on_line, on_exit, _lines, _exits) = sinks();
        for bin in [
            "definitely-not-a-real-cli-xyz",
            "claude; whoami",
            "../claude",
        ] {
            let error = manager
                .start(
                    AgentSpawn {
                        id: format!("run-{bin}"),
                        cwd: "/tmp".into(),
                        bin: bin.into(),
                        args: Vec::new(),
                        stdin: Some(String::new()),
                    },
                    on_line.clone(),
                    on_exit.clone(),
                )
                .unwrap_err();
            assert!(error.contains("not installed"), "unexpected error: {error}");
        }
    }
}
