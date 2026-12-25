import dns from 'node:dns'
import { MongoClient } from 'mongodb'

/** Connects, trying again when the network or Atlas drops the first tries. */
export async function connect(uri: string, tries = 8): Promise<MongoClient> {
  // Node sometimes finds only a local address lookup that does not answer.
  if (dns.getServers().every((s) => s.startsWith('127.'))) dns.setServers(['8.8.8.8', '1.1.1.1'])
  for (let i = 1; ; i++) {
    // Few connections, kept open: each new one can be refused on a network with changing addresses.
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 6000, maxPoolSize: 5 })
    try {
      return await client.connect()
    } catch (e) {
      await client.close().catch(() => {})
      const kind = (e as Error).name
      // The message can hold the address, so only the kind is shown. A wrong password will not get better.
      if (i >= tries || kind === 'MongoServerError' || kind === 'MongoParseError') throw new Error(`Could not connect to MongoDB (${kind}). Check the internet, the password, and Network Access in Atlas.`)
      await new Promise((r) => setTimeout(r, 1000))
    }
  }
}
