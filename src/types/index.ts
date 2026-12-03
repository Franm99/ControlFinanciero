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
/** 'transfer' is reserved for the fixed subcategory of transfers between accounts. */
export type SubcategoryType = FinancialOperationType | 'both' | 'transfer'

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
  /** Last day this operation was registered, by the app (first one) or the database (managed by the database). */
  last_run_date?: string | null
  /**
   * Last day this version applies. Editing a recurrent operation closes the current version
   * (inactive, with end_date) and creates a new one; old versions only describe the past.
   */
  end_date?: string | null
}

export type RecurrentOperationDraft = Omit<RecurrentOperation, 'id' | 'last_run_date' | 'end_date'>

/** Fields that can be changed when editing a recurrent operation. */
export interface RecurrentOperationChanges {
  amount: number
  source_id: string
  destination_source_id?: string
  /** "YYYY-MM-DD" of the next charge; also the new anchor of the schedule. */
  next_date: string
}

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

/** Filters chosen in the operations history; kept in memory while the app is open. */
export interface OperationsViewFilters {
  type: 'all' | OperationType
  sourceId: string
  from: string
  to: string
  categoryId: string
  /** 'all', 'none' (operations without subcategory) or a subcategory id. */
  subcategoryId: string
}

export type OperationsDisplayMode = 'detailed' | 'compact'

export type AppView = 'selector' | 'form' | 'dashboard' | 'operations' | 'settings'
