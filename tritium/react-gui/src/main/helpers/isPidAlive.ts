/**
 * Whether a process is still running. EPERM means it exists but belongs to
 * another user -- alive as far as this check is concerned.
 */
export function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}
