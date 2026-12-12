import { BeingBuilt } from './KlState'

/** P0: the Kinetic menu points at these addresses from day one; each is replaced by its real screen in its phase. */
export function KlStub({ title, phase }: { title: string; phase: string }) {
  return <BeingBuilt title={title}>This Kinetic screen arrives in phase {phase} of the NVOCC build.</BeingBuilt>
}
