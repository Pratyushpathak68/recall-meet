import { Buffer } from 'buffer/'
// First of all: the shared code uses Buffer while it loads.
Object.assign(globalThis, { Buffer })
