// Screenshots of every main screen, for checking a visual change before and after.
// Run by hand; CI does not run it.
//
//   npm run build
//   npm run screenshots -- out/before          # 375 and 1280 px, light and dark
//   npm run screenshots -- out/before today journal   # only the screens whose name has one of these words
//   ...change something, npm run build...
//   npm run screenshots -- out/after
//   npm run screenshots -- --compare out/before out/after
//   npm run screenshots -- --audit             # no pictures: checks every screen, see "Audit" below
//   npm run screenshots -- --csp http://127.0.0.1:8088   # no pictures: see "Content-Security-Policy" below
//
// It serves `dist/` itself and answers every /api call from the fixtures below, with the clock
// fixed, so it needs no backend and two runs of the same build give the same pictures.
//
// Chrome: set CHROME_PATH to a Chrome / chrome-headless-shell binary, or install the one
// playwright-core expects with `npx playwright-core install chromium-headless-shell`.

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright-core'
import { preview } from 'vite'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = 4317
const NOW = new Date('2026-12-13T09:30:00+07:00')
const TIME_ZONE = 'Asia/Ho_Chi_Minh'
const VIEWPORTS = [
  { width: 375, height: 812, mobile: true },
  { width: 1280, height: 800, mobile: false },
]
const THEMES = ['light', 'dark']

// Text has to be drawn the same way on every run, or identical pages give different pixels.
const launch = () =>
  chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--font-render-hinting=none', '--disable-lcd-text', '--disable-font-subpixel-positioning', '--disable-skia-runtime-opts'],
  })

// ---------- Fixtures ----------

const USER_ID = 'user-1'
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
// Never checked by anything here: the app only reads `exp` from it.
const TOKEN = `${b64({ alg: 'none' })}.${b64({ userId: USER_ID, userName: 'Minh', exp: 4102444800 })}.x`

const day = (ago) => {
  const d = new Date(NOW.getTime() + 7 * 3600_000 - ago * 86400_000)
  return d.toISOString().slice(0, 10)
}

const TEXTS = [
  ['Sáng dậy sớm đi bộ quanh hồ, không mang điện thoại. Trời se lạnh, đầu óc nhẹ hẳn.\nChiều họp hơi căng nhưng vẫn giữ được bình tĩnh.', 'Bữa cơm tối cả nhà đủ mặt.\nCuộc gọi của mẹ.', 'Không lướt mạng trong giờ làm.', 'Ngủ trước 23 giờ.'],
  ['Một ngày bình thường. Đọc được 30 trang sách trên xe buýt thay vì xem điện thoại.', 'Ly cà phê buổi sáng.', 'Viết xong bản nháp báo cáo.', 'Bớt xem tin tức buổi tối.'],
  ['Hơi mệt, buổi tối cầm điện thoại nhiều hơn dự định.\n- Xem video gần một tiếng\n- Trả lời tin nhắn công việc muộn', 'Bạn cũ nhắn hỏi thăm.', 'Vẫn viết nhật ký dù mệt.', 'Để điện thoại ngoài phòng ngủ.'],
  ['Cuối tuần về quê. Ra vườn với ba, hái cam, nghe ba kể chuyện ngày xưa.', 'Ba mẹ còn khoẻ.', 'Cả ngày gần như không đụng tới máy.', ''],
  ['Trời mưa, ở nhà dọn dẹp và nấu ăn. Thấy yên.', 'Căn bếp ấm.', 'Nấu món mới.', 'Tập thể dục đều hơn.'],
  ['Deadline dồn dập, căng thẳng. Cần nghỉ ngơi nhiều hơn.', 'Đồng nghiệp giúp đỡ.', 'Hoàn thành đúng hạn.', 'Thở sâu khi thấy căng.'],
  ['Đi cà phê với Lan, nói chuyện hai tiếng không ai nhìn điện thoại.', 'Tình bạn lâu năm.', 'Chủ động rủ bạn.', ''],
  ['Bắt đầu tháng mới. Đặt mục tiêu nhỏ: mỗi tối viết vài dòng.', 'Sức khoẻ.', 'Bắt đầu.', 'Kiên trì.'],
]
// [days ago, mood, urge, stress]
const DAYS = [[0, 4, 3, 4], [1, 3, 4, 5], [2, 2, 8, 7], [3, 5, 2, 2], [5, 4, 3, 3], [6, 2, 7, 9], [9, 5, 2, 3], [20, 3, 5, 5], [24, 4, 4, null], [33, 3, 6, 6]]

const JOURNALS = DAYS.map(([ago, mood, urgeLevel, stressLevel], i) => {
  const [dayReflection, gratitude, win, improvement] = TEXTS[i % TEXTS.length]
  return { journalId: 100 - i, date: day(ago), mood, urgeLevel, stressLevel, pickups: 0, dayReflection, gratitude, win, improvement, userId: USER_ID }
})
// One entry saved by the rich editor: its card must show the words, not the Markdown marks.
Object.assign(JOURNALS[4], {
  textFormat: 'md',
  dayReflection: '## Một ngày **mưa**\n\n- [x] Dọn dẹp nhà cửa\n- [ ] Nấu *món mới*\n\n> Thấy yên.',
})
const SLEEP = ['22:40', '23:10', '00:20', '22:15', '23:30', '01:05', '22:50'].map((bedtime, i) => ({ date: day(i + 1), bedtime }))
const PROFILE = { userId: USER_ID, userName: 'Minh', email: 'minh@example.com', detoxStartDate: day(40), baselinePickups: 90, dailyPickupGoal: 40 }

// What the account holds. A screen picks one with `data`; the default is the account with history.
const ACCOUNTS = {
  full: { profile: PROFILE, journals: JOURNALS, sleep: SLEEP },
  // signed up today, nothing written
  fresh: { profile: { ...PROFILE, detoxStartDate: day(0) }, journals: [], sleep: [] },
  // the first entry, written today
  one: { profile: { ...PROFILE, detoxStartDate: day(0) }, journals: JOURNALS.slice(0, 1), sleep: [] },
  admin: { profile: { ...PROFILE, isAdmin: true }, journals: JOURNALS, sleep: SLEEP },
  // created by the server with a first password: has to change it before anything else
  mustChange: { profile: { ...PROFILE, mustChangePassword: true }, journals: [], sleep: [] },
}

// What the admin page lists. Never anything a user wrote.
const iso = (ago) => new Date(NOW.getTime() - ago * 86400_000).toISOString()
const ADMIN_USERS = [
  { userId: USER_ID, userName: 'Minh', email: 'minh@example.com', emailConfirmed: true, isAdmin: true, createdAt: iso(40), lastActiveAt: iso(0), disabledAt: null, deletableAt: null, entryCount: 10, lastEntryDate: day(0) },
  { userId: 'user-2', userName: 'lan.tran', email: 'lan.tran@example.com', emailConfirmed: true, isAdmin: false, createdAt: iso(25), lastActiveAt: iso(2), disabledAt: null, deletableAt: null, entryCount: 18, lastEntryDate: day(2) },
  { userId: 'user-3', userName: 'quang', email: 'quang.nguyen@example.com', emailConfirmed: false, isAdmin: false, createdAt: iso(3), lastActiveAt: null, disabledAt: null, deletableAt: null, entryCount: 0, lastEntryDate: null },
  { userId: 'user-4', userName: 'hoa_pham', email: 'hoa.pham@example.com', emailConfirmed: true, isAdmin: false, createdAt: null, lastActiveAt: iso(50), disabledAt: iso(12), deletableAt: iso(-18), entryCount: 42, lastEntryDate: day(51) },
  { userId: 'user-5', userName: 'tuan', email: 'tuan@example.com', emailConfirmed: true, isAdmin: false, createdAt: null, lastActiveAt: iso(90), disabledAt: iso(45), deletableAt: iso(15), entryCount: 3, lastEntryDate: day(95) },
]
const ADMIN_AUDIT = [
  { id: 5, at: iso(1), action: 'SendPasswordReset', actorEmail: 'minh@example.com', targetEmail: 'lan.tran@example.com' },
  { id: 4, at: iso(2), action: 'ResendVerification', actorEmail: 'minh@example.com', targetEmail: 'quang.nguyen@example.com' },
  { id: 3, at: iso(12), action: 'LockUser', actorEmail: 'minh@example.com', targetEmail: 'hoa.pham@example.com' },
  { id: 2, at: iso(20), action: 'SignOutUser', actorEmail: 'minh@example.com', targetEmail: 'lan.tran@example.com' },
  { id: 1, at: iso(45), action: 'LockUser', actorEmail: 'minh@example.com', targetEmail: 'tuan@example.com' },
]

const wrapped = (data) => ({ status: 'Success', message: '', data })
const paged = (items) => wrapped({ items, total: items.length, page: 1, pageSize: 20 })

function answer(method, path, account) {
  if (method !== 'GET') return { status: 400, body: { status: 'Error', message: 'Screenshots are read-only.' } }
  if (path === '/api/users/profile') return { body: account.profile }
  if (path === `/api/users/${USER_ID}`) return { body: wrapped(account.profile) }
  if (path === `/api/users/${USER_ID}/journals`) return { body: wrapped(account.journals) }
  if (path === `/api/users/${USER_ID}/sleep`) return { body: wrapped(account.sleep) }
  if (path === '/api/admin/users' && account.profile.isAdmin) return { body: paged(ADMIN_USERS) }
  if (path === '/api/admin/audit' && account.profile.isAdmin) return { body: paged(ADMIN_AUDIT) }
  const one = path.match(/\/journals\/(\d+)$/)
  const journal = one && account.journals.find((j) => j.journalId === Number(one[1]))
  if (journal) return { body: wrapped(journal) }
  return { status: 404, body: { status: 'Error', message: 'Not found.' } }
}

// ---------- Screens ----------

/** Open a route the way the app would, with router state (the verify page needs the email from it). */
async function pushRoute(page, path, state) {
  await page.evaluate(
    ([p, s]) => {
      history.pushState({ usr: s, key: 'shot', idx: 1 }, '', p)
      dispatchEvent(new PopStateEvent('popstate', { state: history.state }))
    },
    [path, state],
  )
}

const SCREENS = [
  { name: '01-signin', path: '/signin', guest: true, ready: 'form' },
  { name: '02-register', path: '/register', guest: true, ready: 'form' },
  {
    name: '03-verify',
    path: '/signin',
    guest: true,
    ready: 'form',
    then: (page) => pushRoute(page, '/verify', { email: PROFILE.email, sent: false }),
  },
  {
    name: '15-register-step2',
    path: '/register',
    guest: true,
    ready: 'form',
    then: async (page) => {
      await page.fill('input[type=email]', PROFILE.email)
      await page.fill('input[autocomplete=username]', 'minh')
      await page.fill('input[type=password]', 'Viet-Nhat-Ky-1')
      await page.click('button[type=submit]')
      await page.waitForSelector('input[type=date]')
    },
  },
  { name: '04-today', path: '/', ready: '.hero' },
  { name: '05-journal', path: '/journal', ready: '.entry' },
  { name: '06-editor', path: `/journal/${JOURNALS[0].journalId}`, ready: '.editor' },
  { name: '07-settings', path: '/settings', ready: '.page' },
  // The same screens for an account with nothing, and with one entry.
  { name: '10-today-fresh', path: '/', ready: '.hero', data: 'fresh' },
  { name: '11-journal-empty', path: '/journal', ready: '.empty', data: 'fresh' },
  { name: '12-journal-one', path: '/journal', ready: '.entry', data: 'one' },
  {
    name: '13-journal-search',
    path: '/journal',
    ready: '.entry',
    // typed without tone marks: finds "điện thoại"
    then: (page) => page.fill('.search input', 'dien thoai'),
  },
  {
    name: '14-journal-no-match',
    path: '/journal',
    ready: '.entry',
    then: (page) => page.fill('.search input', 'leo núi'),
    viewportOnly: true,
  },
  { name: '16-editor-new', path: '/journal/new', ready: '.editor', data: 'fresh' },
  { name: '17-admin', path: '/admin', ready: '.admin-user', data: 'admin' },
  { name: '18-settings-admin', path: '/settings', ready: '.page', data: 'admin', viewportOnly: true },
  { name: '19-password-change', path: '/', ready: 'form', data: 'mustChange' },
  // Forgotten password: asking for the code, then the code and the new password.
  { name: '20-forgot-password', path: '/forgot-password', guest: true, ready: 'form' },
  {
    name: '21-reset-password',
    path: '/signin',
    guest: true,
    ready: 'form',
    then: async (page) => {
      await pushRoute(page, '/reset-password', { email: PROFILE.email, sent: true })
      await page.waitForSelector('.code-field')
      await page.fill('.code-field input', '482913')
      await page.fill('input[type=password]', 'Viet-Nhat-Ky-1')
    },
  },
  {
    name: '22-admin-send-reset',
    path: '/admin',
    ready: '.admin-user',
    data: 'admin',
    then: async (page) => {
      await page.click('.admin-user:nth-child(2) .admin-user-actions button:first-child')
      await page.waitForSelector('[role=dialog]')
    },
    viewportOnly: true,
  },
  // States a plain page load does not show: an open dialog, and where the keyboard focus is.
  {
    name: '08-dialog',
    path: `/journal/${JOURNALS[0].journalId}`,
    ready: '.editor',
    then: async (page) => {
      await page.click('.page-head .danger-text')
      await page.waitForSelector('[role=dialog]')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
    },
    viewportOnly: true,
  },
  {
    name: '09-focus',
    path: '/journal',
    ready: '.entry',
    then: async (page) => {
      // skip link, then on into the navigation
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
      await page.keyboard.press('Tab')
    },
    viewportOnly: true,
  },
]

/** Screenshot once the page has stopped changing (late fonts, focus rings, transitions). */
async function settled(page, fullPage = true) {
  const take = () => page.screenshot({ fullPage, animations: 'disabled', caret: 'hide' })
  let last = await take()
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(150)
    const next = await take()
    if (next.equals(last)) return next
    last = next
  }
  throw new Error(`The page at ${page.url()} never stopped changing.`)
}

/** Load one screen from scratch and take its picture. */
async function render(page, base, screen) {
  await page.goto(base + screen.path)
  await page.waitForSelector(screen.ready)
  if (screen.then) await screen.then(page)
  // Load every declared font face up front: one that arrives late (a subset first needed by text
  // that came with the data) would otherwise change the picture from run to run.
  await page.evaluate(() => Promise.all([...document.fonts].map((f) => f.load().catch(() => null))))
  await page.evaluate(() => document.fonts.ready)
  return settled(page, !screen.viewportOnly)
}

/**
 * Now and then (a few loads in a hundred) Chrome draws the web-font headings with slightly different
 * edges. So every screen is loaded until two loads give the very same picture, and that one is kept.
 */
async function agreed(take) {
  const seen = []
  for (let i = 0; i < 6; i++) {
    const shot = await take()
    if (seen.some((s) => s.equals(shot))) return shot
    seen.push(shot)
  }
  throw new Error('Six loads of the same screen gave six different pictures.')
}

/**
 * Open every screen, at every width and theme, and hand each to `visit(page, load, screen, vp, theme)`.
 * `load()` loads the screen from scratch and gives its picture.
 */
async function eachScreen(only, visit, served) {
  if (!served && !existsSync(join(root, 'dist', 'index.html'))) {
    throw new Error('dist/ is missing: run `npm run build` first.')
  }
  // `served`: the app is already being served there (the real nginx image); otherwise serve dist/ here.
  const server = served ? null : await preview({ root, logLevel: 'silent', preview: { port: PORT, strictPort: true, host: '127.0.0.1' } })
  const browser = await launch()
  const base = served ?? `http://127.0.0.1:${PORT}`
  try {
    for (const vp of VIEWPORTS) {
      for (const theme of THEMES) {
        for (const guest of [true, false]) {
          const context = await browser.newContext({
            viewport: { width: vp.width, height: vp.height },
            deviceScaleFactor: vp.mobile ? 2 : 1,
            isMobile: vp.mobile,
            hasTouch: vp.mobile,
            locale: 'vi-VN',
            timezoneId: TIME_ZONE,
            colorScheme: theme,
            reducedMotion: 'reduce',
          })
          let account = ACCOUNTS.full
          await context.route('**/api/**', (route) => {
            const { status = 200, body } = answer(route.request().method(), new URL(route.request().url()).pathname, account)
            return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) })
          })
          if (!guest) {
            await context.addInitScript(
              ([token, userId]) => {
                localStorage.setItem('unplug.token', token)
                localStorage.setItem('unplug.userId', userId)
              },
              [TOKEN, USER_ID],
            )
          }
          const page = await context.newPage()
          await page.clock.setFixedTime(NOW)
          for (const screen of SCREENS.filter((s) => !!s.guest === guest)) {
            if (only && !only.some((o) => screen.name.includes(o))) continue
            account = ACCOUNTS[screen.data ?? 'full']
            await visit(page, () => render(page, base, screen), screen, vp, theme)
          }
          await context.close()
        }
      }
    }
  } finally {
    await browser.close()
    if (server) await new Promise((done) => server.httpServer.close(done))
  }
}

async function shoot(outDir, only) {
  mkdirSync(outDir, { recursive: true })
  await eachScreen(only, async (_page, load, screen, vp, theme) => {
    const file = `${screen.name}-${vp.width}-${theme}.png`
    writeFileSync(join(outDir, file), await agreed(load))
    console.log(file)
  })
}

// ---------- Audit ----------
//
// Four checks on every screen, in the real browser, with the colours as they are finally drawn:
//   contrast  text under WCAG AA against what is painted behind it (4.5:1, or 3:1 for large text)
//   touch     on the phone width, something to tap that is smaller than 44 x 44 px
//   focus     walking the screen with Tab, a stop that shows neither an outline nor a ring
//   motion    with "reduce motion" asked for, an animation or transition that still runs
// It reports what it finds and fails if there is anything. A helper, not a proof: it cannot see text
// on a picture or a gradient, and only looks at the states these screens are loaded in.

const TOUCH = 44

/** Runs in the page. */
function auditPage({ touch, minTouch }) {
  const found = []
  const canvas = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true })
  /** Any CSS colour (also `color(srgb …)`, which is what color-mix computes to) as [r, g, b, a]. */
  const rgba = (css) => {
    canvas.clearRect(0, 0, 1, 1)
    canvas.fillStyle = '#000'
    canvas.fillStyle = css
    canvas.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data
    return [r, g, b, a / 255]
  }
  const over = (top, under) => top.slice(0, 3).map((c, i) => c * top[3] + under[i] * (1 - top[3]))
  const lum = (c) => {
    const [r, g, b] = c.map((v) => {
      v /= 255
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const name = (el) => {
    const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : ''
    const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30)
    return `${el.tagName.toLowerCase()}${cls}${text ? ` "${text}"` : ''}`
  }
  const visible = (el) => {
    const r = el.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  }
  /** What is painted behind `el`: every background from the page up to it, one over the other. */
  const backdrop = (el) => {
    const chain = []
    for (let n = el; n; n = n.parentElement) chain.unshift(n)
    let bg = [255, 255, 255]
    let picture = false
    for (const n of chain) {
      const cs = getComputedStyle(n)
      if (cs.backgroundImage !== 'none') picture = true
      const c = rgba(cs.backgroundColor)
      if (c[3] > 0) {
        bg = over(c, bg)
        if (c[3] === 1 && cs.backgroundImage === 'none') picture = false
      }
    }
    return picture ? null : bg
  }

  // contrast
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  const seen = new Set()
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const el = node.parentElement
    if (!node.nodeValue.trim() || seen.has(el) || !visible(el)) continue
    seen.add(el)
    if (el.closest(':disabled, [aria-disabled=true], .sr-only')) continue
    const bg = backdrop(el)
    if (!bg) continue
    const cs = getComputedStyle(el)
    let fg = rgba(cs.color)
    for (let n = el; n; n = n.parentElement) fg[3] *= Number(getComputedStyle(n).opacity)
    const [hi, lo] = [lum(over(fg, bg)), lum(bg)].sort((x, y) => y - x)
    const ratio = (hi + 0.05) / (lo + 0.05)
    const size = parseFloat(cs.fontSize)
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700)
    if (ratio < (large ? 3 : 4.5) - 0.005) found.push(`contrast  ${ratio.toFixed(2)}:1  ${name(el)}`)
  }

  // touch
  if (touch) {
    for (const el of document.querySelectorAll('a[href], button, input, select, textarea, summary, [role=button], [role=radio], [role=slider], [contenteditable=true]')) {
      if (!visible(el) || el.matches(':disabled')) continue
      // A link in running text is as tall as its line (WCAG 2.5.8 excepts those).
      if (el.tagName === 'A' && getComputedStyle(el).display === 'inline' && el.parentElement.textContent.trim() !== el.textContent.trim()) continue
      // An input drawn inside a bigger box that is itself the thing to tap.
      const box = el.matches('input, textarea') && el.closest('label, .input-wrap, .search')
      const r = (box || el).getBoundingClientRect()
      // A small control may reach further than it is drawn, with an ::after laid over and around it.
      const after = getComputedStyle(el, '::after')
      const grow = (side) => (!box && after.content !== 'none' && after.position === 'absolute' ? Math.max(0, -parseFloat(after[side]) || 0) : 0)
      const [w, h] = [r.width + grow('left') + grow('right'), r.height + grow('top') + grow('bottom')]
      if (w < minTouch - 0.5 || h < minTouch - 0.5) found.push(`touch  ${Math.round(w)}x${Math.round(h)}  ${name(el)}`)
    }
  }

  // motion
  for (const el of document.querySelectorAll('*')) {
    const cs = getComputedStyle(el)
    const secs = (v) => Math.max(...v.split(',').map((x) => parseFloat(x) * (x.trim().endsWith('ms') ? 0.001 : 1)))
    if (secs(cs.transitionDuration) > 0.011) found.push(`motion  transition ${cs.transitionDuration}  ${name(el)}`)
    // the spinner keeps turning: it is the only sign that something is loading
    if (cs.animationName !== 'none' && cs.animationName !== 'spin' && secs(cs.animationDuration) > 0.011) found.push(`motion  animation ${cs.animationName}  ${name(el)}`)
  }
  return found
}

/** Runs in the page: does the element that has the focus show it? */
async function focusShown() {
  const el = document.activeElement
  if (!el || el === document.body) return { end: true }
  const cls = typeof el.className === 'string' && el.className.trim() ? '.' + el.className.trim().split(/\s+/).join('.') : ''
  const text = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30)
  const id = `${el.tagName.toLowerCase()}${cls}${text ? ` "${text}"` : ''}`
  const look = () => {
    const own = getComputedStyle(el)
    const outlined = own.outlineStyle !== 'none' && parseFloat(own.outlineWidth) >= 2
    // a field shows it on the box around it
    const ringed = [el, el.parentElement, el.parentElement?.parentElement].some(
      (n) => n && n.matches(':focus, :focus-within') && n !== document.body && /\b3px\b/.test(getComputedStyle(n).boxShadow),
    )
    // the writing sheet marks the text the cursor is in with a bar in the margin
    const prompt = el.closest('.sheet .prompt')
    const marked = !!prompt && getComputedStyle(prompt, '::before').opacity === '1'
    return outlined || ringed || marked
  }
  // Read at once, a style that is still changing gives its old value: allow the ring a moment to be drawn.
  let shown = look()
  for (let i = 0; i < 10 && !shown; i++) {
    await new Promise((done) => setTimeout(done, 30))
    shown = look()
  }
  const r = el.getBoundingClientRect()
  return { id, key: `${id}@${Math.round(r.left + scrollX)},${Math.round(r.top + scrollY)}`, shown }
}

async function audit(only) {
  const all = new Map() // finding -> where
  let screens = 0
  await eachScreen(only, async (page, load, screen, vp, theme) => {
    await load()
    screens++
    const found = await page.evaluate(auditPage, { touch: vp.mobile, minTouch: TOUCH })
    // Walk the screen with Tab, from wherever the screen left the focus, until it comes round again
    // (the focus passes through the browser's own bar once on the way).
    const stops = new Set()
    let left = 0
    let last = ''
    for (let i = 0; i < 200; i++) {
      await page.keyboard.press('Tab')
      const f = await page.evaluate(focusShown)
      if (f.end && ++left < 2) continue
      // a date field takes several presses to cross (day, month, year)
      if (!f.end && f.key === last) continue
      if (f.end || stops.has(f.key)) break
      last = f.key
      stops.add(f.key)
      if (!f.shown) found.push(`focus  no outline or ring  ${f.id}`)
    }
    const where = `${screen.name}-${vp.width}-${theme}`
    for (const f of new Set(found)) all.set(f, [...(all.get(f) ?? []), where])
    console.log(`${found.length ? 'FOUND' : 'ok   '}  ${where}  (${stops.size} Tab stops)`)
  })
  console.log('')
  for (const [f, where] of [...all].sort()) console.log(`${f}\n    ${where.length > 4 ? `${where.slice(0, 4).join(', ')} and ${where.length - 4} more` : where.join(', ')}`)
  console.log(all.size ? `\n${all.size} findings on ${screens} screens.` : `\nNothing found on ${screens} screens.`)
  process.exitCode = all.size ? 1 : 0
}

// ---------- Compare ----------

/** Count the pixels that differ between two PNGs (decoded by the browser, so no image library is needed). */
async function pixelDiff(page, a, b) {
  return page.evaluate(
    async ([x, y]) => {
      const load = async (b64) => createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob())
      const [p, q] = await Promise.all([load(x), load(y)])
      if (p.width !== q.width || p.height !== q.height) return `size ${p.width}x${p.height} -> ${q.width}x${q.height}`
      const data = (img) => {
        const c = new OffscreenCanvas(img.width, img.height).getContext('2d')
        c.drawImage(img, 0, 0)
        return c.getImageData(0, 0, img.width, img.height).data
      }
      const [d, e] = [data(p), data(q)]
      let n = 0
      let most = 0
      let [x0, y0, x1, y1] = [p.width, p.height, 0, 0]
      for (let i = 0; i < d.length; i += 4) {
        if (d[i] === e[i] && d[i + 1] === e[i + 1] && d[i + 2] === e[i + 2] && d[i + 3] === e[i + 3]) continue
        n++
        for (let k = 0; k < 4; k++) most = Math.max(most, Math.abs(d[i + k] - e[i + k]))
        const [px, py] = [(i / 4) % p.width, Math.floor(i / 4 / p.width)]
        ;[x0, y0, x1, y1] = [Math.min(x0, px), Math.min(y0, py), Math.max(x1, px), Math.max(y1, py)]
      }
      return n ? `${n} of ${d.length / 4} pixels differ by up to ${most}/255, inside x ${x0}-${x1}, y ${y0}-${y1}` : null
    },
    [a.toString('base64'), b.toString('base64')],
  )
}

async function compare(dirA, dirB) {
  const files = readdirSync(dirA).filter((f) => f.endsWith('.png')).sort()
  if (!files.length) throw new Error(`No screenshots in ${dirA}.`)
  const browser = await launch()
  const page = await browser.newPage()
  let changed = 0
  try {
    for (const f of files) {
      if (!existsSync(join(dirB, f))) {
        changed++
        console.log(`MISSING  ${f}`)
        continue
      }
      const [a, b] = [readFileSync(join(dirA, f)), readFileSync(join(dirB, f))]
      const diff = a.equals(b) ? null : await pixelDiff(page, a, b)
      if (diff) changed++
      console.log(`${diff ? 'DIFFERENT' : 'same'}  ${f}${diff ? `  (${diff})` : ''}`)
    }
  } finally {
    await browser.close()
  }
  console.log(changed ? `\n${changed} of ${files.length} screenshots differ.` : `\nAll ${files.length} screenshots are identical.`)
  process.exitCode = changed ? 1 : 0
}

// ---------- Content-Security-Policy ----------
//
// The policy is set by nginx (nginx.conf), so this runs against the real image, not against dist/:
//
//   docker build -t unplug-web-csp . && docker run --rm -p 127.0.0.1:8088:80 --add-host api:127.0.0.1 unplug-web-csp
//   npm run screenshots -- --csp http://127.0.0.1:8088
//
// (`--add-host` only lets nginx start without the API container; every /api call is answered here.)
// It opens every screen at every width and theme and fails on: a page served without the policy, anything
// the browser refused because of it, or any other error in the console (bar the fixtures' own 400s). On the writing screens it also
// types into the editor and opens the "/" menu, since the editor is where styles used to be injected.

async function csp(base, only) {
  const watched = new WeakSet()
  const problems = []
  let where = ''
  let screens = 0
  await eachScreen(
    only,
    async (page, load, screen, vp, theme) => {
      if (!watched.has(page)) {
        watched.add(page)
        page.on('console', (m) => {
          // The fixtures answer some /api calls with 400 or 404 on purpose; Chrome logs each as an error.
          const fixture = m.text().startsWith('Failed to load resource') && new URL(m.location().url || base).pathname.startsWith('/api/')
          if (m.type() === 'error' && !fixture) problems.push(`${where}: ${m.text()}`)
        })
        page.on('pageerror', (e) => problems.push(`${where}: ${e.message}`))
        page.on('response', (r) => {
          if (r.request().resourceType() !== 'document') return
          if (!r.headers()['content-security-policy']) problems.push(`${where}: ${r.url()} came without a Content-Security-Policy header`)
        })
        await page.addInitScript(() => {
          document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP ${e.violatedDirective} blocked ${e.blockedURI || 'inline'} (${e.sourceFile || 'page'}:${e.lineNumber})`))
        })
      }
      where = `${screen.name}-${vp.width}-${theme}`
      screens++
      const before = problems.length
      await load()
      if (screen.name.includes('editor')) {
        const text = page.locator('.tiptap').first()
        await text.click()
        await page.keyboard.type('Thử ')
        await page.keyboard.type('/')
        await page.waitForSelector('.slash-menu')
        await page.keyboard.press('Enter')
        await page.keyboard.type('một dòng')
      }
      await page.waitForTimeout(100)
      console.log(`${problems.length > before ? 'FOUND' : 'ok   '}  ${where}`)
    },
    base,
  )
  console.log('')
  for (const p of problems) console.log(p)
  console.log(problems.length ? `\n${problems.length} problems on ${screens} screens.` : `\nNo Content-Security-Policy problem and no console error on ${screens} screens.`)
  if (problems.length) process.exitCode = 1
}

const args = process.argv.slice(2)
if (args[0] === '--compare') {
  if (args.length !== 3) throw new Error('Usage: screenshots.mjs --compare <dirA> <dirB>')
  await compare(resolve(args[1]), resolve(args[2]))
} else if (args[0] === '--csp') {
  if (!args[1]) throw new Error('Usage: screenshots.mjs --csp <url of the running nginx image> [screens…]')
  await csp(args[1].replace(/\/$/, ''), args.length > 2 ? args.slice(2) : null)
} else if (args[0] === '--audit') {
  // Further arguments pick screens by name, as below.
  await audit(args.length > 1 ? args.slice(1) : null)
} else {
  // Further arguments pick screens by name: `npm run screenshots -- out today journal`.
  await shoot(resolve(args[0] ?? join(root, 'screenshots')), args.length > 1 ? args.slice(1) : null)
}
