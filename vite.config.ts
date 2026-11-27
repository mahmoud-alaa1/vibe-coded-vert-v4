import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// base './' keeps the build portable: it works from any sub-path or static host.
export default defineConfig({ plugins: [react()], base: './' })
