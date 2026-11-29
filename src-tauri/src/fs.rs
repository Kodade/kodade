use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use ignore::gitignore::{gitconfig_excludes_path, Gitignore, GitignoreBuilder};
use notify::{RecommendedWatcher, RecursiveMode, Watcher};
use serde::Serialize;

use crate::document;

const UNVERSIONED_IGNORED_DIRS: &[&str] = &[".git", "node_modules", "target", "dist", "build"];

pub const MAX_FILE_BYTES: u64 = 1_048_576;

const DEBOUNCE_MS: u64 = 150;

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

#[derive(Clone, Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FileRead {
    Text { content: String },
    TooLarge { bytes: u64 },
    Binary { bytes: u64 },
}

pub type ChangeSink = Arc<dyn Fn(Vec<String>) + Send + Sync>;

type ExcludesSource = Box<dyn Fn() -> Option<PathBuf> + Send>;

struct IgnoreRules {
    project: PathBuf,
    global_excludes: ExcludesSource,
    repo_root: Option<PathBuf>,
    global: Gitignore,
    info_exclude: Gitignore,
    per_dir: HashMap<PathBuf, Gitignore>,
}

impl IgnoreRules {
    fn for_path(path: &Path) -> Self {
        Self::with_global_excludes(path, Box::new(gitconfig_excludes_path))
    }

    fn with_global_excludes(path: &Path, global_excludes: ExcludesSource) -> Self {
        let mut rules = Self {
            project: path.to_path_buf(),
            global_excludes,
            repo_root: None,
            global: Gitignore::empty(),
            info_exclude: Gitignore::empty(),
            per_dir: HashMap::new(),
        };
        rules.load();
        rules
    }

    fn load(&mut self) {
        self.per_dir.clear();
        self.repo_root = self
            .project
            .ancestors()
            .find(|dir| dir.join(".git").exists())
            .map(Path::to_path_buf);
        let Some(root) = self.repo_root.clone() else {
            self.global = Gitignore::empty();
            self.info_exclude = Gitignore::empty();
            return;
        };
        self.global = match (self.global_excludes)() {
            Some(file) => gitignore_from(&root, &file),
            None => Gitignore::empty(),
        };
        self.info_exclude = gitignore_from(&root, &root.join(".git").join("info").join("exclude"));
        if self.repository_ignores_project(&root) {
            self.repo_root = None;
            self.global = Gitignore::empty();
            self.info_exclude = Gitignore::empty();
            self.per_dir.clear();
        }
    }

    fn repository_ignores_project(&mut self, root: &Path) -> bool {
        let mut between: Vec<PathBuf> = self
            .project
            .ancestors()
            .take_while(|dir| *dir != root && dir.starts_with(root))
            .map(Path::to_path_buf)
            .collect();
        between.reverse();
        between.iter().any(|dir| self.hides_dir(dir))
    }

    fn forget_cached(&mut self) {
        self.load();
    }

    fn hides_dir(&mut self, dir: &Path) -> bool {
        let Some(name) = dir.file_name().and_then(|name| name.to_str()) else {
            return false;
        };
        if name == ".git" {
            return true;
        }
        let Some(root) = self.repo_root.clone() else {
            return UNVERSIONED_IGNORED_DIRS.contains(&name);
        };
        if !dir.starts_with(&root) {
            return UNVERSIONED_IGNORED_DIRS.contains(&name);
        }
        let Some(parent) = dir.parent() else {
            return false;
        };
        for ancestor in parent.ancestors().take_while(|a| a.starts_with(&root)) {
            let matcher = self
                .per_dir
                .entry(ancestor.to_path_buf())
                .or_insert_with(|| gitignore_from(ancestor, &ancestor.join(".gitignore")));
            let matched = matcher.matched(dir, true);
            if !matched.is_none() {
                return matched.is_ignore();
            }
        }
        let matched = self.info_exclude.matched(dir, true);
        if !matched.is_none() {
            return matched.is_ignore();
        }
        self.global.matched(dir, true).is_ignore()
    }
}

fn gitignore_from(dir: &Path, file: &Path) -> Gitignore {
    if !file.is_file() {
        return Gitignore::empty();
    }
    let mut builder = GitignoreBuilder::new(dir);
    let _ = builder.add(file);
    builder.build().unwrap_or_else(|_| Gitignore::empty())
}

pub fn list_dir(path: &str) -> Result<Vec<DirEntry>, String> {
    list_dir_inner(path, None)
}

pub(crate) fn list_dir_bounded(
    path: &str,
    max_entries: usize,
    max_serialized_bytes: usize,
) -> Result<Vec<DirEntry>, String> {
    list_dir_inner(path, Some((max_entries, max_serialized_bytes)))
}

fn list_dir_inner(path: &str, limits: Option<(usize, usize)>) -> Result<Vec<DirEntry>, String> {
    let dir = Path::new(path);
    let read = std::fs::read_dir(dir).map_err(|e| format!("read_dir {path}: {e}"))?;

    let mut rules = IgnoreRules::for_path(dir);
    let mut entries: Vec<DirEntry> = Vec::new();
    let mut serialized_bytes = 2_usize;
    for item in read {
        let item = match item {
            Ok(i) => i,
            Err(_) => continue,
        };
        let name = item.file_name().to_string_lossy().to_string();
        let is_dir = item.file_type().map(|t| t.is_dir()).unwrap_or(false) || item.path().is_dir();
        if is_dir && rules.hides_dir(&item.path()) {
            continue;
        }
        let entry = DirEntry {
            name,
            path: item.path().to_string_lossy().to_string(),
            is_dir,
        };
        if let Some((max_entries, max_serialized_bytes)) = limits {
            if entries.len() >= max_entries {
                return Err(format!(
                    "directory listing exceeds the {max_entries}-entry tool limit"
                ));
            }
            let entry_bytes = serde_json::to_vec(&entry)
                .map_err(|error| format!("serialize directory entry: {error}"))?
                .len();
            let separator = usize::from(!entries.is_empty());
            if serialized_bytes
                .saturating_add(separator)
                .saturating_add(entry_bytes)
                > max_serialized_bytes
            {
                return Err(format!(
                    "directory listing exceeds the {max_serialized_bytes}-byte tool limit"
                ));
            }
            serialized_bytes += separator + entry_bytes;
        }
        entries.push(entry);
    }

    entries.sort_by(|a, b| match b.is_dir.cmp(&a.is_dir) {
        std::cmp::Ordering::Equal => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
        other => other,
    });
    Ok(entries)
}

pub fn read_file(path: &str) -> Result<FileRead, String> {
    let meta = std::fs::metadata(path).map_err(|e| format!("stat {path}: {e}"))?;
    if !meta.is_file() {
        return Err(format!("not a file: {path}"));
    }
    let bytes = meta.len();
    let max_bytes = document::max_document_bytes(path).unwrap_or(MAX_FILE_BYTES);
    if bytes > max_bytes {
        return Ok(FileRead::TooLarge { bytes });
    }

    if document::max_document_bytes(path).is_some() {
        return Ok(FileRead::Binary { bytes });
    }

    use std::io::Read as _;
    let mut data = Vec::new();
    let file = std::fs::File::open(path).map_err(|e| format!("open {path}: {e}"))?;
    file.take(max_bytes + 1)
        .read_to_end(&mut data)
        .map_err(|e| format!("read {path}: {e}"))?;
    if data.len() as u64 > max_bytes {
        return Ok(FileRead::TooLarge {
            bytes: data.len() as u64,
        });
    }
    if data.contains(&0) {
        return Ok(FileRead::Binary {
            bytes: data.len() as u64,
        });
    }
    let data_len = data.len() as u64;
    match String::from_utf8(data) {
        Ok(content) => Ok(FileRead::Text { content }),
        Err(_) => Ok(FileRead::Binary { bytes: data_len }),
    }
}

static WRITE_TMP_SEQ: AtomicU64 = AtomicU64::new(0);

pub fn write_file(path: &str, contents: &str) -> Result<(), String> {
    let target: PathBuf = match std::fs::canonicalize(path) {
        Ok(canon) => canon,
        Err(_) => PathBuf::from(path),
    };
    let target = target.as_path();
    assert_writable(target)?;
    let security_source = std::fs::metadata(target)
        .is_ok_and(|meta| meta.is_file())
        .then_some(target);
    atomic_write(
        target,
        contents.as_bytes(),
        security_source,
        SecurityCopy::BestEffort,
    )
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum SecurityCopy {
    Required,
    BestEffort,
}

pub(crate) fn assert_writable(path: &Path) -> Result<(), String> {
    if let Ok(meta) = std::fs::metadata(path) {
        if meta.permissions().readonly() {
            return Err(format!("file is read-only: {}", path.display()));
        }
    }
    Ok(())
}

pub(crate) fn atomic_write_bytes(
    target: &Path,
    bytes: &[u8],
    security_source: Option<&Path>,
) -> Result<(), String> {
    atomic_write(target, bytes, security_source, SecurityCopy::Required)
}

fn atomic_write(
    target: &Path,
    bytes: &[u8],
    security_source: Option<&Path>,
    security_copy: SecurityCopy,
) -> Result<(), String> {
    let parent = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .ok_or_else(|| format!("no parent directory for {}", target.display()))?;
    if !parent.is_dir() {
        return Err(format!("directory does not exist: {}", parent.display()));
    }
    let (mut file, tmp) = create_temp_excl(parent, ".kodade.tmp")?;
    let result = (|| {
        if let Some(source) = security_source {
            preserve_file_security(source, &tmp, &file, security_copy)?;
        }
        file.write_all(bytes)
            .map_err(|e| format!("write {}: {e}", tmp.display()))?;
        file.sync_all()
            .map_err(|e| format!("sync {}: {e}", tmp.display()))?;
        drop(file);
        atomic_replace(&tmp, target).map_err(|e| format!("rename to {}: {e}", target.display()))
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&tmp);
    } else if let Ok(d) = std::fs::File::open(parent) {
        if let Err(e) = d.sync_all() {
            eprintln!(
                "kodade: parent dir fsync failed for {}: {e}",
                parent.display()
            );
        }
    }
    result
}

fn preserve_file_security(
    source: &Path,
    _destination_path: &Path,
    destination: &File,
    security_copy: SecurityCopy,
) -> Result<(), String> {
    let mut failures = Vec::new();
    match File::open(source) {
        Ok(source_file) => {
            if let Err(error) = copy_acl_and_xattrs(&source_file, destination) {
                failures.push(error);
            }
        }
        Err(error) => failures.push(format!(
            "open file security source {}: {error}",
            source.display()
        )),
    }
    #[cfg(windows)]
    if let Err(error) = copy_windows_dacl(source, _destination_path) {
        failures.push(error);
    }
    match std::fs::metadata(source) {
        Ok(meta) => {
            if let Err(error) = destination.set_permissions(meta.permissions()) {
                failures.push(format!(
                    "preserve file permissions {}: {error}",
                    source.display()
                ));
            }
        }
        Err(error) => failures.push(format!(
            "read file permissions {}: {error}",
            source.display()
        )),
    }
    if failures.is_empty() {
        return Ok(());
    }
    match security_copy {
        SecurityCopy::Required => Err(failures.join("; ")),
        SecurityCopy::BestEffort => {
            for failure in failures {
                eprintln!("kodade: file security not preserved: {failure}");
            }
            Ok(())
        }
    }
}

#[cfg(target_os = "macos")]
fn copy_acl_and_xattrs(source: &File, destination: &File) -> Result<(), String> {
    copy_macos_acl_and_xattrs(source, destination)
}

#[cfg(target_os = "linux")]
fn copy_acl_and_xattrs(source: &File, destination: &File) -> Result<(), String> {
    copy_linux_xattrs(source, destination)
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn copy_acl_and_xattrs(_source: &File, _destination: &File) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
fn copy_windows_dacl(source: &Path, destination: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Security::{
        GetFileSecurityW, SetFileSecurityW, DACL_SECURITY_INFORMATION,
    };

    fn wide(path: &Path) -> Vec<u16> {
        path.as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    let source = wide(source);
    let destination = wide(destination);
    let mut needed = 0u32;
    unsafe {
        GetFileSecurityW(
            source.as_ptr(),
            DACL_SECURITY_INFORMATION,
            std::ptr::null_mut(),
            0,
            &mut needed,
        );
    }
    if needed == 0 {
        return Err(format!(
            "read file access controls: {}",
            std::io::Error::last_os_error()
        ));
    }
    let words = (needed as usize).div_ceil(std::mem::size_of::<usize>());
    let mut descriptor = vec![0usize; words];
    let read = unsafe {
        GetFileSecurityW(
            source.as_ptr(),
            DACL_SECURITY_INFORMATION,
            descriptor.as_mut_ptr().cast(),
            needed,
            &mut needed,
        )
    };
    if read == 0 {
        return Err(format!(
            "read file access controls: {}",
            std::io::Error::last_os_error()
        ));
    }
    let applied = unsafe {
        SetFileSecurityW(
            destination.as_ptr(),
            DACL_SECURITY_INFORMATION,
            descriptor.as_mut_ptr().cast(),
        )
    };
    if applied == 0 {
        return Err(format!(
            "preserve file access controls: {}",
            std::io::Error::last_os_error()
        ));
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn copy_macos_acl_and_xattrs(source: &File, destination: &File) -> Result<(), String> {
    fcopyfile_flags(source, destination, libc::COPYFILE_ACL)
        .map_err(|error| format!("preserve file access controls: {error}"))?;
    if let Err(error) = fcopyfile_flags(source, destination, libc::COPYFILE_XATTR) {
        eprintln!("kodade: extended attributes not preserved: {error}");
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn fcopyfile_flags(
    source: &File,
    destination: &File,
    flags: libc::copyfile_flags_t,
) -> std::io::Result<()> {
    use std::os::fd::AsRawFd;

    let state = unsafe { libc::copyfile_state_alloc() };
    if state.is_null() {
        return Err(std::io::Error::other("allocate copyfile state failed"));
    }
    let result =
        unsafe { libc::fcopyfile(source.as_raw_fd(), destination.as_raw_fd(), state, flags) };
    let error = std::io::Error::last_os_error();
    unsafe {
        libc::copyfile_state_free(state);
    }
    if result == 0 {
        Ok(())
    } else {
        Err(error)
    }
}

#[cfg(target_os = "linux")]
const LINUX_ACL_XATTR: &[u8] = b"system.posix_acl_access";

#[cfg(target_os = "linux")]
fn copy_linux_xattrs(source: &File, destination: &File) -> Result<(), String> {
    use std::os::fd::AsRawFd;

    let names = match linux_xattr_buffer(|buf, len| unsafe {
        libc::flistxattr(source.as_raw_fd(), buf.cast(), len)
    }) {
        Ok(names) => names,
        Err(error) if error.raw_os_error() == Some(libc::ENOTSUP) => return Ok(()),
        Err(error) => return Err(format!("list extended attributes: {error}")),
    };
    for name in names
        .split(|byte| *byte == 0)
        .filter(|name| !name.is_empty())
    {
        let Ok(c_name) = std::ffi::CString::new(name) else {
            continue;
        };
        let copied = linux_xattr_buffer(|buf, len| unsafe {
            libc::fgetxattr(source.as_raw_fd(), c_name.as_ptr(), buf.cast(), len)
        })
        .and_then(|value| {
            let rc = unsafe {
                libc::fsetxattr(
                    destination.as_raw_fd(),
                    c_name.as_ptr(),
                    value.as_ptr().cast(),
                    value.len(),
                    0,
                )
            };
            if rc == 0 {
                Ok(())
            } else {
                Err(std::io::Error::last_os_error())
            }
        });
        match copied {
            Ok(()) => {}
            Err(error) if name == LINUX_ACL_XATTR => {
                return Err(format!("preserve file access controls: {error}"));
            }
            Err(error) => eprintln!(
                "kodade: extended attribute {} not preserved: {error}",
                String::from_utf8_lossy(name)
            ),
        }
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn linux_xattr_buffer(
    mut read: impl FnMut(*mut u8, usize) -> libc::ssize_t,
) -> std::io::Result<Vec<u8>> {
    for _ in 0..8 {
        let needed = read(std::ptr::null_mut(), 0);
        if needed < 0 {
            return Err(std::io::Error::last_os_error());
        }
        let mut buf = vec![0u8; needed as usize];
        let got = read(buf.as_mut_ptr(), buf.len());
        if got >= 0 {
            buf.truncate(got as usize);
            return Ok(buf);
        }
        let error = std::io::Error::last_os_error();
        if error.raw_os_error() != Some(libc::ERANGE) {
            return Err(error);
        }
    }
    Err(std::io::Error::other(
        "extended attributes kept changing size",
    ))
}

#[cfg(not(windows))]
pub(crate) fn atomic_replace(temp: &Path, target: &Path) -> std::io::Result<()> {
    std::fs::rename(temp, target)
}

#[cfg(windows)]
pub(crate) fn atomic_replace(temp: &Path, target: &Path) -> std::io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        MoveFileExW, ReplaceFileW, MOVEFILE_WRITE_THROUGH,
    };

    fn wide(path: &Path) -> Vec<u16> {
        path.as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect()
    }

    let target_exists = target.exists();
    let backup = target_exists
        .then(|| unused_sibling_path(target, ".kodade.backup"))
        .transpose()?;
    let temp_w = wide(temp);
    let target_w = wide(target);
    let backup_w = backup.as_deref().map(wide);
    let replaced = unsafe {
        if target_exists {
            ReplaceFileW(
                target_w.as_ptr(),
                temp_w.as_ptr(),
                backup_w
                    .as_ref()
                    .expect("existing target has backup")
                    .as_ptr(),
                0,
                std::ptr::null(),
                std::ptr::null(),
            )
        } else {
            MoveFileExW(temp_w.as_ptr(), target_w.as_ptr(), MOVEFILE_WRITE_THROUGH)
        }
    };
    if replaced == 0 {
        let error = std::io::Error::last_os_error();
        recover_replace_failure(backup.as_deref(), target, error, |backup, target| {
            let backup = wide(backup);
            let target = wide(target);
            let restored =
                unsafe { MoveFileExW(backup.as_ptr(), target.as_ptr(), MOVEFILE_WRITE_THROUGH) };
            if restored == 0 {
                Err(std::io::Error::last_os_error())
            } else {
                Ok(())
            }
        })
    } else {
        if let Some(backup) = backup {
            let _ = std::fs::remove_file(backup);
        }
        Ok(())
    }
}

#[cfg(test)]
const ERROR_UNABLE_TO_MOVE_REPLACEMENT: i32 = 1176;
#[cfg(any(windows, test))]
const ERROR_UNABLE_TO_MOVE_REPLACEMENT_2: i32 = 1177;

#[cfg(any(windows, test))]
fn recover_replace_failure<F>(
    backup: Option<&Path>,
    target: &Path,
    error: std::io::Error,
    mut restore: F,
) -> std::io::Result<()>
where
    F: FnMut(&Path, &Path) -> std::io::Result<()>,
{
    match error.raw_os_error() {
        Some(ERROR_UNABLE_TO_MOVE_REPLACEMENT_2) => {
            let Some(backup) = backup else {
                return Err(error);
            };
            restore(backup, target).map_err(|restore_error| {
                std::io::Error::other(format!(
                        "ReplaceFileW failed ({error}); restoring {} to {} also failed ({restore_error})",
                        backup.display(),
                        target.display()
                    ))
            })?;
            Err(error)
        }
        _ => Err(error),
    }
}

#[cfg(windows)]
fn unused_sibling_path(target: &Path, prefix: &str) -> std::io::Result<PathBuf> {
    let dir = target.parent().ok_or_else(|| {
        std::io::Error::new(std::io::ErrorKind::InvalidInput, "target has no parent")
    })?;
    for _ in 0..64 {
        let candidate = dir.join(format!(
            "{prefix}.{}.{}",
            std::process::id(),
            WRITE_TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        match std::fs::symlink_metadata(&candidate) {
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(candidate),
            Ok(_) => continue,
            Err(error) => return Err(error),
        }
    }
    Err(std::io::Error::new(
        std::io::ErrorKind::AlreadyExists,
        format!(
            "could not reserve a backup name beside {}",
            target.display()
        ),
    ))
}

pub(crate) fn create_temp_excl(
    dir: &Path,
    prefix: &str,
) -> Result<(std::fs::File, PathBuf), String> {
    for _ in 0..64 {
        let tmp = dir.join(format!(
            "{prefix}.{}.{}",
            std::process::id(),
            WRITE_TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
        {
            Ok(file) => return Ok((file, tmp)),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("create {}: {e}", tmp.display())),
        }
    }
    Err(format!(
        "could not create a unique temp file in {}",
        dir.display()
    ))
}

pub fn create_file(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.is_dir() {
            return Err(format!("directory does not exist: {}", parent.display()));
        }
    }
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map(|_| ())
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::AlreadyExists => {
                format!("already exists: {}", path.display())
            }
            _ => format!("create file {}: {e}", path.display()),
        })
}

pub fn create_dir(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        if !parent.is_dir() {
            return Err(format!("directory does not exist: {}", parent.display()));
        }
    }
    std::fs::create_dir(path).map_err(|e| match e.kind() {
        std::io::ErrorKind::AlreadyExists => format!("already exists: {}", path.display()),
        _ => format!("create dir {}: {e}", path.display()),
    })
}

pub fn rename(from: &Path, to: &Path) -> Result<(), String> {
    if std::fs::symlink_metadata(from).is_err() {
        return Err(format!("no such file or directory: {}", from.display()));
    }

    if is_case_only_rename(from, to) {
        return std::fs::rename(from, to)
            .map_err(|e| format!("rename {} -> {}: {e}", from.display(), to.display()));
    }

    rename_no_replace(from, to)
}

#[cfg(not(windows))]
fn is_case_only_rename(from: &Path, to: &Path) -> bool {
    if from.parent() != to.parent() {
        return false;
    }
    match (from.file_name(), to.file_name()) {
        (Some(a), Some(b)) => match (a.to_str(), b.to_str()) {
            (Some(a), Some(b)) => a != b && a.eq_ignore_ascii_case(b),
            _ => false,
        },
        _ => false,
    }
}

#[cfg(windows)]
fn is_case_only_rename(from: &Path, to: &Path) -> bool {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Globalization::{CompareStringOrdinal, CSTR_EQUAL};

    fn ordinal_eq(left: &[u16], right: &[u16]) -> bool {
        left.len() <= i32::MAX as usize
            && right.len() <= i32::MAX as usize
            && unsafe {
                CompareStringOrdinal(
                    left.as_ptr(),
                    left.len() as i32,
                    right.as_ptr(),
                    right.len() as i32,
                    1,
                ) == CSTR_EQUAL
            }
    }

    let (Some(from_parent), Some(to_parent), Some(from_name), Some(to_name)) =
        (from.parent(), to.parent(), from.file_name(), to.file_name())
    else {
        return false;
    };
    let from_parent = from_parent.as_os_str().encode_wide().collect::<Vec<_>>();
    let to_parent = to_parent.as_os_str().encode_wide().collect::<Vec<_>>();
    let from_name = from_name.encode_wide().collect::<Vec<_>>();
    let to_name = to_name.encode_wide().collect::<Vec<_>>();
    ordinal_eq(&from_parent, &to_parent) && from_name != to_name && ordinal_eq(&from_name, &to_name)
}

#[cfg(any(target_os = "linux", all(test, unix)))]
pub(crate) fn linux_reveal_directory(target: &std::path::Path) -> Result<&std::path::Path, String> {
    let metadata = std::fs::symlink_metadata(target)
        .map_err(|e| format!("reveal {}: {e}", target.display()))?;
    if metadata.is_dir() {
        Ok(target)
    } else {
        target
            .parent()
            .ok_or_else(|| "reveal target has no parent".to_string())
    }
}

#[cfg(target_os = "macos")]
fn rename_no_replace(from: &Path, to: &Path) -> Result<(), String> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;

    let from_c = CString::new(from.as_os_str().as_bytes())
        .map_err(|_| format!("invalid path (embedded NUL): {}", from.display()))?;
    let to_c = CString::new(to.as_os_str().as_bytes())
        .map_err(|_| format!("invalid path (embedded NUL): {}", to.display()))?;

    let rc = unsafe { libc::renamex_np(from_c.as_ptr(), to_c.as_ptr(), libc::RENAME_EXCL) };
    if rc == 0 {
        return Ok(());
    }
    let err = std::io::Error::last_os_error();
    if err.raw_os_error() == Some(libc::EEXIST) {
        return Err(format!("already exists: {}", to.display()));
    }
    Err(format!(
        "rename {} -> {}: {err}",
        from.display(),
        to.display()
    ))
}

#[cfg(target_os = "linux")]
fn rename_no_replace(from: &Path, to: &Path) -> Result<(), String> {
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    let from_c = CString::new(from.as_os_str().as_bytes()).map_err(|_| "invalid source path")?;
    let to_c = CString::new(to.as_os_str().as_bytes()).map_err(|_| "invalid destination path")?;
    let rc = unsafe {
        libc::syscall(
            libc::SYS_renameat2,
            libc::AT_FDCWD,
            from_c.as_ptr(),
            libc::AT_FDCWD,
            to_c.as_ptr(),
            libc::RENAME_NOREPLACE,
        )
    };
    if rc == 0 {
        return Ok(());
    }
    let err = std::io::Error::last_os_error();
    if err.raw_os_error() == Some(libc::EEXIST) {
        return Err(format!("already exists: {}", to.display()));
    }
    Err(format!(
        "rename {} -> {}: {err}",
        from.display(),
        to.display()
    ))
}

#[cfg(all(unix, not(any(target_os = "macos", target_os = "linux"))))]
fn rename_no_replace(_from: &Path, _to: &Path) -> Result<(), String> {
    Err("atomic no-replace rename is unsupported on this platform".to_string())
}

#[cfg(windows)]
fn rename_no_replace(from: &Path, to: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH};

    let from_w: Vec<u16> = from
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let to_w: Vec<u16> = to
        .as_os_str()
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let moved = unsafe { MoveFileExW(from_w.as_ptr(), to_w.as_ptr(), MOVEFILE_WRITE_THROUGH) };
    if moved != 0 {
        return Ok(());
    }
    let err = std::io::Error::last_os_error();
    if err.kind() == std::io::ErrorKind::AlreadyExists {
        return Err(format!("already exists: {}", to.display()));
    }
    Err(format!(
        "rename {} -> {}: {err}",
        from.display(),
        to.display()
    ))
}

pub fn trash(path: &Path) -> Result<(), String> {
    if std::fs::symlink_metadata(path).is_err() {
        return Err(format!("no such file or directory: {}", path.display()));
    }
    trash::delete(path).map_err(|e| format!("trash {}: {e}", path.display()))
}

pub struct WatchHandle {
    watcher: Option<RecommendedWatcher>,
    stop: Arc<Mutex<bool>>,
    join: Option<thread::JoinHandle<()>>,
}

impl WatchHandle {
    pub fn stop(mut self) {
        self.shutdown();
    }

    fn shutdown(&mut self) {
        *self.stop.lock().unwrap() = true;
        drop(self.watcher.take());
        if let Some(join) = self.join.take() {
            let _ = join.join();
        }
    }
}

impl Drop for WatchHandle {
    fn drop(&mut self) {
        if self.join.is_some() {
            self.shutdown();
        }
    }
}

fn path_is_ignored(path: &Path, root: &Path, rules: &mut IgnoreRules) -> bool {
    let comparable = canonical_watch_path(path);
    let comparable_root = canonical_watch_path(root);
    let Ok(rel) = comparable.strip_prefix(&comparable_root) else {
        return false;
    };
    if is_git_checkpoint_path(rel) {
        return false;
    }
    let mut dir = comparable_root.clone();
    let mut components = rel.components().peekable();
    while let Some(component) = components.next() {
        dir.push(component);
        let is_last = components.peek().is_none();
        if (!is_last || dir.is_dir()) && rules.hides_dir(&dir) {
            return true;
        }
    }
    false
}

fn is_git_checkpoint_path(relative: &Path) -> bool {
    let parts = relative
        .components()
        .filter_map(|component| component.as_os_str().to_str())
        .collect::<Vec<_>>();
    parts.first() == Some(&".git")
        && (parts.get(1) == Some(&"HEAD")
            || parts.get(1) == Some(&"packed-refs")
            || parts.get(1) == Some(&"refs"))
}

fn canonical_watch_path(path: &Path) -> PathBuf {
    let mut existing = path;
    let mut suffix = Vec::new();
    loop {
        if let Ok(mut canonical) = std::fs::canonicalize(existing) {
            for component in suffix.iter().rev() {
                canonical.push(component);
            }
            return canonical;
        }
        let (Some(parent), Some(name)) = (existing.parent(), existing.file_name()) else {
            return path.to_path_buf();
        };
        suffix.push(name.to_os_string());
        existing = parent;
    }
}

pub fn watch(root: &str, sink: ChangeSink) -> Result<WatchHandle, String> {
    watch_inner(root, sink, true)
}

pub(crate) fn watch_unfiltered(root: &str, sink: ChangeSink) -> Result<WatchHandle, String> {
    watch_inner(root, sink, false)
}

fn watch_inner(root: &str, sink: ChangeSink, filter_ignored: bool) -> Result<WatchHandle, String> {
    let (tx, rx) = channel::<notify::Result<notify::Event>>();
    let mut watcher = notify::recommended_watcher(tx).map_err(|e| format!("watcher init: {e}"))?;
    watcher
        .watch(Path::new(root), RecursiveMode::Recursive)
        .map_err(|e| format!("watch {root}: {e}"))?;

    let stop = Arc::new(Mutex::new(false));
    let stop_thread = stop.clone();
    let root_path = std::fs::canonicalize(root).unwrap_or_else(|_| PathBuf::from(root));

    let join = thread::spawn(move || {
        let mut rules = IgnoreRules::for_path(&root_path);
        let mut pending: HashSet<String> = HashSet::new();
        loop {
            if *stop_thread.lock().unwrap() {
                break;
            }
            match rx.recv_timeout(Duration::from_millis(DEBOUNCE_MS)) {
                Ok(res) => {
                    let filter = filter_ignored.then_some(&mut rules);
                    collect_paths(res, &mut pending, &root_path, filter);
                    let filter = filter_ignored.then_some(&mut rules);
                    drain_ready(&rx, &mut pending, &root_path, filter);
                    if !pending.is_empty() {
                        let paths: Vec<String> = pending.drain().collect();
                        sink(paths);
                    }
                }
                Err(RecvTimeoutError::Timeout) => {
                    continue;
                }
                Err(RecvTimeoutError::Disconnected) => break,
            }
        }
    });

    Ok(WatchHandle {
        watcher: Some(watcher),
        stop,
        join: Some(join),
    })
}

fn drain_ready(
    rx: &std::sync::mpsc::Receiver<notify::Result<notify::Event>>,
    pending: &mut HashSet<String>,
    root: &Path,
    mut filter: Option<&mut IgnoreRules>,
) {
    while let Ok(res) = rx.try_recv() {
        collect_paths(res, pending, root, filter.as_deref_mut());
    }
}

fn collect_paths(
    res: notify::Result<notify::Event>,
    pending: &mut HashSet<String>,
    root: &Path,
    mut filter: Option<&mut IgnoreRules>,
) {
    let event = match res {
        Ok(e) => e,
        Err(_) => return,
    };
    for path in event.paths {
        if let Some(rules) = filter.as_deref_mut() {
            let mut ignored = path_is_ignored(&path, root, rules);
            if changes_repository_rules(&path, root)
                || (!ignored && path.file_name().is_some_and(|name| name == ".gitignore"))
            {
                rules.forget_cached();
                ignored = path_is_ignored(&path, root, rules);
            }
            if ignored {
                continue;
            }
        }
        pending.insert(path.to_string_lossy().to_string());
        if let Some(parent) = path.parent() {
            let hidden = match filter.as_deref_mut() {
                Some(rules) => path_is_ignored(parent, root, rules),
                None => false,
            };
            if !hidden {
                pending.insert(parent.to_string_lossy().to_string());
            }
        }
    }
}

fn changes_repository_rules(path: &Path, root: &Path) -> bool {
    let git_dir = if path.ends_with(".git/info/exclude") {
        path.parent().and_then(Path::parent)
    } else if path.file_name().is_some_and(|name| name == ".git") {
        Some(path)
    } else {
        None
    };
    git_dir
        .and_then(Path::parent)
        .is_some_and(|dir| canonical_watch_path(dir) == canonical_watch_path(root))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn watcher_keeps_commit_metadata_but_still_ignores_other_git_files() {
        let root = temp_dir("git-watch-filter");
        std::fs::create_dir_all(root.join(".git/refs/heads")).unwrap();
        for relative in [".git/HEAD", ".git/packed-refs", ".git/refs/heads/main"] {
            let path = root.join(relative);
            if let Some(parent) = path.parent() {
                std::fs::create_dir_all(parent).unwrap();
            }
            std::fs::write(&path, b"commit").unwrap();
            assert!(
                !path_is_ignored(&path, &root, &mut IgnoreRules::for_path(&root)),
                "{relative} should be observed"
            );
        }
        let config = root.join(".git/config");
        std::fs::write(&config, b"config").unwrap();
        assert!(path_is_ignored(
            &config,
            &root,
            &mut IgnoreRules::for_path(&root)
        ));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn watcher_follows_the_repository_gitignore_for_directories() {
        let root = std::fs::canonicalize(temp_dir("gitignore-watch-filter")).unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::write(root.join(".gitignore"), "build/\n*.log\n").unwrap();
        for dir in ["build/out", "target/src", "pkg/build"] {
            std::fs::create_dir_all(root.join(dir)).unwrap();
        }
        std::fs::write(root.join("debug.log"), b"log").unwrap();
        let mut rules = IgnoreRules::for_path(&root);

        assert!(path_is_ignored(
            &root.join("build/out/a.o"),
            &root,
            &mut rules
        ));
        assert!(path_is_ignored(&root.join("pkg/build"), &root, &mut rules));
        assert!(!path_is_ignored(
            &root.join("target/src/main.rs"),
            &root,
            &mut rules
        ));
        assert!(!path_is_ignored(&root.join("debug.log"), &root, &mut rules));

        std::fs::write(root.join(".gitignore"), "target/\n").unwrap();
        rules.forget_cached();
        assert!(path_is_ignored(
            &root.join("target/src/main.rs"),
            &root,
            &mut rules
        ));
        assert!(!path_is_ignored(
            &root.join("build/out/a.o"),
            &root,
            &mut rules
        ));
        let _ = std::fs::remove_dir_all(root);
    }

    fn event_for(path: &Path) -> notify::Result<notify::Event> {
        Ok(notify::Event::new(notify::EventKind::Any).add_path(path.to_path_buf()))
    }

    #[test]
    fn a_parent_repository_that_ignores_the_project_does_not_hide_its_children() {
        let home = std::fs::canonicalize(temp_dir("parent-repo")).unwrap();
        std::fs::create_dir_all(home.join(".git")).unwrap();
        std::fs::write(home.join(".gitignore"), "*\n").unwrap();
        let project = home.join("scratch/proj");
        for dir in ["src", "node_modules"] {
            std::fs::create_dir_all(project.join(dir)).unwrap();
        }
        let mut rules = IgnoreRules::for_path(&project);

        assert!(!path_is_ignored(
            &project.join("src/main.rs"),
            &project,
            &mut rules
        ));
        assert!(path_is_ignored(
            &project.join("node_modules/pkg"),
            &project,
            &mut rules
        ));
        let mut pending = HashSet::new();
        collect_paths(
            event_for(&project.join("src/main.rs")),
            &mut pending,
            &project,
            Some(&mut rules),
        );
        assert!(pending.contains(&project.join("src/main.rs").to_string_lossy().to_string()));
        let _ = std::fs::remove_dir_all(home);
    }

    #[test]
    fn global_excludes_are_anchored_to_the_repository_and_reload() {
        let root = std::fs::canonicalize(temp_dir("global-excludes")).unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        for dir in ["vendor", "other"] {
            std::fs::create_dir_all(root.join(dir)).unwrap();
        }
        let excludes = root.join(".git/test-global-excludes");
        std::fs::write(&excludes, "/vendor/\n").unwrap();
        let source = excludes.clone();
        let mut rules =
            IgnoreRules::with_global_excludes(&root, Box::new(move || Some(source.clone())));

        assert!(rules.hides_dir(&root.join("vendor")));
        assert!(!rules.hides_dir(&root.join("other")));

        std::fs::write(&excludes, "/other/\n").unwrap();
        rules.forget_cached();
        assert!(!rules.hides_dir(&root.join("vendor")));
        assert!(rules.hides_dir(&root.join("other")));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn git_init_inside_the_watched_folder_switches_to_its_gitignore() {
        let root = std::fs::canonicalize(temp_dir("git-init")).unwrap();
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::write(root.join(".gitignore"), "src/\n").unwrap();
        let mut rules = IgnoreRules::for_path(&root);
        assert!(!path_is_ignored(&root.join("src/a.rs"), &root, &mut rules));

        std::fs::create_dir_all(root.join(".git")).unwrap();
        let mut pending = HashSet::new();
        collect_paths(
            event_for(&root.join(".git")),
            &mut pending,
            &root,
            Some(&mut rules),
        );

        assert!(path_is_ignored(&root.join("src/a.rs"), &root, &mut rules));
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn a_gitignore_written_inside_an_ignored_tree_keeps_the_cached_rules() {
        let root = std::fs::canonicalize(temp_dir("ignored-gitignore")).unwrap();
        std::fs::create_dir_all(root.join(".git")).unwrap();
        std::fs::create_dir_all(root.join("node_modules/pkg")).unwrap();
        std::fs::write(root.join(".gitignore"), "node_modules/\n").unwrap();
        let mut rules = IgnoreRules::for_path(&root);
        assert!(rules.hides_dir(&root.join("node_modules")));

        std::fs::write(root.join(".gitignore"), "").unwrap();
        let nested = root.join("node_modules/pkg/.gitignore");
        std::fs::write(&nested, "dist/\n").unwrap();
        let mut pending = HashSet::new();
        collect_paths(event_for(&nested), &mut pending, &root, Some(&mut rules));

        assert!(pending.is_empty(), "{pending:?}");
        let _ = std::fs::remove_dir_all(root);
    }

    #[cfg(unix)]
    #[test]
    fn config_writes_still_fail_when_file_security_cannot_be_read() {
        use std::os::unix::fs::PermissionsExt;

        if unsafe { libc::geteuid() } == 0 {
            return;
        }
        let dir = temp_dir("required-security");
        let target = dir.join("config.json");
        std::fs::write(&target, b"original").unwrap();
        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o200)).unwrap();

        assert!(atomic_write_bytes(&target, b"new", Some(&target)).is_err());

        std::fs::set_permissions(&target, std::fs::Permissions::from_mode(0o600)).unwrap();
        assert_eq!(std::fs::read(&target).unwrap(), b"original");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[cfg(unix)]
    #[test]
    fn linux_reveal_opens_parent_for_directory_and_dangling_symlinks() {
        let root = temp_dir("linux-reveal");
        std::fs::create_dir_all(root.join("directory")).unwrap();
        let link = root.join("link");
        std::os::unix::fs::symlink(root.join("directory"), &link).unwrap();
        assert_eq!(linux_reveal_directory(&link).unwrap(), root);
        std::fs::remove_dir(root.join("directory")).unwrap();
        assert_eq!(linux_reveal_directory(&link).unwrap(), root);
        assert_eq!(linux_reveal_directory(&root).unwrap(), root);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn no_replace_preserves_dangling_symlink_and_source() {
        let root = temp_dir("rename-dangling");
        let from = root.join("source");
        let to = root.join("occupied");
        std::fs::write(&from, "keep").unwrap();
        std::os::unix::fs::symlink(root.join("missing"), &to).unwrap();
        assert!(rename_no_replace(&from, &to).is_err());
        assert_eq!(std::fs::read_to_string(&from).unwrap(), "keep");
        assert!(std::fs::symlink_metadata(&to)
            .unwrap()
            .file_type()
            .is_symlink());
        std::fs::remove_file(&to).unwrap();
        rename_no_replace(&from, &to).unwrap();
        assert_eq!(std::fs::read_to_string(&to).unwrap(), "keep");
        std::fs::remove_dir_all(root).unwrap();
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "kodade-fs-unit-{tag}-{}-{}",
            std::process::id(),
            WRITE_TMP_SEQ.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn exclusive_temps_never_reopen_or_truncate_an_existing_temp() {
        let dir = temp_dir("exclusive-temp");
        let (mut first, first_path) = create_temp_excl(&dir, "kodade.json.tmp").unwrap();
        first.write_all(b"decoy").unwrap();
        drop(first);

        let (_second, second_path) = create_temp_excl(&dir, "kodade.json.tmp").unwrap();

        assert_ne!(first_path, second_path);
        assert_eq!(std::fs::read(&first_path).unwrap(), b"decoy");
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn partial_replace_failure_restores_the_original_from_its_backup() {
        let dir = temp_dir("replace-recovery");
        let target = dir.join("document.json");
        let backup = dir.join("document.backup");
        let replacement = dir.join("document.tmp");
        std::fs::write(&backup, b"original").unwrap();
        std::fs::write(&replacement, b"replacement").unwrap();
        let error = std::io::Error::from_raw_os_error(ERROR_UNABLE_TO_MOVE_REPLACEMENT_2);

        let result = recover_replace_failure(Some(&backup), &target, error, |from, to| {
            std::fs::rename(from, to)
        });

        assert_eq!(result.unwrap_err().raw_os_error(), Some(1177));
        assert_eq!(std::fs::read(&target).unwrap(), b"original");
        assert_eq!(std::fs::read(&replacement).unwrap(), b"replacement");
        assert!(!backup.exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn unable_to_rename_replacement_does_not_attempt_backup_restore() {
        let dir = temp_dir("replace-retained-names");
        let target = dir.join("document.json");
        let backup = dir.join("document.backup");
        std::fs::write(&target, b"original").unwrap();
        let mut restore_called = false;

        let result = recover_replace_failure(
            Some(&backup),
            &target,
            std::io::Error::from_raw_os_error(ERROR_UNABLE_TO_MOVE_REPLACEMENT),
            |_, _| {
                restore_called = true;
                Ok(())
            },
        );

        assert_eq!(result.unwrap_err().raw_os_error(), Some(1176));
        assert!(!restore_called);
        assert_eq!(std::fs::read(&target).unwrap(), b"original");
        assert!(!backup.exists());
        let _ = std::fs::remove_dir_all(dir);
    }

    #[test]
    fn non_partial_replace_failure_does_not_move_the_backup() {
        let dir = temp_dir("replace-no-recovery");
        let target = dir.join("document.json");
        let backup = dir.join("document.backup");
        std::fs::write(&target, b"original").unwrap();
        std::fs::write(&backup, b"backup").unwrap();
        let mut restore_called = false;

        let result = recover_replace_failure(
            Some(&backup),
            &target,
            std::io::Error::from_raw_os_error(1175),
            |_, _| {
                restore_called = true;
                Ok(())
            },
        );

        assert_eq!(result.unwrap_err().raw_os_error(), Some(1175));
        assert!(!restore_called);
        assert_eq!(std::fs::read(&target).unwrap(), b"original");
        assert_eq!(std::fs::read(&backup).unwrap(), b"backup");
        let _ = std::fs::remove_dir_all(dir);
    }
}
