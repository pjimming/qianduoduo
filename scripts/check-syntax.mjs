import { readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const files = ['server.js']
for (const directory of ['lib', 'server', 'scripts']) {
  for (const file of readdirSync(directory, { recursive: true })) {
    if (/\.[cm]?js$/.test(file)) files.push(directory + '/' + file)
  }
}
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' })
  if (result.status !== 0) process.exit(1)
}
