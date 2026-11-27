import { Link } from 'react-router-dom'
import { Card, Empty, ErrorBox, Loading, SignedLink } from '../components/ui'
import { StaffDeposits } from '../components/Deposits'
import { api } from '../lib/api'
import { useAsync } from '../lib/hooks'
import { fmtDate, fmtMoney, t } from '../lib/i18n'
import { InvActions, InvStatus } from './Suppliers'

/** Accountant tab: invoices the staff asked to register. Approve adds it to the supplier account; "تم الدفع" pays it. */
export function InvoiceRequests() {
  const { data, error, loading, reload } = useAsync(async () => {
    const [invs, sups] = await Promise.all([api.supplierInvoices(), api.suppliers()])
    return { invs, names: Object.fromEntries(sups.map((s) => [s.id, s.name])) as Record<string, string> }
  }, [])
  if (loading) return <Loading />
  if (error || !data) return <ErrorBox msg={error} />
  const list = data.invs.filter((i) => i.status !== undefined)
  const pending = list.filter((i) => i.status === 'pending')
  const rest = list.filter((i) => i.status !== 'pending').slice(0, 30)
  const card = (i: (typeof list)[number]) => (
    <li key={i.id} className="pr-card inner">
      <div className="row between wrap">
        <strong>
          <Link to={`/suppliers/${i.supplier_id}`}>{data.names[i.supplier_id] ?? ''}</Link>
        </strong>
        <InvStatus i={i} />
      </div>
      <small className="muted">
        {fmtDate(i.invoice_date)} · {t.sup.by}: {i.added_by_name} · {t.sup.unit}: {i.unit_code}
      </small>
      {i.description && <span>{i.description}</span>}
      <div className="row wrap">
        <strong>{fmtMoney(i.amount)}</strong>
        <SignedLink path={i.invoice_path}>{t.pr.viewInvoice}</SignedLink>
      </div>
      <InvActions i={i} onDone={reload} />
    </li>
  )
  return (
    <>
      <h2>{t.invReqNav}</h2>
      <Card title={`${t.sup.stPending} (${pending.length})`}>
        {pending.length ? <ul className="pr-list">{pending.map(card)}</ul> : <Empty>{t.supportNone}</Empty>}
      </Card>
      {rest.length > 0 && (
        <Card title={t.depReviewed}>
          <ul className="pr-list">{rest.map(card)}</ul>
        </Card>
      )}
    </>
  )
}

/** Accountant tab: client deposit requests across all units. */
export function DepositRequestsPage() {
  return (
    <>
      <h2>{t.depReqNav}</h2>
      <StaffDeposits always onChange={() => {}} />
    </>
  )
}
