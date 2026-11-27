// Selection lists (item names, craftsman trades, supplier categories).
import { supabase } from '../supabase'
import type { CraftsmanTrade, SupplierCategory } from '../types'
import { ok } from './util'

export const catalogsApi = {
  async craftsmanTrades(): Promise<CraftsmanTrade[]> {
    return ok(await supabase.from('craftsman_trades').select('*').order('sort').order('name'))
  },
  async itemNames(): Promise<{ id: string; name: string }[]> {
    return ok(await supabase.from('timeline_item_names').select('id,name').order('sort').order('name'))
  },
  async addItemName(name: string) {
    ok(await supabase.rpc('manager_add_item_name', { p_name: name }))
  },
  async deleteItemName(id: string) {
    ok(await supabase.rpc('manager_delete_item_name', { p_id: id }))
  },
  async addCraftsmanTrade(name: string) {
    ok(await supabase.rpc('manager_add_craftsman_trade', { p_name: name }))
  },
  async deleteCraftsmanTrade(id: string) {
    ok(await supabase.rpc('manager_delete_craftsman_trade', { p_id: id }))
  },
  async supplierCategories(): Promise<SupplierCategory[]> {
    return ok(await supabase.from('supplier_categories').select('*').order('sort').order('name'))
  },
  async addSupplierCategory(name: string) {
    ok(await supabase.rpc('manager_add_supplier_category', { p_name: name }))
  },
  async deleteSupplierCategory(id: string) {
    ok(await supabase.rpc('manager_delete_supplier_category', { p_id: id }))
  },
}
