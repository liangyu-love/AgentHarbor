//! How busy the whole machine's processors are, as Activity Monitor's CPU
//! load shows it: busy time over all time between two readings of the
//! kernel's tick counters, across every core.
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Busy and total ticks since boot, summed over every core.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Ticks {
    pub busy: u64,
    pub total: u64,
}

/// The share of time busy between two readings, 0 to 100; `None` when no
/// time was counted between them, or the counters started over.
pub fn busy_percent(before: Ticks, after: Ticks) -> Option<f64> {
    let total = after.total.checked_sub(before.total)?;
    // Under load the busy and idle counters are not read at one instant, so
    // busy time can come out a few ticks behind: count that as none.
    let busy = after.busy.saturating_sub(before.busy);
    (total > 0).then(|| (busy as f64 / total as f64 * 100.0).clamp(0.0, 100.0))
}

/// The last reading, and the share it gave against the one before.
static LAST: Mutex<Option<(Instant, Ticks, Option<f64>)>> = Mutex::new(None);
/// Readings closer together than this are too short to mean much; the last share stands.
const MIN_SPAN: Duration = Duration::from_millis(400);

/// The machine's CPU use since the last call (or the last share, when that
/// call was moments ago). The first call only takes a reading.
pub fn usage() -> Option<f64> {
    let now = imp::ticks()?;
    let mut last = LAST.lock().ok()?;
    match *last {
        Some((at, _, share)) if at.elapsed() < MIN_SPAN => share,
        previous => {
            // A reading that gives no share keeps the last one shown.
            let share = previous.and_then(|(_, before, shown)| busy_percent(before, now).or(shown));
            *last = Some((Instant::now(), now, share));
            share
        }
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use super::Ticks;

    // libc points at the mach2 crate for this, one more dependency for one call.
    #[allow(deprecated)]
    pub fn ticks() -> Option<Ticks> {
        let mut info: libc::host_cpu_load_info = unsafe { std::mem::zeroed() };
        let mut count = (std::mem::size_of::<libc::host_cpu_load_info>() / std::mem::size_of::<libc::integer_t>()) as libc::mach_msg_type_number_t;
        let status = unsafe {
            libc::host_statistics(libc::mach_host_self(), libc::HOST_CPU_LOAD_INFO, (&mut info as *mut libc::host_cpu_load_info).cast(), &mut count)
        };
        if status != libc::KERN_SUCCESS {
            return None;
        }
        let [user, system, idle, nice] = info.cpu_ticks.map(u64::from);
        Some(Ticks { busy: user + system + nice, total: user + system + idle + nice })
    }
}

#[cfg(windows)]
mod imp {
    use super::Ticks;
    use windows_sys::Win32::Foundation::FILETIME;
    use windows_sys::Win32::System::Threading::GetSystemTimes;

    fn value(time: FILETIME) -> u64 {
        (u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime)
    }

    pub fn ticks() -> Option<Ticks> {
        let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
        let (mut idle, mut kernel, mut user) = (zero, zero, zero);
        if unsafe { GetSystemTimes(&mut idle, &mut kernel, &mut user) } == 0 {
            return None;
        }
        // Kernel time includes the idle time.
        let total = value(kernel) + value(user);
        Some(Ticks { busy: total.saturating_sub(value(idle)), total })
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod imp {
    pub fn ticks() -> Option<super::Ticks> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_share_is_busy_time_over_all_time_between_readings() {
        let before = Ticks { busy: 100, total: 400 };
        assert_eq!(busy_percent(before, Ticks { busy: 150, total: 600 }), Some(25.0));
        assert_eq!(busy_percent(before, before), None, "no time passed");
        assert_eq!(busy_percent(before, Ticks { busy: 50, total: 300 }), None, "counters started over");
        assert_eq!(busy_percent(before, Ticks { busy: 98, total: 500 }), Some(0.0), "busy read a little behind");
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn the_machine_reports_a_share_after_two_readings() {
        assert!(imp::ticks().is_some());
        // A loaded machine (the whole suite running) can count no time in one
        // short span; a few spans give it room.
        let _ = usage();
        let share = (0..5)
            .find_map(|_| {
                std::thread::sleep(MIN_SPAN + Duration::from_millis(100));
                usage()
            })
            .expect("later readings give a share");
        assert!((0.0..=100.0).contains(&share), "{share}");
    }
}
