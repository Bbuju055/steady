import { beforeEach, describe, expect, it, vi } from 'vitest'

const db = vi.hoisted(() => ({
  library: [] as { id: string; slug: string; name: string; aliases: string[]; equipment: string[] }[],
  made: [] as Record<string, unknown>[],
}))

vi.mock('../db/client', () => ({
  prisma: {
    exercise: {
      findMany: vi.fn(async () => db.library),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        db.made.push(data)
        return { id: `custom_${db.made.length}` }
      }),
    },
  },
}))

import { cleanExerciseName, resolveNamedEdits } from './custom-exercises'

beforeEach(() => {
  db.library = [{ id: 'ex_rdl', slug: 'romanian-deadlift', name: 'Romanian Deadlift', aliases: ['rdl'], equipment: ['barbell'] }]
  db.made = []
})

describe('resolveNamedEdits', () => {
  it('uses the library exercise when the name matches', async () => {
    const r = await resolveNamedEdits('user_12345678', [
      { type: 'exercise.swap', sessionExerciseId: 'r1', exerciseName: 'Romanian deadlifts' },
    ])
    expect(r.edits).toEqual([{ type: 'exercise.swap', sessionExerciseId: 'r1', exerciseId: 'ex_rdl' }])
    expect(r.created).toEqual([])
  })

  it('creates one custom exercise for a new name, shown under its clean name', async () => {
    const r = await resolveNamedEdits('user_12345678', [
      { type: 'exercise.add', sessionId: 's1', exerciseName: '  Copenhagen   plank. ', sets: 3, repsMin: 20, repsMax: 30, restSeconds: 60 },
      { type: 'exercise.swap', sessionExerciseId: 'r2', exerciseName: 'Copenhagen Plank' },
    ])
    expect(r.created).toEqual(['custom_1'])
    expect(db.made[0]).toMatchObject({ slug: 'u-12345678-copenhagen-plank', name: 'Copenhagen plank · 5678', origin: 'claude', createdByUserId: 'user_12345678' })
    expect(r.edits[0]).toMatchObject({ type: 'exercise.add', exerciseId: 'custom_1', customName: 'Copenhagen plank' })
    expect(r.edits[1]).toMatchObject({ type: 'exercise.swap', exerciseId: 'custom_1' })
  })

  it('leaves edits with ids alone', async () => {
    const edits = [{ type: 'exercise.remove' as const, sessionExerciseId: 'r1' }]
    expect((await resolveNamedEdits('u', edits)).edits).toBe(edits)
  })

  it('tidies names', () => {
    expect(cleanExerciseName(' Pallof  press; ')).toBe('Pallof press')
  })
})
