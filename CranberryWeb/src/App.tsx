import { lazy, Suspense } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider } from './auth/AuthContext'
import { GuestOnly, RequireAuth } from './auth/RequireAuth'
import { ToastProvider } from './components/Toast'
import { ThemeProvider } from './lib/theme'
import { LanguageProvider } from './i18n'
import { Layout } from './components/Layout'
import SignIn from './pages/SignIn'
import Register from './pages/Register'
import VerifyEmail from './pages/VerifyEmail'
import Dashboard from './pages/Dashboard'
import Journal from './pages/Journal'
import EntryEditor from './pages/EntryEditor'
import Settings from './pages/Settings'
import { FullPageSpinner } from './components/Spinner'

// Trial page for the new editor: its own chunk (the editor library is big), and nothing links to it.
const EditorLab = lazy(() => import('./pages/lab/EditorLab'))
// Admins only, so everyone else never downloads it.
const AdminUsers = lazy(() => import('./pages/admin/AdminUsers'))

export default function App() {
  return (
    <ThemeProvider>
    <LanguageProvider>
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <Routes>
            <Route element={<GuestOnly />}>
              <Route path="/signin" element={<SignIn />} />
              <Route path="/register" element={<Register />} />
              <Route path="/verify" element={<VerifyEmail />} />
            </Route>
            <Route element={<RequireAuth />}>
              <Route element={<Layout />}>
                <Route index element={<Dashboard />} />
                <Route path="journal" element={<Journal />} />
                <Route path="journal/new" element={<EntryEditor />} />
                <Route path="journal/:id" element={<EntryEditor key="edit" />} />
                <Route path="settings" element={<Settings />} />
                <Route
                  path="lab/editor"
                  element={
                    <Suspense fallback={<FullPageSpinner />}>
                      <EditorLab />
                    </Suspense>
                  }
                />
                <Route
                  path="admin"
                  element={
                    <Suspense fallback={<FullPageSpinner />}>
                      <AdminUsers />
                    </Suspense>
                  }
                />
              </Route>
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
    </LanguageProvider>
    </ThemeProvider>
  )
}
