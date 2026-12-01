//! Owns one `GatewayClient` per saved gateway and keeps the saved list,
//! the live connections and the roster in sync.

use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use serde::Serialize;
use tauri::AppHandle;

use crate::activity::Activity;
use crate::gateway::client::{ConnStatus, EndpointSource, GatewayClient, Hooks};
use crate::gateway::identity::{now_ms, DeviceIdentity, DeviceTokenStore};
use crate::gateways::{self, AcpConfig, ClaudeCodeConfig, CodexConfig, Discovered, GatewayEntry, GatewayStore, HermesConfig, OPENCLAW_GATEWAY_ID};
use crate::openclaw::config::{self, Credential, OpenclawPaths};
use crate::runtime::rooms::{RoomsClient, ROOMS_GATEWAY_ID};
use crate::runtime::{acp::AcpClient, claudecode::ClaudeCodeClient, codex::CodexClient, hermes::HermesClient, Runtime, RuntimeKind};

pub struct Hub {
    app_version: String,
    data_dir: PathBuf,
    identity: Arc<DeviceIdentity>,
    tokens: Arc<DeviceTokenStore>,
    paths: OpenclawPaths,
    store: GatewayStore,
    activity: Arc<Activity>,
    entries: Mutex<Vec<GatewayEntry>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredGateway {
    #[serde(flatten)]
    pub gateway: Discovered,
    /// Id of the saved gateway at this address, if it's already added.
    pub added_as: Option<String>,
}

impl Hub {
    pub fn new(_app: &AppHandle, data_dir: PathBuf, app_version: String, activity: Arc<Activity>) -> anyhow::Result<Arc<Self>> {
        let identity = Arc::new(DeviceIdentity::load_or_create(&data_dir)?);
        let store = GatewayStore::new(&data_dir);
        let entries = store.load();
        Ok(Arc::new(Self {
            app_version,
            data_dir: data_dir.clone(),
            identity,
            tokens: Arc::new(DeviceTokenStore::new(&data_dir)),
            paths: OpenclawPaths::resolve(),
            store,
            activity,
            entries: Mutex::new(entries),
        }))
    }

    pub fn start(&self) {
        let entries = self.entries.lock().unwrap().clone();
        for entry in entries {
            self.spawn(&entry);
        }
        self.spawn_rooms();
    }

    /// The name shown for a gateway: the user's, else derived from its address.
    fn display_name(&self, entry: &GatewayEntry) -> String {
        if !entry.name.trim().is_empty() {
            return entry.name.trim().to_string();
        }
        if let Some(acp) = &entry.acp {
            if !acp.agent_name.trim().is_empty() {
                return acp.agent_name.trim().to_string();
            }
        }
        if entry.kind == RuntimeKind::Hermes && entry.url.is_none() {
            return "Hermes".into();
        }
        if entry.kind == RuntimeKind::Claudecode {
            return "Claude Code".into();
        }
        if entry.kind == RuntimeKind::Codex {
            return "Codex".into();
        }
        match &entry.url {
            Some(url) => gateways::display_name_for(url),
            None => {
                let cfg = config::load_config(&self.paths).ok().flatten();
                let ep = config::resolve_endpoint(cfg.as_ref(), &self.paths);
                if ep.url.is_empty() {
                    "This Mac".into()
                } else {
                    gateways::display_name_for(&ep.url)
                }
            }
        }
    }

    /// A runtime's way to tell Activity what happens on it.
    fn hooks(&self, id: &str, generation: u64) -> Hooks {
        let (a, b, c) = (Arc::downgrade(&self.activity), Arc::downgrade(&self.activity), Arc::downgrade(&self.activity));
        let (gid_b, gid_c) = (id.to_string(), id.to_string());
        Hooks {
            status: Box::new(move |status| { if let Some(a) = a.upgrade() { a.on_status(status, generation); } }),
            event: Box::new(move |name, payload, _frame| { if let Some(b) = b.upgrade() { b.on_event(&gid_b, generation, name, payload); } }),
            connected: Box::new(move || { if let Some(c) = c.upgrade() { c.on_connected(&gid_c, generation); } }),
        }
    }

    /// Rooms are built in: not a saved bot, always there (runtime/rooms).
    fn spawn_rooms(&self) {
        let generation = self.activity.next_generation();
        let rooms = RoomsClient::new(self.data_dir.clone(), self.hooks(ROOMS_GATEWAY_ID, generation));
        rooms.set_bots(self.activity.bots());
        self.activity.set_rooms(rooms.clone());
        let client = Runtime::Rooms(rooms);
        self.activity.attach(generation, client.clone(), "Rooms".into(), true);
        client.start();
    }

    fn spawn(&self, entry: &GatewayEntry) {
        let name = self.display_name(entry);
        let generation = self.activity.next_generation();
        let hooks = self.hooks(&entry.id, generation);
        let credential = self.store.credential(&entry.id);
        let client = match entry.kind {
            RuntimeKind::Openclaw => {
                let source = match &entry.url {
                    None => EndpointSource::OpenclawConfig,
                    Some(url) => EndpointSource::Fixed { url: url.clone() },
                };
                Runtime::OpenClaw(GatewayClient::new(
                    entry.id.clone(),
                    name.clone(),
                    source,
                    credential,
                    self.identity.clone(),
                    self.tokens.clone(),
                    self.paths.clone(),
                    self.app_version.clone(),
                    hooks,
                ))
            }
            RuntimeKind::Hermes => Runtime::Hermes(HermesClient::new(
                entry.id.clone(),
                name.clone(),
                entry.hermes.clone().unwrap_or_default(),
                credential,
                self.data_dir.clone(),
                hooks,
            )),
            RuntimeKind::Acp => Runtime::Acp(AcpClient::new(
                entry.id.clone(),
                name.clone(),
                entry.acp.clone().unwrap_or_default(),
                credential,
                self.data_dir.clone(),
                hooks,
            )),
            RuntimeKind::Claudecode => Runtime::ClaudeCode(ClaudeCodeClient::new(
                entry.id.clone(),
                name.clone(),
                entry.claude.clone().unwrap_or_default(),
                self.data_dir.clone(),
                hooks,
            )),
            RuntimeKind::Codex => Runtime::Codex(CodexClient::new(
                entry.id.clone(),
                name.clone(),
                entry.codex.clone().unwrap_or_default(),
                self.data_dir.clone(),
                hooks,
            )),
            // Never a saved bot: see `spawn_rooms`.
            RuntimeKind::Rooms => return,
        };
        self.activity.attach(generation, client.clone(), name, entry.enabled);
        if entry.enabled {
            client.start();
        }
    }

    pub fn client(&self, id: &str) -> Option<Runtime> {
        self.activity.client(id)
    }

    /// The `~/.openclaw` gateway (Doctor fixes this one).
    pub fn openclaw_client(&self) -> Option<GatewayClient> {
        self.client(OPENCLAW_GATEWAY_ID).and_then(|r| r.as_openclaw().cloned())
    }

    pub fn statuses(&self) -> Vec<ConnStatus> {
        self.activity.clients().iter().map(Runtime::status).collect()
    }

    pub fn reconnect(&self, id: Option<&str>) {
        for client in self.activity.clients().iter() {
            if id.is_none_or(|id| client.id() == id) {
                client.reconnect_now();
            }
        }
    }

    pub fn set_credential(&self, id: &str, credential: Option<Credential>) -> anyhow::Result<()> {
        self.store.set_credential(id, credential.as_ref())?;
        if let Some(client) = self.client(id) {
            client.set_credential_override(credential);
        }
        Ok(())
    }

    /// The address the `~/.openclaw` gateway currently resolves to.
    fn openclaw_url(&self) -> Option<String> {
        let cfg = config::load_config(&self.paths).ok().flatten();
        let url = config::resolve_endpoint(cfg.as_ref(), &self.paths).url;
        (!url.is_empty()).then_some(url)
    }

    fn find_by_url(&self, url: &str) -> Option<String> {
        if self.openclaw_url().is_some_and(|u| gateways::same_endpoint(&u, url)) {
            return Some(OPENCLAW_GATEWAY_ID.into());
        }
        self.entries
            .lock()
            .unwrap()
            .iter()
            .find(|e| e.url.as_deref().is_some_and(|u| gateways::same_endpoint(u, url)))
            .map(|e| e.id.clone())
    }

    pub fn add(&self, url: &str, name: Option<String>, credential: Option<Credential>) -> Result<GatewayEntry, String> {
        let url = gateways::normalize_url(url)?;
        if let Some(existing) = self.find_by_url(&url) {
            let name = self.entries.lock().unwrap().iter().find(|e| e.id == existing).map(|e| self.display_name(e));
            return Err(format!("{} is already added.", name.unwrap_or(url)));
        }
        let entry = GatewayEntry {
            id: format!("gw-{}", &uuid::Uuid::new_v4().simple().to_string()[..10]),
            name: name.map(|n| n.trim().to_string()).unwrap_or_default(),
            url: Some(url),
            enabled: true,
            added_at_ms: now_ms(),
            kind: RuntimeKind::Openclaw,
            acp: None,
            hermes: None,
            claude: None,
            codex: None,
        };
        if credential.is_some() {
            self.store.set_credential(&entry.id, credential.as_ref()).map_err(|e| e.to_string())?;
        }
        {
            let mut saved = self.entries.lock().unwrap();
            let mut entries = saved.clone();
            entries.push(entry.clone());
            self.store.save(&entries).map_err(|e| e.to_string())?;
            *saved = entries;
        }
        self.spawn(&entry);
        Ok(entry)
    }

    /// Connect with an OpenClaw setup code: reuse the gateway at that address
    /// (or add it) and sign in with the code's one-time token. The gateway
    /// then asks for a one-time approval and issues this Mac a device token.
    pub fn use_setup_code(&self, code: &str) -> Result<String, String> {
        let (url, token) = gateways::decode_setup_code(code)?;
        let id = match self.find_by_url(&url) {
            Some(id) => id,
            None => self.add(&url, None, None)?.id,
        };
        let enabled = self.entries.lock().unwrap().iter().find(|e| e.id == id).map(|e| e.enabled).unwrap_or(true);
        if !enabled {
            self.update(&id, None, Some(true))?;
        }
        // Single-use token: keep it in memory only (not in the credentials file).
        let client = self.client(&id).ok_or("gateway went away")?;
        client.set_credential_override(Some(Credential::Bootstrap(token)));
        Ok(id)
    }

    /// Add a Hermes install, an ACP agent, Claude Code or Codex.
    pub fn add_bot(
        &self,
        kind: RuntimeKind,
        name: Option<String>,
        acp: Option<AcpConfig>,
        hermes: Option<HermesConfig>,
        claude: Option<ClaudeCodeConfig>,
        credential: Option<Credential>,
    ) -> Result<GatewayEntry, String> {
        let url = match kind {
            RuntimeKind::Openclaw => return Err("use add() for OpenClaw gateways".into()),
            RuntimeKind::Rooms => return Err("Rooms are built in.".into()),
            RuntimeKind::Hermes => hermes.as_ref().and_then(|h| h.url.clone()),
            RuntimeKind::Acp => acp.as_ref().and_then(|a| a.url.clone()),
            RuntimeKind::Claudecode | RuntimeKind::Codex => None,
        };
        // One Mac, one Claude Code: it follows every session there.
        if kind == RuntimeKind::Claudecode && self.entries.lock().unwrap().iter().any(|e| e.kind == kind) {
            return Err("Claude Code is already added.".into());
        }
        // Likewise Codex. (ACP Codex guys are a different kind, and stay as they are.)
        if kind == RuntimeKind::Codex && self.entries.lock().unwrap().iter().any(|e| e.kind == kind) {
            return Err("Codex is already added.".into());
        }
        if kind == RuntimeKind::Acp {
            let cfg = acp.as_ref().ok_or("missing ACP agent settings")?;
            if cfg.command.as_deref().unwrap_or("").trim().is_empty() && cfg.url.as_deref().unwrap_or("").trim().is_empty() {
                return Err("Tell littleguys how to start the agent (a command) or where it runs (a URL).".into());
            }
        }
        if let Some(url) = &url {
            let dup = self.entries.lock().unwrap().iter().any(|e| {
                // Hermes: one server, many profiles — each profile is its own bot.
                if let (RuntimeKind::Hermes, Some(new), Some(old)) = (kind, hermes.as_ref(), e.hermes.as_ref()) {
                    return e.kind == kind && gateways::same_hermes_target(old, new);
                }
                e.kind == kind
                    && (e.url.as_deref().is_some_and(|u| gateways::same_endpoint(u, url))
                        || e.hermes.as_ref().and_then(|h| h.url.as_deref()).is_some_and(|u| gateways::same_endpoint(u, url))
                        || e.acp.as_ref().and_then(|a| a.url.as_deref()).is_some_and(|u| gateways::same_endpoint(u, url)))
            });
            if dup {
                return Err("That bot is already added.".into());
            }
        }
        let entry = GatewayEntry {
            id: format!(
                "{}-{}",
                match kind {
                    RuntimeKind::Hermes => "hermes",
                    RuntimeKind::Claudecode => "claude",
                    RuntimeKind::Codex => "codex",
                    _ => "acp",
                },
                &uuid::Uuid::new_v4().simple().to_string()[..10]
            ),
            name: name.map(|n| n.trim().to_string()).unwrap_or_default(),
            url: None,
            enabled: true,
            added_at_ms: now_ms(),
            kind,
            acp,
            hermes,
            claude: if kind == RuntimeKind::Claudecode { Some(claude.unwrap_or_default()) } else { None },
            codex: None,
        };
        if credential.is_some() {
            self.store.set_credential(&entry.id, credential.as_ref()).map_err(|e| e.to_string())?;
        }
        {
            let mut saved = self.entries.lock().unwrap();
            let mut entries = saved.clone();
            entries.push(entry.clone());
            self.store.save(&entries).map_err(|e| e.to_string())?;
            *saved = entries;
        }
        self.spawn(&entry);
        Ok(entry)
    }

    pub fn update(&self, id: &str, name: Option<String>, enabled: Option<bool>) -> Result<(), String> {
        let entry = {
            let mut saved = self.entries.lock().unwrap();
            let mut entries = saved.clone();
            let entry = entries.iter_mut().find(|e| e.id == id).ok_or("unknown gateway")?;
            if let Some(name) = &name {
                entry.name = name.trim().to_string();
            }
            if let Some(enabled) = enabled {
                entry.enabled = enabled;
            }
            let entry = entry.clone();
            self.store.save(&entries).map_err(|e| e.to_string())?;
            *saved = entries;
            entry
        };
        let display = self.display_name(&entry);
        if let Some(client) = self.client(id) {
            if name.is_some() {
                client.set_name(display.clone());
            }
            match enabled {
                Some(false) => client.stop(),
                Some(true) => {
                    // A stopped client can't be restarted; replace it.
                    client.stop();
                    self.activity.detach(id);
                    self.spawn(&entry);
                }
                None => {}
            }
        }
        self.activity.set_gateway_meta(id, name.map(|_| display), enabled);
        Ok(())
    }

    /// Change a Claude Code connection's settings; it reconnects with them.
    pub fn configure_claude(&self, id: &str, claude: ClaudeCodeConfig) -> Result<(), String> {
        let entry = {
            let mut saved = self.entries.lock().unwrap();
            let mut entries = saved.clone();
            let entry = entries.iter_mut().find(|e| e.id == id && e.kind == RuntimeKind::Claudecode).ok_or("unknown Claude Code connection")?;
            entry.claude = Some(claude);
            let entry = entry.clone();
            self.store.save(&entries).map_err(|e| e.to_string())?;
            *saved = entries;
            entry
        };
        if let Some(client) = self.client(id) {
            client.stop();
            self.activity.detach(id);
            self.spawn(&entry);
        }
        Ok(())
    }

    /// Sign in to a Hermes on this machine that asks for a username and password: keep both
    /// (the password with the other credentials) and reconnect with them.
    pub fn hermes_sign_in(&self, id: &str, username: &str, password: &str) -> Result<(), String> {
        let username = username.trim();
        if username.is_empty() || password.is_empty() {
            return Err("Enter Hermes' username and password.".into());
        }
        let entry = {
            let mut saved = self.entries.lock().unwrap();
            let mut entries = saved.clone();
            let entry = entries.iter_mut().find(|e| e.id == id && e.kind == RuntimeKind::Hermes).ok_or("unknown Hermes connection")?;
            entry.hermes.get_or_insert_with(HermesConfig::default).username = Some(username.to_string());
            let entry = entry.clone();
            self.store.set_credential(id, Some(&Credential::Password(password.to_string()))).map_err(|e| e.to_string())?;
            self.store.save(&entries).map_err(|e| e.to_string())?;
            *saved = entries;
            entry
        };
        if let Some(client) = self.client(id) {
            client.stop();
            self.activity.detach(id);
            self.spawn(&entry);
        }
        Ok(())
    }

    /// Change a Codex connection's settings. It takes them as it runs, so sessions and
    /// routines carry on.
    pub fn configure_codex(&self, id: &str, codex: CodexConfig) -> Result<(), String> {
        {
            let mut saved = self.entries.lock().unwrap();
            let mut entries = saved.clone();
            let entry = entries.iter_mut().find(|e| e.id == id && e.kind == RuntimeKind::Codex).ok_or("unknown Codex connection")?;
            entry.codex = Some(codex.clone());
            self.store.save(&entries).map_err(|e| e.to_string())?;
            *saved = entries;
        }
        if let Some(Runtime::Codex(client)) = self.client(id) {
            client.set_approvals(codex.approvals);
        }
        Ok(())
    }

    /// Installs the littleguys plugin in Claude Code, then reconnects Claude Code.
    pub async fn install_claude_plugin(&self) -> Result<(), String> {
        crate::runtime::claudecode::install_plugin(&self.data_dir).await?;
        for client in self.activity.clients().iter() {
            if matches!(client, Runtime::ClaudeCode(_)) {
                client.reconnect_now();
            }
        }
        Ok(())
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        if id == OPENCLAW_GATEWAY_ID {
            return Err("Your OpenClaw config's gateway can be turned off, but not removed.".into());
        }
        {
            let mut saved = self.entries.lock().unwrap();
            let mut entries = saved.clone();
            entries.retain(|e| e.id != id);
            self.store.save(&entries).map_err(|e| e.to_string())?;
            *saved = entries;
        }
        if let Some(client) = self.client(id) {
            client.stop();
            // Without this bot, Settings has no switch left for it.
            if matches!(client, Runtime::ClaudeCode(_)) {
                if let Err(e) = crate::limits::set_status_line(&self.data_dir, false) {
                    log::warn!("status line: {e}");
                }
            }
        }

        let _ = self.store.set_credential(id, None);
        // Its message index is only a cache of transcripts that stay where they are.
        crate::runtime::search::forget(&self.data_dir, id);
        self.activity.detach(id);
        Ok(())
    }

    pub async fn discover(&self) -> Vec<DiscoveredGateway> {
        gateways::discover()
            .await
            .into_iter()
            .map(|gateway| DiscoveredGateway { added_as: self.find_by_url(&gateway.url), gateway })
            .collect()
    }
}
