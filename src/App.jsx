import { useState } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import UserApp from './pages/UserApp'
import AdminPanel from './pages/AdminPanel'
import AuthScreen from './pages/AuthScreen'
import AppGate from './components/AppGate'
import { getSession, saveSession } from './utils/auth'

const IS_ADMIN_APP = import.meta.env.VITE_ADMIN_APP === '1'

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
            ? <Navigate to="/control-x7k9m" replace />
            : session
              ? <AppGate><UserApp session={session} /></AppGate>
              : <AuthScreen onAuth={handleAuth} />
        } />
        <Route path="/control-x7k9m" element={<AdminPanel />} />
        <Route path="*" element={<Navigate to={IS_ADMIN_APP ? '/control-x7k9m' : '/'} replace />} />
      </Routes>
    </BrowserRouter>
  )
}
