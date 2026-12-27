import assert from 'node:assert/strict'
import {mkdirSync,existsSync,readdirSync,readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
const hook = fileURLToPath(new URL('./locked.cjs',import.meta.url))
for(const mode of ['binary','directory','persistent']) {
  for(const prefix of (mode==='persistent'?['candidate']:['17.21.0','candidate'])) {
    const cli = join(process.env.RUNNER_TEMP,prefix,'node_modules/claude-mem/dist/npx-cli/index.js')
    const home = join(process.env.USERPROFILE, prefix+' '+mode)
    const data = join(home,'.claude-mem')
    const env = {...process.env,TEST_HANDLE:mode,HOME:home,USERPROFILE:home,
      CLAUDE_MEM_DATA_DIR:data, CLAUDE_MEM_ENV_FILE:join(data,'.env'), CLAUDE_CONFIG_DIR:join(home,'.claude'),
      LOCALAPPDATA:join(home,'AppData','Local'),APPDATA:join(home,'AppData','Roaming'),
      CLAUDE_MEM_TELEMETRY:'1',CLAUDE_MEM_TELEMETRY_DEBUG:'1', CLAUDE_MEM_TELEMETRY_HOST:'http://127.0.0.1:1',
      CLAUDE_MEM_TELEMETRY_KEY:'fixture', DO_NOT_TRACK:'0'}
    for (const dir of [data,env.LOCALAPPDATA,env.APPDATA,env.CLAUDE_CONFIG_DIR]) mkdirSync(dir,{recursive:true})
    for (const k in env) if (/^(?:http_proxy|https_proxy|all_proxy|no_proxy|node_options|node_use_env_proxy)$/i.test(k)) delete env[k]
    console.log('Handle test',prefix,mode)
    const res=spawnSync(process.execPath,['--require',hook,cli,'install','--setup','defer','--runtime','worker','--no-auto-start'],{env,cwd:home,encoding:'utf8',timeout:220000})
    const log=res.stdout+'\n'+res.stderr
    console.log(log.split(/\r?\n/).filter(x=>/Windows (actual handle|rename returned|cleanup returned|promoted)|Installation Aborted|Underlying error|unknown option/.test(x)).join('\n'))
    const facts=log.split(/\r?\n/).filter(x=>x.includes('[telemetry] {')).map(x=>JSON.parse(x.slice(x.indexOf('[telemetry] ')+12)))
    const event=facts.find(x=>['install_failed','install_completed'].includes(x.event))
    const bin=join(home,'.bun','bin'), exe=join(bin,'bun.exe')
    const working=existsSync(exe) && spawnSync(exe,['--version'],{encoding:'utf8'}).status===0
    console.log('Result',prefix,mode,'exit',res.status,event?.event,event?.properties.error_category,event?.properties.stage,'Bun runs?',working)
    assert(log.includes('Windows actual handle held: '+mode))
    assert(log.includes('Windows rename returned')||log.includes('Windows cleanup returned')||mode==='directory')
    if(res.status!==0 && prefix==='candidate' && mode!=='persistent') console.log(log.split('\n').filter(x=>!x.includes('telemetry')).slice(-18).join('\n'))
    if(mode==='persistent') {
      assert.equal(res.status,1)
      assert.equal(event.properties.stage,'runtime_filesystem')
      assert.equal(working,false)
    } else if(prefix==='17.21.0') {
      assert.equal(res.status,1)
      assert.equal(event.properties.error_category,'bun-missing-after-install')
      assert.equal(working,mode==='directory')
    } else {
      assert.equal(res.status,0)
      assert(working)
      // Deferred setup intentionally returns before install_completed.
      const state = JSON.parse(readFileSync(join(data,'setup-state.json'),'utf8'))
      assert.equal(state.install.status,'waiting')
      assert(!facts.some(e=>e.event==='install_failed'))
      console.log('Verified deferred setup is waiting, no abort event, executable runnable.')
      assert(!readdirSync(bin).some(x=>x.startsWith('.runtime-')))
    }
  }
}
