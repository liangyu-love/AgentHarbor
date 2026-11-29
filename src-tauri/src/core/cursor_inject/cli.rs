//! `cursor-agent`: `CURSOR_API_ENDPOINT` points it at the local front. On
//! Windows and macOS the variable is set for the user (the registry, or
//! AgentHarbor's shell file), so every new terminal picks it up; AgentHarbor
//! puts the old value back when it lets go. Elsewhere there is no user-wide
//! place for it, so the command to use is shown instead.
use serde::{Deserialize, Serialize};

use crate::platform::terminal_environment::EnvironmentValue;

pub const VARIABLE: &str = "CURSOR_API_ENDPOINT";

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lease {
    pub(crate) original: Option<EnvironmentValue>,
    pub written: String,
}

/// `cursor-agent` is installed where AgentHarbor looks for it.
pub fn installed() -> bool {
    crate::core::account_sources::cursor::executable().is_some()
}

/// Whether the user-wide variable can be managed here: on Windows and macOS,
/// and not while clients are isolated in a home of their own.
pub fn supported() -> bool {
    cfg!(any(windows, target_os = "macos")) && std::env::var_os("AGENT_HARBOR_CLIENT_HOME").is_none_or(|home| home.is_empty())
}

/// How to run the CLI against the front by hand.
pub fn command(url: &str) -> String {
    if cfg!(windows) {
        format!("$env:{VARIABLE}=\"{url}\"; cursor-agent")
    } else {
        format!("{VARIABLE}={url} cursor-agent")
    }
}

#[cfg(any(windows, target_os = "macos"))]
mod platform {
    use super::*;
    use crate::platform::terminal_environment::{Environment, UserEnvironment};

    pub fn apply(url: &str, held: Option<&Lease>, previous_port: u16) -> Result<Lease, String> {
        let mut environment = UserEnvironment::open(true)?;
        let original = match held {
            Some(lease) => lease.original.clone(),
            // The engine's own address on its previous port, with no lease, is
            // AgentHarbor's, left by a crash: there was nothing before it to
            // put back. Any other value is the user's.
            None => environment.read(VARIABLE)?.filter(|value| {
                !value.text().is_some_and(|text| super::super::left_by_engine(&text, previous_port))
            }),
        };
        let value = EnvironmentValue::string(url);
        if environment.read(VARIABLE)?.as_ref() != Some(&value) {
            environment.write(VARIABLE, Some(&value))?;
            environment.notify();
        }
        Ok(Lease { original, written: url.to_owned() })
    }

    pub fn release(lease: &Lease) -> Result<(), String> {
        let mut environment = UserEnvironment::open(true)?;
        let current = environment.read(VARIABLE)?;
        // A value the user set since is theirs.
        if current.as_ref().and_then(EnvironmentValue::text).as_deref() == Some(lease.written.as_str()) {
            environment.write(VARIABLE, lease.original.as_ref())?;
            environment.notify();
        }
        Ok(())
    }

    pub fn current() -> Option<String> {
        UserEnvironment::open(false).ok()?.read(VARIABLE).ok()??.text()
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod platform {
    use super::*;

    pub fn apply(_url: &str, _held: Option<&Lease>, _previous_port: u16) -> Result<Lease, String> {
        Err("cursor.errors.cliUnsupported".into())
    }

    pub fn release(_lease: &Lease) -> Result<(), String> {
        Ok(())
    }

    pub fn current() -> Option<String> {
        std::env::var(VARIABLE).ok()
    }
}

pub use platform::{apply, current, release};

/// Opens a terminal whose `cursor-agent` uses the front.
pub fn open_terminal(url: &str) -> Result<(), String> {
    #[cfg(any(windows, target_os = "macos"))]
    {
        crate::platform::terminal_environment::open_terminal(&[(VARIABLE.to_owned(), url.to_owned())])
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        crate::platform::process::open_terminal_with_command(&command(url)).map_err(|error| error.to_string())
    }
}
