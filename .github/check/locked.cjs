// Arrange a real Windows handle after Bun's successful version probe.
// No filesystem result or error is mocked. This runs in a disposable profile.
const fs = require('node:fs')
const path = require('node:path')
const {spawn} = require('node:child_process')
const {syncBuiltinESMExports} = require('node:module')
const mode = process.env.TEST_HANDLE
const rename = fs.renameSync, remove = fs.rmSync
let armed = true
const delay = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms)
function hold(file) {
  const ready = path.join(process.env.USERPROFILE, 'ready')
  const script = `
    $ErrorActionPreference = 'Stop'
    if ($env:TEST_HANDLE -ne 'directory') {
      $f = [IO.File]::Open($env:TARGET, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    } else {
      [Environment]::CurrentDirectory = [IO.Path]::GetDirectoryName($env:TARGET)
    }
    [IO.File]::WriteAllText($env:MARKER, 'locked')
    if ($env:TEST_HANDLE -eq 'persistent') { [Threading.Thread]::Sleep(2000) } else { [Threading.Thread]::Sleep(160) }
    if ($f) { $f.Close() }
  `
  spawn('powershell.exe', ['-NoProfile','-NonInteractive','-Command',script],{env:{...process.env,TARGET:file,MARKER:ready},stdio:'ignore',windowsHide:true})
  const end = Date.now()+10000
  while(!fs.existsSync(ready) && Date.now()<end) delay(4)
  if (!fs.existsSync(ready)) throw new Error('Windows handle failed to open')
  console.error('Windows actual handle held: '+mode)
}
fs.renameSync = function (from,to) {
  if(path.basename(from)!=='bun.exe'||!path.basename(path.dirname(from)).startsWith('.runtime-')) return rename(from,to)
  if (armed && mode!=='directory') {armed=false;hold(from)}
  try { rename(from,to) } catch(e) {console.error('Windows rename returned '+e.code);throw e}
  console.error('Windows promoted probed Bun')
  if (armed && mode==='directory') {armed=false;hold(from)}
}
fs.rmSync = function (p,opts) {
  try { return remove(p,opts) } catch(e) {
    if (path.basename(p).startsWith('.runtime-')) console.error('Windows cleanup returned '+e.code)
    throw e
  }
}
syncBuiltinESMExports()
