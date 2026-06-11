import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';

export default defineConfig({
  build: {
    lib: {
      entry: 'src/index.ts',
      name: 'AuditLogLib',
      formats: ['es', 'umd'],
      fileName: (format) => format === 'umd' ? 'index.umd.js' : 'index.js'
    },
    rollupOptions: {
      external: ['exceljs', 'jszip', 'file-saver', '@microsoft/signalr'],
      output: {
        globals: {
          'exceljs': 'ExcelJS',
          'jszip': 'JSZip',
          'file-saver': 'saveAs',
          '@microsoft/signalr': 'signalR'
        }
      },
    },
    outDir: 'dist',
    // Clean stale artifacts on each build. Safe because `prepublishOnly` runs
    // `build` (vite, emits JS here) before `build:types` (tsc, emits .d.ts).
    emptyOutDir: true
  },
  plugins: [
    dts({ insertTypesEntry: true })
  ]
});