import { Suspense, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { PageHeader } from '../ui/PageHeader'
import { Tabs } from '../ui/Tabs'
import { PageLoading } from '../ui/Loading'
import { NoAccessNote } from '../ui/LockPage'
import { InTabContext } from '../ui/inTab'

export interface MergedTab {
  key: string
  label: string
  /** Whether this person gets the tab at all (ticks, Admin only). The content is still guarded on its own. */
  show: boolean
  render: () => ReactNode
}

/**
 * A Kinetic page made of several older pages (audit rows 003b/004): one title, the shared tabs, and the chosen page under them.
 * The tab is kept in the address (?tab=), so a link, a refresh or Back opens the same tab. `alias` turns an older address's own
 * ?tab= value (for example MNR tracking's Import) into the tab that holds it. With one tab left for the person, no tab row shows.
 */
export function MergedTabs({ title, tabs, alias, inMenu = false }: { title: string; tabs: MergedTab[]; /** The menu has a line for each tab: the page takes the tab's name and shows no row of tabs. */ inMenu?: boolean; alias?: (raw: string) => string | null }) {
  const [params, setParams] = useSearchParams()
  const shown = tabs.filter((t) => t.show)
  const raw = params.get('tab') ?? ''
  const wanted = tabs.some((t) => t.key === raw) ? raw : (alias?.(raw) ?? '')
  const asked = tabs.find((t) => t.key === wanted)
  // a tab this person may not open, asked for by its address: the usual short note, never a silent switch to another tab
  if (asked && !asked.show) return <><PageHeader title={title} /><NoAccessNote /></>
  if (!shown.length) return <NoAccessNote />
  const active = asked ?? shown[0]
  return (
    <div data-testid="merged-page">
      <PageHeader title={inMenu ? active.label : title} />
      {!inMenu && shown.length > 1 && (
        <div className="-mt-3 mb-5">
          <Tabs tabs={shown.map((t) => ({ key: t.key, label: t.label }))} active={active.key} onChange={(k) => setParams({ tab: k })} />
        </div>
      )}
      <InTabContext.Provider value>
        <Suspense fallback={<PageLoading />}>
          <div key={active.key}>{active.render()}</div>
        </Suspense>
      </InTabContext.Provider>
    </div>
  )
}
