import { beforeEach, describe, expect, test, vi } from 'vitest'

const db = vi.hoisted(() => ({
  connectorLink: { findUnique: vi.fn(), upsert: vi.fn() },
  plan: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
  user: { findUnique: vi.fn() },
  connectorActivity: { create: vi.fn(), findFirst: vi.fn(), update: vi.fn(), count: vi.fn() },
  planChangeProposal: { count: vi.fn(), updateMany: vi.fn() },
  importJob: { count: vi.fn() },
  sessionExercise: { findMany: vi.fn() },
  $transaction: vi.fn(),
}))
vi.mock('../../db/client', () => ({ prisma: db }))
vi.mock('../tool-core', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, applyPlanEditsAs: vi.fn(), rollbackPlan: vi.fn() }
})

import { applyPlanEditsAs, rollbackPlan } from '../tool-core'
import { effectiveAccess, requireAccess } from './permissions'
import { deletePlan, editPlanDirect, removeExercises } from './actions'
import { undoActivity } from './activity'

const USER = { id: 'u1', name: null, displayWeightUnit: 'KG', experienceLevel: null, trainingLocation: null, preferredDays: [] }

beforeEach(() => {
  for (const model of Object.values(db)) {
    if (typeof model === 'function') (model as ReturnType<typeof vi.fn>).mockReset()
    else for (const fn of Object.values(model)) (fn as ReturnType<typeof vi.fn>).mockReset()
  }
  vi.mocked(applyPlanEditsAs).mockReset()
  vi.mocked(rollbackPlan).mockReset()
  db.user.findUnique.mockResolvedValue(USER)
  db.planChangeProposal.count.mockResolvedValue(0)
  db.importJob.count.mockResolvedValue(0)
  db.connectorActivity.count.mockResolvedValue(0)
  db.$transaction.mockResolvedValue([])
  delete process.env.DEMO_AUTH_IDS
})

const connection = (access: string) => db.connectorLink.findUnique.mockResolvedValue({ access })

describe('what Claude may do', () => {
  test('a plan\'s own setting wins, suggest is the default, demo accounts never edit', () => {
    expect(effectiveAccess(undefined, null)).toBe('suggest')
    expect(effectiveAccess('suggest', 'edit')).toBe('edit')
    expect(effectiveAccess('edit', 'read')).toBe('read')
    expect(effectiveAccess('edit', null)).toBe('edit')
    expect(effectiveAccess('edit', null, true)).toBe('suggest')
    expect(effectiveAccess('nonsense', 'also nonsense')).toBe('suggest')
  })

  test('suggest only points Claude to proposals, and read only blocks them', async () => {
    connection('suggest')
    db.plan.findFirst.mockResolvedValue({ claudeAccess: null })
    await expect(requireAccess('a1', 'u1', 'edit', 'p1')).rejects.toThrow(/Suggest only for this account\. Use propose_plan_changes/)
    db.plan.findFirst.mockResolvedValue({ claudeAccess: 'read' })
    await expect(requireAccess('a1', 'u1', 'suggest', 'p1')).rejects.toThrow(/Read only for this plan/)
    db.plan.findFirst.mockResolvedValue({ claudeAccess: 'edit' })
    await expect(requireAccess('a1', 'u1', 'edit', 'p1')).resolves.toBe('edit')
  })

  test('editing is refused on Suggest only before anything is saved', async () => {
    connection('suggest')
    db.plan.findFirst.mockResolvedValue({ claudeAccess: null })
    await expect(editPlanDirect('a1', { planId: 'p1', baseVersion: 2, reason: 'x', edits: [{ type: 'plan.update', name: 'New' }] })).rejects.toThrow(/Suggest only/)
    expect(applyPlanEditsAs).not.toHaveBeenCalled()
  })

  test('edit_plan never removes exercises; that needs the confirm step', async () => {
    connection('edit')
    db.plan.findFirst.mockResolvedValue({ claudeAccess: null })
    await expect(
      editPlanDirect('a1', { planId: 'p1', baseVersion: 2, reason: 'x', edits: [{ type: 'exercise.remove', sessionExerciseId: 'r1' }] })
    ).rejects.toThrow(/remove_exercises/)
    expect(applyPlanEditsAs).not.toHaveBeenCalled()
  })
})

describe('deletes ask first', () => {
  const plan = { id: 'p9', name: 'Old 5x5', isActive: false, currentVersion: 4, sessions: [{ _count: { exercises: 5 } }, { _count: { exercises: 4 } }], _count: { workoutLogs: 14 } }

  test('the first call only describes the delete and returns a confirmationId', async () => {
    connection('edit')
    db.plan.findFirst.mockResolvedValueOnce({ claudeAccess: null }).mockResolvedValueOnce(plan)
    db.connectorActivity.create.mockResolvedValue({ id: 'c1' })
    const res = await deletePlan('a1', { planId: 'p9' })
    expect(res).toMatchObject({ needsConfirmation: true, confirmationId: 'c1' })
    expect((res as { ask: string }).ask).toContain('2 days, 9 exercises, 14 logged sessions')
    expect(db.connectorActivity.create.mock.calls[0][0].data).toMatchObject({ kind: 'plan.delete', status: 'PENDING' })
    expect(db.plan.update).not.toHaveBeenCalled()
  })

  test('the confirmed call moves it to Recently deleted, keeping its history', async () => {
    connection('edit')
    db.plan.findFirst.mockResolvedValueOnce({ claudeAccess: null }).mockResolvedValueOnce(plan)
    db.connectorActivity.findFirst.mockResolvedValue({ id: 'c1', planId: 'p9', expiresAt: new Date(Date.now() + 60_000) })
    const res = await deletePlan('a1', { planId: 'p9', confirmationId: 'c1' })
    expect(res).toMatchObject({ deleted: true })
    expect(db.plan.update).toHaveBeenCalledWith({ where: { id: 'p9' }, data: expect.objectContaining({ deletedBy: 'claude', isActive: false }) })
  })

  test('the plan being trained on cannot be deleted', async () => {
    connection('edit')
    db.plan.findFirst.mockResolvedValueOnce({ claudeAccess: null }).mockResolvedValueOnce({ ...plan, isActive: true })
    await expect(deletePlan('a1', { planId: 'p9' })).rejects.toThrow(/training on/)
  })

  test('an expired confirmation does nothing', async () => {
    connection('edit')
    db.plan.findFirst.mockResolvedValueOnce({ claudeAccess: null }).mockResolvedValueOnce(plan)
    db.connectorActivity.findFirst.mockResolvedValue({ id: 'c1', planId: 'p9', expiresAt: new Date(Date.now() - 1000) })
    await expect(deletePlan('a1', { planId: 'p9', confirmationId: 'c1' })).rejects.toThrow(/expired/)
    expect(db.plan.update).not.toHaveBeenCalled()
  })

  test('removing exercises names each one before anything changes', async () => {
    connection('edit')
    db.plan.findFirst.mockResolvedValueOnce({ claudeAccess: null }).mockResolvedValueOnce({ name: 'PPL', currentVersion: 3 })
    db.sessionExercise.findMany.mockResolvedValue([{ id: 'r1', sets: 3, exercise: { name: 'Leg Press' }, session: { name: 'Legs' } }])
    db.connectorActivity.create.mockResolvedValue({ id: 'c2' })
    const res = await removeExercises('a1', { planId: 'p1', baseVersion: 3, sessionExerciseIds: ['r1'], reason: 'Knee' })
    expect(res).toMatchObject({ needsConfirmation: true, confirmationId: 'c2' })
    expect((res as { ask: string }).ask).toContain('Remove Leg Press (3 sets) from Legs')
    expect(applyPlanEditsAs).not.toHaveBeenCalled()
  })
})

describe('undo', () => {
  test('rolls the plan back to before Claude\'s change while it is still the latest', async () => {
    db.connectorActivity.findFirst.mockResolvedValue({ id: 'a1', kind: 'plan.edit', status: 'DONE', planId: 'p1', fromVersion: 3, toVersion: 4 })
    db.plan.findUnique.mockResolvedValue({ currentVersion: 4, deletedAt: null })
    vi.mocked(rollbackPlan).mockResolvedValue({ currentVersion: 5 } as never)
    await expect(undoActivity('auth', 'a1')).resolves.toMatchObject({ undone: true, currentVersion: 5 })
    expect(rollbackPlan).toHaveBeenCalledWith(expect.objectContaining({ planId: 'p1', toVersion: 3, rolledBackBy: 'user' }))
  })

  test('refuses once the plan changed again, so later changes are never lost', async () => {
    db.connectorActivity.findFirst.mockResolvedValue({ id: 'a1', kind: 'plan.edit', status: 'DONE', planId: 'p1', fromVersion: 3, toVersion: 4 })
    db.plan.findUnique.mockResolvedValue({ currentVersion: 6, deletedAt: null })
    await expect(undoActivity('auth', 'a1')).rejects.toThrow(/changed after/)
    expect(rollbackPlan).not.toHaveBeenCalled()
  })

  test('restores a deleted plan', async () => {
    db.connectorActivity.findFirst.mockResolvedValue({ id: 'a2', kind: 'plan.delete', status: 'DONE', planId: 'p9', fromVersion: 4, toVersion: null })
    db.plan.findUnique.mockResolvedValue({ currentVersion: 4, deletedAt: new Date() })
    await expect(undoActivity('auth', 'a2')).resolves.toMatchObject({ undone: true, planId: 'p9' })
    expect(db.plan.update).toHaveBeenCalledWith({ where: { id: 'p9' }, data: { deletedAt: null, deletedBy: null } })
  })
})
