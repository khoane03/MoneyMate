import { Children, Fragment, forwardRef, isValidElement, useCallback, useEffect, useId, useMemo, useRef, useState, type ButtonHTMLAttributes, type ChangeEvent, type FormEvent, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type SelectHTMLAttributes } from 'react'
import { Link, type LinkProps } from 'react-router-dom'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'

type ButtonVariant = 'primary' | 'secondary' | 'icon' | 'danger'
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }

const buttonClass: Record<ButtonVariant, string> = {
  primary: 'primary-button min-h-[40px] sm:min-h-[44px] px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-xl bg-gradient-to-r from-brand-sage to-accent text-white font-semibold shadow-xs hover:brightness-105 active:scale-[0.98] inline-flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
  secondary: 'secondary-button min-h-[40px] sm:min-h-[44px] px-3 sm:px-4 py-2 sm:py-2.5 rounded-xl bg-surface hover:bg-accent-soft/40 text-text border border-border font-semibold shadow-xs active:scale-[0.98] inline-flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
  icon: 'icon-button w-9 h-9 sm:w-11 sm:h-11 rounded-xl border border-border bg-surface text-text hover:bg-accent-soft/40 active:scale-95 inline-flex items-center justify-center transition-all duration-150 shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
  danger: 'confirm-danger-button min-h-[40px] sm:min-h-[44px] px-3.5 sm:px-4 py-2 sm:py-2.5 rounded-xl bg-expense hover:bg-expense/90 text-white font-semibold shadow-xs active:scale-[0.98] inline-flex items-center justify-center gap-1.5 sm:gap-2 text-xs sm:text-sm transition-all duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-expense disabled:opacity-50 disabled:pointer-events-none cursor-pointer',
}

/** Shared button surface; existing class names keep the app's established theme. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant, className = '', ...props }, ref,
) {
  const inferredVariant: ButtonVariant =
    variant ??
    (className.includes('primary')
      ? 'primary'
      : className.includes('danger')
      ? 'danger'
      : className.includes('icon')
      ? 'icon'
      : 'secondary')
  const resolvedClass = `${buttonClass[inferredVariant]} ${className}`.trim()
  return <button ref={ref} className={resolvedClass} {...props} />
})

export type IconButtonProps = Omit<ButtonProps, 'children' | 'variant'> & { label: string; children: ReactNode }

/** Icon-only actions always carry a screen-reader name. */
export function IconButton({ label, children, ...props }: IconButtonProps) {
  return <Button {...props} variant="icon" aria-label={label}>{children}</Button>
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input(
  { className = '', type, ...props }, ref,
) {
  if (type === 'checkbox' || type === 'radio') {
    return (
      <input
        ref={ref}
        type={type}
        className={`h-4 w-4 shrink-0 rounded border border-border bg-surface text-accent accent-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-50 cursor-pointer ${className}`.trim()}
        {...props}
      />
    )
  }
  return <input ref={ref} type={type} className={`w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-border bg-surface text-text placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent transition text-sm sm:text-base disabled:opacity-50 ${className}`.trim()} {...props} />
})

type CheckboxProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & {
  label: ReactNode
  description?: ReactNode
}

/** Accessible, theme-matched checkbox card for light & dark fintech UIs. */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, description, className = '', checked, disabled, ...props }, ref,
) {
  return (
    <label
      className={`group flex items-start gap-3 p-3.5 rounded-2xl border transition-all duration-150 select-none ${
        disabled ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'
      } ${
        checked
          ? 'border-accent/50 bg-accent/10 shadow-xs'
          : 'border-border/80 bg-surface-raised/60 hover:border-accent/35 hover:bg-surface-raised'
      } ${className}`.trim()}
    >
      <span className="relative mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center">
        <input
          ref={ref}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          className="peer sr-only"
          {...props}
        />
        <span
          aria-hidden="true"
          className={`flex h-5 w-5 items-center justify-center rounded-md border transition-all duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-accent/40 peer-focus-visible:ring-offset-1 ${
            checked
              ? 'border-accent bg-accent text-white shadow-xs'
              : 'border-border bg-surface text-transparent group-hover:border-accent/60'
          }`}
        >
          <Check size={13} strokeWidth={3} />
        </span>
      </span>
      <span className="min-w-0 flex-1 space-y-0.5">
        <span className="block text-xs sm:text-sm font-semibold text-text leading-snug">{label}</span>
        {description && <span className="block text-[11px] text-muted leading-relaxed">{description}</span>}
      </span>
    </label>
  )
})

type DropdownProps = SelectHTMLAttributes<HTMLSelectElement> & { placeholder?: string }
type DropdownOption = { value: string; label: string; disabled: boolean; group?: string }

function readOptions(children: ReactNode, group?: string): DropdownOption[] {
  const options: DropdownOption[] = []
  Children.forEach(children, child => {
    if (!isValidElement(child)) return
    if (child.type === Fragment) {
      options.push(...readOptions((child.props as { children?: ReactNode }).children, group))
    } else if (child.type === 'option') {
      const props = child.props as { value?: string | number; disabled?: boolean; children?: ReactNode }
      const label = Children.toArray(props.children).map(part => typeof part === 'string' || typeof part === 'number' ? String(part) : '').join('').trim()
      options.push({ value: String(props.value ?? label), label, disabled: Boolean(props.disabled), group })
    } else if (child.type === 'optgroup') {
      const props = child.props as { label?: string; children?: ReactNode }
      options.push(...readOptions(props.children, props.label))
    }
  })
  return options
}

/** Branded listbox backed by a native select for form submission and validation. */
export const Dropdown = forwardRef<HTMLSelectElement, DropdownProps>(function Dropdown(props, forwardedRef) {
  const {
    id, name, value, defaultValue, children, className = '', placeholder,
    disabled = false, required = false, autoFocus, onChange, onInvalid,
    'aria-label': ariaLabel, 'aria-labelledby': ariaLabelledBy,
    'aria-describedby': ariaDescribedBy, 'aria-invalid': ariaInvalid,
    ...nativeProps
  } = props
  const generatedId = useId()
  const triggerId = id ?? generatedId
  const listId = `${triggerId}-listbox`
  const optionRows = useMemo(() => readOptions(children), [children])
  const initialValue = String(value ?? defaultValue ?? optionRows.find(option => !option.disabled)?.value ?? '')
  const [uncontrolledValue, setUncontrolledValue] = useState(initialValue)
  const selectedValue = value === undefined ? uncontrolledValue : String(value)
  const selectedIndex = optionRows.findIndex(option => option.value === selectedValue)
  const selectedLabel = optionRows[selectedIndex]?.label ?? ''
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(Math.max(0, selectedIndex))
  const [detectedLabelId, setDetectedLabelId] = useState('')
  const shellRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const nativeRef = useRef<HTMLSelectElement>(null)
  const typeaheadRef = useRef('')
  const typeaheadTimerRef = useRef<number | undefined>(undefined)

  const attachNativeRef = useCallback((node: HTMLSelectElement | null) => {
    nativeRef.current = node
    if (typeof forwardedRef === 'function') forwardedRef(node)
    else if (forwardedRef) forwardedRef.current = node
  }, [forwardedRef])

  useEffect(() => {
    if (!id) return
    const label = document.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(id)}"]`)
    if (!label) return
    if (!label.id) label.id = `${triggerId}-label`
    setDetectedLabelId(label.id)
    const focusTrigger = () => triggerRef.current?.focus()
    label.addEventListener('click', focusTrigger)
    return () => label.removeEventListener('click', focusTrigger)
  }, [id, triggerId])

  useEffect(() => {
    function closeOnOutsidePointer(event: PointerEvent) {
      if (event.target instanceof Node && !shellRef.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer)
  }, [])

  useEffect(() => () => window.clearTimeout(typeaheadTimerRef.current), [])

  function enabledIndex(start: number, direction: 1 | -1) {
    if (!optionRows.length) return -1
    let index = (start + optionRows.length) % optionRows.length
    for (let count = 0; count < optionRows.length; count += 1) {
      if (!optionRows[index]?.disabled) return index
      index = (index + direction + optionRows.length) % optionRows.length
    }
    return -1
  }

  function openAt(index = selectedIndex) {
    setActiveIndex(enabledIndex(index >= 0 ? index : 0, 1))
    setOpen(true)
  }

  function choose(option: DropdownOption) {
    if (option.disabled || disabled) return
    setUncontrolledValue(option.value)
    const select = nativeRef.current
    if (select && select.value !== option.value) {
      select.value = option.value
      select.dispatchEvent(new Event('change', { bubbles: true }))
    }
    setOpen(false)
    triggerRef.current?.focus()
  }

  function handleNativeChange(event: ChangeEvent<HTMLSelectElement>) {
    if (props.value === undefined) setUncontrolledValue(event.currentTarget.value)
    onChange?.(event)
  }

  function handleInvalid(event: FormEvent<HTMLSelectElement>) {
    onInvalid?.(event)
    event.preventDefault()
    openAt()
    triggerRef.current?.focus()
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) openAt(selectedIndex < 0 ? 0 : enabledIndex(selectedIndex + (event.key === 'ArrowDown' ? 1 : -1), event.key === 'ArrowDown' ? 1 : -1))
      else setActiveIndex(current => enabledIndex(current + (event.key === 'ArrowDown' ? 1 : -1), event.key === 'ArrowDown' ? 1 : -1))
      return
    }
    if (!open && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      openAt()
      return
    }
    if (open && (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault()
      const option = optionRows[activeIndex]
      if (option) choose(option)
      return
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      setOpen(false)
      return
    }
    if (event.key === 'Tab' && open) {
      setOpen(false)
      return
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      if (!open) setOpen(true)
      setActiveIndex(enabledIndex(event.key === 'Home' ? 0 : optionRows.length - 1, event.key === 'Home' ? 1 : -1))
      return
    }
    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      typeaheadRef.current += event.key.toLocaleLowerCase()
      window.clearTimeout(typeaheadTimerRef.current)
      typeaheadTimerRef.current = window.setTimeout(() => { typeaheadRef.current = '' }, 600)
      const match = optionRows.findIndex(option => !option.disabled && option.label.toLocaleLowerCase().startsWith(typeaheadRef.current))
      if (match >= 0) {
        if (open) setActiveIndex(match)
        else if (optionRows[match]) choose(optionRows[match])
      }
    }
  }

  const labelId = ariaLabelledBy ?? (detectedLabelId || undefined)
  const currentLabel = selectedLabel

  return (
    <div ref={shellRef} className={`shared-dropdown-shell ${className}`.trim()}>
      <select
        {...nativeProps}
        ref={attachNativeRef}
        id={`${triggerId}-native`}
        name={name}
        value={selectedValue}
        disabled={disabled}
        required={required}
        onChange={handleNativeChange}
        onInvalid={handleInvalid}
        tabIndex={-1}
        aria-hidden="true"
        className="shared-dropdown-native"
      >{children}</select>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        role="combobox"
        className="shared-dropdown-trigger"
        disabled={disabled}
        autoFocus={autoFocus}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined}
        aria-label={ariaLabel ?? (labelId ? undefined : placeholder)}
        aria-labelledby={labelId}
        aria-describedby={ariaDescribedBy}
        aria-required={required || undefined}
        aria-invalid={ariaInvalid}
        onClick={() => open ? setOpen(false) : openAt()}
        onKeyDown={handleKeyDown}
      >
        <span className={currentLabel ? 'shared-dropdown-value' : 'shared-dropdown-placeholder'}>{currentLabel || placeholder || 'Chọn một mục'}</span>
        <ChevronDown size={17} aria-hidden="true" />
      </button>
      {open && <div id={listId} className="shared-dropdown-listbox" role="listbox" aria-labelledby={labelId}>
        {optionRows.map((option, index) => (
          <div
            key={`${option.group ?? ''}:${option.value}:${index}`}
            id={`${listId}-option-${index}`}
            role="option"
            aria-selected={option.value === (value === undefined ? uncontrolledValue : selectedValue)}
            aria-disabled={option.disabled || undefined}
            className={`shared-dropdown-option${option.value === (value === undefined ? uncontrolledValue : selectedValue) ? ' is-selected' : ''}${index === activeIndex ? ' is-active' : ''}${option.disabled ? ' is-disabled' : ''}`}
            onMouseEnter={() => setActiveIndex(index)}
            onMouseDown={event => event.preventDefault()}
            onClick={() => choose(option)}
          >
            {option.group && <small>{option.group}</small>}
            <span>{option.label}</span>
            {option.value === (value === undefined ? uncontrolledValue : selectedValue) && <Check size={16} aria-hidden="true" />}
          </div>
        ))}
      </div>}
    </div>
  )
})

export const Textarea = forwardRef<HTMLTextAreaElement, import('react').TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea(
  { className = '', ...props }, ref,
) {
  return <textarea ref={ref} className={`w-full min-h-[88px] px-3.5 py-2.5 rounded-xl border border-border bg-surface text-text placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30 focus:border-accent transition text-sm sm:text-base resize-y disabled:opacity-50 ${className}`.trim()} {...props} />
})

type MenuLinkProps = Omit<LinkProps, 'to'> & {
  to: string
  icon: ReactNode
  title: string
  description: string
  tone: string
}

/** Reusable destination row for the More menu and future grouped navigation. */
export function MenuLink({ to, icon, title, description, tone, className = '', ...props }: MenuLinkProps) {
  const toneClasses: Record<string, string> = {
    wallet: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400',
    loan: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
    budget: 'bg-teal-500/10 text-teal-600 dark:text-teal-400',
    category: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400',
    receipt: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
    sharing: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
    report: 'bg-purple-500/10 text-purple-600 dark:text-purple-400',
    settings: 'bg-slate-500/10 text-slate-600 dark:text-slate-300',
    notification: 'bg-blue-500/10 text-blue-600 dark:text-blue-400',
    admin: 'bg-red-500/10 text-red-600 dark:text-red-400',
  }
  const iconToneClass = toneClasses[tone] || 'bg-accent/10 text-accent'

  return (
    <Link
      to={to}
      className={`menu-item flex items-center gap-3.5 p-3.5 rounded-2xl bg-surface hover:bg-accent-soft/20 border border-border/70 hover:border-accent/40 shadow-xs hover:shadow-sm transition-all duration-150 active:scale-[0.99] group ${className}`.trim()}
      {...props}
    >
      <span className={`menu-item-icon ${tone} w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${iconToneClass} transition-transform group-hover:scale-105`}>
        {icon}
      </span>
      <span className="menu-item-content flex flex-col flex-1 min-w-0">
        <strong className="text-sm font-semibold text-text tracking-tight group-hover:text-accent transition-colors truncate">
          {title}
        </strong>
        <small className="text-xs text-muted leading-relaxed line-clamp-1">
          {description}
        </small>
      </span>
      <ChevronRight size={18} className="menu-item-arrow text-muted/60 group-hover:translate-x-0.5 group-hover:text-accent transition-all shrink-0" aria-hidden="true" />
    </Link>
  )
}
