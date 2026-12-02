import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

if (process.env.CI) process.exit(0)
if (!existsSync('.git')) process.exit(0)

// Run husky's own bin through node so a `prepare` triggered by any package manager
// (including a git install via npm) works without pnpm on PATH. husky is a
// devDependency, so skip quietly when it is absent.
const huskyBin = join('node_modules', 'husky', 'bin.js')
if (!existsSync(huskyBin)) process.exit(0)
const res = spawnSync(process.execPath, [huskyBin], { stdio: 'inherit' })
process.exit(res.error || res.status === null ? 1 : (res.status ?? 1))
