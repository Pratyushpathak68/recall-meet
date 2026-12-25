// Makes release/start-server.sh for AWS CloudShell from the keys in .env. The file holds keys: never share it.
// It starts the server on the Lightsail service "recall-meet", and deletes itself there.
// Run: npm run server:aws      after a change of a key: run it and start it in CloudShell again.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'

const env = parseEnv(readFileSync('.env', 'utf8'))
const must = ['MONGODB_URI', 'GROQ_API_KEY', 'ONLINE_RECALL_DATA_KEY']
const missing = must.filter((k) => !env[k]?.trim())
if (missing.length) throw new Error(`Missing in .env: ${missing.join(', ')}`)
const set = {
  RECALL_ORIGINS: 'https://recall-meet.amplify.app', RECALL_PROXIES: '1', RECALL_DB: 'recallmeet_online',
  RECALL_DATA_KEY: env.ONLINE_RECALL_DATA_KEY.trim()
}
for (const k of ['MONGODB_URI', 'GROQ_API_KEY', 'ELEVENLABS_API_KEY', 'ANTHROPIC_API_KEY', 'OWNER_EMAILS', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET']) if (env[k]?.trim()) set[k] = env[k].trim()
const deployment = {
  serviceName: 'recall-meet',
  containers: { server: { image: 'ghcr.io/pratyushpathak68/recall-meet:latest', environment: set, ports: { 8787: 'HTTP' } } },
  publicEndpoint: { containerName: 'server', containerPort: 8787, healthCheck: { path: '/api/health', successCodes: '200', intervalSeconds: 10, timeoutSeconds: 5, healthyThreshold: 2, unhealthyThreshold: 5 } }
}
// base64: a key can hold signs that the shell would read as its own.
const data = Buffer.from(JSON.stringify(deployment)).toString('base64')
const sh = `#!/bin/bash
# Holds keys. It deletes itself when it is done.
umask 077
ME="$0"; F=$(mktemp); trap 'rm -f "$F" "$ME"' EXIT
one() { aws lightsail get-container-services --region ap-south-1 --service-name recall-meet --query "containerServices[0].$1" --output text; }
URL=$(one url); [[ "$URL" == https://* ]] || { echo "The service recall-meet was not found."; exit 1; }
URL="\${URL%/}"
echo "Address: $URL"
for i in $(seq 1 60); do S=$(one state); [[ "$S" == READY || "$S" == RUNNING ]] && break; echo "The service is $S, waiting"; sleep 10; done
echo ${data} | base64 -d | URL="$URL" python3 -c 'import json,os,sys; d=json.load(sys.stdin); d["containers"]["server"]["environment"]["RECALL_PUBLIC_URL"]=os.environ["URL"]; json.dump(d,sys.stdout)' > "$F"
# The answer of AWS repeats the keys, so it is not shown.
aws lightsail create-container-service-deployment --region ap-south-1 --cli-input-json "file://$F" > /dev/null || { echo "AWS did not accept it."; exit 1; }
echo "Starting. This takes a few minutes."
for i in $(seq 1 60); do
  sleep 10
  N=$(one nextDeployment.state); C=$(one currentDeployment.state)
  if curl -sf -m 5 "$URL/api/health" | grep -q '"ok":true' && [[ "$N" == None ]]; then echo "DONE. The server is online: $URL"; exit 0; fi
  if [[ "$N" == FAILED || ( "$N" == None && "$C" != ACTIVE ) ]]; then break; fi
done
echo "It did not start. The last lines of its log:"
aws lightsail get-container-log --region ap-south-1 --service-name recall-meet --container-name server --query 'logEvents[-15:].message' --output text | tr '\\t' '\\n'
exit 1
`
mkdirSync('release', { recursive: true })
writeFileSync('release/start-server.sh', sh)
console.log(`Made release/start-server.sh with ${Object.keys(set).length} settings: ${Object.keys(set).join(', ')}`)
