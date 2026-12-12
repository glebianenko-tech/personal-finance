import { defineConfig, mergeConfig } from 'vitest/config'
import viteConfig from './vite.config.ts'

export default defineConfig(env => mergeConfig(viteConfig(env), {
  test: {
    environment: 'node',
    include: env.mode === 'integration'
      ? ['tests/integration/**/*.test.ts']
      : ['tests/unit/**/*.test.{ts,tsx}'],
  },
}))
