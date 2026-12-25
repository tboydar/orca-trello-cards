/** The two parts of Node the worker uses, so type checks need no packages. */
declare const process: {
  readonly platform: string
  /** Set by Electron: the running app's own files. */
  readonly resourcesPath?: string
  /** Orca names the same folder here for a worker it runs without Electron, as 1.4.320 does. */
  readonly env: { readonly ORCA_APP_RESOURCES_PATH?: string }
}

declare module 'node:child_process' {
  export function execFile(
    file: string,
    args: readonly string[],
    options: { maxBuffer?: number; timeout?: number; windowsHide?: boolean },
    callback: (error: Error | null, stdout: string, stderr: string) => void
  ): { readonly pid?: number }
}
