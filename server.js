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
 * @param {object} [deps.messaging]   Firebase Messaging (Admin) instance or compatible fake
 * @param {object} deps.razorpay      { orders: { create(opts) } }
 * @param {object} deps.env           process.env-like
 * @param {Function} [deps.fetchFn]
 * @param {()=>number} [deps.now]
 */
function createApp({ db, verifyIdToken, deleteAuthUser, messaging, razorpay, env = process.env, fetchFn = globalThis.fetch, now = Date.now }) {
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

  // ── Free Push Notifications & Membership Reminder Engine (Render + FCM) ───
  const ALLOWED_CAMPAIGN_ROUTES = new Set(['home', 'workout', 'progress', 'diet', 'membership']);
  const ALLOWED_AUDIENCE_TYPES = new Set(['all', 'inactive', 'selected', 'plan', 'expiring']);
  const ALLOWED_REMINDER_TYPES = new Set(['reminder', 'assigned', 'expired', 'suspended']);

  function toDateObj(raw) {
    if (!raw) return null;
    if (typeof raw.toDate === 'function') return raw.toDate();
    if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw;
    if (typeof raw === 'object' && typeof raw.seconds === 'number') return new Date(raw.seconds * 1000);
    const d = new Date(raw);
    return Number.isNaN(d.getTime()) ? null : d;
  }

  function isQuietHour(quietStart, quietEnd, nowMs = now()) {
    const hIST = new Date(nowMs + 330 * 60 * 1000).getUTCHours();
    if (quietStart < quietEnd) return hIST >= quietStart && hIST < quietEnd;
    return hIST >= quietStart || hIST < quietEnd;
  }

  function safeEqualStringHash(a, b) {
    const ha = crypto.createHash('sha256').update(String(a)).digest();
    const hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
  }

  async function getPrefs(uid, role) {
    try {
      const snap = await db.doc(`users/${uid}/notifPrefs/${role}`).get();
      return snap.exists ? snap.data() : {};
    } catch { return {}; }
  }

  async function claimIdempotencyKey(key, ttlMs = 7 * DAY_MS) {
    const ref = db.doc(`notifIdempotency/${key}`);
    try {
      await db.runTransaction(async (txn) => {
        const snap = await txn.get(ref);
        if (snap.exists) throw new Error('duplicate');
        txn.set(ref, { createdAt: new Date(now()), expiresAt: now() + ttlMs });
      });
      return true;
    } catch { return false; }
  }

  async function logDelivery({ gymId, uid, type, title, body, campaignId = null }) {
    try {
      const ts = new Date(now());
      await db.collection(`notifDelivery/${gymId}/logs`).add({
        uid,
        type,
        title,
        body,
        campaignId,
        sentDate: ts.toISOString().slice(0, 10),
        sentAt: ts,
      });
    } catch {}
  }

  async function sendToUser({ uid, title, body, data = {} }) {
    if (!db || !uid) return { sentCount: 0, deviceCount: 0 };
    let devices = [];
    try {
      const snap = await db.collection(`users/${uid}/devices`).get();
      devices = snap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(d => d.notificationsEnabled && d.fcmToken);
    } catch { return { sentCount: 0, deviceCount: 0 }; }

    if (!devices.length) return { sentCount: 0, deviceCount: 0 };
    if (!messaging) return { sentCount: 0, deviceCount: devices.length };

    let sentCount = 0;
    const staleTokens = [];
    const safeData = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, String(v)]));

    await Promise.all(devices.map(async (device) => {
      try {
        await messaging.send({
          token: device.fcmToken,
          notification: { title, body },
          data: safeData,
          android: {
            notification: { channelId: 'msg_push', icon: 'ic_launcher_foreground' },
            priority: 'high',
          },
          apns: {
            payload: { aps: { badge: 1, sound: 'default' } },
          },
        });
        sentCount += 1;
      } catch (err) {
        const code = err?.errorInfo?.code || err?.code || '';
        if (
          code === 'messaging/invalid-registration-token' ||
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-argument'
        ) {
          staleTokens.push({ uid, installationId: device.installationId || device.id });
        }
      }
    }));

    for (const st of staleTokens) {
      db.doc(`users/${st.uid}/devices/${st.installationId}`)
        .update({ notificationsEnabled: false, staleAt: new Date(now()) })
        .catch(() => {});
    }
    return { sentCount, deviceCount: devices.length };
  }

  async function executeCampaignDispatch({ gymId, campaignId, audience, title, body, route, callerUid = 'scheduler' }) {
    const safeRoute = ALLOWED_CAMPAIGN_ROUTES.has(route) ? route : 'home';
    const ts = new Date(now());
    const today = ts.toISOString().slice(0, 10);

    const membersSnap = await db.collection('members').where('gymId', '==', gymId).get();
    const allActive = membersSnap.docs
      .map(d => d.data())
      .filter(m => m.status === 'active' && m.uid && !String(m.uid).startsWith('imported_'));

    let targets = [];
    if (audience.type === 'all') {
      targets = allActive;
    } else if (audience.type === 'inactive') {
      const thresholdDays = Number(audience.inactiveDays) || 7;
      const cutoffMs = now() - thresholdDays * DAY_MS;
      targets = allActive.filter(m => {
        const la = toDateObj(m.lastActiveAt);
        return !la || la.getTime() < cutoffMs;
      });
    } else if (audience.type === 'selected') {
      const selected = new Set(Array.isArray(audience.uids) ? audience.uids : []);
      targets = allActive.filter(m => selected.has(m.uid));
    } else if (audience.type === 'plan') {
      targets = allActive.filter(m => m.membershipPlanId === audience.planId);
    } else if (audience.type === 'expiring') {
      targets = allActive.filter(m => {
        const end = toDateObj(m.membershipEndDate);
        if (!end) return false;
        const daysLeft = Math.ceil((end.getTime() - now()) / DAY_MS);
        return daysLeft <= 7;
      });
    }

    const campaignRef = db.doc(`gyms/${gymId}/campaigns/${campaignId}`);
    await campaignRef.set({
      campaignId,
      gymId,
      audience,
      title,
      body,
      route: safeRoute,
      status: 'sending',
      sentDate: today,
      targetCount: targets.length,
      createdBy: callerUid,
      createdAt: ts,
      sentAt: ts,
    }, { merge: true });

    let successCount = 0;
    let skipCount = 0;

    for (const m of targets) {
      const prefs = await getPrefs(m.uid, 'member');
      if (prefs.promotional === false || isQuietHour(prefs.quietHourStart ?? 22, prefs.quietHourEnd ?? 7)) {
        skipCount += 1;
        continue;
      }
      const { sentCount } = await sendToUser({
        uid: m.uid,
        title,
        body,
        data: { route: safeRoute, campaignId, type: 'campaign' },
      });
      if (sentCount > 0) {
        successCount += 1;
        await logDelivery({ gymId, uid: m.uid, type: 'campaign', title, body, campaignId });
      }
    }

    await campaignRef.update({
      status: 'sent',
      successCount,
      skipCount,
      completedAt: new Date(now()),
    });

    return { status: 'sent', successCount, skipCount, total: targets.length };
  }

  app.post('/api/notifications/send-campaign', requireAuth, limit('campaign', 10, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Notifications not configured' });
      const { gymId, audience, title, body, route = 'home', scheduleAt = null, campaignId } = req.body || {};
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(gymId || '')) return res.status(400).json({ error: 'Invalid gymId' });
      if (typeof title !== 'string' || title.trim().length < 1 || title.trim().length > 120) {
        return res.status(400).json({ error: 'Title must be 1 to 120 characters' });
      }
      if (typeof body !== 'string' || body.trim().length < 1 || body.trim().length > 500) {
        return res.status(400).json({ error: 'Body must be 1 to 500 characters' });
      }
      if (!audience || typeof audience !== 'object' || !ALLOWED_AUDIENCE_TYPES.has(audience.type)) {
        return res.status(400).json({ error: 'Invalid audience type' });
      }
      if (!ALLOWED_CAMPAIGN_ROUTES.has(route)) return res.status(400).json({ error: 'Invalid route' });
      if (!/^[A-Za-z0-9_-]{6,80}$/.test(campaignId || '')) return res.status(400).json({ error: 'Invalid campaignId' });

      const gymSnap = await db.doc(`gyms/${gymId}`).get();
      if (!gymSnap.exists) return res.status(404).json({ error: 'Gym not found' });
      if (gymSnap.data().ownerUid !== req.uid) return res.status(403).json({ error: 'Not the owner of this gym' });

      const today = new Date(now()).toISOString().slice(0, 10);
      const cmpSnap = await db.collection(`gyms/${gymId}/campaigns`).get();
      const todayCount = cmpSnap.docs.filter(d => d.data().sentDate === today).length;
      if (todayCount >= 3) {
        return res.status(429).json({ error: 'Campaign limit reached for today (max 3)' });
      }

      const fresh = await claimIdempotencyKey(`campaign_${campaignId}`, 30 * DAY_MS);
      if (!fresh) return res.status(409).json({ error: 'Campaign already sent' });

      const cleanTitle = title.trim();
      const cleanBody = body.trim();
      if (scheduleAt) {
        const schedDate = new Date(scheduleAt);
        if (!Number.isNaN(schedDate.getTime()) && schedDate.getTime() > now()) {
          await db.doc(`gyms/${gymId}/campaigns/${campaignId}`).set({
            campaignId,
            gymId,
            audience,
            title: cleanTitle,
            body: cleanBody,
            route,
            scheduleAt: schedDate.toISOString(),
            status: 'scheduled',
            sentDate: today,
            createdBy: req.uid,
            createdAt: new Date(now()),
          });
          return res.json({ status: 'scheduled', campaignId });
        }
      }

      const result = await executeCampaignDispatch({
        gymId, campaignId, audience, title: cleanTitle, body: cleanBody, route, callerUid: req.uid,
      });
      res.json(result);
    } catch (err) { handleErr(res, err, 'Campaign send failed'); }
  });

  app.post('/api/notifications/membership-reminder', requireAuth, limit('mem-remind', 20, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Notifications not configured' });
      const { gymId, memberUid, type = 'reminder', planName } = req.body || {};
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(gymId || '')) return res.status(400).json({ error: 'Invalid gymId' });
      if (typeof memberUid !== 'string' || memberUid.length < 3 || memberUid.length > 128 || memberUid.startsWith('imported_')) {
        return res.status(400).json({ error: 'Invalid memberUid' });
      }
      if (!ALLOWED_REMINDER_TYPES.has(type)) return res.status(400).json({ error: 'Invalid reminder type' });

      const [gymSnap, memberSnap] = await Promise.all([
        db.doc(`gyms/${gymId}`).get(),
        db.doc(`members/${gymId}_${memberUid}`).get(),
      ]);
      if (!gymSnap.exists) return res.status(404).json({ error: 'Gym not found' });
      if (gymSnap.data().ownerUid !== req.uid) return res.status(403).json({ error: 'Not the owner of this gym' });
      if (!memberSnap.exists) return res.status(404).json({ error: 'Member not found' });

      const member = memberSnap.data();
      const label = (typeof planName === 'string' && planName.trim()) || member.membershipPlanName || 'gym membership';
      const gymName = gymSnap.data().name || 'your gym';
      const messages = {
        reminder: {
          title: 'Membership Expiring Soon',
          body: `Your ${label} at ${gymName} is coming up for renewal. Visit the front desk to keep training!`,
        },
        assigned: {
          title: 'Membership Activated!',
          body: `Your ${label} at ${gymName} is now active. See you in the gym!`,
        },
        expired: {
          title: 'Your Membership Expired',
          body: `Your ${label} at ${gymName} has expired. Renew at the desk to continue uninterrupted access.`,
        },
        suspended: {
          title: 'Membership Suspended',
          body: `Your ${label} at ${gymName} has been suspended. Please contact the gym front desk.`,
        },
      };
      const msg = messages[type];
      const { sentCount, deviceCount } = await sendToUser({
        uid: memberUid,
        title: msg.title,
        body: msg.body,
        data: { route: 'membership', type: `membership_${type}` },
      });
      await logDelivery({ gymId, uid: memberUid, type: `membership_${type}`, title: msg.title, body: msg.body });
      if (type === 'reminder' || type === 'expired') {
        await db.doc(`members/${gymId}_${memberUid}`).update({ lastReminderSentAt: new Date(now()) }).catch(() => {});
      }
      res.json({ success: true, sentCount, deviceCount });
    } catch (err) { handleErr(res, err, 'Reminder send failed'); }
  });

  app.post('/api/notifications/member-joined', requireAuth, limit('mem-join', 5, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Notifications not configured' });
      const { gymId, memberName } = req.body || {};
      if (!/^[A-Za-z0-9_-]{6,64}$/.test(gymId || '')) return res.status(400).json({ error: 'Invalid gymId' });

      const [userSnap, gymSnap] = await Promise.all([
        db.doc(`users/${req.uid}`).get(),
        db.doc(`gyms/${gymId}`).get(),
      ]);
      if (!userSnap.exists || userSnap.data().gymId !== gymId) {
        return res.status(403).json({ error: 'Not a member of this gym' });
      }
      if (!gymSnap.exists) return res.status(404).json({ error: 'Gym not found' });

      const fresh = await claimIdempotencyKey(`new_member_${gymId}_${req.uid}`, 30 * DAY_MS);
      if (!fresh) return res.json({ success: true, sentCount: 0, duplicate: true });

      const ownerUid = gymSnap.data().ownerUid;
      if (!ownerUid) return res.json({ success: true, sentCount: 0 });
      const prefs = await getPrefs(ownerUid, 'owner');
      if (prefs.newMembers === false) return res.json({ success: true, sentCount: 0, skipped: true });

      const cleanName = (typeof memberName === 'string' && memberName.trim()) || userSnap.data().name || 'Someone';
      const title = 'New Member Joined!';
      const body = `${cleanName} just joined your gym.`;
      const { sentCount } = await sendToUser({
        uid: ownerUid,
        title,
        body,
        data: { route: 'members', memberUid: req.uid },
      });
      await logDelivery({ gymId, uid: ownerUid, type: 'new_member', title, body });
      res.json({ success: true, sentCount });
    } catch (err) { handleErr(res, err, 'New member notification failed'); }
  });

  app.post('/api/cron/run', async (req, res) => {
    const cronSecret = env.CRON_SECRET;
    if (!cronSecret || !db) return res.status(503).json({ error: 'Cron not configured' });
    const m = /^Bearer (.+)$/.exec(req.get('Authorization') || '');
    if (!m || !safeEqualStringHash(m[1], cronSecret)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const summary = {
      ok: true,
      expiredMarked: 0,
      expiryRemindersSent: 0,
      campaignsDispatched: 0,
      inactivitySent: 0,
      digestsSent: 0,
    };

    try {
      const nowMs = now();
      const nowIso = new Date(nowMs).toISOString();
      const istDate = new Date(nowMs + 330 * 60 * 1000);
      const istHour = istDate.getUTCHours();
      const istDay = istDate.getUTCDay();
      const istDateKey = istDate.toISOString().slice(0, 10);

      const gymsSnap = await db.collection('gyms').get();
      for (const gDoc of gymsSnap.docs) {
        const gymId = gDoc.id;
        const gym = gDoc.data() || {};
        const ownerUid = gym.ownerUid;
        const thresholdDays = Number(gym.settings?.inactivityThresholdDays) || 5;

        const membersSnap = await db.collection('members').where('gymId', '==', gymId).get();
        const activeMembers = membersSnap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter(mem => mem.status === 'active' && mem.uid && !String(mem.uid).startsWith('imported_'));

        let expiringCount = 0;
        let inactiveCount = 0;

        for (const mem of activeMembers) {
          const { uid, name, membershipEndDate, membershipStatus, membershipPlanName } = mem;
          const endDate = toDateObj(membershipEndDate);

          // 1. Membership expiry & 0–3 day reminders
          if (endDate) {
            const endDateKey = endDate.toISOString().slice(0, 10);
            const daysLeft = Math.ceil((endDate.getTime() - nowMs) / DAY_MS);
            if (daysLeft >= 0 && daysLeft <= 7) expiringCount += 1;

            if (daysLeft < 0 && membershipStatus !== 'expired') {
              const fresh = await claimIdempotencyKey(`mem_expired_${gymId}_${uid}_${endDateKey}`, 30 * DAY_MS);
              if (fresh) {
                await db.doc(`members/${mem.id}`).update({ membershipStatus: 'expired', updatedAt: new Date(nowMs) }).catch(() => {});
                const mTitle = 'Your Membership Expired';
                const mBody = `Your ${membershipPlanName || 'gym'} membership has expired. Renew to keep training!`;
                await sendToUser({ uid, title: mTitle, body: mBody, data: { route: 'membership', type: 'membership_essential' } });
                await logDelivery({ gymId, uid, type: 'membership', title: mTitle, body: mBody });
                if (ownerUid) {
                  const oPrefs = await getPrefs(ownerUid, 'owner');
                  if (oPrefs.paymentExceptions !== false) {
                    await sendToUser({
                      uid: ownerUid,
                      title: 'Membership Expired',
                      body: `${name || 'A member'}'s ${membershipPlanName || 'membership'} has expired.`,
                      data: { route: 'members', type: 'membership_exception' },
                    });
                  }
                }
                summary.expiredMarked += 1;
              }
            } else if (daysLeft >= 0 && daysLeft <= 3 && membershipStatus !== 'expired') {
              const bucket = daysLeft <= 1 ? 'final' : '3d';
              const fresh = await claimIdempotencyKey(`mem_expiring_${gymId}_${uid}_${endDateKey}_${bucket}`, 7 * DAY_MS);
              if (fresh) {
                const whenLabel = daysLeft === 0 ? 'today' : `in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;
                const title = 'Membership Expiring Soon';
                const body = `Your ${membershipPlanName || 'gym'} membership expires ${whenLabel}. Renew at the front desk to keep training!`;
                await sendToUser({ uid, title, body, data: { route: 'membership', type: 'membership_reminder' } });
                await logDelivery({ gymId, uid, type: 'membership_reminder', title, body });
                summary.expiryRemindersSent += 1;
              }
            }
          }

          // 3. Inactivity tracking & nudges
          const userSnap = await db.doc(`users/${uid}`).get();
          const userData = userSnap.exists ? userSnap.data() : {};
          const lastActDate = toDateObj(userData.lastActiveAt || mem.lastActiveAt);
          const inactiveDays = lastActDate ? (nowMs - lastActDate.getTime()) / DAY_MS : 999;
          if (inactiveDays >= thresholdDays) inactiveCount += 1;

          if (userSnap.exists && inactiveDays >= 2) {
            const inactivity = userData.inactivity || {};
            const lastNotifiedAt = toDateObj(inactivity.lastNotifiedAt);
            const monthExpired = !lastNotifiedAt || (nowMs - lastNotifiedAt.getTime()) >= 30 * DAY_MS;
            const notifCount = monthExpired ? 0 : (Number(inactivity.notifCountThisMonth) || 0);
            const gapOk = !lastNotifiedAt || (nowMs - lastNotifiedAt.getTime()) >= 7 * DAY_MS;
            if (notifCount < 3 && gapOk) {
              const prefs = await getPrefs(uid, 'member');
              if (prefs.inactivity !== false && !isQuietHour(prefs.quietHourStart ?? 22, prefs.quietHourEnd ?? 7, nowMs)) {
                const bucket = inactiveDays > 365 ? 'dormant' : String(Math.floor(inactiveDays / 7));
                const fresh = await claimIdempotencyKey(`inactivity_${uid}_${bucket}`, 8 * DAY_MS);
                if (fresh) {
                  let title, body;
                  if (inactiveDays < 4) {
                    title = 'Miss the gym?';
                    body = `Hey ${name || 'there'}! It's been a couple days — a quick workout can reset your energy.`;
                  } else if (inactiveDays < 8) {
                    title = 'Time to come back!';
                    body = `${name || 'Hey'}! It's been ${Math.floor(inactiveDays)} days. Let's keep your streak alive!`;
                  } else {
                    title = 'We miss you at the gym!';
                    body = `${name || 'Hey'}! It's been a while since your last visit. One session makes all the difference.`;
                  }
                  const { sentCount } = await sendToUser({ uid, title, body, data: { route: 'home', type: 'inactivity' } });
                  if (sentCount > 0) {
                    await db.doc(`users/${uid}`).update({
                      inactivity: {
                        lastNotifiedAt: new Date(nowMs),
                        notifCountThisMonth: monthExpired ? 1 : notifCount + 1,
                        lastMessage: title,
                      },
                    }).catch(() => {});
                    await logDelivery({ gymId, uid, type: 'inactivity', title, body });
                    summary.inactivitySent += 1;
                  }
                }
              }
            }
          }
        }

        // 2. Scheduled Campaigns Dispatcher
        const cmpSnap = await db.collection(`gyms/${gymId}/campaigns`).get();
        for (const cDoc of cmpSnap.docs) {
          const c = cDoc.data();
          if (c.status !== 'scheduled' || !c.scheduleAt || c.scheduleAt > nowIso) continue;
          const fresh = await claimIdempotencyKey(`sched_dispatch_${cDoc.id}`, 30 * DAY_MS);
          if (!fresh) continue;
          await executeCampaignDispatch({
            gymId,
            campaignId: cDoc.id,
            audience: c.audience || { type: 'all' },
            title: c.title,
            body: c.body,
            route: c.route || 'home',
            callerUid: c.createdBy || 'scheduler',
          });
          summary.campaignsDispatched += 1;
        }

        // 4. Owner Morning Digest (08:00–11:59 IST, once per day)
        if (ownerUid && istHour >= 8 && istHour < 12 && (expiringCount > 0 || inactiveCount > 0)) {
          const oPrefs = await getPrefs(ownerUid, 'owner');
          const digestMode = oPrefs.inactivityDigest || 'daily';
          const allowToday = digestMode !== 'off' && (digestMode !== 'weekly' || istDay === 1);
          if (allowToday && !isQuietHour(oPrefs.quietHourStart ?? 23, oPrefs.quietHourEnd ?? 7, nowMs)) {
            const fresh = await claimIdempotencyKey(`digest_${gymId}_${istDateKey}`, 26 * 3600000);
            if (fresh) {
              const parts = [];
              if (expiringCount > 0) parts.push(`${expiringCount} expiring this week`);
              if (inactiveCount > 0) parts.push(`${inactiveCount} inactive (${thresholdDays}+d)`);
              const title = 'Daily Gym Summary';
              const body = `${parts.join(' · ')}. Tap to review.`;
              await sendToUser({ uid: ownerUid, title, body, data: { route: 'dashboard', type: 'owner_digest', gymId } });
              await logDelivery({ gymId, uid: ownerUid, type: 'owner_digest', title, body });
              summary.digestsSent += 1;
            }
          }
        }
      }

      res.json(summary);
    } catch (err) { handleErr(res, err, 'Cron run failed'); }
  });

  return app;
}

module.exports = { createApp, PLANS, AI_MODELS };

// ── Production bootstrap ─────────────────────────────────────────────────────
if (require.main === module) {
  const { initializeApp, cert } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');
  const { getAuth } = require('firebase-admin/auth');
  const { getMessaging } = require('firebase-admin/messaging');
  const Razorpay = require('razorpay');
  let db = null, verifyIdToken = null, deleteAuthUser = null, messaging = null;
  if (process.env.FIREBASE_SERVICE_ACCOUNT_BASE64) {
    try {
      const rawB64 = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64.trim();
      const sa = JSON.parse(Buffer.from(rawB64, 'base64').toString('utf8'));
      initializeApp({ credential: cert(sa) });
      db = getFirestore();
      const auth = getAuth();
      verifyIdToken = (t) => auth.verifyIdToken(t);
      deleteAuthUser = (uid) => auth.deleteUser(uid);
      messaging = getMessaging();
      console.log('Firebase Admin initialized (Auth, Firestore, Messaging)');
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
  createApp({ db, verifyIdToken, deleteAuthUser, messaging, razorpay }).listen(PORT, () => console.log(`MSG API listening on :${PORT}`));
}
