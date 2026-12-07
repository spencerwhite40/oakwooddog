import 'server-only'
import { withUser } from '@/lib/db'

/** D-05 reads for the customers pages. Everything runs as the admin under row-level security. */

export type CustomerListRow = {
  householdId: string
  ownerName: string
  email: string | null
  phone: string | null
  address: string | null
  inServiceArea: boolean
  dogNames: string[]
  meetGreetStatus: string
  intakeDone: boolean
  planStatus: string | null
  createdAt: string
}

export async function searchCustomers(adminId: string, q: string): Promise<CustomerListRow[]> {
  const term = q.trim().slice(0, 100)
  return withUser(adminId, async (c) => {
    const rows = (
      await c.query(
        `select h.id, coalesce(nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.email, 'No name') as owner_name,
            p.email, p.phone, nullif(concat_ws(', ', h.address1, h.city), '') as address, h.in_service_area, h.meet_greet_status::text,
            coalesce((select array_agg(d.name order by d.name) from public.dogs d where d.household_id = h.id and not d.archived), '{}') as dog_names,
            (i.completed_at is not null) as intake_done,
            (select pl.status::text from public.plans pl where pl.household_id = h.id order by pl.created_at desc limit 1) as plan_status,
            h.created_at
         from public.households h
         join public.profiles p on p.id = h.owner_id and p.role = 'owner'
         left join public.intake_progress i on i.household_id = h.id
         where $1 = '' or concat_ws(' ', p.first_name, p.last_name, p.email, p.phone, h.address1, h.city, h.zip) ilike '%' || $1 || '%'
            or exists (select 1 from public.dogs d where d.household_id = h.id and d.name ilike '%' || $1 || '%')
         order by h.created_at desc
         limit 200`,
        [term],
      )
    ).rows
    return rows.map((r) => ({
      householdId: r.id,
      ownerName: r.owner_name,
      email: r.email,
      phone: r.phone,
      address: r.address,
      inServiceArea: r.in_service_area,
      dogNames: r.dog_names,
      meetGreetStatus: r.meet_greet_status,
      intakeDone: r.intake_done,
      planStatus: r.plan_status,
      createdAt: new Date(r.created_at).toISOString(),
    }))
  })
}

export type CustomerDetail = {
  household: {
    id: string
    ownerId: string
    ownerName: string
    email: string | null
    phone: string | null
    status: string
    address: string | null
    inServiceArea: boolean
    located: boolean
    distanceMiles: number | null
    meetGreetStatus: 'none' | 'requested' | 'scheduled' | 'done'
    meetGreetAt: string | null
    accessTestPassed: boolean
    emergencyContact: string | null
    adminNotes: string
    createdAt: string
  }
  intake: { step: number; completedSteps: number[]; completedAt: string | null } | null
  dogs: { id: string; name: string; breed: string | null; sizeClass: string | null; vaccinesCurrent: boolean; photos: number; vaccineRecords: number; archived: boolean }[]
  plans: { id: string; status: string; startedAt: string; minEndAt: string; endsAt: string | null; visits: { weekday: number; time: string; service: string; dogs: number }[] }[]
  orders: { id: string; kind: string; status: string; amountCents: number; creditCents: number; cardCents: number; createdAt: string }[]
  shifts: { id: string; start: string; service: string; state: string; walkerName: string | null; priceCents: number }[]
  creditCents: number
  tickets: { id: string; subject: string; status: string; createdAt: string }[]
  meetGreetRequests: { id: string; status: string; createdAt: string }[]
}

export async function loadCustomer(adminId: string, householdId: string): Promise<CustomerDetail | null> {
  if (!/^[0-9a-f-]{36}$/i.test(householdId)) return null
  return withUser(adminId, async (c) => {
    // One client runs one query at a time, so these go in order.
    const h = (
      await c.query(
        `select h.*, p.first_name, p.last_name, p.email, p.phone, p.status::text as profile_status
         from public.households h join public.profiles p on p.id = h.owner_id where h.id = $1`,
        [householdId],
      )
    ).rows[0]
    if (!h) return null
    const intake = (await c.query(`select step, completed_steps, completed_at from public.intake_progress where household_id = $1`, [householdId])).rows[0]
    const dogs = (
      await c.query(
        `select d.id, d.name, d.breed, d.size_class::text, d.vaccines_current, d.archived,
           (select count(*)::int from public.dog_files f where f.dog_id = d.id and f.kind = 'photo') as photos,
           (select count(*)::int from public.dog_files f where f.dog_id = d.id and f.kind = 'vaccine_record') as records
         from public.dogs d where d.household_id = $1 order by d.archived, d.created_at`,
        [householdId],
      )
    ).rows
    const plans = (
      await c.query(
        `select pl.id, pl.status::text, pl.started_at, pl.min_end_at, pl.ends_at,
           coalesce((select json_agg(json_build_object('weekday', v.weekday, 'time', to_char(v.start_local_time, 'HH24:MI'), 'service', s.name, 'dogs', cardinality(v.dog_ids)) order by v.weekday, v.start_local_time)
             from public.plan_visits v join public.services s on s.id = v.service_id where v.plan_id = pl.id and v.active), '[]') as visits
         from public.plans pl where pl.household_id = $1 order by pl.created_at desc limit 5`,
        [householdId],
      )
    ).rows
    const orders = (
      await c.query(
        `select id, kind::text, status::text, amount_cents, credit_applied_cents, card_cents, created_at
         from public.orders where household_id = $1 order by created_at desc limit 20`,
        [householdId],
      )
    ).rows
    const shifts = (
      await c.query(
        `select sh.id, sh.scheduled_start, s.name as service, sh.state::text, w.first_name as walker, public.shift_price_cents(sh.id) as customer_price_cents
         from public.shifts sh join public.services s on s.id = sh.service_id left join public.profiles w on w.id = sh.walker_id
         where sh.household_id = $1 order by sh.scheduled_start desc limit 20`,
        [householdId],
      )
    ).rows
    const credit = (await c.query(`select public.credit_balance($1) as cents`, [householdId])).rows[0].cents as number
    const tickets = (
      await c.query(`select id, subject, status::text, created_at from public.support_tickets where user_id = $1 order by created_at desc limit 10`, [h.owner_id])
    ).rows
    const requests = (
      await c.query(
        `select id, status::text, created_at from public.meet_greet_requests where household_id = $1 or (household_id is null and lower(email) = lower($2)) order by created_at desc limit 5`,
        [householdId, h.email ?? ''],
      )
    ).rows
    const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null)
    return {
      household: {
        id: h.id,
        ownerId: h.owner_id,
        ownerName: [h.first_name, h.last_name].filter(Boolean).join(' ') || h.email || 'No name',
        email: h.email,
        phone: h.phone,
        status: h.profile_status,
        address: [h.address1, h.address2, h.city, h.state, h.zip].filter(Boolean).join(', ') || null,
        inServiceArea: h.in_service_area,
        located: h.lat != null && h.lng != null,
        distanceMiles: h.distance_miles_from_oakwood == null ? null : Number(h.distance_miles_from_oakwood),
        meetGreetStatus: h.meet_greet_status,
        meetGreetAt: iso(h.meet_greet_at),
        accessTestPassed: h.access_test_passed,
        emergencyContact: [h.emergency_contact_name, h.emergency_contact_phone].filter(Boolean).join(', ') || null,
        adminNotes: h.admin_notes ?? '',
        createdAt: iso(h.created_at)!,
      },
      intake: intake ? { step: intake.step, completedSteps: intake.completed_steps, completedAt: iso(intake.completed_at) } : null,
      dogs: dogs.map((d) => ({
        id: d.id,
        name: d.name,
        breed: d.breed,
        sizeClass: d.size_class,
        vaccinesCurrent: d.vaccines_current,
        photos: d.photos,
        vaccineRecords: d.records,
        archived: d.archived,
      })),
      plans: plans.map((p) => ({ id: p.id, status: p.status, startedAt: iso(p.started_at)!, minEndAt: iso(p.min_end_at)!, endsAt: iso(p.ends_at), visits: p.visits })),
      orders: orders.map((o) => ({
        id: o.id,
        kind: o.kind,
        status: o.status,
        amountCents: o.amount_cents,
        creditCents: o.credit_applied_cents,
        cardCents: o.card_cents,
        createdAt: iso(o.created_at)!,
      })),
      shifts: shifts.map((x) => ({ id: x.id, start: iso(x.scheduled_start)!, service: x.service, state: x.state, walkerName: x.walker, priceCents: x.customer_price_cents })),
      creditCents: credit,
      tickets: tickets.map((t) => ({ id: t.id, subject: t.subject, status: t.status, createdAt: iso(t.created_at)! })),
      meetGreetRequests: requests.map((r) => ({ id: r.id, status: r.status, createdAt: iso(r.created_at)! })),
    }
  })
}
