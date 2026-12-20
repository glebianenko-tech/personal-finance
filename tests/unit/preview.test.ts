import { expect, it } from 'vitest'
import { branch, hasSecret, passed, previewOnly, project, repository, reservedBranch } from '../../scripts/preview-gate'

it('distinguishes the SDK prefix check from an embedded secret', () => {
  const prefix = 'sb_secret_'
  expect(hasSecret('key.startsWith("' + prefix + '")')).toBe(false)
  expect(hasSecret(prefix + 'fixture')).toBe(true)
})

const sha = 'a'.repeat(40)
const run = {
  head_branch: branch, event: 'push', head_sha: sha, path: '.github/workflows/ci.yml',
  head_repository: { full_name: repository }, status: 'completed', conclusion: 'success', id: 1,
}
const jobs = ['application', 'database'].map(name => ({ name, conclusion: 'success', head_sha: sha }))

it('requires a completed push CI for the exact working branch, repo and SHA', () => {
  expect(passed(run, jobs, sha)).toBe(true)
  for (const change of [
    { head_branch: 'main' }, { event: 'pull_request' }, { event: 'workflow_dispatch' },
    { head_repository: { full_name: 'fork' } }, { head_sha: 'b'.repeat(40) }, { path: 'other' },
    { conclusion: 'failure' }, { status: 'in_progress' }, { conclusion: null },
  ]) expect(passed({ ...run, ...change }, jobs, sha)).toBe(false)
})

it('rejects missing, skipped, failed or mismatched jobs', () => {
  expect(passed(run, jobs.slice(1), sha)).toBe(false)
  expect(passed(run, jobs.slice(0, 1), sha)).toBe(false)
  for (const change of [{ conclusion: 'skipped' }, { conclusion: 'failure' }, { head_sha: 'other' }]) {
    expect(passed(run, jobs.map(job => ({ ...job, ...change })), sha)).toBe(false)
  }
})

it('requires an isolated direct upload project with an unused production branch', () => {
  const valid = { name: project, production_branch: reservedBranch }
  expect(previewOnly(valid)).toBe(true)
  for (const change of [
    { name: 'another-project' }, { production_branch: branch }, { production_branch: 'main' },
    { canonical_deployment: {} }, { source: { type: 'github' } },
  ]) expect(previewOnly({ ...valid, ...change })).toBe(false)
})
