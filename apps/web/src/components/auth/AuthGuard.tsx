import type { ReactNode } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { loginPathFor } from '../../lib/nextPath'
import { useAuth } from '../../hooks/useAuth'

export function AuthGuard({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth()
  const location = useLocation()
  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-caddie-bg text-caddie-ink-dim text-meta">
        Loading…
      </div>
    )
  }
  if (!user) return <Navigate to={loginPathFor(location.pathname + location.search)} replace />
  return <>{children}</>
}
