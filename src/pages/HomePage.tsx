import { useCompanyKind } from '../lib/company'
import { OpsHome } from '../components/ops/OpsHome'
import { KlHomePage } from '../components/home/KlHomePage'

/**
 * Home: RKS has its own Home (OpsHome); Kinetic has KlHomePage (18 Dec, built from the RKS Home's pieces). Fedrex never reaches
 * this page (App.tsx sends /home to CfsHome there). The old role-tile Home (KineticHome, its TILES list and the MoneyAtRisk strip)
 * could no longer be reached and was removed on 18 Dec.
 */
export function HomePage() {
  const kind = useCompanyKind()
  if (kind === 'kinetic') return <KlHomePage />
  // RKS motion C3 (21 Dec): .m-home lets the Home cards lift 2px on hover (motion-more-c.css); `contents` adds no box, so the layout is unchanged
  return <div className="m-home contents"><OpsHome /></div>
}
