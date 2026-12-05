import { FormEvent, useEffect, useMemo, useState } from 'react';

type IconName =
  | 'bolt'
  | 'chart'
  | 'chat'
  | 'check'
  | 'chevron'
  | 'code'
  | 'copy'
  | 'download'
  | 'folder'
  | 'grid'
  | 'more'
  | 'paperclip'
  | 'play'
  | 'plus'
  | 'route'
  | 'send'
  | 'settings'
  | 'sliders'
  | 'sparkles'
  | 'moon'
  | 'sun'
  | 'trash';

type Model = {
  id: string;
  name: string;
  maker: string;
  mark: string;
  color: string;
  tint: string;
  latency: string;
  inputCost: string;
};

type Message = {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  time: string;
  tokens?: number;
};

const models: Model[] = [
  {
    id: 'gpt-5',
    name: 'GPT-5',
    maker: 'OpenAI',
    mark: 'OA',
    color: '#18181b',
    tint: '#f4f4f5',
    latency: '1.2s',
    inputCost: '$1.25 / 1M',
  },
  {
    id: 'llama',
    name: 'Llama 4 Maverick',
    maker: 'Meta',
    mark: '∞',
    color: '#1f6feb',
    tint: '#eef6ff',
    latency: '0.8s',
    inputCost: '$0.27 / 1M',
  },
  {
    id: 'claude',
    name: 'Claude Sonnet 4',
    maker: 'Anthropic',
    mark: 'A',
    color: '#c15f3c',
    tint: '#fff5f0',
    latency: '1.4s',
    inputCost: '$3.00 / 1M',
  },
  {
    id: 'gemini',
    name: 'Gemini 2.5 Pro',
    maker: 'Google',
    mark: 'G',
    color: '#7357d9',
    tint: '#f4f0ff',
    latency: '1.0s',
    inputCost: '$1.25 / 1M',
  },
];

const initialMessages: Record<string, Message[]> = {
  'gpt-5': [
    {
      id: 1,
      role: 'user',
      text: 'Explain the concept of emergence in complex systems using a simple analogy.',
      time: '10:42 AM',
    },
    {
      id: 2,
      role: 'assistant',
      text: 'Think of a flock of birds. No single bird is in charge, and each one follows just a few simple rules: stay near the group, avoid collisions, and match the direction of nearby birds.',
      time: '10:42 AM',
      tokens: 78,
    },
    {
      id: 3,
      role: 'assistant',
      text: 'Yet together, they create sweeping, coordinated patterns in the sky. Those patterns aren’t programmed into any individual bird—they emerge from many simple interactions. Complex systems often work the same way: the whole develops properties that its individual parts don’t have.',
      time: '10:42 AM',
      tokens: 91,
    },
  ],
  llama: [
    {
      id: 1,
      role: 'user',
      text: 'Explain the concept of emergence in complex systems using a simple analogy.',
      time: '10:42 AM',
    },
    {
      id: 2,
      role: 'assistant',
      text: 'Imagine an ant colony. Each ant follows basic instincts—search for food, leave a scent trail, and follow stronger trails.',
      time: '10:42 AM',
      tokens: 52,
    },
    {
      id: 3,
      role: 'assistant',
      text: 'No ant understands the colony’s overall strategy, but together they build nests, find efficient food routes, and adapt to threats. This organized behavior “emerges” from simple local actions, without a central planner.',
      time: '10:42 AM',
      tokens: 74,
    },
  ],
};

function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  const paths: Record<IconName, React.ReactNode> = {
    bolt: <path d="m13 2-8 11h7l-1 9 8-12h-7l1-8Z" />,
    chart: <><path d="M4 19V9M10 19V5M16 19v-7M22 19H2" /><path d="m3 6 5-3 5 4 7-5" /></>,
    chat: <><path d="M20 15a3 3 0 0 1-3 3H9l-5 3v-6a3 3 0 0 1-1-2V7a3 3 0 0 1 3-3h11a3 3 0 0 1 3 3v8Z" /><path d="M8 9h8M8 13h5" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    chevron: <path d="m8 10 4 4 4-4" />,
    code: <><path d="m8 9-4 3 4 3M16 9l4 3-4 3M14 5l-4 14" /></>,
    copy: <><rect x="8" y="8" width="11" height="11" rx="2" /><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2" /></>,
    download: <><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 20h14" /></>,
    folder: <path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />,
    grid: <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></>,
    more: <><circle cx="5" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" /><circle cx="19" cy="12" r="1" fill="currentColor" stroke="none" /></>,
    moon: <path d="M20 15.3A8.5 8.5 0 0 1 8.7 4 8.5 8.5 0 1 0 20 15.3Z" />,
    paperclip: <path d="m20 11.5-8.5 8.4a5 5 0 0 1-7-7L14 3.5a3.5 3.5 0 0 1 5 5L9.5 18a2 2 0 0 1-3-3l8-8" />,
    play: <path d="m9 7 8 5-8 5V7Z" />,
    plus: <path d="M12 5v14M5 12h14" />,
    route: <><circle cx="6" cy="18" r="2" /><circle cx="18" cy="6" r="2" /><path d="M8 18h3a3 3 0 0 0 3-3V9a3 3 0 0 1 3-3h-1M6 16V8" /><circle cx="6" cy="6" r="2" /></>,
    send: <path d="m4 4 17 8-17 8 3-8-3-8Zm3 8h14" />,
    settings: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6 1.7 1.7 0 0 0 10 3v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" /></>,
    sliders: <><path d="M4 7h10M18 7h2M4 17h3M11 17h9" /><circle cx="16" cy="7" r="2" /><circle cx="9" cy="17" r="2" /></>,
    sparkles: <><path d="m12 3 1.2 3.3L16.5 8l-3.3 1.2L12 12.5l-1.2-3.3L7.5 8l3.3-1.7L12 3ZM18 14l.8 2.2L21 17l-2.2.8L18 20l-.8-2.2L15 17l2.2-.8L18 14ZM5 12l.7 1.8 1.8.7-1.8.7L5 17l-.7-1.8-1.8-.7 1.8-.7L5 12Z" /></>,
    sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
    trash: <><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5" /></>,
  };
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

function ModelBadge({ model, small = false }: { model: Model; small?: boolean }) {
  return (
    <span
      className={`model-badge ${small ? 'model-badge--small' : ''}`}
      style={{ background: model.tint, color: model.color }}
    >
      {model.mark}
    </span>
  );
}

function SignInPage({ onSignIn }: { onSignIn: () => void }) {
  const [showPassword, setShowPassword] = useState(false);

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
        <footer className="story-footer">
          <div className="avatar-stack"><span>AK</span><span>JM</span><span>SL</span></div>
          <p><strong>Trusted by 2,000+ builders</strong><small>Shipping better AI products every day</small></p>
        </footer>
      </section>

      <section className="signin-panel">
        <div className="mobile-signin-brand">
          <span className="brand-mark"><Icon name="bolt" size={17} /></span>
          <strong>OpenHarness</strong>
        </div>
        <div className="signin-card">
          <header>
            <span className="welcome-mark"><Icon name="bolt" size={20} /></span>
            <h2>Welcome back</h2>
            <p>Sign in to continue to your workspace</p>
          </header>

          <div className="sso-row">
            <button type="button" onClick={onSignIn}><span className="google-mark">G</span> Continue with Google</button>
            <button type="button" onClick={onSignIn} aria-label="Continue with GitHub">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 2a10 10 0 0 0-3.2 19.5c.5.1.7-.2.7-.5v-1.9c-2.8.6-3.4-1.2-3.4-1.2-.5-1.2-1.1-1.5-1.1-1.5-.9-.6.1-.6.1-.6 1 0 1.6 1 1.6 1 .9 1.6 2.4 1.1 2.9.9.1-.7.4-1.1.7-1.4-2.3-.3-4.7-1.1-4.7-5a3.9 3.9 0 0 1 1-2.7c-.1-.3-.4-1.3.1-2.7 0 0 .9-.3 2.8 1a9.6 9.6 0 0 1 5.1 0c2-1.3 2.8-1 2.8-1 .6 1.4.2 2.4.1 2.7a3.9 3.9 0 0 1 1 2.7c0 3.9-2.4 4.7-4.7 5 .4.3.7.9.7 1.8V21c0 .3.2.6.7.5A10 10 0 0 0 12 2Z" />
              </svg>
            </button>
          </div>

          <div className="signin-divider"><span>or continue with email</span></div>

          <form onSubmit={(event) => { event.preventDefault(); onSignIn(); }}>
            <label>
              <span>Email address</span>
              <input type="email" placeholder="you@company.com" required />
            </label>
            <label>
              <span>Password <button type="button">Forgot password?</button></span>
              <div className="password-field">
                <input type={showPassword ? 'text' : 'password'} placeholder="Enter your password" minLength={6} required />
                <button type="button" onClick={() => setShowPassword((current) => !current)}>
                  {showPassword ? 'Hide' : 'Show'}
                </button>
              </div>
            </label>
            <label className="remember-row">
              <input type="checkbox" defaultChecked />
              <span>Keep me signed in</span>
            </label>
            <button className="signin-submit" type="submit">Sign in to OpenHarness <span>→</span></button>
          </form>

          <p className="signup-link">New to OpenHarness? <button onClick={onSignIn}>Create an account</button></p>
        </div>
        <footer className="signin-legal">
          <span>© 2025 OpenHarness</span>
          <a href="#">Privacy</a>
          <a href="#">Terms</a>
          <a href="#">Help</a>
        </footer>
      </section>
    </main>
  );
}

function ChatPane({
  model,
  messages,
  onModelChange,
  onClear,
}: {
  model: Model;
  messages: Message[];
  onModelChange: (id: string) => void;
  onClear: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [copied, setCopied] = useState<number | null>(null);

  return (
    <section className="chat-pane">
      <header className="model-header">
        <div className="model-picker-wrap">
          <button className="model-picker" onClick={() => setMenuOpen(!menuOpen)} aria-expanded={menuOpen}>
            <ModelBadge model={model} />
            <span>
              <strong>{model.name}</strong>
              <small>{model.maker}</small>
            </span>
            <Icon name="chevron" size={15} />
          </button>
          {menuOpen && (
            <div className="model-menu">
              {models.map((option) => (
                <button
                  key={option.id}
                  onClick={() => {
                    onModelChange(option.id);
                    setMenuOpen(false);
                  }}
                >
                  <ModelBadge model={option} small />
                  <span>
                    <strong>{option.name}</strong>
                    <small>{option.maker}</small>
                  </span>
                  {option.id === model.id && <Icon name="check" size={16} />}
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="header-actions">
          <button className="icon-button" title="Model settings"><Icon name="sliders" /></button>
          <button className="icon-button" title="More options"><Icon name="more" /></button>
        </div>
      </header>

      <div className="model-stats">
        <span><i className="status-dot" /> Connected</span>
        <span>Latency <b>{model.latency}</b></span>
        <span>Input <b>{model.inputCost}</b></span>
      </div>

      <div className="messages">
        {messages.length === 0 ? (
          <div className="empty-state">
            <ModelBadge model={model} />
            <h3>Start a new comparison</h3>
            <p>Your prompt will appear here when you run it across the selected models.</p>
          </div>
        ) : (
          messages.map((message) => (
            <article key={message.id} className={`message message--${message.role}`}>
              <div className="message-meta">
                {message.role === 'assistant' ? <ModelBadge model={model} small /> : <span className="you-avatar">YO</span>}
                <strong>{message.role === 'assistant' ? model.name : 'You'}</strong>
                <time>{message.time}</time>
              </div>
              <p>{message.text}</p>
              {message.role === 'assistant' && (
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
                  <span>{message.tokens} tokens</span>
                </footer>
              )}
            </article>
          ))
        )}
      </div>
      <button className="clear-button" onClick={onClear}><Icon name="trash" size={15} /> Clear chat</button>
    </section>
  );
}

export default function App() {
  const [signedIn, setSignedIn] = useState(false);
  const [activeModels, setActiveModels] = useState(['gpt-5', 'llama']);
  const [messageMap, setMessageMap] = useState(initialMessages);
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

  const panes = useMemo(
    () => activeModels.map((id) => models.find((model) => model.id === id) ?? models[0]),
    [activeModels],
  );

  if (!signedIn) {
    return <SignInPage onSignIn={() => setSignedIn(true)} />;
  }

  function sendPrompt(event: FormEvent) {
    event.preventDefault();
    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) return;
    const time = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    setMessageMap((current) => {
      const next = { ...current };
      activeModels.forEach((modelId) => {
        const existing = next[modelId] ?? [];
        const response = modelId === 'llama'
          ? `A practical way to approach this is to break it into small, observable parts. Start with the simplest case, test the result, and then add complexity while measuring what changes.`
          : `Here’s a concise way to think about it: begin with the core principle, connect it to a concrete example, and use that example to test where the idea holds—and where it needs nuance.`;
        next[modelId] = [
          ...existing,
          { id: Date.now(), role: 'user', text: cleanPrompt, time },
          { id: Date.now() + 1, role: 'assistant', text: response, time, tokens: 54 },
        ];
      });
      return next;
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
          <span>Untitled evaluation</span>
          <button aria-label="Rename evaluation"><Icon name="chevron" size={14} /></button>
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
          <button className="text-button"><Icon name="download" size={16} /> Export</button>
          <button className="icon-button"><Icon name="settings" /></button>
          <span className="avatar">AK</span>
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
                    <button className="chat-group chat-group--active">
                      <span><Icon name="folder" size={14} /> Emergence analogy</span>
                      <Icon name="more" size={15} />
                    </button>
                    <button className="model-session model-session--active">
                      <ModelBadge model={models[0]} small />
                      <span><strong>GPT-5</strong><small>3 messages</small></span>
                      <i className="live-dot" />
                    </button>
                    <button className="model-session">
                      <ModelBadge model={models[1]} small />
                      <span><strong>Llama 4</strong><small>3 messages</small></span>
                    </button>
                    <button className="chat-group chat-group--muted">
                      <span><Icon name="folder" size={14} /> Code refactor test</span>
                      <small>3</small>
                    </button>
                    <button className="add-subitem"><Icon name="plus" size={14} /> New chat</button>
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
                    <button className="capability-item">
                      <span className="capability-mark"><Icon name="sparkles" size={14} /></span>
                      <span><strong>Answer quality</strong><small>Accuracy · Relevance</small></span>
                      <span className="item-count">4</span>
                    </button>
                    <button className="capability-item">
                      <span className="capability-mark"><Icon name="check" size={14} /></span>
                      <span><strong>Safety & bias</strong><small>3 metrics</small></span>
                      <span className="draft-badge">DRAFT</span>
                    </button>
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
                    <button className="trace-item">
                      <span className="trace-line"><i /><i /><i /></span>
                      <span><strong>Latest comparison</strong><small>12 steps · 2 models</small></span>
                      <time>Now</time>
                    </button>
                    <button className="add-subitem"><Icon name="plus" size={14} /> Open trace</button>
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

        <div className="main-area">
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
                onClick={() => {
                  const candidate = models.find((model) => !activeModels.includes(model.id));
                  if (candidate && activeModels.length < 3) setActiveModels([...activeModels, candidate.id]);
                }}
                disabled={activeModels.length >= 3}
              >
                <Icon name="plus" size={16} /> Add model
              </button>
            </div>
          </div>

          <div className={`chat-grid chat-grid--${panes.length}`}>
            {panes.map((model, index) => (
              <ChatPane
                key={`${index}-${model.id}`}
                model={model}
                messages={messageMap[model.id] ?? []}
                onModelChange={(id) => setActiveModels((current) => current.map((item, i) => i === index ? id : item))}
                onClear={() => setMessageMap((current) => ({ ...current, [model.id]: [] }))}
              />
            ))}
          </div>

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
                <span>⌘ + Enter to run</span>
                <button type="submit" className="run-button" disabled={!prompt.trim()}>
                  <Icon name="send" size={16} /> Run on {panes.length} models
                </button>
              </div>
            </div>
            <p>Responses may be inaccurate. Compare outputs before making decisions.</p>
          </form>
        </div>
      </div>
    </main>
  );
}
