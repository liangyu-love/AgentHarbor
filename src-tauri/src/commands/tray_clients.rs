//! The tray's client submenu: every client AgentHarbor connects to its router
//! or relays, Cursor, and the terminal proxy. A check mark means connected;
//! choosing a connected client restores its own settings, and choosing one
//! that is not applies what it used last (or opens the page to choose).
use crate::core::{client_config::ClientStatus, cursor_inject, router, targets::TargetId, terminal_proxy};
use crate::platform::paths::CodexPaths;
use std::path::Path;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Client {
    Target(TargetId),
    CursorIde,
    CursorCli,
    TerminalProxy,
}

const TARGETS: [(TargetId, &str); 5] = [
    (TargetId::ClaudeCode, "claudeCode"),
    (TargetId::OpenCode, "openCode"),
    (TargetId::Pi, "pi"),
    (TargetId::Grok, "grok"),
    (TargetId::Harness, "harness"),
];

impl Client {
    pub(super) fn key(self) -> &'static str {
        match self {
            Client::Target(id) => TARGETS.iter().find(|(target, _)| *target == id).map_or("unknown", |(_, key)| key),
            Client::CursorIde => "cursorIde",
            Client::CursorCli => "cursorCli",
            Client::TerminalProxy => "terminalProxy",
        }
    }

    pub(super) fn from_key(key: &str) -> Option<Self> {
        match key {
            "cursorIde" => Some(Client::CursorIde),
            "cursorCli" => Some(Client::CursorCli),
            "terminalProxy" => Some(Client::TerminalProxy),
            _ => TARGETS.iter().find(|(_, name)| *name == key).map(|(id, _)| Client::Target(*id)),
        }
    }
}

/// One line of the submenu.
#[derive(Clone, Debug, PartialEq)]
pub(super) struct ClientState {
    pub client: Client,
    pub name: String,
    pub on: bool,
    /// The model it uses, or the terminal proxy's address, while on.
    pub detail: Option<String>,
    /// Edited by hand since AgentHarbor wrote it, written for a relay that
    /// changed since, or unreadable: the page explains which.
    pub warn: bool,
}

impl ClientState {
    pub(super) fn label(&self) -> String {
        let mut label = self.name.clone();
        if let Some(detail) = self.detail.as_deref().filter(|detail| self.on && !detail.is_empty()) {
            label = format!("{label} · {detail}");
        }
        if self.warn {
            label.push_str("  ⚠");
        }
        label
    }
}

/// The submenu's title, with how many of the listed clients are connected.
pub(super) fn title(states: &[ClientState], english: bool) -> String {
    let name = if english { "Clients" } else { "客户端接入" };
    if states.is_empty() {
        return name.to_owned();
    }
    let on = states.iter().filter(|state| state.on).count();
    format!("{name}  {on}/{}", states.len())
}

/// A client is listed once it is installed — its settings folder exists —
/// or AgentHarbor already manages it.
fn installed(status: &ClientStatus) -> bool {
    if status.configured || status.resume_pending {
        return true;
    }
    match &status.harness {
        Some(harness) => Path::new(&harness.home).is_dir(),
        None => Path::new(&status.path).parent().is_some_and(Path::is_dir),
    }
}

fn target_state(status: ClientStatus) -> ClientState {
    ClientState {
        client: Client::Target(status.target_id),
        warn: status.configured && (status.conflict || status.stale || status.error.is_some()),
        on: status.configured,
        detail: status.model,
        name: status.name,
    }
}

/// The address without its scheme, short enough for a menu line.
fn proxy_address(url: &str) -> String {
    url.split_once("://").map_or(url, |(_, rest)| rest).trim_end_matches('/').to_owned()
}

/// Reads every client's state. It reads settings files and may ask `claude`
/// its version once, so it runs off the main thread.
pub(super) fn collect(paths: &CodexPaths, english: bool) -> Vec<ClientState> {
    let store = router::load_store(paths).ok();
    let mut states: Vec<ClientState> = super::client_config::manager(paths)
        .list_with(store.as_ref())
        .into_iter()
        .filter(installed)
        .map(target_state)
        .collect();
    let cursor = cursor_inject::load(&paths.app_data_dir);
    if cursor.ide || cursor_inject::ide::installed() {
        states.push(ClientState { client: Client::CursorIde, name: (if english { "Grok Build desktop" } else { "Grok Build 桌面版" }).into(), on: cursor.ide, detail: None, warn: false });
    }
    if cursor_inject::cli::supported() && (cursor.cli || cursor_inject::cli::installed()) {
        states.push(ClientState { client: Client::CursorCli, name: "cursor-agent CLI".into(), on: cursor.cli, detail: None, warn: false });
    }
    if let Ok(proxy) = terminal_proxy::load_status(paths).map_err(|error| log::warn!("tray terminal proxy status: {error}")) {
        if proxy.supported {
            states.push(ClientState {
                client: Client::TerminalProxy,
                name: (if english { "Terminal proxy" } else { "终端代理" }).into(),
                on: proxy.enabled,
                detail: proxy.url.as_deref().map(proxy_address),
                warn: proxy.recovery_required || (proxy.enabled && !proxy.applied),
            });
        }
    }
    states
}

/// What choosing a line did.
pub(super) enum Outcome {
    /// Done: the notification to show.
    Done(String),
    /// Nothing to apply without a choice: the page to open.
    Choose(&'static str),
}

/// Where clients are configured, and their errors explained.
pub(super) const CLIENTS_PAGE: &str = "newapi";
const TERMINAL_PROXY_PAGE: &str = "settings";

/// Turns a client or the terminal proxy over. Cursor has its own switch.
pub(super) async fn toggle(paths: &CodexPaths, client: Client, english: bool) -> Result<Outcome, String> {
    let pick = move |zh: &str, en: &str| if english { en.to_owned() } else { zh.to_owned() };
    match client {
        Client::Target(id) => {
            let store = router::load_store(paths).ok();
            let manager = super::client_config::manager(paths);
            let status = manager
                .list_with(store.as_ref())
                .into_iter()
                .find(|status| status.target_id == id)
                .ok_or("clients.errors.notConfigured")?;
            if status.configured {
                super::client_config::restore_target(paths, id).await?;
                return Ok(Outcome::Done(format!("{} {}", pick("已还原", "Restored"), status.name)));
            }
            let Some(request) = status.request.clone().or_else(|| manager.last_request(id)) else {
                return Ok(Outcome::Choose(CLIENTS_PAGE));
            };
            super::client_config::apply_request(paths, &request).await?;
            Ok(Outcome::Done(format!("{} {} · {}", pick("已接入", "Connected"), status.name, request.model)))
        }
        Client::TerminalProxy => {
            let paths = paths.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let status = terminal_proxy::load_status(&paths)?;
                if status.enabled {
                    terminal_proxy::set(&paths, false, status.url.as_deref().unwrap_or_default(), &status.no_proxy)?;
                    return Ok(Outcome::Done(pick("已关闭终端代理，新开的终端生效", "Terminal proxy is off for new terminals")));
                }
                let Some(url) = status.url.filter(|url| !url.is_empty()) else {
                    return Ok(Outcome::Choose(TERMINAL_PROXY_PAGE));
                };
                terminal_proxy::set(&paths, true, &url, &status.no_proxy)?;
                Ok(Outcome::Done(format!("{} · {}", pick("已开启终端代理，新开的终端生效", "Terminal proxy is on for new terminals"), proxy_address(&url))))
            })
            .await
            .map_err(|_| "settings.terminalProxy.errors.storage".to_owned())?
        }
        Client::CursorIde | Client::CursorCli => Ok(Outcome::Choose(CLIENTS_PAGE)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_client_key_reads_back_as_its_client() {
        let all = TARGETS.iter().map(|(id, _)| Client::Target(*id)).chain([Client::CursorIde, Client::CursorCli, Client::TerminalProxy]);
        for client in all {
            assert_eq!(Client::from_key(client.key()), Some(client));
        }
        assert_eq!(Client::from_key("codex"), None);
    }

    #[test]
    fn a_line_shows_the_model_while_on_and_a_warning_when_it_drifted() {
        let state = |on, warn| ClientState {
            client: Client::Target(TargetId::ClaudeCode),
            name: "Claude Code".into(),
            on,
            detail: Some("claude-opus-5-5".into()),
            warn,
        };
        assert_eq!(state(true, false).label(), "Claude Code · claude-opus-5-5");
        assert_eq!(state(false, false).label(), "Claude Code");
        assert_eq!(state(true, true).label(), "Claude Code · claude-opus-5-5  ⚠");
        assert_eq!(title(&[state(true, false), state(false, false)], false), "客户端接入  1/2");
        assert_eq!(title(&[], true), "Clients");
        assert_eq!(proxy_address("http://127.0.0.1:7890/"), "127.0.0.1:7890");
    }
}
