//! What each program is using right now: memory and CPU per process, grouped
//! by program the way Activity Monitor and Task Manager group an app's helpers.
//! Memory is what those tools show: the physical footprint on macOS, the
//! private working set on Windows. CPU is a share of one core since the last
//! sample, so a busy program can read above 100%.
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessEntry {
    pub pid: u32,
    pub name: String,
    pub memory: u64,
    pub cpu: f64,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessGroup {
    /// The program: an app bundle's name on macOS, the executable's elsewhere.
    pub name: String,
    pub memory: u64,
    pub cpu: f64,
    /// Heaviest first.
    pub processes: Vec<ProcessEntry>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessUsage {
    pub supported: bool,
    /// Heaviest memory first.
    pub groups: Vec<ProcessGroup>,
    /// Processes this user may not read, such as other users' or the system's.
    pub unreadable: u32,
    pub cores: u32,
}

/// One process as the platform reports it.
#[derive(Clone, Debug)]
struct Raw {
    pid: u32,
    name: String,
    path: Option<String>,
    memory: u64,
    /// Total CPU time so far.
    cpu_time: Duration,
}

/// CPU time at the previous sample, to turn totals into a rate.
struct Previous {
    at: Instant,
    times: HashMap<u32, Duration>,
}

static PREVIOUS: Mutex<Option<Previous>> = Mutex::new(None);

pub fn sample() -> ProcessUsage {
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get() as u32);
    let Some((mut raw, unreadable)) = imp::processes() else {
        return ProcessUsage { supported: false, groups: Vec::new(), unreadable: 0, cores };
    };
    let mut previous = PREVIOUS.lock().unwrap_or_else(|poison| poison.into_inner());
    // A first sample has nothing to compare with: take a second one shortly after.
    if previous.is_none() {
        *previous = Some(Previous { at: Instant::now(), times: times(&raw) });
        std::thread::sleep(Duration::from_millis(250));
        if let Some((again, _)) = imp::processes() {
            raw = again;
        }
    }
    let now = Instant::now();
    let last = previous.take().expect("set above");
    let elapsed = now.duration_since(last.at).as_secs_f64();
    let entries = raw
        .iter()
        .map(|process| {
            let cpu = last
                .times
                .get(&process.pid)
                .filter(|_| elapsed > 0.0)
                .map_or(0.0, |before| {
                    process.cpu_time.saturating_sub(*before).as_secs_f64() / elapsed * 100.0
                });
            (program(process), ProcessEntry { pid: process.pid, name: process.name.clone(), memory: process.memory, cpu })
        })
        .collect();
    *previous = Some(Previous { at: now, times: times(&raw) });
    ProcessUsage { supported: true, groups: group(entries), unreadable, cores }
}

fn times(raw: &[Raw]) -> HashMap<u32, Duration> {
    raw.iter().map(|process| (process.pid, process.cpu_time)).collect()
}

/// The program a process belongs to: the outermost `.app` bundle in its path
/// (so Chrome's helpers count as Chrome), else its executable name.
fn program(process: &Raw) -> String {
    if let Some(path) = &process.path {
        if let Some(bundle) = path
            .split('/')
            .find(|part| part.len() > 4 && part.ends_with(".app"))
        {
            return bundle.trim_end_matches(".app").to_owned();
        }
    }
    let name = process.name.as_str();
    name.strip_suffix(".exe")
        .or_else(|| name.strip_suffix(".EXE"))
        .unwrap_or(name)
        .to_owned()
}

fn group(entries: Vec<(String, ProcessEntry)>) -> Vec<ProcessGroup> {
    let mut groups: HashMap<String, ProcessGroup> = HashMap::new();
    for (name, entry) in entries {
        let group = groups.entry(name.clone()).or_insert_with(|| ProcessGroup {
            name,
            memory: 0,
            cpu: 0.0,
            processes: Vec::new(),
        });
        group.memory += entry.memory;
        group.cpu += entry.cpu;
        group.processes.push(entry);
    }
    let mut groups: Vec<_> = groups.into_values().collect();
    for group in &mut groups {
        group.processes.sort_by(|a, b| b.memory.cmp(&a.memory).then(a.pid.cmp(&b.pid)));
    }
    groups.sort_by(|a, b| b.memory.cmp(&a.memory).then_with(|| a.name.cmp(&b.name)));
    groups
}

#[cfg(target_os = "macos")]
mod imp {
    use super::Raw;
    use std::time::Duration;

    // libc points at the mach2 crate for the timebase, one more dependency for one call.
    #[allow(deprecated)]
    pub fn processes() -> Option<(Vec<Raw>, u32)> {
        let pids = pids()?;
        // CPU times arrive in Mach ticks: nanoseconds on Intel, not on Apple silicon.
        let mut timebase = libc::mach_timebase_info { numer: 0, denom: 0 };
        if unsafe { libc::mach_timebase_info(&mut timebase) } != 0 || timebase.denom == 0 {
            return None;
        }
        let ticks = |value: u64| {
            Duration::from_nanos((u128::from(value) * u128::from(timebase.numer) / u128::from(timebase.denom)) as u64)
        };
        let mut result = Vec::with_capacity(pids.len());
        let mut unreadable = 0;
        for pid in pids {
            if pid <= 0 {
                continue;
            }
            let mut usage: libc::rusage_info_v2 = unsafe { std::mem::zeroed() };
            let read = unsafe {
                libc::proc_pid_rusage(pid, libc::RUSAGE_INFO_V2, (&mut usage as *mut libc::rusage_info_v2).cast())
            };
            if read != 0 {
                unreadable += 1;
                continue;
            }
            let path = path(pid);
            let name = path
                .as_deref()
                .and_then(|path| path.rsplit('/').next())
                .filter(|name| !name.is_empty())
                .map(str::to_owned)
                .or_else(|| name(pid))
                .unwrap_or_else(|| pid.to_string());
            result.push(Raw {
                pid: pid as u32,
                name,
                path,
                memory: usage.ri_phys_footprint,
                cpu_time: ticks(usage.ri_user_time) + ticks(usage.ri_system_time),
            });
        }
        Some((result, unreadable))
    }

    fn pids() -> Option<Vec<libc::pid_t>> {
        let count = unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) };
        if count <= 0 {
            return None;
        }
        // Room for processes started between the two calls.
        let mut pids = vec![0 as libc::pid_t; count as usize + 64];
        let bytes = (pids.len() * std::mem::size_of::<libc::pid_t>()) as libc::c_int;
        let count = unsafe { libc::proc_listallpids(pids.as_mut_ptr().cast(), bytes) };
        if count <= 0 {
            return None;
        }
        pids.truncate(count as usize);
        Some(pids)
    }

    fn path(pid: libc::pid_t) -> Option<String> {
        let mut buffer = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
        let length = unsafe { libc::proc_pidpath(pid, buffer.as_mut_ptr().cast(), buffer.len() as u32) };
        (length > 0).then(|| String::from_utf8_lossy(&buffer[..length as usize]).into_owned())
    }

    fn name(pid: libc::pid_t) -> Option<String> {
        let mut buffer = [0u8; 256];
        let length = unsafe { libc::proc_name(pid, buffer.as_mut_ptr().cast(), buffer.len() as u32) };
        (length > 0).then(|| String::from_utf8_lossy(&buffer[..length as usize]).into_owned())
    }
}

#[cfg(windows)]
mod imp {
    use super::Raw;
    use std::time::Duration;
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::ProcessStatus::{
        GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX2,
    };
    use windows_sys::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };

    struct Handle(HANDLE);
    impl Drop for Handle {
        fn drop(&mut self) {
            unsafe {
                CloseHandle(self.0);
            }
        }
    }

    fn wide(text: &[u16]) -> String {
        String::from_utf16_lossy(&text[..text.iter().position(|c| *c == 0).unwrap_or(text.len())])
    }

    fn filetime(time: FILETIME) -> Duration {
        // 100-nanosecond intervals.
        Duration::from_nanos(((u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime)) * 100)
    }

    pub fn processes() -> Option<(Vec<Raw>, u32)> {
        let mut result = Vec::new();
        let mut unreadable = 0;
        unsafe {
            let raw = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if raw == INVALID_HANDLE_VALUE {
                return None;
            }
            let snapshot = Handle(raw);
            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut next = Process32FirstW(snapshot.0, &mut entry);
            while next != 0 {
                let pid = entry.th32ProcessID;
                let name = wide(&entry.szExeFile);
                next = Process32NextW(snapshot.0, &mut entry);
                // The idle process is not a program.
                if pid == 0 {
                    continue;
                }
                let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
                if process.is_null() {
                    unreadable += 1;
                    continue;
                }
                let process = Handle(process);
                let mut counters: PROCESS_MEMORY_COUNTERS_EX2 = std::mem::zeroed();
                counters.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX2>() as u32;
                let memory = if GetProcessMemoryInfo(
                    process.0,
                    (&mut counters as *mut PROCESS_MEMORY_COUNTERS_EX2).cast::<PROCESS_MEMORY_COUNTERS>(),
                    counters.cb,
                ) != 0
                {
                    counters.PrivateWorkingSetSize as u64
                } else {
                    // Before Windows 10 1809 there is no private working set.
                    let mut basic: PROCESS_MEMORY_COUNTERS = std::mem::zeroed();
                    basic.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
                    if GetProcessMemoryInfo(process.0, &mut basic, basic.cb) == 0 {
                        unreadable += 1;
                        continue;
                    }
                    basic.WorkingSetSize as u64
                };
                let (mut created, mut exited, mut kernel, mut user): (FILETIME, FILETIME, FILETIME, FILETIME) =
                    std::mem::zeroed();
                let cpu_time = if GetProcessTimes(process.0, &mut created, &mut exited, &mut kernel, &mut user) != 0 {
                    filetime(kernel) + filetime(user)
                } else {
                    Duration::ZERO
                };
                let mut buffer = [0u16; 1024];
                let mut length = buffer.len() as u32;
                let path = (QueryFullProcessImageNameW(process.0, PROCESS_NAME_WIN32, buffer.as_mut_ptr(), &mut length) != 0)
                    .then(|| String::from_utf16_lossy(&buffer[..length as usize]));
                result.push(Raw { pid, name, path, memory, cpu_time });
            }
        }
        Some((result, unreadable))
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod imp {
    pub fn processes() -> Option<(Vec<super::Raw>, u32)> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(pid: u32, name: &str, path: Option<&str>) -> Raw {
        Raw { pid, name: name.into(), path: path.map(str::to_owned), memory: 0, cpu_time: Duration::ZERO }
    }

    #[test]
    fn helpers_count_toward_their_app_and_executables_lose_the_suffix() {
        let helper = raw(2, "Google Chrome Helper (Renderer)", Some(
            "/Applications/Google Chrome.app/Contents/Frameworks/Google Chrome Framework.framework/Helpers/Google Chrome Helper (Renderer).app/Contents/MacOS/Google Chrome Helper (Renderer)",
        ));
        assert_eq!(program(&helper), "Google Chrome");
        assert_eq!(program(&raw(3, "chrome.exe", Some(r"C:\Program Files\Google\Chrome\Application\chrome.exe"))), "chrome");
        assert_eq!(program(&raw(4, "launchd", Some("/sbin/launchd"))), "launchd");
        assert_eq!(program(&raw(5, ".app", None)), ".app");
    }

    #[test]
    fn groups_add_up_and_the_heaviest_comes_first() {
        let entry = |pid, memory, cpu| ProcessEntry { pid, name: format!("p{pid}"), memory, cpu };
        let groups = group(vec![
            ("Small".into(), entry(1, 10, 1.0)),
            ("Big".into(), entry(2, 30, 0.5)),
            ("Big".into(), entry(3, 50, 2.0)),
        ]);
        assert_eq!(groups.iter().map(|g| g.name.as_str()).collect::<Vec<_>>(), ["Big", "Small"]);
        assert_eq!(groups[0].memory, 80);
        assert!((groups[0].cpu - 2.5).abs() < f64::EPSILON);
        assert_eq!(groups[0].processes.iter().map(|p| p.pid).collect::<Vec<_>>(), [3, 2]);
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn this_process_is_listed_with_its_memory() {
        let usage = sample();
        assert!(usage.supported);
        let me = std::process::id();
        let entry = usage
            .groups
            .iter()
            .flat_map(|group| &group.processes)
            .find(|process| process.pid == me)
            .expect("the test process itself is readable");
        assert!(entry.memory > 0);
        assert!(entry.cpu >= 0.0);
    }
}
