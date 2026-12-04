import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
    plugins: [react()],
    base: './',
    build: {
        outDir: 'dist',
        assetsDir: 'assets',
        ...(process.env.TIMESTAMP_STAMP_BENCH==='1'?{rollupOptions:{input:{main:'index.html',bench:'tests/native-stamp-bench.html'}}}:{}),
    },
    server: {
        host: true,
        port: 5173,
    },
})
