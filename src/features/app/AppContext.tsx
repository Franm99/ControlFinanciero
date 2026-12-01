import { createContext, useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { App as CapacitorApp } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import type {
  AppUser,
  AppView,
  Operation,
  OperationChanges,
  OperationDraft,
  OperationType,
  OperationsDisplayMode,
  OperationsViewFilters,
  RecurrentOperation,
  RecurrentOperationChanges,
  RecurrentOperationDraft,
  Source,
  UserSettings,
} from '../../types'
import {
  add_operation as persistOperation,
  add_recurrent_operation as persistRecurrentOperation,
  combine_operations as persistCombinedOperation,
  delete_operation as removeOperation,
  delete_recurrent_operation as removeRecurrentOperation,
  get_household_operations,
  get_household_recurrent_operations,
  get_operations,
  get_recurrent_operations,
  get_sources,
  get_user_settings,
  get_users,
  isSupabaseConfigured,
  save_user_settings,
  supabase,
  toggle_recurrent_operation as persistRecurrentStatus,
  update_recurrent_operation as persistRecurrentUpdate,
  update_operation as persistOperationUpdate,
} from '../../services/supabase'
import { defaultOperationsFilters } from '../operations/filters'

const DISPLAY_MODE_KEY = 'household-operations-display'

function readDisplayMode(): OperationsDisplayMode {
  try {
    return localStorage.getItem(DISPLAY_MODE_KEY) === 'compact' ? 'compact' : 'detailed'
  } catch {
    return 'detailed'
  }
}

const DEMO_USERS: AppUser[] = [
  { id: 'fran.moreno.se@gmail.com', email: 'fran.moreno.se@gmail.com', name: 'Fran' },
  { id: 'paulaval214@gmail.com', email: 'paulaval214@gmail.com', name: 'Paula' },
]

const DEMO_SOURCES: Source[] = [
  { id: 'shared-bank', name: 'Cuenta común', balance: 2840.5, description: 'Gastos del hogar', owner: '' },
  { id: 'cash', name: 'Efectivo', balance: 185, description: 'Dinero en casa', owner: '' },
  { id: 'savings', name: 'Ahorro', balance: 6200, description: 'Fondo compartido', owner: '' },
]

type AppContextValue = {
  view: AppView
  selectedType: OperationType
  sources: Source[]
  operations: Operation[]
  recurrentOperations: RecurrentOperation[]
  /** Anonymised operations of the other members' personal accounts (dashboard charts only). */
  householdOperations: Operation[]
  /** Anonymised recurrent operations of the other members' personal accounts (dashboard charts only). */
  householdRecurrentOperations: RecurrentOperation[]
  settings: UserSettings
  users: AppUser[]
  userId: string | null
  userEmail: string | null
  userName: string | null
  authLoading: boolean
  refreshing: boolean
  refresh: () => Promise<void>
  navigate: (view: AppView) => void
  /** Registers a handler for the Android back button; returns a function that unregisters it. */
  registerBackHandler: (handler: () => boolean) => () => void
  operationsFilters: OperationsViewFilters
  setOperationsFilters: Dispatch<SetStateAction<OperationsViewFilters>>
  operationsDisplay: OperationsDisplayMode
  setOperationsDisplay: (mode: OperationsDisplayMode) => void
  startOperation: (type: OperationType) => void
  submitOperation: (draft: OperationDraft, recurrentDraft?: RecurrentOperationDraft) => Promise<void>
  updateOperation: (id: string, changes: OperationChanges) => Promise<void>
  deleteOperation: (id: string) => Promise<void>
  combineOperations: (ids: string[]) => Promise<void>
  toggleRecurrentOperation: (id: string, isActive: boolean) => Promise<void>
  updateRecurrentOperation: (id: string, changes: RecurrentOperationChanges) => Promise<void>
  /** Creates a recurrent operation for an operation that is already registered (its first occurrence). */
  createRecurrentOperation: (draft: RecurrentOperationDraft) => Promise<void>
  deleteRecurrentOperation: (id: string) => Promise<void>
  updateDefaultSource: (sourceId: string) => Promise<void>
  login: (email: string, password: string) => Promise<void>
  logout: () => Promise<void>
}

export const AppContext = createContext<AppContextValue | null>(null)

function operationDraft(operation: Operation): OperationDraft {
  const { id: _id, creation_date: _creationDate, ...draft } = operation
  return draft
}

function applyBalance(sources: Source[], operation: OperationDraft, direction = 1): Source[] {
  const sourceId = String(operation.source_id)
  const destinationSourceId = operation.destination_source_id == null
    ? null
    : String(operation.destination_source_id)

  return sources.map((source) => {
    const currentSourceId = String(source.id)
    if (currentSourceId === sourceId) {
      const delta = operation.type === 'income' ? operation.amount : -operation.amount
      return { ...source, balance: source.balance + (delta * direction) }
    }
    if (operation.type === 'transfer' && currentSourceId === destinationSourceId) {
      return { ...source, balance: source.balance + (operation.amount * direction) }
    }
    return source
  })
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [view, setView] = useState<AppView>('selector')
  const [selectedType, setSelectedType] = useState<OperationType>('expense')
  const [sources, setSources] = useState<Source[]>(DEMO_SOURCES)
  const [operations, setOperations] = useState<Operation[]>([])
  const [recurrentOperations, setRecurrentOperations] = useState<RecurrentOperation[]>([])
  const [householdOperations, setHouseholdOperations] = useState<Operation[]>([])
  const [householdRecurrentOperations, setHouseholdRecurrentOperations] = useState<RecurrentOperation[]>([])
  const [users, setUsers] = useState<AppUser[]>(DEMO_USERS)
  const [userId, setUserId] = useState<string | null>(null)
  const [userEmail, setUserEmail] = useState<string | null>(null)
  const [authLoading, setAuthLoading] = useState(true)
  const [settings, setSettings] = useState<UserSettings>({ user_id: '', default_source_id: DEMO_SOURCES[0].id })
  const [refreshing, setRefreshing] = useState(false)
  const refreshInFlight = useRef(false)
  const [operationsFilters, setOperationsFilters] = useState<OperationsViewFilters>(defaultOperationsFilters)
  const [operationsDisplay, setOperationsDisplayState] = useState<OperationsDisplayMode>(readDisplayMode)
  const viewRef = useRef(view)
  viewRef.current = view
  /** Where the back button leads from the type selector: the dashboard if it was opened from there. */
  const selectorReturnView = useRef<AppView | null>(null)
  const backHandlers = useRef<Array<() => boolean>>([])

  const navigate = useCallback((next: AppView) => {
    if (next === 'selector' && viewRef.current === 'dashboard') selectorReturnView.current = 'dashboard'
    setView(next)
  }, [])

  const setOperationsDisplay = useCallback((mode: OperationsDisplayMode) => {
    setOperationsDisplayState(mode)
    try { localStorage.setItem(DISPLAY_MODE_KEY, mode) } catch { /* the preference simply is not remembered */ }
  }, [])

  const registerBackHandler = useCallback((handler: () => boolean) => {
    backHandlers.current = [...backHandlers.current, handler]
    return () => { backHandlers.current = backHandlers.current.filter((item) => item !== handler) }
  }, [])

  // Android back button: first let the open view close its dialogs, then go to the parent view.
  // The dashboard (and any view without a parent) closes the app.
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return
    const listener = CapacitorApp.addListener('backButton', () => {
      const handlers = backHandlers.current
      for (let index = handlers.length - 1; index >= 0; index -= 1) {
        if (handlers[index]()) return
      }
      const current = viewRef.current
      const parent: AppView | null = current === 'operations' || current === 'settings'
        ? 'dashboard'
        : current === 'form'
          ? 'selector'
          : current === 'selector'
            ? selectorReturnView.current
            : null
      if (parent) navigate(parent)
      else void CapacitorApp.exitApp()
    })
    return () => { void listener.then((handle) => handle.remove()) }
  }, [navigate])

  /** Loads everything from Supabase. Used on login, session restore and refresh. */
  const loadRemoteData = useCallback(async (currentUserId: string) => {
    const [remoteSources, remoteOperations, remoteRecurrentOperations, remoteSettings, remoteUsers, remoteHouseholdOperations, remoteHouseholdRecurrents] = await Promise.all([
      get_sources(), get_operations(), get_recurrent_operations(), get_user_settings(), get_users(),
      get_household_operations(), get_household_recurrent_operations(),
    ])
    setHouseholdOperations(remoteHouseholdOperations)
    setHouseholdRecurrentOperations(remoteHouseholdRecurrents)
    setSources(remoteSources)
    setOperations(remoteOperations)
    setRecurrentOperations(remoteRecurrentOperations)
    setUsers(remoteUsers)
    setSettings(remoteSettings ?? { user_id: currentUserId, default_source_id: remoteSources[0]?.id ?? '' })
  }, [])

  /** Reloads data so operations from the other user and from the nightly job show up. */
  const refresh = useCallback(async () => {
    if (!isSupabaseConfigured || !userId || refreshInFlight.current) return
    refreshInFlight.current = true
    setRefreshing(true)
    try {
      await loadRemoteData(userId)
    } finally {
      refreshInFlight.current = false
      setRefreshing(false)
    }
  }, [loadRemoteData, userId])

  // Refresh automatically when the app comes back to the foreground (also fires in Capacitor).
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') void refresh().catch(() => undefined)
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => document.removeEventListener('visibilitychange', onVisibilityChange)
  }, [refresh])

  useEffect(() => {
    async function restoreSession() {
      if (supabase) {
        const { data } = await supabase.auth.getSession()
        if (data.session?.user) {
          setUserId(data.session.user.id)
          setUserEmail(data.session.user.email ?? null)
          await loadRemoteData(data.session.user.id)
        }
      } else {
        const email = localStorage.getItem('household-demo-session')
        if (email) {
          setUserId(email)
          setUserEmail(email)
          setSettings((current) => ({ ...current, user_id: email }))
        }
      }
      setAuthLoading(false)
    }
    void restoreSession().catch(() => setAuthLoading(false))
  }, [])

  const startOperation = (type: OperationType) => {
    setSelectedType(type)
    setView('form')
  }

  const login = async (email: string, password: string) => {
    const normalizedEmail = email.trim().toLowerCase()
    const allowed = ((import.meta.env.VITE_ALLOWED_EMAILS as string | undefined) ?? '')
      .split(',').map((item) => item.trim().toLowerCase()).filter(Boolean)
    if (allowed.length && !allowed.includes(normalizedEmail)) throw new Error('Este correo no tiene acceso a este hogar.')

    if (supabase) {
      const { data, error } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password })
      if (error) throw error
      if (!data.user) throw new Error('No se pudo iniciar sesión.')
      setUserId(data.user.id)
      setUserEmail(data.user.email ?? normalizedEmail)
      await loadRemoteData(data.user.id)
    } else {
      localStorage.setItem('household-demo-session', normalizedEmail)
      setUserId(normalizedEmail)
      setUserEmail(normalizedEmail)
      setSettings((current) => ({ ...current, user_id: normalizedEmail }))
    }
  }

  const logout = async () => {
    if (supabase) await supabase.auth.signOut()
    localStorage.removeItem('household-demo-session')
    setUserId(null)
    setUserEmail(null)
    setRecurrentOperations([])
    setHouseholdOperations([])
    setHouseholdRecurrentOperations([])
    setOperationsFilters(defaultOperationsFilters())
    selectorReturnView.current = null
    setView('selector')
  }

  const submitOperation = async (draft: OperationDraft, recurrentDraft?: RecurrentOperationDraft) => {
    // The recurrent operation is saved first: if it fails, nothing has been registered yet,
    // so retrying the form can never duplicate the operation.
    const recurrentOperation = recurrentDraft
      ? isSupabaseConfigured
        ? await persistRecurrentOperation(recurrentDraft)
        : { ...recurrentDraft, id: crypto.randomUUID() }
      : null

    let operation: Operation
    try {
      operation = isSupabaseConfigured
        ? await persistOperation(draft)
        : { ...draft, id: crypto.randomUUID(), creation_date: new Date().toISOString() }
    } catch (reason) {
      // Undo the recurrent operation so the form can be retried cleanly.
      if (recurrentOperation && isSupabaseConfigured) {
        await removeRecurrentOperation(recurrentOperation.id).catch(() => undefined)
      }
      throw reason
    }

    setOperations((current) => [operation, ...current])
    if (recurrentOperation) setRecurrentOperations((current) => [...current, recurrentOperation])
    setSources((current) => applyBalance(current, draft))
    setView('dashboard')
  }

  const assertOwnedOperation = (operation: Operation | undefined) => {
    if (!operation) throw new Error('No se encontró la operación.')
    if (String(operation.created_by) !== String(userId)) {
      throw new Error('Solo puedes modificar tus propias operaciones.')
    }
    return operation
  }

  const updateOperation = async (id: string, changes: OperationChanges) => {
    const current = assertOwnedOperation(operations.find((operation) => String(operation.id) === String(id)))
    const nextDraft = { ...operationDraft(current), ...changes }
    const updated = isSupabaseConfigured
      ? await persistOperationUpdate(id, changes)
      : { ...current, ...changes }

    setOperations((items) => items.map((item) => String(item.id) === String(id) ? updated : item))
    setSources((items) => applyBalance(applyBalance(items, operationDraft(current), -1), nextDraft))
  }

  const deleteOperation = async (id: string) => {
    const current = assertOwnedOperation(operations.find((operation) => String(operation.id) === String(id)))
    if (isSupabaseConfigured) await removeOperation(id)
    setOperations((items) => items.filter((item) => String(item.id) !== String(id)))
    setSources((items) => applyBalance(items, operationDraft(current), -1))
  }

  const combineOperations = async (ids: string[]) => {
    const selected = ids.map((id) => assertOwnedOperation(
      operations.find((operation) => String(operation.id) === String(id)),
    ))
    if (selected.length < 2) throw new Error('Selecciona al menos dos operaciones.')
    const first = selected[0]
    const compatible = selected.every((operation) => (
      operation.type !== 'transfer'
      && String(operation.source_id) === String(first.source_id)
    ))
    if (first.type === 'transfer' || !compatible) {
      throw new Error('Las operaciones deben compartir cuenta y no pueden ser transferencias.')
    }

    const signedAmount = selected.reduce((sum, operation) => (
      sum + (operation.type === 'income' ? operation.amount : -operation.amount)
    ), 0)
    const isZeroResult = Math.abs(signedAmount) < 0.005
    const resultType = signedAmount > 0 ? 'income' : 'expense'
    const dominantOperation = isZeroResult
      ? null
      : selected
        .filter((operation) => operation.type === resultType)
        .reduce((largest, operation) => operation.amount > largest.amount ? operation : largest)
    const descriptions = new Set(selected.map((operation) => operation.description?.trim() ?? ''))
    const draft: OperationDraft | null = dominantOperation ? {
      type: resultType,
      amount: Math.abs(signedAmount),
      source_id: first.source_id,
      category: dominantOperation.category,
      subcategory: dominantOperation.subcategory,
      date: selected.reduce((oldest, operation) => operation.date < oldest ? operation.date : oldest, first.date),
      description: descriptions.size === 1 ? first.description : undefined,
      created_by: userId ?? '',
    } : null
    const combined = isSupabaseConfigured
      ? await persistCombinedOperation(ids, draft)
      : draft ? { ...draft, id: crypto.randomUUID(), creation_date: new Date().toISOString() } : null
    const selectedIds = new Set(ids.map(String))
    setOperations((items) => [
      ...(draft && combined ? [combined] : []),
      ...items.filter((item) => !selectedIds.has(String(item.id))),
    ])
    setSources((items) => {
      const reverted = selected.reduce(
        (currentSources, operation) => applyBalance(currentSources, operationDraft(operation), -1),
        items,
      )
      return draft ? applyBalance(reverted, draft) : reverted
    })
  }

  const createRecurrentOperation = async (draft: RecurrentOperationDraft) => {
    const created: RecurrentOperation = isSupabaseConfigured
      ? await persistRecurrentOperation(draft)
      // Same as the database default: start_date is the already registered occurrence.
      : { ...draft, id: crypto.randomUUID(), last_run_date: draft.start_date, end_date: null }
    setRecurrentOperations((items) => [...items, created])
  }

  const updateRecurrentOperation = async (id: string, changes: RecurrentOperationChanges) => {
    const current = recurrentOperations.find((operation) => String(operation.id) === String(id))
    if (!current) throw new Error('No se encontró la operación recurrente.')
    const today = new Date()
    const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
    const replacement: RecurrentOperation = isSupabaseConfigured
      ? await persistRecurrentUpdate(id, changes)
      : {
        ...current,
        id: crypto.randomUUID(),
        amount: changes.amount,
        source_id: changes.source_id,
        destination_source_id: current.type === 'transfer' ? changes.destination_source_id : undefined,
        start_date: changes.next_date,
        last_run_date: null,
        end_date: null,
      }
    // The old version stays (closed) so the forecast still recognises what it registered.
    setRecurrentOperations((items) => [
      ...items.map((item) => String(item.id) === String(id) ? { ...item, is_active: false, end_date: todayKey } : item),
      replacement,
    ])
  }

  const toggleRecurrentOperation = async (id: string, isActive: boolean) => {
    if (isSupabaseConfigured) await persistRecurrentStatus(id, isActive)
    setRecurrentOperations((current) => current.map((item) => (
      item.id === id ? { ...item, is_active: isActive } : item
    )))
  }

  const deleteRecurrentOperation = async (id: string) => {
    if (isSupabaseConfigured) await removeRecurrentOperation(id)
    setRecurrentOperations((current) => current.filter((item) => item.id !== id))
  }

  const updateDefaultSource = async (sourceId: string) => {
    const next = { user_id: userId ?? '', default_source_id: sourceId }
    // Persist first so the UI never shows a default that was not actually saved.
    if (isSupabaseConfigured) await save_user_settings(next)
    setSettings(next)
  }

  const userName = users.find((user) => user.id === userId || user.email === userEmail)?.name ?? null

  const value = useMemo(() => ({
    view, selectedType, sources, operations, recurrentOperations, householdOperations, householdRecurrentOperations, settings, users, userId, userEmail, userName, authLoading,
    refreshing, refresh, navigate, registerBackHandler, operationsFilters, setOperationsFilters, operationsDisplay, setOperationsDisplay,
    startOperation, submitOperation, updateOperation, deleteOperation, combineOperations,
    toggleRecurrentOperation, updateRecurrentOperation, createRecurrentOperation, deleteRecurrentOperation, updateDefaultSource, login, logout,
  }), [view, selectedType, sources, operations, recurrentOperations, householdOperations, householdRecurrentOperations, settings, users, userId, userEmail, userName, authLoading, refreshing, refresh,
    navigate, registerBackHandler, operationsFilters, operationsDisplay, setOperationsDisplay])

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>
}
