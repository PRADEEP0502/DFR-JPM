// Vercel Serverless Function: runs the same API handler as server.js
// (auth, users, tally, filing, ERP proxy) for every /api/* route.
// Requires MONGODB_URI and SESSION_SECRET in Vercel Environment Variables.
import { handleRequest } from '../server.js';

export const config = { maxDuration: 30 };

export default handleRequest;
