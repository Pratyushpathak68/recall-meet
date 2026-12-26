import type { Plan } from './types'

/** The paid plans, each for 30 days. Change prices (in paise) and limits here; a plan that is already paid keeps its own. */
export const DAYS = 30
/** After that a login needs a plan for new text and AI. Recording and everything already made stay free. */
export const TRIAL_DAYS = 3
/** Free for each user with a login, each day. The server's one Groq key is shared by all: about 2 hours and 100 requests a day in total. */
export const FREE_DAY = { seconds: 3600, requests: 30 }
export const TIERS = [
  { id: 'pro', name: 'Pro', price: 129_900, seconds: 20 * 3600, requests: 1500, bot: 5 * 3600 },
  { id: 'plus', name: 'Pro Plus', price: 249_900, seconds: 50 * 3600, requests: 4000, bot: 15 * 3600 }
] as const
/** One more piece of sound can be this long, so less than that is as good as nothing. */
const PIECE = 90
/**
 * Why new text or AI has to wait. trial: the free days are over. today: the free day is used up. plan: the paid plan is
 * used up. off: there is a paid plan, but this device does not use it yet. null: nothing is missing.
 */
export function needsPlan(p: Pick<Plan, 'free' | 'pro'> | null, usePro: boolean, now = Date.now()): 'trial' | 'today' | 'plan' | 'off' | null {
  if (!p) return null
  const empty = (x: { secondsLeft: number; requestsLeft: number }): boolean => x.secondsLeft < PIECE || x.requestsLeft < 1
  const paid = p.pro && p.pro.until > now ? p.pro : null
  if (paid && usePro) return empty(paid) ? 'plan' : null
  if (!p.free) return null
  const why = p.free.until !== undefined && p.free.until <= now ? 'trial' : empty(p.free) ? 'today' : null
  return why && paid ? 'off' : why
}
/** As the Plans page shows them. */
export const OFFERS = TIERS.map((t) => ({ id: t.id as string, name: t.name as string, price: t.price as number, hours: t.seconds / 3600, questions: t.requests as number, bot: t.bot / 3600 }))
