//! IPC surface for the webviews.

use std::sync::Arc;

use serde_json::Value;
use tauri::{AppHandle, State};

use crate::activity::{Activity, NotifyPrefs, Roster};
use crate::gateway::client::{ConnStatus, RpcError};
use crate::gateways::{AcpConfig, ClaudeCodeConfig, CodexConfig, GatewayEntry, HermesConfig};
use crate::runtime::RuntimeKind;
use crate::updater::{UpdateState, Updates};
use crate::hub::{DiscoveredGateway, Hub};
use crate::openclaw::config::Credential;
use crate::windows::{self, Navigate};

fn credential(kind: Option<String>, value: Option<String>) -> Option<Credential> {
    let value = value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())?;
    Some(match kind.as_deref() {
        Some("password") => Credential::Password(value),
        _ => Credential::Token(value),
    })
}

/// Generic gateway RPC. Typed wrappers live in src/lib/gateway.ts.
#[tauri::command]
pub async fn gw_call(
    hub: State<'_, Arc<Hub>>,
    activity: State<'_, Arc<Activity>>,
    gateway: String,
    method: String,
    params: Option<Value>,
    timeout_ms: Option<u64>,
) -> Result<Value, RpcError> {
    let client = hub
        .client(&gateway)
        .ok_or_else(|| RpcError { code: "UNKNOWN_GATEWAY".into(), message: format!("no gateway {gateway}"), details: None })?;
    let params = params.unwrap_or_else(|| Value::Object(Default::default()));
    // Through Activity: it holds messages queued while a guy works (outbox.rs).
    activity.call(&client, &method, params, timeout_ms.map(std::time::Duration::from_millis)).await
}

#[tauri::command]
pub fn gw_statuses(hub: State<'_, Arc<Hub>>) -> Vec<ConnStatus> {
    hub.statuses()
}

#[tauri::command]
pub fn gw_reconnect(hub: State<'_, Arc<Hub>>, gateway: Option<String>) {
    hub.reconnect(gateway.as_deref());
}

/// Use a pasted gateway token/password (kind = "token" | "password"), or clear
/// it (value = null) to go back to the config's credential.
#[tauri::command]
pub fn gw_set_credential(hub: State<'_, Arc<Hub>>, gateway: String, kind: String, value: Option<String>) -> Result<(), String> {
    hub.set_credential(&gateway, credential(Some(kind), value)).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn gateway_add(
    hub: State<'_, Arc<Hub>>,
    url: String,
    name: Option<String>,
    kind: Option<String>,
    secret: Option<String>,
) -> Result<GatewayEntry, String> {
    hub.add(&url, name, credential(kind, secret))
}

/// Add a Hermes install, an ACP agent, Claude Code or Codex (kind = "hermes" | "acp" | "claudecode" | "codex").
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn bot_add(
    hub: State<'_, Arc<Hub>>,
    kind: RuntimeKind,
    name: Option<String>,
    acp: Option<AcpConfig>,
    hermes: Option<HermesConfig>,
    claude: Option<ClaudeCodeConfig>,
    secret_kind: Option<String>,
    secret: Option<String>,
) -> Result<GatewayEntry, String> {
    hub.add_bot(kind, name, acp, hermes, claude, credential(secret_kind, secret))
}

/// Claude Code on this Mac: `{installed, version, plugin: {enabled, folder} | null}`.
#[tauri::command]
pub async fn claude_code_detect() -> Result<Value, ()> {
    Ok(crate::runtime::claudecode::detect().await)
}

/// Codex on this machine: `{installed, version, sessions}`.
#[tauri::command]
pub async fn codex_detect() -> Result<Value, ()> {
    Ok(crate::runtime::codex::detect().await)
}

/// Install (or repair) the littleguys plugin in Claude Code.
#[tauri::command]
pub async fn claude_code_install_plugin(hub: State<'_, Arc<Hub>>) -> Result<(), String> {
    hub.install_claude_plugin().await
}

#[tauri::command]
pub fn claude_code_configure(hub: State<'_, Arc<Hub>>, id: String, claude: ClaudeCodeConfig) -> Result<(), String> {
    hub.configure_claude(&id, claude)
}

/// Username and password for a Hermes behind its sign-in; reconnects with them.
#[tauri::command]
pub fn hermes_sign_in(hub: State<'_, Arc<Hub>>, id: String, username: String, password: String) -> Result<(), String> {
    hub.hermes_sign_in(&id, &username, &password)
}

#[tauri::command]
pub fn codex_configure(hub: State<'_, Arc<Hub>>, id: String, codex: CodexConfig) -> Result<(), String> {
    hub.configure_codex(&id, codex)
}

/// Launchable agents from the ACP registry (Claude Code, Codex, Gemini CLI, …).
#[tauri::command]
pub async fn acp_registry() -> Result<Vec<crate::runtime::acp::RegistryAgent>, String> {
    crate::runtime::acp::fetch_registry().await
}

/// Hermes on this Mac (running backend) and on the tailnet (API servers).
#[tauri::command]
pub async fn hermes_detect() -> Result<Vec<crate::runtime::hermes::HermesProbe>, ()> {
    use crate::runtime::hermes;
    let mut candidates: Vec<String> = Vec::new();
    // local_backend_url() does short blocking connection checks.
    if let Ok(Some(url)) = tokio::task::spawn_blocking(hermes::local_backend_url).await {
        candidates.push(url);
    }
    candidates.push("http://127.0.0.1:9119".into());
    candidates.push("http://127.0.0.1:8642".into());
    for host in crate::gateways::tailnet_hosts().await {
        candidates.push(format!("http://{host}:8642"));
    }
    candidates.dedup();
    let probes = candidates.iter().map(|u| hermes::probe(u));
    let mut found: Vec<hermes::HermesProbe> = futures_util::future::join_all(probes).await.into_iter().flatten().collect();
    found.dedup_by(|a, b| a.url == b.url);
    Ok(found)
}

/// Connect using an OpenClaw setup code; returns the gateway's id.
#[tauri::command]
pub fn gateway_setup_code(hub: State<'_, Arc<Hub>>, code: String) -> Result<String, String> {
    hub.use_setup_code(&code)
}

#[tauri::command]
pub fn gateway_update(hub: State<'_, Arc<Hub>>, id: String, name: Option<String>, enabled: Option<bool>) -> Result<(), String> {
    hub.update(&id, name, enabled)
}

#[tauri::command]
pub fn gateway_remove(hub: State<'_, Arc<Hub>>, id: String) -> Result<(), String> {
    hub.remove(&id)
}

#[tauri::command]
pub async fn gateways_discover(hub: State<'_, Arc<Hub>>) -> Result<Vec<DiscoveredGateway>, ()> {
    Ok(hub.discover().await)
}

#[tauri::command]
pub fn get_roster(activity: State<'_, Arc<Activity>>) -> Roster {
    activity.roster()
}

#[tauri::command]
pub async fn refresh_roster(activity: State<'_, Arc<Activity>>, gateway: Option<String>) -> Result<Roster, ()> {
    match gateway {
        Some(id) => activity.refresh(&id).await,
        None => activity.refresh_all().await,
    }
    Ok(activity.roster())
}

/// Show or hide a guy (`gatewayId/agentId`) everywhere in littleguys.
#[tauri::command]
pub fn set_guy_hidden(activity: State<'_, Arc<Activity>>, uid: String, hidden: bool) -> Result<(), String> {
    activity.set_guy_hidden(&uid, hidden).map_err(|e| e.to_string())
}

/// Show or hide a guy's steps ("Ran 3 commands…") in their threads.
#[tauri::command]
pub fn set_guy_steps(activity: State<'_, Arc<Activity>>, uid: String, shown: bool) -> Result<(), String> {
    activity.set_guy_steps(&uid, shown).map_err(|e| e.to_string())
}

/// What notifies you about a guy (`gatewayId/agentId`), or with no `uid` about everyone.
#[tauri::command]
pub fn set_notifications(activity: State<'_, Arc<Activity>>, uid: Option<String>, prefs: NotifyPrefs) -> Result<(), String> {
    activity.set_notifications(uid.as_deref(), prefs).map_err(|e| e.to_string())
}

/// Settings → Coder mode (see code.rs); the roster carries them back to every window.
#[tauri::command]
pub fn set_coder_prefs(activity: State<'_, Arc<Activity>>, prefs: crate::code::CoderPrefs) -> Result<(), String> {
    crate::terminal::check_app(prefs.terminal_app.as_deref())?;
    activity.set_coder_prefs(prefs).map_err(|e| e.to_string())
}

/// The terminals on this computer, for Settings → Coder mode's "Open it in".
#[tauri::command]
pub async fn coder_terminals() -> Vec<crate::terminal::Terminal> {
    let saved = crate::code::prefs().terminal_app;
    tauri::async_runtime::spawn_blocking(move || crate::terminal::list(saved.as_deref())).await.unwrap_or_default()
}

/// Open the chosen terminal in the folder a coding thread works in (see terminal.rs). Takes
/// the thread, never a path: the folder is the one its runtime says.
#[tauri::command]
pub async fn open_terminal(hub: State<'_, Arc<Hub>>, gateway: String, session_key: String) -> Result<Value, String> {
    let runtime = hub.client(&gateway).ok_or_else(|| format!("no gateway {gateway}"))?;
    crate::terminal::open_for_thread(&runtime, &session_key).await
}

/// Whether a folder is in a git repo: a `.git` in it or above it, no git run (coder mode's
/// one-time offer).
#[tauri::command]
pub fn in_git_repo(folder: String) -> bool {
    crate::code::repo_root(std::path::Path::new(&folder)).is_some()
}

/// Whether git and the GitHub CLI are on this computer (Settings → Coder mode).
#[tauri::command]
pub async fn coder_tools() -> Value {
    tauri::async_runtime::spawn_blocking(crate::code::tools).await.unwrap_or_default()
}

/// Give a guy (`gatewayId/agentId`) a photo for their face, or `None` to go back
/// to the bot's; kept in littleguys only.
#[tauri::command]
pub fn set_guy_face(activity: State<'_, Arc<Activity>>, uid: String, face: Option<String>) -> Result<(), String> {
    activity.set_guy_face(&uid, face).map_err(|e| e.to_string())
}

/// Save an OpenClaw guy's picture into their workspace (gateways on this Mac only)
/// and return the path for `agents.update {avatar}`; `None` deletes it.
#[tauri::command]
pub fn set_workspace_avatar(
    activity: State<'_, Arc<Activity>>,
    gateway: String,
    agent_id: String,
    face: Option<String>,
) -> Result<Option<String>, String> {
    let workspace = activity.local_workspace(&gateway, &agent_id).ok_or_else(|| format!("Their workspace isn't on this {}.", crate::platform::COMPUTER))?;
    match face {
        Some(face) if crate::activity::is_face(&face) => crate::avatar_file::write(&workspace, &face).map(Some),
        Some(_) => Err(anyhow::anyhow!("That picture can't be used.")),
        None => crate::avatar_file::remove(&workspace).map(|()| None),
    }
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_focused_session(activity: State<'_, Arc<Activity>>, gateway: Option<String>, key: Option<String>) {
    activity.set_focused_session(gateway, key);
}

#[tauri::command]
pub fn open_main(
    app: AppHandle,
    gateway: Option<String>,
    agent_id: Option<String>,
    session_key: Option<String>,
    view: Option<String>,
) {
    let nav = (gateway.is_some() || agent_id.is_some() || session_key.is_some() || view.is_some())
        .then_some(Navigate { gateway_id: gateway, agent_id, session_key, view });
    windows::open_main(&app, nav);
}

#[tauri::command]
pub fn hide_popover(app: AppHandle) {
    windows::hide_popover(&app);
}

#[tauri::command]
pub fn fit_popover(app: AppHandle, height: f64) {
    windows::fit_popover(&app, height);
}

/// Open a folder (an agent workspace) in Finder or File Explorer. Only
/// meaningful when the gateway runs on this computer.
#[tauri::command]
pub fn reveal_path(path: String) -> Result<(), String> {
    let expanded = match path.strip_prefix("~/") {
        Some(rest) => dirs::home_dir().map(|h| h.join(rest)).ok_or("no home dir")?,
        None => std::path::PathBuf::from(&path),
    };
    if !expanded.exists() {
        return Err(format!("{} doesn't exist on this {}", expanded.display(), crate::platform::COMPUTER));
    }
    tauri_plugin_opener::open_path(&expanded, None::<&str>).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn quit(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub fn update_state(updates: State<'_, Arc<Updates>>) -> UpdateState {
    updates.state()
}

/// Check for an update now (and install it if there is one).
#[tauri::command]
pub async fn update_check(app: AppHandle, updates: State<'_, Arc<Updates>>) -> Result<UpdateState, ()> {
    Ok(updates.check(&app).await)
}

/// Relaunch into an installed update.
#[tauri::command]
pub fn update_restart(app: AppHandle) {
    crate::updater::restart(&app);
}
