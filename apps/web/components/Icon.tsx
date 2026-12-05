const paths = {
  identity:
    'M2 5h20v14H2z M10 10a2 2 0 1 0-4 0 2 2 0 0 0 4 0z M4.5 16h7a3.5 3.5 0 0 0-7 0z M14 9h5v2h-5z M14 13h4v2h-4z',
  verified:
    'M12 1 21 5v6c0 5-3.4 9.1-9 12-5.6-2.9-9-7-9-12V5z M6.8 11.9l3.8 3.8 6.8-7-1.8-1.7-5 5.2-2-2z',
  warning: 'M12 2 23 21H1z M11 8h2v6h-2z M11 16h2v2h-2z',
  copy: 'M3 2h13v3H6v12H3z M8 7h13v15H8z',
  refresh: 'M20 3v7h-7l2.8-2.8A6 6 0 1 0 18 14h3.1A9 9 0 1 1 18 5z',
} as const

/** Decorative glyph paired with a visible action or status label. */
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      className="uiIcon"
      data-icon={name}
      viewBox="0 0 24 24"
      width="16"
      height="16"
      aria-hidden="true"
      focusable="false"
    >
      <path d={paths[name]} fill="currentColor" fillRule="evenodd" />
    </svg>
  )
}
