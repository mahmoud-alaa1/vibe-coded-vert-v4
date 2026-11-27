import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { AuthProvider, useAuth } from './auth/AuthProvider'
import Layout from './components/Layout'
import Login from './pages/Login'
import Home from './pages/Home'
import Unit from './pages/Unit'
import Settings from './pages/Settings'
import Support from './pages/Support'
import Messages from './pages/manager/Messages'
import { InvoiceRequests, DepositRequestsPage } from './pages/AccountantRequests'
import EngineerReports from './pages/EngineerReports'
import People from './pages/manager/People'
import Units from './pages/manager/Units'
import TimelineEditor from './pages/manager/TimelineEditor'
import { Loading } from './components/ui'
import { t } from './lib/i18n'

// HashRouter: works on any static host with zero rewrite rules (easy to move hosting).
function Protected({
  manager = false,
  roles,
  children,
}: {
  manager?: boolean
  roles?: string[]
  children: JSX.Element
}) {
  const { loading, session, profile, signOut } = useAuth()
  if (loading) return <Loading />
  if (!session) return <Navigate to="/login" replace />
  if (!profile || !profile.active)
    return (
      <div className="narrow">
        <div className="alert danger">{t.inactive}</div>
        <button className="btn" onClick={signOut}>
          {t.signOut}
        </button>
      </div>
    )
  if (manager && profile.role !== 'manager') return <Navigate to="/" replace />
  if (roles && !roles.includes(profile.role)) return <Navigate to="/" replace />
  return children
}

import Chat from './pages/Chat'
import Craftsmen from './pages/Craftsmen'
import Announcements from './pages/manager/Announcements'
import Suppliers, { SupplierPage } from './pages/Suppliers'

export default function App() {
  return (
    <HashRouter>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route
            element={
              <Protected>
                <Layout />
              </Protected>
            }
          >
            <Route index element={<Home />} />
            <Route path="unit/:id/:tab?" element={<Unit />} />
            <Route path="settings" element={<Settings />} />
            <Route
              path="reports/:unitId?"
              element={
                <Protected roles={['engineer', 'supervisor']}>
                  <EngineerReports />
                </Protected>
              }
            />
            <Route
              path="chat"
              element={
                <Protected roles={['manager', 'engineer', 'accountant', 'tech_engineer', 'supervisor']}>
                  <Chat />
                </Protected>
              }
            />
            <Route path="purchases" element={<Navigate to="/suppliers" replace />} />
            <Route
              path="suppliers"
              element={
                <Protected roles={['manager', 'engineer', 'accountant', 'supervisor']}>
                  <Suppliers />
                </Protected>
              }
            />
            <Route
              path="craftsmen"
              element={
                <Protected roles={['manager', 'engineer', 'supervisor']}>
                  <Craftsmen />
                </Protected>
              }
            />
            <Route
              path="suppliers/:id"
              element={
                <Protected roles={['manager', 'engineer', 'accountant', 'supervisor']}>
                  <SupplierPage />
                </Protected>
              }
            />
            <Route
              path="requests/invoices"
              element={
                <Protected roles={['accountant']}>
                  <InvoiceRequests />
                </Protected>
              }
            />
            <Route
              path="requests/deposits"
              element={
                <Protected roles={['accountant']}>
                  <DepositRequestsPage />
                </Protected>
              }
            />
            <Route
              path="manager/messages"
              element={
                <Protected manager>
                  <Messages />
                </Protected>
              }
            />
            <Route
              path="manager/announcements"
              element={
                <Protected manager>
                  <Announcements />
                </Protected>
              }
            />
            <Route path="support" element={<Support />} />
            <Route
              path="manager/clients"
              element={
                <Protected manager>
                  <People kind="clients" />
                </Protected>
              }
            />
            <Route
              path="manager/staff"
              element={
                <Protected manager>
                  <People kind="staff" />
                </Protected>
              }
            />
            <Route
              path="manager/units"
              element={
                <Protected manager>
                  <Units />
                </Protected>
              }
            />
            <Route
              path="timeline/:unitId?"
              element={
                <Protected roles={['manager', 'engineer']}>
                  <TimelineEditor />
                </Protected>
              }
            />
            <Route
              path="manager/timeline/:unitId?"
              element={
                <Protected manager>
                  <TimelineEditor />
                </Protected>
              }
            />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </HashRouter>
  )
}
