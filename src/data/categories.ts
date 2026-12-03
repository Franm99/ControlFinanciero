import type { Category } from '../types'

const expense = (name: string) => ({ id: name, name, type: 'expense' as const })
const income = (name: string) => ({ id: name, name, type: 'income' as const })
const both = (name: string) => ({ id: name, name, type: 'both' as const })

/** Fixed category and subcategory of every transfer between accounts; never chosen by hand. */
export const TRANSFER_CATEGORY_ID = 'movimiento'
export const TRANSFER_SUBCATEGORY_ID = 'entre cuentas'

export const CATEGORIES: Category[] = [
  {
    id: 'comun',
    name: 'COMÚN',
    subcategories: [income('nómina'), expense('comida'), expense('alquiler'), expense('suscripciones'), expense('internet'), expense('luz'), both('ayuda'), expense('educación'), expense('mascotas'), expense('hogar'), expense('préstamos'), expense('seguros')],
  },
  { id: 'transporte', name: 'TRANSPORTE', subcategories: [expense('gasolina'), expense('transporte público'), expense('avión'), both('coche compartido')] },
  { id: 'actividades', name: 'ACTIVIDADES', subcategories: [expense('gimnasio'), expense('cerámica'), expense('yoga'), expense('baloncesto')] },
  { id: 'ocio', name: 'OCIO', subcategories: [expense('hostelería'), expense('viajes'), expense('jolgorio'), expense('actividades de grupo'), expense('celebraciones')] },
  { id: 'extra', name: 'EXTRA', subcategories: [both('regalos'), both('bizum'), both('proyectos'), expense('peluquería'), expense('ropa'), expense('salud'), expense('coche'), expense('reparaciones'), income('remuneración'), expense('trámites y envíos')] },
  { id: TRANSFER_CATEGORY_ID, name: 'MOVIMIENTO', subcategories: [{ id: TRANSFER_SUBCATEGORY_ID, name: TRANSFER_SUBCATEGORY_ID, type: 'transfer' }] },
  { id: 'desconocido', name: 'DESCONOCIDO', subcategories: [] },
]

/** Categories that can be chosen for incomes and expenses (transfers have a fixed one). */
export const SELECTABLE_CATEGORIES = CATEGORIES.filter((category) => category.id !== TRANSFER_CATEGORY_ID)
