/**
 * Open a file (a signed storage link, or a PDF built in the browser) in a new tab, safely on a phone.
 * iPhone Safari and some Android browsers block window.open() when it runs AFTER an await (the tap is "used up"), so the tab is opened
 * first, in the tap itself, and pointed at the file once the link is ready. Returns false when no link came back (the blank tab is closed).
 */
export async function openInTab(getUrl: () => Promise<string | null | undefined>): Promise<boolean> {
  const tab = window.open('', '_blank')
  try {
    const url = await getUrl()
    if (!url) { tab?.close(); return false }
    if (tab) { tab.opener = null; tab.location.href = url } else window.open(url, '_blank', 'noopener')
    return true
  } catch (e) {
    tab?.close()
    throw e
  }
}
