import { Navigate } from 'react-router-dom'
import { CustomerSummaryCard } from '../components/ops/CustomerSummaryCard'
import { useSimpleView } from '../lib/simpleView'
import { PageHeader } from '../components/ui/PageHeader'

/** Access plan (Siddharth, 22 Dec): "capt sir can get it in his recent customer page only made for him". RKS simple view only. */
export function CustomerSummaryPage() {
  const simple = useSimpleView()
  if (!simple) return <Navigate to="/home" replace />
  return (
    <div className="space-y-4 py-4">
      <PageHeader title="Customer summary" subtitle="Each customer's bookings and what they owe." />
      <CustomerSummaryCard />
    </div>
  )
}
