/**
 * Small inline help marker. The explanation lives in a native tooltip so the
 * interface stays quiet while the information stays discoverable.
 */
export function HelpTip({ text }: { text: string }) {
  return (
    <span className="help-tip" tabIndex={0} role="note" aria-label={text} title={text}>
      ?
    </span>
  )
}
