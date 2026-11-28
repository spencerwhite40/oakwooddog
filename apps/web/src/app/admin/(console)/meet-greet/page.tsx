import type { Metadata } from 'next'
import { requireAdmin } from '@/lib/auth'
import { withUser } from '@/lib/db'
import { MeetGreetTable, type MeetGreetRow } from '@/components/admin/MeetGreetTable'

export const metadata: Metadata = { title: 'Meet-and-greet requests', robots: { index: false } }

/** Admin: meet-and-greet requests with status changes (WP-1.7). Reads run as the admin, under row-level security. */
export default async function MeetGreetAdmin() {
  const s = await requireAdmin()
  const rows = await withUser(s.userId, async (c) =>
    (
      await c.query(`
        select id, name, email, phone, address, dogs_text, preferred_times, in_service_area, distance_miles, status, created_at
        from public.meet_greet_requests order by created_at desc limit 500`)
    ).rows.map(
      (r): MeetGreetRow => ({
        id: r.id,
        name: r.name,
        email: r.email,
        phone: r.phone,
        address: r.address,
        dogsText: r.dogs_text,
        preferredTimes: r.preferred_times,
        inServiceArea: r.in_service_area,
        distanceMiles: r.distance_miles == null ? null : Number(r.distance_miles),
        status: r.status,
        createdAt: new Date(r.created_at).toISOString(),
      }),
    ),
  )
  return (
    <>
      <h1 className="font-serif text-title">Meet-and-greet requests</h1>
      <MeetGreetTable rows={rows} />
    </>
  )
}
