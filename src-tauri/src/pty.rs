use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use base64::Engine as _;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};

#[cfg(unix)]
use crate::process_tree::group_signal_target;
use crate::process_tree::prepare_spawn;
#[cfg(windows)]
use crate::process_tree::ProcessTree;
use crate::shell::ShellEnvironment;

pub type OutputSink = Arc<dyn Fn(String, String) + Send + Sync>;
pub type ExitSink = Arc<dyn Fn(String, Option<i32>) + Send + Sync>;

static NEXT_TOKEN: AtomicU64 = AtomicU64::new(1);

const DRAIN_DEADLINE: Duration = Duration::from_secs(2);

struct PtySession {
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    #[cfg(unix)]
    pid: Option<u32>,
    token: u64,
    #[cfg(not(unix))]
    shell_name: String,
    #[cfg(windows)]
    tree: Arc<ProcessTree>,
}

#[derive(Clone, Default)]
pub struct PtyManager {
    sessions: Arc<Mutex<HashMap<String, PtySession>>>,
}

impl PtyManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn spawn(
        &self,
        id: String,
        cwd: String,
        cols: u16,
        rows: u16,
        on_output: OutputSink,
        on_exit: ExitSink,
    ) -> Result<(), String> {
        let mut sessions = self.sessions.lock().unwrap();
        if sessions.contains_key(&id) {
            return Err(format!("pty id already in use: {id}"));
        }

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())?;

        let shell = ShellEnvironment::current();
        let mut cmd = CommandBuilder::new(shell.executable());
        cmd.args(shell.interactive_args());
        let dir = if cwd.is_empty() {
            shell.home().to_path_buf()
        } else {
            std::path::PathBuf::from(cwd)
        };
        cmd.cwd(&dir);
        cmd.env("TERM", "xterm-256color");
        cmd.env("COLORTERM", "truecolor");

        prepare_spawn()?;
        let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
        drop(pair.slave);

        #[cfg(windows)]
        let (tree, shell_identity) = {
            let pid = match child.process_id() {
                Some(pid) => pid,
                None => {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err("Windows shell did not expose a process id".to_string());
                }
            };
            let tree = Arc::new(ProcessTree::attach(pid));
            let identity = tree.retained_identity();
            (tree, identity)
        };

        let mut reader = match pair.master.try_clone_reader() {
            Ok(r) => r,
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e.to_string());
            }
        };
        let writer = match pair.master.take_writer() {
            Ok(w) => w,
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(e.to_string());
            }
        };

        let killer = child.clone_killer();
        #[cfg(unix)]
        let pid = child.process_id();
        let token = NEXT_TOKEN.fetch_add(1, Ordering::Relaxed);
        sessions.insert(
            id.clone(),
            PtySession {
                master: pair.master,
                writer: Arc::new(Mutex::new(writer)),
                killer,
                #[cfg(unix)]
                pid,
                token,
                #[cfg(not(unix))]
                shell_name: shell.display_name(),
                #[cfg(windows)]
                tree,
            },
        );
        drop(sessions);

        #[cfg(windows)]
        {
            if let Some((shell_pid, creation_filetime)) = shell_identity {
                if let Some(message) = windows_login_shell_ready_message(
                    &shell.display_name(),
                    shell_pid,
                    creation_filetime,
                ) {
                    println!("{message}");
                    let _ = std::io::stdout().flush();
                }
            }
        }

        let (drain_tx, drain_rx) = std::sync::mpsc::channel::<()>();
        let out_id = id.clone();
        thread::spawn(move || {
            let _drain_tx = drain_tx;
            let mut buf = [0u8; 8192];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let data = base64::engine::general_purpose::STANDARD.encode(&buf[..n]);
                        on_output(out_id.clone(), data);
                    }
                    Err(_) => break,
                }
            }
        });

        let sessions = self.sessions.clone();
        let exit_id = id;
        thread::spawn(move || {
            let code = child.wait().ok().map(|s| s.exit_code() as i32);
            let _ = drain_rx.recv_timeout(DRAIN_DEADLINE);
            {
                let mut sessions = sessions.lock().unwrap();
                if sessions.get(&exit_id).map(|s| s.token) == Some(token) {
                    sessions.remove(&exit_id);
                }
            }
            on_exit(exit_id, code);
        });

        Ok(())
    }

    pub fn write(&self, id: &str, data: &[u8]) -> Result<(), String> {
        let writer = {
            let sessions = self.sessions.lock().unwrap();
            sessions.get(id).ok_or("no such pty")?.writer.clone()
        };
        let mut w = writer.lock().unwrap();
        w.write_all(data).map_err(|e| e.to_string())?;
        w.flush().map_err(|e| e.to_string())
    }

    pub fn foreground(&self, id: &str) -> Option<String> {
        #[cfg(unix)]
        {
            let pgid = {
                let sessions = self.sessions.lock().unwrap();
                sessions.get(id)?.master.process_group_leader()?
            };
            process_name(pgid).or_else(|| foreground_from_group(pgid))
        }
        #[cfg(windows)]
        {
            let sessions = self.sessions.lock().unwrap();
            Some(sessions.get(id)?.shell_name.clone())
        }
        #[cfg(all(not(unix), not(windows)))]
        {
            let sessions = self.sessions.lock().unwrap();
            Some(sessions.get(id)?.shell_name.clone())
        }
    }

    pub fn is_live(&self, id: &str) -> bool {
        self.sessions.lock().unwrap().contains_key(id)
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let sessions = self.sessions.lock().unwrap();
        let session = sessions.get(id).ok_or("no such pty")?;
        session
            .master
            .resize(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| e.to_string())
    }

    pub fn kill(&self, id: &str) -> Result<(), String> {
        #[cfg(windows)]
        {
            let mut sessions = self.sessions.lock().unwrap();
            let Some(session) = sessions.get_mut(id) else {
                return Ok(());
            };
            if let Err(error) = session.tree.terminate() {
                eprintln!("kodade: pty {id}: Job Object termination failed: {error}");
                if let Err(error) = session.killer.kill() {
                    return Err(format!("kill Windows pty {id}: {error}"));
                }
            }
            Ok(())
        }
        #[cfg(unix)]
        {
            let target = {
                let mut sessions = self.sessions.lock().unwrap();
                match sessions.get_mut(id) {
                    None => return Ok(()),
                    Some(s) => {
                        if s.pid.is_none() {
                            if let Err(e) = s.killer.kill() {
                                eprintln!("kodade: pty {id}: killer failed: {e}");
                            }
                        }
                        s.pid.map(|pid| (pid, s.token))
                    }
                }
            };
            if let Some((pid, token)) = target {
                self.kill_group(id.to_string(), pid, token, true);
            }
            Ok(())
        }
        #[cfg(all(not(unix), not(windows)))]
        {
            let mut sessions = self.sessions.lock().unwrap();
            if let Some(session) = sessions.get_mut(id) {
                session.killer.kill().map_err(|error| error.to_string())?;
            }
            Ok(())
        }
    }

    pub fn kill_all(&self) {
        #[cfg(windows)]
        {
            let mut sessions = self.sessions.lock().unwrap();
            for (id, session) in sessions.iter_mut() {
                if let Err(error) = session.tree.terminate() {
                    eprintln!("kodade: pty {id}: Job Object termination failed: {error}");
                    if let Err(error) = session.killer.kill() {
                        eprintln!("kodade: pty {id}: portable killer failed: {error}");
                    }
                }
            }
        }
        #[cfg(unix)]
        {
            let targets: Vec<(String, u32, u64)> = {
                let mut sessions = self.sessions.lock().unwrap();
                sessions
                    .iter_mut()
                    .filter_map(|(id, s)| {
                        if s.pid.is_none() {
                            if let Err(e) = s.killer.kill() {
                                eprintln!("kodade: pty {id}: killer failed: {e}");
                            }
                        }
                        s.pid.map(|pid| (id.clone(), pid, s.token))
                    })
                    .collect()
            };
            if targets.is_empty() {
                return;
            }
            for (id, pid, token) in &targets {
                self.kill_group(id.clone(), *pid, *token, false);
            }
            thread::sleep(Duration::from_millis(200));
            let sessions = self.sessions.lock().unwrap();
            for (id, pid, token) in &targets {
                if sessions.get(id).map(|s| s.token) == Some(*token) {
                    signal_pgid(*pid, SIG_KILL, id);
                }
            }
        }
        #[cfg(all(not(unix), not(windows)))]
        {
            let mut sessions = self.sessions.lock().unwrap();
            for (id, session) in sessions.iter_mut() {
                if let Err(error) = session.killer.kill() {
                    eprintln!("kodade: pty {id}: portable killer failed: {error}");
                }
            }
        }
    }

    #[cfg(unix)]
    fn kill_group(&self, id: String, pid: u32, token: u64, escalate: bool) {
        signal_pgid(pid, SIG_HUP, &id);
        signal_pgid(pid, SIG_TERM, &id);
        if !escalate {
            return;
        }
        let sessions = self.sessions.clone();
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(500));
            let still_live = sessions.lock().unwrap().get(&id).map(|s| s.token) == Some(token);
            if still_live {
                signal_pgid(pid, SIG_KILL, &id);
            }
        });
    }
}

#[cfg(unix)]
const SIG_HUP: i32 = libc::SIGHUP;
#[cfg(unix)]
const SIG_TERM: i32 = libc::SIGTERM;
#[cfg(unix)]
const SIG_KILL: i32 = libc::SIGKILL;

#[cfg(unix)]
fn signal_pgid(pid: u32, sig: i32, id: &str) {
    let Some(pgid) = group_signal_target(pid) else {
        eprintln!("kodade: pty {id}: refusing to signal invalid group id {pid}");
        return;
    };
    let rc = unsafe { libc::kill(pgid, sig) };
    if rc != 0 {
        let err = std::io::Error::last_os_error();
        if err.raw_os_error() != Some(libc::ESRCH) {
            eprintln!("kodade: pty {id}: signal {sig} to group {pgid} failed: {err}");
        }
    }
}

#[cfg(target_os = "macos")]
fn process_name(pid: libc::pid_t) -> Option<String> {
    const PROC_PIDPATHINFO_MAXSIZE: usize = 4 * 1024;
    let mut buf = vec![0u8; PROC_PIDPATHINFO_MAXSIZE];
    let n =
        unsafe { libc::proc_pidpath(pid, buf.as_mut_ptr() as *mut libc::c_void, buf.len() as u32) };
    if n <= 0 {
        return None;
    }
    buf.truncate(n as usize);
    let path = String::from_utf8_lossy(&buf);
    path.rsplit('/')
        .next()
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

#[cfg(target_os = "macos")]
fn foreground_from_group(pgid: libc::pid_t) -> Option<String> {
    const PROC_PGRP_ONLY: u32 = 2;
    const MAX_PIDS: usize = 64;
    let mut pids = [0i32; MAX_PIDS];
    let byte_len = (pids.len() * std::mem::size_of::<i32>()) as libc::c_int;
    let n = unsafe {
        libc::proc_listpids(
            PROC_PGRP_ONLY,
            pgid as u32,
            pids.as_mut_ptr() as *mut libc::c_void,
            byte_len,
        )
    };
    if n <= 0 {
        return None;
    }
    let count = (n as usize / std::mem::size_of::<i32>()).min(pids.len());
    pids[..count]
        .iter()
        .copied()
        .filter(|&pid| pid != 0 && pid != pgid)
        .find_map(process_name)
}

#[cfg(all(unix, not(target_os = "macos")))]
fn foreground_from_group(pgid: libc::pid_t) -> Option<String> {
    std::fs::read_dir("/proc")
        .ok()?
        .filter_map(|entry| {
            entry
                .ok()?
                .file_name()
                .to_str()?
                .parse::<libc::pid_t>()
                .ok()
        })
        .filter(|&pid| pid != pgid && process_group_of(pid) == Some(pgid))
        .find_map(process_name)
}

#[cfg(all(unix, not(target_os = "macos")))]
fn process_group_of(pid: libc::pid_t) -> Option<libc::pid_t> {
    let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
    let after_comm = &stat[stat.rfind(')')? + 1..];
    after_comm.split_whitespace().nth(2)?.parse().ok()
}

#[cfg(all(unix, not(target_os = "macos")))]
fn process_name(pid: libc::pid_t) -> Option<String> {
    let comm = std::fs::read_to_string(format!("/proc/{pid}/comm")).ok()?;
    let name = comm.trim();
    if name.is_empty() {
        None
    } else {
        Some(name.to_string())
    }
}

#[cfg(any(windows, test))]
fn windows_login_shell_ready_message(
    shell_name: &str,
    pid: u32,
    creation_filetime: u64,
) -> Option<String> {
    let normalized = shell_name.to_ascii_lowercase();
    (pid != 0
        && creation_filetime != 0
        && matches!(normalized.as_str(), "pwsh" | "powershell" | "cmd"))
    .then(|| {
        format!(
            "kodade: managed login shell name={normalized} pid={pid} creation_filetime={creation_filetime}"
        )
    })
}

#[cfg(test)]
mod tests {
    use super::windows_login_shell_ready_message;

    #[test]
    fn windows_login_shell_record_has_a_stable_machine_readable_shape() {
        assert_eq!(
            windows_login_shell_ready_message("PwSh", 1234, 133_801_234_567_890_000),
            Some(
                "kodade: managed login shell name=pwsh pid=1234 creation_filetime=133801234567890000"
                    .to_string()
            )
        );
    }

    #[test]
    fn windows_login_shell_record_rejects_unsupported_or_injectable_names() {
        assert_eq!(
            windows_login_shell_ready_message("pwsh\nforged", 1234, 42),
            None
        );
        assert_eq!(
            windows_login_shell_ready_message("custom-shell", 1234, 42),
            None
        );
        assert_eq!(windows_login_shell_ready_message("pwsh", 0, 42), None);
        assert_eq!(windows_login_shell_ready_message("pwsh", 1234, 0), None);
    }
}
