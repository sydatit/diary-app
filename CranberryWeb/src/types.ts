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
  userId: string
}

export type JournalInput = Pick<
  Journal,
  'date' | 'mood' | 'urgeLevel' | 'stressLevel' | 'pickups' | 'dayReflection' | 'gratitude' | 'win' | 'improvement'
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

export interface Wrapped<T> {
  status: string
  message: string
  data: T
}

export interface AuthResult {
  token: string
  userId: string
}
