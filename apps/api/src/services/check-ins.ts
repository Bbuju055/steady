import { z } from 'zod'
import { prisma } from '../db/client'
import { userId } from './plan-library'
import { ServiceError } from './tool-core'

/**
 * Weekly check-ins: body weight, a note, and up to three private progress photos. The phone
 * uploads photos to Supabase Storage itself (bucket "checkins", in a folder named after the
 * person's auth id, which storage policies enforce); this keeps only their paths.
 */

const MAX_PHOTOS = 3

export const checkInInput = z
  .object({
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date must be YYYY-MM-DD'),
    bodyWeightKg: z.number().min(20).max(400).nullable().optional(),
    note: z.string().trim().max(1000).nullable().optional(),
    photoPaths: z.array(z.string().min(1).max(300)).max(MAX_PHOTOS).default([]),
  })
  .strict()

export type CheckInInput = z.infer<typeof checkInInput>

const select = { id: true, date: true, bodyWeightKg: true, note: true, photoPaths: true, createdAt: true } as const

export async function listCheckIns(authId: string | null | undefined) {
  const owner = await userId(authId)
  return prisma.checkIn.findMany({ where: { userId: owner }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 200, select })
}

export async function createCheckIn(authId: string | null | undefined, input: CheckInInput) {
  const owner = await userId(authId)
  // Photos can only point into the person's own storage folder.
  const foreign = input.photoPaths.find((p) => !p.startsWith(`${authId}/`) || p.includes('..'))
  if (foreign) throw new ServiceError('VALIDATION_FAILED', 'A photo is not in your folder.', 400, { field: 'photoPaths' })
  const note = input.note?.trim() || null
  if (input.bodyWeightKg == null && !note && input.photoPaths.length === 0) {
    throw new ServiceError('VALIDATION_FAILED', 'Add your weight, a photo or a note.', 400)
  }
  return prisma.checkIn.create({
    data: { userId: owner, date: new Date(`${input.date}T00:00:00.000Z`), bodyWeightKg: input.bodyWeightKg ?? null, note, photoPaths: input.photoPaths },
    select,
  })
}

/** Deletes a check-in and returns its photo paths so the phone can remove the files. */
export async function deleteCheckIn(authId: string | null | undefined, id: string) {
  const owner = await userId(authId)
  const found = await prisma.checkIn.findFirst({ where: { id, userId: owner }, select: { id: true, photoPaths: true } })
  if (!found) throw new ServiceError('NOT_FOUND', 'Check-in not found.', 404)
  await prisma.checkIn.delete({ where: { id: found.id } })
  return { deleted: true, photoPaths: found.photoPaths }
}
