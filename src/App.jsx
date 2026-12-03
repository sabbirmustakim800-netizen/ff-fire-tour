import { useState } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import UserApp from './pages/UserApp'
import AdminPanel from './pages/AdminPanel'
import AuthScreen from './pages/AuthScreen'
import AdminGate from './pages/AdminGate'
import AppGate from './components/AppGate'
import { getSession, saveSession } from './utils/auth'

/* VITE_ADMIN_APP=1 (admin APK) or the injected admin-port flag both boot admin-only. */
const IS_ADMIN_APP = import.meta.env.VITE_ADMIN_APP === '1'
  || (typeof window !== 'undefined' && window.__FF_ADMIN_APP__ === 1)

const ADMIN_PATH = '/control-x7k9m'

export default function App() {
  const [session, setSession] = useState(() => getSession())

  function handleAuth(next) {
    if (next) saveSession(next)
    setSession(next)
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={
          IS_ADMIN_APP
            ? <Navigate to={ADMIN_PATH} replace />
            : session
              ? <AppGate><UserApp session={session} /></AppGate>
              : <AuthScreen onAuth={handleAuth} />
        } />
        <Route path={ADMIN_PATH} element={<AdminGate><AdminPanel /></AdminGate>} />
        <Route path="*" element={<Navigate to={IS_ADMIN_APP ? ADMIN_PATH : '/'} replace />} />
      </Routes>
    </BrowserRouter>
  )
}
