export const meta = {
  name: 'judge-city-sim',
  description: 'Judge the city sim website against city/JUDGING.md with a 9-judge panel, then fix and re-judge',
  whenToUse: 'After changing the city sim UI or map; server must be running on port 8770',
  phases: [
    { title: 'Capture', detail: 'screenshots of every state in JUDGING.md' },
    { title: 'Judge', detail: 'nine independent judges, one question each' },
    { title: 'Synthesize', detail: 'merge, drop spec-breaking fixes, group by file' },
    { title: 'Fix', detail: 'one fixer per file' },
  ],
}

// args: { root?: string, rounds?: number (default 2), fix?: boolean (default true), start?: number (first round number, default 1) }
const A = args || {}
const ROOT = A.root || 'C:\\Users\\Aaron\\Documents\\GitHub\\low-poly-horse\\nihon-tairu\\.claude\\worktrees\\city-sim'
const CITY = ROOT + '\\city'
const ROUNDS = A.rounds || 2
const FIX = A.fix !== false
const START = A.start || 1
const PW = 'mcp__playwright__browser_tabs,mcp__playwright__browser_navigate,mcp__playwright__browser_take_screenshot,mcp__playwright__browser_resize,mcp__playwright__browser_console_messages,mcp__playwright__browser_evaluate,mcp__playwright__browser_mouse_click_xy'

const JUDGES = [
  { key: 'useless-info', q: 1, title: 'Useless info' },
  { key: 'tile-layout', q: 2, title: 'Tile layout' },
  { key: 'models', q: 3, title: 'Do the models make sense' },
  { key: 'appeal', q: 4, title: 'Visual appeal' },
  { key: 'ai-slop', q: 5, title: 'AI slop', extra: 'Load the design-taste-frontend skill with the Skill tool first and use its audit checklist.' },
  { key: 'consistency', q: 6, title: 'Consistency with DESIGN.md', extra: 'Read index.html and app.js against every rule in DESIGN.md; list each deviation with the line.' },
  { key: 'japanese', q: 7, title: 'Japanese' },
  { key: 'phone', q: 8, title: 'Phone, 30 seconds', extra: `You are the only judge allowed to use the browser. Load the Playwright tools with ToolSearch "select:${PW}". Other agents may share this browser: first open your OWN tab with mcp__playwright__browser_tabs {action:'new'}, work only in it, and close it when done (browser_tabs {action:'close'} on your tab's index). Resize to 390x844, open http://localhost:8770/ and act like a judge who just scanned the QR code: tap the sidewalk, walk, open and close the numbers sheet, toggle the heat view, zoom. Save any screenshots under city/review/ with names starting "jphone-".` },
  { key: 'dashboard', q: 9, title: 'Main dashboard', extra: 'Judge only dashboard/index.html and the dash-*.png screenshots.' },
]

const FINDINGS = {
  type: 'object',
  properties: {
    score: { type: 'number', description: '1-10 per the JUDGING.md anchors' },
    verdict: { type: 'string', description: 'two sentences, blunt' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['blocker', 'major', 'minor'] },
          where: { type: 'string' },
          why: { type: 'string' },
          fix: { type: 'string', description: 'exact change: file, selector or function, values' },
          file: { type: 'string', description: 'repo-relative path of the file the fix changes, e.g. city/app.js' },
          agrees_with_spec: { type: 'boolean' },
        },
        required: ['severity', 'where', 'why', 'fix', 'file', 'agrees_with_spec'],
      },
    },
  },
  required: ['score', 'verdict', 'findings'],
}

const results = []
for (let round = START; round < START + ROUNDS; round++) {
  phase('Capture')
  const shots = await agent(`Capture screenshots of the city sim for judging round ${round}. Worktree: ${ROOT}. The server is running at http://localhost:8770/.
Load the Playwright tools with ToolSearch "select:${PW}". Other agents may share this browser: first open your OWN tab with mcp__playwright__browser_tabs {action:'new'}, work only in it, and close it when done (browser_tabs {action:'close'} on your tab's index).
Take every state listed in ${CITY}\\JUDGING.md "What is judged", saving each as ${CITY}\\review\\j${round}-<state>.png, e.g. j${round}-laptop-day.png. Screenshots can only be saved inside the worktree, so use a path relative to the worktree root, e.g. city/review/j${round}-laptop-day.png.
- Wait about 2 s after each load so the page connects.
- Night: window.cityTest.setClock({simAnchor: 21.5*3600, realAnchor: window.cityTest.nowMs(), speed: 1}).
- Heat: click #b-heat after the page has run for at least 20 s, so there is data.
- Phone mid-walk: tap the sidewalk a few metres from you and screenshot after 1 s.
- Phone sheet open: click #b-panel.
- For the main dashboard: start \`python tools/mock_tile.py dashboard 8766\` from ${ROOT} in the background, open http://127.0.0.1:8766/index.html?demo=1, then stop the mock.
Record the console errors for every state.
Reply with: the list of saved file paths, and the console errors per state (or "none").`, { label: `capture:r${round}`, phase: 'Capture' })

  phase('Judge')
  const verdicts = await parallel(JUDGES.map(j => () => agent(`You are judge #${j.q}, "${j.title}", on a panel that grades the city-sim website itself. Read ${CITY}\\JUDGING.md (the rubric, score anchors and binding user decisions) and ${CITY}\\DESIGN.md (the spec) first.
Your question is #${j.q} in JUDGING.md. Judge only that question, independently and harshly; other judges cover the rest.
Evidence:
- Round ${round} screenshots in ${CITY}\\review\\ named j${round}-*.png (read them with the Read tool).
- Code: ${CITY}\\index.html, ${CITY}\\app.js, ${CITY}\\sim.js.
- The capture notes: ${String(shots).slice(0, 1500)}
${j.extra || 'Do not use the browser (another judge is using it).'}
Do not edit any files.
Return a score (1-10, using the anchors), a blunt two-sentence verdict, and findings. Each finding has an exact fix (file + selector or function + values) and says whether the fix agrees with DESIGN.md and the user's decisions. A finding that would contradict them should be reported as agrees_with_spec=false and explained. At most 8 findings, the most important first.`, { label: `judge:${j.key}:r${round}`, phase: 'Judge', schema: FINDINGS })))

  const panel = JUDGES.map((j, i) => ({ judge: j.title, ...(verdicts[i] || { score: 0, verdict: 'judge failed', findings: [] }) }))
  const scores = panel.map(p => p.score)
  const ok = verdicts.filter(Boolean)
  const mean = ok.length ? ok.reduce((a, v) => a + v.score, 0) / ok.length : 0
  const pass = ok.length === JUDGES.length && ok.every(v => v.score >= 7) && mean >= 8
  log(`Round ${round}: ${panel.map(p => `${p.judge} ${p.score}`).join(' · ')} | mean ${mean.toFixed(1)} ${pass ? 'PASS' : 'not yet'}`)

  phase('Synthesize')
  const plan = await agent(`You are the synthesis step of the city-sim judging panel, round ${round}. Read ${CITY}\\JUDGING.md and ${CITY}\\DESIGN.md.
Here is the panel's raw output (JSON):
${JSON.stringify(panel)}
Do this:
1. Merge duplicate findings.
2. Drop every fix that contradicts DESIGN.md or the user's binding decisions, or that would take more than about 10 minutes.
3. Order the rest by severity.
4. Group them by the file they change: one group per file, so that one fixer per file can work in parallel without conflicts.
5. Write a readable report to ${CITY}\\review\\judging-${round}.md: the scores table, the mean, pass or fail, the verdicts, the accepted fixes per file, and the dropped findings with the reason each was dropped.
Return the groups.`, {
    label: `synthesize:r${round}`, phase: 'Synthesize',
    schema: {
      type: 'object',
      properties: {
        groups: {
          type: 'array',
          items: {
            type: 'object',
            properties: { file: { type: 'string' }, fixes: { type: 'array', items: { type: 'string' } } },
            required: ['file', 'fixes'],
          },
        },
        dropped: { type: 'number' },
      },
      required: ['groups', 'dropped'],
    },
  })

  results.push({ round, scores: panel.map(p => ({ judge: p.judge, score: p.score, verdict: p.verdict })), mean, pass, groups: plan ? plan.groups : [] })
  if (pass || !FIX || !plan || !plan.groups.length) break

  phase('Fix')
  const fixed = await parallel(plan.groups.map(g => () => agent(`Apply judged fixes to ONE file of the city-sim website: ${ROOT}\\${g.file.replace(/\//g, '\\')}. Other fixers are editing other files at the same time; edit only this file.
Spec: ${CITY}\\DESIGN.md (binding). Read the whole file before editing.
Fixes to apply, in order:
${g.fixes.map((f, i) => `${i + 1}. ${f}`).join('\n')}
- Apply each carefully and consistently with the spec. If a fix is wrong or impossible, skip it and say why.
- For .js files run \`node --check\` afterwards.
- If the file is city/server.mjs, restart the server detached afterwards. In PowerShell:
  \`$p=(Get-NetTCPConnection -LocalPort 8770 -State Listen -ErrorAction SilentlyContinue).OwningProcess | Select-Object -First 1; if($p){Stop-Process -Id $p -Force -Confirm:$false}; Start-Process -FilePath node -ArgumentList 'server.mjs' -WorkingDirectory '${CITY}' -WindowStyle Hidden\`
- If you add Japanese characters to index.html, app.js or sim.js, re-run: \`python city/fonts/subset.py C:\\Users\\Aaron\\.claude\\jobs\\86d22a24\\tmp\\fonts-src\\dela\\DelaGothicOne-Regular.ttf C:\\Users\\Aaron\\.claude\\jobs\\86d22a24\\tmp\\fonts-src\\dot\\DotGothic16-Regular.ttf\`. If the font sources are missing, avoid new characters.
- Do not commit.
Reply with what you applied and what you skipped.`, { label: `fix:${g.file}:r${round}`, phase: 'Fix' })))
  results[results.length - 1].fixed = fixed
}
return results
