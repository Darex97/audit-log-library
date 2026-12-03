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
      external: ['exceljs', 'jszip', '@microsoft/signalr'],
      output: {
        globals: {
          'exceljs': 'ExcelJS',
          'jszip': 'JSZip',
          '@microsoft/signalr': 'signalR'
        }
      },
    },
    outDir: 'dist',
    // Clean stale artifacts on each build; vite-plugin-dts below writes the
    // .d.ts files in the same build, so nothing else needs to run after it.
    emptyOutDir: true
  },
  plugins: [
    dts({ insertTypesEntry: true })
  ]
});