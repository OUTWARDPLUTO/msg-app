// server.js — MSG API (Express). Hardened payment + AI proxy.
//
// Security model
//  - Every /api/* route (except /health and the signed Razorpay webhook) requires a Firebase ID token
//    (Authorization: Bearer <idToken>). The caller's uid comes from the verified token, never from the body.
//  - Pricing AND the purchased plan are fixed server-side when the order is created and stored in
//    paymentOrders/{orderId}. verify-payment/webhook look the plan up from that record, so a ₹149 payment
//    can never be redeemed as a yearly plan, and an order can only be redeemed by the user who created it.
//  - Fulfilment is idempotent (transaction on the order doc): replaying a signature/webhook cannot
//    extend the subscription twice or rotate the gym code.
//  - Secrets must be configured; there are no placeholder fallbacks (fail closed).
//
// Env: FIREBASE_SERVICE_ACCOUNT_BASE64, RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET,
//      OR_KEY (OpenRouter), ALLOWED_ORIGINS (comma separated, optional), PORT

'use strict';
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');

const PLANS = {
  trial:   { amount: 14900,  days: 7 },
  monthly: { amount: 49900,  days: 30 },
  yearly:  { amount: 419900, days: 365 },
};
const DAY_MS = 86400000;
const AI_MODELS = new Set(['meta-llama/llama-3.3-70b-instruct:free']);
const GYM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const DEFAULT_ORIGINS = [
  'https://mysmartgains.app',
  'https://localhost',        // Capacitor Android WebView
  'capacitor://localhost',    // Capacitor iOS WKWebView
  'ionic://localhost',
  'http://localhost:3000',
  'http://localhost:5173',
];

function randomGymCode() {
  return Array.from({ length: 6 }, () => GYM_CODE_CHARS[crypto.randomInt(GYM_CODE_CHARS.length)]).join('');
}

function safeEqualHex(a, b) {
  try {
    const ba = Buffer.from(String(a), 'hex');
    const bb = Buffer.from(String(b), 'hex');
    return ba.length === bb.length && ba.length > 0 && crypto.timingSafeEqual(ba, bb);
  } catch { return false; }
}

function hmacHex(secret, data) {
  return crypto.createHmac('sha256', secret).update(data).digest('hex');
}

/** Tiny fixed-window in-memory rate limiter (per process; fine for a single Render instance). */
function makeLimiter() {
  const hits = new Map();
  return (key, max, windowMs, now = Date.now()) => {
    const rec = hits.get(key);
    if (!rec || now - rec.start >= windowMs) { hits.set(key, { start: now, n: 1 }); return true; }
    rec.n += 1;
    if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start >= windowMs) hits.delete(k);
    return rec.n <= max;
  };
}

/** Haversine distance in metres. */
function haversineMeters(lat1, lon1, lat2, lon2) {
  const R = 6371e3;
  const p1 = (lat1 * Math.PI) / 180;
  const p2 = (lat2 * Math.PI) / 180;
  const dp = ((lat2 - lat1) * Math.PI) / 180;
  const dl = ((lon2 - lon1) * Math.PI) / 180;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Tiny bounded TTL cache (max 200 entries). */
function makeCache(ttlMs = 15 * 60 * 1000, maxEntries = 200) {
  const map = new Map();
  return {
    get(key, t = Date.now()) {
      const hit = map.get(key);
      if (!hit) return undefined;
      if (t - hit.at >= ttlMs) { map.delete(key); return undefined; }
      return hit.val;
    },
    set(key, val, t = Date.now()) {
      if (map.size >= maxEntries) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
      map.set(key, { at: t, val });
    },
  };
}

/**
 * @param {object} deps
 * @param {object} deps.db            Firestore (Admin) instance or compatible fake
 * @param {(token:string)=>Promise<{uid:string}>} deps.verifyIdToken
 * @param {(uid:string)=>Promise<void>} [deps.deleteAuthUser]
 * @param {object} deps.razorpay      { orders: { create(opts) } }
 * @param {object} deps.env           process.env-like
 * @param {Function} [deps.fetchFn]
 * @param {()=>number} [deps.now]
 */
function createApp({ db, verifyIdToken, deleteAuthUser, razorpay, env = process.env, fetchFn = globalThis.fetch, now = Date.now }) {
  const app = express();
  app.disable('x-powered-by');
  const allow = makeLimiter();
  const proxyCache = makeCache();

  const origins = new Set([...DEFAULT_ORIGINS, ...String(env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean)]);
  app.use(cors({
    origin: (origin, cb) => cb(null, !origin || origins.has(origin)), // non-browser callers have no Origin
    methods: ['GET', 'POST', 'DELETE'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  }));
  app.use((_, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
    });
    next();
  });

  // ── Razorpay webhook (raw body, signature authenticated, no user token) ────
  app.post('/api/razorpay-webhook', express.raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
    const secret = env.RAZORPAY_WEBHOOK_SECRET;
    if (!secret || !db) return res.status(503).json({ error: 'Webhook not configured' });
    const sig = req.get('X-Razorpay-Signature');
    if (!Buffer.isBuffer(req.body) || !sig || !safeEqualHex(hmacHex(secret, req.body), sig)) {
      return res.status(400).json({ error: 'Invalid signature' });
    }
    try {
      const evt = JSON.parse(req.body.toString('utf8'));
      if (evt.event === 'payment.captured' || evt.event === 'order.paid') {
        const pay = evt.payload?.payment?.entity;
        const orderId = pay?.order_id || evt.payload?.order?.entity?.id;
        if (orderId && pay?.id) await fulfillOrder({ orderId, paymentId: pay.id, expectedUid: null });
      }
      res.json({ received: true });
    } catch (err) {
      console.error('Webhook error:', err.message);
      res.status(500).json({ error: 'Webhook processing failed' }); // Razorpay will retry; fulfilment is idempotent
    }
  });

  app.use(express.json({ limit: '100kb' }));

  app.get('/health', (_, res) => res.json({ status: 'ok', app: 'MSG API' }));

  // ── Authentication ────────────────────────────────────────────────────────
  async function requireAuth(req, res, next) {
    if (!verifyIdToken) return res.status(503).json({ error: 'Authentication service not configured' });
    const m = /^Bearer (.+)$/.exec(req.get('Authorization') || '');
    if (!m) return res.status(401).json({ error: 'Authentication required' });
    try {
      const decoded = await verifyIdToken(m[1]);
      req.uid = decoded.uid;
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired session' });
    }
  }
  const limit = (name, max, windowMs) => (req, res, next) =>
    allow(`${name}:${req.uid}`, max, windowMs, now()) ? next() : res.status(429).json({ error: 'Too many requests. Please slow down.' });

  // ── Subscription fulfilment (idempotent) ──────────────────────────────────
  async function uniqueGymCode() {
    for (let i = 0; i < 8; i++) {
      const code = randomGymCode();
      const clash = await db.collection('gyms').where('gymCode', '==', code).limit(1).get();
      if (clash.empty) return code;
    }
    throw new Error('Could not allocate gym code');
  }

  async function fulfillOrder({ orderId, paymentId, expectedUid }) {
    const candidateCode = await uniqueGymCode();
    const orderRef = db.doc(`paymentOrders/${orderId}`);
    return db.runTransaction(async (txn) => {
      const orderSnap = await txn.get(orderRef);
      if (!orderSnap.exists) { const e = new Error('Unknown order'); e.status = 404; throw e; }
      const order = orderSnap.data();
      if (expectedUid && order.uid !== expectedUid) { const e = new Error('Order does not belong to this account'); e.status = 403; throw e; }

      const gymRef = db.doc(`gyms/${order.gymId}`);
      const userRef = db.doc(`users/${order.uid}`);
      const [gymSnap, userSnap] = await Promise.all([txn.get(gymRef), txn.get(userRef)]);
      if (!gymSnap.exists || gymSnap.data().ownerUid !== order.uid) { const e = new Error('Gym not found for this owner'); e.status = 404; throw e; }

      if (order.status === 'paid') return { gymCode: gymSnap.data().gymCode, alreadyProcessed: true };

      const plan = PLANS[order.plan];
      const t = now();
      const prevExpiry = userSnap.exists ? userSnap.data().subscription?.expiresAt : null;
      const base = typeof prevExpiry === 'number' && prevExpiry > t ? prevExpiry : t; // renewals stack, never shorten
      const expiresAt = base + plan.days * DAY_MS;
      const gym = gymSnap.data();
      const gymCode = gym.gymCode || candidateCode; // renewals must NOT rotate the join code

      txn.update(orderRef, { status: 'paid', paymentId, paidAt: t });
      txn.set(userRef, { subscription: { status: 'active', plan: order.plan, activatedAt: t, expiresAt, earlyAdopter: true, lastOrderId: orderId } }, { merge: true });
      const gymUpdate = { plan: order.plan, gymCode };
      if (!gym.qrToken) gymUpdate.qrToken = `join_${gymCode}_${crypto.randomBytes(8).toString('hex')}`;
      txn.update(gymRef, gymUpdate);
      txn.set(db.doc(`gymCodes/${gymCode}`), { gymId: order.gymId, name: gym.name || '' }, { merge: true });
      return { gymCode, expiresAt, alreadyProcessed: false };
    });
  }

  const handleErr = (res, err, fallback) => {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error(fallback, err);
    res.status(500).json({ error: fallback });
  };

  // ── Payments ──────────────────────────────────────────────────────────────
  app.post('/api/create-order', requireAuth, limit('order', 10, 60000), async (req, res) => {
    try {
      if (!db || !razorpay) return res.status(503).json({ error: 'Payments not configured' });
      const { plan, gymId } = req.body || {};
      if (!Object.prototype.hasOwnProperty.call(PLANS, plan)) return res.status(400).json({ error: 'Invalid plan' });
      if (typeof gymId !== 'string' || !/^[A-Za-z0-9]{10,40}$/.test(gymId)) return res.status(400).json({ error: 'Invalid gym' });

      const gymSnap = await db.doc(`gyms/${gymId}`).get();
      if (!gymSnap.exists || gymSnap.data().ownerUid !== req.uid) return res.status(403).json({ error: 'You do not own this gym' });

      const amount = PLANS[plan].amount; // never taken from the client
      const order = await razorpay.orders.create({
        amount, currency: 'INR',
        receipt: `msg_${crypto.randomBytes(8).toString('hex')}`, // Razorpay limits receipt to 40 chars
        notes: { gymId, uid: req.uid, plan },
      });
      await db.doc(`paymentOrders/${order.id}`).set({ uid: req.uid, gymId, plan, amount, status: 'created', createdAt: now() });
      res.json({ orderId: order.id, amount: order.amount });
    } catch (err) { handleErr(res, err, 'Failed to create order'); }
  });

  app.post('/api/verify-payment', requireAuth, limit('verify', 20, 60000), async (req, res) => {
    try {
      const secret = env.RAZORPAY_KEY_SECRET;
      if (!secret || !db) return res.status(503).json({ error: 'Payments not configured' });
      const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body || {};
      if (![orderId, paymentId, signature].every(v => typeof v === 'string' && v.length > 0 && v.length < 200)) {
        return res.status(400).json({ error: 'Invalid payment payload' });
      }
      if (!safeEqualHex(hmacHex(secret, `${orderId}|${paymentId}`), signature)) {
        return res.status(400).json({ error: 'Invalid payment signature' });
      }
      const result = await fulfillOrder({ orderId, paymentId, expectedUid: req.uid });
      res.json({ success: true, gymCode: result.gymCode, alreadyProcessed: result.alreadyProcessed });
    } catch (err) { handleErr(res, err, 'Verification failed'); }
  });

  // ── AI proxy (authenticated, validated, rate limited, model-pinned) ───────
  app.post('/api/ai/chat', requireAuth, limit('ai-min', 6, 60000), limit('ai-day', 120, 86400000), async (req, res) => {
    const key = env.OR_KEY || env.VITE_OR_KEY;
    if (!key) return res.status(503).json({ error: 'AI is not configured' });
    const { model, max_tokens, messages, response_format } = req.body || {};
    if (!AI_MODELS.has(model)) return res.status(400).json({ error: 'Unsupported model' });
    if (!Array.isArray(messages) || messages.length < 1 || messages.length > 6 ||
        !messages.every(m => m && ['system', 'user', 'assistant'].includes(m.role) &&
                             typeof m.content === 'string' && m.content.length <= 8000)) {
      return res.status(400).json({ error: 'Invalid messages' });
    }
    const body = {
      model,
      max_tokens: Math.min(Number.isFinite(max_tokens) ? max_tokens : 1000, 2500),
      messages: messages.map(({ role, content }) => ({ role, content })),
    };
    if (response_format?.type === 'json_object') body.response_format = { type: 'json_object' };

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 45000);
    try {
      const r = await fetchFn('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        signal: ctl.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${key}`,
          'HTTP-Referer': 'https://mysmartgains.app',
          'X-Title': 'MSG - My Smart Gains',
        },
        body: JSON.stringify(body),
      });
      if (!r.ok) {
        await r.text().catch(() => {});
        return res.status(r.status === 429 ? 429 : 502).json({ error: 'AI provider error' });
      }
      res.json(await r.json());
    } catch (err) {
      res.status(err.name === 'AbortError' ? 504 : 502).json({ error: 'AI provider unavailable' });
    } finally { clearTimeout(timer); }
  });

  // ── Gym code lookup (avoids exposing full gyms docs to non-members) ──────
  app.post('/api/gyms/lookup', requireAuth, limit('gym-lookup', 10, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Database not configured' });
      const raw = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase() : '';
      if (!/^[A-Z0-9]{6}$/.test(raw)) return res.status(400).json({ error: 'Invalid gym code format' });

      const idxSnap = await db.doc(`gymCodes/${raw}`).get();
      if (idxSnap.exists) {
        const d = idxSnap.data();
        return res.json({ id: d.gymId, name: d.name || '' });
      }
      const snap = await db.collection('gyms').where('gymCode', '==', raw).limit(1).get();
      if (snap.empty) return res.status(404).json({ error: 'No gym found with that code' });
      const gDoc = snap.docs[0];
      const name = gDoc.data().name || '';
      await db.doc(`gymCodes/${raw}`).set({ gymId: gDoc.id, name }, { merge: true }).catch(() => {});
      res.json({ id: gDoc.id, name });
    } catch (err) { handleErr(res, err, 'Gym lookup failed'); }
  });

  // ── Server-verified attendance check-in (QR & GPS enforced here) ──────────
  app.post('/api/checkin', requireAuth, limit('checkin', 15, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Database not configured' });
      const { gymId, qrToken = null, lat = null, lng = null } = req.body || {};
      if (typeof gymId !== 'string' || !/^[A-Za-z0-9_-]{4,64}$/.test(gymId)) {
        return res.status(400).json({ error: 'Invalid gymId' });
      }

      const [userSnap, gymSnap] = await Promise.all([
        db.doc(`users/${req.uid}`).get(),
        db.doc(`gyms/${gymId}`).get(),
      ]);
      if (!userSnap.exists || userSnap.data().gymId !== gymId) {
        return res.status(403).json({ error: 'You are not a member of this gym' });
      }
      if (!gymSnap.exists) return res.status(404).json({ error: 'Gym not found' });

      const gymData = gymSnap.data();
      const settings = gymData.settings || {};

      if (settings.useGps === true) {
        if (typeof settings.latitude !== 'number' || typeof settings.longitude !== 'number') {
          return res.status(400).json({ error: 'Gym GPS coordinates are not configured.' });
        }
        if (typeof lat !== 'number' || typeof lng !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lng)) {
          return res.status(400).json({ error: 'Valid GPS location is required to check in.' });
        }
        const radius = Number(settings.gpsRadiusMeters) > 0 ? Number(settings.gpsRadiusMeters) : 150;
        const dist = haversineMeters(lat, lng, settings.latitude, settings.longitude);
        if (dist > radius) {
          return res.status(400).json({ error: `You are too far from the gym (${Math.round(dist)}m away). Must be within ${radius}m.` });
        }
      }

      if (settings.useQr === true) {
        if (typeof qrToken !== 'string' || qrToken.length === 0) {
          return res.status(400).json({ error: 'QR Code verification is required for this gym.' });
        }
        const isStaticMatch = settings.useStaticQr === true && qrToken === `static_${gymId}`;
        if (!isStaticMatch) {
          const activeQr = gymData.activeQrToken;
          if (!activeQr || !activeQr.token || activeQr.token !== qrToken) {
            return res.status(400).json({ error: 'Invalid QR Code. Scan the current code at reception.' });
          }
          const expRaw = activeQr.expiresAt;
          const expMs = expRaw?.toDate ? expRaw.toDate().getTime() : new Date(expRaw).getTime();
          if (!Number.isFinite(expMs) || now() > expMs) {
            return res.status(400).json({ error: 'QR Code has expired. Scan the new code at reception.' });
          }
        }
      }

      const tsMs = now();
      const tsDate = new Date(tsMs);
      const today = tsDate.toISOString().slice(0, 10);
      const logRef = db.doc(`attendance/${gymId}/logs/${req.uid}_${today}`);
      const actRef = db.doc(`activityLogs/${gymId}/events/checkin_${req.uid}_${today}`);
      const userRef = db.doc(`users/${req.uid}`);

      const result = await db.runTransaction(async (txn) => {
        const [logSnap, actSnap] = await Promise.all([txn.get(logRef), txn.get(actRef)]);
        if (logSnap.exists) return { alreadyCheckedIn: true, date: today };
        txn.set(logRef, { uid: req.uid, gymId, date: today, checkedInAt: tsDate, verified: true });
        if (!actSnap.exists) {
          txn.set(actRef, { uid: req.uid, gymId, type: 'checkin', points: 3, timestamp: tsDate, dateKey: today });
        }
        txn.set(userRef, {
          lastActiveAt: tsDate,
          inactivity: { lastNotifiedAt: null, notifCountThisMonth: 0, resetAt: tsDate },
        }, { merge: true });
        return { success: true, date: today };
      });
      res.json(result);
    } catch (err) { handleErr(res, err, 'Check-in failed'); }
  });

  // ── Nutrition & Exercise Search Proxies (keeps API keys off client bundle) ─
  const USDA_NUTRIENT_MAP = {
    1008: 'calories', 1003: 'protein', 1005: 'carbs', 1004: 'fat',
    1079: 'fiber', 1093: 'sodium', 1092: 'potassium', 1087: 'calcium',
    1089: 'iron', 1106: 'vitaminA', 1178: 'vitaminB12', 1162: 'vitaminC',
    1114: 'vitaminD', 1109: 'vitaminE', 1090: 'magnesium', 1095: 'zinc',
  };

  app.get('/api/nutrition/search', requireAuth, limit('nutrition', 20, 60000), async (req, res) => {
    const q = typeof req.query?.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 1 || q.length > 120) return res.status(400).json({ error: 'Query must be 1 to 120 characters' });
    const cacheKey = `nut:${q.toLowerCase()}`;
    const cached = proxyCache.get(cacheKey, now());
    if (cached) return res.json(cached);

    const usdaKey = env.USDA_KEY || env.VITE_USDA_KEY;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      if (usdaKey) {
        const url = `https://api.nal.usda.gov/fdc/v1/foods/search?query=${encodeURIComponent(q)}&api_key=${encodeURIComponent(usdaKey)}&dataType=Foundation,SR%20Legacy,Branded&pageSize=1`;
        const r = await fetchFn(url, { signal: ctl.signal });
        if (r.ok) {
          const data = await r.json();
          const f = data.foods?.[0];
          if (f) {
            const nutrients = {};
            (f.foodNutrients || []).forEach(n => {
              const key = USDA_NUTRIENT_MAP[n.nutrientId];
              if (key) nutrients[key] = Number(n.value) || 0;
            });
            const payload = { source: 'USDA', food: { description: f.description, nutrients } };
            proxyCache.set(cacheKey, payload, now());
            return res.json(payload);
          }
        }
      }
      const offUrl = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(q)}&search_simple=1&action=process&json=1&page_size=1`;
      const offR = await fetchFn(offUrl, { signal: ctl.signal });
      if (offR.ok) {
        const offData = await offR.json();
        const product = offData.products?.[0] || null;
        const payload = { source: 'OFF', product };
        proxyCache.set(cacheKey, payload, now());
        return res.json(payload);
      }
      res.json({ source: 'NONE', food: null, product: null });
    } catch (err) {
      res.status(err.name === 'AbortError' ? 504 : 502).json({ error: 'Nutrition lookup unavailable' });
    } finally { clearTimeout(timer); }
  });

  app.get('/api/exercises/search', requireAuth, limit('exercises', 20, 60000), async (req, res) => {
    const q = typeof req.query?.q === 'string' ? req.query.q.trim() : '';
    if (q.length < 1 || q.length > 100) return res.status(400).json({ error: 'Query must be 1 to 100 characters' });
    const cacheKey = `ex:${q.toLowerCase()}`;
    const cached = proxyCache.get(cacheKey, now());
    if (cached) return res.json(cached);

    const wgerKey = env.WGER_KEY || env.VITE_WGER_KEY;
    if (!wgerKey) return res.json({ suggestions: [] });

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetchFn(
        `https://wger.de/api/v2/exercise/search/?term=${encodeURIComponent(q)}&language=2&format=json`,
        { signal: ctl.signal, headers: { Authorization: `Token ${wgerKey}` } }
      );
      if (!r.ok) return res.json({ suggestions: [] });
      const data = await r.json();
      const payload = { suggestions: Array.isArray(data.suggestions) ? data.suggestions.slice(0, 5) : [] };
      proxyCache.set(cacheKey, payload, now());
      res.json(payload);
    } catch (err) {
      res.status(err.name === 'AbortError' ? 504 : 502).json({ error: 'Exercise lookup unavailable' });
    } finally { clearTimeout(timer); }
  });

  // ── Account Deletion (App Store / Privacy Compliance) ─────────────────────
  app.delete('/api/account', requireAuth, limit('account-del', 3, 60000), async (req, res) => {
    try {
      if (!db || !deleteAuthUser) return res.status(503).json({ error: 'Account deletion not configured' });
      if (req.body?.confirm !== 'DELETE') {
        return res.status(400).json({ error: 'Please confirm account deletion by sending { confirm: "DELETE" }.' });
      }
      const uid = req.uid;
      const userRef = db.doc(`users/${uid}`);
      const userSnap = await userRef.get();
      const userData = userSnap.exists ? userSnap.data() : {};
      const { gymId, role } = userData;

      if (role === 'owner' && gymId) {
        const memSnap = await db.collection('members').where('gymId', '==', gymId).limit(50).get();
        const others = memSnap.docs.filter(d => {
          const m = d.data();
          return m.uid !== uid && m.status !== 'deleted';
        });
        if (others.length > 0) {
          return res.status(409).json({
            error: 'Please remove or transfer active gym members before deleting an owner account.',
          });
        }
      }

      if (gymId) {
        const memberRef = db.doc(`members/${gymId}_${uid}`);
        const memberSnap = await memberRef.get();
        if (memberSnap.exists) {
          await memberRef.update({
            status: 'deleted',
            name: 'Deleted User',
            email: '',
            phone: '',
            deletedAt: now(),
          });
        }
        await db.doc(`gyms/${gymId}/trainers/${uid}`).delete().catch(() => {});
        await db.doc(`gyms/${gymId}/member_codes/${uid.slice(0, 6).toUpperCase()}`).delete().catch(() => {});
      }

      if (userSnap.exists) await userRef.delete();
      await deleteAuthUser(uid);
      res.json({ success: true });
    } catch (err) { handleErr(res, err, 'Account deletion failed'); }
  });

  return app;
}

module.exports = { createApp, PLANS, AI_MODELS };

// ── Production bootstrap ─────────────────────────────────────────────────────
if (require.main === module) {
  const { initializeApp, cert } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');
  const { getAuth } = require('firebase-admin/auth');
  const Razorpay = require('razorpay');
  let db = null, verifyIdToken = null, deleteAuthUser = null;
  if (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
    try {
      const rawB64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64.trim();
      const sa = JSON.parse(Buffer.from(rawB64, 'base64').toString('utf8'));
      initializeApp({ credential: cert(sa) });
      db = getFirestore();
      const auth = getAuth();
      verifyIdToken = (t) => auth.verifyIdToken(t);
      deleteAuthUser = (uid) => auth.deleteUser(uid);
      console.log('Firebase Admin initialized');
    } catch (err) {
      console.error('Failed to initialize Firebase Admin:', err?.message || err);
    }
  } else {
    console.warn('FIREBASE_SERVICE_ACCOUNT_BASE64 missing: authenticated routes will return 503.');
  }
  const razorpay = (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
    ? new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET })
    : null;
  if (!razorpay) console.warn('Razorpay keys missing: payment routes will return 503.');

  const PORT = process.env.PORT || 4000;
  createApp({ db, verifyIdToken, deleteAuthUser, razorpay }).listen(PORT, () => console.log(`MSG API listening on :${PORT}`));
}
