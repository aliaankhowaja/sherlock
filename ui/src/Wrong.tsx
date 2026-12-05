import { useState } from 'react'
import { errorText, useJson, type Info } from './api'
import { markWrong } from './jobs'

/** The "This answer is wrong" button on a passed or marked run: says this answer is wrong (and what it should have been) by writing intake. */
export default function Wrong({ failed, onMarked }: { failed: string; onMarked: () => void }) {
  const info = useJson<Info>('/api/info')
  const [open, setOpen] = useState(false)
  const [expected, setExpected] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  if (!info.data?.run?.enabled) return null
  const send = () =>
    markWrong(info.data!, failed, expected.trim())
      .then(() => {
        setMsg({ ok: true, text: 'Recorded: this run is marked wrong.' })
        onMarked()
      })
      .catch((e) => setMsg({ ok: false, text: errorText(e) }))
  return (
    <span className="wrong">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>This answer is wrong</button>
      {open && (
        <>
          <input aria-label="What the answer should have been" placeholder="What it should have said (optional)" value={expected} onChange={(e) => setExpected(e.target.value)} />
          <button type="button" className="btn-primary" onClick={send}>Mark as wrong</button>
        </>
      )}
      {msg && <span role="status" className={msg.ok ? 'muted' : 'error-line'}>{msg.text}</span>}
    </span>
  )
}
