type Docker = (...args:string[])=>string

// Each invocation starts empty. No previous test gate can confer reset authority.
export function disposable(project:string,docker:Docker,ci:boolean) {
  if (!(ci ? project==='personal-finance-schema-test' : /^pf-dev020-[a-f0-9]{24}$/.test(project))) throw Error('PF_TEST_project')
  const db='supabase_db_'+project
  function engine() {
    const socket=docker('context','inspect','--format','{{.Endpoints.docker.Host}}')
    if (process.env.DOCKER_HOST || !/^(?:npipe:\/\/\/\/\.\/pipe\/(?:docker_engine|dockerDesktopLinuxEngine)|unix:\/\/\/var\/run\/docker\.sock)$/.test(socket))
      throw Error('PF_TEST_local_socket')
    const id=docker('info','--format','{{.ID}}')
    if (!id) throw Error('PF_TEST_daemon')
    return socket+' '+id
  }
  const initial=engine()
  function inventory() {
    if (engine()!==initial) throw Error('PF_TEST_engine_changed')
    return [['ps','-a'],['volume','ls'],['network','ls']].map(args=>{
      const format=args[0]==='ps'?'{{.Names}}':'{{.Name}}'
      const names=docker(...args,'--format',format).split(/\r?\n/).filter(n=>n.endsWith('_'+project) || n===project)
      const tagged=docker(...args,'--filter','label=com.supabase.cli.project='+project,'--format',format)
      for (const n of tagged.split(/\r?\n/)) if (n && !names.includes(n)) throw Error('PF_TEST_foreign_label')
      return names.sort()
    })
  }
  function empty() {
    if (inventory().some(group=>group.length)) throw Error('PF_TEST_preexisting_resources')
  }
  empty()
  let proof=''
  let stable=''
  function inspect(afterReset:boolean) {
    const groups=inventory()
    const [containers,volumes,networks]=groups
    if (!containers?.includes(db) || !volumes?.includes(db) || networks?.length!==1 ||
      groups.some(group=>group.some(n=>!n.startsWith('supabase_')))) throw Error('PF_TEST_inventory')
    const network=networks[0]!
    const networkId=docker('network','inspect','--format','{{.Id}}',network)
    const container=docker('inspect','--format','{{.Id}} {{.State.Running}} {{range .Mounts}}{{.Name}}:{{.Destination}} {{end}}',db)
    const volume=docker('volume','inspect','--format','{{.Driver}} {{json .Options}} {{.CreatedAt}} {{.Mountpoint}}',db)
    const attached=docker('inspect','--format','{{range .NetworkSettings.Networks}}{{.NetworkID}}{{end}}',db)
    if (!/^[a-f0-9]{64}$/.test(networkId) || attached!==networkId || !/^[a-f0-9]{64} true /.test(container)
      || !container.split(' ').includes(db+':/var/lib/postgresql/data') || !/^local (null|\{\}) \S+ \S+/.test(volume))
      throw Error('PF_TEST_binding')
    const boundary=JSON.stringify([networkId,groups])
    const identity=JSON.stringify([container,volume])
    if (stable && (stable!==boundary || (!afterReset && proof!==identity))) throw Error('PF_TEST_replaced')
    stable=boundary
    proof=identity
  }
  return {
    start(start:()=>void) {
      if (proof) throw Error('PF_TEST_repeated_start')
      empty()
      start()
      inspect(false)
      console.log('DEV-020 disposable ownership: empty preflight, local daemon, network, running DB and local data volume verified.')
    },
    reset(reset:()=>void) {
      if (!proof) throw Error('PF_TEST_unowned')
      inspect(false)
      reset()
      // Supabase replaces the DB container and volume within the same network.
      inspect(true)
      console.log('DEV-020 authorized reset and verified replacement on the original network.')
    },
    stop(stop:()=>void) {
      if (!proof) throw Error('PF_TEST_unowned')
      inspect(false)
      stop()
      proof=''
      empty()
      console.log('DEV-020 disposable containers, volumes and network removed.')
    },
  }
}
