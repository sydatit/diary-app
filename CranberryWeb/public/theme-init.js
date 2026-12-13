// Apply the saved theme before first paint (no white flash at night).
// Loaded by index.html as a plain, blocking script. Keep it tiny and free of imports.
;(function () {
  var pref = 'system'
  try { pref = localStorage.getItem('unplug.theme') || 'system' } catch (e) {}
  var dark = pref === 'dark' || (pref === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.dataset.theme = dark ? 'dark' : 'light'
  document.querySelector('meta[name="theme-color"]').setAttribute('content', dark ? '#12151c' : '#f7f3ec')
})()
