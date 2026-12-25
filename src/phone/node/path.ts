/** The few parts of node:path that the shared code uses, for a phone. */
export const join = (...parts: string[]): string => parts.join('/').replace(/\/+/g, '/')
export const basename = (p: string): string => p.slice(p.lastIndexOf('/') + 1)
export const dirname = (p: string): string => p.slice(0, Math.max(0, p.lastIndexOf('/')))
