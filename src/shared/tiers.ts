/** The paid plans, each for 30 days. Change prices (in paise) and limits here; a plan that is already paid keeps its own. */
export const DAYS = 30
/** Free for each user with a login, each day. The server's one Groq key is shared by all: about 2 hours and 100 requests a day in total. */
export const FREE_DAY = { seconds: 3600, requests: 30 }
export const TIERS = [
  { id: 'pro', name: 'Pro', price: 129_900, seconds: 20 * 3600, requests: 1500, bot: 5 * 3600 },
  { id: 'plus', name: 'Pro Plus', price: 249_900, seconds: 50 * 3600, requests: 4000, bot: 15 * 3600 }
] as const
/** As the Plans page shows them. */
export const OFFERS = TIERS.map((t) => ({ id: t.id as string, name: t.name as string, price: t.price as number, hours: t.seconds / 3600, questions: t.requests as number, bot: t.bot / 3600 }))
