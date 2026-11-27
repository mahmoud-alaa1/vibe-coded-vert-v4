export interface Notif {
  kind: string
  unit_id: string | null
  unit_name: string | null
  actor_name: string | null
  label: string | null
  amount: number | null
  at: string
}
export type Role = 'manager' | 'engineer' | 'tech_engineer' | 'supervisor' | 'accountant' | 'client'
export type WorkItem = 'plumbing' | 'plaster' | 'electric' | 'paint' | 'other'

export interface Profile {
  id: string
  email: string
  full_name: string
  phone: string | null
  role: Role
  active: boolean
  avatar_path?: string | null
}
export interface UnitOverview {
  id: string
  code: string
  name: string
  address: string | null
  status: 'active' | 'paused' | 'done'
  safety_limit: number | null
  client_id: string | null
  client_name: string | null
  client_email: string | null
  progress: number
  deposits: number | null
  expenses: number | null
  balance: number | null
  stopped: boolean
  engineers: { id: string; name: string; role?: Role }[] | null
}
export interface ChatMention {
  type: 'unit' | 'user'
  id: string
  label: string
}
export interface ChatMember {
  id: string
  full_name: string
  role: Role
}
export interface ChatMessage {
  reply_to: string | null
  attachment_path: string | null
  attachment_kind: 'image' | 'audio' | null
  attachment_secs: number | null
  mentions: ChatMention[]
  id: string
  author_id: string
  author_name: string | null
  author_role: string | null
  unit_id: string | null
  body: string
  created_at: string
}
export interface TimelineItem {
  id: string
  unit_id: string
  title: string
  start_date: string | null
  end_date: string | null
  progress: number
  status: 'pending' | 'active' | 'done'
  sort: number
  duration_days?: number | null
  stage?: 'waiting_design' | 'ready' | 'started' | null
  description?: string | null
  craftsman_id?: string | null
}
export interface LedgerEntry {
  id: string
  unit_id: string
  entry_date: string
  kind: 'deposit' | 'expense'
  amount: number
  method: 'cash' | 'bank'
  reference: string | null
  description: string | null
  attachment_path: string | null
  work_item_id?: string | null
  timeline_item_id?: string | null
}
export interface WorkItemRow {
  id: string
  unit_id: string
  title: string
  created_at: string
}
export interface Report {
  id: string
  unit_id: string
  report_date: string
  work_item: WorkItem
  is_new_work: boolean
  description: string
  photos: string[]
  work_item_id: string | null
  timeline_item_id: string | null
  place: string | null
  author_id: string | null
  author_name: string | null
  created_at: string
}
export interface Reaction {
  report_id: string
  user_id: string
  value: 'like' | 'dislike'
}
export interface Comment {
  id: string
  report_id: string
  user_id: string
  author_name: string | null
  author_role: string | null
  body: string
  created_at: string
  attachment_path?: string | null
  attachment_kind?: 'image' | 'audio' | null
  attachment_secs?: number | null
}
export type MediaKind = 'plan' | 'render'
export interface MediaReaction {
  id: string
  plan_id: string | null
  render_id: string | null
  user_id: string
  value: 'like' | 'dislike'
}
export interface MediaComment {
  id: string
  plan_id: string | null
  render_id: string | null
  user_id: string
  author_name: string | null
  author_role: string | null
  body: string
  created_at: string
  attachment_path?: string | null
  attachment_kind?: 'image' | 'audio' | null
  attachment_secs?: number | null
}
export interface Plan {
  id: string
  unit_id: string
  title: string
  file_path: string | null
  created_by: string | null
}
export interface RenderItem {
  id: string
  unit_id: string
  title: string
  image_path: string | null
  created_by: string | null
}

export interface PaymentMethod {
  method: string
  kind: 'bank' | 'instapay' | 'other'
  label: string | null
  enabled: boolean
  bank_name: string | null
  account_name: string | null
  account_number: string | null
}
export interface Supplier {
  id: string
  code: string
  name: string
  phone: string | null
  category: string | null
  branch_address: string | null
  active: boolean
  created_at: string
}
export interface SupplierInvoice {
  id: string
  supplier_id: string
  unit_id: string | null
  unit_code: string | null
  invoice_date: string
  added_by: string
  added_by_name: string | null
  added_by_role: string | null
  description: string | null
  kind: 'cash' | 'credit'
  amount: number
  invoice_path: string
  created_at: string
  status: 'pending' | 'approved' | 'rejected'
  paid: boolean
  paid_at: string | null
  edited_at?: string | null
}
export interface SupplierBalance {
  supplier_id: string
  balance: number
  credit_total: number
  cash_total: number
  paid_total: number
  invoices: number
}
export interface RegisteredInvoice {
  id: string
  code: string
  kind: 'purchase' | 'payment'
  source: 'purchase_request' | 'supplier_invoice' | 'supplier_payment'
  source_id: string
  category: string | null
  supplier_name: string | null
  unit_code: string | null
  person_name: string | null
  person_role: string | null
  amount: number | null
  pay_type: string | null
  description: string | null
  invoice_date: string | null
  invoice_path: string | null
  created_at: string
}
export interface CraftsmanTrade {
  id: string
  name: string
  sort: number
}
export interface SupplierCategory {
  id: string
  name: string
  sort: number
}
export interface SupplierPayment {
  id: string
  supplier_id: string
  payment_date: string
  amount: number
  method: 'cash' | 'bank' | 'instapay'
  note: string | null
  paid_by_name: string | null
  created_at: string
}
export interface PurchaseRequest {
  supplier_id: string | null
  supplier_name: string | null
  id: string
  unit_id: string
  item_id: string | null
  item_name: string
  engineer_id: string
  engineer_name: string | null
  description: string
  amount: number
  invoice_path: string
  status: 'pending' | 'approved' | 'rejected'
  review_note: string | null
  reviewed_at: string | null
  created_at: string
}
export interface DepositRequest {
  id: string
  unit_id: string
  client_id: string
  client_name: string | null
  method: string
  amount: number
  reference: string | null
  proof_path: string
  status: 'pending' | 'confirmed' | 'rejected'
  review_note: string | null
  reviewed_at: string | null
  created_at: string
}

export interface Craftsman {
  id: string
  code: string
  name: string
  phone: string | null
  trade: string
  active: boolean
  created_at: string
}
export interface CraftsmanUnit {
  craftsman_id: string
  unit_id: string
}
/** A photo or voice note attached to a comment. */
export interface CommentFile {
  path: string
  kind: 'image' | 'audio'
  secs?: number
}

export interface AnnouncementLink {
  label: string
  url: string
}
export interface AnnouncementMedia {
  path: string
  kind: 'image' | 'video'
}
export type AnnouncementAspect = '1:1' | '2:1' | '3:1' | '4:1'
export type AnnouncementAudience = 'all' | 'team'
export interface Announcement {
  audience: AnnouncementAudience
  id: string
  title: string
  description: string | null
  media: AnnouncementMedia[]
  slide_secs: number
  aspect: AnnouncementAspect
  links: AnnouncementLink[]
  created_at: string
  updated_at: string
}
