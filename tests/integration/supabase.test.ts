import { probeProject } from '../../scripts/test-project'
import { spawnSync } from 'node:child_process'
import { loadEnv } from 'vite'
import { beforeAll, expect, it } from 'vitest'
import { clientProvider } from '@/lib/supabase/client'
import { checkLocalApi } from './probe'

// Use the same public settings as local Vite. Validate before any I/O to services.
const env = loadEnv('development', process.cwd(), 'VITE_')
beforeAll(() => {
  clientProvider('local', env)()
})

it('receives PostgREST OpenAPI with the local publishable key', async () => {
  await checkLocalApi(env)
}, 7000)

it('executes SELECT 1 as anon in the local database', () => {
  // Pin Docker to a local socket even if the active context points to a remote host.
  const socket = process.platform === 'win32' ? 'npipe:////./pipe/docker_engine' : 'unix:///var/run/docker.sock'
  const db = process.env.PF_SCHEMA_TEST === '1' ? 'supabase_db_'+probeProject(process.env.PF_PROBE_PROJECT) : 'supabase_db_personal-finance'
  const result = spawnSync('docker', [
    '--host', socket, 'exec', db,
    'psql', '-XAtq', '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1',
    '-c', 'BEGIN READ ONLY; SET LOCAL ROLE anon; SELECT 1; ROLLBACK;',
  ], { encoding: 'utf8', timeout: 5000, windowsHide: true })
  expect(result.status, 'Проверьте Docker Desktop и npm run db:status').toBe(0)
  expect(result.stdout.trim() === '1').toBe(true)
}, 7000)
