export interface UserProfile {
  userId: string
  userName: string
  email: string
  detoxStartDate: string | null
  isAdmin?: boolean
  /** The account still has the password it was created with: the API only allows changing it. */
  mustChangePassword?: boolean
}

export interface DetoxSetup {
  detoxStartDate: string
}

export interface RegisterInput extends DetoxSetup {
  email: string
  userName: string
  password: string
}

export interface Journal {
  journalId: number
  date: string
  mood: number
  urgeLevel: number
  /** No longer shown; kept so editing an old entry doesn't wipe it. */
  pickups: number
  stressLevel: number | null
  dayReflection: string | null
  gratitude: string | null
  win: string | null
  improvement: string | null
  /**
   * How the four texts are written: 'plain' (the old text boxes) or 'md' (Markdown from the rich editor).
   * An entry stays 'plain' until its owner saves it again. Missing means 'plain'.
   */
  textFormat?: TextFormat
  /**
   * Goes up by one on the server each time the entry is saved. Sent back with an update, so that the server
   * can refuse it (409 "VersionConflict") when the entry was saved from another device meanwhile.
   * Missing from a server older than this.
   */
  version?: number
  userId: string
}

export type TextFormat = 'plain' | 'md'

export type JournalInput = Pick<
  Journal,
  'date' | 'mood' | 'urgeLevel' | 'stressLevel' | 'pickups' | 'dayReflection' | 'gratitude' | 'win' | 'improvement' | 'textFormat'
>

/** One tap of the "going to bed" button. */
export interface SleepLog {
  /** YYYY-MM-DD of the day that night closes (a 00:30 bedtime still belongs to the day before). */
  date: string
  /** "HH:mm" (24h), local time. */
  bedtime: string
}

/** One account as the admin list shows it. About the journal: a count and a date, never the text. */
export interface AdminUser {
  userId: string
  userName: string
  email: string
  emailConfirmed: boolean
  isAdmin: boolean
  /** ISO time (UTC); null on accounts older than this record. */
  createdAt: string | null
  lastActiveAt: string | null
  /** Set while an admin has locked the account. */
  disabledAt: string | null
  /** From when a locked account may be deleted (ISO, UTC); null while not locked. */
  deletableAt: string | null
  entryCount: number
  /** YYYY-MM-DD of the newest entry. */
  lastEntryDate: string | null
}

export interface AdminUserPage {
  items: AdminUser[]
  total: number
  page: number
  pageSize: number
}

export type AdminAction = 'LockUser' | 'UnlockUser' | 'SignOutUser' | 'DeleteUser' | 'SendPasswordReset' | 'ResendVerification'

/** One line of the admin log: who did what to whom, and when. Never anything a user wrote. */
export interface AdminAuditEntry {
  id: number
  at: string
  /** One of AdminAction; a newer server may send one this build does not know yet. */
  action: string
  actorEmail: string | null
  targetEmail: string | null
}

export interface AdminAuditPage {
  items: AdminAuditEntry[]
  total: number
  page: number
  pageSize: number
}

export interface Wrapped<T> {
  status: string
  message: string
  data: T
}

export interface AuthResult {
  token: string
  userId: string
}
