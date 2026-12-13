import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import Journal from './Journal'
import { journalsApi } from '../api/journals'
import { sleepApi } from '../api/sleep'
import { usersApi } from '../api/users'
import { renderApp, signedIn } from '../test/render'
import type { Journal as Entry } from '../types'

vi.mock('../api/journals', () => ({ journalsApi: { list: vi.fn() } }))
vi.mock('../api/sleep', () => ({ sleepApi: { list: vi.fn() } }))
vi.mock('../api/users', () => ({ usersApi: { profile: vi.fn() } }))

let nextId = 1
const entry = (date: string, over: Partial<Entry> = {}): Entry => ({
  journalId: nextId++,
  date,
  mood: 4,
  urgeLevel: 3,
  pickups: 0,
  stressLevel: 6,
  dayReflection: null,
  gratitude: null,
  win: null,
  improvement: null,
  userId: 'u1',
  ...over,
})

const show = async (entries: Entry[]) => {
  vi.mocked(journalsApi.list).mockResolvedValue(entries)
  renderApp(<Journal />)
  await screen.findByRole('heading', { name: 'Journal' })
}

describe('Journal list', () => {
  beforeEach(() => {
    vi.resetAllMocks()
    signedIn()
    vi.mocked(usersApi.profile).mockResolvedValue({ userId: 'u1', userName: 'An', email: 'an@example.com', detoxStartDate: '2026-11-01' })
    vi.mocked(sleepApi.list).mockResolvedValue([{ date: '2026-12-02', bedtime: '22:40' }])
  })

  it('an empty journal invites the first entry and has no search box', async () => {
    await show([])
    expect(screen.getByText('Your journal is empty')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Write your first reflection' })).toHaveAttribute('href', '/journal/new')
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('a single entry is listed without a search box', async () => {
    await show([entry('2026-12-02', { dayReflection: 'Đi bộ quanh hồ.' })])
    expect(screen.getByText('1 reflection')).toBeInTheDocument()
    expect(screen.getByText('Đi bộ quanh hồ.')).toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('a card shows the words of a Markdown entry, not its marks, and tags for the check-in', async () => {
    await show([
      entry('2026-12-02', { dayReflection: '## Một ngày **mưa**\n\n- [x] Dọn nhà\n- [ ] Nấu *món mới*', textFormat: 'md' }),
      entry('2026-12-01', { dayReflection: 'Ngày thường.', stressLevel: null }),
    ])
    const card = screen.getByRole('link', { name: /Một ngày mưa/ })
    expect(within(card).getByText('Một ngày mưa · Dọn nhà · Nấu món mới')).toBeInTheDocument()
    expect(card).not.toHaveTextContent(/[#*[\]]/)
    expect(within(card).getByText('Good')).toBeInTheDocument()
    expect(within(card).getByText('Urge 3')).toBeInTheDocument()
    expect(within(card).getByText('Stress 6')).toBeInTheDocument()
    expect(within(card).getByText('Bed 22:40')).toBeInTheDocument()
    // no stress recorded, no bedtime: no such tags
    const plain = screen.getByRole('link', { name: /Ngày thường/ })
    expect(plain).not.toHaveTextContent(/Stress|Bed/)
  })

  it('search finds words typed without tone marks, counts the matches and can be cleared', async () => {
    const user = userEvent.setup()
    await show([
      entry('2026-12-02', { dayReflection: 'Sáng đi bộ, không mang điện thoại.' }),
      entry('2026-12-01', { gratitude: 'Bữa cơm **tối**', textFormat: 'md' }),
      entry('2026-11-20', { dayReflection: 'Trời mưa.' }),
    ])
    const box = screen.getByRole('searchbox', { name: 'Search reflections…' })

    await user.type(box, 'dien thoai')
    expect(screen.getAllByRole('link', { name: /\d/ }).filter((a) => a.classList.contains('entry'))).toHaveLength(1)
    expect(screen.getByRole('status')).toHaveTextContent('1 reflection matches')
    expect(screen.getByText('Sáng đi bộ, không mang điện thoại.')).toBeInTheDocument()

    // Markdown marks are not part of the words
    await user.clear(box)
    await user.type(box, 'cơm tối')
    expect(document.querySelectorAll('.entry')).toHaveLength(1)

    // with tone marks, only that spelling
    await user.clear(box)
    await user.type(box, 'mứa')
    expect(screen.getByText('No reflections match “mứa”.')).toBeInTheDocument()

    await user.click(screen.getAllByRole('button', { name: 'Clear search' })[0])
    expect(box).toHaveValue('')
    expect(document.querySelectorAll('.entry')).toHaveLength(3)
  })
})
