//! The tray menu: what AgentHarbor is doing, quick ways into the window,
//! the clients it connects (see `tray_clients`) and the app's own switches. Texts follow the interface
//! language. The status lines and check marks are refreshed in place when the
//! pointer reaches the icon, so the menu is current by the time it opens;
//! today's usage is counted off the main thread and at most once a minute.
//! On macOS the menu bar can also show today's cost, CPU and memory beside
//! the icon, kept current by a background refresher.
use crate::core::{autostart, cursor_inject, relay_usage, repository::Repository, router_proxy, routing_runtime, system_cpu, system_memory};
use crate::platform::paths::CodexPaths;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use super::tray_clients::{self, Client, ClientState, Outcome};
use tauri::menu::{CheckMenuItem, IconMenuItem, Menu, MenuBuilder, MenuItem, NativeIcon, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Emitter, Manager, Wry};
use tauri_plugin_notification::NotificationExt;

const TRAY_ID: &str = "main";
const HEADER_ID: &str = "tray_header";
const ROUTER_ID: &str = "tray_router";
const USAGE_ID: &str = "tray_usage";
const MEMORY_ID: &str = "tray_memory";
const CPU_ID: &str = "tray_cpu";
const TITLE_PREFIX: &str = "tray_title:";
const OPEN_MAIN_ID: &str = "tray_open_main";
const NAVIGATE_PREFIX: &str = "tray_navigate:";
const CLIENT_PREFIX: &str = "tray_client:";
const AUTOSTART_ID: &str = "tray_autostart";
const CHECK_UPDATE_ID: &str = "tray_check_update";
const OPEN_DATA_ID: &str = "tray_open_data";
const OPTIMIZE_MEMORY_ID: &str = "tray_optimize_memory";
const QUIT_ID: &str = "tray_quit";

/// Asks the window to show a page; the payload is the route.
const NAVIGATE_EVENT: &str = "tray-navigate";
/// Asks the window to check for an update and show the result.
const CHECK_UPDATE_EVENT: &str = "tray-check-update";
/// A switch flipped from the tray, for pages showing its state.
const SWITCHED_EVENT: &str = "tray-switched";

#[derive(Clone, serde::Serialize)]
struct Switched {
    /// `"cursor"`, `"client"`, `"terminalProxy"` or `"autostart"`.
    switch: &'static str,
    /// The i18n key of a switch that did not change.
    error: Option<String>,
}

fn switched(app: &AppHandle, switch: &'static str, result: Result<(), String>) {
    let error = result.err();
    if error.is_some() {
        // The page explains what is missing, such as the certificate's trust.
        navigate(app, if matches!(switch, "cursor" | "client") { CLIENTS_PAGE } else { "settings" });
    }
    let _ = app.emit(SWITCHED_EVENT, Switched { switch, error });
}

/// The pages the tray opens, in the sidebar's order.
const PAGES: [(&str, &str, &str); 6] = [
    ("overview", "仪表盘", "Dashboard"),
    ("usage", "用量", "Usage"),
    ("accounts", "账号", "Accounts"),
    ("newapi", "模型注入", "Model inject"),
    ("relays", "中转模型", "Relay models"),
    ("settings", "系统设置", "Settings"),
];
/// Where clients and Cursor are set up, and their errors explained.
const CLIENTS_PAGE: &str = tray_clients::CLIENTS_PAGE;
const USAGE_TTL: Duration = Duration::from_secs(60);

fn english() -> bool {
    super::system::ui_language_is_english()
}

fn pick(zh: &'static str, en: &'static str) -> &'static str {
    if english() {
        en
    } else {
        zh
    }
}

/// The menu items whose text or check mark changes while the menu exists.
#[derive(Clone)]
struct Items {
    router: IconMenuItem<Wry>,
    usage: MenuItem<Wry>,
    memory: MenuItem<Wry>,
    cpu: MenuItem<Wry>,
    clients: Submenu<Wry>,
    client_items: Vec<(Client, CheckMenuItem<Wry>)>,
    autostart: Option<CheckMenuItem<Wry>>,
}

static ITEMS: Mutex<Option<Items>> = Mutex::new(None);

/// The clients as last read; `None` until the first read finishes.
static CLIENTS: Mutex<Option<Vec<ClientState>>> = Mutex::new(None);
static READING_CLIENTS: AtomicBool = AtomicBool::new(false);

/// Today's request count and cost, with when it was counted.
static USAGE: Mutex<Option<(Instant, u64, u64)>> = Mutex::new(None);
static COUNTING: AtomicBool = AtomicBool::new(false);

fn paths(app: &AppHandle) -> Option<CodexPaths> {
    let state = app.state::<Mutex<Repository>>();
    let repo = state.lock().ok()?;
    Some(repo.paths().clone())
}

fn router_text() -> String {
    // macOS draws a status dot beside the line; elsewhere the text carries it.
    let dot = |on: bool| if cfg!(target_os = "macos") { "" } else if on { "● " } else { "○ " };
    match router_proxy::running_port() {
        Some(port) => format!("{}{} · {port}", dot(true), pick("本地路由运行中", "Local router running")),
        None => format!("{}{}", dot(false), pick("本地路由未运行", "Local router stopped")),
    }
}

fn router_icon() -> NativeIcon {
    if router_proxy::running_port().is_some() {
        NativeIcon::StatusAvailable
    } else {
        NativeIcon::StatusNone
    }
}

const GIB: f64 = (1u64 << 30) as f64;

/// The memory in use and its share of all memory, as the maintenance page counts it.
fn memory_share() -> Option<(f64, f64, f64)> {
    let memory = system_memory::status().memory?;
    (memory.total > 0).then(|| {
        let used = memory.in_use as f64;
        (used / GIB, memory.total as f64 / GIB, used / memory.total as f64 * 100.0)
    })
}

fn memory_text() -> String {
    match memory_share() {
        Some((used, total, share)) => format!("{} {used:.1} / {total:.0} GB · {share:.0}%", pick("内存", "Memory")),
        None => pick("内存：无法读取", "Memory: unavailable").to_owned(),
    }
}

fn cpu_text(share: Option<f64>) -> String {
    match share {
        Some(share) => format!("CPU {share:.0}%"),
        None => pick("CPU 读取中…", "CPU: reading…").to_owned(),
    }
}

/// What the menu bar shows beside the icon (macOS); today's cost by default.
#[derive(Clone, Copy, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TitleParts {
    pub cost: bool,
    pub cpu: bool,
    pub memory: bool,
}

impl Default for TitleParts {
    fn default() -> Self {
        Self { cost: true, cpu: false, memory: false }
    }
}

const TITLE_FILE: &str = "tray-title.json";
/// The parts the menu bar shows, in the order shown.
const TITLE_PARTS: [(&str, &str, &str); 3] = [("cost", "今日花费", "Today's cost"), ("cpu", "CPU 占用", "CPU load"), ("memory", "内存占用", "Memory use")];

fn title_parts(app: &AppHandle) -> TitleParts {
    paths(app)
        .and_then(|paths| std::fs::read(paths.app_data_dir.join(TITLE_FILE)).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn save_title_parts(app: &AppHandle, parts: TitleParts) {
    let Some(paths) = paths(app) else { return };
    let saved = serde_json::to_vec(&parts)
        .map_err(|error| error.to_string())
        .and_then(|bytes| std::fs::write(paths.app_data_dir.join(TITLE_FILE), bytes).map_err(|error| error.to_string()));
    if let Err(error) = saved {
        log::warn!("saving the menu bar parts failed: {error}");
    }
}

fn part_on(parts: TitleParts, name: &str) -> bool {
    match name {
        "cost" => parts.cost,
        "cpu" => parts.cpu,
        _ => parts.memory,
    }
}

/// The short text beside the icon: `$1.24  CPU 23%  内存 70%`.
pub fn title_text(parts: TitleParts, cost: Option<f64>, cpu: Option<f64>, memory: Option<f64>, english: bool) -> String {
    let mut shown = Vec::new();
    if parts.cost {
        shown.push(cost.map_or_else(|| "$–".to_owned(), |cost| format!("${cost:.2}")));
    }
    if parts.cpu {
        shown.push(cpu.map_or_else(|| "CPU –".to_owned(), |cpu| format!("CPU {cpu:.0}%")));
    }
    if parts.memory {
        let label = if english { "MEM" } else { "内存" };
        shown.push(memory.map_or_else(|| format!("{label} –"), |share| format!("{label} {share:.0}%")));
    }
    shown.join("  ")
}

fn usage_text() -> String {
    let counted = USAGE.lock().ok().and_then(|usage| *usage);
    match counted {
        Some((_, requests, cost_micros)) => {
            let cost = relay_usage::micros_to_usd(cost_micros);
            if english() {
                format!("Today: {requests} requests · ${cost:.2}")
            } else {
                format!("今日 {requests} 次请求 · ${cost:.2}")
            }
        }
        None => pick("今日用量统计中…", "Counting today's usage…").to_owned(),
    }
}

fn today_cost() -> Option<f64> {
    let counted = USAGE.lock().ok().and_then(|usage| *usage)?;
    Some(relay_usage::micros_to_usd(counted.2))
}

fn cached_clients() -> Option<Vec<ClientState>> {
    CLIENTS.lock().ok().and_then(|clients| clients.clone())
}

/// Reads the clients again off the main thread, then updates the submenu in
/// place, or builds the menu again when a client appeared or went away.
fn read_clients(app: &AppHandle) {
    if READING_CLIENTS.swap(true, Ordering::AcqRel) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let states = paths(&app).map(|paths| tray_clients::collect(&paths, english())).unwrap_or_default();
        let listed = |states: &[ClientState]| states.iter().map(|state| state.client).collect::<Vec<_>>();
        let changed = CLIENTS
            .lock()
            .map(|mut clients| {
                let changed = clients.as_deref().is_none_or(|old| listed(old) != listed(&states));
                *clients = Some(states);
                changed
            })
            .unwrap_or(false);
        READING_CLIENTS.store(false, Ordering::Release);
        if changed {
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || rebuild_tray_menu(&handle));
        } else {
            update_items(&app);
        }
    });
}

fn autostart_on(status: &autostart::AutostartStatus) -> bool {
    status.enabled && !status.blocked
}

pub fn create_tray_menu(app: &AppHandle) -> Result<Menu<Wry>, String> {
    build(app).map_err(|error| error.to_string())
}

fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let version = app.package_info().version.to_string();
    let header = MenuItem::with_id(app, HEADER_ID, format!("AgentHarbor v{version}"), false, None::<&str>)?;
    let router = IconMenuItem::with_id_and_native_icon(app, ROUTER_ID, router_text(), false, Some(router_icon()), None::<&str>)?;
    let usage = MenuItem::with_id(app, USAGE_ID, usage_text(), false, None::<&str>)?;
    let memory = MenuItem::with_id(app, MEMORY_ID, memory_text(), false, None::<&str>)?;
    let cpu = MenuItem::with_id(app, CPU_ID, cpu_text(system_cpu::usage()), false, None::<&str>)?;
    let mac = cfg!(target_os = "macos");
    let open = MenuItem::with_id(app, OPEN_MAIN_ID, pick("打开 AgentHarbor", "Open AgentHarbor"), true, mac.then_some("Cmd+O"))?;
    let mut pages = SubmenuBuilder::new(app, pick("前往页面", "Go to"));
    for (route, zh, en) in PAGES {
        let label = if english() { en } else { zh };
        let shortcut = (mac && route == "settings").then_some("Cmd+,");
        pages = pages.item(&MenuItem::with_id(app, format!("{NAVIGATE_PREFIX}{route}"), label, true, shortcut)?);
    }
    let pages = pages.build()?;

    let states = cached_clients();
    if states.is_none() {
        read_clients(app);
    }
    let states = states.unwrap_or_default();
    let mut client_menu = SubmenuBuilder::new(app, tray_clients::title(&states, english()));
    let mut client_items = Vec::new();
    for state in &states {
        if state.client == Client::TerminalProxy && !client_items.is_empty() {
            client_menu = client_menu.separator();
        }
        let item = CheckMenuItem::with_id(app, format!("{CLIENT_PREFIX}{}", state.client.key()), state.label(), true, state.on, None::<&str>)?;
        client_menu = client_menu.item(&item);
        client_items.push((state.client, item));
    }
    if client_items.is_empty() {
        let reading = pick("正在查找客户端…", "Looking for clients…");
        client_menu = client_menu.item(&MenuItem::with_id(app, "tray_clients_reading", reading, false, None::<&str>)?);
    }
    client_menu = client_menu.separator().item(&MenuItem::with_id(
        app,
        format!("{NAVIGATE_PREFIX}{CLIENTS_PAGE}"),
        pick("管理客户端…", "Manage clients…"),
        true,
        None::<&str>,
    )?);
    let clients = client_menu.build()?;
    let startup = autostart::status();
    let autostart = startup
        .supported
        .then(|| CheckMenuItem::with_id(app, AUTOSTART_ID, pick("开机自启", "Start at sign-in"), true, autostart_on(&startup), None::<&str>))
        .transpose()?;
    let check_update = MenuItem::with_id(app, CHECK_UPDATE_ID, pick("检查更新", "Check for updates"), true, None::<&str>)?;
    let open_data = MenuItem::with_id(app, OPEN_DATA_ID, pick("打开数据目录", "Open data folder"), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, QUIT_ID, pick("退出 AgentHarbor", "Quit AgentHarbor"), true, mac.then_some("Cmd+Q"))?;

    let mut menu = MenuBuilder::new(app)
        .item(&header)
        .item(&router)
        .item(&usage)
        .item(&memory)
        .item(&cpu)
        .separator()
        .item(&open)
        .item(&pages)
        .separator()
        .item(&clients)
        .separator();
    // Only macOS shows text beside a tray icon.
    if mac {
        let parts = title_parts(app);
        let mut shown = SubmenuBuilder::new(app, pick("菜单栏显示", "Show in menu bar"));
        for (name, zh, en) in TITLE_PARTS {
            let label = if english() { en } else { zh };
            shown = shown.item(&CheckMenuItem::with_id(app, format!("{TITLE_PREFIX}{name}"), label, true, part_on(parts, name), None::<&str>)?);
        }
        menu = menu.item(&shown.build()?);
    }
    if let Some(autostart) = &autostart {
        menu = menu.item(autostart);
    }
    menu = menu.item(&check_update).item(&open_data);
    // Releasing memory works on Windows and macOS; elsewhere the menu has no item.
    if cfg!(any(windows, target_os = "macos")) {
        menu = menu.item(&MenuItem::with_id(app, OPTIMIZE_MEMORY_ID, pick("优化内存", "Optimize memory"), true, None::<&str>)?);
    }
    let menu = menu.separator().item(&quit).build()?;
    if let Ok(mut items) = ITEMS.lock() {
        *items = Some(Items { router, usage, memory, cpu, clients, client_items, autostart });
    }
    Ok(menu)
}

/// Builds the menu again, for a new interface language.
pub fn rebuild_tray_menu(app: &AppHandle) {
    let Ok(menu) = create_tray_menu(app) else {
        return;
    };
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_menu(Some(menu));
    }
}

/// Brings the status lines and check marks up to date in place, and counts
/// today's usage again once the last count is a minute old.
pub fn refresh_tray_menu(app: &AppHandle) {
    count_usage_if_stale(app);
    read_clients(app);
    update_items(app);
}

fn count_usage_if_stale(app: &AppHandle) {
    let stale = USAGE
        .lock()
        .map(|usage| usage.is_none_or(|(at, _, _)| at.elapsed() >= USAGE_TTL))
        .unwrap_or(false);
    if stale && !COUNTING.swap(true, Ordering::AcqRel) {
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let state = app.state::<Mutex<Repository>>();
            match super::usage::today_totals(&state) {
                Ok(today) => {
                    if let Ok(mut usage) = USAGE.lock() {
                        *usage = Some((Instant::now(), today.request_count, today.cost_micros));
                    }
                }
                Err(error) => log::warn!("tray usage count failed: {error}"),
            }
            COUNTING.store(false, Ordering::Release);
            update_items(&app);
        });
    }
}

/// Keeps the menu bar text current: every two seconds while it shows CPU or
/// memory, every half minute for the cost alone, and idle when it shows nothing.
pub fn spawn_refresher(app: &AppHandle) {
    if !cfg!(target_os = "macos") {
        return;
    }
    // The first CPU reading is the baseline the next one is measured against.
    let _ = system_cpu::usage();
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            let parts = title_parts(&app);
            if parts.cost {
                count_usage_if_stale(&app);
            }
            update_items(&app);
            let fast = parts.cpu || parts.memory;
            tokio::time::sleep(Duration::from_secs(if fast { 2 } else { 30 })).await;
        }
    });
}

fn update_items(app: &AppHandle) {
    let states = cached_clients().unwrap_or_default();
    let startup = autostart::status();
    // Off the main thread each setter waits for the main thread to run it, and
    // the main thread takes this lock to build or refresh the menu: holding it
    // across the setters would deadlock the two.
    let Some(items) = ITEMS.lock().ok().and_then(|items| items.clone()) else {
        return;
    };
    let cpu = system_cpu::usage();
    let memory = memory_share();
    let _ = items.router.set_text(router_text());
    let _ = items.router.set_native_icon(Some(router_icon()));
    let _ = items.usage.set_text(usage_text());
    let _ = items.memory.set_text(memory_text());
    let _ = items.cpu.set_text(cpu_text(cpu));
    let _ = items.clients.set_text(tray_clients::title(&states, english()));
    for (client, item) in &items.client_items {
        if let Some(state) = states.iter().find(|state| state.client == *client) {
            let _ = item.set_text(state.label());
            let _ = item.set_checked(state.on);
        }
    }
    if let Some(autostart) = &items.autostart {
        let _ = autostart.set_checked(autostart_on(&startup));
    }
    if cfg!(target_os = "macos") {
        if let Some(tray) = app.tray_by_id(TRAY_ID) {
            let text = title_text(title_parts(app), today_cost(), cpu, memory.map(|(_, _, share)| share), english());
            let _ = tray.set_title(if text.is_empty() { None } else { Some(text) });
        }
    }
}

/// Shows or hides one part of the menu bar text, and redraws it at once.
fn toggle_title_part(app: &AppHandle, name: &str) {
    let mut parts = title_parts(app);
    match name {
        "cost" => parts.cost = !parts.cost,
        "cpu" => parts.cpu = !parts.cpu,
        "memory" => parts.memory = !parts.memory,
        _ => return,
    }
    save_title_parts(app, parts);
    if parts.cost {
        count_usage_if_stale(app);
    }
    update_items(app);
}

fn navigate(app: &AppHandle, route: &str) {
    let _ = super::hotspot::focus_main_window(app.clone());
    let _ = app.emit(NAVIGATE_EVENT, route);
}

fn notify(app: &AppHandle, body: &str) {
    if let Err(error) = app.notification().builder().title("AgentHarbor").body(body).show() {
        log::warn!("tray notification failed: {error}");
    }
}

/// Turns Cursor's IDE or CLI injection over from its saved state; the item
/// shows the result once it is settled.
fn switch_cursor(app: &AppHandle, ide: bool) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let Some(paths) = paths(&app) else {
            return;
        };
        let (on, result) = {
            let _guard = routing_runtime::mutation_guard().await;
            let settings = cursor_inject::load(&paths.app_data_dir);
            let on = !if ide { settings.ide } else { settings.cli };
            let result = if ide {
                cursor_inject::set_ide(&paths, on).await
            } else {
                cursor_inject::set_cli(&paths, on).await
            };
            (on, result)
        };
        if result.is_ok() {
            notify(
                &app,
                match (ide, on) {
                    (true, true) => pick("已写入 Grok Build 设置，重启 Grok Build 后生效", "Grok Build's settings are written; restart Grok Build to use them"),
                    (true, false) => pick("已还原 Grok Build 设置", "Grok Build's settings are restored"),
                    (false, true) => pick("已设置 CURSOR_API_ENDPOINT，新开的终端生效", "CURSOR_API_ENDPOINT is set for new terminals"),
                    (false, false) => pick("已还原 CURSOR_API_ENDPOINT", "CURSOR_API_ENDPOINT is restored"),
                },
            );
        }
        switched(&app, "cursor", result);
        read_clients(&app);
    });
}

/// Connects or restores a client, or turns the terminal proxy over.
fn switch_client(app: &AppHandle, client: Client) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let Some(paths) = paths(&app) else {
            return;
        };
        let switch = if client == Client::TerminalProxy { "terminalProxy" } else { "client" };
        match tray_clients::toggle(&paths, client, english()).await {
            Ok(Outcome::Done(message)) => {
                notify(&app, &message);
                switched(&app, switch, Ok(()));
            }
            Ok(Outcome::Choose(route)) => navigate(&app, route),
            Err(error) => switched(&app, switch, Err(error)),
        }
        read_clients(&app);
    });
}

/// A login item turned off in System Settings comes back only there, which
/// turning it on opens.
fn switch_autostart(app: &AppHandle) {
    let startup = autostart::status();
    let enabled = startup.blocked || !startup.enabled;
    switched(app, "autostart", autostart::set(enabled).map(drop));
    update_items(app);
}

pub fn handle_tray_menu_event(app: &AppHandle, event_id: &str) {
    if let Some(route) = event_id.strip_prefix(NAVIGATE_PREFIX) {
        navigate(app, route);
        return;
    }
    if let Some(part) = event_id.strip_prefix(TITLE_PREFIX) {
        toggle_title_part(app, part);
        return;
    }
    if let Some(client) = event_id.strip_prefix(CLIENT_PREFIX).and_then(Client::from_key) {
        match client {
            Client::CursorIde => switch_cursor(app, true),
            Client::CursorCli => switch_cursor(app, false),
            _ => switch_client(app, client),
        }
        return;
    }
    match event_id {
        OPEN_MAIN_ID => {
            let _ = super::hotspot::focus_main_window(app.clone());
        }
        AUTOSTART_ID => switch_autostart(app),
        CHECK_UPDATE_ID => {
            let _ = super::hotspot::focus_main_window(app.clone());
            let _ = app.emit(CHECK_UPDATE_EVENT, ());
        }
        OPEN_DATA_ID => {
            if let Some(paths) = paths(app) {
                let folder = paths.app_data_dir.to_string_lossy().into_owned();
                if let Err(error) = super::system::open_path(folder) {
                    log::warn!("opening the data folder failed: {error}");
                }
            }
        }
        OPTIMIZE_MEMORY_ID => crate::commands::memory::optimize_from_tray(app),
        QUIT_ID => crate::commands::desktop_exit::request_exit(app, crate::commands::desktop_exit::ExitIntent::Quit),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_tray_page_is_a_route_the_window_knows() {
        let routes = include_str!("../../../src/types/navigation.ts");
        for (route, _, _) in PAGES {
            assert!(routes.contains(&format!("\"{route}\"")), "{route}");
        }
        assert!(PAGES.iter().any(|(route, _, _)| *route == CLIENTS_PAGE));
    }

    #[test]
    fn the_menu_bar_text_shows_the_chosen_parts_in_order() {
        let all = TitleParts { cost: true, cpu: true, memory: true };
        assert_eq!(title_text(all, Some(1.237), Some(23.4), Some(70.2), false), "$1.24  CPU 23%  内存 70%");
        assert_eq!(title_text(all, Some(0.0), Some(5.0), Some(41.0), true), "$0.00  CPU 5%  MEM 41%");
        assert_eq!(title_text(TitleParts::default(), None, Some(9.0), None, false), "$–", "cost alone by default, a dash until counted");
        assert_eq!(title_text(TitleParts { cost: false, cpu: false, memory: false }, Some(1.0), None, None, false), "");
        let partial: TitleParts = serde_json::from_str(r#"{"cpu":true}"#).unwrap();
        assert_eq!(partial, TitleParts { cost: true, cpu: true, memory: false }, "missing fields keep their defaults");
    }
}
