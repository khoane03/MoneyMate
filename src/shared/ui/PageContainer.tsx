import type { HTMLAttributes, ReactNode } from 'react'

type PageContainerProps = HTMLAttributes<HTMLDivElement> & {
  children: ReactNode
}

/** Shared responsive content width for every routed screen. */
export function PageContainer({
  className = '',
  children,
  ...props
}: PageContainerProps) {
  return (
    <div className={`page-container w-full max-w-7xl mx-auto px-3.5 sm:px-6 lg:px-8 py-3 sm:py-6 ${className}`.trim()} {...props}>
      {children}
    </div>
  )
}

