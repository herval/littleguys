// "Add a bot" tabs for runtimes other than OpenClaw: Hermes, Claude Code, Codex and ACP agents.
import { Check, ChevronRight, Folder, Laptop, Network, RefreshCw, Terminal } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { COMPUTER } from "../lib/platform";
import claudeFace from "../../src-tauri/assets/claude-code.svg";
import { core, errorMessage, isTauri, listen } from "../lib/ipc";
import { isAcpCodexHere } from "../lib/limits";
import type { AgentSetupLine, ClaudeCodeProbe, CodexProbe, HermesConfig, HermesProbe, RegistryAgent, SetupAgent } from "../lib/types";
import { useApp } from "../stores/app";
import { openExternal } from "../ui/openExternal";
import { Button, Field, inputBase, inputClass, Spinner } from "../ui/kit";
import { HermesSignInFields } from "./GatewayFix";

const sectionTitle = "mb-2 block text-[11px] font-semibold uppercase tracking-wide text-[var(--color-ink-3)]";

/** For addresses, commands and names the server matches exactly (Hermes profiles are case-sensitive). */
const verbatim = { autoCapitalize: "off", autoCorrect: "off", spellCheck: false } as const;

// ---- Hermes ------------------------------------------------------------------

export function HermesTab({ onAdded }: { onAdded: (id: string) => void }) {
  const [found, setFound] = useState<HermesProbe[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [keyFor, setKeyFor] = useState<string | null>(null);
  const [mode, setMode] = useState<"local" | "api">("api");
  // Another profile usually lives on a server that's already added: start from its address.
  const knownServer = useApp((s) => {
    const g = s.roster.gateways.find((g) => g.status.kind === "hermes" && g.status.mode === "remote" && g.status.url);
    return g?.status.url?.replace(/\/p\/.*$/, "") ?? "";
  });
  const [url, setUrl] = useState(knownServer);
  const [apiKey, setApiKey] = useState("");
  const [profile, setProfile] = useState("");

  const search = useCallback(async () => {
    setSearching(true);
    try {
      setFound(await core.bots.hermesDetect());
    } catch {
      setFound([]);
    } finally {
      setSearching(false);
    }
  }, []);
  useEffect(() => {
    search();
  }, [search]);

  const add = async (hermes: HermesConfig, secret?: { kind: "token" | "password"; value: string }) => {
    setBusy(true);
    setError(null);
    try {
      const entry = await core.bots.addHermes(hermes, undefined, secret);
      onAdded(entry.id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className={sectionTitle.replace("mb-2 block ", "")}>Found</span>
        <button
          onClick={search}
          disabled={searching}
          className="flex items-center gap-1 text-[11.5px] text-[var(--color-ink-3)] hover:text-[var(--color-ink)] disabled:opacity-50"
        >
          <RefreshCw size={11} className={searching ? "animate-spin" : ""} /> Search again
        </button>
      </div>
      <div className="rounded-xl border border-[var(--color-line)]">
        {found === null ? (
          <div className="flex items-center gap-2 px-3.5 py-4 text-[12.5px] text-[var(--color-ink-3)]">
            <Spinner /> Looking for Hermes on this {COMPUTER} and your tailnet…
          </div>
        ) : found.length === 0 ? (
          <p className="px-3.5 py-4 text-[12.5px] text-[var(--color-ink-3)]">
            No Hermes found. On this {COMPUTER}, start it with <span className="font-mono">hermes serve</span>. For another machine, turn on its API
            server (<span className="font-mono">API_SERVER_ENABLED=true</span> and an <span className="font-mono">API_SERVER_KEY</span> in{" "}
            <span className="font-mono">~/.hermes/.env</span>) and add it below.
          </p>
        ) : (
          found.map((h, i) => (
            <div key={h.url} className={`px-3.5 py-2.5 ${i ? "border-t border-[var(--color-line)]" : ""}`}>
              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-chip)] text-[var(--color-ink-2)]">
                  {h.mode === "local" ? <Laptop size={15} /> : <Network size={15} />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    {h.mode === "local" ? `Hermes on this ${COMPUTER}` : `Hermes API server`}
                    {h.version && <span className="ml-1.5 text-[11px] font-normal text-[var(--color-ink-3)]">v{h.version}</span>}
                  </p>
                  <p className="truncate font-mono text-[11px] text-[var(--color-ink-3)]">{h.url}</p>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  onClick={() =>
                    h.mode === "api" || h.authRequired ? setKeyFor(keyFor === h.url ? null : h.url) : add({ mode: "local", url: h.url })
                  }
                >
                  Add
                </Button>
              </div>
              {keyFor === h.url && h.mode === "local" && (
                <div className="mt-2 pl-11">
                  <HermesSignInFields
                    busy={busy}
                    onSignIn={(username, password) => add({ mode: "local", url: h.url, username }, { kind: "password", value: password })}
                  />
                  <p className="mt-1 text-[11.5px] text-[var(--color-ink-3)]">It asks for the username and password of its dashboard login.</p>
                </div>
              )}
              {keyFor === h.url && h.mode === "api" && (
                <div className="mt-2 flex gap-2 pl-11">
                  <input
                    type="password"
                    className={inputClass}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="API_SERVER_KEY from that machine's ~/.hermes/.env"
                  />
                  <Button variant="primary" disabled={busy || !apiKey.trim()} onClick={() => add({ mode: "api", url: h.url }, { kind: "token", value: apiKey.trim() })}>
                    Connect
                  </Button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <div className="mt-5">
        <span className={sectionTitle}>Or enter one</span>
        <div className="space-y-2">
          <div className="flex gap-2">
            <select className={`${inputBase} w-auto`} value={mode} onChange={(e) => setMode(e.target.value as "local" | "api")}>
              <option value="api">Remote API server</option>
              <option value="local">This {COMPUTER} (hermes serve)</option>
            </select>
            <input
              className={inputClass}
              {...verbatim}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder={mode === "api" ? "http://studio.your-tailnet.ts.net:8642" : "http://127.0.0.1:9119 (optional)"}
            />
          </div>
          <div className="flex gap-2">
            {mode === "api" && (
              <input type="password" className={inputClass} value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="API key" />
            )}
            <input className={`${inputBase} w-40`} {...verbatim} value={profile} onChange={(e) => setProfile(e.target.value)} placeholder="Profile (optional)" />
          </div>
          <Button
            variant="primary"
            disabled={busy || (mode === "api" && (!url.trim() || !apiKey.trim()))}
            onClick={() =>
              add({ mode, url: url.trim() || null, profile: profile.trim() || null }, mode === "api" ? { kind: "token", value: apiKey.trim() } : undefined)
            }
          >
            {busy && <Spinner size={11} />} Add Hermes
          </Button>
        </div>
      </div>
      {error && <p className="mt-3 text-[12.5px] text-[var(--color-bad)]">{error}</p>}
      <p className="mt-4 text-[11.5px] text-[var(--color-ink-3)]">Each Hermes profile shows up as its own little guy.</p>
    </div>
  );
}

// ---- Installing and signing in (Claude Code, Codex) -------------------------------

const SETUP: Record<SetupAgent, { name: string; maker: string; signIn: string }> = {
  claude: { name: "Claude Code", maker: "Anthropic", signIn: "Sign in to Claude" },
  codex: { name: "Codex", maker: "OpenAI", signIn: "Sign in with ChatGPT" },
};

function notInstalled(agent: SetupAgent) {
  return `Not on this ${COMPUTER} yet. Install puts it in your home folder with ${SETUP[agent].maker}'s own installer.`;
}

/**
 * Installing an agent that isn't on this computer yet, then signing in to it: the vendor's
 * installer, then the CLI's own browser sign-in (src-tauri/src/agent_setup.rs). `detect`
 * looks again once a step is done.
 */
function useAgentSetup(agent: SetupAgent, detect: () => Promise<unknown>) {
  const [running, setRunning] = useState<"install" | "signin" | null>(null);
  const [lines, setLines] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const signingIn = useRef(false);
  const cancelled = useRef(false);

  useEffect(() => {
    const un = listen<AgentSetupLine>("lg:agent-setup", (p) => {
      if (p.agent === agent) setLines((l) => [...l.slice(-200), p.line]);
    });
    return () => {
      un.then((u) => u());
    };
  }, [agent]);
  // Closing the dialog stops a sign-in still waiting on the browser.
  useEffect(
    () => () => {
      if (signingIn.current) core.bots.agentSignInCancel(agent).catch(() => {});
    },
    [agent],
  );

  const run = async (step: "install" | "signin") => {
    setRunning(step);
    setError(null);
    setLines([]);
    signingIn.current = step === "signin";
    cancelled.current = false;
    try {
      await (step === "install" ? core.bots.agentInstall(agent) : core.bots.agentSignIn(agent));
    } catch (e) {
      if (!cancelled.current) setError(errorMessage(e));
    } finally {
      signingIn.current = false;
      await detect();
      setRunning(null);
    }
  };
  const cancel = () => {
    cancelled.current = true;
    core.bots.agentSignInCancel(agent).catch(() => {});
  };
  return { agent, running, lines, error, install: () => run("install"), signIn: () => run("signin"), cancel };
}

type AgentSetup = ReturnType<typeof useAgentSetup>;

function InstallButton({ setup }: { setup: AgentSetup }) {
  const installing = setup.running === "install";
  return (
    <Button variant="primary" disabled={setup.running !== null} onClick={setup.install}>
      {installing && <Spinner size={11} />} {installing ? "Installing…" : "Install"}
    </Button>
  );
}

/** Under the agent's row: the installer's output, and signing in once it's installed. */
function SetupSteps({ agent, setup, probe }: { agent: SetupAgent; setup: AgentSetup; probe: { installed: boolean; signedIn?: boolean | null } | null }) {
  const logRef = useRef<HTMLPreElement>(null);
  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight });
  }, [setup.lines]);
  const { name, signIn } = SETUP[agent];
  // The CLI prints the sign-in page's address in case the browser didn't open.
  const page = setup.running === "signin" ? [...setup.lines].reverse().join("\n").match(/https:\/\/[^\s"'<>]+/)?.[0] : undefined;
  const showLog = setup.running === "install" || (setup.error !== null && setup.lines.length > 0);
  return (
    <>
      {probe?.installed && probe.signedIn === false && setup.running === null && (
        <div className="mt-3 flex items-center gap-3 rounded-xl bg-[var(--color-warn)]/12 px-3.5 py-2.5">
          <p className="min-w-0 flex-1 text-[12px] text-[var(--color-ink-2)]">
            {name} isn't signed in on this {COMPUTER}, so it can't work yet.
          </p>
          <Button size="sm" variant="primary" onClick={setup.signIn}>
            {signIn}
          </Button>
        </div>
      )}
      {setup.running === "signin" && (
        <div className="mt-3 flex items-center gap-3 rounded-xl border border-[var(--color-line)] px-3.5 py-2.5">
          <Spinner size={12} />
          <p className="min-w-0 flex-1 text-[12px] text-[var(--color-ink-2)]">
            Finish signing in in your browser.{" "}
            {page && (
              <button className="text-[var(--color-accent-strong)] hover:underline" onClick={() => openExternal(page)}>
                Open the sign-in page
              </button>
            )}
          </p>
          <Button size="sm" variant="ghost" onClick={setup.cancel}>
            Cancel
          </Button>
        </div>
      )}
      {showLog && (
        <pre ref={logRef} className="selectable mt-3 max-h-36 overflow-auto rounded-lg bg-[var(--color-chip)] p-2.5 font-mono text-[11px] text-[var(--color-ink-2)]">
          {setup.lines.join("\n") || "Starting…"}
        </pre>
      )}
      {setup.error && <p className="mt-3 text-[12.5px] text-[var(--color-bad)]">{setup.error}</p>}
    </>
  );
}

// ---- Claude Code -----------------------------------------------------------------

export function ClaudeCodeTab({ onAdded }: { onAdded: (id: string) => void }) {
  const [probe, setProbe] = useState<ClaudeCodeProbe | null>(null);
  const [approvals, setApprovals] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const added = useApp((s) => s.roster.gateways.find((g) => g.status.kind === "claudecode")?.id ?? null);
  const detect = useCallback(
    () =>
      core.bots
        .claudeDetect()
        .then(setProbe)
        .catch(() => setProbe({ installed: false })),
    [],
  );
  useEffect(() => {
    detect();
  }, [detect]);
  const setup = useAgentSetup("claude", detect);

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      await core.bots.claudeInstallPlugin();
      onAdded((await core.bots.addClaudeCode({ approvals })).id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="flex items-center gap-3 rounded-xl border border-[var(--color-line)] px-3.5 py-3">
        <img src={claudeFace} alt="" className="h-8 w-8 shrink-0 rounded-lg" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            Claude Code on this {COMPUTER}
            {probe?.version && <span className="ml-1.5 text-[11px] font-normal text-[var(--color-ink-3)]">v{probe.version}</span>}
          </p>
          <p className="text-[11.5px] text-[var(--color-ink-3)]">
            {probe === null ? (
              <span className="flex items-center gap-1.5">
                <Spinner size={10} /> Looking for it…
              </span>
            ) : probe.installed ? (
              "Every session, in a terminal or in the background, shows up as a thread you can follow and reply to."
            ) : (
              notInstalled("claude")
            )}
          </p>
        </div>
        {added ? (
          <Button size="sm" onClick={() => onAdded(added)}>
            <Check size={12} /> Added
          </Button>
        ) : probe && !probe.installed ? (
          <InstallButton setup={setup} />
        ) : (
          // Signing in comes first, so it gets the colour until then.
          <Button variant={probe?.signedIn === false ? undefined : "primary"} disabled={busy || !probe?.installed} onClick={add}>
            {busy && <Spinner size={11} />} Add
          </Button>
        )}
      </div>
      <SetupSteps agent="claude" setup={setup} probe={probe} />

      {!added && probe?.installed && (
        <label className="mt-3 flex items-start gap-2.5 px-1 text-[12.5px]">
          <input
            type="checkbox"
            className="mt-[3px] accent-[var(--color-accent)]"
            checked={approvals}
            onChange={(e) => setApprovals(e.target.checked)}
          />
          <span>
            <span className="font-medium">Answer permission prompts here</span>
            <span className="block text-[11.5px] text-[var(--color-ink-3)]">
              Background sessions wait for your Allow or Deny in littleguys. Terminal sessions ask in the terminal and, if you don't answer within a few seconds, here too. The first answer counts.
            </span>
          </span>
        </label>
      )}
      {error && <p className="mt-3 text-[12.5px] text-[var(--color-bad)]">{error}</p>}
      <p className="mt-4 text-[11.5px] text-[var(--color-ink-3)]">
        Adding it installs the littleguys plugin in Claude Code: a few hooks that tell littleguys when a session starts or finishes a turn,
        and hand it your replies. They do nothing while littleguys isn't running.
      </p>
    </div>
  );
}

// ---- Codex ---------------------------------------------------------------------

export function CodexTab({ onAdded }: { onAdded: (id: string) => void }) {
  const [probe, setProbe] = useState<CodexProbe | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const added = useApp((s) => s.roster.gateways.find((g) => g.status.kind === "codex")?.id ?? null);
  const acpCodex = useApp((s) => s.roster.gateways.some(isAcpCodexHere));
  const detect = useCallback(
    () =>
      core.bots
        .codexDetect()
        .then(setProbe)
        .catch(() => setProbe({ installed: false })),
    [],
  );
  useEffect(() => {
    detect();
  }, [detect]);
  const setup = useAgentSetup("codex", detect);

  const add = async () => {
    setBusy(true);
    setError(null);
    try {
      onAdded((await core.bots.addCodex()).id);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <div className="flex items-center gap-3 rounded-xl border border-[var(--color-line)] px-3.5 py-3">
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--color-chip)] text-[16px]">🌀</span>
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            Codex on this {COMPUTER}
            {probe?.version && <span className="ml-1.5 text-[11px] font-normal text-[var(--color-ink-3)]">v{probe.version}</span>}
          </p>
          <p className="text-[11.5px] text-[var(--color-ink-3)]">
            {probe === null ? (
              <span className="flex items-center gap-1.5">
                <Spinner size={10} /> Looking for it…
              </span>
            ) : probe.installed ? (
              "Every session, terminal ones too, shows up as a thread you can follow and reply to."
            ) : (
              notInstalled("codex")
            )}
          </p>
        </div>
        {added ? (
          <Button size="sm" onClick={() => onAdded(added)}>
            <Check size={12} /> Added
          </Button>
        ) : probe && !probe.installed ? (
          <InstallButton setup={setup} />
        ) : (
          // Signing in comes first, so it gets the colour until then.
          <Button variant={probe?.signedIn === false ? undefined : "primary"} disabled={busy || !probe?.installed} onClick={add}>
            {busy && <Spinner size={11} />} Add
          </Button>
        )}
      </div>
      <SetupSteps agent="codex" setup={setup} probe={probe} />
      {error && <p className="mt-3 text-[12.5px] text-[var(--color-bad)]">{error}</p>}
      <p className="mt-4 text-[11.5px] text-[var(--color-ink-3)]">
        Adding it changes nothing in Codex: littleguys reads the session logs Codex already keeps. Permission prompts show up here for sessions on Codex's
        shared server, unless you turn that off in Settings. Sessions outside it keep asking in their terminal.
        {acpCodex && " Your ACP Codex guy stays as it is, so its sessions will show up on both guys."}
      </p>
    </div>
  );
}

// ---- ACP agents ------------------------------------------------------------------

const AGENT_EMOJI: Record<string, string> = {
  codex: "🌀",
  gemini: "✦",
  goose: "🪿",
  opencode: "🧩",
  cursor: "🖱️",
  copilot: "🧑‍✈️",
  qwen: "🐉",
  kimi: "🌙",
  zeroclaw: "🦀",
  letta: "🧠",
};

const isClaude = (id: string) => id.toLowerCase().includes("claude");

function emojiFor(id: string): string {
  const hit = Object.keys(AGENT_EMOJI).find((k) => id.toLowerCase().includes(k));
  return hit ? AGENT_EMOJI[hit] : "🤖";
}

/** Claude gets the Claude Code mascot (the bot fills it in when there's no emoji). */
function AgentFace({ id }: { id: string }) {
  return isClaude(id) ? <img src={claudeFace} alt="" className="h-full w-full rounded-[inherit]" /> : emojiFor(id);
}

/** "Claude Code" → "Claude", "Gemini CLI" → "Gemini". */
function friendlyName(name: string): string {
  return name.replace(/\s+(code|cli|agent|acp)$/i, "").trim() || name;
}

/** Split a command line, honoring simple quotes. */
export function splitCommand(line: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

export function AcpTab({ onAdded }: { onAdded: (id: string) => void }) {
  const [agents, setAgents] = useState<RegistryAgent[] | null>(null);
  const [registryError, setRegistryError] = useState<string | null>(null);
  const [picked, setPicked] = useState<RegistryAgent | "custom" | null>(null);

  useEffect(() => {
    core.bots
      .acpRegistry()
      .then(setAgents)
      .catch((e) => {
        setAgents([]);
        setRegistryError(errorMessage(e));
      });
  }, []);

  if (picked) return <AcpForm agent={picked} onBack={() => setPicked(null)} onAdded={onAdded} />;

  return (
    <div>
      <span className={sectionTitle}>Pick an agent</span>
      <div className="max-h-[300px] overflow-y-auto rounded-xl border border-[var(--color-line)]">
        {agents === null ? (
          <div className="flex items-center gap-2 px-3.5 py-4 text-[12.5px] text-[var(--color-ink-3)]">
            <Spinner /> Loading the ACP registry…
          </div>
        ) : (
          <>
            {agents.map((a, i) => (
              <button
                key={a.id}
                onClick={() => setPicked(a)}
                className={`flex w-full items-center gap-3 px-3.5 py-2.5 text-left transition hover:bg-[var(--color-chip)] ${
                  i ? "border-t border-[var(--color-line)]" : ""
                }`}
              >
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-chip)] text-[16px]">
                  <AgentFace id={a.id} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">
                    {a.name} <span className="text-[11px] font-normal text-[var(--color-ink-3)]">v{a.version}</span>
                  </span>
                  <span className="block truncate text-[11.5px] text-[var(--color-ink-3)]">{a.description}</span>
                </span>
                <ChevronRight size={14} className="text-[var(--color-ink-3)]" />
              </button>
            ))}
            {agents.length === 0 && (
              <p className="px-3.5 py-3 text-[12.5px] text-[var(--color-ink-3)]">
                {registryError ? `Couldn't load the ACP registry (${registryError}).` : "The registry is empty."}
              </p>
            )}
          </>
        )}
      </div>
      <button
        onClick={() => setPicked("custom")}
        className="mt-3 flex items-center gap-1.5 text-[12.5px] text-[var(--color-accent-strong)] hover:underline"
      >
        <Terminal size={13} /> Something else — a command or an ACP server URL
      </button>
      <p className="mt-4 text-[11.5px] text-[var(--color-ink-3)]">
        Agents run on this {COMPUTER} while littleguys is open and use your existing login for that tool. littleguys runs their routines.
      </p>
    </div>
  );
}

function AcpForm({ agent, onBack, onAdded }: { agent: RegistryAgent | "custom"; onBack: () => void; onAdded: (id: string) => void }) {
  const custom = agent === "custom";
  const [name, setName] = useState(custom ? "" : friendlyName(agent.name));
  const [emoji, setEmoji] = useState(custom ? "🤖" : isClaude(agent.id) ? "" : emojiFor(agent.id));
  const [cwd, setCwd] = useState("~");
  const [how, setHow] = useState<"command" | "url">("command");
  const [commandLine, setCommandLine] = useState("");
  const [url, setUrl] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pickFolder = async () => {
    if (!isTauri) return;
    const { open } = await import("@tauri-apps/plugin-dialog");
    const dir = await open({ directory: true, multiple: false, title: "Where should this agent work?" });
    if (typeof dir === "string") setCwd(dir.replace(/^\/Users\/[^/]+/, "~"));
  };

  const add = async () => {
    if (!name.trim()) return setError("Give it a name.");
    setBusy(true);
    setError(null);
    try {
      let launch: { command: string | null; args: string[]; env: Record<string, string> } = { command: null, args: [], env: {} };
      if (!custom) launch = { command: agent.command, args: agent.args, env: agent.env };
      else if (how === "command") {
        const [command, ...args] = splitCommand(commandLine.trim());
        if (!command) throw new Error("Enter the command that starts the agent in ACP mode.");
        launch = { command, args, env: {} };
      }
      const entry = await core.bots.addAcp(
        {
          transport: custom && how === "url" ? "websocket" : "stdio",
          command: launch.command,
          args: launch.args,
          env: launch.env,
          url: custom && how === "url" ? url.trim() : null,
          cwd: cwd.trim() || "~",
          agentName: name.trim(),
          emoji,
          registryId: custom ? null : agent.id,
        },
        custom ? name.trim() : agent.name,
        custom && how === "url" && token.trim() ? token.trim() : undefined,
      );
      onAdded(entry.id);
    } catch (e) {
      setError(errorMessage(e));
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3.5">
      <button onClick={onBack} className="text-[12px] text-[var(--color-ink-3)] hover:text-[var(--color-ink)]">
        ← All agents
      </button>
      {!custom && (
        <div className="flex items-center gap-3 rounded-xl bg-[var(--color-chip)] px-3.5 py-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[20px]">
            <AgentFace id={agent.id} />
          </span>
          <div className="min-w-0">
            <p className="font-medium">{agent.name}</p>
            <p className="truncate font-mono text-[11px] text-[var(--color-ink-3)]">{[agent.command, ...agent.args].join(" ")}</p>
          </div>
        </div>
      )}
      {custom && (
        <Field label="How does it run?">
          <div className="flex gap-2">
            <select className={`${inputBase} w-auto`} value={how} onChange={(e) => setHow(e.target.value as "command" | "url")}>
              <option value="command">Command on this {COMPUTER}</option>
              <option value="url">ACP server (WebSocket)</option>
            </select>
            {how === "command" ? (
              <input className={`${inputClass} font-mono`} {...verbatim} value={commandLine} onChange={(e) => setCommandLine(e.target.value)} placeholder="hermes acp" />
            ) : (
              <input className={`${inputClass} font-mono`} {...verbatim} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="ws://studio.local:3284/acp" />
            )}
          </div>
          {how === "url" && (
            <input type="password" className={`${inputClass} mt-2`} value={token} onChange={(e) => setToken(e.target.value)} placeholder="Token (if the server needs one)" />
          )}
        </Field>
      )}
      <div className="flex gap-3">
        <Field label="Name">
          <input className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="Claude" />
        </Field>
        <Field label="Face">
          <div className="relative">
            <input className={`${inputBase} w-16 text-center text-[16px]`} value={emoji} onChange={(e) => setEmoji(e.target.value.trim())} />
            {!emoji && !custom && isClaude(agent.id) && (
              <img src={claudeFace} alt="" className="pointer-events-none absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 rounded-md" />
            )}
          </div>
        </Field>
      </div>
      {!(custom && how === "url") && (
        <Field label="Works in" hint="The folder this agent reads and edits. You can open it from the sidebar.">
          <div className="flex gap-2">
            <input className={`${inputClass} font-mono`} {...verbatim} value={cwd} onChange={(e) => setCwd(e.target.value)} />
            {isTauri && (
              <Button onClick={pickFolder}>
                <Folder size={13} /> Choose…
              </Button>
            )}
          </div>
        </Field>
      )}
      {error && <p className="text-[12.5px] text-[var(--color-bad)]">{error}</p>}
      <Button variant="primary" disabled={busy} onClick={add}>
        {busy ? <Spinner size={11} /> : <Check size={13} />} Add {name.trim() || "agent"}
      </Button>
    </div>
  );
}
