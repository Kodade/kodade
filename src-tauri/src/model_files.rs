use std::fs::{self, File};
use std::io;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelocateOutcome {
    pub installed: bool,
    pub leftover_source: Option<String>,
}

impl RelocateOutcome {
    fn installed(installed: bool) -> Self {
        Self {
            installed,
            leftover_source: None,
        }
    }
}

pub fn relocate_model(
    from_root: &Path,
    to_root: &Path,
    file_name: &str,
    expected_sha256: &str,
) -> Result<RelocateOutcome, String> {
    let from = model_file(from_root, file_name)?;
    let to = model_file(to_root, file_name)?;
    let expected = expected_sha256.trim().to_ascii_lowercase();
    if verified_file(&to, &expected)? {
        return Ok(RelocateOutcome::installed(true));
    }
    if from == to || !regular_file(&from)? {
        return Ok(RelocateOutcome::installed(false));
    }
    fs::create_dir_all(to_root)
        .map_err(|e| format!("create model root {}: {e}", to_root.display()))?;
    let source_left = move_file(&from, &to, |a, b| fs::rename(a, b))?;
    let installed = verified_file(&to, &expected)?;
    Ok(RelocateOutcome {
        installed,
        leftover_source: (installed && source_left).then(|| from.display().to_string()),
    })
}

fn model_file(root: &Path, file_name: &str) -> Result<PathBuf, String> {
    if !root.is_absolute() || root.components().any(|c| c == Component::ParentDir) {
        return Err(format!(
            "model root must be an absolute path without traversal: {}",
            root.display()
        ));
    }
    let mut components = Path::new(file_name).components();
    match (components.next(), components.next()) {
        (Some(Component::Normal(name)), None) if name == file_name => Ok(root.join(name)),
        _ => Err(format!(
            "model file name must be a bare file name: {file_name}"
        )),
    }
}

fn regular_file(path: &Path) -> Result<bool, String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) => Ok(metadata.file_type().is_file()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(format!("inspect model {}: {error}", path.display())),
    }
}

fn verified_file(path: &Path, expected_sha256: &str) -> Result<bool, String> {
    if !regular_file(path)? {
        return Ok(false);
    }
    let mut file = File::open(path).map_err(|e| format!("open model {}: {e}", path.display()))?;
    let mut hasher = Sha256::new();
    io::copy(&mut file, &mut hasher).map_err(|e| format!("hash model {}: {e}", path.display()))?;
    Ok(hex(&hasher.finalize()) == expected_sha256)
}

fn move_file(
    from: &Path,
    to: &Path,
    rename: impl Fn(&Path, &Path) -> io::Result<()>,
) -> Result<bool, String> {
    let move_error =
        |error: io::Error| format!("move model {} to {}: {error}", from.display(), to.display());
    match rename(from, to) {
        Ok(()) => return Ok(false),
        Err(error) if error.kind() != io::ErrorKind::CrossesDevices => {
            return Err(move_error(error));
        }
        Err(_) => {}
    }
    let staging = to.with_extension("moving");
    if let Err(error) = fs::copy(from, &staging).and_then(|_| fs::rename(&staging, to)) {
        let _ = fs::remove_file(&staging);
        return Err(move_error(error));
    }
    Ok(fs::remove_file(from).is_err())
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::{move_file, relocate_model};
    use std::fs;
    use std::io;
    use std::path::Path;

    const ABC_SHA256: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    #[test]
    fn moves_a_verified_model_into_the_new_root() {
        let old = tempfile::tempdir().unwrap();
        let new = tempfile::tempdir().unwrap();
        let target = new.path().join("models");
        fs::write(old.path().join("ggml.bin"), b"abc").unwrap();

        assert!(
            relocate_model(old.path(), &target, "ggml.bin", ABC_SHA256)
                .unwrap()
                .installed
        );
        assert_eq!(fs::read(target.join("ggml.bin")).unwrap(), b"abc");
        assert!(!old.path().join("ggml.bin").exists());
    }

    #[test]
    fn keeps_a_model_already_verified_in_the_new_root() {
        let old = tempfile::tempdir().unwrap();
        let new = tempfile::tempdir().unwrap();
        fs::write(new.path().join("ggml.bin"), b"abc").unwrap();

        assert!(
            relocate_model(old.path(), new.path(), "ggml.bin", ABC_SHA256)
                .unwrap()
                .installed
        );
    }

    #[test]
    fn reports_missing_and_corrupt_models_as_not_installed() {
        let old = tempfile::tempdir().unwrap();
        let new = tempfile::tempdir().unwrap();
        assert!(
            !relocate_model(old.path(), new.path(), "ggml.bin", ABC_SHA256)
                .unwrap()
                .installed
        );

        fs::write(old.path().join("ggml.bin"), b"abd").unwrap();
        assert!(
            !relocate_model(old.path(), new.path(), "ggml.bin", ABC_SHA256)
                .unwrap()
                .installed
        );
    }

    #[test]
    fn rejects_paths_that_escape_the_roots() {
        let old = tempfile::tempdir().unwrap();
        let new = tempfile::tempdir().unwrap();
        assert!(relocate_model(old.path(), new.path(), "../ggml.bin", ABC_SHA256).is_err());
        assert!(relocate_model(old.path(), new.path(), "a/ggml.bin", ABC_SHA256).is_err());
        assert!(relocate_model(
            old.path(),
            std::path::Path::new("models"),
            "ggml.bin",
            ABC_SHA256
        )
        .is_err());
    }

    fn cross_device(_: &Path, _: &Path) -> io::Result<()> {
        Err(io::Error::from(io::ErrorKind::CrossesDevices))
    }

    #[test]
    fn copies_across_volumes_and_removes_the_source() {
        let old = tempfile::tempdir().unwrap();
        let new = tempfile::tempdir().unwrap();
        let from = old.path().join("ggml.bin");
        let to = new.path().join("ggml.bin");
        fs::write(&from, b"abc").unwrap();

        assert_eq!(move_file(&from, &to, cross_device), Ok(false));
        assert_eq!(fs::read(&to).unwrap(), b"abc");
        assert!(!from.exists());
    }

    #[cfg(unix)]
    #[test]
    fn keeps_a_verified_copy_when_the_source_cannot_be_removed() {
        use std::os::unix::fs::PermissionsExt;
        let old = tempfile::tempdir().unwrap();
        let new = tempfile::tempdir().unwrap();
        let from = old.path().join("ggml.bin");
        let to = new.path().join("ggml.bin");
        fs::write(&from, b"abc").unwrap();
        fs::set_permissions(old.path(), fs::Permissions::from_mode(0o555)).unwrap();

        let moved = move_file(&from, &to, cross_device);
        fs::set_permissions(old.path(), fs::Permissions::from_mode(0o755)).unwrap();

        assert_eq!(moved, Ok(true));
        assert_eq!(fs::read(&to).unwrap(), b"abc");
        assert!(from.exists());
    }

    #[test]
    fn does_not_copy_when_rename_fails_for_another_reason() {
        let old = tempfile::tempdir().unwrap();
        let new = tempfile::tempdir().unwrap();
        let from = old.path().join("ggml.bin");
        let to = new.path().join("ggml.bin");
        fs::write(&from, b"abc").unwrap();

        let result = move_file(&from, &to, |_, _| {
            Err(io::Error::from(io::ErrorKind::PermissionDenied))
        });

        assert!(result.is_err());
        assert!(!to.exists());
        assert!(!new.path().join("ggml.moving").exists());
        assert_eq!(fs::read(&from).unwrap(), b"abc");
    }
}
