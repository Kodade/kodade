use std::fs::OpenOptions;
use std::io::Write as _;
use std::path::{Path, PathBuf};

const TOKEN_HEX_LEN: usize = 64;

pub fn generate_token() -> String {
    let mut bytes = [0u8; TOKEN_HEX_LEN / 2];
    getrandom::getrandom(&mut bytes).expect("system RNG must be available");
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

pub fn tokens_match(presented: &[u8], expected: &[u8]) -> bool {
    if presented.len() != expected.len() {
        return false;
    }
    presented
        .iter()
        .zip(expected)
        .fold(0u8, |difference, (left, right)| difference | (left ^ right))
        == 0
}

pub fn token_path(data_dir: &Path, port: u16) -> PathBuf {
    data_dir.join(format!("kodade-modeld-{port}.token"))
}

pub fn default_token_path(port: u16) -> Result<PathBuf, String> {
    if let Some(directory) = std::env::var_os("KODADE_DATA_DIR").filter(|value| !value.is_empty()) {
        return Ok(token_path(Path::new(&directory), port));
    }
    crate::app_data::default_app_data_dir().map(|directory| token_path(&directory, port))
}

fn valid_token(token: &str) -> bool {
    token.len() == TOKEN_HEX_LEN
        && token
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub fn read_token(path: &Path) -> Option<String> {
    let metadata = std::fs::symlink_metadata(path).ok()?;
    if !metadata.is_file() || metadata.len() > 1024 {
        return None;
    }
    let token = std::fs::read_to_string(path).ok()?.trim().to_string();
    valid_token(&token).then_some(token)
}

pub fn write_token(path: &Path, token: &str) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "modeld token path has no parent directory".to_string())?;
    std::fs::create_dir_all(parent).map_err(|error| {
        format!(
            "create modeld token directory {}: {error}",
            parent.display()
        )
    })?;
    if std::fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
        return Err(format!(
            "refusing to write the modeld token through a symlink: {}",
            path.display()
        ));
    }
    let mut options = OpenOptions::new();
    options.create(true).truncate(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600).custom_flags(libc::O_NOFOLLOW);
    }
    let mut file = options
        .open(path)
        .map_err(|error| format!("open modeld token {}: {error}", path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(std::fs::Permissions::from_mode(0o600))
            .map_err(|error| format!("secure modeld token {}: {error}", path.display()))?;
    }
    file.write_all(token.as_bytes())
        .and_then(|()| file.sync_all())
        .map_err(|error| format!("write modeld token {}: {error}", path.display()))
}

pub struct TokenFile {
    path: PathBuf,
    token: String,
}

impl TokenFile {
    pub fn publish(path: PathBuf, token: String) -> Result<Self, String> {
        write_token(&path, &token)?;
        Ok(Self { path, token })
    }
}

impl Drop for TokenFile {
    fn drop(&mut self) {
        if read_token(&self.path).is_some_and(|current| current == self.token) {
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tokens_match_only_on_identical_bytes() {
        assert!(tokens_match(b"abc", b"abc"));
        assert!(!tokens_match(b"abc", b"abd"));
        assert!(!tokens_match(b"ab", b"abc"));
        assert!(!tokens_match(b"", b"abc"));
    }

    #[test]
    fn generated_tokens_are_unique_hex() {
        let first = generate_token();
        assert!(valid_token(&first));
        assert_ne!(first, generate_token());
    }

    #[test]
    fn published_token_is_private_readable_and_removed_on_drop() {
        let dir = tempfile::tempdir().unwrap();
        let path = token_path(dir.path(), 4470);
        let token = generate_token();
        let file = TokenFile::publish(path.clone(), token.clone()).unwrap();
        assert_eq!(read_token(&path).as_deref(), Some(token.as_str()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path).unwrap().permissions().mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        drop(file);
        assert!(!path.exists());
    }

    #[test]
    fn drop_leaves_a_newer_launch_token_in_place() {
        let dir = tempfile::tempdir().unwrap();
        let path = token_path(dir.path(), 4470);
        let file = TokenFile::publish(path.clone(), generate_token()).unwrap();
        let newer = generate_token();
        write_token(&path, &newer).unwrap();
        drop(file);
        assert_eq!(read_token(&path), Some(newer));
    }

    #[test]
    fn malformed_token_files_are_ignored() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("bad.token");
        std::fs::write(&path, "not-a-token").unwrap();
        assert_eq!(read_token(&path), None);
    }
}
