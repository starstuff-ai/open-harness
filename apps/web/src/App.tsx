import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  deleteChat,
  downloadTrace,
  fetchChat,
  fetchChats,
  fetchModels,
  fetchRatings,
  fetchSession,
  disconnectProvider,
  signOut,
  startSignIn,
  takeAuthError,
  streamChat,
  withHfRoute,
  type TraceChat,
  type TraceChatSummary,
  type TraceRun,
  type ModelInfo,
  type ProviderId,
  type ProviderStatus,
  type RatingSummary,
  type RunRating,
  type SessionInfo,
  type StreamEvent,
} from './api';
import { RatingControl, RatingSummaryList } from './Rating';
import { TraceView } from './TraceView';
import { Icon, ModelBadge, PROVIDER_STYLE, badgeForId, formatClock, formatMs, formatRelative, type Badge } from './ui';

type FinishEvent = Extract<StreamEvent, { type: 'finish' }>;

type Message = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  time: string;
  reasoning?: string;
  status: 'streaming' | 'done' | 'error';
  error?: string;
  finish?: FinishEvent;
  ttftMs?: number;
  totalMs?: number;
  /** The saved trace run, for rating. Undefined until the server sends it (or when traces are off). */
  runId?: string;
  rating?: RunRating;
};

/** One comparison column: a model (provider|id) and, for Hugging Face, a routing suffix. */
type Pane = { key: string; route: string };

const PROVIDER_ORDER: ProviderId[] = ['openrouter', 'huggingface'];

// Starting panes: a free OpenRouter model; defaultPanes() fills the second pane with another free model.
const DEFAULT_PANES = ['openrouter|nvidia/nemotron-3.5-lightning:free'];
const MAX_PANES = 3;
/** localStorage flag: the user chose the .env keys instead of signing in (local development). */
const ENV_KEYS_FLAG = 'openharness-use-env-keys';
/** Read once at load: StrictMode runs state initializers twice, and reading clears it from the URL. */
const INITIAL_AUTH_ERROR = takeAuthError();
const MENU_LIMIT = 40;

const modelKey = (m: Pick<ModelInfo, 'provider' | 'id'>) => `${m.provider}|${m.id}`;
const isFree = (m: ModelInfo) => m.pricing?.inputPerMTok === 0 && (m.pricing?.outputPerMTok ?? 0) === 0;
const nowTime = () => new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

const badgeFor = (m: ModelInfo): Badge => badgeForId(m.provider, m.id);

function formatPrice(m: ModelInfo): string {
  if (isFree(m)) return 'Free';
  const p = m.pricing?.inputPerMTok;
  return p === undefined ? 'Variable' : `$${p.toFixed(2)} / 1M`;
}

function formatContext(n?: number): string {
  if (!n) return '—';
  return n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : `${Math.round(n / 1000)}K`;
}

/**
 * Safe to pick automatically: text in, text out (mirrors `isTextOnly` in @openharness/core, whose
 * values aren't imported here), and it takes a temperature, which every chat sends. That leaves out
 * constrained models such as tool-call-only ones, which reject a plain chat request.
 */
const isPlainChatModel = (m: ModelInfo) =>
  (!m.outputModalities || m.outputModalities.every((o) => o === 'text')) &&
  (!m.supportedParameters || m.supportedParameters.includes('temperature'));

/** The starting panes: DEFAULT_PANES, then free plain chat models, then any plain chat model, then anything. */
function defaultPanes(catalog: ModelInfo[]): Pane[] {
  const keys = new Set(catalog.map(modelKey));
  const picked = DEFAULT_PANES.filter((k) => keys.has(k));
  const plain = catalog.filter(isPlainChatModel);
  for (const m of [...plain.filter(isFree), ...plain, ...catalog]) {
    if (picked.length >= 2) break;
    if (!picked.includes(modelKey(m))) picked.push(modelKey(m));
  }
  return picked.map((key) => ({ key, route: '' }));
}

const SIDEBAR_CHATS = 8;
const SIDEBAR_TRACES = 5;

/** The catalog key and Hugging Face route for a recorded model id. */
function paneFromRun(run: TraceRun): Pane {
  if (run.provider === 'huggingface') {
    // Hub ids never contain ':', so anything after it is the routing suffix.
    const i = run.model.lastIndexOf(':');
    if (i !== -1) return { key: `huggingface|${run.model.slice(0, i)}`, route: run.model.slice(i + 1) };
  }
  return { key: `${run.provider}|${run.model}`, route: '' };
}

function runToMessage(run: TraceRun): Message {
  const firstToken = Math.min(run.firstReasoningMs ?? Infinity, run.firstTextMs ?? Infinity);
  return {
    id: run.id,
    role: 'assistant',
    text: run.text,
    reasoning: run.reasoning || undefined,
    time: formatClock(run.startedAt),
    status: run.status === 'done' ? 'done' : 'error',
    error: run.status === 'done' ? undefined : (run.error ?? 'Cancelled.'),
    finish:
      run.status === 'done'
        ? {
            type: 'finish',
            provider: run.provider,
            model: run.model,
            finishReason: run.finishReason ?? 'stop',
            usage: {
              inputTokens: run.inputTokens,
              outputTokens: run.outputTokens,
              reasoningTokens: run.reasoningTokens,
              totalTokens: run.totalTokens,
            },
            reasoning: { status: run.reasoningStatus ?? 'none' },
            costUsd: run.costUsd,
            servedBy: run.servedBy,
          }
        : undefined,
    ttftMs: Number.isFinite(firstToken) ? firstToken : undefined,
    totalMs: run.totalMs,
    runId: run.id,
    rating: run.rating,
  };
}

/**
 * Restores a saved chat into comparison panes. Panes take the models from the last turn;
 * each pane shows the turns where that pane ran the same model (the trace view shows everything).
 */
function chatToPanes(chat: TraceChat): { panes: Pane[]; messages: Record<number, Message[]> } {
  const last = chat.turns.at(-1);
  if (!last) return { panes: [], messages: {} };
  const lastRuns = [...last.runs].sort((a, b) => a.pane - b.pane);
  const panes = lastRuns.map(paneFromRun);
  const messages: Record<number, Message[]> = {};
  lastRuns.forEach((lastRun, index) => {
    messages[index] = chat.turns.flatMap((turn) => {
      const run = turn.runs.find(
        (r) => r.pane === lastRun.pane && r.provider === lastRun.provider && r.model === lastRun.model,
      );
      if (!run) return [];
      const user: Message = { id: `${turn.id}-user-${index}`, role: 'user', text: turn.prompt, time: formatClock(turn.createdAt), status: 'done' };
      return [user, runToMessage(run)];
    });
  });
  return { panes, messages };
}

function applyEvent(m: Message, e: StreamEvent, timing: { ttftMs?: number; totalMs: number }): Message {
  switch (e.type) {
    case 'text-delta':
      return { ...m, text: m.text + e.text };
    case 'reasoning-delta':
      return { ...m, reasoning: (m.reasoning ?? '') + e.text };
    case 'finish':
      return { ...m, status: 'done', finish: e, ttftMs: timing.ttftMs, totalMs: timing.totalMs };
    case 'error':
      return { ...m, status: 'error', error: e.message };
  }
}

const PROVIDER_MARK: Record<ProviderId, string> = { openrouter: 'OR', huggingface: 'HF' };
const BILLING_NOTE: Record<ProviderId, string> = {
  openrouter: 'OpenRouter creates a key on your account, billed to your credits.',
  huggingface: 'Hugging Face bills inference to your account.',
};

function SignInPage({
  providers,
  error,
  onUseEnvKeys,
}: {
  providers: ProviderStatus[] | null;
  error: string | null;
  onUseEnvKeys: () => void;
}) {
  const envProviders = (providers ?? []).filter((p) => p.source === 'env');

  return (
    <main className="signin-page">
      <section className="signin-story">
        <div className="signin-brand">
          <span className="brand-mark"><Icon name="bolt" size={17} /></span>
          <strong>OpenHarness</strong>
        </div>

        <div className="story-content">
          <span className="story-eyebrow"><Icon name="sparkles" size={14} /> The open model workspace</span>
          <h1>Build with every model.<br /><em>Choose with confidence.</em></h1>
          <p>Compare, evaluate, and trace the world’s best AI models from one beautifully simple workspace.</p>

          <div className="story-features">
            <div>
              <span><Icon name="chat" size={17} /></span>
              <p><strong>Compare side by side</strong><small>One prompt, every model, zero guesswork.</small></p>
            </div>
            <div>
              <span><Icon name="chart" size={17} /></span>
              <p><strong>Evaluate what matters</strong><small>Measure quality, safety, speed, and cost.</small></p>
            </div>
            <div>
              <span><Icon name="route" size={17} /></span>
              <p><strong>Trace every response</strong><small>Debug model runs with complete visibility.</small></p>
            </div>
          </div>
        </div>

        <div className="model-orbit" aria-hidden="true">
          <div className="orbit orbit--one" />
          <div className="orbit orbit--two" />
          <span className="orbit-node orbit-node--one">OA</span>
          <span className="orbit-node orbit-node--two">∞</span>
          <span className="orbit-node orbit-node--three">A</span>
          <span className="orbit-node orbit-node--four">G</span>
        </div>
      </section>

      <section className="signin-panel">
        <div className="mobile-signin-brand">
          <span className="brand-mark"><Icon name="bolt" size={17} /></span>
          <strong>OpenHarness</strong>
        </div>
        <div className="signin-card">
          <header>
            <span className="welcome-mark"><Icon name="bolt" size={20} /></span>
            <h2>Sign in to OpenHarness</h2>
            <p>Connect a model provider account. Your key stays on the OpenHarness server and never reaches the browser.</p>
          </header>

          {error && <p className="signin-error" role="alert">{error}</p>}

          <div className="provider-signin">
            {(providers ?? []).map((p) => (
              <div key={p.id}>
                <button
                  type="button"
                  onClick={() => startSignIn(p.id)}
                  disabled={!p.signInAvailable}
                >
                  <span className="provider-mark" style={{ color: PROVIDER_STYLE[p.id].color, background: PROVIDER_STYLE[p.id].tint }}>
                    {PROVIDER_MARK[p.id]}
                  </span>
                  Continue with {p.label}
                </button>
                {!p.signInAvailable && p.id === 'huggingface' && (
                  <small className="signin-note">Not set up on this server: add HF_OAUTH_CLIENT_ID to .env.</small>
                )}
              </div>
            ))}
            {providers === null && <p className="signin-note">Connecting to the OpenHarness server…</p>}
          </div>

          <p className="signin-note signin-note--center">
            {(providers ?? []).map((p) => BILLING_NOTE[p.id]).join(' ')}
          </p>

          {envProviders.length > 0 && (
            <>
              <div className="signin-divider"><span>or, for local development</span></div>
              <button type="button" className="signin-env" onClick={onUseEnvKeys}>
                Use keys from .env ({envProviders.map((p) => p.label).join(', ')})
              </button>
            </>
          )}
        </div>
        <footer className="signin-legal">
          <span>OpenHarness · open source</span>
          <a href="https://github.com/starstuff-ai/open-harness" target="_blank" rel="noreferrer">GitHub</a>
        </footer>
      </section>
    </main>
  );
}

function AccountMenu({
  providers,
  onChanged,
  onSignOut,
}: {
  providers: ProviderStatus[];
  onChanged: () => void;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const primary = providers.find((p) => p.source === 'account')?.account;
  const initials = (primary?.name ?? 'OH').replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || 'OH';

  async function act(action: () => Promise<void>, after: () => void) {
    setBusy(true);
    setError(null);
    try {
      await action();
      after();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="account-menu">
      <button className="avatar" onClick={() => setOpen((v) => !v)} aria-label="Account" aria-expanded={open}>
        {primary?.avatarUrl ? <img src={primary.avatarUrl} alt="" /> : initials}
      </button>
      {open && (
        <div className="account-popover" role="menu">
          <p className="account-heading">Model providers</p>
          {providers.map((p) => (
            <div className="account-row" key={p.id}>
              <span className="provider-mark" style={{ color: PROVIDER_STYLE[p.id].color, background: PROVIDER_STYLE[p.id].tint }}>
                {PROVIDER_MARK[p.id]}
              </span>
              <span className="account-name">
                <strong>{p.label}</strong>
                <small>
                  {p.source === 'account'
                    ? `Signed in${p.account?.name ? ` as ${p.account.name}` : ''}`
                    : p.source === 'env'
                      ? 'Using the .env key'
                      : 'Not connected'}
                </small>
              </span>
              {p.source === 'account' ? (
                <button disabled={busy} onClick={() => void act(() => disconnectProvider(p.id), onChanged)}>Disconnect</button>
              ) : p.signInAvailable ? (
                <button disabled={busy} onClick={() => startSignIn(p.id)}>Connect</button>
              ) : null}
            </div>
          ))}
          {error && <p className="account-error">{error}</p>}
          <button className="account-signout" disabled={busy} onClick={() => void act(signOut, onSignOut)}>Sign out</button>
        </div>
      )}
    </div>
  );
}

function MessageStats({ message }: { message: Message }) {
  const f = message.finish;
  if (!f) return null;
  const parts = [
    f.usage.outputTokens !== undefined ? `${f.usage.outputTokens} tokens` : undefined,
    f.usage.reasoningTokens ? `${f.usage.reasoningTokens} reasoning` : undefined,
    message.ttftMs !== undefined ? `TTFT ${formatMs(message.ttftMs)}` : undefined,
    `Total ${formatMs(message.totalMs)}`,
    f.costUsd !== undefined ? (f.costUsd === 0 ? 'Free' : `$${f.costUsd.toFixed(5)}`) : undefined,
    f.servedBy ? `via ${f.servedBy}` : undefined,
  ].filter(Boolean);
  return (
    <>
      {parts.map((part) => <span key={part}>{part}</span>)}
      <span className="message-model-id" title="Exact model id sent">{f.model}</span>
    </>
  );
}

function ChatPane({
  model,
  route,
  catalog,
  providers,
  messages,
  onModelChange,
  onRouteChange,
  onClear,
  onRate,
}: {
  model: ModelInfo | undefined;
  route: string;
  catalog: ModelInfo[];
  providers: ProviderStatus[];
  messages: Message[];
  onModelChange: (key: string) => void;
  onRouteChange: (route: string) => void;
  onClear: () => void;
  onRate: (messageId: string, rating: RunRating | undefined) => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const messagesEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEnd.current?.scrollIntoView({ block: 'end' });
  }, [messages]);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return PROVIDER_ORDER.map((provider) => {
      const all = catalog.filter(
        (m) => m.provider === provider && (!q || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)),
      );
      return { provider, total: all.length, models: all.slice(0, MENU_LIMIT) };
    }).filter((g) => g.total > 0);
  }, [catalog, query]);

  const badge: Badge = model ? badgeFor(model) : { mark: '?', color: '#999', tint: '#f1f1ef' };
  const configured = model ? providers.find((p) => p.id === model.provider)?.configured : false;
  const liveRoutes = model?.routes?.filter((r) => !r.status || r.status === 'live') ?? [];

  return (
    <section className="chat-pane">
      <header className="model-header">
        <div className="model-picker-wrap">
          <button className="model-picker" onClick={() => setMenuOpen(!menuOpen)} aria-expanded={menuOpen}>
            <ModelBadge model={badge} />
            <span>
              <strong>{model?.name ?? 'Choose a model'}</strong>
              <small>{model ? `${PROVIDER_STYLE[model.provider].label} · ${model.id}` : 'No model selected'}</small>
            </span>
            <Icon name="chevron" size={15} />
          </button>
          {menuOpen && (
            <div className="model-menu model-menu--search">
              <input
                autoFocus
                className="model-search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search models…"
                aria-label="Search models"
              />
              <div className="model-menu-list">
                {groups.length === 0 && <p className="model-menu-note">No models match.</p>}
                {groups.map((group) => (
                  <div key={group.provider}>
                    <p className="model-menu-group">
                      {PROVIDER_STYLE[group.provider].label} <span>{group.total}</span>
                    </p>
                    {group.models.map((option) => (
                      <button
                        key={modelKey(option)}
                        onClick={() => {
                          onModelChange(modelKey(option));
                          setMenuOpen(false);
                          setQuery('');
                        }}
                      >
                        <ModelBadge model={badgeFor(option)} small />
                        <span>
                          <strong>{option.name}</strong>
                          <small>{option.id} · {formatPrice(option)}</small>
                        </span>
                        {model && modelKey(option) === modelKey(model) && <Icon name="check" size={16} />}
                      </button>
                    ))}
                    {group.total > group.models.length && (
                      <p className="model-menu-note">Search to see {group.total - group.models.length} more…</p>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
        <div className="header-actions">
          <button className="icon-button" title="Model settings"><Icon name="sliders" /></button>
          <button className="icon-button" title="More options"><Icon name="more" /></button>
        </div>
      </header>

      <div className="model-stats">
        <span><i className={`status-dot ${configured ? '' : 'status-dot--off'}`} /> {configured ? 'Connected' : 'No key'}</span>
        {model && <span>Context <b>{formatContext(model.contextLength)}</b></span>}
        {model && <span>Input <b>{formatPrice(model)}</b></span>}
        {model?.provider === 'huggingface' && (
          <label className="route-select">
            Route
            <select value={route} onChange={(event) => onRouteChange(event.target.value)}>
              <option value="">Default</option>
              <option value="fastest">Fastest</option>
              <option value="cheapest">Cheapest</option>
              {liveRoutes.map((r) => (
                <option key={r.provider} value={r.provider}>{r.label}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      <div className="messages">
        {messages.length === 0 ? (
          <div className="empty-state">
            <ModelBadge model={badge} />
            <h3>Start a new comparison</h3>
            <p>Your prompt will appear here when you run it across the selected models.</p>
          </div>
        ) : (
          messages.map((message) => {
            const assistant = message.role === 'assistant';
            return (
              <article key={message.id} className={`message message--${message.role}`}>
                <div className="message-meta">
                  {assistant ? <ModelBadge model={badge} small /> : <span className="you-avatar">YO</span>}
                  <strong>{assistant ? (model?.name ?? 'Model') : 'You'}</strong>
                  <time>{message.time}</time>
                </div>
                {message.reasoning && (
                  <details className="message-reasoning">
                    <summary>
                      {message.status === 'streaming' && !message.text ? 'Reasoning…' : 'Reasoning'}
                      <span>{message.reasoning.length.toLocaleString()} chars</span>
                    </summary>
                    <p>{message.reasoning}</p>
                  </details>
                )}
                {message.finish?.reasoning.status === 'hidden_by_provider' && (
                  <p className="message-note">
                    Reasoning hidden by provider ({message.finish.usage.reasoningTokens} tokens billed)
                  </p>
                )}
                {message.status === 'error' ? (
                  <p className="message-error">{message.error}</p>
                ) : (
                  <p>{message.text || (message.status === 'streaming' ? '…' : '')}</p>
                )}
                {assistant && message.status === 'done' && (
                  <footer className="message-tools">
                    <button
                      onClick={() => {
                        navigator.clipboard?.writeText(message.text);
                        setCopied(message.id);
                        window.setTimeout(() => setCopied(null), 1200);
                      }}
                    >
                      <Icon name={copied === message.id ? 'check' : 'copy'} size={15} />
                      {copied === message.id ? 'Copied' : 'Copy'}
                    </button>
                    <MessageStats message={message} />
                  </footer>
                )}
                {assistant && message.status === 'done' && (
                  <RatingControl
                    runId={message.runId}
                    rating={message.rating}
                    onChange={(rating) => onRate(message.id, rating)}
                  />
                )}
              </article>
            );
          })
        )}
        <div ref={messagesEnd} />
      </div>
      <button className="clear-button" onClick={onClear}><Icon name="trash" size={15} /> Clear chat</button>
    </section>
  );
}

export default function App() {
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [sessionError, setSessionError] = useState<string | null>(null);
  // A failed sign-in redirects back with ?auth_error=. Shown once, on the sign-in page or with the catalog errors.
  const [authError, setAuthError] = useState(INITIAL_AUTH_ERROR);
  const [useEnvKeys, setUseEnvKeys] = useState(() => localStorage.getItem(ENV_KEYS_FLAG) === '1');
  const providerStatus = session?.providers ?? [];
  // Signed in with a provider account, or chose to use the .env keys for local development.
  const signedIn = Boolean(session && (session.signedIn || (useEnvKeys && session.providers.some((p) => p.source === 'env'))));
  const [catalog, setCatalog] = useState<ModelInfo[] | null>(null);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [panes, setPanes] = useState<Pane[]>([]);
  const [messageMap, setMessageMap] = useState<Record<number, Message[]>>({});
  const controllers = useRef(new Map<number, AbortController>());
  const sessionId = useRef(crypto.randomUUID());
  const [chatId, setChatId] = useState<string>(() => crypto.randomUUID());
  const [chats, setChats] = useState<TraceChatSummary[]>([]);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [ratings, setRatings] = useState<RatingSummary[]>([]);
  const [ratingsError, setRatingsError] = useState<string | null>(null);
  const [view, setView] = useState<'compare' | 'trace'>('compare');
  const [traceChat, setTraceChat] = useState<TraceChat | null>(null);
  const [prompt, setPrompt] = useState('');
  const [temperature, setTemperature] = useState('0.7');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('openharness-theme') === 'dark');
  const [openSections, setOpenSections] = useState({
    chats: true,
    evaluations: true,
    traceability: true,
  });

  function toggleSection(section: keyof typeof openSections) {
    setOpenSections((current) => ({ ...current, [section]: !current[section] }));
  }

  useEffect(() => {
    localStorage.setItem('openharness-theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  async function loadSession() {
    try {
      setSession(await fetchSession());
      setSessionError(null);
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : String(error));
    }
  }

  useEffect(() => {
    void loadSession();
  }, []);

  /** After connecting or disconnecting a provider: reload the session and the model catalog. */
  function providersChanged() {
    setCatalog(null);
    void loadSession();
  }

  function signedOut() {
    localStorage.removeItem(ENV_KEYS_FLAG);
    setUseEnvKeys(false);
    setPanes([]);
    providersChanged();
  }

  // Once signed in, load the model catalogs of the providers that have a key (cached server-side).
  useEffect(() => {
    if (!signedIn || catalog || !session) return;
    let cancelled = false;
    (async () => {
      try {
        const configured = session.providers.filter((s) => s.configured);
        const results = await Promise.allSettled(configured.map((s) => fetchModels(s.id)));
        if (cancelled) return;
        const models = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
        const errors = results.flatMap((r, i) =>
          r.status === 'rejected' ? [`${configured[i].label}: ${r.reason instanceof Error ? r.reason.message : String(r.reason)}`] : [],
        );
        if (authError) {
          errors.unshift(authError);
          setAuthError(null);
        }
        if (configured.length === 0) {
          errors.push(`No provider is connected. Sign in with ${session.providers.map((p) => p.label).join(' or ')} from the account menu.`);
        }
        setCatalog(models);
        setCatalogError(errors.join(' ') || null);
        setPanes((current) => (current.length ? current : defaultPanes(models)));
      } catch (error) {
        if (!cancelled) setCatalogError(error instanceof Error ? error.message : String(error));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [signedIn, catalog, session]);

  const paneModels = useMemo(
    () => panes.map((pane) => catalog?.find((m) => modelKey(m) === pane.key)),
    [panes, catalog],
  );
  const running = Object.values(messageMap).some((list) => list.some((m) => m.status === 'streaming'));

  async function refreshChats() {
    try {
      setChats(await fetchChats());
      setHistoryError(null);
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : String(error));
    }
  }

  async function refreshRatings() {
    try {
      setRatings(await fetchRatings());
      setRatingsError(null);
    } catch (error) {
      setRatingsError(error instanceof Error ? error.message : String(error));
    }
  }

  // Load the history and ratings after sign-in, and refresh them whenever a run finishes.
  useEffect(() => {
    if (signedIn && !running) {
      void refreshChats();
      void refreshRatings();
    }
  }, [signedIn, running]);

  if (!signedIn) {
    return (
      <SignInPage
        providers={session?.providers ?? null}
        error={authError ?? sessionError}
        onUseEnvKeys={() => {
          localStorage.setItem(ENV_KEYS_FLAG, '1');
          setUseEnvKeys(true);
        }}
      />
    );
  }

  function stopPane(index: number) {
    controllers.current.get(index)?.abort();
    controllers.current.delete(index);
  }

  function clearPane(index: number) {
    stopPane(index);
    setMessageMap((current) => ({ ...current, [index]: [] }));
  }

  function changePane(index: number, patch: Partial<Pane>) {
    setPanes((current) => current.map((pane, i) => (i === index ? { ...pane, ...patch } : pane)));
  }

  function addPane() {
    if (!catalog || panes.length >= MAX_PANES) return;
    const used = new Set(panes.map((p) => p.key));
    const candidate = [...catalog.filter(isFree), ...catalog].find((m) => !used.has(modelKey(m)));
    if (candidate) setPanes((current) => [...current, { key: modelKey(candidate), route: '' }]);
  }

  function stopAll() {
    for (const index of [...controllers.current.keys()]) stopPane(index);
  }

  function newChat() {
    stopAll();
    setChatId(crypto.randomUUID());
    setMessageMap({});
    setView('compare');
    setTraceChat(null);
  }

  async function openChat(id: string) {
    try {
      const chat = await fetchChat(id);
      stopAll();
      const restored = chatToPanes(chat);
      setChatId(chat.id);
      if (restored.panes.length) setPanes(restored.panes);
      setMessageMap(restored.messages);
      setView('compare');
      setTraceChat(null);
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : String(error));
    }
  }

  async function openTrace(id: string) {
    try {
      setTraceChat(await fetchChat(id));
      setView('trace');
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : String(error));
    }
  }

  async function exportChat(id: string) {
    try {
      downloadTrace(traceChat?.id === id ? traceChat : await fetchChat(id));
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : String(error));
    }
  }

  async function removeChat(id: string) {
    if (!window.confirm('Delete this chat and its trace? This cannot be undone.')) return;
    try {
      await deleteChat(id);
      if (id === chatId) newChat();
      setView('compare');
      setTraceChat(null);
      await Promise.all([refreshChats(), refreshRatings()]);
    } catch (error) {
      setHistoryError(error instanceof Error ? error.message : String(error));
    }
  }

  const currentChat = chats.find((c) => c.id === chatId);

  function sendPrompt(event: FormEvent) {
    event.preventDefault();
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt || running) return;
    const time = nowTime();
    const turnId = crypto.randomUUID();

    panes.forEach((pane, index) => {
      const model = paneModels[index];
      if (!model) return;

      // Each pane is its own conversation: send that pane's finished turns as history.
      const history = (messageMap[index] ?? [])
        .filter((m) => m.status === 'done' && m.text)
        .map((m) => ({ role: m.role, content: m.text }));
      const replyId = crypto.randomUUID();
      setMessageMap((current) => ({
        ...current,
        [index]: [
          ...(current[index] ?? []),
          { id: crypto.randomUUID(), role: 'user', text: cleanPrompt, time, status: 'done' },
          { id: replyId, role: 'assistant', text: '', time, status: 'streaming' },
        ],
      }));
      const update = (patch: (m: Message) => Message) =>
        setMessageMap((current) => ({
          ...current,
          [index]: (current[index] ?? []).map((m) => (m.id === replyId ? patch(m) : m)),
        }));

      const started = performance.now();
      let ttftMs: number | undefined;
      const controller = new AbortController();
      stopPane(index);
      controllers.current.set(index, controller);

      streamChat(
        {
          provider: model.provider,
          model: model.provider === 'huggingface' ? withHfRoute(model.id, pane.route) : model.id,
          messages: [...history, { role: 'user', content: cleanPrompt }],
          temperature: Number(temperature),
          runId: `${sessionId.current}-${index}`,
          trace: { chatId, turnId, pane: index },
        },
        (streamEvent) => {
          if (ttftMs === undefined && (streamEvent.type === 'text-delta' || streamEvent.type === 'reasoning-delta')) {
            ttftMs = performance.now() - started;
          }
          const timing = { ttftMs, totalMs: performance.now() - started };
          update((m) => applyEvent(m, streamEvent, timing));
        },
        controller.signal,
        (runId) => update((m) => ({ ...m, runId })),
      )
        .then(() =>
          update((m) => (m.status === 'streaming' ? { ...m, status: 'error', error: 'The stream ended without a result.' } : m)),
        )
        .catch((error) =>
          update((m) => ({
            ...m,
            status: 'error',
            error: controller.signal.aborted ? 'Cancelled.' : error instanceof Error ? error.message : String(error),
          })),
        )
        .finally(() => {
          if (controllers.current.get(index) === controller) controllers.current.delete(index);
        });
    });
    setPrompt('');
  }

  return (
    <main className={`app-shell ${darkMode ? 'theme-dark' : ''}`}>
      <nav className="topbar">
        <div className="brand">
          <span className="brand-mark"><Icon name="bolt" size={17} /></span>
          <strong>OpenHarness</strong>
          <span className="beta">BETA</span>
        </div>
        <div className="project-name">
          <span>{view === 'trace' && traceChat ? traceChat.title : (currentChat?.title ?? 'New chat')}</span>
        </div>
        <div className="top-actions">
          <button className="text-button"><Icon name="code" size={16} /> API</button>
          <button
            className="theme-toggle"
            onClick={() => setDarkMode((current) => !current)}
            aria-label={`Switch to ${darkMode ? 'light' : 'dark'} mode`}
            title={`Switch to ${darkMode ? 'light' : 'dark'} mode`}
          >
            <span className={!darkMode ? 'theme-option theme-option--active' : 'theme-option'}><Icon name="sun" size={14} /></span>
            <span className={darkMode ? 'theme-option theme-option--active' : 'theme-option'}><Icon name="moon" size={14} /></span>
          </button>
          <button
            className="text-button"
            onClick={() => void exportChat(view === 'trace' && traceChat ? traceChat.id : chatId)}
            disabled={!(view === 'trace' && traceChat) && !currentChat}
            title="Download this chat's trace as JSON"
          >
            <Icon name="download" size={16} /> Export
          </button>
          <button className="icon-button"><Icon name="settings" /></button>
          <AccountMenu providers={providerStatus} onChanged={providersChanged} onSignOut={signedOut} />
        </div>
      </nav>

      <div className="workspace">
        <aside className={`sidebar ${sidebarOpen ? '' : 'sidebar--closed'}`}>
          <div className="sidebar-top">
            <button className="new-run"><Icon name="plus" size={17} /><span>New workspace</span></button>
            <button className="collapse-button" onClick={() => setSidebarOpen(!sidebarOpen)} aria-label="Toggle sidebar">
              <Icon name="grid" size={17} />
            </button>
          </div>
          <div className="sidebar-content">
            <div className="sidebar-scroll">
              <section className="nav-section">
                <button className="nav-section-header" onClick={() => toggleSection('chats')}>
                  <span className="section-icon section-icon--chat"><Icon name="chat" size={16} /></span>
                  <span><strong>Chats</strong><small>Model conversations</small></span>
                  <span className={`section-chevron ${openSections.chats ? 'section-chevron--open' : ''}`}><Icon name="chevron" size={15} /></span>
                </button>
                {openSections.chats && (
                  <div className="nav-section-body">
                    {chats.length === 0 && <p className="sidebar-empty">No saved chats yet. Run a prompt to start one.</p>}
                    {chats.slice(0, SIDEBAR_CHATS).map((chat) => {
                      const active = chat.id === chatId && view === 'compare';
                      return (
                        <div key={chat.id}>
                          <button
                            className={`chat-group ${active ? 'chat-group--active' : 'chat-group--muted'}`}
                            onClick={() => void openChat(chat.id)}
                            title={chat.title}
                          >
                            <span><Icon name="folder" size={14} /> {chat.title}</span>
                            <small>{formatRelative(chat.updatedAt)}</small>
                          </button>
                          {active &&
                            panes.map((pane, index) => {
                              const model = paneModels[index];
                              const count = (messageMap[index] ?? []).filter((m) => m.role === 'assistant').length;
                              const live = (messageMap[index] ?? []).some((m) => m.status === 'streaming');
                              return (
                                <button key={index} className={`model-session ${live ? 'model-session--active' : ''}`}>
                                  <ModelBadge model={model ? badgeFor(model) : { mark: '?', color: '#999', tint: '#f1f1ef' }} small />
                                  <span><strong>{model?.name ?? pane.key.split('|')[1]}</strong><small>{count} repl{count === 1 ? 'y' : 'ies'}</small></span>
                                  {live && <i className="live-dot" />}
                                </button>
                              );
                            })}
                        </div>
                      );
                    })}
                    <button className="add-subitem" onClick={newChat}><Icon name="plus" size={14} /> New chat</button>
                  </div>
                )}
              </section>

              <section className="nav-section">
                <button className="nav-section-header" onClick={() => toggleSection('evaluations')}>
                  <span className="section-icon section-icon--evaluation"><Icon name="chart" size={16} /></span>
                  <span><strong>Evaluations</strong><small>Score model outputs</small></span>
                  <span className={`section-chevron ${openSections.evaluations ? 'section-chevron--open' : ''}`}><Icon name="chevron" size={15} /></span>
                </button>
                {openSections.evaluations && (
                  <div className="nav-section-body compact-body">
                    <p className="sidebar-subhead">Ratings <span>average, -1 to 1</span></p>
                    <RatingSummaryList
                      summaries={ratings}
                      error={ratingsError}
                      nameFor={(provider, model) =>
                        catalog?.find((m) => m.provider === provider && m.id === model)?.name ?? model
                      }
                    />
                    <button className="add-subitem"><Icon name="plus" size={14} /> New evaluation</button>
                  </div>
                )}
              </section>

              <section className="nav-section">
                <button className="nav-section-header" onClick={() => toggleSection('traceability')}>
                  <span className="section-icon section-icon--trace"><Icon name="route" size={16} /></span>
                  <span><strong>Traceability</strong><small>Inspect model runs</small></span>
                  <span className={`section-chevron ${openSections.traceability ? 'section-chevron--open' : ''}`}><Icon name="chevron" size={15} /></span>
                </button>
                {openSections.traceability && (
                  <div className="nav-section-body compact-body">
                    {chats.length === 0 && <p className="sidebar-empty">Traces appear here after your first run.</p>}
                    {chats.slice(0, SIDEBAR_TRACES).map((chat) => (
                      <button
                        key={chat.id}
                        className={`trace-item ${view === 'trace' && traceChat?.id === chat.id ? 'trace-item--active' : ''}`}
                        onClick={() => void openTrace(chat.id)}
                        title={chat.title}
                      >
                        <span className="trace-line"><i /><i /><i /></span>
                        <span>
                          <strong>{chat.title}</strong>
                          <small>{chat.runCount} run{chat.runCount === 1 ? '' : 's'} · {chat.models.length} model{chat.models.length === 1 ? '' : 's'}</small>
                        </span>
                        <time>{formatRelative(chat.updatedAt)}</time>
                      </button>
                    ))}
                    <button className="add-subitem" onClick={() => void openTrace(chatId)} disabled={!currentChat}>
                      <Icon name="route" size={14} /> Open current trace
                    </button>
                  </div>
                )}
              </section>
            </div>
            <div className="sidebar-spacer" />
            <div className="usage-card">
              <div><span>Monthly usage</span><strong>68%</strong></div>
              <div className="usage-track"><span /></div>
              <small>32.4K of 50K tokens</small>
              <button>View usage</button>
            </div>
          </div>
        </aside>

        {view === 'trace' && traceChat ? (
          <div className="main-area main-area--trace">
            <TraceView
              chat={traceChat}
              onBack={() => setView('compare')}
              onContinue={() => void openChat(traceChat.id)}
              onExport={() => downloadTrace(traceChat)}
              onDelete={() => void removeChat(traceChat.id)}
              onRated={() => void refreshRatings()}
            />
          </div>
        ) : (
        <div className="main-area">
          {historyError && <p className="api-banner" role="alert">History: {historyError}</p>}
          <div className="comparison-toolbar">
            <div>
              <h1>Compare responses</h1>
              <p>Run one prompt across multiple models</p>
            </div>
            <div className="toolbar-actions">
              <label>Temperature
                <select value={temperature} onChange={(e) => setTemperature(e.target.value)}>
                  <option>0.2</option><option>0.7</option><option>1.0</option>
                </select>
              </label>
              <button
                className="add-model"
                onClick={addPane}
                disabled={!catalog?.length || panes.length >= MAX_PANES}
              >
                <Icon name="plus" size={16} /> Add model
              </button>
            </div>
          </div>

          {catalogError && <p className="api-banner" role="alert">{catalogError}</p>}

          {panes.length === 0 ? (
            <div className="api-empty">{catalog ? 'No models available.' : 'Loading models…'}</div>
          ) : (
            <div className={`chat-grid chat-grid--${panes.length}`}>
              {panes.map((pane, index) => (
                <ChatPane
                  key={index}
                  model={paneModels[index]}
                  route={pane.route}
                  catalog={catalog ?? []}
                  providers={providerStatus}
                  messages={messageMap[index] ?? []}
                  onModelChange={(key) => {
                    clearPane(index);
                    changePane(index, { key, route: '' });
                  }}
                  onRouteChange={(route) => changePane(index, { route })}
                  onClear={() => clearPane(index)}
                  onRate={(messageId, rating) => {
                    setMessageMap((current) => ({
                      ...current,
                      [index]: (current[index] ?? []).map((m) => (m.id === messageId ? { ...m, rating } : m)),
                    }));
                    void refreshRatings();
                  }}
                />
              ))}
            </div>
          )}

          <form className="composer-wrap" onSubmit={sendPrompt}>
            <div className="composer">
              <textarea
                value={prompt}
                onChange={(event) => setPrompt(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder="Ask all models anything..."
                rows={1}
              />
              <div className="composer-bottom">
                <button type="button" className="composer-tool" title="Attach a file"><Icon name="paperclip" size={18} /></button>
                <span>{running ? 'Streaming…' : 'Enter to run · Shift + Enter for a new line'}</span>
                <button type="submit" className="run-button" disabled={!prompt.trim() || running || panes.length === 0}>
                  <Icon name="send" size={16} /> Run on {panes.length} models
                </button>
              </div>
            </div>
            <p>Responses may be inaccurate. Compare outputs before making decisions.</p>
          </form>
        </div>
        )}
      </div>
    </main>
  );
}
