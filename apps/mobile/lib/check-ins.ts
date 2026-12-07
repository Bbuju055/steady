import { DEMO } from './demo'
import { supabase } from './supabase'

/**
 * Check-in photos live in the private "checkins" bucket, in a folder named after the person's
 * auth id (the storage policies only allow that folder). In demo mode they stay on the phone.
 */

const BUCKET = 'checkins'

async function folder(): Promise<string> {
  const { data, error } = await supabase.auth.getSession()
  if (error) throw error
  const id = data.session?.user.id
  if (!id) throw new Error('Sign in to save photos.')
  return id
}

/** Uploads picked photos and returns their storage paths (or local addresses in the demo). */
export async function uploadPhotos(uris: string[]): Promise<string[]> {
  if (DEMO || uris.length === 0) return uris
  const owner = await folder()
  const batch = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const paths: string[] = []
  try {
    for (const [i, uri] of uris.entries()) {
      const body = await (await fetch(uri)).arrayBuffer()
      const path = `${owner}/${batch}/${i + 1}.jpg`
      const { error } = await supabase.storage.from(BUCKET).upload(path, body, { contentType: 'image/jpeg', upsert: false })
      if (error) throw error
      paths.push(path)
    }
    return paths
  } catch (error) {
    // Don't leave half a check-in's photos behind.
    if (paths.length) await supabase.storage.from(BUCKET).remove(paths)
    throw error
  }
}

/** Short-lived links to show private photos. */
export async function photoUrls(paths: string[]): Promise<Record<string, string>> {
  if (DEMO || paths.length === 0) return Object.fromEntries(paths.map((p) => [p, p]))
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(paths, 60 * 60)
  if (error) throw error
  return Object.fromEntries(data.filter((d) => d.signedUrl && d.path).map((d) => [d.path!, d.signedUrl]))
}

export async function removePhotos(paths: string[]): Promise<void> {
  if (DEMO || paths.length === 0) return
  const { error } = await supabase.storage.from(BUCKET).remove(paths)
  if (error) throw error
}

/**
 * Removes every file in the person's photo folder, including any left behind by a check-in
 * that never saved. Used before deleting the account, while the person is still signed in.
 */
export async function removeAllPhotos(): Promise<void> {
  if (DEMO) return
  const owner = await folder()
  const bucket = supabase.storage.from(BUCKET)
  const paths: string[] = []
  const walk = async (dir: string) => {
    for (let offset = 0; ; offset += 100) {
      const { data, error } = await bucket.list(dir, { limit: 100, offset })
      if (error) throw error
      for (const item of data) {
        // Folders come back without an id.
        if (item.id) paths.push(`${dir}/${item.name}`)
        else await walk(`${dir}/${item.name}`)
      }
      if (data.length < 100) return
    }
  }
  await walk(owner)
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await bucket.remove(paths.slice(i, i + 100))
    if (error) throw error
  }
}
