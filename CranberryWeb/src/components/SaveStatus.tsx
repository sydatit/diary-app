import { Check, CloudAlert, CloudOff, CloudUpload } from 'lucide-react'
import { useI18n, type TFunc } from '../i18n'
import type { Fmt } from '../lib/date'
import type { SaveState } from '../lib/autosave'

/** What the autosave is doing, in words; null while there is nothing to say. */
export function saveStatusText(state: SaveState, t: TFunc, fmt: Fmt): string | null {
  switch (state.kind) {
    case 'idle':
      return null
    case 'saving':
      return t('editor.status.saving')
    case 'saved':
      return t('editor.status.saved', { time: fmt.time(new Date(state.at)) })
    case 'offline':
      return t('editor.status.offline')
    default:
      return t('editor.status.unsaved')
  }
}

const ICONS = { saving: CloudUpload, saved: Check, offline: CloudOff, clash: CloudAlert, error: CloudAlert, conflict: CloudAlert }

/**
 * The quiet line that replaces the Save button: "Saving…", "Saved at 14:05", "Not saved — …".
 * `compact` is the icon alone (on the toolbar, which stays in view while writing), with the words as its title.
 */
export function SaveStatus({ state, compact = false }: { state: SaveState; compact?: boolean }) {
  const { t, fmt } = useI18n()
  const text = saveStatusText(state, t, fmt)
  if (state.kind === 'idle' || !text) return null
  const Icon = ICONS[state.kind]
  if (compact) {
    return (
      <span className={`save-status is-compact is-${state.kind}`} title={text} aria-hidden="true">
        <Icon size={16} />
      </span>
    )
  }
  return (
    <span className={`save-status is-${state.kind}`} data-testid="save-status">
      <Icon size={13} aria-hidden="true" />
      {text}
    </span>
  )
}
