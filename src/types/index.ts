export type OperationType = 'income' | 'expense' | 'transfer'
export type RecurrentFrequency = 'weekly' | 'monthly' | 'yearly'

export interface Source {
  id: string
  name: string
  balance: number
  description: string
  /** Empty string means that the source belongs to the household. */
  owner: string
}

/** A source the user may operate on: common to the household (no owner) or owned by the user. */
export function isAllowedSource(source: Source, userId: string | null): boolean {
  return !source.owner || String(source.owner) === String(userId)
}

export type FinancialOperationType = Exclude<OperationType, 'transfer'>
export type SubcategoryType = FinancialOperationType | 'both'

export interface Subcategory {
  id: string
  name: string
  type: SubcategoryType
}

export interface Category {
  id: string
  name: string
  subcategories: Subcategory[]
}

export interface AppUser {
  id: string
  email: string
  name: string
}

export function supportsOperationType(subcategory: Subcategory, type: OperationType): boolean {
  return type !== 'transfer' && (subcategory.type === type || subcategory.type === 'both')
}

export interface Operation {
  id: string
  type: OperationType
  /** Always positive; the operation type determines its effect on balances. */
  amount: number
  source_id: string
  destination_source_id?: string
  category: string
  subcategory?: string
  date: string
  creation_date: string
  description?: string
  created_by: string
  /** One-off operation (trip, car repair...): excluded from the forecast. */
  is_one_off?: boolean
}

export interface RecurrentOperation {
  id: string
  user_id: string
  type: OperationType
  /** Always positive; the operation type determines its effect on balances. */
  amount: number
  source_id: string
  destination_source_id?: string
  category: string
  subcategory?: string
  description: string
  frequency: RecurrentFrequency
  start_date: string
  is_active: boolean
  /** Last day the database registered this operation automatically (managed by the database). */
  last_run_date?: string | null
}

export type RecurrentOperationDraft = Omit<RecurrentOperation, 'id' | 'last_run_date'>

export interface UserSettings {
  user_id: string
  default_source_id: string
}

export type OperationDraft = Omit<Operation, 'id' | 'creation_date'>

/** Fields that can be changed when editing an existing operation. */
export type OperationChanges = Pick<
  OperationDraft,
  'amount' | 'date' | 'category' | 'subcategory' | 'description' | 'source_id' | 'destination_source_id' | 'is_one_off'
>

export interface OperationFilters {
  from?: string
  to?: string
  sourceId?: string
  categoryId?: string
}

export type AppView = 'selector' | 'form' | 'dashboard' | 'operations' | 'settings'
