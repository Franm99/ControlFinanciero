import type { ReactNode } from 'react'

/** Bottom sheet on mobile, centred dialog on larger screens. Closes when tapping outside. */
export function Modal({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/35 p-0 sm:items-center sm:p-5" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
    <div className="safe-bottom max-h-[90vh] w-full overflow-y-auto rounded-t-[2rem] bg-paper p-5 shadow-2xl sm:max-w-lg sm:rounded-[2rem]">{children}</div>
  </div>
}
