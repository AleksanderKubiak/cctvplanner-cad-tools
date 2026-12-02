declare module 'libredwg-glue' {
  const createModule: (opts?: Record<string, unknown>) => Promise<{
    FS: { writeFile(p: string, d: Uint8Array): void; readFile(p: string): Uint8Array; unlink(p: string): void };
    dwg_write_dxf(input: string, output: string): number;
  }>;
  export default createModule;
}
declare module 'libredwg-binary?url' { const url: string; export default url; }
