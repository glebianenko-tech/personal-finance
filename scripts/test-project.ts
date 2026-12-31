import { randomBytes } from 'node:crypto'

// Only the read-only integration probe receives the parent's generated name.
export const testProject = process.env.CI ? 'personal-finance-schema-test'
  : 'pf-dev020-'+randomBytes(12).toString('hex')

export function probeProject(name:string|undefined) {
  if (!name || !(process.env.CI ? name==='personal-finance-schema-test' : /^pf-dev020-[a-f0-9]{24}$/.test(name))) {
    throw Error('PF_TEST_probe_project')
  }
  return name
}
