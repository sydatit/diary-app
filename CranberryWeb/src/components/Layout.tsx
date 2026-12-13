import { useEffect, useRef, type MouseEvent } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { BookOpen, Home, LogOut, PenLine, Settings, ShieldCheck } from 'lucide-react'
import { Brand } from './Brand'
import { ThemeToggle } from './ThemeToggle'
import { useAuth } from '../auth/AuthContext'
import { useI18n, type TKey } from '../i18n'
import { resumeDrafts } from '../lib/autosave'

const links: { to: string; label: TKey; icon: typeof Home; end: boolean }[] = [
  { to: '/', label: 'nav.today', icon: Home, end: true },
  { to: '/journal', label: 'nav.journal', icon: BookOpen, end: false },
  { to: '/settings', label: 'nav.settings', icon: Settings, end: false },
]

export function Layout() {
  const { profile, signOut, userId } = useAuth()
  const { t } = useI18n()
  const navigate = useNavigate()
  const initial = profile?.userName?.[0]?.toUpperCase() ?? '?'

  // The writing screen (with the rich-text editor) is a separate download. Fetch it once the app has
  // settled, so the first tap on "write" does not wait for it. Skipped when the user asked to save data.
  useEffect(() => {
    if (import.meta.env.MODE === 'test') return
    if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return
    const timer = window.setTimeout(() => void import('../pages/EntryEditor').catch(() => {}), 2500)
    return () => window.clearTimeout(timer)
  }, [])

  // What an earlier visit wrote and could not save (no network, app closed) goes to the server now.
  // Except an entry that was changed on another device meanwhile: that one is opened instead, where the
  // user is asked which version to keep. Not if they are already writing something.
  const path = useRef('')
  path.current = useLocation().pathname
  useEffect(() => {
    if (!userId) return
    let asked = false
    resumeDrafts(userId, (id) => {
      if (asked || /^\/journal\/./.test(path.current)) return
      asked = true
      navigate(`/journal/${id}`)
    })
  }, [userId, navigate])

  // Moves the focus into the page without touching the address (a "#main" there would be read as a route).
  const skipToMain = (e: MouseEvent) => {
    e.preventDefault()
    document.getElementById('main')?.focus()
  }

  return (
    <div className="shell">
      <a className="skip-link" href="#main" onClick={skipToMain}>
        {t('nav.skip')}
      </a>
      <aside className="sidebar">
        <Brand />
        <button className="btn btn-primary btn-block sidebar-cta" onClick={() => navigate('/journal/new')}>
          <PenLine size={16} />
          <span>{t('nav.reflect')}</span>
        </button>
        <nav aria-label={t('nav.main')}>
          {links.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className="nav-link">
              <Icon size={18} />
              <span>{t(label)}</span>
            </NavLink>
          ))}
          {profile?.isAdmin && (
            <NavLink to="/admin" className="nav-link">
              <ShieldCheck size={18} />
              <span>{t('nav.admin')}</span>
            </NavLink>
          )}
        </nav>
        <div className="sidebar-user">
          <span className="avatar">{initial}</span>
          <span className="sidebar-user-name">{profile?.userName}</span>
          <ThemeToggle />
          <button className="icon-btn" onClick={signOut} aria-label={t('common.signOut')} title={t('common.signOut')}>
            <LogOut size={16} />
          </button>
        </div>
      </aside>

      <header className="topbar">
        <Brand />
        <div className="row">
          <ThemeToggle />
          <span className="avatar">{initial}</span>
        </div>
      </header>

      <main className="main" id="main" tabIndex={-1}>
        <div className="container">
          <Outlet />
        </div>
      </main>

      <nav className="tabbar" aria-label={t('nav.main')}>
        {links.slice(0, 2).map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className="tab">
            <Icon size={20} />
            <span>{t(label)}</span>
          </NavLink>
        ))}
        <NavLink to="/journal/new" className="tab tab-fab" aria-label={t('nav.reflectToday')}>
          <PenLine size={20} />
        </NavLink>
        {links.slice(2).map(({ to, label, icon: Icon, end }) => (
          <NavLink key={to} to={to} end={end} className="tab">
            <Icon size={20} />
            <span>{t(label)}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
