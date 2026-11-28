import 'server-only'
import type { Config } from '@opc/config'
import { RETAKE_WAIT_MINUTES, gradeQuiz, trainingModules, type QuizGrade, type TrainingModule } from '@/content/training'
import { rpc, withService, withUser, type RpcResult } from './db'

/**
 * W-13 training and quiz (WP-3.14). The board stays locked (walker_claim_block TRAINING_REQUIRED) until
 * the walker passes the quiz for the current training version. The server grades: the answer key never
 * reaches the page, and only the service role may record an attempt.
 */

export type TrainingState = {
  version: number
  modules: (TrainingModule & { read: boolean })[]
  allRead: boolean
  passed: boolean
  passedAt: Date | null
  lastAttempt: { scorePct: number; passed: boolean; at: Date } | null
  /** When a failed quiz may be taken again; null when it can be taken now. */
  retakeAt: Date | null
  passPct: number
}

export async function loadTraining(uid: string, cfg: Config, now = new Date()): Promise<TrainingState> {
  const version = cfg.training.version
  return withUser(uid, async (c) => {
    const read: string[] =
      (await c.query(`select modules_read from public.training_progress where walker_id = $1 and version = $2`, [uid, version])).rows[0]
        ?.modules_read ?? []
    const prof = (await c.query(`select training_completed_at, training_version from public.walker_profiles where user_id = $1`, [uid])).rows[0]
    const last = (
      await c.query(
        `select score_pct, passed, created_at from public.training_attempts where walker_id = $1 and version = $2 order by created_at desc limit 1`,
        [uid, version],
      )
    ).rows[0]
    const modules = trainingModules(cfg).map((m) => ({ ...m, read: read.includes(m.key) }))
    const passed = prof?.training_completed_at != null && (prof.training_version ?? 0) >= version
    const lastAttempt = last ? { scorePct: last.score_pct, passed: last.passed, at: new Date(last.created_at) } : null
    const retake = lastAttempt && !lastAttempt.passed ? new Date(lastAttempt.at.getTime() + RETAKE_WAIT_MINUTES * 60_000) : null
    return {
      version,
      modules,
      allRead: modules.every((m) => m.read),
      passed,
      passedAt: passed ? new Date(prof.training_completed_at) : null,
      lastAttempt,
      retakeAt: retake && retake > now ? retake : null,
      passPct: cfg.training.passPct,
    }
  })
}

export function markModuleRead(uid: string, cfg: Config, moduleKey: string): Promise<RpcResult<unknown>> {
  if (!trainingModules(cfg).some((m) => m.key === moduleKey)) return Promise.resolve({ ok: false, code: 'INVALID_INPUT', message: 'Unknown module' })
  return withUser(uid, (c) => rpc(c, 'mark_training_module_read', [cfg.training.version, moduleKey]))
}

export type QuizOutcome =
  | { ok: true; grade: QuizGrade }
  | { ok: false; code: 'MODULES_UNREAD' | 'RETAKE_WAIT' | 'ALREADY_PASSED' | 'FAILED'; message: string; retakeAt?: Date }

export async function submitQuiz(uid: string, cfg: Config, answers: Record<string, number | undefined>, now = new Date()): Promise<QuizOutcome> {
  const state = await loadTraining(uid, cfg, now)
  if (state.passed) return { ok: false, code: 'ALREADY_PASSED', message: 'You have already passed this training.' }
  if (!state.allRead) return { ok: false, code: 'MODULES_UNREAD', message: 'Read every module before you take the quiz.' }
  if (state.retakeAt) return { ok: false, code: 'RETAKE_WAIT', message: 'Take a short break, then try again.', retakeAt: state.retakeAt }
  const grade = gradeQuiz(answers, cfg)
  // Trusted step: the score comes from the server's own grading above, and only the service role may
  // record an attempt, so a walker can never post their own pass.
  const saved = await withService((c) => rpc(c, 'system_record_training_attempt', [uid, cfg.training.version, grade.scorePct]))
  if (!saved.ok) return { ok: false, code: 'FAILED', message: saved.message }
  return { ok: true, grade }
}
