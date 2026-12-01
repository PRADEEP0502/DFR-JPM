import serverless from 'serverless-http';
import { handleRequest } from '../../server.js';

// Runs the same API handler as server.js (auth, users, tally, filing, ERP proxy)
// as a Netlify Function. Requires MONGODB_URI and SESSION_SECRET in Netlify env vars.
const PREFIX = '/.netlify/functions/api';

export const handler = serverless(handleRequest, {
  request(req) {
    if (req.url.startsWith(PREFIX)) req.url = '/api' + req.url.slice(PREFIX.length);
  },
});
