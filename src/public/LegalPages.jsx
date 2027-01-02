import { useState, useEffect } from 'react';
import { C, fn, fb } from '../shared/theme.js';
import { getLegalConfig } from '../shared/legalConfig.js';
import { ShieldLockIcon } from '../components/visuals/index.js';

export const LEGAL_TABS = [
  { key: 'terms', label: 'Terms & Conditions', shortLabel: 'Terms', path: '/terms' },
  { key: 'privacy', label: 'Privacy Policy', shortLabel: 'Privacy', path: '/privacy' },
  { key: 'refund', label: 'Cancellation & Refund Policy', shortLabel: 'Refunds', path: '/refund' },
  { key: 'shipping', label: 'Shipping & Delivery Policy', shortLabel: 'Delivery', path: '/shipping' },
  { key: 'contact', label: 'Contact Us', shortLabel: 'Contact', path: '/contact' },
];

export function matchLegalPath(pathname) {
  const clean = String(pathname || '').trim().toLowerCase().replace(/\/+$/, '') || '/';
  if (clean === '/terms' || clean === '/terms-and-conditions' || clean === '/tos') return 'terms';
  if (clean === '/privacy' || clean === '/privacy-policy') return 'privacy';
  if (
    clean === '/refund' ||
    clean === '/refund-policy' ||
    clean === '/cancellation' ||
    clean === '/cancellation-refund-policy' ||
    clean === '/cancellations-and-refunds'
  ) return 'refund';
  if (
    clean === '/shipping' ||
    clean === '/shipping-policy' ||
    clean === '/delivery' ||
    clean === '/delivery-policy'
  ) return 'shipping';
  if (clean === '/contact' || clean === '/contact-us' || clean === '/support') return 'contact';
  if (clean === '/legal') return 'terms';
  return null;
}

function SectionCard({ title, children }) {
  return (
    <section
      style={{
        background: C.s1,
        border: `1px solid ${C.border}`,
        borderRadius: 16,
        padding: '18px 18px',
        marginBottom: 14,
      }}
    >
      <h2
        style={{
          margin: '0 0 10px',
          fontFamily: fb,
          fontSize: 15,
          fontWeight: 700,
          color: C.text,
          letterSpacing: '-0.01em',
        }}
      >
        {title}
      </h2>
      <div style={{ fontSize: 13.5, lineHeight: 1.68, color: C.sub }}>{children}</div>
    </section>
  );
}

function BulletList({ items }) {
  return (
    <ul style={{ margin: '8px 0 0', paddingLeft: 18 }}>
      {items.map((item, i) => (
        <li key={i} style={{ marginBottom: 6 }}>
          {item}
        </li>
      ))}
    </ul>
  );
}

function Para({ children, last = false }) {
  return <p style={{ margin: last ? 0 : '0 0 10px' }}>{children}</p>;
}

function TermsContent({ legal, onSelectTab }) {
  return (
    <>
      <SectionCard title="1. Acceptance of Terms">
        <Para last>
          By accessing, registering for, or using {legal.brandName} (the &ldquo;Platform&rdquo;), operated by{' '}
          <strong style={{ color: C.text }}>{legal.legalEntityName}</strong>, via our web app, PWA, Android, or iOS
          applications, you agree to be bound by these Terms &amp; Conditions and our{' '}
          <button
            type="button"
            onClick={() => onSelectTab('privacy')}
            style={{ background: 'none', border: 'none', padding: 0, color: C.accent, font: 'inherit', fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' }}
          >
            Privacy Policy
          </button>
          . If you do not agree, please discontinue use of the Platform.
        </Para>
      </SectionCard>

      <SectionCard title="2. Platform Scope">
        <Para>
          {legal.brandName} is a multi-tenant Software-as-a-Service (SaaS) platform that provides gym management tools
          for fitness businesses and workout, nutrition, attendance, and progress-tracking tools for gym members and
          trainers.
        </Para>
        <BulletList
          items={[
            'Gym Owners receive an admin workspace, member roster, attendance tracking, renewal alerts, branded app experience, and automated backup features.',
            'Trainers receive role-scoped access to assigned members, progress visibility, and coaching notes.',
            'Members receive workout planning, nutrition logging, attendance check-in, progress tracking, and access to their gym’s membership and store catalog.',
          ]}
        />
      </SectionCard>

      <SectionCard title="3. User Roles & Account Responsibility">
        <BulletList
          items={[
            'You must provide accurate, complete registration details and keep your login credentials secure.',
            'You are responsible for all activity occurring under your account. Notify us immediately if you suspect unauthorized access.',
            'Gym Owners and Trainers must only access, process, and store member information for legitimate gym operations and in compliance with applicable data protection laws.',
            'We may suspend accounts suspected of fraud, abuse, impersonation, or violation of these Terms.',
          ]}
        />
      </SectionCard>

      <SectionCard title="4. Gym Ownership & Independent Fulfillment">
        <Para last>
          Each gym using the Platform operates as an independent business entity. Physical gym access, personal
          training services, gym membership fees, and in-gym store products (such as supplements, apparel, and
          accessories) are provided, priced, and fulfilled directly by the respective gym. {legal.legalEntityName} is
          not a party to service agreements between members and individual gyms and does not assume liability for
          gym premises, equipment safety, trainer advice, or third-party product fulfillment.
        </Para>
      </SectionCard>

      <SectionCard title="5. Subscription Billing & Payments">
        <BulletList
          items={[
            `The Annual Platform Plan for Gym Owners is billed at ${legal.annualPlanPrice} (inclusive of applicable taxes unless specified otherwise at checkout).`,
            'Online payments are processed securely through Razorpay (and supported UPI, card, or net-banking methods). We do not store full card numbers, CVV, or UPI PINs.',
            'Prices for platform plans may be revised for future billing cycles with reasonable prior notice.',
            'Cancellations and refunds are governed by our Cancellation & Refund Policy.',
          ]}
        />
      </SectionCard>

      <SectionCard title="6. Health, Fitness & Nutrition Disclaimer">
        <Para last>
          Workout plans, exercise guides, calorie targets, macro splits, and progress insights provided on{' '}
          {legal.brandName} are for informational and educational purposes only and do{' '}
          <strong style={{ color: C.text }}>not</strong> constitute medical advice, diagnosis, or treatment. Always
          consult a qualified physician or healthcare professional before beginning any new exercise program, diet
          regimen, or supplement routine, particularly if you have pre-existing medical conditions or injuries.
        </Para>
      </SectionCard>

      <SectionCard title="7. Acceptable Use">
        <Para>You agree not to:</Para>
        <BulletList
          items={[
            'Reverse engineer, decompile, scrape, or attempt to gain unauthorized access to the Platform or another gym’s tenant data.',
            'Upload malicious code, spam members, or send unsolicited promotional messages without proper consent.',
            'Use the Platform for any unlawful, deceptive, or harmful purpose.',
          ]}
        />
      </SectionCard>

      <SectionCard title="8. Intellectual Property">
        <Para last>
          All Platform software, interface designs, logos, graphics, documentation, and underlying technology belong
          to {legal.legalEntityName} or its licensors. Individual gyms retain ownership of their own brand assets,
          logos, and member rosters uploaded to the Platform.
        </Para>
      </SectionCard>

      <SectionCard title="9. Termination & Suspension">
        <Para last>
          You may stop using the Platform and delete your account at any time from Settings. We reserve the right to
          suspend or terminate access for non-payment, violation of these Terms, security risks, or legal obligations.
        </Para>
      </SectionCard>

      <SectionCard title="10. Limitation of Liability">
        <Para last>
          To the maximum extent permitted by applicable law, the Platform is provided &ldquo;as is&rdquo; and &ldquo;as
          available&rdquo;. {legal.legalEntityName} shall not be liable for any indirect, incidental, consequential,
          or punitive damages, or loss of profits, data, or goodwill arising from your use of the Platform. In any
          event, our aggregate liability for any claim relating to a paid platform subscription shall not exceed the
          fees paid by you to {legal.legalEntityName} during the preceding twelve (12) months.
        </Para>
      </SectionCard>

      <SectionCard title="11. Governing Law & Jurisdiction">
        <Para last>
          These Terms shall be governed by and construed in accordance with the laws of India. Any dispute arising out
          of or relating to these Terms or the Platform shall be subject to the exclusive jurisdiction of the
          competent courts in <strong style={{ color: C.text }}>{legal.jurisdiction}</strong>.
        </Para>
      </SectionCard>
    </>
  );
}

function PrivacyContent({ legal }) {
  return (
    <>
      <SectionCard title="1. Overview">
        <Para last>
          {legal.legalEntityName} (&ldquo;we&rdquo;, &ldquo;our&rdquo;, &ldquo;us&rdquo;) respects your privacy and is
          committed to safeguarding personal data collected through {legal.brandName}. This Privacy Policy explains what
          information we collect, how we use it, how it is protected, and how you can exercise your rights, including
          account deletion.
        </Para>
      </SectionCard>

      <SectionCard title="2. Data We Collect">
        <BulletList
          items={[
            'Account & Identity Data: Name, email address, profile photo (optional), account role (Owner, Trainer, or Member), and phone/WhatsApp number when provided.',
            'Gym Membership Records: Assigned gym ID, membership plan, start/expiry dates, payment status, coaching notes, and store order reservations.',
            'Fitness & Wellness Logs: Workout history, sets/reps, nutrition/meal logs, water intake, weight, and body measurement logs entered by you.',
            'Attendance & Device Data: Check-in timestamps, QR scan confirmations, optional GPS coordinates (only when a gym enables GPS verification and you grant permission), camera access for QR scanning, and FCM push notification tokens.',
          ]}
        />
      </SectionCard>

      <SectionCard title="3. How We Use Your Data">
        <BulletList
          items={[
            'To authenticate your account and route you to the correct gym workspace.',
            'To calculate engagement scores, streaks, attendance history, and workout/nutrition insights.',
            'To send membership renewal alerts, workout reminders, and gym notifications (respecting your notification preferences and Do Not Disturb hours).',
            'To process gym owner platform subscriptions, generate billing receipts, and provide customer support.',
            'To detect fraud, maintain platform security, and perform automated workspace backups.',
          ]}
        />
      </SectionCard>

      <SectionCard title="4. Third-Party Service Providers">
        <Para>We rely on trusted infrastructure providers to operate the Platform:</Para>
        <BulletList
          items={[
            'Google Firebase (Auth, Cloud Firestore, Cloud Storage, Cloud Functions, Cloud Messaging) for authentication, database hosting, file storage, and push notifications.',
            'Razorpay for secure online payment processing. Card details, CVV, bank credentials, and UPI PINs are handled directly by Razorpay and are never stored on our servers.',
            'Reference fitness and nutrition APIs (such as exercise and food databases) strictly to look up exercise instructions and nutritional values without sharing your private account identity.',
          ]}
        />
        <Para last>We do not sell your personal information to advertisers or third-party data brokers.</Para>
      </SectionCard>

      <SectionCard title="5. Multi-Tenant Data Isolation">
        <Para last>
          Each gym’s operational data is logically isolated using strict tenant-scoped security rules. Members can
          only view their own personal records; Trainers are restricted to members assigned to them; and Gym Owners
          can only access records belonging to their own gym.
        </Para>
      </SectionCard>

      <SectionCard title="6. Automated Backups & Data Retention">
        <Para last>
          We retain your account data for as long as your account remains active or as needed to provide services and
          meet legal, accounting, or dispute-resolution requirements. For participating gym workspaces, automated
          encrypted-in-transit off-site CSV snapshots are stored in isolated per-gym backup folders, with only the
          newest 5 rolling snapshots retained per gym.
        </Para>
      </SectionCard>

      <SectionCard title="7. Your Rights & Account Deletion">
        <BulletList
          items={[
            'Access & Correction: You can review and update your profile details directly inside the app.',
            'Notification Control: You may disable push or local reminders at any time from Settings.',
            'In-App Account Deletion: Navigate to Settings → Danger Zone → Delete Account (for Members) or My Account → Delete Account (for Gym Owners), then confirm by typing DELETE. This permanently removes your login credentials and removes personal details from your gym record.',
            `Email Deletion Requests: You may also request data export or account deletion by emailing ${legal.supportEmail} from your registered email address.`,
          ]}
        />
      </SectionCard>

      <SectionCard title="8. Children’s Privacy">
        <Para last>
          The Platform is not directed at children under 13 years of age (or the applicable minimum age of digital
          consent in your jurisdiction). We do not knowingly collect personal information from children without
          verifiable parental or guardian consent.
        </Para>
      </SectionCard>

      <SectionCard title="9. Security Safeguards">
        <Para last>
          We use HTTPS/TLS encryption in transit, role-based Firestore security rules, server-side signature
          verification for payment callbacks, and rate-limited backend endpoints to safeguard your data. However, no
          method of electronic transmission or storage is 100% secure.
        </Para>
      </SectionCard>

      <SectionCard title="10. Grievance Officer & Contact">
        <Para>
          In accordance with the Information Technology Act, 2000 and applicable Indian rules, please contact our
          Grievance Officer for privacy inquiries or complaints:
        </Para>
        <BulletList
          items={[
            `Name / Role: ${legal.grievanceOfficer}`,
            `Entity: ${legal.legalEntityName}`,
            `Email: ${legal.supportEmail}`,
            `Phone: ${legal.supportPhone}`,
            `Address: ${legal.registeredAddress}`,
          ]}
        />
      </SectionCard>
    </>
  );
}

function RefundContent({ legal }) {
  return (
    <>
      <SectionCard title="1. Gym Owner Annual Platform Subscription">
        <Para>
          Our Gym Owner Annual Platform Plan is billed at <strong style={{ color: C.text }}>{legal.annualPlanPrice}</strong>{' '}
          through Razorpay.
        </Para>
        <BulletList
          items={[
            'Cancellation Anytime: You may cancel your subscription renewal at any time by contacting our support team. Cancellation stops future renewal charges; your workspace remains accessible through the end of the current paid period.',
            '7-Day Refund Eligibility: First-time Annual Platform Plan purchases are eligible for a full refund within 7 calendar days of payment if the gym workspace has not been actively deployed for live member billing or custom white-label build delivery.',
            'After Active Deployment: Once the 7-day window has passed or custom setup/onboarding has been actively delivered, subscription fees for the current annual term are non-refundable and non-prorated.',
            'Duplicate or Erroneous Charges: If you are charged twice or debited without workspace activation due to a technical/gateway issue, 100% of the duplicate or failed amount will be refunded.',
          ]}
        />
      </SectionCard>

      <SectionCard title="2. Gym Memberships & In-Gym Store Purchases">
        <BulletList
          items={[
            'Membership plans and in-gym store products (supplements, apparel, accessories) are sold and fulfilled directly by the respective gym.',
            'Refund, freeze, transfer, and return policies for gym memberships or physical store items are governed by your individual gym’s policy. Please contact your gym front desk directly for those requests.',
            'For duplicate online payments or technical payment failures on supported Razorpay links, contact our support team with your transaction ID and we will coordinate reversal.',
          ]}
        />
      </SectionCard>

      <SectionCard title="3. How to Request a Refund">
        <Para>
          Send an email to <strong style={{ color: C.text }}>{legal.supportEmail}</strong> with the subject line{' '}
          <strong style={{ color: C.text }}>&ldquo;Refund Request — [Your Gym Name]&rdquo;</strong> and include:
        </Para>
        <BulletList
          items={[
            'Registered account email and phone number',
            'Razorpay Order ID or Payment ID (from your receipt)',
            'Date and amount of payment',
            'Brief reason for the cancellation or refund request',
          ]}
        />
      </SectionCard>

      <SectionCard title="4. Refund Processing Timeline">
        <Para last>
          Refund requests are acknowledged within <strong style={{ color: C.text }}>2 business days</strong>. Once
          approved, refunds are initiated via Razorpay and credited back to the original payment method (UPI, card,
          or bank account) within <strong style={{ color: C.text }}>5–7 business days</strong>, depending on your bank
          or payment provider’s settlement cycle.
        </Para>
      </SectionCard>
    </>
  );
}

function ShippingContent({ legal }) {
  return (
    <>
      <SectionCard title="1. Digital SaaS Platform & Gym Access">
        <Para>
          {legal.brandName} is a <strong style={{ color: C.text }}>100% digital software platform</strong>. No
          physical shipping or courier delivery applies to platform subscriptions or digital app access.
        </Para>
        <BulletList
          items={[
            'Activation Timeline: Gym Owner Annual Platform Plan access is activated immediately upon successful Razorpay payment verification (typically within seconds, and up to 15 minutes during payment gateway delays).',
            'Confirmation: An activation confirmation and payment reference are displayed in-app and sent to your registered email address where available.',
            'If your payment was debited but your workspace did not activate within 30 minutes, please contact support with your Razorpay Payment ID for priority manual activation.',
          ]}
        />
      </SectionCard>

      <SectionCard title="2. Gym Member Digital Access">
        <Para last>
          Member app access (workouts, nutrition, attendance, and progress tracking) is provisioned digitally as soon
          as your gym owner or trainer approves or activates your membership via your gym code, walk-in QR, or NFC
          onboarding link.
        </Para>
      </SectionCard>

      <SectionCard title="3. In-Gym Store Products">
        <Para>
          Physical merchandise or supplements displayed in a gym’s Store section (such as protein powders, shakers,
          or apparel) are reserved in-app and fulfilled directly by the respective gym.
        </Para>
        <BulletList
          items={[
            'In-Gym Front-Desk Pickup: Standard fulfillment is via pickup at your gym’s front desk, typically ready the same day to within 24–48 hours subject to stock availability.',
            'Local Delivery (Optional): Where an individual gym explicitly offers local delivery, delivery fees and timelines are determined and communicated by that gym directly.',
            `Questions about a specific gym store reservation should be directed to your gym staff. Platform assistance is available at ${legal.supportEmail}.`,
          ]}
        />
      </SectionCard>
    </>
  );
}

function ContactContent({ legal, onSelectTab }) {
  const rowStyle = {
    display: 'flex',
    flexDirection: 'column',
    gap: 3,
    padding: '12px 14px',
    background: C.bg,
    border: `1px solid ${C.border}`,
    borderRadius: 12,
    marginBottom: 10,
    textDecoration: 'none',
    color: C.text,
  };

  return (
    <>
      <SectionCard title="Get in Touch">
        <Para>
          Have questions about your subscription, billing, gym onboarding, refunds, or data privacy? Our support team
          is happy to help.
        </Para>
        <a href={`mailto:${legal.supportEmail}`} style={rowStyle}>
          <span style={{ fontSize: 10.5, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: C.muted }}>
            Support Email
          </span>
          <span style={{ fontSize: 15, fontWeight: 700, color: C.accent }}>{legal.supportEmail}</span>
        </a>
        <a href={`tel:${legal.supportPhone.replace(/\s+/g, '')}`} style={rowStyle}>
          <span style={{ fontSize: 10.5, fontFamily: fb, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.07em', color: C.muted }}>
            Phone / Helpline
          </span>
          <span style={{ fontSize: 15, fontWeight: 700, color: C.text }}>{legal.supportPhone}</span>
        </a>
      </SectionCard>

      <SectionCard title="Business Details">
        <BulletList
          items={[
            `Legal Entity / Brand: ${legal.legalEntityName} (${legal.brandName})`,
            `Registered Address: ${legal.registeredAddress}`,
            `Operating Hours: ${legal.supportHours}`,
            'Response Time: We typically reply within 24–48 business hours.',
            `Website: ${legal.websiteUrl}`,
          ]}
        />
      </SectionCard>

      <SectionCard title="Grievance Redressal Officer">
        <Para last>
          For formal complaints, legal notices, or privacy grievances under applicable Indian IT and Consumer
          Protection (E-Commerce) rules, contact <strong style={{ color: C.text }}>{legal.grievanceOfficer}</strong> at{' '}
          <a href={`mailto:${legal.supportEmail}`} style={{ color: C.accent, fontWeight: 600 }}>
            {legal.supportEmail}
          </a>{' '}
          or {legal.supportPhone}. Grievances are acknowledged within 48 hours and addressed within 30 days.
        </Para>
      </SectionCard>

      <SectionCard title="All Legal Policies">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {LEGAL_TABS.filter((t) => t.key !== 'contact').map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => onSelectTab(t.key)}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                width: '100%',
                padding: '12px 14px',
                background: C.bg,
                border: `1px solid ${C.border}`,
                borderRadius: 12,
                color: C.text,
                fontFamily: fn,
                fontSize: 13.5,
                fontWeight: 600,
                cursor: 'pointer',
                textAlign: 'left',
              }}
            >
              <span>{t.label}</span>
              <span style={{ color: C.accent, fontSize: 15 }}>→</span>
            </button>
          ))}
        </div>
      </SectionCard>
    </>
  );
}

export function LegalPage({ initialPage = 'terms', onClose, syncUrl = false }) {
  const legal = getLegalConfig();
  const [activeKey, setActiveKey] = useState(() => (
    LEGAL_TABS.some((t) => t.key === initialPage) ? initialPage : 'terms'
  ));

  useEffect(() => {
    if (LEGAL_TABS.some((t) => t.key === initialPage)) {
      setActiveKey(initialPage);
    }
  }, [initialPage]);

  const activeTab = LEGAL_TABS.find((t) => t.key === activeKey) || LEGAL_TABS[0];

  useEffect(() => {
    if (!syncUrl) return;
    try {
      if (window.location.pathname !== activeTab.path) {
        window.history.replaceState(null, '', activeTab.path);
      }
      document.title = `${activeTab.label} · ${legal.shortName}`;
    } catch {}
  }, [activeTab, legal.shortName, syncUrl]);

  const handleSelectTab = (key) => {
    if (LEGAL_TABS.some((t) => t.key === key)) {
      setActiveKey(key);
    }
  };

  return (
    <div
      style={{
        height: '100dvh',
        width: '100%',
        overflowY: 'auto',
        WebkitOverflowScrolling: 'touch',
        userSelect: 'text',
        WebkitUserSelect: 'text',
        background: C.bg,
        color: C.text,
        fontFamily: fn,
        boxSizing: 'border-box',
      }}
    >
      {/* Sticky Header + Tabs */}
      <header
        style={{
          position: 'sticky',
          top: 0,
          zIndex: 20,
          background: C.bg,
          borderBottom: `1px solid ${C.border}`,
          paddingTop: 'max(14px, env(safe-area-inset-top, 14px))',
        }}
      >
        <div
          style={{
            maxWidth: 820,
            margin: '0 auto',
            padding: '0 16px 12px',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
          }}
        >
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Back"
              style={{
                width: 36,
                height: 36,
                borderRadius: 10,
                background: C.s1,
                border: `1px solid ${C.border}`,
                color: C.text,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                flexShrink: 0,
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <polyline points="15 18 9 12 15 6" />
              </svg>
            </button>
          )}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontFamily: fb, fontSize: 15, fontWeight: 800, color: C.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {legal.brandName} · Legal &amp; Support
            </div>
            <div style={{ fontSize: 11, color: C.muted, marginTop: 1 }}>
              Last updated {legal.lastUpdated}
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', flexShrink: 0 }}>
            <ShieldLockIcon size={20} color={C.accent} />
          </div>
        </div>

        <nav
          aria-label="Legal documents"
          style={{
            maxWidth: 820,
            margin: '0 auto',
            padding: '0 16px 12px',
            display: 'flex',
            gap: 8,
            overflowX: 'auto',
            WebkitOverflowScrolling: 'touch',
            scrollbarWidth: 'none',
          }}
        >
          {LEGAL_TABS.map((tab) => {
            const active = tab.key === activeKey;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => handleSelectTab(tab.key)}
                style={{
                  padding: '7px 13px',
                  borderRadius: 999,
                  border: `1px solid ${active ? C.accent : C.border}`,
                  background: active ? C.accent : C.s1,
                  color: active ? '#111' : C.sub,
                  fontFamily: fb,
                  fontSize: 12,
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                  cursor: 'pointer',
                  flexShrink: 0,
                  transition: 'all 0.18s ease',
                }}
              >
                {tab.shortLabel}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content */}
      <main
        style={{
          maxWidth: 820,
          margin: '0 auto',
          padding: '22px 16px max(48px, env(safe-area-inset-bottom, 48px))',
          boxSizing: 'border-box',
        }}
      >
        <h1
          style={{
            margin: '0 0 6px',
            fontFamily: fb,
            fontSize: 24,
            fontWeight: 800,
            color: C.text,
            letterSpacing: '-0.02em',
          }}
        >
          {activeTab.label}
        </h1>
        <div style={{ fontSize: 12, color: C.muted, marginBottom: 18 }}>
          {legal.legalEntityName} · Effective as of {legal.lastUpdated}
        </div>

        {activeKey === 'terms' && <TermsContent legal={legal} onSelectTab={handleSelectTab} />}
        {activeKey === 'privacy' && <PrivacyContent legal={legal} />}
        {activeKey === 'refund' && <RefundContent legal={legal} />}
        {activeKey === 'shipping' && <ShippingContent legal={legal} />}
        {activeKey === 'contact' && <ContactContent legal={legal} onSelectTab={handleSelectTab} />}

        <footer
          style={{
            marginTop: 22,
            paddingTop: 16,
            borderTop: `1px solid ${C.border}`,
            fontSize: 11.5,
            color: C.muted,
            textAlign: 'center',
            lineHeight: 1.6,
          }}
        >
          © {new Date().getFullYear()} {legal.legalEntityName}. All rights reserved.
          <br />
          Questions? Email{' '}
          <a href={`mailto:${legal.supportEmail}`} style={{ color: C.accent, textDecoration: 'none', fontWeight: 600 }}>
            {legal.supportEmail}
          </a>
        </footer>
      </main>
    </div>
  );
}

export function LegalModal({ page, onClose }) {
  if (!page) return null;
  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 10050,
        background: C.bg,
      }}
    >
      <LegalPage initialPage={page} onClose={onClose} />
    </div>
  );
}

export function LegalFooterLinks({ onOpen, compact = false, keys, style }) {
  const tabs = Array.isArray(keys) && keys.length > 0
    ? LEGAL_TABS.filter((t) => keys.includes(t.key))
    : LEGAL_TABS;

  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'center',
        alignItems: 'center',
        gap: compact ? '4px 6px' : '6px 10px',
        fontSize: compact ? 10.5 : 11.5,
        color: C.muted,
        lineHeight: 1.5,
        textAlign: 'center',
        ...style,
      }}
    >
      {tabs.map((tab, idx) => (
        <span key={tab.key} style={{ display: 'inline-flex', alignItems: 'center', gap: compact ? 6 : 10 }}>
          {idx > 0 && <span aria-hidden="true" style={{ opacity: 0.45 }}>·</span>}
          <a
            href={tab.path}
            onClick={(e) => {
              e.preventDefault();
              onOpen?.(tab.key);
            }}
            style={{
              color: C.sub,
              textDecoration: 'underline',
              textUnderlineOffset: 2,
              cursor: 'pointer',
              fontWeight: 500,
            }}
          >
            {compact ? tab.shortLabel : tab.label}
          </a>
        </span>
      ))}
    </div>
  );
}
