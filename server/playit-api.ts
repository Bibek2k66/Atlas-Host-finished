import fs from 'fs';

const API = 'https://api.playit.gg';

export function readPlayitSecret(secretPath: string): string | null {
  try {
    const raw = fs.readFileSync(secretPath, 'utf8').trim();
    if (!raw) return null;
    const m = raw.match(/secret_key\s*=\s*"([^"]+)"/);
    return (m ? m[1] : raw).trim();
  } catch {
    return null;
  }
}

async function call(secret: string, route: string, body: unknown = {}): Promise<any> {
  const res = await fetch(API + route, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `agent-key ${secret}`,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`playit ${route} HTTP ${res.status}: ${text.slice(0, 200)}`);
  }
  if (json?.status === 'success') return json.data;
  throw new Error(`playit ${route} ${json?.status}: ${JSON.stringify(json?.data).slice(0, 200)}`);
}
