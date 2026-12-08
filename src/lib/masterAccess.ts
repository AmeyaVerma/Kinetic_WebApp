/**
 * Access plan A7: which master a Master Data page belongs to, so the route guard, the hub and the menu can follow the ticks
 * (master.<id>.view opens it, master.<id>.use changes it, master.<id>.remove removes entries). The database refuses by the same keys.
 */
export interface MasterPlace { ids: string[]; use?: string }

const HUB_IDS = ['parties', 'agents', 'vendors', 'cfs', 'empty_yards', 'surveyors', 'chas', 'lifecycle_steps', 'lines', 'vessels', 'containers', 'empty_depots', 'invoice_items', 'hs_codes', 'document_fees', 'sea_ports', 'icds', 'air_ports', 'uom', 'package_types', 'currencies', 'payment_terms', 'incoterms', 'banks', 'company']

/** The masters whose View key opens a tile on the Master Data home. */
export const TILE_IDS: Record<string, string[]> = {
  parties: ['parties'], agents: ['agents'], vendors: ['vendors', 'cfs', 'empty_yards', 'surveyors'], 'lifecycle-steps': ['lifecycle_steps'], lines: ['lines'], vessels: ['vessels'],
  containers: ['containers', 'empty_depots'], invoicing: ['invoice_items'], 'hs-codes': ['hs_codes'], 'document-fees': ['document_fees'], ports: ['sea_ports', 'icds', 'air_ports'],
  misc: ['uom', 'package_types', 'currencies'], company: ['company'], banks: ['banks'], 'payment-terms': ['payment_terms'], incoterms: ['incoterms'], surveyors: ['surveyors'], chas: ['chas'],
}

export function masterPlace(path: string): MasterPlace {
  const p = path.replace(/\/+$/, '')
  const starts = (x: string) => p === x || p.startsWith(x + '/')
  if (p === '/master') return { ids: HUB_IDS }
  if (starts('/master/import')) return { ids: ['parties'], use: 'master.parties.import.use' }
  if (starts('/master/parties/merge')) return { ids: ['parties'], use: 'master.parties.merge.use' }
  if (starts('/master/parties')) return { ids: ['parties'], use: 'master.parties.use' }
  if (starts('/master/vendors/cfs')) return { ids: ['cfs'], use: 'master.cfs.use' }
  if (starts('/master/vendors/empty-yards')) return { ids: ['empty_yards'], use: 'master.empty_yards.use' }
  if (starts('/master/vendors')) return { ids: ['vendors', 'cfs', 'empty_yards', 'surveyors'] }
  const simple: [string, string, string][] = [
    ['/master/lifecycle-steps', 'lifecycle_steps', 'master.lifecycle_steps.use'], ['/master/lines', 'lines', 'master.lines.use'], ['/master/agents', 'agents', 'master.agents.use'],
    ['/master/invoicing', 'invoice_items', 'master.invoice_items.use'], ['/master/hs-codes', 'hs_codes', 'master.hs_codes.use'], ['/master/document-fees', 'document_fees', 'master.document_fees.use'],
    ['/master/vessels', 'vessels', 'master.vessels.use'], ['/master/containers/fleet', 'containers', 'master.containers.use'], ['/master/containers/empty-depots', 'empty_depots', 'master.empty_depots.use'],
    ['/master/banks', 'banks', 'master.banks.use'], ['/master/payment-terms', 'payment_terms', 'master.payment_terms.use'], ['/master/incoterms', 'incoterms', 'master.incoterms.use'],
    ['/master/surveyors', 'surveyors', 'master.surveyors.use'], ['/master/chas', 'chas', 'master.chas.use'], ['/master/ports/sea-ports', 'sea_ports', 'master.sea_ports.use'],
    ['/master/ports/icds', 'icds', 'master.icds.use'], ['/master/ports/air-ports', 'air_ports', 'master.air_ports.use'], ['/master/misc/uom', 'uom', 'master.uom.use'],
    ['/master/misc/package-types', 'package_types', 'master.package_types.use'], ['/master/misc/currencies', 'currencies', 'master.currencies.use'], ['/master/company', 'company', 'master.company.use'],
  ]
  for (const [path2, id, use] of simple) if (starts(path2)) return { ids: [id], use }
  if (starts('/master/containers')) return { ids: ['containers', 'empty_depots'] }
  if (starts('/master/ports')) return { ids: ['sea_ports', 'icds', 'air_ports'] }
  if (starts('/master/misc')) return { ids: ['uom', 'package_types', 'currencies'] }
  return { ids: HUB_IDS }
}
