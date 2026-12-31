import { useEffect, useState } from 'react'
import './App.css'
import AppShell from './components/AppShell.jsx'
import EvidenceManagementPage from './pages/EvidenceManagementPage.jsx'
import LiveMonitoringPage from './pages/LiveMonitoringPage.jsx'

function moduleFromHash() {
  return window.location.hash === '#evidence' ? 'evidence' : 'monitoring'
}

function App() {
  const [activeModule, setActiveModule] = useState(moduleFromHash)

  useEffect(() => {
    const syncModule = () => setActiveModule(moduleFromHash())
    window.addEventListener('hashchange', syncModule)
    return () => window.removeEventListener('hashchange', syncModule)
  }, [])

  const navigateTo = (module) => {
    const nextHash = module === 'evidence' ? '#evidence' : '#monitoring'
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash
    } else {
      setActiveModule(module)
    }
  }

  return (
    <AppShell activeModule={activeModule} onNavigate={navigateTo}>
      {activeModule === 'evidence' ? <EvidenceManagementPage /> : <LiveMonitoringPage />}
    </AppShell>
  )
}

export default App
