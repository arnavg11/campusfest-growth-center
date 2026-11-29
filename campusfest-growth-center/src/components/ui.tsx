import { useEffect, type ReactNode } from 'react'

export function Card({ title, subtitle, actions, children, className = '' }: { title?: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && <header className="card-h"><div><h3>{title}</h3>{subtitle && <p className="muted small">{subtitle}</p>}</div>{actions && <div className="row gap">{actions}</div>}</header>}
      {children}
    </section>
  )
}

export function Stat({ label, value, sub, progress, tone }: { label: string; value: ReactNode; sub?: ReactNode; progress?: number | null; tone?: 'good' | 'warn' | 'bad' }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {progress !== undefined && progress !== null && (
        <div className="bar" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
          <span className={`bar-fill ${tone ?? ''}`} style={{ width: `${Math.min(100, Math.max(0, progress * 100))}%` }} />
        </div>
      )}
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  )
}

const VERDICT: Record<string, { label: string; icon: string }> = {
  scale: { label: 'Scale', icon: '▲' }, change: { label: 'Change', icon: '◆' }, stop: { label: 'Stop / cut', icon: '■' }, watch: { label: 'Watch', icon: '●' },
}
export function Verdict({ v }: { v: string }) {
  const x = VERDICT[v] ?? { label: v, icon: '•' }
  return <span className={`verdict v-${v}`}><span aria-hidden>{x.icon}</span> {x.label}</span>
}

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: string }) {
  return <span className={`badge b-${tone}`}>{children}</span>
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k)
  }, [onClose])
  return (
    <div className="modal-bg" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <header className="card-h"><h3>{title}</h3><button className="ghost" onClick={onClose} aria-label="Close">✕</button></header>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small className="muted">{hint}</small>}</label>
}

export function Empty({ children }: { children: ReactNode }) { return <div className="empty">{children}</div> }
