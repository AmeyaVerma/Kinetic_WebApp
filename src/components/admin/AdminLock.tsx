import { LockPage } from '../ui/LockPage'

/** The Admin only page staff see in place of Users and Roles: the shared LockPage (spec section 3). */
export function AdminLock({ title = 'Users and Roles', what = 'Users and Roles' }: { title?: string; what?: string }) {
  return <LockPage title={title} what={what} />
}
