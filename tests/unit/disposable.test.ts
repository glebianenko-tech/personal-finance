import { expect,it,vi } from 'vitest'
import { disposable } from '../../scripts/disposable'

const project='pf-dev020-'+'a'.repeat(24)
const db='supabase_db_'+project
function fixture() {
  const values={
    socket:'unix:///var/run/docker.sock',daemon:'local',container:'',volume:'',network:'',label:'',
    id:'1'.repeat(64),networkId:'2'.repeat(64),mount:db,driver:'local null',created:'today',
  }
  const docker=(...args:string[])=>{
    if (args.includes('--filter')) return values.label
    const cmd=args.slice(0,2).join(' ')
    if (cmd==='ps -a') return values.container
    if (cmd==='volume ls') return values.volume
    if (cmd==='network ls') return values.network
    if (cmd==='context inspect') return values.socket
    if (args[0]==='info') return values.daemon
    if (cmd==='network inspect') return values.networkId
    if (cmd==='volume inspect') return values.driver+' '+values.created+' /data'
    if (args[0]==='inspect') return args[2]?.includes('NetworkID') ? values.networkId :
      values.id+' true '+values.mount+':/var/lib/postgresql/data'
    throw Error('unexpected Docker command')
  }
  const create=()=>disposable(project,docker,false)
  const start=()=>{ values.container=db; values.network='supabase_network_'+project; values.volume=db }
  return {values,docker,create,start}
}

it('never accepts a persistent project, remote socket or existing resource including stopped containers',()=>{
  const {docker}=fixture()
  for (const name of ['personal-finance','personal-finance-schema-test','personal-finance-uat019','production','preview']) {
    expect(()=>disposable(name,docker,false)).toThrow()
  }
  for (const change of [{socket:'tcp://remote'},{container:db},{network:'supabase_network_'+project},{volume:db},{label:'unrelated'}]) {
    const {create,values}=fixture()
    Object.assign(values,change)
    expect(create).toThrow()
  }
})

it('rejects pre-start collisions, skipped startup and changed resource identities without reset or cleanup',()=>{
  const {create,values}=fixture()
  const guard=create()
  const unsafe=vi.fn()
  expect(()=>guard.reset(unsafe)).toThrow()
  values.volume=db
  expect(()=>guard.start(unsafe)).toThrow()
  for (const change of [{id:'3'.repeat(64)},{created:'other'},{mount:'main'},{daemon:'other'},
    {networkId:'4'.repeat(64)},{driver:'local {"device":"/main"}'},{volume:''},{container:''},{socket:'ssh://remote'}]) {
    const f=fixture()
    const run=f.create()
    run.start(f.start)
    Object.assign(f.values,change)
    expect(()=>run.reset(unsafe)).toThrow()
    expect(()=>run.stop(unsafe)).toThrow()
  }
  expect(unsafe).not.toHaveBeenCalled()
})

it('refreshes DB identity only through an authorized reset and requires empty cleanup before another gate',()=>{
  const f=fixture()
  const guard=f.create()
  guard.start(f.start)
  guard.reset(()=>{ f.values.id='8'.repeat(64); f.values.created='later' })
  expect(f.create).toThrow()
  guard.reset(()=>{})
  guard.stop(()=>{ f.values.container=f.values.volume=f.values.network='' })
  expect(()=>guard.reset(()=>{})).toThrow()
  expect(f.create).not.toThrow()
})
