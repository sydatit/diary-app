import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Editor, JSONContent } from '@tiptap/core'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Trash2 } from 'lucide-react'
import { useAuth } from '../auth/AuthContext'
import { journalsApi } from '../api/journals'
import { Button } from '../components/Button'
import { Field } from '../components/Field'
import { StressSlider, UrgeSlider } from '../components/UrgeSlider'
import { MoodPicker } from '../components/MoodPicker'
import { RichEditor, type RichEditorHandle } from '../editor/RichEditor'
import { EditorToolbar } from '../editor/EditorToolbar'
import { VoiceRecorder } from '../components/VoiceRecorder'
import { Modal } from '../components/Modal'
import { Alert } from '../components/Alert'
import { SaveStatus } from '../components/SaveStatus'
import { FullPageSpinner } from '../components/Spinner'
import { useToast } from '../components/Toast'
import { normalizeVoiceText } from '../lib/voiceText'
import { normalizeDate, parseDate, toISODate } from '../lib/date'
import { errorText, useI18n, type TKey } from '../i18n'
import { findByDate } from '../lib/stats'
import { Autosaver, type SaveState } from '../lib/autosave'
import { drafts, fingerprint } from '../lib/drafts'
import { plainText, type TextField } from '../lib/entryText'
import type { Journal, JournalInput, TextFormat } from '../types'

// `maxLength` is what the API accepts for the stored Markdown (marks and escapes included).
const PROMPTS: { field: TextField; label: TKey; placeholder: TKey; maxLength: number }[] = [
  { field: 'dayReflection', label: 'editor.dayQ', placeholder: 'editor.dayPh', maxLength: 12000 },
  { field: 'gratitude', label: 'editor.gratitudeQ', placeholder: 'editor.gratitudePh', maxLength: 6000 },
  { field: 'win', label: 'editor.winQ', placeholder: 'editor.winPh', maxLength: 6000 },
  { field: 'improvement', label: 'editor.improveQ', placeholder: 'editor.improvePh', maxLength: 6000 },
]

/** Everything on the form except the four texts, which live in their editors. */
type CheckIn = Omit<JournalInput, TextField | 'textFormat'>
/** The texts as loaded, and how they are written: what each editor opens with. */
type Loaded = { format: TextFormat } & Record<TextField, string>

const NO_TEXT: Loaded = { format: 'md', dayReflection: '', gratitude: '', win: '', improvement: '' }

const EMPTY: CheckIn = {
  date: toISODate(),
  mood: 3,
  urgeLevel: 5,
  stressLevel: 5,
  pickups: 0,
}

/** How long the typing is left alone before the texts are read out of the editors (and kept on this device). */
const CAPTURE_MS = 300
/** Leaving by "Done" or "Back" waits this long at most for the last save to land. */
const LEAVE_WAIT_MS = 2500

export default function EntryEditor() {
  const { id } = useParams()
  const isNew = !id
  const { userId } = useAuth()
  const navigate = useNavigate()
  const toast = useToast()
  const { t, fmt } = useI18n()
  const [form, setForm] = useState<CheckIn>({ ...EMPTY, date: toISODate() })
  const [loaded, setLoaded] = useState<Loaded>(NO_TEXT)
  const [existing, setExisting] = useState<Journal[]>([])
  // Which entry the form on screen belongs to. Until it is the one in the address, nothing is shown or saved.
  // `reloads` goes up when the form has to be read from the server afresh (the server's version was kept in a conflict).
  const [reloads, setReloads] = useState(0)
  const route = `${userId}/${id ?? 'new'}/${reloads}`
  const [ready, setReady] = useState<string | null>(null)
  const loading = ready !== route
  // An existing entry that could not be read: no form, or saving would write an empty one over it.
  const [unavailable, setUnavailable] = useState(false)
  // The entry on the server: the one in the address, or the one the first save of a new entry created.
  const [entryId, setEntryId] = useState<number | null>(null)
  const [status, setStatus] = useState<SaveState>({ kind: 'idle' })
  const [leaving, setLeaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Only one field records at a time; the other mics are locked meanwhile.
  const [voiceField, setVoiceField] = useState<TextField | null>(null)

  // What the autosave reads. Refs, because it reads them from timers and from events, between renders.
  const formRef = useRef(form)
  formRef.current = form
  const loadedRef = useRef(loaded)
  loadedRef.current = loaded
  const existingRef = useRef(existing)
  existingRef.current = existing
  const saver = useRef<Autosaver | null>(null)
  /** The form came from a draft kept on this device: it goes to the server as soon as the page is up. */
  const restored = useRef(false)
  /**
   * The server's entry this writing started from: its version, and its fingerprint (with what was sent since
   * without an answer). The version goes with every save, so the server can refuse one that would write over
   * what another device saved meanwhile.
   */
  const startedFrom = useRef<{ base?: string; sent?: string[]; version?: number }>({})
  /** A text was really changed. Until then an entry stored as plain text is sent back as it was, never as Markdown. */
  const textDirty = useRef(false)
  /** Mood, urge or stress was set by hand: a new entry with only that is worth creating. */
  const checkedIn = useRef(false)
  const formTouched = useRef(false)
  /** The editors are being changed by the page itself (a voice note streaming in, or taken back). */
  const muted = useRef(false)
  /** The entry is being deleted: nothing more is read or sent. */
  const gone = useRef(false)
  const captureTimer = useRef<number | undefined>(undefined)

  const open = useCallback((from: JournalInput | Journal) => {
    setForm({
      date: normalizeDate(from.date) || toISODate(),
      mood: Math.min(5, Math.max(1, from.mood || 3)),
      urgeLevel: Math.min(10, Math.max(1, from.urgeLevel || 5)),
      stressLevel: from.stressLevel ? Math.min(10, Math.max(1, from.stressLevel)) : 5,
      pickups: from.pickups ?? 0,
    })
    // An entry from before the rich editor is plain text: the editors open it line by line,
    // and it only becomes Markdown when one of its texts is changed.
    setLoaded({
      format: from.textFormat === 'md' ? 'md' : 'plain',
      dayReflection: from.dayReflection ?? '',
      gratitude: from.gratitude ?? '',
      win: from.win ?? '',
      improvement: from.improvement ?? '',
    })
  }, [])

  useEffect(() => {
    if (!userId) return
    // Ignore answers that arrive after leaving the page (or switching to another entry).
    let cancelled = false
    const show = () => {
      if (!cancelled) setReady(route)
    }
    restored.current = false
    textDirty.current = false
    checkedIn.current = false
    formTouched.current = false
    gone.current = false
    setUnavailable(false)
    setError(null)
    setStatus({ kind: 'idle' })
    setEntryId(isNew ? null : Number(id))
    setExisting([])

    // What was written here and never reached the server comes first: it is newer than the server's copy.
    // Read before asking the server anything, so that a save still under way cannot slip in between.
    const draft = drafts.get(userId, isNew ? 'new' : Number(id))
    startedFrom.current = {}
    if (draft) {
      open(draft.input)
      restored.current = true
      checkedIn.current = true
      startedFrom.current = { base: draft.base, sent: draft.sent, version: draft.version }
    } else if (isNew) {
      setForm({ ...EMPTY, date: toISODate() })
      setLoaded(NO_TEXT)
    }

    if (isNew) {
      journalsApi
        .list(userId)
        .then((list) => {
          if (cancelled) return
          if (draft) {
            // A create request that got no answer may have made the entry all the same: carry on in that one.
            // Only if that entry holds what the request carried; otherwise it is someone else's writing on
            // the same date, and the draft stays a new entry (shown with the notice that the date is taken).
            const twin = draft.tried ? findByDate(list, draft.tried) : undefined
            if (twin && fingerprint(twin) === draft.base) {
              drafts.put(userId, twin.journalId, { input: draft.input, at: draft.at, base: draft.base, version: twin.version })
              drafts.remove(userId, 'new')
              navigate(`/journal/${twin.journalId}`, { replace: true })
              return
            }
            if (twin) drafts.put(userId, 'new', { input: draft.input, at: draft.at })
          } else {
            // One reflection per day: if today's already exists, open it instead.
            const today = findByDate(list, toISODate())
            if (today) {
              navigate(`/journal/${today.journalId}`, { replace: true })
              return
            }
          }
          setExisting(list)
          show()
        })
        .catch(show)
      return () => {
        cancelled = true
      }
    }
    if (draft) {
      // The draft is the whole entry: no need to wait for the server, which may be out of reach.
      show()
      return
    }
    journalsApi
      .get(userId, Number(id))
      .then((j) => {
        if (cancelled) return
        open(j)
        startedFrom.current = { base: fingerprint(j), version: j.version }
      })
      .catch((e) => {
        if (cancelled) return
        setError(errorText(e, t))
        setUnavailable(true)
      })
      .finally(show)
    return () => {
      cancelled = true
    }
  }, [id, isNew, userId, navigate, route, open])

  const editors = useRef<Partial<Record<TextField, RichEditorHandle | null>>>({})
  // The toolbar works on whichever text the cursor is (or last was) in.
  const [activeEditor, setActiveEditor] = useState<Editor | null>(null)
  const [typing, setTyping] = useState(false)
  const focusChange = useCallback((editor: Editor, focused: boolean) => {
    if (focused) setActiveEditor(editor)
    setTyping(focused)
  }, [])

  // Voice note: its lines go in as new paragraphs at the end of that text. While it is still being
  // transcribed, the text so far is shown after what was in the box when it started (`voiceBase`); the box
  // is locked during that so nothing typed gets overwritten, and nothing is saved until it is all there.
  const voiceBase = useRef<Partial<Record<TextField, JSONContent>>>({})
  const [streamingField, setStreamingField] = useState<TextField | null>(null)

  // ---------- Autosave ----------

  /** The whole form as it would be stored; null while an editor is not there to be read. */
  function read(): JournalInput | null {
    const from = loadedRef.current
    const keepPlain = from.format === 'plain' && !textDirty.current
    const texts = {} as Record<TextField, string>
    for (const { field } of PROMPTS) {
      const editor = editors.current[field]
      if (keepPlain) texts[field] = from[field]
      else if (editor) texts[field] = editor.markdown()
      else return null
    }
    return { ...formRef.current, ...texts, textFormat: keepPlain ? 'plain' : 'md' }
  }

  /** Hand the form to the autosave: kept on this device at once, sent after a pause or, with `now`, right away. */
  function capture(now = false) {
    window.clearTimeout(captureTimer.current)
    captureTimer.current = undefined
    const s = saver.current
    // Not in the middle of a voice note: half a transcript is not what the user said.
    if (!s || gone.current || Object.keys(voiceBase.current).length) return
    const input = read()
    if (!input) return
    // A new entry is created once there is something in it: a text, or a check-in set by hand.
    const empty = s.id === null && !checkedIn.current && PROMPTS.every(({ field }) => !input[field]?.trim())
    s.set(empty ? null : input, now)
  }
  // Timers, listeners and effects below call the latest `capture`, which only reads refs.
  const captureRef = useRef(capture)
  captureRef.current = capture

  /** A text changed. Reading four editors on every key would make typing heavy, so it is done a moment later. */
  const textChanged = useCallback(() => {
    if (muted.current) return
    textDirty.current = true
    if (captureTimer.current === undefined) captureTimer.current = window.setTimeout(() => captureRef.current(), CAPTURE_MS)
  }, [])

  function quietly(change: () => void) {
    muted.current = true
    try {
      change()
    } finally {
      muted.current = false
    }
  }

  const tRef = useRef(t)
  tRef.current = t
  useEffect(() => {
    if (loading || unavailable || !userId) return
    const s = new Autosaver({
      userId,
      id: isNew ? null : Number(id),
      // What the server has is what the form shows, unless the form came from a draft.
      acked: !isNew && !restored.current ? read() : null,
      // The version the writing started from goes with every save: the server refuses it (and the saver
      // reports a conflict) if the entry was saved from another device meanwhile. A draft from before versions
      // existed has none: for that one the saver reads the server's entry first and compares (`verify`).
      ...startedFrom.current,
      verify: !isNew && restored.current,
      check: (input) => {
        const long = PROMPTS.find(({ field, maxLength }) => (input[field]?.length ?? 0) > maxLength)
        return long ? new Error(tRef.current('editor.tooLong', { field: tRef.current(long.label) })) : null
      },
      taken: (date) => !!findByDate(existingRef.current, date),
      onState: setStatus,
      onCreated: setEntryId,
      // Written on another device since this page was opened: show which entry has the date.
      onClash: () => void journalsApi.list(userId).then(setExisting, () => {}),
    })
    saver.current = s
    if (restored.current) {
      captureRef.current(true)
      toast(tRef.current('editor.restored'))
    }
    return () => {
      saver.current = null
      // Carries on in the background: what was just written is sent, and retried while there is no network.
      s.release()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, unavailable, userId, id, isNew])

  // Leaving the page (any way: a link, the tab bar, Back): read the editors one last time while they are
  // still there. A layout effect, because by the time ordinary effects are cleaned up the editors are gone.
  useLayoutEffect(
    () => () => {
      captureRef.current(true)
    },
    [route],
  )

  // The app is put in the background or closed: save now, with a request that outlives the page.
  useEffect(() => {
    const away = () => {
      if (document.visibilityState !== 'hidden') return
      captureRef.current(true)
      void saver.current?.flush(true)
    }
    const closing = () => {
      captureRef.current(true)
      void saver.current?.flush(true)
    }
    document.addEventListener('visibilitychange', away)
    window.addEventListener('pagehide', closing)
    return () => {
      document.removeEventListener('visibilitychange', away)
      window.removeEventListener('pagehide', closing)
    }
  }, [])

  // The check-in (and the date) is saved as soon as it is changed.
  const set = <K extends keyof CheckIn>(k: K, v: CheckIn[K]) => {
    formTouched.current = true
    if (k !== 'date') checkedIn.current = true
    setForm((f) => ({ ...f, [k]: v }))
  }
  useEffect(() => {
    if (formTouched.current) captureRef.current(true)
  }, [form])

  function partialVoice(field: TextField, soFar: string) {
    const editor = editors.current[field]
    if (!editor) return
    if (voiceBase.current[field] === undefined) {
      // Whatever was typed up to here is saved; the transcript joins it when it is complete.
      capture(true)
      voiceBase.current[field] = editor.snapshot()
      setStreamingField(field)
    }
    quietly(() => editor.showAppended(voiceBase.current[field]!, normalizeVoiceText(soFar)))
  }
  function endVoice(field: TextField) {
    const base = voiceBase.current[field]
    delete voiceBase.current[field]
    setStreamingField((cur) => (cur === field ? null : cur))
    return base
  }
  function addVoice(field: TextField, summary: string) {
    const editor = editors.current[field]
    const base = endVoice(field)
    if (!editor) return
    quietly(() => editor.showAppended(base ?? editor.snapshot(), normalizeVoiceText(summary)))
    textDirty.current = true
    capture(true)
    toast(t('editor.voiceAdded'))
  }
  function abortVoice(field: TextField) {
    const base = endVoice(field)
    if (base !== undefined) quietly(() => editors.current[field]?.restore(base))
    // What was typed in the other texts meanwhile was waiting for this.
    capture(true)
  }
  const clash = entryId === null ? findByDate(existing, form.date) : undefined

  /**
   * "Done" and "Back": the last words are sent first, so the page that follows shows them. Without a
   * connection they leave all the same (the text is kept here and sent later). But "Done" stays when the
   * entry was refused (a text too long, a date that is taken): that needs the writer, and says why.
   */
  async function leave(to: string | -1) {
    if (leaving) return
    setLeaving(true)
    capture(true)
    const s = saver.current
    await Promise.race([s?.flush(), new Promise((r) => window.setTimeout(r, LEAVE_WAIT_MS))])
    if (to !== -1 && (s?.state.kind === 'error' || s?.state.kind === 'clash' || s?.state.kind === 'conflict')) {
      setLeaving(false)
      return
    }
    if (to === -1) navigate(-1)
    else navigate(to)
  }

  /** The entry was changed on another device: the user says which version stays. */
  function keepServerVersion() {
    // Forgets what was written here, then reads the entry from the server again.
    saver.current?.resolve('server')
    setReloads((n) => n + 1)
  }
  function keepLocalVersion() {
    saver.current?.resolve('local')
  }

  async function remove() {
    if (!userId) return
    const s = saver.current
    setDeleting(true)
    // From here on nothing is read or sent: a save that arrived after the delete would bring the entry back.
    gone.current = true
    window.clearTimeout(captureTimer.current)
    captureTimer.current = undefined
    await s?.hold()
    try {
      const target = s?.id ?? entryId
      if (target !== null) await journalsApi.remove(userId, target)
      s?.discard()
      toast(t('editor.deleted'))
      navigate('/journal')
    } catch (err) {
      gone.current = false
      s?.resume()
      setError(errorText(err, t, 'editor.deleteFailed'))
      setDeleting(false)
      setConfirm(false)
    }
  }

  if (loading) return <FullPageSpinner />
  if (unavailable) {
    return (
      <div className="page narrow editor-page">
        <button className="back" onClick={() => navigate(-1)}>
          <ArrowLeft size={16} /> {t('common.back')}
        </button>
        <Alert>{error ?? t('editor.unavailable')}</Alert>
      </div>
    )
  }
  const d = parseDate(form.date)
  const saveError = status.kind === 'error' ? errorText(status.error, t, 'editor.saveFailed') : status.kind === 'clash' ? t('editor.clash') : null
  const recording = voiceField !== null || streamingField !== null

  return (
    <div className="page narrow editor-page">
      <button className="back" onClick={() => leave(-1)}>
        <ArrowLeft size={16} /> {t('common.back')}
      </button>
      <header className="page-head">
        <div>
          <p className="eyebrow">
            {t(isNew ? 'editor.new' : 'editor.edit')}
            <SaveStatus state={status} />
          </p>
          <h1>{d ? fmt.long(d) : t('editor.fallbackTitle')}</h1>
        </div>
        {entryId !== null && (
          <Button variant="ghost" icon={<Trash2 size={16} />} onClick={() => setConfirm(true)} aria-label={t('editor.delete')} className="danger-text" />
        )}
      </header>

      <form onSubmit={(e) => e.preventDefault()} className="editor">
        {/* The day's numbers, as a thin strip above the writing. */}
        <section className="checkin" aria-label={t('editor.checkIn')}>
          <Field className="checkin-item checkin-date" label={t('editor.date')} type="date" required max={toISODate()} value={form.date} onChange={(e) => set('date', e.target.value)} />
          <MoodPicker value={form.mood} onChange={(n) => set('mood', n)} />
          <UrgeSlider value={form.urgeLevel} onChange={(n) => set('urgeLevel', n)} />
          <StressSlider value={form.stressLevel ?? 5} onChange={(n) => set('stressLevel', n)} />
          {clash && (
            <p className="notice">
              {t('editor.clash')} <Link to={`/journal/${clash.journalId}`}>{t('editor.openIt')}</Link>
            </p>
          )}
        </section>

        {status.kind === 'conflict' && (
          <section className="conflict" role="alert">
            <p className="conflict-title">{t('editor.conflict.title')}</p>
            <p>{t('editor.conflict.text')}</p>
            <details>
              <summary>{t('editor.conflict.peek')}</summary>
              <div className="conflict-theirs">
                {PROMPTS.map(({ field }) => plainText(status.server, field))
                  .filter(Boolean)
                  .join('\n\n') || t('editor.conflict.empty')}
              </div>
            </details>
            <div className="row">
              <Button type="button" variant="secondary" onClick={keepServerVersion}>
                {t('editor.conflict.keepServer')}
              </Button>
              <Button type="button" onClick={keepLocalVersion}>
                {t('editor.conflict.keepLocal')}
              </Button>
            </div>
          </section>
        )}

        {/* One sheet of paper: the four questions are its headings, each with its own text under it. */}
        <section className="sheet">
          <EditorToolbar editor={activeEditor} focused={typing} trailing={status.kind === 'idle' ? undefined : <SaveStatus state={status} compact />} />
          {PROMPTS.map(({ field, label, placeholder }) => (
            <RichEditor
              key={field}
              ref={(handle) => {
                editors.current[field] = handle
              }}
              label={t(label)}
              placeholder={t(placeholder)}
              initial={loaded[field]}
              initialFormat={loaded.format}
              readOnly={streamingField === field}
              onFocusChange={focusChange}
              onChange={textChanged}
              addon={
                <VoiceRecorder
                  disabled={voiceField !== null && voiceField !== field}
                  onBusyChange={(busy) => setVoiceField((cur) => (busy ? field : cur === field ? null : cur))}
                  onPartial={(text) => partialVoice(field, text)}
                  onSummary={(text) => addVoice(field, text)}
                  onAbort={() => abortVoice(field)}
                />
              }
            />
          ))}
        </section>

        <Alert>{error ?? saveError}</Alert>
        {/* No Save button: the entry saves itself. "Done" only leaves, once the last words are on their way. */}
        <div className="row editor-actions">
          <span className="autosave-note">{t('editor.autosaveNote')}</span>
          <Button type="button" loading={leaving} disabled={recording} onClick={() => leave('/journal')}>
            {t('editor.done')}
          </Button>
        </div>
      </form>

      <Modal
        open={confirm}
        title={t('editor.confirmTitle')}
        onClose={() => setConfirm(false)}
        actions={
          <>
            <Button variant="secondary" onClick={() => setConfirm(false)}>
              {t('common.cancel')}
            </Button>
            <Button variant="danger" loading={deleting} onClick={remove}>
              {t('common.delete')}
            </Button>
          </>
        }
      >
        <p className="muted">{t('editor.confirmText')}</p>
      </Modal>
    </div>
  )
}
