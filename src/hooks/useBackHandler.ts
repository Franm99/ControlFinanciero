import { useEffect, useRef } from 'react'
import { useApp } from './useApp'

/**
 * Lets a view react to the Android back button before the app navigates.
 * The handler returns true when it consumed the press (for example, by closing a dialog).
 */
export function useBackHandler(handler: () => boolean) {
  const { registerBackHandler } = useApp()
  const handlerRef = useRef(handler)
  handlerRef.current = handler
  useEffect(() => registerBackHandler(() => handlerRef.current()), [registerBackHandler])
}
