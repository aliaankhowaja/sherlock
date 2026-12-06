import { getInfo, readJson, type ImportRequest } from '../lib/api'

export class ImportError extends Error {
  lines: { line: number; message: string }[]
  constructor(message: string, lines: { line: number; message: string }[]) {
    super(message)
    this.lines = lines
  }
}

/** `POST /api/tests/import`. Same as `api.testsImport`, but keeps the line-numbered errors the server sends. */
export async function importTests(req: ImportRequest): Promise<{ added: number; total: number; path: string }> {
  const info = await getInfo()
  const res = await fetch('/api/tests/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Sherlock-Token': info.token ?? '' },
    body: JSON.stringify(req),
  })
  if (res.ok) return readJson(res)
  const data = await res.json().catch(() => null)
  throw new ImportError(typeof data?.error === 'string' ? data.error : `request failed: ${res.status}`, Array.isArray(data?.errors) ? data.errors : [])
}
