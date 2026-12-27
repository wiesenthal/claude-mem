import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { connect } from 'node:net'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { existsSync, readFileSync, mkdirSync } from 'node:fs'
const fresh = process.env.USERPROFILE
const pkg = process.env.RUNNER_TEMP
const allowed = ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com']
const seen = []
const proxy = createServer()
proxy.on('connect', (req, socket, head) => {
  const [host, port] = req.url.split(':')
  if (!allowed.includes(host) || port !== '443') return socket.destroy()
  console.log('HTTPS proxy tunnel to ' + host)
  seen.push(host)
  const remote = connect(443, host, () => {
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
    if (head.length) remote.write(head)
    socket.pipe(remote).pipe(socket)
  })
  socket.on('error', () => remote.destroy())
  remote.on('error', () => socket.destroy())
  socket.on('close', () => remote.destroy())
})
proxy.listen(0, '127.0.0.1')
await once(proxy, 'listening')
async function run(prefix) {
  console.log('Running ' + prefix)
  const cli = join(pkg, prefix, 'node_modules/claude-mem/dist/npx-cli/index.js')
  assert(existsSync(cli))
  const env = { ...process.env }
  for (const k in env) if (/^(?:http_proxy|https_proxy|all_proxy|no_proxy|node_options|node_use_env_proxy)$/i.test(k)) delete env[k]
  env.HTTPS_PROXY = 'http://127.0.0.1:' + proxy.address().port
  env.NO_PROXY = 'localhost,127.0.0.1,registry.npmjs.org,.npmjs.org'
  if (prefix !== 'candidate') {
    // Log the synthetic abort locally. Keep ingestion pointed at loopback even in debug mode.
    env.CLAUDE_MEM_TELEMETRY = '1'
    env.CLAUDE_MEM_TELEMETRY_DEBUG = '1'
    env.CLAUDE_MEM_TELEMETRY_KEY = 'fixture'
    env.CLAUDE_MEM_TELEMETRY_HOST = 'http://127.0.0.1:1'
    env.DO_NOT_TRACK = '0'
  }
  const child = spawn(process.execPath, ['--require',fileURLToPath(new URL('./direct.cjs',import.meta.url)),cli,'install','--setup','defer','--runtime','worker'], {cwd:fresh, env, stdio:['ignore','pipe','pipe'],timeout:590000})
  let log = ''
  for(const stream of [child.stdout,child.stderr]) stream.on('data', bytes => { log+=bytes })
  const [code] = await once(child,'close')
  console.log('Exit',code,'direct attempts',(log.match(/Fixture denied/g)||[]).length)
  console.log(log.split('\n').filter(line=>/denied direct|Failed to install Bun|fetch failed|install failed|Bun installed|aborted|\[ERROR\]/i.test(line)).slice(0,12).join('\n'))
  if(code!==0 && prefix==='candidate') console.log(log.slice(-1750))
  return {code,log}
}
try {
 const bun = join(fresh,'.bun/bin/bun.exe')
 assert(!existsSync(bun))
 for(const version of ['17.13.0', '17.14.0', '17.21.0']) {
   const old = await run(version)
   assert.equal(old.code,1)
   assert.match(old.log,/Fixture denied direct connection to github.com/)
   assert.match(old.log,/Failed to install Bun|fetch failed|bun-missing-after-install/i)
   assert(!existsSync(bun))
   assert.equal(seen.length,0)
   const events = old.log.split(/\r?\n/).filter(line => line.includes('[telemetry] {')).map(line => JSON.parse(line.slice(line.indexOf('[telemetry] ')+12)))
   const abort = events.find(e => e.event==='install_failed')
   assert(abort,'debug telemetry must include install_failed in '+version)
   const fields = abort.properties
   console.log('Observed abort:', fields.version, fields.os, fields.runtime, fields.error_category, fields.stage ?? 'no stage', 'has_update_flag='+('is_update' in fields))
   assert.equal(fields.version, version)
   assert.equal(fields.os,'win32')
   assert.equal(fields.error_category,'bun-missing-after-install')
   if(version!=='17.13.0') assert.equal(fields.stage, 'runtime_checksum_download')
   console.log('Reproduced '+version+' failure before download despite HTTPS_PROXY.')
 }
 for(const iteration of [1,2]) {
   const started = Date.now()
   const candidate = await run('candidate')
   assert.equal(candidate.code,0)
   assert(existsSync(bun))
   assert(seen.includes('github.com') && seen.some(host=>host.endsWith('.githubusercontent.com')))
   const state=JSON.parse(readFileSync(join(process.env.CLAUDE_MEM_DATA_DIR,'setup-state.json'),'utf8'))
   assert.equal(state.install.status,'waiting')
   const address='http://127.0.0.1:39271'
   const health=await (await fetch(address+'/api/health')).json()
   assert.equal(health.version,'17.21.0')
   const page=await fetch(address+'/?setup=1')
   assert(page.ok && (await page.text()).length>0)
   console.log('PASS '+(iteration===1?'fresh install':'reinstall')+' in '+((Date.now()-started)/1000)+'s with Bun, waiting setup, healthy '+health.version+' worker and setup page.')
 }
} finally { proxy.close() }
