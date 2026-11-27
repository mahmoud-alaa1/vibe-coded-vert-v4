// Ledger, payment methods, purchase and deposit requests, invoice register.
import { supabase, BUCKET } from '../supabase'
import type { LedgerEntry, PaymentMethod, DepositRequest, PurchaseRequest, RegisteredInvoice } from '../types'
import { reportsApi } from './reports'
import { ok } from './util'

export const financeApi = {
  async ledger(unit: string): Promise<LedgerEntry[]> {
    return ok(
      await supabase
        .from('ledger')
        .select('*')
        .eq('unit_id', unit)
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false }),
    )
  },
  async addLedger(e: Omit<LedgerEntry, 'id'>) {
    ok(await supabase.from('ledger').insert(e))
  },
  async deleteLedger(id: string) {
    ok(await supabase.from('ledger').delete().eq('id', id))
  },
  async paymentMethods(): Promise<PaymentMethod[]> {
    return ok(await supabase.rpc('payment_methods'))
  },
  /** Save the data of a method. The database switches it off by itself when the data is incomplete. */
  async savePaymentMethod(
    method: string,
    v: { bank_name: string | null; account_name: string | null; account_number: string | null; label?: string | null },
  ) {
    ok(
      await supabase
        .from('payment_settings')
        .update({ ...v, updated_at: new Date().toISOString() })
        .eq('method', method),
    )
  },
  /** Turn a saved, complete method on or off (the database keeps it off while its data is incomplete). */
  async setPaymentEnabled(method: string, enabled: boolean) {
    ok(
      await supabase
        .from('payment_settings')
        .update({ enabled, updated_at: new Date().toISOString() })
        .eq('method', method),
    )
  },
  async addPaymentMethod(kind: string, label: string): Promise<string> {
    return ok(await supabase.rpc('add_payment_method', { p_kind: kind, p_label: label })) as string
  },
  async deletePaymentMethod(method: string) {
    ok(await supabase.rpc('delete_payment_method', { p_method: method }))
  },
  async purchaseRequests(): Promise<PurchaseRequest[]> {
    return ok(await supabase.from('purchase_requests').select('*').order('created_at', { ascending: false }).limit(200))
  },
  /** Engineer: upload the invoice photo (shrunk first) and send the request. Nothing is spent until staff approve it. */
  async submitPurchase(
    unit: string,
    item: string,
    description: string,
    amount: number,
    invoice: Blob,
    supplierId: string | null,
    supplierName: string,
  ): Promise<void> {
    const uid = (await supabase.auth.getUser()).data.user?.id
    if (!uid) throw new Error('not signed in')
    const path = `purchases/${unit}/${uid}/${crypto.randomUUID()}.jpg`
    const up = await supabase.storage.from(BUCKET).upload(path, invoice, { contentType: 'image/jpeg' })
    if (up.error) throw new Error(up.error.message)
    ok(
      await supabase.rpc('submit_purchase_request', {
        p_unit: unit,
        p_item: item,
        p_description: description,
        p_amount: amount,
        p_invoice: path,
        p_supplier: supplierId,
        p_supplier_name: supplierId ? null : supplierName,
      }),
    )
  },
  /** The invoice register (read-only). Staff get everything, an engineer only the rows they created. Optional date range. */
  async invoiceRegister(from?: string, to?: string): Promise<RegisteredInvoice[]> {
    let q = supabase.from('invoice_register').select('*').order('code', { ascending: false }).limit(10000)
    if (from) q = q.gte('invoice_date', from)
    if (to) q = q.lte('invoice_date', to)
    return ok(await q)
  },
  async reviewPurchase(id: string, approve: boolean, note: string, amount?: number) {
    ok(
      await supabase.rpc('review_purchase_request', {
        p_id: id,
        p_approve: approve,
        p_note: note || null,
        p_amount: approve && amount ? amount : null,
      }),
    )
  },
  async depositRequests(unit?: string): Promise<DepositRequest[]> {
    let q = supabase.from('deposit_requests').select('*').order('created_at', { ascending: false }).limit(300)
    if (unit) q = q.eq('unit_id', unit)
    return ok(await q)
  },
  /** Client: upload the transfer proof (a photo, shrunk first) and send the request. The balance does not change until staff approve it. */
  async submitDeposit(unit: string, method: string, amount: number, reference: string, proof: Blob): Promise<void> {
    const path = `deposits/${unit}/${crypto.randomUUID()}.jpg`
    const up = await supabase.storage.from(BUCKET).upload(path, proof, { contentType: 'image/jpeg' })
    if (up.error) throw new Error(up.error.message)
    ok(
      await supabase.rpc('submit_deposit_request', {
        p_unit: unit,
        p_method: method,
        p_amount: amount,
        p_reference: reference,
        p_proof: path,
      }),
    )
  },
  async reviewDeposit(id: string, approve: boolean, note: string, amount?: number) {
    ok(
      await supabase.rpc('review_deposit_request', {
        p_id: id,
        p_approve: approve,
        p_note: note || null,
        p_amount: approve && amount ? amount : null,
      }),
    )
  },
  /** The bytes of an uploaded invoice picture (for the Excel export), or null when it cannot be read. */
  async invoiceImage(path: string): Promise<Uint8Array | null> {
    try {
      const url = await reportsApi.signedUrl(path)
      if (!url) return null
      const r = await fetch(url)
      if (!r.ok) return null
      return new Uint8Array(await r.arrayBuffer())
    } catch {
      return null
    }
  },
}
