// Screenshots of every main screen, for checking a visual change before and after.
// Run by hand; CI does not run it.
//
//   npm run build
//   npm run screenshots -- out/before          # 375 and 1280 px, light and dark
//   npm run screenshots -- out/before today journal   # only the screens whose name has one of these words
//   ...change something, npm run build...
//   npm run screenshots -- out/after
//   npm run screenshots -- --compare out/before out/after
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
}

const wrapped = (data) => ({ status: 'Success', message: '', data })

function answer(method, path, account) {
  if (method !== 'GET') return { status: 400, body: { status: 'Error', message: 'Screenshots are read-only.' } }
  if (path === '/api/users/profile') return { body: account.profile }
  if (path === `/api/users/${USER_ID}`) return { body: wrapped(account.profile) }
  if (path === `/api/users/${USER_ID}/journals`) return { body: wrapped(account.journals) }
  if (path === `/api/users/${USER_ID}/sleep`) return { body: wrapped(account.sleep) }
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

async function shoot(outDir, only) {
  if (!existsSync(join(root, 'dist', 'index.html'))) {
    throw new Error('dist/ is missing: run `npm run build` first.')
  }
  mkdirSync(outDir, { recursive: true })
  const server = await preview({ root, logLevel: 'silent', preview: { port: PORT, strictPort: true, host: '127.0.0.1' } })
  const browser = await launch()
  const base = `http://127.0.0.1:${PORT}`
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
            const file = `${screen.name}-${vp.width}-${theme}.png`
            writeFileSync(join(outDir, file), await agreed(() => render(page, base, screen)))
            console.log(file)
          }
          await context.close()
        }
      }
    }
  } finally {
    await browser.close()
    await new Promise((done) => server.httpServer.close(done))
  }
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

const args = process.argv.slice(2)
if (args[0] === '--compare') {
  if (args.length !== 3) throw new Error('Usage: screenshots.mjs --compare <dirA> <dirB>')
  await compare(resolve(args[1]), resolve(args[2]))
} else {
  // Further arguments pick screens by name: `npm run screenshots -- out today journal`.
  await shoot(resolve(args[0] ?? join(root, 'screenshots')), args.length > 1 ? args.slice(1) : null)
}
