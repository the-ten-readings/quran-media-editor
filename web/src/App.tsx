import { useEffect, useState } from 'react'
import { Brand } from './components/Brand'
import { ProjectsPage } from './components/ProjectsPage'
import { ProjectEditor } from './components/ProjectEditor'
import { ThemeToggle } from './components/ThemeToggle'

type Route = { page: 'home' } | { page: 'project'; id: string }

function readRoute(): Route {
  const match = /^#\/p\/([^/?#]+)/.exec(window.location.hash)
  return match ? { page: 'project', id: decodeURIComponent(match[1]) } : { page: 'home' }
}

export default function App() {
  const [route, setRoute] = useState<Route>(readRoute)

  useEffect(() => {
    const onHash = () => setRoute(readRoute())
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])

  const goHome = () => {
    window.location.hash = '#/'
  }

  const openProject = (id: string) => {
    window.location.hash = `#/p/${encodeURIComponent(id)}`
  }

  if (route.page === 'project') {
    return <ProjectEditor key={route.id} id={route.id} onBack={goHome} />
  }

  return (
    <div className="home">
      <header className="home-bar">
        <Brand />
        <div className="home-actions">
          <span className="local-chip">Runs on this machine</span>
          <ThemeToggle />
        </div>
      </header>
      <ProjectsPage onOpen={openProject} />
    </div>
  )
}
