export const branch = 'dev-011-ci'
export const repository = 'glebianenko-tech/personal-finance'
export const project = 'personal-finance-dev011-preview'
export const reservedBranch = 'production-disabled'

// The Supabase SDK contains a literal prefix in its key-type check.
export function hasSecret(text: string) {
  return /sb_secret_[\w-]|sbp_[a-z0-9]{24}|gh[pousr]_[a-z0-9]{20}|github_pat_|postgres(?:ql)?:\/\/|eyJ[\w-]+\.[\w-]+\./i.test(text)
}

type Run = {
  head_branch: string; head_sha: string; event: string; path: string; status: string
  conclusion: string | null; head_repository: { full_name: string }; id: number
}
type Job = { name: string; conclusion: string | null; head_sha: string }

export function passed(run: Run, jobs: Job[], sha: string) {
  return /^[a-f0-9]{40}$/.test(sha) && run.head_branch === branch && run.head_sha === sha &&
    run.event === 'push' && run.path === '.github/workflows/ci.yml' &&
    run.head_repository.full_name === repository && run.status === 'completed' && run.conclusion === 'success' &&
    ['application', 'database'].every(name => jobs.some(j => j.name === name)) &&
    jobs.every(j => j.conclusion === 'success' && j.head_sha === sha)
}

async function github(path: string) {
  const result = await fetch('https://api.github.com/repos/' + repository + path, {
    redirect: 'error', signal: AbortSignal.timeout(15000), headers: { 'Cache-Control': 'no-cache' },
  })
  if (!result.ok) throw new Error('GitHub API недоступен')
  return result.json()
}

export async function requireCI(sha: string) {
  const head = await github('/branches/' + branch)
  const runs = await github('/actions/workflows/ci.yml/runs?branch=' + branch + '&event=push&per_page=1')
  const run: Run | undefined = runs.workflow_runs[0]
  if (!run || head.commit.sha !== sha || run.head_sha !== sha || !Number.isSafeInteger(run.id)) {
    throw new Error('Нет CI для текущего коммита рабочей ветки')
  }
  const result = await github('/actions/runs/' + run.id + '/jobs?filter=latest&per_page=100')
  if (result.total_count !== result.jobs.length || !passed(run, result.jobs, sha)) {
    throw new Error('CI не завершён успешно')
  }
  return run.id
}

export function previewOnly(info: {
  name: string; production_branch: string; source?: unknown; canonical_deployment?: unknown
}) {
  return info.name === project && info.production_branch === reservedBranch &&
    !info.source && !info.canonical_deployment
}
