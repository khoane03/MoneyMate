import type { ElementType, HTMLAttributes, ReactNode } from 'react'

type GlassSurfaceProps = HTMLAttributes<HTMLElement> & {
  as: ElementType
  children: ReactNode
}

/** Translucent material for functional chrome such as navigation and overlays. */
export function GlassSurface({
  as: Component,
  className = '',
  children,
  ...props
}: GlassSurfaceProps) {
  return (
    <Component className={`glass-surface backdrop-blur-xl bg-surface/85 border-border/70 ${className}`.trim()} {...props}>
      {children}
    </Component>
  )
}

