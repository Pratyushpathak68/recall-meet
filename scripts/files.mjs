// The app encrypts its files. Test scripts start it with this known key, so they can look inside.
import { Safe } from '../src/main/safe.ts'

process.env.RECALL_TEST_KEY = '07'.repeat(32)
const safe = new Safe(Buffer.from(process.env.RECALL_TEST_KEY, 'hex'))
export const readMeeting = (path) => safe.readText(path)
/** Only the sound, without a WAV header. */
export const readSound = (path) => safe.readSound(path)
