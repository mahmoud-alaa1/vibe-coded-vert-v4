// Suppliers, supplier invoices and payments.
import { supabase, BUCKET } from '../supabase'
import type { Supplier, SupplierInvoice, SupplierBalance, SupplierPayment } from '../types'
import { ok } from './util'

export const suppliersApi = {
  async suppliers(): Promise<Supplier[]> {
    return ok(await supabase.from('suppliers').select('*').order('code'))
  },
  async supplierBalances(): Promise<SupplierBalance[]> {
    return ok(await supabase.rpc('supplier_balances'))
  },
  async supplierInvoices(): Promise<SupplierInvoice[]> {
    return ok(
      await supabase
        .from('supplier_invoices')
        .select('*')
        .order('invoice_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(500),
    )
  },
  async supplierPayments(): Promise<SupplierPayment[]> {
    return ok(
      await supabase
        .from('supplier_payments')
        .select('*')
        .order('payment_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(500),
    )
  },
  async reviewSupplierInvoice(id: string, approve: boolean): Promise<void> {
    ok(await supabase.rpc('review_supplier_invoice', { p_id: id, p_approve: approve }))
  },
  async editSupplierInvoice(
    id: string,
    supplier: string,
    unit: string,
    date: string,
    description: string,
    amount: number,
  ): Promise<void> {
    ok(
      await supabase.rpc('edit_supplier_invoice', {
        p_id: id,
        p_supplier: supplier,
        p_unit: unit,
        p_date: date,
        p_description: description,
        p_amount: amount,
      }),
    )
  },
  async markSupplierInvoicePaid(id: string, method = 'cash'): Promise<void> {
    ok(await supabase.rpc('mark_supplier_invoice_paid', { p_id: id, p_method: method }))
  },
  async saveSupplier(s: {
    id?: string | null
    code: string
    name: string
    phone: string
    category: string
    branch: string
    active: boolean
  }) {
    ok(
      await supabase.rpc('manager_save_supplier', {
        p_id: s.id ?? null,
        p_code: s.code,
        p_name: s.name,
        p_phone: s.phone,
        p_category: s.category,
        p_branch: s.branch,
        p_active: s.active,
      }),
    )
  },
  /** Log an invoice drawn from a supplier (photo uploaded first). Cash = 0 on the supplier account, credit = negative. Units are not touched. */
  async addSupplierInvoice(
    supplier: string,
    unit: string,
    date: string,
    description: string,
    kind: 'cash' | 'credit',
    amount: number,
    invoice: Blob,
  ): Promise<void> {
    const uid = (await supabase.auth.getUser()).data.user?.id
    if (!uid) throw new Error('not signed in')
    const path = `supplier-invoices/${supplier}/${uid}/${crypto.randomUUID()}.jpg`
    const up = await supabase.storage.from(BUCKET).upload(path, invoice, { contentType: 'image/jpeg' })
    if (up.error) throw new Error(up.error.message)
    ok(
      await supabase.rpc('add_supplier_invoice', {
        p_supplier: supplier,
        p_unit: unit,
        p_date: date,
        p_description: description,
        p_kind: kind,
        p_amount: amount,
        p_invoice: path,
      }),
    )
  },
}
