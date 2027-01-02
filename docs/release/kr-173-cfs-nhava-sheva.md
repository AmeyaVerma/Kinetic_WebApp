# kr/173-cfs-nhava-sheva: CFS only on Nhava Sheva bookings (January change 12)
## What changed
- The CFS box of an import booking (`CfsF` in `src/components/ff/RksBookingTabs.tsx`, used in `ShipmentView.tsx`) shows only when the final port is Nhava Sheva, with "Only when the customer wants it."
- A CFS typed on the arrival notice goes to the booking only for Nhava Sheva (`src/lib/noticeToBooking.ts`); elsewhere it stays on the notice.
## Database
SQL 4095: trigger `zz_ff_cfs_port` on `ff_shipments`; the CFS taken off RKSF2627000008, 011, 012, 013, 015, 020, 032, 063 and KLF2627000001, 002 (kept in `_data_before_4095_cfs`).
## Rules
- Final port = FPOD, or the POD when no FPOD is filled: the same test as the job order (4017). RKS and Kinetic freight. Kinetic NVOCC and the CFS company are not touched.
- Nothing fills a CFS in by itself. A booking moved to another port loses it. Job orders were already Nhava Sheva only.
## Order
After kr/172. SQL first, then the website.
## Tested
`tests/booking/cfs-port.sql`, `tests/booking/notice-to-booking.test.mjs`, release suite; browser as documents staff at RKS. On live (read only, 2 January) exactly these ten bookings have a CFS at another port.
## Undo
Revert the merge, then `4095_undo.sql`.
