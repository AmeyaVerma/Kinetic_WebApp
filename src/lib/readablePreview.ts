/** A15: ?readable=on in the address shows the easier-to-read colours and sizes in this tab, ?readable=off takes them away. Off for everybody else (styles/readable-preview.css). */
export function installReadablePreview() {
  try {
    const asked = new URLSearchParams(window.location.search).get('readable')
    if (asked === 'on') sessionStorage.setItem('sd.readable', 'on')
    if (asked === 'off') sessionStorage.removeItem('sd.readable')
    if (sessionStorage.getItem('sd.readable') === 'on') document.documentElement.setAttribute('data-readable', 'on')
  } catch { /* no storage: the preview stays off */ }
}
