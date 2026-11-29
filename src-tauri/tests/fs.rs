use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use kodade_lib::document::MAX_IMAGE_BYTES;
use kodade_lib::fs::{
    create_dir, create_file, list_dir, read_file, rename, watch, write_file, ChangeSink, FileRead,
    MAX_FILE_BYTES,
};

fn temp_dir(tag: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("kodade-fs-test-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn list_dir_sorts_dirs_first_then_names_and_skips_ignored() {
    let dir = temp_dir("list");
    std::fs::create_dir(dir.join("src")).unwrap();
    std::fs::create_dir(dir.join("node_modules")).unwrap();
    std::fs::create_dir(dir.join(".git")).unwrap();
    std::fs::write(dir.join(".gitignore"), b"node_modules/\n").unwrap();
    std::fs::write(dir.join("README.md"), b"hi").unwrap();
    std::fs::write(dir.join("app.ts"), b"x").unwrap();

    let entries = list_dir(dir.to_str().unwrap()).expect("list ok");
    let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(names, vec!["src", ".gitignore", "app.ts", "README.md"]);
    assert!(entries[0].is_dir);
    assert!(!entries[1].is_dir);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn list_dir_in_a_repository_hides_only_what_git_ignores() {
    let dir = temp_dir("list-gitignore");
    for name in [".git", "build", "target", ".venv", "Pods", "pkg"] {
        std::fs::create_dir(dir.join(name)).unwrap();
    }
    std::fs::create_dir(dir.join("pkg/generated")).unwrap();
    std::fs::create_dir(dir.join("pkg/keep")).unwrap();
    std::fs::write(dir.join(".gitignore"), b"target/\n.venv/\nPods/\n").unwrap();
    std::fs::write(dir.join("pkg/.gitignore"), b"generated/\n").unwrap();
    std::fs::write(dir.join("notes.log"), b"x").unwrap();

    let names = |path: &std::path::Path| -> Vec<String> {
        list_dir(path.to_str().unwrap())
            .expect("list ok")
            .into_iter()
            .map(|e| e.name)
            .collect()
    };
    assert_eq!(names(&dir), vec!["build", "pkg", ".gitignore", "notes.log"]);
    assert_eq!(names(&dir.join("pkg")), vec!["keep", ".gitignore"]);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn list_dir_outside_a_repository_hides_the_default_heavy_dirs() {
    let dir = temp_dir("list-unversioned");
    for name in ["build", "dist", "target", "node_modules", "src"] {
        std::fs::create_dir(dir.join(name)).unwrap();
    }

    let entries = list_dir(dir.to_str().unwrap()).expect("list ok");
    let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(names, vec!["src"]);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn list_dir_missing_path_errors() {
    assert!(list_dir("/no/such/kodade/path/xyz").is_err());
}

#[test]
fn read_file_returns_text_for_small_utf8() {
    let dir = temp_dir("read-text");
    let path = dir.join("hello.txt");
    std::fs::write(&path, b"hello kodade").unwrap();

    match read_file(path.to_str().unwrap()).expect("read ok") {
        FileRead::Text { content } => assert_eq!(content, "hello kodade"),
        other => panic!("expected Text, got {other:?}"),
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn read_file_flags_too_large() {
    let dir = temp_dir("read-large");
    let path = dir.join("big.bin");
    let data = vec![b'a'; (MAX_FILE_BYTES + 1) as usize];
    std::fs::write(&path, &data).unwrap();

    match read_file(path.to_str().unwrap()).expect("read ok") {
        FileRead::TooLarge { bytes } => assert_eq!(bytes, MAX_FILE_BYTES + 1),
        other => panic!("expected TooLarge, got {other:?}"),
    }
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn read_file_flags_binary_on_null_byte() {
    let dir = temp_dir("read-binary");
    let path = dir.join("data.bin");
    std::fs::write(&path, [0x89u8, 0x00, 0x50, 0x4e]).unwrap();

    assert_eq!(
        read_file(path.to_str().unwrap()).expect("read ok"),
        FileRead::Binary { bytes: 4 }
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn read_file_uses_the_larger_image_viewer_cap() {
    let dir = temp_dir("read-image");
    let path = dir.join("diagram.png");
    let file = std::fs::File::create(&path).unwrap();

    file.set_len(MAX_FILE_BYTES + 1).unwrap();
    assert_eq!(
        read_file(path.to_str().unwrap()).expect("viewer-sized image is readable"),
        FileRead::Binary {
            bytes: MAX_FILE_BYTES + 1
        }
    );

    file.set_len(MAX_IMAGE_BYTES + 1).unwrap();
    assert_eq!(
        read_file(path.to_str().unwrap()).expect("oversized image is reported"),
        FileRead::TooLarge {
            bytes: MAX_IMAGE_BYTES + 1
        }
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn write_file_creates_and_overwrites_atomically() {
    let dir = temp_dir("write");
    let path = dir.join("note.txt");

    write_file(path.to_str().unwrap(), "first").expect("create ok");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "first");

    write_file(path.to_str().unwrap(), "second-longer").expect("overwrite ok");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "second-longer");

    let leftovers: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().to_string())
        .filter(|n| n.starts_with(".kodade.tmp"))
        .collect();
    assert!(leftovers.is_empty(), "lingering temp files: {leftovers:?}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn write_file_replaces_the_same_existing_path_repeatedly() {
    let dir = temp_dir("write-repeated");
    let path = dir.join("note.txt");

    for index in 0..16 {
        let contents = format!("save {index}: {}", "x".repeat(index * 17));
        write_file(path.to_str().unwrap(), &contents).expect("every replacement succeeds");
        assert_eq!(std::fs::read_to_string(&path).unwrap(), contents);
    }

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn write_file_missing_directory_errors() {
    let err = write_file("/no/such/kodade/dir/file.txt", "x").unwrap_err();
    assert!(
        err.contains("directory does not exist"),
        "expected missing-dir error, got: {err}"
    );
}

#[cfg(unix)]
#[test]
fn write_file_readonly_errors_and_keeps_original() {
    use std::os::unix::fs::PermissionsExt;

    let dir = temp_dir("write-ro");
    let path = dir.join("locked.txt");
    write_file(path.to_str().unwrap(), "precious").expect("seed ok");

    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o444)).unwrap();
    let err = write_file(path.to_str().unwrap(), "clobbered").unwrap_err();
    assert!(
        err.contains("read-only"),
        "expected read-only error, got: {err}"
    );

    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "precious");

    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn write_file_preserves_permissions() {
    use std::os::unix::fs::PermissionsExt;

    let dir = temp_dir("write-perms");
    let path = dir.join("run.sh");
    write_file(path.to_str().unwrap(), "#!/bin/sh\necho hi\n").expect("seed ok");

    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
    write_file(path.to_str().unwrap(), "#!/bin/sh\necho bye\n").expect("overwrite ok");

    let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o755, "exec bits must survive an atomic save");
    assert_eq!(
        std::fs::read_to_string(&path).unwrap(),
        "#!/bin/sh\necho bye\n"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn list_dir_ignores_a_parent_repository_that_ignores_the_project() {
    let home = temp_dir("list-parent-repo");
    std::fs::create_dir(home.join(".git")).unwrap();
    std::fs::write(home.join(".gitignore"), b"*\n").unwrap();
    let project = home.join("scratch/proj");
    for name in ["src", "node_modules"] {
        std::fs::create_dir_all(project.join(name)).unwrap();
    }

    let entries = list_dir(project.to_str().unwrap()).expect("list ok");
    let names: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(names, vec!["src"]);

    let _ = std::fs::remove_dir_all(&home);
}

#[cfg(unix)]
#[test]
fn write_file_saves_when_file_security_cannot_be_read() {
    use std::os::unix::fs::PermissionsExt;

    if std::process::Command::new("id")
        .arg("-u")
        .output()
        .is_ok_and(|out| out.stdout.starts_with(b"0\n"))
    {
        return;
    }
    let dir = temp_dir("write-unreadable-security");
    let path = dir.join("drop.txt");
    std::fs::write(&path, b"old").unwrap();
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o200)).unwrap();

    write_file(path.to_str().unwrap(), "new").expect("save must not fail on security copy");

    let mode = std::fs::metadata(&path).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode, 0o200);
    std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).unwrap();
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "new");

    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn write_file_over_a_fifo_does_not_block() {
    let dir = temp_dir("write-fifo");
    let path = dir.join("pipe");
    let made = std::process::Command::new("mkfifo")
        .arg(&path)
        .status()
        .unwrap();
    assert!(made.success());

    let (tx, rx) = channel();
    let target = path.to_str().unwrap().to_string();
    std::thread::spawn(move || {
        let _ = tx.send(write_file(&target, "saved"));
    });

    let result = rx
        .recv_timeout(Duration::from_secs(5))
        .expect("save over a FIFO must not hang");
    result.expect("save ok");
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "saved");

    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
const TEST_XATTR: &str = if cfg!(target_os = "macos") {
    "com.kodade.test-tag"
} else {
    "user.kodade.test-tag"
};

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn set_test_xattr(path: &std::path::Path, value: &[u8]) {
    use std::os::unix::ffi::OsStrExt;
    let c_path = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
    let c_name = std::ffi::CString::new(TEST_XATTR).unwrap();
    #[cfg(target_os = "macos")]
    let rc = unsafe {
        libc::setxattr(
            c_path.as_ptr(),
            c_name.as_ptr(),
            value.as_ptr().cast(),
            value.len(),
            0,
            0,
        )
    };
    #[cfg(target_os = "linux")]
    let rc = unsafe {
        libc::setxattr(
            c_path.as_ptr(),
            c_name.as_ptr(),
            value.as_ptr().cast(),
            value.len(),
            0,
        )
    };
    assert_eq!(rc, 0, "setxattr: {}", std::io::Error::last_os_error());
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn get_test_xattr(path: &std::path::Path) -> Option<Vec<u8>> {
    use std::os::unix::ffi::OsStrExt;
    let c_path = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
    let c_name = std::ffi::CString::new(TEST_XATTR).unwrap();
    let mut buf = vec![0u8; 256];
    #[cfg(target_os = "macos")]
    let n = unsafe {
        libc::getxattr(
            c_path.as_ptr(),
            c_name.as_ptr(),
            buf.as_mut_ptr().cast(),
            buf.len(),
            0,
            0,
        )
    };
    #[cfg(target_os = "linux")]
    let n = unsafe {
        libc::getxattr(
            c_path.as_ptr(),
            c_name.as_ptr(),
            buf.as_mut_ptr().cast(),
            buf.len(),
        )
    };
    if n < 0 {
        return None;
    }
    buf.truncate(n as usize);
    Some(buf)
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
#[test]
fn write_file_preserves_extended_attributes() {
    let dir = temp_dir("write-xattr");
    let path = dir.join("tagged.txt");
    write_file(path.to_str().unwrap(), "first").expect("seed ok");
    set_test_xattr(&path, b"red");

    write_file(path.to_str().unwrap(), "second").expect("overwrite ok");

    assert_eq!(std::fs::read_to_string(&path).unwrap(), "second");
    assert_eq!(
        get_test_xattr(&path).as_deref(),
        Some(&b"red"[..]),
        "extended attributes must survive an atomic save"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn write_file_follows_symlink_to_referent_and_keeps_link() {
    use std::os::unix::fs::symlink;

    let dir = temp_dir("write-symlink");
    let real = dir.join("real.txt");
    let link = dir.join("link.txt");
    std::fs::write(&real, "original").unwrap();
    symlink(&real, &link).unwrap();

    write_file(link.to_str().unwrap(), "via link").expect("write through link ok");
    assert_eq!(std::fs::read_to_string(&real).unwrap(), "via link");

    let meta = std::fs::symlink_metadata(&link).unwrap();
    assert!(
        meta.file_type().is_symlink(),
        "the symlink must remain a symlink after saving through it"
    );
    assert_eq!(std::fs::read_link(&link).unwrap(), real);

    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(unix)]
#[test]
fn write_file_precreated_temp_path_does_not_clobber() {
    let dir = temp_dir("write-excl");
    let target = dir.join("doc.txt");
    std::fs::write(&target, "before").unwrap();

    let pid = std::process::id();
    let mut decoys = Vec::new();
    for seq in 0..8u64 {
        let decoy = dir.join(format!(".kodade.tmp.{pid}.{seq}"));
        std::fs::write(&decoy, "DECOY").unwrap();
        decoys.push(decoy);
    }

    write_file(target.to_str().unwrap(), "after").expect("save skips decoys");
    assert_eq!(std::fs::read_to_string(&target).unwrap(), "after");

    let survivors = decoys
        .iter()
        .filter(|d| d.exists())
        .filter(|d| std::fs::read_to_string(d).unwrap() == "DECOY")
        .count();
    assert!(
        survivors >= decoys.len() - 1,
        "O_EXCL must not truncate precreated temp-path files"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn create_file_makes_an_empty_file_and_rejects_a_collision() {
    let dir = temp_dir("create-file");
    let path = dir.join("new.txt");

    create_file(&path).expect("create ok");
    assert!(path.is_file());
    assert_eq!(std::fs::read_to_string(&path).unwrap(), "");

    let err = create_file(&path).unwrap_err();
    assert!(err.contains("already exists"), "got: {err}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn create_dir_makes_a_directory_and_rejects_a_collision() {
    let dir = temp_dir("create-dir");
    let path = dir.join("sub");

    create_dir(&path).expect("create ok");
    assert!(path.is_dir());

    let err = create_dir(&path).unwrap_err();
    assert!(err.contains("already exists"), "got: {err}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn rename_moves_and_refuses_to_overwrite() {
    let dir = temp_dir("rename");
    let from = dir.join("old.txt");
    let to = dir.join("renamed.txt");
    std::fs::write(&from, b"body").unwrap();

    rename(&from, &to).expect("rename ok");
    assert!(!from.exists());
    assert_eq!(std::fs::read_to_string(&to).unwrap(), "body");

    let other = dir.join("other.txt");
    std::fs::write(&other, b"keep").unwrap();
    let err = rename(&to, &other).unwrap_err();
    assert!(err.contains("already exists"), "got: {err}");
    assert_eq!(std::fs::read_to_string(&other).unwrap(), "keep");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn rename_refuses_a_collision_race_free() {
    let dir = temp_dir("rename-collision");
    let from = dir.join("src.txt");
    let to = dir.join("dst.txt");
    std::fs::write(&from, b"src").unwrap();
    std::fs::write(&to, b"keep").unwrap();

    let err = rename(&from, &to).unwrap_err();
    assert!(err.contains("already exists"), "got: {err}");
    assert_eq!(std::fs::read_to_string(&from).unwrap(), "src");
    assert_eq!(std::fs::read_to_string(&to).unwrap(), "keep");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn rename_case_only_succeeds_on_case_insensitive_volume() {
    let dir = temp_dir("rename-case");
    let from = dir.join("Foo.txt");
    let to = dir.join("foo.txt");
    std::fs::write(&from, b"body").unwrap();

    rename(&from, &to).expect("case-only rename must succeed");
    assert_eq!(std::fs::read_to_string(&to).unwrap(), "body");
    let names: Vec<String> = std::fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.file_name().to_string_lossy().to_string())
        .collect();
    assert!(names.contains(&"foo.txt".to_string()), "got: {names:?}");
    assert!(
        !names.contains(&"Foo.txt".to_string()),
        "old-case name lingered: {names:?}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[cfg(windows)]
#[test]
fn rename_unicode_case_only_succeeds_on_windows() {
    let dir = temp_dir("rename-unicode-case");
    let from = dir.join("CAFÉ.txt");
    let to = dir.join("café.txt");
    std::fs::write(&from, "content").unwrap();

    rename(&from, &to).expect("Windows ordinal case-only rename must succeed");

    assert_eq!(std::fs::read_to_string(&to).unwrap(), "content");
    let names: Vec<String> = std::fs::read_dir(&dir)
        .unwrap()
        .filter_map(|entry| entry.ok())
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .collect();
    assert!(names.contains(&"café.txt".to_string()), "got: {names:?}");
    assert!(
        !names.contains(&"CAFÉ.txt".to_string()),
        "old-case name lingered: {names:?}"
    );
    let _ = std::fs::remove_dir_all(dir);
}

#[cfg(unix)]
#[test]
fn rename_operates_on_a_dangling_symlink() {
    use std::os::unix::fs::symlink;
    let dir = temp_dir("rename-dangling");
    let link = dir.join("dead.link");
    let renamed = dir.join("moved.link");
    symlink(dir.join("nonexistent-target"), &link).unwrap();
    assert!(!link.exists(), "precondition: the link must be dangling");

    rename(&link, &renamed).expect("a dangling symlink must be renamable");
    assert!(std::fs::symlink_metadata(&renamed)
        .unwrap()
        .file_type()
        .is_symlink());
    assert!(std::fs::symlink_metadata(&link).is_err());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
#[ignore = "requires an OS trash backend (Finder/XDG); run with --ignored locally"]
fn trash_moves_a_file_off_disk() {
    use kodade_lib::fs::trash;
    let dir = temp_dir("trash");
    let path = dir.join("doomed.txt");
    std::fs::write(&path, b"bye").unwrap();

    trash(&path).expect("trash ok");
    assert!(
        !path.exists(),
        "trashed file must be gone from its original path"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn trash_missing_path_errors() {
    use kodade_lib::fs::trash;
    let err = trash(std::path::Path::new("/no/such/kodade/doomed.xyz")).unwrap_err();
    assert!(err.contains("no such file"), "got: {err}");
}

#[cfg(unix)]
#[test]
#[ignore = "requires an OS trash backend (Finder/XDG); run with --ignored locally"]
fn trash_operates_on_a_dangling_symlink() {
    use kodade_lib::fs::trash;
    use std::os::unix::fs::symlink;
    let dir = temp_dir("trash-dangling");
    let link = dir.join("dead.link");
    symlink(dir.join("nonexistent-target"), &link).unwrap();
    assert!(!link.exists(), "precondition: the link must be dangling");

    trash(&link).expect("a dangling symlink must be trashable");
    assert!(
        std::fs::symlink_metadata(&link).is_err(),
        "trashed link must be gone"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

type TestChangeSink = (ChangeSink, Receiver<Vec<String>>, Arc<Mutex<Vec<String>>>);

fn change_sink() -> TestChangeSink {
    let all = Arc::new(Mutex::new(Vec::<String>::new()));
    let all_sink = all.clone();
    let (tx, rx): (Sender<Vec<String>>, Receiver<Vec<String>>) = channel();
    let sink: ChangeSink = Arc::new(move |paths: Vec<String>| {
        all_sink.lock().unwrap().extend(paths.clone());
        let _ = tx.send(paths);
    });
    (sink, rx, all)
}

fn wait_for_change(
    rx: &Receiver<Vec<String>>,
    all: &Arc<Mutex<Vec<String>>>,
    needle: &str,
) -> bool {
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        if all.lock().unwrap().iter().any(|p| p.contains(needle)) {
            return true;
        }
        if std::time::Instant::now() >= deadline {
            return false;
        }
        let _ = rx.recv_timeout(Duration::from_millis(200));
    }
}

#[test]
fn watcher_emits_on_create_change_and_delete() {
    let dir = temp_dir("watch");
    let (sink, rx, all) = change_sink();
    let handle = watch(dir.to_str().unwrap(), sink).expect("watch starts");

    std::thread::sleep(Duration::from_millis(200));

    let path = dir.join("created.txt");
    std::fs::write(&path, b"one").unwrap();
    assert!(
        wait_for_change(&rx, &all, "created.txt"),
        "create should emit a change"
    );

    all.lock().unwrap().clear();
    std::fs::write(&path, b"two-longer").unwrap();
    assert!(
        wait_for_change(&rx, &all, "created.txt"),
        "modify should emit a change"
    );

    all.lock().unwrap().clear();
    std::fs::remove_file(&path).unwrap();
    assert!(
        wait_for_change(&rx, &all, "created.txt"),
        "delete should emit a change"
    );

    handle.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn watcher_ignores_node_modules_churn() {
    let dir = temp_dir("watch-ignore");
    let ignored = dir.join("node_modules");
    std::fs::create_dir(&ignored).unwrap();

    let (sink, rx, all) = change_sink();
    let handle = watch(dir.to_str().unwrap(), sink).expect("watch starts");
    std::thread::sleep(Duration::from_millis(200));

    std::fs::write(ignored.join("junk.js"), b"noise").unwrap();
    std::fs::write(dir.join("real.ts"), b"code").unwrap();

    assert!(
        wait_for_change(&rx, &all, "real.ts"),
        "real change should surface"
    );
    assert!(
        !all.lock().unwrap().iter().any(|p| p.contains("junk.js")),
        "node_modules churn must be ignored"
    );

    handle.stop();
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn project_under_an_ancestor_named_build_still_gets_events() {
    let base = temp_dir("watch-ancestor");
    let root = base.join("build").join("myproj");
    std::fs::create_dir_all(&root).unwrap();

    let (sink, rx, all) = change_sink();
    let handle = watch(root.to_str().unwrap(), sink).expect("watch starts");
    std::thread::sleep(Duration::from_millis(200));

    std::fs::write(root.join("main.rs"), b"fn main() {}").unwrap();
    assert!(
        wait_for_change(&rx, &all, "main.rs"),
        "events must flow for a project under an ancestor named 'build'"
    );

    handle.stop();
    let _ = std::fs::remove_dir_all(&base);
}

#[test]
fn dir_entry_serializes_camel_case_for_the_ipc_contract() {
    let dir = temp_dir("serde-contract");
    std::fs::create_dir(dir.join("sub")).unwrap();
    let entries = list_dir(dir.to_str().unwrap()).unwrap();
    let json = serde_json::to_value(&entries[0]).unwrap();
    assert!(
        json.get("isDir").is_some(),
        "expected camelCase isDir, got: {json}"
    );
    assert!(json.get("is_dir").is_none());
    let _ = std::fs::remove_dir_all(&dir);
}
