// Vercel Serverless Function: runs the same API handler as server.js
// (auth, users, tally, filing, ERP proxy) for every /api/* route.
// vercel.json rewrites /api/<path> to /api/index?__p=<path>; the original path is restored here.
// Requires MONGODB_URI and SESSION_SECRET in Vercel Environment Variables.
import { handleRequest } from '../server.js';

export const config = { maxDuration: 30 };

export default function handler(req, res) {
  const u = new URL(req.url, 'http://localhost');
  const p = u.searchParams.get('__p');
  if (p !== null) {
    u.searchParams.delete('__p');
    req.url = '/api/' + p + u.search;
  }
  return handleRequest(req, res);
}
