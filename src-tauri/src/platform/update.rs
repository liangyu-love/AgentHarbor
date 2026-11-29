use crate::core::models::UpdateInstallabilityPayload;
#[cfg(target_os = "windows")]
use std::ffi::OsString;
use std::path::Path;

#[cfg(target_os = "windows")]
pub fn windows_current_install_dir_arg() -> Option<OsString> {
    let exe = std::env::current_exe().ok()?;
    windows_install_dir_arg_from_exe(&exe)
}

#[cfg(target_os = "windows")]
fn windows_install_dir_arg_from_exe(exe: &Path) -> Option<OsString> {
    let install_dir = exe.parent()?;
    // NSIS reads /D=<dir> before .onInit and uses it as $INSTDIR. It must be
    // the final installer argument; the updater plugin appends this value after
    // its own /UPDATE /ARGS values, so Windows updates stay in-place even when
    // the user originally installed AgentHarbor into a custom directory.
    Some(OsString::from(format!(
        "/D={}",
        install_dir.to_string_lossy()
    )))
}

pub fn check_update_installability() -> UpdateInstallabilityPayload {
    #[cfg(target_os = "macos")]
    {
        macos_update_installability()
    }

    #[cfg(not(target_os = "macos"))]
    {
        UpdateInstallabilityPayload {
            can_install: true,
            code: "ok".to_string(),
            executable_path: std::env::current_exe()
                .ok()
                .map(|path| path.to_string_lossy().to_string()),
            bundle_path: None,
            translocated: false,
            quarantined: false,
        }
    }
}

#[cfg(target_os = "macos")]
fn macos_update_installability() -> UpdateInstallabilityPayload {
    let executable_path = std::env::current_exe().ok();
    let bundle_path = executable_path
        .as_deref()
        .and_then(resolve_app_bundle_from_exe)
        .map(Path::to_path_buf);

    let translocated = executable_path
        .as_deref()
        .is_some_and(is_app_translocation_path)
        || bundle_path
            .as_deref()
            .is_some_and(is_app_translocation_path);
    // A mounted disk image is read-only; an external drive under /Volumes is not.
    let disk_image = bundle_path
        .as_deref()
        .or(executable_path.as_deref())
        .is_some_and(is_read_only_volume);

    let quarantined = bundle_path.as_deref().is_some_and(has_quarantine_attribute);

    let code = if translocated {
        "app_translocation"
    } else if disk_image {
        "read_only_location"
    } else {
        "ok"
    };

    UpdateInstallabilityPayload {
        can_install: !(translocated || disk_image),
        code: code.to_string(),
        executable_path: executable_path.map(|path| path.to_string_lossy().to_string()),
        bundle_path: bundle_path.map(|path| path.to_string_lossy().to_string()),
        translocated,
        quarantined,
    }
}

#[cfg(target_os = "macos")]
fn resolve_app_bundle_from_exe(executable_path: &Path) -> Option<&Path> {
    executable_path
        .parent()
        .and_then(|path| path.parent())
        .and_then(|path| path.parent())
        .filter(|path| path.extension().is_some_and(|ext| ext == "app"))
}

#[cfg(target_os = "macos")]
fn is_app_translocation_path(path: &Path) -> bool {
    path.to_string_lossy().contains("/AppTranslocation/")
}

/// The volume holding `path` is mounted read-only, as a disk image is.
#[cfg(target_os = "macos")]
fn is_read_only_volume(path: &Path) -> bool {
    use std::os::unix::ffi::OsStrExt;
    let Ok(path) = std::ffi::CString::new(path.as_os_str().as_bytes()) else {
        return false;
    };
    let mut stats: libc::statfs = unsafe { std::mem::zeroed() };
    unsafe { libc::statfs(path.as_ptr(), &mut stats) == 0 && stats.f_flags & libc::MNT_RDONLY as u32 != 0 }
}

#[cfg(target_os = "macos")]
fn has_quarantine_attribute(path: &Path) -> bool {
    std::process::Command::new("xattr")
        .arg("-p")
        .arg("com.apple.quarantine")
        .arg(path)
        .output()
        .map(|output| output.status.success())
        .unwrap_or(false)
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::{is_app_translocation_path, is_read_only_volume, resolve_app_bundle_from_exe};
    use std::path::Path;

    #[test]
    fn resolves_bundle_from_macos_executable_path() {
        let exe = Path::new("/Applications/AgentHarbor.app/Contents/MacOS/AgentHarbor");
        let bundle = resolve_app_bundle_from_exe(exe).expect("bundle path");
        assert_eq!(bundle, Path::new("/Applications/AgentHarbor.app"));
    }

    #[test]
    fn detects_app_translocation_paths() {
        let translocated = Path::new(
            "/private/var/folders/x/AppTranslocation/ABCDE/d/AgentHarbor.app/Contents/MacOS/AgentHarbor",
        );
        let regular = Path::new("/Applications/AgentHarbor.app/Contents/MacOS/AgentHarbor");
        assert!(is_app_translocation_path(translocated));
        assert!(!is_app_translocation_path(regular));
    }

    #[test]
    fn only_a_read_only_volume_counts_as_a_disk_image() {
        // A writable folder anywhere, an external drive under /Volumes included, can update in place.
        let temp = tempfile::tempdir().unwrap();
        assert!(!is_read_only_volume(temp.path()));
        assert!(!is_read_only_volume(Path::new("/Applications")));
        // The sealed system volume is mounted read-only, like a disk image.
        assert!(is_read_only_volume(Path::new("/System/Library")));
        assert!(!is_read_only_volume(Path::new("/no/such/path")));
    }
}
