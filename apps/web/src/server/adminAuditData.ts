import 'server-only'
import { withUser } from '@/lib/db'

/**
 * D-16 audit log reads. The table is append-only (a trigger blocks update and delete for every role) and only
 * admins can read it (audit_log_admin_read). This module only reads.
 */

export type AuditFilters = { actor: string; action: string; entity: string; target: string; from: string; to: string }
export type AuditRow = {
  id: string
  actorId: string | null
  actorName: string
  action: string
  entity: string
  entityId: string | null
  before: unknown
  after: unknown
  reason: string | null
  createdAt: string
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const WORD = /^[a-z_]{1,60}$/

export function parseAuditFilters(sp: Record<string, string | string[] | undefined>): AuditFilters {
  const one = (k: string) => {
    const v = sp[k]
    return (Array.isArray(v) ? v[0] : v)?.trim().slice(0, 100) ?? ''
  }
  return {
    actor: one('actor'),
    action: WORD.test(one('action')) ? one('action') : '',
    entity: WORD.test(one('entity')) ? one('entity') : '',
    target: one('target'),
    from: DATE.test(one('from')) ? one('from') : '',
    to: DATE.test(one('to')) ? one('to') : '',
  }
}

export const AUDIT_PAGE = 200

/** Newest first. `actor` matches a name or email; the word "system" matches rows with no actor (jobs, triggers). */
export async function searchAudit(adminId: string, f: AuditFilters, limit = AUDIT_PAGE): Promise<AuditRow[]> {
  return withUser(adminId, async (c) => {
    const rows = (
      await c.query(
        `select a.id::text, a.actor_id, a.action, a.entity, a.entity_id, a.before, a.after, a.reason, a.created_at,
                case when a.actor_id is null then 'System'
                     else coalesce(nullif(trim(concat_ws(' ', p.first_name, p.last_name)), ''), p.email, 'Unknown') end as actor_name
           from public.audit_log a left join public.profiles p on p.id = a.actor_id
          where ($1 = '' or (lower($1) = 'system' and a.actor_id is null)
                 or concat_ws(' ', p.first_name, p.last_name, p.email, a.actor_id::text) ilike '%' || $1 || '%')
            and ($2 = '' or a.action = $2)
            and ($3 = '' or a.entity = $3)
            and ($4 = '' or a.entity_id = $4)
            and ($5 = '' or a.created_at >= ($5::date::timestamp at time zone 'America/New_York'))
            and ($6 = '' or a.created_at < (($6::date + 1)::timestamp at time zone 'America/New_York'))
          order by a.id desc
          limit $7`,
        [f.actor, f.action, f.entity, f.target, f.from, f.to, Math.min(Math.max(limit, 1), 5000)],
      )
    ).rows
    return rows.map((r) => ({
      id: r.id,
      actorId: r.actor_id,
      actorName: r.actor_name,
      action: r.action,
      entity: r.entity,
      entityId: r.entity_id,
      before: r.before,
      after: r.after,
      reason: r.reason,
      createdAt: new Date(r.created_at).toISOString(),
    }))
  })
}

/** The actions and entities on file, for the filter selects. */
export async function auditFacets(adminId: string): Promise<{ actions: string[]; entities: string[] }> {
  return withUser(adminId, async (c) => {
    const actions = (await c.query(`select distinct action from public.audit_log order by action limit 200`)).rows.map((r) => r.action as string)
    const entities = (await c.query(`select distinct entity from public.audit_log order by entity limit 100`)).rows.map((r) => r.entity as string)
    return { actions, entities }
  })
}

const csvCell = (v: unknown) => {
  const s = v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v)
  // Neutralise spreadsheet formulas, then quote.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s
  return `"${safe.replace(/"/g, '""')}"`
}

export function auditCsv(rows: AuditRow[]): string {
  const head = ['time', 'actor', 'actor_id', 'action', 'entity', 'target', 'before', 'after', 'reason']
  const body = rows.map((r) => [r.createdAt, r.actorName, r.actorId, r.action, r.entity, r.entityId, r.before, r.after, r.reason].map(csvCell).join(','))
  return [head.join(','), ...body].join('\r\n') + '\r\n'
}
