import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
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
import { FullPageSpinner } from '../components/Spinner'
import { useToast } from '../components/Toast'
import { normalizeVoiceText } from '../lib/voiceText'
import { normalizeDate, parseDate, toISODate } from '../lib/date'
import { errorText, useI18n, type TKey } from '../i18n'
import { findByDate } from '../lib/stats'
import type { TextField } from '../lib/entryText'
import type { Journal, JournalInput, TextFormat } from '../types'

// `maxLength` is what the API accepts for the stored Markdown (marks and escapes included).
const PROMPTS: { field: TextField; label: TKey; placeholder: TKey; maxLength: number }[] = [
  { field: 'dayReflection', label: 'editor.dayQ', placeholder: 'editor.dayPh', maxLength: 12000 },
  { field: 'gratitude', label: 'editor.gratitudeQ', placeholder: 'editor.gratitudePh', maxLength: 6000 },
  { field: 'win', label: 'editor.winQ', placeholder: 'editor.winPh', maxLength: 6000 },
  { field: 'improvement', label: 'editor.improveQ', placeholder: 'editor.improvePh', maxLength: 6000 },
]

/** Everything on the form except the four texts, which live in their editors until saving. */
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
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Only one field records at a time; the other mics are locked meanwhile.
  const [voiceField, setVoiceField] = useState<TextField | null>(null)

  useEffect(() => {
    if (!userId) return
    // Ignore answers that arrive after leaving the page (or switching to another entry).
    let cancelled = false
    setLoading(true)
    if (isNew) {
      // One reflection per day: if today's already exists, open it instead.
      journalsApi
        .list(userId)
        .then((list) => {
          if (cancelled) return
          const today = findByDate(list, toISODate())
          if (today) navigate(`/journal/${today.journalId}`, { replace: true })
          else setExisting(list)
        })
        .catch(() => {})
        .finally(() => {
          if (!cancelled) setLoading(false)
        })
      return () => {
        cancelled = true
      }
    }
    journalsApi
      .get(userId, Number(id))
      .then((j) => {
        if (cancelled) return
        setForm({
          date: normalizeDate(j.date) || toISODate(),
          mood: Math.min(5, Math.max(1, j.mood || 3)),
          urgeLevel: Math.min(10, Math.max(1, j.urgeLevel || 5)),
          stressLevel: j.stressLevel ? Math.min(10, Math.max(1, j.stressLevel)) : 5,
          pickups: j.pickups ?? 0,
        })
        // An entry from before the rich editor is plain text: the editors open it line by line,
        // and it only becomes Markdown when this form is saved.
        setLoaded({
          format: j.textFormat === 'md' ? 'md' : 'plain',
          dayReflection: j.dayReflection ?? '',
          gratitude: j.gratitude ?? '',
          win: j.win ?? '',
          improvement: j.improvement ?? '',
        })
      })
      .catch((e) => {
        if (!cancelled) setError(errorText(e, t))
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [id, isNew, userId, navigate])

  const set = <K extends keyof CheckIn>(k: K, v: CheckIn[K]) => setForm((f) => ({ ...f, [k]: v }))

  const editors = useRef<Partial<Record<TextField, RichEditorHandle | null>>>({})
  // The toolbar works on whichever text the cursor is (or last was) in.
  const [activeEditor, setActiveEditor] = useState<Editor | null>(null)
  const [typing, setTyping] = useState(false)
  const focusChange = useCallback((editor: Editor, focused: boolean) => {
    if (focused) setActiveEditor(editor)
    setTyping(focused)
  }, [])

  // Voice note: its lines go in as new paragraphs at the end of that text, for the user to review before
  // saving. While it is still being transcribed, the text so far is shown after what was in the box when it
  // started (`voiceBase`); the box is locked during that so nothing typed gets overwritten.
  const voiceBase = useRef<Partial<Record<TextField, JSONContent>>>({})
  const [streamingField, setStreamingField] = useState<TextField | null>(null)

  function partialVoice(field: TextField, soFar: string) {
    const editor = editors.current[field]
    if (!editor) return
    if (voiceBase.current[field] === undefined) {
      voiceBase.current[field] = editor.snapshot()
      setStreamingField(field)
    }
    editor.showAppended(voiceBase.current[field]!, normalizeVoiceText(soFar))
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
    editor.showAppended(base ?? editor.snapshot(), normalizeVoiceText(summary))
    toast(t('editor.voiceAdded'))
  }
  function abortVoice(field: TextField) {
    const base = endVoice(field)
    if (base !== undefined) editors.current[field]?.restore(base)
  }
  const clash = isNew ? findByDate(existing, form.date) : undefined

  async function save(e: FormEvent) {
    e.preventDefault()
    if (!userId || clash) return
    const texts = {} as Record<TextField, string>
    for (const { field, label, maxLength } of PROMPTS) {
      texts[field] = editors.current[field]?.markdown() ?? ''
      if (texts[field].length > maxLength) {
        setError(t('editor.tooLong', { field: t(label) }))
        return
      }
    }
    const input: JournalInput = { ...form, ...texts, textFormat: 'md' }
    setSaving(true)
    setError(null)
    try {
      if (isNew) await journalsApi.create(userId, input)
      else await journalsApi.update(userId, Number(id), input)
      toast(t(isNew ? 'editor.saved' : 'editor.updated'))
      navigate('/journal')
    } catch (err) {
      setError(errorText(err, t, 'editor.saveFailed'))
      setSaving(false)
    }
  }

  async function remove() {
    if (!userId) return
    setDeleting(true)
    try {
      await journalsApi.remove(userId, Number(id))
      toast(t('editor.deleted'))
      navigate('/journal')
    } catch (err) {
      setError(errorText(err, t, 'editor.deleteFailed'))
      setDeleting(false)
      setConfirm(false)
    }
  }

  if (loading) return <FullPageSpinner />
  const d = parseDate(form.date)

  return (
    <div className="page narrow">
      <button className="back" onClick={() => navigate(-1)}>
        <ArrowLeft size={16} /> {t('common.back')}
      </button>
      <header className="page-head">
        <div>
          <p className="eyebrow">{t(isNew ? 'editor.new' : 'editor.edit')}</p>
          <h1>{d ? fmt.long(d) : t('editor.fallbackTitle')}</h1>
        </div>
        {!isNew && (
          <Button variant="ghost" icon={<Trash2 size={16} />} onClick={() => setConfirm(true)} aria-label={t('editor.delete')} className="danger-text" />
        )}
      </header>

      <form onSubmit={save} className="editor">
        <section className="card editor-section">
          <h2 className="editor-title">{t('editor.checkIn')}</h2>
          <Field label={t('editor.date')} type="date" required max={toISODate()} value={form.date} onChange={(e) => set('date', e.target.value)} />
          {clash && (
            <p className="notice">
              {t('editor.clash')} <Link to={`/journal/${clash.journalId}`}>{t('editor.openIt')}</Link>
            </p>
          )}

          <div className="field">
            <label>{t('editor.moodQ')}</label>
            <MoodPicker value={form.mood} onChange={(n) => set('mood', n)} />
          </div>

          <div className="field">
            <label>{t('editor.urgeQ')}</label>
            <UrgeSlider value={form.urgeLevel} onChange={(n) => set('urgeLevel', n)} />
          </div>

          <div className="field">
            <label>{t('editor.stressQ')}</label>
            <StressSlider value={form.stressLevel ?? 5} onChange={(n) => set('stressLevel', n)} />
          </div>
        </section>

        <section className="card editor-section">
          <h2 className="editor-title">{t('editor.reflection')}</h2>
          <EditorToolbar editor={activeEditor} focused={typing} />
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

        <Alert>{error}</Alert>
        <div className="row end">
          <Button type="button" variant="secondary" onClick={() => navigate(-1)}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" loading={saving} disabled={!!clash || voiceField !== null || streamingField !== null}>
            {t(isNew ? 'editor.saveNew' : 'common.saveChanges')}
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
