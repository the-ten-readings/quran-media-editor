export function Brand({ onClick }: { onClick?: () => void }) {
  const content = (
    <>
      <svg className="brand-mark" viewBox="0 0 26 26" role="img" aria-label="Riwaya Studio">
        <rect x="2" y="10" width="3" height="6" rx="1.5" fill="currentColor" opacity="0.45" />
        <rect x="7.5" y="6" width="3" height="14" rx="1.5" fill="currentColor" />
        <rect x="13" y="2" width="3" height="22" rx="1.5" fill="currentColor" />
        <rect x="18.5" y="8" width="3" height="10" rx="1.5" fill="currentColor" opacity="0.7" />
        <rect x="23" y="11" width="2" height="4" rx="1" fill="currentColor" opacity="0.35" />
      </svg>
      <span className="brand-name">Riwaya Studio</span>
    </>
  )
  if (onClick) {
    return (
      <button type="button" className="brand brand-button" onClick={onClick}>
        {content}
      </button>
    )
  }
  return <div className="brand">{content}</div>
}
