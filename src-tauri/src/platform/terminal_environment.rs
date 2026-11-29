//! Native user environment access: no shell helper, no console flash.
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub(crate) struct EnvironmentValue {
    pub kind: u32,
    pub bytes: Vec<u8>,
}

impl EnvironmentValue {
    pub fn string(value: &str) -> Self {
        Self {
            kind: 1, // REG_SZ
            bytes: value
                .encode_utf16()
                .chain(Some(0))
                .flat_map(u16::to_le_bytes)
                .collect(),
        }
    }

    pub fn text(&self) -> Option<String> {
        if !matches!(self.kind, 1 | 2) || self.bytes.len() % 2 != 0 {
            return None;
        }
        let mut units: Vec<u16> = self
            .bytes
            .chunks_exact(2)
            .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
            .collect();
        while units.last() == Some(&0) {
            units.pop();
        }
        String::from_utf16(&units)
            .ok()
            .filter(|text| !text.contains('\0'))
    }
}

pub(crate) trait Environment {
    fn read(&mut self, name: &str) -> Result<Option<EnvironmentValue>, String>;
    fn write(&mut self, name: &str, value: Option<&EnvironmentValue>) -> Result<(), String>;
    fn notify(&self) -> bool;
}

/// The user environment of this platform: the registry on Windows, a managed
/// shell file on macOS.
#[cfg(windows)]
pub(crate) use windows::{open_terminal, UserEnvironment};
#[cfg(target_os = "macos")]
pub(crate) use macos::{open_terminal, UserEnvironment};

/// macOS has no user-wide variables a new terminal reads. AgentHarbor keeps
/// its variables in one file of its own, which shells load at start through a
/// marked block in their startup files (zsh always; bash and fish when the user
/// has them), and hands them to launchd so apps opened from the Dock get them
/// too. With nothing left to hold, the file and every block are removed.
#[cfg(target_os = "macos")]
pub(crate) mod macos {
    use super::*;
    use std::collections::BTreeMap;
    use std::path::{Path, PathBuf};

    const BEGIN: &str = "# >>> AgentHarbor environment >>>";
    const END: &str = "# <<< AgentHarbor environment <<<";
    const ERROR: &str = "settings.terminalProxy.errors.environment";
    /// Relative to the home folder, so the hook reads the same in every shell.
    const FILE: &str = ".config/agentharbor/environment.sh";
    const FISH: &str = ".config/fish/conf.d/agentharbor-environment.fish";

    pub struct UserEnvironment {
        home: PathBuf,
        values: BTreeMap<String, String>,
        removed: Vec<String>,
        writable: bool,
        /// Off in tests: launchd is the real session's.
        launchd: bool,
    }

    impl UserEnvironment {
        pub fn open(writable: bool) -> Result<Self, String> {
            let home = dirs::home_dir().ok_or(ERROR)?;
            Self::open_at(&home, writable, true)
        }

        pub(crate) fn open_at(home: &Path, writable: bool, launchd: bool) -> Result<Self, String> {
            let values = match std::fs::read_to_string(home.join(FILE)) {
                Ok(text) => parse(&text),
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => BTreeMap::new(),
                Err(_) => return Err(ERROR.into()),
            };
            Ok(Self { home: home.to_owned(), values, removed: Vec::new(), writable, launchd })
        }

        fn persist(&self) -> Result<(), String> {
            let file = self.home.join(FILE);
            let fish = self.home.join(FISH);
            let hooks = [".zshenv", ".bash_profile", ".bashrc"].map(|name| self.home.join(name));
            if self.values.is_empty() {
                for path in [&file, &fish] {
                    match std::fs::remove_file(path) {
                        Ok(()) => {}
                        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                        Err(_) => return Err(ERROR.into()),
                    }
                }
                for hook in &hooks {
                    unhook(hook)?;
                }
                return Ok(());
            }
            write(&file, sh(&self.values).as_bytes())?;
            if self.home.join(".config/fish").is_dir() {
                write(&fish, fish_script(&self.values).as_bytes())?;
            }
            // zsh is the default shell; bash only where the user keeps its files.
            hook(&hooks[0])?;
            for hook_file in &hooks[1..] {
                if hook_file.exists() {
                    hook(hook_file)?;
                }
            }
            Ok(())
        }
    }

    impl Environment for UserEnvironment {
        fn read(&mut self, name: &str) -> Result<Option<EnvironmentValue>, String> {
            Ok(self.values.get(name).map(|value| EnvironmentValue::string(value)))
        }

        fn write(&mut self, name: &str, value: Option<&EnvironmentValue>) -> Result<(), String> {
            if !self.writable || !valid_name(name) {
                return Err(ERROR.into());
            }
            match value {
                Some(value) => {
                    let text = value.text().filter(|text| !text.contains(['\n', '\r'])).ok_or(ERROR)?;
                    self.values.insert(name.to_owned(), text);
                    self.removed.retain(|removed| removed != name);
                }
                None => {
                    if self.values.remove(name).is_some() {
                        self.removed.push(name.to_owned());
                    }
                }
            }
            self.persist()
        }

        /// Hands the variables to launchd for apps started from now on.
        fn notify(&self) -> bool {
            if !self.launchd {
                return true;
            }
            let mut ok = true;
            for name in &self.removed {
                for alias in aliases(name) {
                    ok &= launchctl(&["unsetenv", &alias]);
                }
            }
            for (name, value) in &self.values {
                for alias in aliases(name) {
                    ok &= launchctl(&["setenv", &alias, value]);
                }
            }
            ok
        }
    }

    /// After a restart launchd has forgotten them; the file still has them.
    pub fn sync_launchd() {
        if let Ok(environment) = UserEnvironment::open(false) {
            if !environment.values.is_empty() {
                environment.notify();
            }
        }
    }

    /// A Terminal window that carries the values even before its shell loads the file.
    pub fn open_terminal(values: &[(String, String)]) -> Result<(), String> {
        let exports: Vec<String> = values
            .iter()
            .filter(|(name, _)| valid_name(name))
            .flat_map(|(name, value)| aliases(name).into_iter().map(move |alias| format!("{alias}={}", quote(value))))
            .collect();
        let command = if exports.is_empty() { "clear".to_owned() } else { format!("export {}; clear", exports.join(" ")) };
        crate::platform::process::open_terminal_with_command(&command)
            .map_err(|_| "settings.terminalProxy.errors.launch".to_owned())
    }

    fn launchctl(args: &[&str]) -> bool {
        std::process::Command::new("/bin/launchctl").args(args).status().is_ok_and(|status| status.success())
    }

    fn valid_name(name: &str) -> bool {
        !name.is_empty()
            && !name.starts_with(|c: char| c.is_ascii_digit())
            && name.chars().all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
    }

    /// curl and other Unix tools read only the lowercase proxy names.
    fn aliases(name: &str) -> Vec<String> {
        if name.ends_with("_PROXY") {
            vec![name.to_owned(), name.to_ascii_lowercase()]
        } else {
            vec![name.to_owned()]
        }
    }

    fn quote(value: &str) -> String {
        format!("'{}'", value.replace('\'', r"'\''"))
    }

    fn sh(values: &BTreeMap<String, String>) -> String {
        let mut text = String::from("# Written by AgentHarbor (terminal proxy, Cursor). Turn it off in AgentHarbor; edits here are replaced.\n");
        for (name, value) in values {
            for alias in aliases(name) {
                text.push_str(&format!("export {alias}={}\n", quote(value)));
            }
        }
        text
    }

    fn fish_script(values: &BTreeMap<String, String>) -> String {
        let mut text = String::from("# Written by AgentHarbor (terminal proxy, Cursor). Turn it off in AgentHarbor; edits here are replaced.\n");
        for (name, value) in values {
            for alias in aliases(name) {
                text.push_str(&format!("set -gx {alias} '{}'\n", value.replace('\\', r"\\").replace('\'', r"\'")));
            }
        }
        text
    }

    /// The uppercase names of the file AgentHarbor wrote; anything else is ignored.
    fn parse(text: &str) -> BTreeMap<String, String> {
        let mut values = BTreeMap::new();
        for line in text.lines() {
            let Some((name, quoted)) = line.strip_prefix("export ").and_then(|rest| rest.split_once('=')) else {
                continue;
            };
            if !valid_name(name) {
                continue;
            }
            if let Some(value) = unquote(quoted) {
                values.insert(name.to_owned(), value);
            }
        }
        values
    }

    /// Reads back [`quote`]: single-quoted runs joined by `\'`.
    fn unquote(text: &str) -> Option<String> {
        let mut value = String::new();
        let mut rest = text;
        loop {
            let inner = rest.strip_prefix('\'')?;
            let end = inner.find('\'')?;
            value.push_str(&inner[..end]);
            rest = &inner[end + 1..];
            if rest.is_empty() {
                return Some(value);
            }
            rest = rest.strip_prefix(r"\'")?;
            value.push('\'');
        }
    }

    /// Writes through a symlink (dotfile managers link these files) and keeps the mode.
    fn write(path: &Path, contents: &[u8]) -> Result<(), String> {
        use std::os::unix::fs::PermissionsExt;
        let target = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_owned());
        let parent = target.parent().ok_or(ERROR)?;
        std::fs::create_dir_all(parent).map_err(|_| ERROR)?;
        let mode = std::fs::metadata(&target).map_or(0o644, |metadata| metadata.permissions().mode() & 0o7777);
        let staged = parent.join(format!(".agentharbor-{}.tmp", uuid::Uuid::new_v4()));
        let result = std::fs::write(&staged, contents)
            .and_then(|()| std::fs::set_permissions(&staged, std::fs::Permissions::from_mode(mode)))
            .and_then(|()| std::fs::rename(&staged, &target));
        if result.is_err() {
            let _ = std::fs::remove_file(&staged);
        }
        result.map_err(|_| ERROR.into())
    }

    fn block() -> String {
        format!("{BEGIN}\n[ -r \"$HOME/{FILE}\" ] && . \"$HOME/{FILE}\"\n{END}\n")
    }

    fn hook(path: &Path) -> Result<(), String> {
        let text = match std::fs::read_to_string(path) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => String::new(),
            Err(_) => return Err(ERROR.into()),
        };
        if text.contains(BEGIN) {
            return Ok(());
        }
        let separator = if text.is_empty() || text.ends_with("\n\n") { "" } else if text.ends_with('\n') { "\n" } else { "\n\n" };
        write(path, format!("{text}{separator}{}", block()).as_bytes())
    }

    /// Takes the block out again and leaves the rest of the file as it was.
    fn unhook(path: &Path) -> Result<(), String> {
        let text = match std::fs::read_to_string(path) {
            Ok(text) => text,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(_) => return Err(ERROR.into()),
        };
        let (Some(start), Some(end)) = (text.find(BEGIN), text.find(END)) else {
            return Ok(());
        };
        if end < start {
            return Ok(());
        }
        let mut after = end + END.len();
        if text[after..].starts_with('\n') {
            after += 1;
        }
        let mut before = &text[..start];
        // The blank line the block was appended after.
        if before.ends_with("\n\n") {
            before = &before[..before.len() - 1];
        }
        let rest = format!("{before}{}", &text[after..]);
        let linked = std::fs::symlink_metadata(path).is_ok_and(|metadata| metadata.file_type().is_symlink());
        if rest.is_empty() && !linked && path.ends_with(".zshenv") {
            // AgentHarbor created it: leave no empty file behind.
            return std::fs::remove_file(path).map_err(|_| ERROR.into());
        }
        write(path, rest.as_bytes())
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        fn shell(home: &Path, program: &str, args: &[&str]) -> String {
            let output = std::process::Command::new(program)
                .args(args)
                .env_clear()
                .env("HOME", home)
                .env("PATH", "/usr/bin:/bin")
                .output()
                .unwrap();
            String::from_utf8(output.stdout).unwrap().trim().to_owned()
        }

        #[test]
        fn values_reach_new_shells_and_leave_no_trace_when_removed() {
            let temp = tempfile::tempdir().unwrap();
            let home = temp.path();
            std::fs::write(home.join(".zshenv"), "export EDITOR=vim\n").unwrap();
            std::fs::write(home.join(".bash_profile"), "export LANG=C").unwrap();
            let mut env = UserEnvironment::open_at(home, true, false).unwrap();
            let url = "http://127.0.0.1:7890/";
            env.write("HTTP_PROXY", Some(&EnvironmentValue::string(url))).unwrap();
            env.write("NO_PROXY", Some(&EnvironmentValue::string("localhost,it's"))).unwrap();
            assert!(env.notify());

            // A real zsh and bash, started as a terminal starts them, see both spellings.
            assert_eq!(shell(home, "/bin/zsh", &["-c", "echo \"$HTTP_PROXY|$http_proxy|$NO_PROXY|$EDITOR\""]), format!("{url}|{url}|localhost,it's|vim"));
            assert_eq!(shell(home, "/bin/bash", &["-lc", "echo \"$HTTP_PROXY|$no_proxy|$LANG\""]), format!("{url}|localhost,it's|C"));
            // A fresh reader sees what was written; lowercase aliases are not separate values.
            let mut again = UserEnvironment::open_at(home, false, false).unwrap();
            assert_eq!(again.read("HTTP_PROXY").unwrap().and_then(|v| v.text()).as_deref(), Some(url));
            assert_eq!(again.read("NO_PROXY").unwrap().and_then(|v| v.text()).as_deref(), Some("localhost,it's"));
            assert_eq!(again.values.len(), 2);
            assert!(again.write("HTTP_PROXY", None).is_err(), "read-only");
            // Writing twice keeps one block.
            env.write("HTTP_PROXY", Some(&EnvironmentValue::string(url))).unwrap();
            assert_eq!(std::fs::read_to_string(home.join(".zshenv")).unwrap().matches(BEGIN).count(), 1);

            env.write("HTTP_PROXY", None).unwrap();
            env.write("NO_PROXY", None).unwrap();
            assert_eq!(std::fs::read_to_string(home.join(".zshenv")).unwrap(), "export EDITOR=vim\n");
            // A file that ended without a newline keeps the one added before the block.
            assert_eq!(std::fs::read_to_string(home.join(".bash_profile")).unwrap(), "export LANG=C\n");
            assert!(!home.join(FILE).exists());
            assert!(!home.join(".bashrc").exists(), "bash files the user does not have stay absent");
            assert_eq!(shell(home, "/bin/zsh", &["-c", "echo \"[$HTTP_PROXY]\""]), "[]");
        }

        #[test]
        fn a_zshenv_it_created_is_removed_and_linked_files_stay_links() {
            use std::os::unix::fs::PermissionsExt;
            let temp = tempfile::tempdir().unwrap();
            let home = temp.path();
            let mut env = UserEnvironment::open_at(home, true, false).unwrap();
            env.write("CURSOR_API_ENDPOINT", Some(&EnvironmentValue::string("http://127.0.0.1:1/"))).unwrap();
            assert!(home.join(".zshenv").exists());
            env.write("CURSOR_API_ENDPOINT", None).unwrap();
            assert!(!home.join(".zshenv").exists());

            let dotfiles = home.join("dotfiles");
            std::fs::create_dir(&dotfiles).unwrap();
            std::fs::write(dotfiles.join("zshenv"), "# mine\n").unwrap();
            std::fs::set_permissions(dotfiles.join("zshenv"), std::fs::Permissions::from_mode(0o600)).unwrap();
            std::os::unix::fs::symlink(dotfiles.join("zshenv"), home.join(".zshenv")).unwrap();
            std::fs::create_dir_all(home.join(".config/fish")).unwrap();
            env.write("ALL_PROXY", Some(&EnvironmentValue::string("http://h:1/"))).unwrap();
            assert!(std::fs::symlink_metadata(home.join(".zshenv")).unwrap().file_type().is_symlink());
            assert!(std::fs::read_to_string(dotfiles.join("zshenv")).unwrap().contains(BEGIN));
            assert_eq!(std::fs::metadata(dotfiles.join("zshenv")).unwrap().permissions().mode() & 0o777, 0o600);
            assert!(std::fs::read_to_string(home.join(FISH)).unwrap().contains("set -gx all_proxy 'http://h:1/'"));
            env.write("ALL_PROXY", None).unwrap();
            assert_eq!(std::fs::read_to_string(dotfiles.join("zshenv")).unwrap(), "# mine\n");
            assert!(!home.join(FISH).exists());
        }

        #[test]
        fn quoting_round_trips_and_foreign_lines_are_ignored() {
            for value in ["plain", "it's", "''", "a'b'c", "$HOME `x` \"y\""] {
                assert_eq!(unquote(&quote(value)).as_deref(), Some(value));
            }
            let parsed = parse("# note\nexport http_proxy='x'\nexport HTTP_PROXY='y'\nexport BAD NAME='z'\nalias x=y\n");
            assert_eq!(parsed.into_iter().collect::<Vec<_>>(), [("HTTP_PROXY".to_owned(), "y".to_owned())]);
        }
    }
}

#[cfg(windows)]
pub(crate) mod windows {
    use super::*;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::{
        Foundation::{ERROR_FILE_NOT_FOUND, ERROR_MORE_DATA, ERROR_SUCCESS},
        System::Registry::*,
    };

    fn wide(text: &str) -> Vec<u16> {
        text.encode_utf16().chain(Some(0)).collect()
    }
    struct Key(HKEY);
    impl Drop for Key {
        fn drop(&mut self) {
            unsafe {
                RegCloseKey(self.0);
            }
        }
    }

    pub struct UserEnvironment {
        key: Option<Key>,
        writable: bool,
    }
    impl UserEnvironment {
        pub fn open(writable: bool) -> Result<Self, String> {
            Self::open_at("Environment", writable)
        }

        // Tests use a temporary HKCU subkey, never the real user environment.
        pub(crate) fn open_at(path: &str, writable: bool) -> Result<Self, String> {
            let name = wide(path);
            let mut key = null_mut();
            let access = KEY_QUERY_VALUE | if writable { KEY_SET_VALUE } else { 0 };
            let code =
                unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, name.as_ptr(), 0, access, &mut key) };
            if code == ERROR_FILE_NOT_FOUND {
                if !writable {
                    return Ok(Self {
                        key: None,
                        writable,
                    });
                }
                let code = unsafe {
                    RegCreateKeyExW(
                        HKEY_CURRENT_USER,
                        name.as_ptr(),
                        0,
                        null(),
                        REG_OPTION_NON_VOLATILE,
                        access,
                        null(),
                        &mut key,
                        null_mut(),
                    )
                };
                if code != ERROR_SUCCESS {
                    return Err("settings.terminalProxy.errors.environment".into());
                }
            } else if code != ERROR_SUCCESS {
                return Err("settings.terminalProxy.errors.environment".into());
            }
            Ok(Self {
                key: Some(Key(key)),
                writable,
            })
        }
    }

    impl Environment for UserEnvironment {
        fn read(&mut self, name: &str) -> Result<Option<EnvironmentValue>, String> {
            let Some(key) = &self.key else {
                return Ok(None);
            };
            let name = wide(name);
            // Retry boundedly if another application resizes a value mid-read.
            for _ in 0..3 {
                let mut kind = 0;
                let mut length = 0;
                let code = unsafe {
                    RegQueryValueExW(
                        key.0,
                        name.as_ptr(),
                        null(),
                        &mut kind,
                        null_mut(),
                        &mut length,
                    )
                };
                if code == ERROR_FILE_NOT_FOUND {
                    return Ok(None);
                }
                if code != ERROR_SUCCESS || length > 65_536 {
                    return Err("settings.terminalProxy.errors.environment".into());
                }
                let mut bytes = vec![0; length as usize];
                let code = unsafe {
                    RegQueryValueExW(
                        key.0,
                        name.as_ptr(),
                        null(),
                        &mut kind,
                        bytes.as_mut_ptr(),
                        &mut length,
                    )
                };
                if code == ERROR_MORE_DATA {
                    continue;
                }
                if code == ERROR_FILE_NOT_FOUND {
                    return Ok(None);
                }
                if code != ERROR_SUCCESS {
                    return Err("settings.terminalProxy.errors.environment".into());
                }
                bytes.truncate(length as usize);
                return Ok(Some(EnvironmentValue { kind, bytes }));
            }
            Err("settings.terminalProxy.errors.environment".into())
        }

        fn write(&mut self, name: &str, value: Option<&EnvironmentValue>) -> Result<(), String> {
            if !self.writable {
                return Err("settings.terminalProxy.errors.environment".into());
            }
            let key = self
                .key
                .as_ref()
                .ok_or("settings.terminalProxy.errors.environment")?;
            let name = wide(name);
            let code = unsafe {
                match value {
                    Some(value) => RegSetValueExW(
                        key.0,
                        name.as_ptr(),
                        0,
                        value.kind,
                        value.bytes.as_ptr(),
                        value.bytes.len() as u32,
                    ),
                    None => RegDeleteValueW(key.0, name.as_ptr()),
                }
            };
            if code == ERROR_SUCCESS || (value.is_none() && code == ERROR_FILE_NOT_FOUND) {
                Ok(())
            } else {
                Err("settings.terminalProxy.errors.environment".into())
            }
        }

        fn notify(&self) -> bool {
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE,
            };
            let message = wide("Environment");
            let mut result = 0;
            unsafe {
                SendMessageTimeoutW(
                    HWND_BROADCAST,
                    WM_SETTINGCHANGE,
                    0,
                    message.as_ptr() as isize,
                    SMTO_ABORTIFHUNG,
                    1_000,
                    &mut result,
                ) != 0
            }
        }
    }

    pub fn open_terminal(values: &[(String, String)]) -> Result<(), String> {
        use std::os::windows::process::CommandExt;
        use windows_sys::Win32::System::Threading::CREATE_NEW_CONSOLE;
        // The user explicitly requested a visible interactive terminal.
        std::process::Command::new("powershell.exe")
            .args(["-NoLogo", "-NoProfile", "-NoExit"])
            .creation_flags(CREATE_NEW_CONSOLE)
            .envs(values.iter().cloned())
            .spawn()
            .map(|_| ())
            .map_err(|_| "settings.terminalProxy.errors.launch".to_owned())
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn native_registry_preserves_raw_types_and_removes_absent_values() {
            let path = format!(r"Software\AgentHarbor-tests\{}", uuid::Uuid::new_v4());
            let mut env = UserEnvironment::open_at(&path, true).unwrap();
            let mut expanded = EnvironmentValue::string("http://%PROXY_HOST%:7890");
            expanded.kind = REG_EXPAND_SZ;
            env.write("HTTPS_PROXY", Some(&expanded)).unwrap();
            assert_eq!(env.read("https_proxy").unwrap(), Some(expanded));
            // 二进制值逐字节往返，不受空字符规范化影响。
            let binary = EnvironmentValue {
                kind: REG_BINARY,
                bytes: vec![0, 255, 17, 0, 85],
            };
            env.write("HTTP_PROXY", Some(&binary)).unwrap();
            assert_eq!(env.read("HTTP_PROXY").unwrap(), Some(binary));
            for raw in [
                // Windows 会在写入时把 `REG_SZ` 规范成以空字符结尾，因此这里
                // 断言的是「内容被保留」，而不是逐字节等于写入值——否则这条用例
                // 会依赖注册表实现细节而随机失败。
                EnvironmentValue {
                    kind: REG_SZ,
                    bytes: vec![b'a', 0],
                },
                EnvironmentValue {
                    kind: REG_SZ,
                    bytes: vec![],
                },
            ] {
                env.write("HTTP_PROXY", Some(&raw)).unwrap();
                let read = env.read("HTTP_PROXY").unwrap().expect("value present");
                assert_eq!(read.kind, raw.kind, "类型必须保留");
                // 空字符规范化只允许出现在末尾的填充。
                let mut expected = raw.bytes.clone();
                while expected.len() < read.bytes.len() {
                    expected.push(0);
                }
                assert_eq!(read.bytes, expected, "内容必须保留");
            }
            env.write("HTTP_PROXY", None).unwrap();
            env.write("HTTPS_PROXY", None).unwrap();
            env.write("HTTPS_PROXY", None).unwrap();
            assert_eq!(env.read("HTTPS_PROXY").unwrap(), None);
            let mut readonly = UserEnvironment::open_at(&path, false).unwrap();
            assert!(readonly.write("HTTPS_PROXY", None).is_err());
            drop(readonly);
            drop(env);
            let name = wide(&path);
            assert_eq!(
                unsafe { RegDeleteKeyW(HKEY_CURRENT_USER, name.as_ptr()) },
                ERROR_SUCCESS
            );
        }
    }
}
