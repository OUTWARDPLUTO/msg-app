// server.js — MSG API (Express). Hardened payment + AI proxy.
//
// Security model
//  - Every /api/* route (except /health and the signed Razorpay webhook) requires a Firebase ID token
//    (Authorization: Bearer <idToken>). The caller's uid comes from the verified token, never from the body.
//  - Pricing AND the purchased plan are fixed server-side when the order is created and stored in
//    paymentOrders/{orderId}. verify-payment/webhook look the plan up from that record, so an order
//    can only be redeemed for the annual platform plan (₹5,999 / year) by the user who created it.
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
  yearly: { amount: 599900, days: 365 },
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

function cleanEnv(v) {
  return String(v || '').trim().replace(/^(['"])(.*)\1$/, '$2');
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
    const secret = cleanEnv(env.RAZORPAY_WEBHOOK_SECRET);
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
      } else if (evt.event === 'payment_link.paid') {
        const pl = evt.payload?.payment_link?.entity;
        const notes = pl?.notes || {};
        if (pl?.id && notes.kind === 'member_renewal' && notes.gymId && notes.memberDocId) {
          await fulfillMemberRenewalPaymentLink({ paymentLink: pl, notes });
        }
      }
      res.json({ received: true });
    } catch (err) {
      console.error('Webhook error:', err.message);
      res.status(500).json({ error: 'Webhook processing failed' }); // Razorpay will retry; fulfilment is idempotent
    }
  });

  // ── Meta WhatsApp Cloud API webhook (raw body for HMAC, owner bot commands) ─
  app.get('/api/whatsapp/webhook', (req, res) => {
    const mode = req.query?.['hub.mode'];
    const token = req.query?.['hub.verify_token'];
    const challenge = req.query?.['hub.challenge'];
    if (mode === 'subscribe' && env.WA_VERIFY_TOKEN && typeof token === 'string' && safeEqualStringHash(token, env.WA_VERIFY_TOKEN)) {
      return res.status(200).send(String(challenge || ''));
    }
    return res.status(403).json({ error: 'Webhook verification failed' });
  });

  app.post('/api/whatsapp/webhook', express.raw({ type: '*/*', limit: '256kb' }), async (req, res) => {
    const appSecret = env.WA_APP_SECRET;
    if (!appSecret || !db) return res.status(503).json({ error: 'WhatsApp webhook not configured' });
    const sigHeader = req.get('X-Hub-Signature-256') || '';
    if (!Buffer.isBuffer(req.body) || !sigHeader.startsWith('sha256=')) {
      return res.status(400).json({ error: 'Invalid signature' });
    }
    const providedHex = sigHeader.slice('sha256='.length);
    if (!safeEqualHex(hmacHex(appSecret, req.body), providedHex)) {
      return res.status(400).json({ error: 'Invalid signature' });
    }
    try {
      const payload = JSON.parse(req.body.toString('utf8'));
      const entries = Array.isArray(payload?.entry) ? payload.entry : [];
      for (const entry of entries) {
        const changes = Array.isArray(entry?.changes) ? entry.changes : [];
        for (const change of changes) {
          const messages = Array.isArray(change?.value?.messages) ? change.value.messages : [];
          for (const msg of messages) {
            if (msg?.type === 'text' && msg?.from && msg?.text?.body) {
              await handleOwnerWhatsAppCommand({ fromRaw: msg.from, textRaw: msg.text.body });
            }
          }
        }
      }
      res.json({ received: true });
    } catch (err) {
      console.error('WhatsApp webhook error:', err.message);
      res.status(500).json({ error: 'Webhook processing failed' });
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
      const plan = req.body?.plan || 'yearly';
      const { gymId } = req.body || {};
      if (!Object.prototype.hasOwnProperty.call(PLANS, plan)) {
        return res.status(400).json({ error: 'Invalid plan. Only the annual plan (₹5,999/year) is available.' });
      }
      if (typeof gymId !== 'string' || !/^[A-Za-z0-9]{10,40}$/.test(gymId)) return res.status(400).json({ error: 'Invalid gym' });

      const gymSnap = await db.doc(`gyms/${gymId}`).get();
      if (!gymSnap.exists || gymSnap.data().ownerUid !== req.uid) return res.status(403).json({ error: 'You do not own this gym' });

      const amount = PLANS[plan].amount; // never taken from the client
      if (!Number.isFinite(amount) || amount < 100) return res.status(400).json({ error: 'Invalid order amount' });
      const order = await razorpay.orders.create({
        amount, currency: 'INR',
        receipt: `msg_${crypto.randomBytes(8).toString('hex')}`, // Razorpay limits receipt to 40 chars
        notes: { gymId, uid: req.uid, plan },
      });
      await db.doc(`paymentOrders/${order.id}`).set({ uid: req.uid, gymId, plan, amount, status: 'created', createdAt: now() });
      res.json({
        orderId: order.id,
        order_id: order.id,
        amount: order.amount,
        currency: 'INR',
        keyId: cleanEnv(env.RAZORPAY_KEY_ID),
      });
    } catch (err) {
      if (err && typeof err.statusCode === 'number' && err.error) {
        const desc = String(err.error.description || err.error.code || 'Payment gateway error').slice(0, 200);
        console.error('Razorpay create-order error:', err.statusCode, err.error.code || '', desc);
        if (err.statusCode === 401) {
          return res.status(401).json({ error: `Razorpay authentication failed: ${desc}. Check RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Render.` });
        }
        return res.status(500).json({ error: `Razorpay error: ${desc}` });
      }
      handleErr(res, err, 'Failed to create order');
    }
  });

  app.post('/api/verify-payment', requireAuth, limit('verify', 20, 60000), async (req, res) => {
    try {
      const secret = cleanEnv(env.RAZORPAY_KEY_SECRET);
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

  function normalizePhone(raw) {
    if (!raw) return null;
    const digits = String(raw).replace(/\D/g, '');
    if (digits.length === 10) return '91' + digits;
    if (digits.length >= 11 && digits.length <= 15) return digits;
    return null;
  }

  function formatDateIN(d) {
    if (!d) return '—';
    const dt = d instanceof Date ? d : toDateObj(d);
    if (!dt) return '—';
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    return `${dd}/${mm}/${dt.getUTCFullYear()}`;
  }

  async function sendWhatsAppText({ to, text }) {
    const phone = normalizePhone(to);
    if (!phone || !text) return { ok: false, skipped: true };
    if (!env.WA_PHONE_NUMBER_ID || !env.WA_ACCESS_TOKEN) {
      return { ok: false, skipped: true };
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetchFn(`https://graph.facebook.com/v21.0/${env.WA_PHONE_NUMBER_ID}/messages`, {
        method: 'POST',
        signal: ctl.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${env.WA_ACCESS_TOKEN}`,
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          to: phone,
          type: 'text',
          text: { body: String(text).slice(0, 4000) },
        }),
      });
      if (!r.ok) {
        const bodyText = await r.text().catch(() => '');
        console.warn('[MSG WA] send failed:', r.status, bodyText.slice(0, 200));
        return { ok: false, status: r.status };
      }
      return { ok: true };
    } catch (err) {
      console.warn('[MSG WA] send error:', err?.message || err);
      return { ok: false, error: err?.message || 'network_error' };
    } finally { clearTimeout(timer); }
  }

  async function sendWhatsAppMessage({ to, templateName, params = [], fallbackText }) {
    const phone = normalizePhone(to);
    if (!phone) return { ok: false, skipped: true };
    if (!env.WA_PHONE_NUMBER_ID || !env.WA_ACCESS_TOKEN) return { ok: false, skipped: true };
    if (env.WA_USE_TEMPLATES === 'true' && templateName) {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 12000);
      try {
        const r = await fetchFn(`https://graph.facebook.com/v21.0/${env.WA_PHONE_NUMBER_ID}/messages`, {
          method: 'POST',
          signal: ctl.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${env.WA_ACCESS_TOKEN}`,
          },
          body: JSON.stringify({
            messaging_product: 'whatsapp',
            to: phone,
            type: 'template',
            template: {
              name: templateName,
              language: { code: env.WA_TEMPLATE_LANG || 'en' },
              components: params.length ? [{
                type: 'body',
                parameters: params.map(p => ({ type: 'text', text: String(p) })),
              }] : [],
            },
          }),
        });
        if (r.ok) return { ok: true, via: 'template' };
      } catch {} finally { clearTimeout(timer); }
    }
    return sendWhatsAppText({ to: phone, text: fallbackText });
  }

  async function createRazorpayPaymentLink({ amountPaise, description, customerName, customerPhone, notes = {} }) {
    const rzpId = cleanEnv(env.RAZORPAY_KEY_ID);
    const rzpSecret = cleanEnv(env.RAZORPAY_KEY_SECRET);
    if (!rzpId || !rzpSecret) return null;
    if (!Number.isFinite(amountPaise) || amountPaise < 100) return null;
    const authHeader = 'Basic ' + Buffer.from(`${rzpId}:${rzpSecret}`).toString('base64');
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetchFn('https://api.razorpay.com/v1/payment_links', {
        method: 'POST',
        signal: ctl.signal,
        headers: {
          'Content-Type': 'application/json',
          Authorization: authHeader,
        },
        body: JSON.stringify({
          amount: Math.round(amountPaise),
          currency: 'INR',
          description: String(description || 'Gym Membership Renewal').slice(0, 200),
          customer: {
            name: String(customerName || 'Member').slice(0, 80),
            ...(normalizePhone(customerPhone) ? { contact: `+${normalizePhone(customerPhone)}` } : {}),
          },
          notify: { sms: false, email: false },
          reminder_enable: false,
          notes,
        }),
      });
      if (!r.ok) return null;
      const data = await r.json().catch(() => ({}));
      return data.short_url || null;
    } catch { return null; } finally { clearTimeout(timer); }
  }

  async function notifyOwnerMemberPaid({ gymId, gym, memberName, amount, planName, method = 'QR / UPI', endDate = null, pending = false }) {
    const amtText = `₹${Number(amount || 0).toLocaleString('en-IN')}`;
    const expiryPart = endDate ? `\nValid till: ${formatDateIN(endDate)}` : '';
    const title = pending ? 'QR Payment Reported (Confirm)' : 'Membership Payment Received';
    const waText = pending
      ? `💰 Payment Alert (Please Verify)\nMember: ${memberName}\nPlan: ${planName}\nAmount: ${amtText}\nMethod: ${method}${expiryPart}\n\nReply "paid ${memberName.split(' ')[0]}" or tap Confirm in MSG to activate.`
      : `✅ Payment Received!\nMember: ${memberName}\nPlan: ${planName}\nAmount: ${amtText}\nMethod: ${method}${expiryPart}\nStatus: Active`;
    const pushBody = `${memberName} · ${planName} · ${amtText} (${method})${pending ? ' — tap to confirm' : ''}`;

    let ownerNotifiedWhatsApp = false;
    let ownerNotifiedPush = false;
    const ownerPhone = normalizePhone(gym?.settings?.ownerWhatsAppPhone);
    if (ownerPhone) {
      const waRes = await sendWhatsAppText({ to: ownerPhone, text: waText });
      ownerNotifiedWhatsApp = !!waRes.ok;
    }
    if (gym?.ownerUid) {
      const { sentCount } = await sendToUser({
        uid: gym.ownerUid,
        title,
        body: pushBody,
        data: { route: 'memberships', type: pending ? 'qr_payment_pending' : 'payment_received' },
      });
      ownerNotifiedPush = sentCount > 0;
      await logDelivery({ gymId, uid: gym.ownerUid, type: pending ? 'qr_payment_pending' : 'payment_received', title, body: pushBody });
    }
    return { ownerNotifiedWhatsApp, ownerNotifiedPush, waText };
  }

  async function findGymByCodeAny(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{4,12}$/.test(code)) return null;
    const idxSnap = await db.doc(`gymCodes/${code}`).get();
    if (idxSnap.exists && idxSnap.data()?.gymId) {
      const gSnap = await db.doc(`gyms/${idxSnap.data().gymId}`).get();
      if (gSnap.exists) return { id: gSnap.id, data: gSnap.data() };
    }
    const qSnap = await db.collection('gyms').where('gymCode', '==', code).limit(1).get();
    if (!qSnap.empty) {
      const d = qSnap.docs[0];
      return { id: d.id, data: d.data() };
    }
    return null;
  }

  async function activateOrRenewMember({ gymId, memberDocId, member, planPrice, planDays, planId, planName, method, amountOverride }) {
    const nowMs = now();
    const days = Number(planDays) > 0 ? Number(planDays) : 30;
    const amount = Number.isFinite(amountOverride) && amountOverride > 0
      ? Number(amountOverride)
      : (Number(planPrice) || Number(member.membershipPlanPrice) || 0);

    const existingEnd = toDateObj(member.membershipEndDate);
    let newEnd;
    if (member.membershipStatus === 'pending_payment' && existingEnd && existingEnd.getTime() > nowMs) {
      newEnd = existingEnd;
    } else {
      const baseMs = (existingEnd && existingEnd.getTime() > nowMs) ? existingEnd.getTime() : nowMs;
      newEnd = new Date(baseMs + days * DAY_MS);
    }

    const effectivePlanName = planName || member.membershipPlanName || 'Membership';
    const ts = new Date(nowMs);
    await db.doc(`members/${memberDocId}`).update({
      membershipStatus: 'active',
      ...(planId ? { membershipPlanId: planId } : {}),
      membershipPlanName: effectivePlanName,
      ...(amount > 0 ? { membershipPlanPrice: amount } : {}),
      membershipEndDate: newEnd,
      updatedAt: ts,
    });

    if (amount > 0) {
      await db.collection(`gyms/${gymId}/payments`).add({
        gymId,
        memberUid: member.uid || memberDocId,
        memberName: member.name || 'Member',
        planId: planId || member.membershipPlanId || '',
        planName: effectivePlanName,
        amount,
        method: method || 'Cash',
        date: ts.toISOString().slice(0, 10),
        createdAt: ts,
      });
    }

    return { amount, endDate: newEnd, planName: effectivePlanName };
  }

  async function fulfillMemberRenewalPaymentLink({ paymentLink, notes }) {
    const fresh = await claimIdempotencyKey(`pl_${paymentLink.id}`, 365 * DAY_MS);
    if (!fresh) return { duplicate: true };
    const { gymId, memberDocId, planId, planName } = notes;
    const [gymSnap, memberSnap] = await Promise.all([
      db.doc(`gyms/${gymId}`).get(),
      db.doc(`members/${memberDocId}`).get(),
    ]);
    if (!gymSnap.exists || !memberSnap.exists) return { skipped: true };
    const gym = gymSnap.data();
    const member = memberSnap.data();
    let planData = {};
    if (planId) {
      const pSnap = await db.doc(`gyms/${gymId}/membership_plans/${planId}`).get();
      if (pSnap.exists) planData = pSnap.data();
    }
    const paidAmount = paymentLink.amount_paid ? Math.round(paymentLink.amount_paid / 100) : Number(planData.price || member.membershipPlanPrice || 0);
    const result = await activateOrRenewMember({
      gymId,
      memberDocId,
      member,
      planPrice: planData.price,
      planDays: planData.durationDays,
      planId: planId || member.membershipPlanId,
      planName: planName || planData.name || member.membershipPlanName,
      method: 'Razorpay UPI',
      amountOverride: paidAmount,
    });

    if (member.phone) {
      await sendWhatsAppMessage({
        to: member.phone,
        templateName: 'msg_renewal_confirmed',
        params: [member.name || 'Member', gym.name || 'your gym', result.planName, formatDateIN(result.endDate)],
        fallbackText: `✅ Payment Received!\nHi ${member.name || 'there'}, your ${result.planName} at ${gym.name || 'your gym'} (₹${result.amount.toLocaleString('en-IN')}) is now ACTIVE till ${formatDateIN(result.endDate)}. See you in the gym!`,
      });
    }
    if (member.uid && !String(member.uid).startsWith('walkin_') && !String(member.uid).startsWith('imported_')) {
      await sendToUser({
        uid: member.uid,
        title: 'Membership Renewed!',
        body: `Your ${result.planName} is active till ${formatDateIN(result.endDate)}.`,
        data: { route: 'membership', type: 'membership_renewed' },
      });
    }
    await notifyOwnerMemberPaid({
      gymId,
      gym,
      memberName: member.name || 'Member',
      amount: result.amount,
      planName: result.planName,
      method: 'Razorpay UPI',
      endDate: result.endDate,
      pending: false,
    });
    return { ok: true, ...result };
  }

  async function handleOwnerWhatsAppCommand({ fromRaw, textRaw }) {
    const fromPhone = normalizePhone(fromRaw);
    const text = String(textRaw || '').trim();
    if (!fromPhone || !text) return;

    const lower = text.toLowerCase();

    // WhatsApp Opt-Out / Opt-In compliance (checked before owner-only commands)
    if (/^(stop|unsubscribe|opt\s*out)$/.test(lower)) {
      const membersSnap = await db.collection('members').get();
      let updated = 0;
      const ts = new Date(now());
      for (const d of membersSnap.docs) {
        const m = d.data();
        if (m.status === 'deleted') continue;
        if (normalizePhone(m.phone) === fromPhone) {
          await db.doc(`members/${d.id}`).update({ whatsappOptIn: false, whatsappOptOutAt: ts }).catch(() => {});
          updated += 1;
        }
      }
      if (updated > 0) {
        await sendWhatsAppText({
          to: fromPhone,
          text: 'You have been unsubscribed from WhatsApp renewal reminders. Reply START anytime to re-enable.',
        });
      }
      return;
    }

    if (/^(start|subscribe|opt\s*in)$/.test(lower)) {
      const membersSnap = await db.collection('members').get();
      let updated = 0;
      for (const d of membersSnap.docs) {
        const m = d.data();
        if (m.status === 'deleted') continue;
        if (normalizePhone(m.phone) === fromPhone) {
          await db.doc(`members/${d.id}`).update({ whatsappOptIn: true }).catch(() => {});
          updated += 1;
        }
      }
      if (updated > 0) {
        await sendWhatsAppText({
          to: fromPhone,
          text: 'WhatsApp membership reminders have been re-enabled.',
        });
      }
      return;
    }

    const gymsSnap = await db.collection('gyms').get();
    const matchedGym = gymsSnap.docs.find(d => normalizePhone(d.data()?.settings?.ownerWhatsAppPhone) === fromPhone);
    if (!matchedGym) return; // Ignore non-owner numbers silently

    const gymId = matchedGym.id;
    const gym = matchedGym.data() || {};
    const nowMs = now();
    const today = new Date(nowMs).toISOString().slice(0, 10);

    if (lower === 'report' || lower === 'summary' || lower === 'hisaab') {
      const [membersSnap, plansSnap, logsSnap] = await Promise.all([
        db.collection('members').where('gymId', '==', gymId).get(),
        db.collection(`gyms/${gymId}/membership_plans`).get(),
        db.collection(`notifDelivery/${gymId}/logs`).get(),
      ]);
      const planPrices = {};
      plansSnap.docs.forEach(d => { planPrices[d.id] = Number(d.data()?.price) || 0; });

      let activeCount = 0;
      let joinedToday = 0;
      let expiringSoon = 0;
      let pendingCount = 0;
      let pendingAmount = 0;

      for (const d of membersSnap.docs) {
        const m = d.data();
        if (m.status === 'deleted') continue;
        const jDate = toDateObj(m.joinedAt);
        if (jDate && jDate.toISOString().slice(0, 10) === today) joinedToday += 1;
        const end = toDateObj(m.membershipEndDate);
        const daysLeft = end ? Math.ceil((end.getTime() - nowMs) / DAY_MS) : null;
        const price = Number(m.membershipPlanPrice) || planPrices[m.membershipPlanId] || 0;
        if (m.membershipStatus === 'pending_payment' || (daysLeft !== null && daysLeft < 0)) {
          pendingCount += 1;
          pendingAmount += price;
        } else if (m.membershipStatus === 'active' || (daysLeft !== null && daysLeft >= 0)) {
          activeCount += 1;
          if (daysLeft !== null && daysLeft <= 7) expiringSoon += 1;
        }
      }
      const remindersToday = logsSnap.docs.filter(d => d.data()?.sentDate === today && String(d.data()?.type || '').includes('reminder')).length;
      const reply = [
        `📊 ${gym.name || 'Gym'} — Live Report`,
        `Active members: ${activeCount}`,
        `Joined today: ${joinedToday}`,
        `Reminders sent today: ${remindersToday}`,
        `Expiring soon (≤7d): ${expiringSoon}`,
        `Fees pending: ${pendingCount} (₹${pendingAmount.toLocaleString('en-IN')})`,
      ].join('\n');
      await sendWhatsAppText({ to: fromPhone, text: reply });
      return;
    }

    const paidMatch = /^paid\s+(.+)$/i.exec(text);
    if (paidMatch) {
      const queryRaw = paidMatch[1].trim();
      const queryLower = queryRaw.toLowerCase();
      const queryDigits = queryRaw.replace(/\D/g, '');
      const membersSnap = await db.collection('members').where('gymId', '==', gymId).get();
      const matches = membersSnap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(m => {
          if (m.status === 'deleted') return false;
          const nameOk = String(m.name || '').toLowerCase().includes(queryLower);
          const phoneOk = queryDigits.length >= 4 && String(m.phone || '').replace(/\D/g, '').includes(queryDigits);
          return nameOk || phoneOk;
        });

      if (matches.length === 0) {
        await sendWhatsAppText({ to: fromPhone, text: `No member found matching "${queryRaw}". Try full name or last 4 digits of phone.` });
        return;
      }
      if (matches.length > 1) {
        const list = matches.slice(0, 6).map((m, i) => {
          const tail = String(m.phone || '').replace(/\D/g, '').slice(-4);
          return `${i + 1}. ${m.name || 'Member'}${tail ? ` (${tail})` : ''}`;
        }).join('\n');
        await sendWhatsAppText({ to: fromPhone, text: `Multiple members match "${queryRaw}":\n${list}\n\nReply with full name or phone digits, e.g. "paid ${matches[0].name}".` });
        return;
      }

      const target = matches[0];
      let planData = {};
      if (target.membershipPlanId) {
        const pSnap = await db.doc(`gyms/${gymId}/membership_plans/${target.membershipPlanId}`).get();
        if (pSnap.exists) planData = pSnap.data();
      }
      const res = await activateOrRenewMember({
        gymId,
        memberDocId: target.id,
        member: target,
        planPrice: planData.price,
        planDays: planData.durationDays,
        planId: target.membershipPlanId,
        planName: planData.name || target.membershipPlanName,
        method: 'Cash',
      });
      await sendWhatsAppText({
        to: fromPhone,
        text: `✅ ${target.name}: cash payment of ₹${res.amount.toLocaleString('en-IN')} recorded.\nPlan: ${res.planName}\nRenewed till: ${formatDateIN(res.endDate)}`,
      });
      if (target.phone) {
        await sendWhatsAppMessage({
          to: target.phone,
          templateName: 'msg_renewal_confirmed',
          params: [target.name || 'Member', gym.name || 'your gym', res.planName, formatDateIN(res.endDate)],
          fallbackText: `✅ Payment Received!\nHi ${target.name || 'there'}, your ${res.planName} at ${gym.name || 'your gym'} (₹${res.amount.toLocaleString('en-IN')}) is active till ${formatDateIN(res.endDate)}.`,
        });
      }
      if (target.uid && !String(target.uid).startsWith('walkin_') && !String(target.uid).startsWith('imported_')) {
        await sendToUser({
          uid: target.uid,
          title: 'Membership Activated!',
          body: `Your ${res.planName} is now active till ${formatDateIN(res.endDate)}.`,
          data: { route: 'membership', type: 'membership_assigned' },
        });
      }
    }
  }

  // ── Google Form Webhook, Linked CSV Sync & Master CSV Export Helpers ─────
  function parseCsvRows(csvText) {
    const text = String(csvText || '').replace(/^\uFEFF/, '');
    const records = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i += 1;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field);
        field = '';
      } else if (ch === '\r') {
        if (text[i + 1] === '\n') i += 1;
        row.push(field);
        field = '';
        if (row.some(c => c.trim() !== '')) records.push(row);
        row = [];
      } else if (ch === '\n') {
        row.push(field);
        field = '';
        if (row.some(c => c.trim() !== '')) records.push(row);
        row = [];
      } else {
        field += ch;
      }
    }
    row.push(field);
    if (row.some(c => c.trim() !== '')) records.push(row);

    if (records.length === 0) return { headers: [], rows: [] };
    const headers = records[0].map(h => String(h || '').trim());
    const rows = records.slice(1).map(cells => {
      const obj = {};
      headers.forEach((h, idx) => {
        if (h) obj[h] = cells[idx] !== undefined ? String(cells[idx]).trim() : '';
      });
      return obj;
    });
    return { headers, rows };
  }

  function escapeCsvCell(val) {
    let s = val === null || val === undefined ? '' : String(val);
    const trimmedStart = s.trimStart();
    if (trimmedStart && /^[=+\-@\t\r]/.test(trimmedStart)) {
      s = `'${s}`;
    } else if (/^[\t\r]/.test(s)) {
      s = `'${s}`;
    }
    if (/[",\n\r]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  function isSafePublicCsvUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return false;
    const trimmed = rawUrl.trim();
    if (!trimmed || trimmed.length > 1000) return false;
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return false;
    }
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!host) return false;
    if (
      host === 'localhost' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host === '[::1]' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^127\./.test(host) ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
      /^\[?(::1|fc|fd|fe80)/i.test(host)
    ) {
      return false;
    }
    return true;
  }

  function parseFlexibleDate(raw, fallbackMs = now()) {
    if (!raw) return new Date(fallbackMs);
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw;
    const s = String(raw).trim();
    if (!s) return new Date(fallbackMs);
    const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
    if (isoMatch) {
      const d = new Date(`${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}T00:00:00.000Z`);
      if (!Number.isNaN(d.getTime())) return d;
    }
    const dmyMatch = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/.exec(s);
    if (dmyMatch) {
      const dd = dmyMatch[1].padStart(2, '0');
      const mm = dmyMatch[2].padStart(2, '0');
      const yyyy = dmyMatch[3];
      const d = new Date(`${yyyy}-${mm}-${dd}T00:00:00.000Z`);
      if (!Number.isNaN(d.getTime())) return d;
    }
    const parsed = new Date(s);
    return Number.isNaN(parsed.getTime()) ? new Date(fallbackMs) : parsed;
  }

  function matchPlanByName(plans, rawPlan) {
    if (!Array.isArray(plans) || plans.length === 0) return null;
    const q = String(rawPlan || '').trim().toLowerCase();
    if (!q) return plans[0];
    const exact = plans.find(p => String(p.name || '').trim().toLowerCase() === q);
    if (exact) return exact;
    const starts = plans.find(p => {
      const pn = String(p.name || '').trim().toLowerCase();
      return pn && (q.startsWith(pn) || pn.startsWith(q));
    });
    if (starts) return starts;
    const sub = plans.find(p => {
      const pn = String(p.name || '').trim().toLowerCase();
      return pn && (q.includes(pn) || pn.includes(q));
    });
    return sub || plans[0];
  }

  function generateNextMemberCode(gym, existingMembers) {
    const prefix = String(gym?.gymCode || gym?.name || 'MSG')
      .replace(/[^A-Za-z0-9]/g, '')
      .slice(0, 3)
      .toUpperCase() || 'MSG';
    let maxNum = 0;
    const re = new RegExp(`^${prefix}-(\\d+)$`, 'i');
    for (const m of (existingMembers || [])) {
      const code = String(m?.memberCode || '').trim();
      const match = re.exec(code) || /-(\d+)$/.exec(code);
      if (match) {
        const n = parseInt(match[1], 10);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    }
    return `${prefix}-${String(maxNum + 1).padStart(3, '0')}`;
  }

  function parseBooleanOptIn(raw, defaultVal = true) {
    if (raw === undefined || raw === null || raw === '') return defaultVal;
    if (typeof raw === 'boolean') return raw;
    const s = String(raw).trim().toLowerCase();
    if (['no', 'false', '0', 'off', 'n', 'decline', 'declined', 'stop', 'opt out'].includes(s)) return false;
    if (['yes', 'true', '1', 'on', 'y', 'agree', 'agreed', 'accept', 'accepted', 'start', 'opt in'].includes(s)) return true;
    return defaultVal;
  }

  function parseBooleanPaid(raw) {
    if (raw === true) return true;
    const s = String(raw || '').trim().toLowerCase();
    return ['paid', 'yes', 'true', '1', 'active', 'confirmed', 'done', 'received'].includes(s);
  }

  async function upsertGymFormMember({ gymId, gym, plans, existingMembers, payload, source }) {
    const cleanName = String(payload?.name || '').trim().slice(0, 100);
    const cleanPhone = normalizePhone(payload?.phone);
    const rawEmail = String(payload?.email || '').trim().toLowerCase();
    const cleanEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : '';

    if (cleanName.length < 2) return { created: false, skipped: true, reason: 'invalid_name' };
    if (!cleanPhone && !cleanEmail) return { created: false, skipped: true, reason: 'missing_contact' };

    const existing = (existingMembers || []).find(m => {
      if (m.status === 'deleted') return false;
      if (cleanPhone && normalizePhone(m.phone) === cleanPhone) return true;
      if (cleanEmail && String(m.email || '').trim().toLowerCase() === cleanEmail) return true;
      return false;
    });

    if (existing) {
      return {
        created: false,
        duplicate: true,
        memberDocId: existing.id,
        memberCode: existing.memberCode || '',
      };
    }

    const matchedPlan = matchPlanByName(plans, payload?.plan);
    const planId = matchedPlan?.id || '';
    const planName = matchedPlan?.name || (String(payload?.plan || '').trim().slice(0, 60) || 'Membership');
    const amount = Number(matchedPlan?.price) || 0;
    const durationDays = Number(matchedPlan?.durationDays) > 0 ? Number(matchedPlan.durationDays) : 30;
    const startObj = parseFlexibleDate(payload?.startDate, now());
    const endObj = new Date(startObj.getTime() + durationDays * DAY_MS);
    const whatsappOptIn = parseBooleanOptIn(payload?.whatsappOptIn, true);
    const isPaid = parseBooleanPaid(payload?.paid);
    const memberCode = generateNextMemberCode(gym, existingMembers);
    const uid = `${source}_${now()}_${crypto.randomBytes(3).toString('hex')}`;
    const memberDocId = `${gymId}_${uid}`;
    const ts = new Date(now());

    const docData = {
      uid,
      gymId,
      memberCode,
      name: cleanName,
      phone: cleanPhone || '',
      email: cleanEmail || '',
      role: 'member',
      status: 'active',
      membershipStatus: isPaid ? 'active' : 'pending_payment',
      membershipPlanId: planId,
      membershipPlanName: planName,
      membershipPlanPrice: amount,
      membershipStartDate: startObj,
      membershipEndDate: endObj,
      whatsappOptIn,
      source,
      joinedAt: ts,
    };

    await db.doc(`members/${memberDocId}`).set(docData);
    existingMembers.push({ id: memberDocId, ...docData });

    return {
      created: true,
      duplicate: false,
      memberDocId,
      memberCode,
      name: cleanName,
      planName,
      amount,
      endDate: endObj,
    };
  }

  function detectCsvColumns(headers) {
    const cols = { name: '', phone: '', email: '', plan: '', startDate: '', consent: '', paid: '' };
    const lowerHeaders = headers.map(h => ({ raw: h, l: String(h || '').trim().toLowerCase() }));

    for (const { raw, l } of lowerHeaders) {
      if (!cols.name && (l.includes('name') || l === 'member')) cols.name = raw;
      if (!cols.phone && (l.includes('whatsapp') || l.includes('phone') || l.includes('mobile') || l.includes('contact'))) cols.phone = raw;
      if (!cols.email && (l.includes('email') || l.includes('mail'))) cols.email = raw;
      if (!cols.plan && (l.includes('plan') || l.includes('membership') || l.includes('package'))) cols.plan = raw;
      if (!cols.consent && (l.includes('consent') || l.includes('opt') || l.includes('agree') || l.includes('reminder'))) cols.consent = raw;
      if (!cols.paid && (l.includes('paid') || l.includes('fee status') || l.includes('payment status'))) cols.paid = raw;
    }
    // Prefer "start" over "join", and both over generic "date" (avoids picking Google Form "Timestamp")
    const startMatch = lowerHeaders.find(({ l }) => l.includes('start'));
    const joinMatch = lowerHeaders.find(({ l }) => l.includes('join'));
    const dateMatch = lowerHeaders.find(({ l }) => l.includes('date') && !l.includes('expir') && !l.includes('end'));
    cols.startDate = (startMatch || joinMatch || dateMatch)?.raw || '';
    return cols;
  }

  function normalizeFormWebhookPayload(body) {
    const out = {
      name: body?.name || body?.memberName || body?.fullName || '',
      phone: body?.phone || body?.whatsapp || body?.whatsappNumber || body?.mobile || '',
      email: body?.email || '',
      plan: body?.plan || body?.membershipPlan || '',
      startDate: body?.startDate || '',
      whatsappOptIn: body?.whatsappOptIn !== undefined ? body.whatsappOptIn : body?.whatsappConsent,
      paid: body?.paid !== undefined ? body.paid : body?.feeStatus,
    };

    const keys = Object.keys(body || {});
    for (const k of keys) {
      if (['gymId', 'secret', 'name', 'memberName', 'fullName', 'phone', 'whatsapp', 'whatsappNumber', 'mobile', 'email', 'plan', 'membershipPlan', 'startDate', 'whatsappOptIn', 'whatsappConsent', 'paid', 'feeStatus'].includes(k)) {
        continue;
      }
      const l = k.toLowerCase();
      const val = body[k];
      if (val === undefined || val === null || val === '') continue;
      if (!out.name && (l.includes('name') || l === 'member')) out.name = val;
      else if (!out.phone && (l.includes('whatsapp') || l.includes('phone') || l.includes('mobile') || l.includes('contact'))) out.phone = val;
      else if (!out.email && (l.includes('email') || l.includes('mail'))) out.email = val;
      else if (!out.plan && (l.includes('plan') || l.includes('membership') || l.includes('package'))) out.plan = val;
      else if (!out.startDate && (l.includes('start') || l.includes('join') || (l.includes('date') && !l.includes('expir')))) out.startDate = val;
      else if (out.whatsappOptIn === undefined && (l.includes('consent') || l.includes('opt') || l.includes('agree') || l.includes('reminder'))) out.whatsappOptIn = val;
      else if (out.paid === undefined && (l.includes('paid') || l.includes('fee status') || l.includes('payment status'))) out.paid = val;
    }
    return out;
  }

  async function syncGymLinkedCsv({ gymId, gym, csvUrlOverride }) {
    const csvUrl = String(csvUrlOverride || gym?.settings?.linkedCsvUrl || '').trim();
    if (!isSafePublicCsvUrl(csvUrl)) {
      const e = new Error('Please provide a valid public HTTPS CSV URL.');
      e.status = 400;
      throw e;
    }

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    let csvText = '';
    try {
      const r = await fetchFn(csvUrl, { signal: ctl.signal });
      if (!r.ok) {
        const e = new Error(`Failed to fetch linked CSV (HTTP ${r.status}).`);
        e.status = 502;
        throw e;
      }
      csvText = await r.text();
    } catch (err) {
      if (err.status) throw err;
      const e = new Error(err?.name === 'AbortError' ? 'Linked CSV fetch timed out.' : 'Unable to fetch linked CSV URL.');
      e.status = err?.name === 'AbortError' ? 504 : 502;
      throw e;
    } finally {
      clearTimeout(timer);
    }

    if (csvText.length > 2 * 1024 * 1024) {
      const e = new Error('Linked CSV exceeds maximum size of 2 MB.');
      e.status = 400;
      throw e;
    }

    const { headers, rows } = parseCsvRows(csvText);
    if (!headers.length || rows.length === 0) {
      await db.doc(`gyms/${gymId}`).update({
        'settings.lastCsvSyncAt': new Date(now()),
        'settings.lastCsvSyncCount': 0,
      }).catch(() => {});
      return { ok: true, imported: 0, skipped: 0, totalRows: 0 };
    }
    if (rows.length > 2000) {
      const e = new Error('Linked CSV has too many rows (max 2000).');
      e.status = 400;
      throw e;
    }

    const cols = detectCsvColumns(headers);
    const [membersSnap, plansSnap] = await Promise.all([
      db.collection('members').where('gymId', '==', gymId).get(),
      db.collection(`gyms/${gymId}/membership_plans`).get(),
    ]);
    const existingMembers = membersSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    const plans = plansSnap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .filter(p => p.isActive !== false);

    let imported = 0;
    let skipped = 0;
    for (const rowObj of rows) {
      const res = await upsertGymFormMember({
        gymId,
        gym,
        plans,
        existingMembers,
        source: 'csv_sync',
        payload: {
          name: cols.name ? rowObj[cols.name] : '',
          phone: cols.phone ? rowObj[cols.phone] : '',
          email: cols.email ? rowObj[cols.email] : '',
          plan: cols.plan ? rowObj[cols.plan] : '',
          startDate: cols.startDate ? rowObj[cols.startDate] : '',
          whatsappOptIn: cols.consent ? rowObj[cols.consent] : undefined,
          paid: cols.paid ? rowObj[cols.paid] : undefined,
        },
      });
      if (res.created) imported += 1;
      else skipped += 1;
    }

    await db.doc(`gyms/${gymId}`).update({
      'settings.lastCsvSyncAt': new Date(now()),
      'settings.lastCsvSyncCount': imported,
    }).catch(() => {});

    return { ok: true, imported, skipped, totalRows: rows.length };
  }

  // ── Google Form Real-Time Webhook (private Sheet Apps Script) ─────────────
  app.post('/api/integrations/google-form-webhook', limit('gform-hook', 30, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Database not configured' });
      const body = req.body || {};
      const gymId = String(body.gymId || '').trim();
      const secret = String(req.get('X-MSG-Webhook-Secret') || body.secret || '').trim();

      if (!/^[A-Za-z0-9_-]{4,64}$/.test(gymId)) {
        return res.status(400).json({ error: 'Invalid gymId.' });
      }
      const gymSnap = await db.doc(`gyms/${gymId}`).get();
      if (!gymSnap.exists) return res.status(404).json({ error: 'Gym not found.' });
      const gym = gymSnap.data() || {};
      const expectedSecret = String(gym.settings?.googleFormWebhookSecret || '').trim();
      if (!expectedSecret || !secret || !safeEqualStringHash(secret, expectedSecret)) {
        return res.status(403).json({ error: 'Invalid webhook secret.' });
      }

      const [membersSnap, plansSnap] = await Promise.all([
        db.collection('members').where('gymId', '==', gymId).get(),
        db.collection(`gyms/${gymId}/membership_plans`).get(),
      ]);
      const existingMembers = membersSnap.docs.map(d => ({ id: d.id, ...d.data() }));
      const plans = plansSnap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(p => p.isActive !== false);

      const payload = normalizeFormWebhookPayload(body);
      const result = await upsertGymFormMember({
        gymId,
        gym,
        plans,
        existingMembers,
        payload,
        source: 'google_form',
      });

      if (result.skipped) {
        return res.status(400).json({ error: 'Valid name and phone or email are required.' });
      }

      if (result.created) {
        const msg = `New Google Form Registration: ${result.name} (${result.memberCode}) — ${result.planName} (₹${Number(result.amount || 0).toLocaleString('en-IN')})`;
        if (gym.ownerUid) {
          await sendToUser({
            uid: gym.ownerUid,
            title: 'New Google Form Member',
            body: msg,
            data: { route: 'members', type: 'google_form_registration' },
          });
          await logDelivery({ gymId, uid: gym.ownerUid, type: 'google_form_registration', title: 'New Google Form Member', body: msg });
        }
        const ownerPhone = normalizePhone(gym.settings?.ownerWhatsAppPhone);
        if (ownerPhone) {
          await sendWhatsAppText({ to: ownerPhone, text: msg });
        }
      }

      res.json({
        ok: true,
        created: !!result.created,
        duplicate: !!result.duplicate,
        memberDocId: result.memberDocId || '',
        memberCode: result.memberCode || '',
      });
    } catch (err) { handleErr(res, err, 'Google Form webhook failed'); }
  });

  // ── Manual / On-Demand Linked CSV Sync ────────────────────────────────────
  app.post('/api/gym/:gymId/sync-csv', requireAuth, limit('csv-sync', 10, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Database not configured' });
      const { gymId } = req.params;
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(gymId || '')) {
        return res.status(400).json({ error: 'Invalid gymId.' });
      }
      const gymSnap = await db.doc(`gyms/${gymId}`).get();
      if (!gymSnap.exists) return res.status(404).json({ error: 'Gym not found.' });
      const gym = gymSnap.data() || {};
      if (gym.ownerUid !== req.uid) return res.status(403).json({ error: 'Not the owner of this gym.' });

      const csvUrlOverride = typeof req.body?.csvUrl === 'string' && req.body.csvUrl.trim()
        ? req.body.csvUrl.trim()
        : undefined;
      if (!isSafePublicCsvUrl(csvUrlOverride || gym.settings?.linkedCsvUrl || '')) {
        return res.status(400).json({ error: 'Please enter a valid public HTTPS Google Sheet CSV URL.' });
      }

      const result = await syncGymLinkedCsv({ gymId, gym, csvUrlOverride });
      res.json(result);
    } catch (err) { handleErr(res, err, 'CSV sync failed'); }
  });

  // ── Master Gym CSV Export (formula-injection safe) ────────────────────────
  app.get('/api/gym/:gymId/export-csv', requireAuth, limit('csv-export', 20, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Database not configured' });
      const { gymId } = req.params;
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(gymId || '')) {
        return res.status(400).json({ error: 'Invalid gymId.' });
      }
      const gymSnap = await db.doc(`gyms/${gymId}`).get();
      if (!gymSnap.exists) return res.status(404).json({ error: 'Gym not found.' });
      const gym = gymSnap.data() || {};
      if (gym.ownerUid !== req.uid) return res.status(403).json({ error: 'Not the owner of this gym.' });

      const [membersSnap, plansSnap] = await Promise.all([
        db.collection('members').where('gymId', '==', gymId).get(),
        db.collection(`gyms/${gymId}/membership_plans`).get(),
      ]);
      const planPrices = {};
      plansSnap.docs.forEach(d => { planPrices[d.id] = Number(d.data()?.price) || 0; });

      const nowMs = now();
      const header = [
        'Member ID', 'Name', 'Phone', 'Email', 'Plan', 'Fee (INR)',
        'Start Date', 'Expiry Date', 'Days Left', 'Status',
        'WhatsApp Opt-In', 'Source', 'Joined At',
      ];
      const lines = [header.map(escapeCsvCell).join(',')];

      for (const d of membersSnap.docs) {
        const m = d.data();
        if (m.status === 'deleted') continue;
        const startD = toDateObj(m.membershipStartDate);
        const endD = toDateObj(m.membershipEndDate);
        const joinedD = toDateObj(m.joinedAt);
        const daysLeft = endD ? Math.ceil((endD.getTime() - nowMs) / DAY_MS) : '';
        const fee = Number(m.membershipPlanPrice) || planPrices[m.membershipPlanId] || 0;
        const row = [
          m.memberCode || '',
          m.name || '',
          m.phone || '',
          m.email || '',
          m.membershipPlanName || '',
          fee,
          startD ? startD.toISOString().slice(0, 10) : '',
          endD ? endD.toISOString().slice(0, 10) : '',
          daysLeft,
          m.membershipStatus || m.status || '',
          m.whatsappOptIn === false ? 'No' : 'Yes',
          m.source || 'app',
          joinedD ? joinedD.toISOString().slice(0, 10) : '',
        ];
        lines.push(row.map(escapeCsvCell).join(','));
      }

      const slug = String(gym.name || 'gym').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'gym';
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="${slug}-members.csv"`);
      res.send(lines.join('\r\n'));
    } catch (err) { handleErr(res, err, 'CSV export failed'); }
  });

  // ── Public Counter QR Walk-In Routes (no login required) ──────────────────
  app.get('/api/public/gym/:code', limit('pub-gym', 30, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Database not configured' });
      const gymHit = await findGymByCodeAny(req.params.code);
      if (!gymHit) return res.status(404).json({ error: 'Gym not found for this QR code.' });
      const plansSnap = await db.collection(`gyms/${gymHit.id}/membership_plans`).get();
      const plans = plansSnap.docs
        .map(d => ({ id: d.id, ...d.data() }))
        .filter(p => p.isActive !== false)
        .map(p => ({
          id: p.id,
          name: p.name || 'Membership',
          price: Number(p.price) || 0,
          durationDays: Number(p.durationDays) || 30,
          description: p.description || '',
        }));
      res.json({
        gymId: gymHit.id,
        code: gymHit.data.gymCode || String(req.params.code).toUpperCase(),
        name: gymHit.data.name || 'Gym',
        upiId: gymHit.data.settings?.upiId || '',
        ownerWhatsAppPhone: normalizePhone(gymHit.data.settings?.ownerWhatsAppPhone),
        plans,
      });
    } catch (err) { handleErr(res, err, 'Failed to load gym'); }
  });

  app.post('/api/public/walkin-register', limit('pub-walkin', 10, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Database not configured' });
      const { code, name, phone, planId, startDate, whatsappOptIn } = req.body || {};
      const cleanName = typeof name === 'string' ? name.trim().slice(0, 100) : '';
      const cleanPhone = normalizePhone(phone);
      const optIn = parseBooleanOptIn(whatsappOptIn, true);
      if (cleanName.length < 2) return res.status(400).json({ error: 'Please enter a valid full name.' });
      if (!cleanPhone) return res.status(400).json({ error: 'Please enter a valid WhatsApp number.' });
      if (!planId || typeof planId !== 'string') return res.status(400).json({ error: 'Please select a membership plan.' });
      const startStr = /^\d{4}-\d{2}-\d{2}$/.test(startDate || '') ? startDate : new Date(now()).toISOString().slice(0, 10);

      const gymHit = await findGymByCodeAny(code);
      if (!gymHit) return res.status(404).json({ error: 'Gym not found.' });
      const gymId = gymHit.id;
      const gym = gymHit.data || {};

      const [planSnap, existingSnap] = await Promise.all([
        db.doc(`gyms/${gymId}/membership_plans/${planId}`).get(),
        db.collection('members').where('gymId', '==', gymId).get(),
      ]);
      if (!planSnap.exists) return res.status(404).json({ error: 'Selected plan not found.' });
      const plan = planSnap.data();
      const amount = Number(plan.price) || 0;
      const durationDays = Number(plan.durationDays) > 0 ? Number(plan.durationDays) : 30;
      const startObj = new Date(`${startStr}T00:00:00.000Z`);
      const endObj = new Date(startObj.getTime() + durationDays * DAY_MS);
      const endStr = endObj.toISOString().slice(0, 10);

      const memberCode = generateNextMemberCode(gym, existingSnap.docs.map(d => d.data()));
      const uid = `walkin_${now()}_${crypto.randomBytes(3).toString('hex')}`;
      const memberDocId = `${gymId}_${uid}`;
      const receiptToken = crypto.randomBytes(16).toString('hex');

      await db.doc(`members/${memberDocId}`).set({
        uid,
        gymId,
        memberCode,
        name: cleanName,
        phone: cleanPhone,
        email: '',
        role: 'member',
        status: 'active',
        membershipStatus: 'pending_payment',
        membershipPlanId: planId,
        membershipPlanName: plan.name || 'Membership',
        membershipPlanPrice: amount,
        membershipStartDate: startObj,
        membershipEndDate: endObj,
        whatsappOptIn: optIn,
        source: 'qr_walkin',
        receiptToken,
        joinedAt: new Date(now()),
      });

      const paymentLinkUrl = await createRazorpayPaymentLink({
        amountPaise: Math.round(amount * 100),
        description: `${gym.name || 'Gym'} — ${plan.name || 'Membership'} (${cleanName})`,
        customerName: cleanName,
        customerPhone: cleanPhone,
        notes: { kind: 'member_renewal', gymId, memberDocId, planId, memberName: cleanName, planName: plan.name || 'Membership' },
      });

      // Immediate welcome message to member via Meta WhatsApp Cloud API (if opted-in & configured)
      if (optIn) {
        await sendWhatsAppMessage({
          to: cleanPhone,
          templateName: 'msg_welcome',
          params: [cleanName, gym.name || 'our gym', plan.name || 'Membership', startStr, endStr],
          fallbackText: `Welcome to ${gym.name || 'our gym'}, ${cleanName}! 💪\nID: ${memberCode}\nPlan: ${plan.name || 'Membership'} (₹${amount.toLocaleString('en-IN')})\nStart: ${startStr}\nExpiry: ${endStr}\n\nWe'll remind you on WhatsApp before your plan expires. Reply STOP to opt out.${paymentLinkUrl ? `\n\nPay online: ${paymentLinkUrl}` : ''}`,
        });
      }

      const ownerPhone = normalizePhone(gym.settings?.ownerWhatsAppPhone);
      const waOwnerText = `Hi! I just registered via QR & paid at ${gym.name || 'your gym'}:\nMember ID: ${memberCode}\nName: ${cleanName}\nPlan: ${plan.name || 'Membership'}\nAmount: ₹${amount.toLocaleString('en-IN')}\nPhone: +${cleanPhone}\nStart: ${startStr}\nExpiry: ${endStr}`;
      const ownerWhatsAppLink = ownerPhone
        ? `https://wa.me/${ownerPhone}?text=${encodeURIComponent(waOwnerText)}`
        : '';

      res.json({
        ok: true,
        memberDocId,
        memberCode,
        receiptToken,
        gymName: gym.name || 'Gym',
        planName: plan.name || 'Membership',
        amount,
        startDate: startStr,
        endDate: endStr,
        upiId: gym.settings?.upiId || '',
        paymentLinkUrl,
        ownerWhatsAppPhone: ownerPhone,
        ownerWhatsAppLink,
      });
    } catch (err) { handleErr(res, err, 'Walk-in registration failed'); }
  });

  app.post('/api/public/walkin-paid-notify', limit('pub-walkin-paid', 10, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Database not configured' });
      const { gymId, memberDocId, receiptToken, paymentRef } = req.body || {};
      if (!gymId || !memberDocId || !receiptToken) {
        return res.status(400).json({ error: 'Missing required payment notification fields.' });
      }
      const [gymSnap, memSnap] = await Promise.all([
        db.doc(`gyms/${gymId}`).get(),
        db.doc(`members/${memberDocId}`).get(),
      ]);
      if (!gymSnap.exists || !memSnap.exists) return res.status(404).json({ error: 'Registration not found.' });
      const mem = memSnap.data();
      if (mem.gymId !== gymId || !mem.receiptToken || !safeEqualStringHash(receiptToken, mem.receiptToken)) {
        return res.status(403).json({ error: 'Invalid receipt token.' });
      }

      const fresh = await claimIdempotencyKey(`walkin_paid_notify_${memberDocId}`, DAY_MS);
      if (!fresh) return res.json({ ok: true, duplicate: true, ownerNotifiedWhatsApp: true, ownerNotifiedPush: true });

      const cleanRef = typeof paymentRef === 'string' ? paymentRef.trim().slice(0, 80) : '';
      await db.doc(`members/${memberDocId}`).update({
        qrPaymentReportedAt: new Date(now()),
        ...(cleanRef ? { qrPaymentRef: cleanRef } : {}),
      });

      const methodLabel = cleanRef ? `QR / UPI (Ref: ${cleanRef})` : 'QR / UPI';
      const notifyRes = await notifyOwnerMemberPaid({
        gymId,
        gym: gymSnap.data(),
        memberName: mem.name || 'Member',
        amount: Number(mem.membershipPlanPrice) || 0,
        planName: mem.membershipPlanName || 'Membership',
        method: methodLabel,
        endDate: mem.membershipEndDate,
        pending: true,
      });

      res.json({ ok: true, ...notifyRes });
    } catch (err) { handleErr(res, err, 'Payment notification failed'); }
  });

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
      winbackRemindersSent: 0,
      campaignsDispatched: 0,
      inactivitySent: 0,
      digestsSent: 0,
      csvSyncedMembers: 0,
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

        // 0. Auto-sync linked Google Sheet CSV if enabled
        if (gym.settings?.csvSyncEnabled && gym.settings?.linkedCsvUrl) {
          try {
            const syncRes = await syncGymLinkedCsv({ gymId, gym });
            summary.csvSyncedMembers += Number(syncRes?.imported) || 0;
          } catch (syncErr) {
            console.warn(`[MSG CSV Sync] Gym ${gymId} failed:`, syncErr?.message || syncErr);
          }
        }

        const membersSnap = await db.collection('members').where('gymId', '==', gymId).get();
        const activeMembers = membersSnap.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .filter(mem => mem.status === 'active' && mem.uid && !String(mem.uid).startsWith('imported_'));

        let expiringCount = 0;
        let inactiveCount = 0;

        for (const mem of activeMembers) {
          const { uid, name, membershipEndDate, membershipStatus, membershipPlanName } = mem;
          const endDate = toDateObj(membershipEndDate);

          // 1. Membership expiry & 3-stage reminders (-3d before, 0d expiry day, +3d win-back)
          if (endDate) {
            const endDateKey = endDate.toISOString().slice(0, 10);
            const daysLeft = Math.ceil((endDate.getTime() - nowMs) / DAY_MS);
            if (daysLeft >= 0 && daysLeft <= 7 && membershipStatus !== 'pending_payment') expiringCount += 1;
            const memberPhone = normalizePhone(mem.phone);

            if (daysLeft < 0 && membershipStatus !== 'expired' && membershipStatus !== 'pending_payment') {
              const fresh = await claimIdempotencyKey(`mem_expired_${gymId}_${uid}_${endDateKey}`, 30 * DAY_MS);
              if (fresh) {
                await db.doc(`members/${mem.id}`).update({ membershipStatus: 'expired', updatedAt: new Date(nowMs) }).catch(() => {});
                const payLink = await createRazorpayPaymentLink({
                  amountPaise: Math.round((Number(mem.membershipPlanPrice) || 0) * 100),
                  description: `${gym.name || 'Gym'} — ${membershipPlanName || 'Membership'} Renewal`,
                  customerName: name || 'Member',
                  customerPhone: memberPhone,
                  notes: { kind: 'member_renewal', gymId, memberDocId: mem.id, planId: mem.membershipPlanId || '', memberName: name || 'Member', planName: membershipPlanName || 'Membership' },
                });
                const mTitle = 'Your Membership Expired';
                const mBody = `Your ${membershipPlanName || 'gym'} membership has expired. Renew to keep training!`;
                await sendToUser({ uid, title: mTitle, body: mBody, data: { route: 'membership', type: 'membership_essential' } });
                if (memberPhone && mem.whatsappOptIn !== false) {
                  await sendWhatsAppMessage({
                    to: memberPhone,
                    templateName: 'msg_expiry_day',
                    params: [name || 'Member', membershipPlanName || 'Membership', payLink || 'Visit front desk'],
                    fallbackText: `Hi ${name || 'there'}, your ${membershipPlanName || 'gym'} membership expired today. Renew now to keep training!${payLink ? `\n\nPay here: ${payLink}` : ''}`,
                  });
                }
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
            }

            if (daysLeft >= 0 && daysLeft <= 3 && membershipStatus !== 'expired' && membershipStatus !== 'pending_payment') {
              const bucket = daysLeft === 0 ? '0d' : '3d';
              const fresh = await claimIdempotencyKey(`mem_expiring_${gymId}_${uid}_${endDateKey}_${bucket}`, 7 * DAY_MS);
              if (fresh) {
                const payLink = await createRazorpayPaymentLink({
                  amountPaise: Math.round((Number(mem.membershipPlanPrice) || 0) * 100),
                  description: `${gym.name || 'Gym'} — ${membershipPlanName || 'Membership'} Renewal`,
                  customerName: name || 'Member',
                  customerPhone: memberPhone,
                  notes: { kind: 'member_renewal', gymId, memberDocId: mem.id, planId: mem.membershipPlanId || '', memberName: name || 'Member', planName: membershipPlanName || 'Membership' },
                });
                const whenLabel = daysLeft === 0 ? 'today' : `in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`;
                const title = daysLeft === 0 ? 'Membership Expires Today' : 'Membership Expiring Soon';
                const body = `Your ${membershipPlanName || 'gym'} membership expires ${whenLabel}. Renew at the front desk to keep training!`;
                await sendToUser({ uid, title, body, data: { route: 'membership', type: 'membership_reminder' } });
                if (memberPhone && mem.whatsappOptIn !== false) {
                  await sendWhatsAppMessage({
                    to: memberPhone,
                    templateName: daysLeft === 0 ? 'msg_expiry_day' : 'msg_expiry_3d',
                    params: [name || 'Member', membershipPlanName || 'Membership', endDateKey, payLink || 'Visit front desk'],
                    fallbackText: `Hi ${name || 'there'}, your ${membershipPlanName || 'gym'} membership expires ${whenLabel} (${formatDateIN(endDate)}).${payLink ? `\n\nPay online to auto-renew: ${payLink}` : '\n\nRenew at the gym desk to keep training!'}`,
                  });
                }
                await logDelivery({ gymId, uid, type: 'membership_reminder', title, body });
                summary.expiryRemindersSent += 1;
              }
            } else if (daysLeft <= -3 && daysLeft >= -5 && membershipStatus !== 'pending_payment') {
              const fresh = await claimIdempotencyKey(`mem_winback_${gymId}_${uid}_${endDateKey}`, 30 * DAY_MS);
              if (fresh) {
                const payLink = await createRazorpayPaymentLink({
                  amountPaise: Math.round((Number(mem.membershipPlanPrice) || 0) * 100),
                  description: `${gym.name || 'Gym'} — ${membershipPlanName || 'Membership'} Comeback Renewal`,
                  customerName: name || 'Member',
                  customerPhone: memberPhone,
                  notes: { kind: 'member_renewal', gymId, memberDocId: mem.id, planId: mem.membershipPlanId || '', memberName: name || 'Member', planName: membershipPlanName || 'Membership' },
                });
                const title = 'We miss you — renew your plan!';
                const body = `Your ${membershipPlanName || 'gym'} plan expired ${Math.abs(daysLeft)} days ago. Come back anytime!`;
                await sendToUser({ uid, title, body, data: { route: 'membership', type: 'membership_winback' } });
                if (memberPhone && mem.whatsappOptIn !== false) {
                  await sendWhatsAppMessage({
                    to: memberPhone,
                    templateName: 'msg_winback_3d',
                    params: [name || 'Member', membershipPlanName || 'Membership', payLink || 'Visit front desk'],
                    fallbackText: `Plan expired! Come back to ${gym.name || 'the gym'}, ${name || 'friend'} — your renewal link is ready.${payLink ? `\n\nRenew now: ${payLink}` : ''}`,
                  });
                }
                await logDelivery({ gymId, uid, type: 'membership_reminder', title, body });
                summary.winbackRemindersSent += 1;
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

  // ── Per-Gym Automated 30-Min Rolling CSV Backups (Private GitHub Repo) ───
  const MAX_BACKUPS_PER_GYM = 5;
  const BACKUP_FILENAME_RE = /^backup-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.csv$/;
  const GITHUB_REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

  function getBackupGithubConfig() {
    const repo = String(env.BACKUP_GITHUB_REPO || '').trim();
    const token = String(env.BACKUP_GITHUB_TOKEN || '').trim();
    const branch = String(env.BACKUP_GITHUB_BRANCH || 'main').trim() || 'main';
    if (!repo || !token || !GITHUB_REPO_RE.test(repo)) return null;
    return { repo, token, branch };
  }

  async function ghBackupRequest(relPath, { method = 'GET', body } = {}) {
    const cfg = getBackupGithubConfig();
    if (!cfg) {
      const e = new Error('Backup storage not configured on server (set BACKUP_GITHUB_REPO and BACKUP_GITHUB_TOKEN).');
      e.status = 503;
      throw e;
    }
    const cleanPath = String(relPath || '').replace(/^\/+/, '');
    const sep = cleanPath.includes('?') ? '&' : '?';
    const url = method === 'GET'
      ? `https://api.github.com/repos/${cfg.repo}/contents/${cleanPath}${sep}ref=${encodeURIComponent(cfg.branch)}`
      : `https://api.github.com/repos/${cfg.repo}/contents/${cleanPath}`;

    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 12000);
    try {
      const r = await fetchFn(url, {
        method,
        signal: ctl.signal,
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'MSG-Backup-Engine',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      return r;
    } finally {
      clearTimeout(timer);
    }
  }

  async function listGymBackupFiles(gymId) {
    const r = await ghBackupRequest(`backups/${encodeURIComponent(gymId)}`);
    if (r.status === 404) return [];
    if (!r.ok) {
      const e = new Error(`Failed to list backups (GitHub HTTP ${r.status}).`);
      e.status = 502;
      throw e;
    }
    const data = await r.json().catch(() => []);
    if (!Array.isArray(data)) return [];
    return data
      .filter(f => f && f.type === 'file' && BACKUP_FILENAME_RE.test(f.name || ''))
      .map(f => ({
        filename: f.name,
        size: Number(f.size) || 0,
        sha: f.sha || '',
        path: f.path || `backups/${gymId}/${f.name}`,
      }))
      .sort((a, b) => b.filename.localeCompare(a.filename));
  }

  async function fetchGymBackupCsv(gymId, filename) {
    const r = await ghBackupRequest(`backups/${encodeURIComponent(gymId)}/${encodeURIComponent(filename)}`);
    if (r.status === 404) {
      const e = new Error('Backup file not found.');
      e.status = 404;
      throw e;
    }
    if (!r.ok) {
      const e = new Error(`Failed to fetch backup file (GitHub HTTP ${r.status}).`);
      e.status = 502;
      throw e;
    }
    const data = await r.json().catch(() => ({}));
    const b64 = String(data.content || '').replace(/\s+/g, '');
    if (!b64) {
      const e = new Error('Backup file is empty.');
      e.status = 502;
      throw e;
    }
    return Buffer.from(b64, 'base64').toString('utf8');
  }

  function formatBackupFilename(ms) {
    const d = new Date(ms);
    const p = (n) => String(n).padStart(2, '0');
    return `backup-${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}_${p(d.getUTCHours())}-${p(d.getUTCMinutes())}-${p(d.getUTCSeconds())}.csv`;
  }

  function unescapeFormulaPrefix(val) {
    const s = String(val === null || val === undefined ? '' : val);
    if (s.length >= 2 && s[0] === "'" && /^[=+\-@\t\r]/.test(s[1])) {
      return s.slice(1);
    }
    return s;
  }

  function buildGymBackupCsv({ members, planPrices, nowMs }) {
    const header = [
      'Member ID', 'Name', 'Phone', 'Email', 'Plan', 'Plan ID', 'Fee (INR)',
      'Start Date', 'Expiry Date', 'Days Left', 'Status',
      'WhatsApp Opt-In', 'Source', 'Joined At', 'UID',
    ];
    const lines = [header.map(escapeCsvCell).join(',')];
    let activeCount = 0;

    for (const m of members) {
      if (m.status === 'deleted') continue;
      activeCount += 1;
      const startD = toDateObj(m.membershipStartDate);
      const endD = toDateObj(m.membershipEndDate);
      const joinedD = toDateObj(m.joinedAt);
      const daysLeft = endD ? Math.ceil((endD.getTime() - nowMs) / DAY_MS) : '';
      const fee = Number(m.membershipPlanPrice) || planPrices[m.membershipPlanId] || 0;
      const row = [
        m.memberCode || '',
        m.name || '',
        m.phone || '',
        m.email || '',
        m.membershipPlanName || '',
        m.membershipPlanId || '',
        fee,
        startD ? startD.toISOString().slice(0, 10) : '',
        endD ? endD.toISOString().slice(0, 10) : '',
        daysLeft,
        m.membershipStatus || m.status || '',
        m.whatsappOptIn === false ? 'No' : 'Yes',
        m.source || 'app',
        joinedD ? joinedD.toISOString().slice(0, 10) : '',
        m.uid || '',
      ];
      lines.push(row.map(escapeCsvCell).join(','));
    }

    return { csv: lines.join('\r\n'), activeCount };
  }

  async function runGymCsvBackup({ gymId, gym, force = false }) {
    const cfg = getBackupGithubConfig();
    if (!cfg) return { ok: false, unconfigured: true };

    const nowMs = now();
    const ts = new Date(nowMs);
    const [membersSnap, plansSnap] = await Promise.all([
      db.collection('members').where('gymId', '==', gymId).get(),
      db.collection(`gyms/${gymId}/membership_plans`).get(),
    ]);
    const planPrices = {};
    plansSnap.docs.forEach(d => { planPrices[d.id] = Number(d.data()?.price) || 0; });
    const members = membersSnap.docs.map(d => ({ id: d.id, ...d.data() }));
    const { csv, activeCount } = buildGymBackupCsv({ members, planPrices, nowMs });

    const prevMeta = gym?.backupMeta || {};
    const prevHealthy = Number(prevMeta.lastHealthyCount) || 0;

    // Anti-Corruption / Crash Guard: refuse to overwrite healthy snapshots on sudden collapse
    if (!force && prevHealthy >= 3 && (activeCount === 0 || activeCount < Math.floor(prevHealthy * 0.5))) {
      const errMsg = `Sudden member count drop detected (${prevHealthy} -> ${activeCount}). Backup skipped to protect healthy snapshots.`;
      await db.doc(`gyms/${gymId}`).update({
        backupMeta: {
          ...prevMeta,
          lastStatus: 'corruption_blocked',
          lastCheckedAt: ts,
          lastError: errMsg,
        },
      }).catch(() => {});

      const alertText = `URGENT Backup Guard: ${gym?.name || 'Your gym'} member count dropped from ${prevHealthy} to ${activeCount}. Existing ${MAX_BACKUPS_PER_GYM} healthy CSV backups were protected. Open MSG Settings -> Backups to inspect or restore.`;
      if (gym?.ownerUid) {
        await sendToUser({
          uid: gym.ownerUid,
          title: 'URGENT: Backup Guard Triggered',
          body: alertText,
          data: { route: 'settings', type: 'backup_corruption_guard', gymId },
        });
        await logDelivery({ gymId, uid: gym.ownerUid, type: 'backup_corruption_guard', title: 'URGENT: Backup Guard Triggered', body: alertText });
      }
      const ownerPhone = normalizePhone(gym?.settings?.ownerWhatsAppPhone);
      if (ownerPhone) {
        await sendWhatsAppText({ to: ownerPhone, text: alertText });
      }
      return { ok: false, corruptionBlocked: true, prevHealthy, activeCount, error: errMsg };
    }

    const filename = formatBackupFilename(nowMs);
    const putRes = await ghBackupRequest(`backups/${encodeURIComponent(gymId)}/${encodeURIComponent(filename)}`, {
      method: 'PUT',
      body: {
        message: `Backup ${gymId} (${activeCount} members)`,
        content: Buffer.from(csv, 'utf8').toString('base64'),
        branch: cfg.branch,
      },
    });
    if (!putRes.ok) {
      const txt = await putRes.text().catch(() => '');
      const e = new Error(`Failed to upload backup (GitHub HTTP ${putRes.status}): ${txt.slice(0, 120)}`);
      e.status = 502;
      throw e;
    }

    // Prune older snapshots for THIS gym only (strictly keep newest MAX_BACKUPS_PER_GYM)
    const files = await listGymBackupFiles(gymId);
    let pruned = 0;
    const toDelete = files.slice(MAX_BACKUPS_PER_GYM);
    for (const f of toDelete) {
      const delRes = await ghBackupRequest(`backups/${encodeURIComponent(gymId)}/${encodeURIComponent(f.filename)}`, {
        method: 'DELETE',
        body: {
          message: `Prune old backup ${gymId}/${f.filename}`,
          sha: f.sha,
          branch: cfg.branch,
        },
      }).catch(() => null);
      if (delRes?.ok) pruned += 1;
    }

    const backupCount = Math.min(files.length || 1, MAX_BACKUPS_PER_GYM);
    await db.doc(`gyms/${gymId}`).update({
      backupMeta: {
        lastBackupAt: ts,
        lastCheckedAt: ts,
        lastHealthyCount: activeCount,
        lastFileName: filename,
        backupCount,
        lastStatus: 'healthy',
        lastError: null,
        ...(prevMeta.lastRestoredAt ? { lastRestoredAt: prevMeta.lastRestoredAt } : {}),
        ...(prevMeta.lastRestoredFile ? { lastRestoredFile: prevMeta.lastRestoredFile } : {}),
      },
    }).catch(() => {});

    return { ok: true, filename, activeCount, pruned, backupCount };
  }

  app.post('/api/cron/backup', async (req, res) => {
    const cronSecret = env.CRON_SECRET;
    if (!cronSecret || !db) return res.status(503).json({ error: 'Cron not configured' });
    const m = /^Bearer (.+)$/.exec(req.get('Authorization') || '');
    if (!m || !safeEqualStringHash(m[1], cronSecret)) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (!getBackupGithubConfig()) {
      return res.json({
        ok: true,
        storageConfigured: false,
        gymsProcessed: 0,
        backedUp: 0,
        corruptionBlocked: 0,
        errors: 0,
      });
    }

    const summary = {
      ok: true,
      storageConfigured: true,
      gymsProcessed: 0,
      backedUp: 0,
      corruptionBlocked: 0,
      errors: 0,
    };

    try {
      const gymsSnap = await db.collection('gyms').get();
      for (const gDoc of gymsSnap.docs) {
        summary.gymsProcessed += 1;
        try {
          const result = await runGymCsvBackup({ gymId: gDoc.id, gym: gDoc.data() || {} });
          if (result.ok) summary.backedUp += 1;
          else if (result.corruptionBlocked) summary.corruptionBlocked += 1;
        } catch (err) {
          summary.errors += 1;
          console.warn(`[MSG Backup] Gym ${gDoc.id} failed:`, err?.message || err);
        }
      }
      res.json(summary);
    } catch (err) { handleErr(res, err, 'Backup cron failed'); }
  });

  app.get('/api/gym/:gymId/backups', requireAuth, limit('bkp-list', 20, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Database not configured' });
      const { gymId } = req.params;
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(gymId || '')) return res.status(400).json({ error: 'Invalid gymId.' });
      const gymSnap = await db.doc(`gyms/${gymId}`).get();
      if (!gymSnap.exists) return res.status(404).json({ error: 'Gym not found.' });
      const gym = gymSnap.data() || {};
      if (gym.ownerUid !== req.uid) return res.status(403).json({ error: 'Not the owner of this gym.' });

      if (!getBackupGithubConfig()) {
        return res.json({
          ok: true,
          storageConfigured: false,
          backupMeta: gym.backupMeta || null,
          backups: [],
        });
      }
      const backups = await listGymBackupFiles(gymId);
      res.json({
        ok: true,
        storageConfigured: true,
        backupMeta: gym.backupMeta || null,
        backups: backups.slice(0, MAX_BACKUPS_PER_GYM),
      });
    } catch (err) { handleErr(res, err, 'Failed to list backups'); }
  });

  app.post('/api/gym/:gymId/backups/run', requireAuth, limit('bkp-run', 5, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Database not configured' });
      const { gymId } = req.params;
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(gymId || '')) return res.status(400).json({ error: 'Invalid gymId.' });
      const gymSnap = await db.doc(`gyms/${gymId}`).get();
      if (!gymSnap.exists) return res.status(404).json({ error: 'Gym not found.' });
      const gym = gymSnap.data() || {};
      if (gym.ownerUid !== req.uid) return res.status(403).json({ error: 'Not the owner of this gym.' });

      if (!getBackupGithubConfig()) {
        return res.status(503).json({ error: 'Backup storage not configured on server (set BACKUP_GITHUB_REPO and BACKUP_GITHUB_TOKEN).' });
      }
      const result = await runGymCsvBackup({ gymId, gym, force: req.body?.force === true });
      res.json(result);
    } catch (err) { handleErr(res, err, 'Manual backup failed'); }
  });

  app.get('/api/gym/:gymId/backups/:filename/download', requireAuth, limit('bkp-dl', 20, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Database not configured' });
      const { gymId, filename } = req.params;
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(gymId || '')) return res.status(400).json({ error: 'Invalid gymId.' });
      if (!BACKUP_FILENAME_RE.test(filename || '')) return res.status(400).json({ error: 'Invalid backup filename.' });
      const gymSnap = await db.doc(`gyms/${gymId}`).get();
      if (!gymSnap.exists) return res.status(404).json({ error: 'Gym not found.' });
      if ((gymSnap.data() || {}).ownerUid !== req.uid) return res.status(403).json({ error: 'Not the owner of this gym.' });

      const csv = await fetchGymBackupCsv(gymId, filename);
      res.set('Content-Type', 'text/csv; charset=utf-8');
      res.set('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(csv);
    } catch (err) { handleErr(res, err, 'Backup download failed'); }
  });

  app.post('/api/gym/:gymId/backups/:filename/restore', requireAuth, limit('bkp-restore', 3, 60000), async (req, res) => {
    try {
      if (!db) return res.status(503).json({ error: 'Database not configured' });
      const { gymId, filename } = req.params;
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(gymId || '')) return res.status(400).json({ error: 'Invalid gymId.' });
      if (!BACKUP_FILENAME_RE.test(filename || '')) return res.status(400).json({ error: 'Invalid backup filename.' });
      const gymSnap = await db.doc(`gyms/${gymId}`).get();
      if (!gymSnap.exists) return res.status(404).json({ error: 'Gym not found.' });
      const gym = gymSnap.data() || {};
      if (gym.ownerUid !== req.uid) return res.status(403).json({ error: 'Not the owner of this gym.' });

      const csvText = await fetchGymBackupCsv(gymId, filename);
      const { rows } = parseCsvRows(csvText);
      const membersSnap = await db.collection('members').where('gymId', '==', gymId).get();
      const existingMembers = membersSnap.docs.map(d => ({ id: d.id, ...d.data() }));

      const ts = new Date(now());
      let restored = 0;
      let updated = 0;
      let skipped = 0;

      for (const row of rows) {
        const cleanUid = unescapeFormulaPrefix(row['UID'] || '').trim();
        const cleanCode = unescapeFormulaPrefix(row['Member ID'] || '').trim();
        const cleanName = unescapeFormulaPrefix(row['Name'] || '').trim().slice(0, 100);
        const cleanPhone = normalizePhone(unescapeFormulaPrefix(row['Phone'] || '')) || '';
        const rawEmail = unescapeFormulaPrefix(row['Email'] || '').trim().toLowerCase();
        const cleanEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : '';
        const planName = unescapeFormulaPrefix(row['Plan'] || '').trim();
        const planId = unescapeFormulaPrefix(row['Plan ID'] || '').trim();
        const feeRaw = Number(unescapeFormulaPrefix(row['Fee (INR)'] || 0));
        const fee = Number.isFinite(feeRaw) && feeRaw >= 0 ? feeRaw : 0;
        const startStr = unescapeFormulaPrefix(row['Start Date'] || '').trim();
        const endStr = unescapeFormulaPrefix(row['Expiry Date'] || '').trim();
        const statusRaw = unescapeFormulaPrefix(row['Status'] || '').trim();
        const optIn = parseBooleanOptIn(unescapeFormulaPrefix(row['WhatsApp Opt-In'] || ''), true);
        const source = unescapeFormulaPrefix(row['Source'] || 'backup_restore').trim() || 'backup_restore';
        const joinedStr = unescapeFormulaPrefix(row['Joined At'] || '').trim();

        if (!cleanName && !cleanPhone && !cleanEmail && !cleanUid) {
          skipped += 1;
          continue;
        }

        const existing = existingMembers.find(m => {
          if (cleanUid && m.uid === cleanUid) return true;
          if (cleanPhone && normalizePhone(m.phone) === cleanPhone) return true;
          if (cleanEmail && String(m.email || '').trim().toLowerCase() === cleanEmail) return true;
          return false;
        });

        const startDate = startStr ? parseFlexibleDate(startStr, now()) : null;
        const endDate = endStr ? parseFlexibleDate(endStr, now()) : null;
        const joinedAt = joinedStr ? parseFlexibleDate(joinedStr, now()) : ts;
        const membershipStatus = ['active', 'expired', 'pending_payment', 'suspended'].includes(statusRaw)
          ? statusRaw
          : (endDate && endDate.getTime() < now() ? 'expired' : 'active');

        if (!existing || existing.status === 'deleted') {
          const uid = cleanUid || `restored_${now()}_${crypto.randomBytes(3).toString('hex')}`;
          const docId = existing?.id || `${gymId}_${uid}`;
          const docData = {
            uid,
            gymId,
            memberCode: cleanCode,
            name: cleanName || 'Restored Member',
            phone: cleanPhone,
            email: cleanEmail,
            role: 'member',
            status: 'active',
            membershipStatus,
            membershipPlanId: planId,
            membershipPlanName: planName,
            membershipPlanPrice: fee,
            ...(startDate ? { membershipStartDate: startDate } : {}),
            ...(endDate ? { membershipEndDate: endDate } : {}),
            whatsappOptIn: optIn,
            source,
            joinedAt,
            restoredAt: ts,
            restoredFrom: filename,
          };
          await db.doc(`members/${docId}`).set(docData, { merge: true });
          if (existing) Object.assign(existing, docData);
          else existingMembers.push({ id: docId, ...docData });
          restored += 1;
        } else {
          const patch = {};
          if (!existing.name && cleanName) patch.name = cleanName;
          if (!existing.phone && cleanPhone) patch.phone = cleanPhone;
          if (!existing.email && cleanEmail) patch.email = cleanEmail;
          if (!existing.memberCode && cleanCode) patch.memberCode = cleanCode;
          if (!existing.membershipEndDate && endDate) patch.membershipEndDate = endDate;
          if (!existing.membershipPlanName && planName) patch.membershipPlanName = planName;
          if (!existing.membershipPlanId && planId) patch.membershipPlanId = planId;
          if (Object.keys(patch).length > 0) {
            patch.restoredAt = ts;
            patch.restoredFrom = filename;
            await db.doc(`members/${existing.id}`).update(patch);
            Object.assign(existing, patch);
            updated += 1;
          } else {
            skipped += 1;
          }
        }
      }

      const prevMeta = gym.backupMeta || {};
      await db.doc(`gyms/${gymId}`).update({
        backupMeta: {
          ...prevMeta,
          lastRestoredAt: ts,
          lastRestoredFile: filename,
        },
      }).catch(() => {});

      res.json({ ok: true, restored, updated, skipped, totalRows: rows.length });
    } catch (err) { handleErr(res, err, 'Backup restore failed'); }
  });

  return app;
}

module.exports = { createApp, PLANS, AI_MODELS };

// ── Production bootstrap ─────────────────────────────────────────────────────
if (require.main === module) {
  // Zero-dependency .env loader (never overrides existing cloud/Render env vars)
  const fs = require('fs');
  const path = require('path');
  const envFile = path.join(__dirname, '.env');
  if (fs.existsSync(envFile)) {
    const lines = fs.readFileSync(envFile, 'utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const eq = trimmed.indexOf('=');
      if (eq <= 0) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');
      if (process.env[key] === undefined) process.env[key] = val;
    }
  }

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
  const rzpKeyId = cleanEnv(process.env.RAZORPAY_KEY_ID);
  const rzpKeySecret = cleanEnv(process.env.RAZORPAY_KEY_SECRET);
  const razorpay = (rzpKeyId && rzpKeySecret)
    ? new Razorpay({ key_id: rzpKeyId, key_secret: rzpKeySecret })
    : null;
  if (!razorpay) console.warn('Razorpay keys missing: payment routes will return 503.');

  const PORT = process.env.PORT || 4000;
  createApp({ db, verifyIdToken, deleteAuthUser, messaging, razorpay }).listen(PORT, () => console.log(`MSG API listening on :${PORT}`));
}
