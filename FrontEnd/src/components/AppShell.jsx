import './AppShell.css'

const modules = [
  { id: 'monitoring', label: 'Live Monitoring' },
  { id: 'evidence', label: 'Evidence Management' },
]

export default function AppShell({ activeModule, onNavigate, children }) {
  return (
    <main className="vas-app">
      <header className="topbar">
        <a className="brand" href="#monitoring" onClick={() => onNavigate('monitoring')}>
          <span className="brand-mark">
            <img className="brand-logo" src="/vas-logo.svg" alt="VAS logo" />
          </span>
          <span className="brand-copy">
            <span className="brand-topline">
              <span className="brand-name">VAS</span>
              <span className="brand-tag">EXAMINATION INTELLIGENCE</span>
            </span>
            <span className="brand-title">Virtual Assistant Supervisor</span>
            <span className="brand-subtitle">AI examination supervision platform</span>
          </span>
        </a>

        <nav className="module-nav" aria-label="VAS modules">
          {modules.map((module) => (
            <button
              key={module.id}
              type="button"
              className={`module-nav-button ${activeModule === module.id ? 'active' : ''}`}
              aria-current={activeModule === module.id ? 'page' : undefined}
              onClick={() => onNavigate(module.id)}
            >
              {module.label}
            </button>
          ))}
        </nav>
      </header>
      {children}
    </main>
  )
}
