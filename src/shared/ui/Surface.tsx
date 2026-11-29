import type { ElementType, HTMLAttributes, ReactNode } from 'react'

type SurfaceProps = HTMLAttributes<HTMLElement> & {
  as?: ElementType
  children: ReactNode
}

/** Opaque, readable content surface with modern fintech elevation */
export function Surface({
  as: Component = 'div',
  className = '',
  children,
  ...props
}: SurfaceProps) {
  return (
    <Component
      className={`content-surface bg-surface border border-border/80 rounded-2xl shadow-xs transition-shadow duration-200 ${className}`.trim()}
      {...props}
    >
      {children}
    </Component>
  )
}

