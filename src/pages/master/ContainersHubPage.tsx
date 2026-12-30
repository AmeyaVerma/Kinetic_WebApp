import { useEffect } from 'react'
import { HeroTitle } from '../../components/ui/HeroTitle'
import { Link } from 'react-router-dom'
import { ArrowLeft, Container as ContainerIcon, Warehouse, ChevronRight } from 'lucide-react'
import { Card } from '../../components/ui/Card'
import { useDataStore } from '../../store/useDataStore'
import { BackLink } from '../../components/ui/BackLink'

interface Tile {
  key: string
  label: string
  description: string
  icon: typeof ContainerIcon
  live: boolean
  count?: number
}

/** Containers master — its own sub-hub, mirroring the top-level Master
    Data hub: click through to Container (the physical fleet) or Empty Depots. */
export function ContainersHubPage() {
  const { containers, fetchContainers } = useDataStore()

  useEffect(() => {
    fetchContainers()
  }, [fetchContainers])

  const tiles: Tile[] = [
    {
      key: 'fleet',
      label: 'Container',
      description: 'The physical container fleet — status, location, hire, weights.',
      icon: ContainerIcon,
      live: true,
      count: containers.length,
    },
    {
      key: 'empty-depots',
      label: 'Empty Depots',
      description: 'Empty container return / pickup yards.',
      icon: Warehouse,
      live: true,
    },
  ]

  return (
    <div className="space-y-5">
      <HeroTitle><div>
        <BackLink to="/master" className="inline-flex items-center gap-1.5 text-xs font-medium text-link hover:underline">
          <ArrowLeft size={13} /> Master Data
        </BackLink>
        <h1 className="mt-2 text-2xl font-bold">Containers</h1>
        <p className="mt-1 text-sm text-muted">The container fleet and the empty depots it is returned to.</p>
      </div></HeroTitle>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t) => (
          <ContainerTile key={t.key} tile={t} />
        ))}
      </div>
    </div>
  )
}

function ContainerTile({ tile }: { tile: Tile }) {
  const Icon = tile.icon
  return (
    <Link to={`/master/containers/${tile.key}`}>
      <Card className="flex h-full flex-col justify-between gap-4 p-5 transition hover:border-primary/40 hover:shadow-md">
        <div className="flex items-start justify-between">
          <span className="flex h-10 w-10 items-center justify-center rounded-btn bg-primary/10 text-primary">
            <Icon size={18} />
          </span>
          {tile.live ? (
            <span className="rounded-badge bg-oks px-1.5 py-0.5 text-[10px] font-semibold text-[#059669]">
              Live
            </span>
          ) : (
            <span className="rounded-badge bg-surface-2 px-1.5 py-0.5 text-[10px] font-semibold text-muted">
              Coming soon
            </span>
          )}
        </div>
        <div>
          <div className="flex items-center gap-1.5">
            <h3 className="text-[15px] font-semibold text-heading">{tile.label}</h3>
            {tile.count !== undefined && <span className="font-mono text-xs text-muted">({tile.count})</span>}
          </div>
          <p className="mt-1 text-xs text-muted">{tile.description}</p>
        </div>
        <span className="inline-flex items-center gap-1 text-xs font-medium text-link">
          View <ChevronRight size={13} />
        </span>
      </Card>
    </Link>
  )
}
