# DocSlot — Server (REST API)

DocSlot is a doctor appointment booking platform where **patients** find a doctor, book a real free time slot and pay online, **doctors** confirm and complete their visits, and **admins** manage users, doctors, appointments and every payment from one place.

This repository is the **backend**: a Node.js + Express 5 + TypeScript REST API backed by MongoDB (Mongoose), with JWT authentication, Google sign-in verification and Stripe Checkout payments verified on the server.

| | Link |
|---|---|
| **Live client** | https://docslot-client.vercel.app |
| **Live API** | https://docslot-server.vercel.app |
| **Health check** | https://docslot-server.vercel.app/api/health |
| **Client repository** | https://github.com/Nazu3872/docslot-client |
| **Server repository** | https://github.com/Nazu3872/docslot-server |

---

## The problem

Booking a doctor usually means calling a chamber, waiting on hold, and hoping the time slot is still free. Two patients get told the same slot, there is no record of who paid what, and the doctor has no simple way to confirm or decline a visit. DocSlot replaces that with one shared record:

- patients see **real, live availability** and pay securely online — a slot is never sold twice;
- doctors see **only their own schedule** and move each visit through a clear status flow;
- admins can see **every user, doctor, appointment and payment** and step in when needed.

---

## Demo accounts

All accounts are created by `npm run seed`. Passwords are stored as bcrypt hashes.

| Role | Email | Password | Notes |
|---|---|---|---|
| **Admin** | `admin@docslot.com` | `Admin@12345` | Users, doctors, appointments, payments |
| **Patient** | `patient@docslot.com` | `Demo@12345` | Ayesha Siddiqua — 10 seeded appointments, 10 payments |
| **Doctor** | `doctor@docslot.com` | `Demo@12345` | Dr. Farhana Rahman — Cardiologist, $60 |
| Doctor | `arif.mahmud@docslot.com` | `Demo@12345` | Dr. Arif Mahmud — General Physician, $25 |
| Patient | `rakib.hasan@docslot.com` | `Demo@12345` | Rakib Hasan — second demo patient |

The other six seeded doctors (`imran.hossain@`, `nusrat.jahan@`, `tanvir.ahmed@`, `sadia.islam@`, `rafiqul.karim@`, `mehjabin.chowdhury@` `@docslot.com`) all use `Demo@12345`.

**Stripe test card:** `4242 4242 4242 4242` · any future expiry (e.g. `12/34`) · any CVC (`123`) · any name. No real money is charged.

---

## Roles and what each one can do

### Patient
- Browse the public doctor directory with **server-side search, specialty filter, sort and pagination**.
- Open a doctor's profile and see live free slots for the next 30 days.
- Book a slot (reason required) → redirected to **Stripe Checkout** → payment verified on the server.
- See their own appointments with search, status filter, sort and pagination.
- **Reschedule** or edit the reason while the appointment is PENDING, PAID or CONFIRMED (double-booking still blocked).
- **Cancel** a PENDING / PAID / CONFIRMED appointment (the slot is released).
- **Delete** only their own CANCELLED / DECLINED appointments that have no paid payment.
- See their **payment history** and lifetime totals; read the doctor's notes after a visit.
- Register with email/password or **Continue with Google**, edit profile, change password.

### Doctor
- Private doctor dashboard with stats (today's visits, pending confirmations, completed visits, total earnings) and charts (monthly earnings, appointment status donut).
- List **only their own** appointments with search, status filter, sort and pagination.
- **Approve** a PAID appointment → CONFIRMED, or **decline** it → DECLINED (slot released).
- **Mark as completed** a CONFIRMED appointment, with a consultation note that is shown to the patient.
- Save separate patient-facing **"Notes for the patient"** and reschedule their own PAID/CONFIRMED appointments.
- Edit their doctor profile (specialization, clinic, fee, experience, bio).

### Admin
- Platform dashboard: totals for patients, doctors, appointments, revenue, plus charts (revenue bars, booking volume area, status donut, specialization bars) and recent activity.
- **Users:** search, filter by role/status, sort, paginate; change a user's role (patient / doctor / admin); block / unblock an account.
- **Doctors:** search, filter, sort, paginate; create a doctor account, edit any doctor, delete a doctor.
- **Appointments:** search, filter by status, sort, paginate; open any appointment; delete a cancelled unpaid appointment.
- **Payments:** search, filter by status, sort, paginate; summary of verified revenue and successful payments.

---

## Features (mapped to the requirements)

| Requirement | How DocSlot does it |
|---|---|
| Three roles with separate dashboards, menus, data and stats | `/api/doctor/*` and `/api/admin/*` are role-gated; every query is scoped by the logged-in user; each dashboard has its own stats endpoint |
| Email/password + Google login, server-issued JWT | `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/google`; JWT signed with `JWT_SECRET` |
| Auth middleware on every private API + role middleware | `authMiddleware` re-reads the user from MongoDB on **every** request; `roleMiddleware("admin")` etc. |
| CRUD on at least two collections with ownership checks | Users (profile, admin CRUD, role, block) and Appointments (create, read, update/reschedule, cancel, delete) + Payments (create, read, verify); every doctor/patient query filters by `req.user._id` |
| Server-side search, filter, sort, pagination | Doctor directory, patient appointments, doctor appointments, admin users, admin doctors, admin appointments, admin payments |
| Client + server validation | Zod schemas on every body; the client shows inline errors from the same rules |
| Booking → pay → server-side verify → save | PENDING appointment + Stripe Checkout Session → hosted payment → `GET /api/payments/verify` confirms with Stripe before the appointment becomes PAID |
| Status flow enforced by the right role + business rules | See the table below; no double booking at the database level |
| Booking and payment history | Patient appointment list/detail timeline and payment history; admin sees all payments |
| Stats overview | Admin, doctor and patient dashboards all have stat cards/charts fed by dedicated endpoints |
| Secrets in environment variables | Everything lives in `.env` (see `.env.example`); nothing secret is committed |

### Server-side search / filter / sort / pagination

| Endpoint | Search | Filter | Sort | Pagination |
|---|---|---|---|---|
| `GET /api/doctors` | `search` (name, specialty, clinic) | `specialization` | `fee_asc`, `fee_desc`, `experience_desc`, `name_asc`, `newest` | `page`, `limit` |
| `GET /api/appointments` (patient) | `search` (doctor name) | `status` | `newest`, `date_asc`, `date_desc` | `page`, `limit` |
| `GET /api/doctor/appointments` | `search` (patient name) | `status` | `newest`, `date_asc`, `date_desc` | `page`, `limit` |
| `GET /api/admin/users` | `search` (name, email, phone) | `role`, `status` (active/blocked) | `newest`, `oldest`, `name_asc`, `name_desc` | `page`, `limit` |
| `GET /api/admin/doctors` | `search` (name, email, specialty, clinic) | `specialization` | `newest`, `name_asc`, `fee_asc`, `fee_desc`, `experience_desc` | `page`, `limit` |
| `GET /api/admin/appointments` | `search` (patient, doctor, id) | `status` | `newest`, `date_asc`, `date_desc` | `page`, `limit` |
| `GET /api/admin/payments` | `search` (patient, doctor, transaction id) | `status` | `newest`, `oldest`, `amount_desc`, `amount_asc` | `page`, `limit` |

Every list response has the same shape:

```json
{ "success": true, "data": [ ... ], "pagination": { "total": 18, "page": 1, "limit": 8, "totalPages": 3 } }
```

---

## Booking, payment and status flow

### Appointment statuses

```
PENDING ──(Stripe payment verified)──▶ PAID ──(doctor approves)──▶ CONFIRMED ──(doctor completes)──▶ COMPLETED
   │                                     │
   │ patient / admin cancels             ├─ patient / admin cancels ──▶ CANCELLED   (slot released)
   └─ 30 min timeout ──▶ CANCELLED       └─ doctor declines ─────────▶ DECLINED    (slot released)
```

`paymentStatus` on an appointment is `UNPAID`, `PAID` or `FAILED`. A `Payment` record is `PENDING`, `PAID`, `FAILED` or `CANCELLED`.

### Step by step

1. **`POST /api/appointments`** (patient) with `{ doctorId, date, timeSlot, reason }`.
   - Zod validates the doctor id, a date inside the next 30 days, one of the 8 daily slots and the reason.
   - `expireStaleAppointments()` first releases any PENDING bookings older than 30 minutes.
   - The doctor must exist, be a doctor and not be blocked. A clash with an existing active booking returns **409**.
   - The server creates a **PENDING** appointment (`activeSlot: true`, `expiresAt = now + 30 min`) and a Stripe **Checkout Session** whose amount comes from the doctor's fee **stored in the database** — never from the request body.
   - A **PENDING** `Payment` record is saved with the Stripe session id.
   - Response: `200 { success: true, data: { appointment, checkoutUrl } }`.
2. The browser is sent to the **Stripe-hosted Checkout** page (`checkout.stripe.com`). Card data never touches DocSlot.
3. After paying, Stripe redirects to `/dashboard/appointments/:id?session_id=...`.
4. The client calls **`GET /api/payments/verify?session_id=...`**. The server retrieves the session from Stripe, checks `metadata.appointmentId`, checks that the caller owns that appointment, and only then calls `finalizeCheckoutSession()`:
   - `payment_status` must be `paid`;
   - the `Payment` record becomes **PAID** with the payment intent / transaction id;
   - the appointment becomes **PAID**, `paymentStatus: "PAID"`, `paidAt`, and a `PAID` entry is added to `statusHistory`.
   - The function is **idempotent** — calling it twice (verify + webhook) never creates a second PAID payment (also guarded by a partial unique index).
5. If the patient abandons checkout, the PENDING appointment expires after **30 minutes** and the slot is released automatically the next time any booking/availability endpoint runs. No cron job is needed on serverless.
6. A doctor **approves** (PAID → CONFIRMED) or **declines** (PAID → DECLINED) the visit, then **marks it completed** (CONFIRMED → COMPLETED) with an optional note. Notes are saved to `doctorNotes` and the status history, and the patient sees them on the appointment page.
7. Optional backup: `POST /api/payments/webhook` (Stripe signature verified with `STRIPE_WEBHOOK_SECRET`) handles `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired` and `checkout.session.async_payment_failed`.

### Who can do what

| Action | Role | Allowed from | Result |
|---|---|---|---|
| Create booking | patient | — | `PENDING` (holds slot 30 min) + Stripe Checkout URL |
| Resume payment | patient (owner) | `PENDING`, not expired | new Checkout URL, expiry extended |
| Reschedule / edit reason | patient (owner) | `PENDING`, `PAID`, `CONFIRMED` | same status, clash checked (409) |
| Reschedule | doctor (own appointment) | `PAID`, `CONFIRMED` | same status, clash checked (409) |
| Cancel | patient (owner) or admin | `PENDING`, `PAID`, `CONFIRMED` | `CANCELLED`, slot released; pending payment marked `CANCELLED` |
| Delete appointment | patient (owner) | `CANCELLED`, `DECLINED` with no PAID payment | removed |
| Delete appointment | admin | `CANCELLED`, `DECLINED` with no PAID payment | removed (otherwise 409) |
| Approve | doctor (own appointment) | `PAID` | `CONFIRMED` |
| Decline | doctor (own appointment) | `PAID` | `DECLINED`, slot released |
| Complete | doctor (own appointment) | `CONFIRMED` | `COMPLETED`, `completedAt`, optional note |
| Save patient notes | doctor (own appointment) | any status | `doctorNotes` |
| Change role | admin | not own account; doctor with active appointments is blocked (409) | new role, effective immediately |
| Block / unblock | admin | not own account | blocked users get `403` on login and on every request |
| Create / edit doctor | admin | — | doctor account with bcrypt-hashed password |
| Delete doctor | admin | doctor has **zero** appointments | removed; otherwise 409 with a clear message |

---

## One design decision: lock the slot in the database, not in the browser

**Decision:** an appointment row owns its time slot through a boolean `activeSlot`, and MongoDB enforces a **partial unique index** on `{ doctor, date, timeSlot }` where `activeSlot: true`. A **PENDING** booking holds the slot for 30 minutes; cancelling, declining or letting the hold expire sets `activeSlot: false` and frees the slot. A second partial unique index on `Payment { appointment }` where `status: "PAID"` makes payment confirmation idempotent.

**Why this design?**

- **Double booking is a race, not a form bug.** If the server only does `if (await isSlotFree()) { create() }`, two patients clicking "Book & pay" at the same moment can both pass the check and both insert. A unique index is checked atomically by MongoDB inside the insert itself, so exactly one wins and the other request gets a clean `409` ("That slot is already booked"). The application-level clash check exists only to give a friendly message before writing; the index is the final guarantee.
- **A slot has to be held while the patient pays.** If the slot stayed open during Stripe Checkout, two people could pay for the same slot and one would need a refund. Holding it as `PENDING` with `expiresAt` reserves it for the person who is paying, while `expireStaleAppointments()` (a tiny lazy sweep that runs before availability reads and booking writes) releases abandoned checkouts after 30 minutes — no background worker is required, which matters on Vercel's serverless functions.
- **`COMPLETED` appointments keep `activeSlot: true` on purpose.** Past slots are outside the 30-day booking window anyway, and keeping them active preserves a clean history and protects the slot from being reused on the same date.
- **Payments are recorded once.** Verifying the Stripe session and receiving a webhook can both happen for the same checkout; the partial unique index on paid payments plus an idempotent `finalizeCheckoutSession()` ensure revenue is never counted twice.

The trade-off is one extra boolean to maintain (`activeSlot` must be set to `false` whenever a slot is released). That is handled in one place per transition and covered by the API test flow (double booking → 409, cancel → slot free again, delete → 404).

---

## API reference

Base URL (live): `https://docslot-server.vercel.app`

Responses always follow `{ success, data, message?, pagination?, errors? }`. Successful calls return `200` (including `POST` create endpoints); errors use real status codes (`400`, `401`, `403`, `404`, `409`, `503`).

### Auth — `/api/auth`
| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/register` | public | Create a **patient** account (name, email, phone, password) → `{ token, user }` |
| POST | `/login` | public | Email + password → `{ token, user }`; blocked accounts get `403` |
| POST | `/google` | public | Verify a Google ID token (credential) with Google and check `aud === GOOGLE_CLIENT_ID` → `{ token, user }`; new users become patients |
| GET | `/me` | any user | Current user |
| PATCH | `/me` | any user | Update name / phone (doctors: specialization, clinic, fee, experienceYears, bio) |
| PATCH | `/me/password` | any user | Change password (current password required) |

### Public — `/api/public`
| Method | Path | Description |
|---|---|---|
| GET | `/stats` | Platform stats for the landing page (verified doctors, specialties, completed visits, patients) |
| GET | `/specializations` | Specialties with doctor counts and minimum fee |

### Doctors (public) — `/api/doctors`
| Method | Path | Description |
|---|---|---|
| GET | `/` | Directory: `search`, `specialization`, `sort`, `page`, `limit` (default 6, max 24) |
| GET | `/:id?date=YYYY-MM-DD` | Doctor details + `timeSlots` + `bookedSlots` for that date (dates are clamped to the next 30 days, Bangladesh time) |

### Appointments (patient) — `/api/appointments` (all require a patient token)
| Method | Path | Description |
|---|---|---|
| POST | `/` | `{ doctorId, date, timeSlot, reason }` → creates PENDING appointment + Stripe Checkout session, returns `{ appointment, checkoutUrl }` |
| GET | `/` | Own appointments: `search`, `status`, `sort`, `page`, `limit` (default 6) |
| GET | `/:id` | One appointment (owner, its doctor or admin only) |
| PATCH | `/:id` | Edit reason / reschedule while PENDING, PAID or CONFIRMED |
| POST | `/:id/pay` | Resume payment for a PENDING appointment → new `checkoutUrl` |
| POST | `/:id/cancel` | `{ reason? }` → CANCELLED, slot released (owner or admin) |
| DELETE | `/:id` | Delete own CANCELLED / DECLINED unpaid appointment |

### Payments — `/api/payments`
| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/` | patient | Own payment history (`page`, `limit`, default 8) |
| GET | `/verify?session_id=...` | patient (owner) or admin | Server-side Stripe verification; marks payment + appointment PAID; returns `{ appointment, payment, alreadyProcessed }` |
| POST | `/webhook` | Stripe signature | Optional webhook backup (`STRIPE_WEBHOOK_SECRET`) |

### Doctor — `/api/doctor` (doctor token required, data scoped to the logged-in doctor)
| Method | Path | Description |
|---|---|---|
| GET | `/dashboard` | Stat cards, `monthlyEarnings`, `statusDistribution`, recent appointments |
| GET | `/appointments` | Own appointments: `search`, `status`, `sort`, `page`, `limit` |
| GET | `/appointments/:id` | One own appointment with patient info |
| PATCH | `/appointments/:id/status` | `{ action: "approve" \| "decline" \| "complete", note? }` |
| PATCH | `/appointments/:id` | Reschedule own PAID / CONFIRMED appointment, or save `doctorNotes` |
| GET | `/profile` | Own doctor profile |
| PATCH | `/profile` | Update own doctor profile |

### Admin — `/api/admin` (admin token required)
| Method | Path | Description |
|---|---|---|
| GET | `/dashboard` | Totals, revenue, charts, recent users / appointments / payments |
| GET | `/users` | All users: `search`, `role`, `status`, `sort`, `page`, `limit` |
| PATCH | `/users/:id/role` | `{ role }` — blocked for own account and for doctors with active appointments |
| PATCH | `/users/:id/block` | `{ isBlocked }` — blocked for own account |
| GET | `/doctors` | Doctors with appointment + revenue counts: `search`, `specialization`, `sort`, `page`, `limit` |
| POST | `/doctors` | Create a doctor account |
| GET | `/doctors/:id` | Doctor details |
| PATCH | `/doctors/:id` | Edit doctor |
| DELETE | `/doctors/:id` | Delete doctor (only if zero appointments) |
| GET | `/appointments` | All appointments: `search`, `status`, `sort`, `page`, `limit` |
| GET | `/appointments/:id` | Appointment detail with patient, doctor, payments and history |
| DELETE | `/appointments/:id` | Delete only CANCELLED / DECLINED appointments with no PAID payment |
| GET | `/payments` | All payments + `summary { totalPaid, paidCount }`: `search`, `status`, `sort`, `page`, `limit` |

### Health
`GET /api/health` → `{ success: true, data: { status: "ok", service: "docslot-server", uptimeSeconds, time } }`

---

## Data models

### User
`name`, `email` (unique, lowercase), `passwordHash` (never returned), `googleId`, `role` (`patient` \| `doctor` \| `admin`), `phone`, `isBlocked`, and for doctors: `specialization`, `clinic`, `fee`, `experienceYears`, `bio`. `toJSON` strips `passwordHash` and `__v`.

### Appointment
`patient`, `doctor` (refs to User), `date` (`YYYY-MM-DD`, Asia/Dhaka), `timeSlot` (one of 8 daily slots), `reason`, `fee` (doctor fee saved at booking time), `status`, `paymentStatus`, `activeSlot`, `expiresAt`, `doctorNotes`, `paidAt`, `completedAt`, `cancelledBy`, `cancelReason`, `paymentIntentId`, `transactionId`, `statusHistory[{ status, note, by, byRole, at }]`, timestamps.

Indexes: partial unique `{ doctor, date, timeSlot }` where `activeSlot: true`.

### Payment
`appointment`, `patient`, `doctor`, `amount`, `currency` (`usd`), `status`, `stripeSessionId` (unique sparse), `paymentIntentId`, `transactionId`, `paidAt`, `failureReason`, timestamps.

Indexes: partial unique `{ appointment }` where `status: "PAID"`.

---

## Security notes

- **JWT** (HS256, default expiry 7 days) signed with `JWT_SECRET`; sent by the client as `Authorization: Bearer <token>`.
- `authMiddleware` verifies the token **and reloads the user from MongoDB on every request**, so blocking a user or changing a role takes effect immediately — the client cannot keep an old role alive with an old token.
- `roleMiddleware(...roles)` guards every doctor/admin router; ownership is enforced inside queries (for example `AppointmentModel.findOne({ _id, doctor: req.user._id })`).
- Passwords are hashed with `bcryptjs` (10 rounds) and never returned by the API.
- **Google sign-in:** the server never trusts the browser's claim. It sends the credential to `https://oauth2.googleapis.com/tokeninfo`, checks the audience equals `GOOGLE_CLIENT_ID`, then issues its **own** JWT. New Google accounts are always patients; blocked accounts are rejected.
- Public registration can only create `patient` accounts.
- Payment amounts come from the database (the doctor's fee), never from the request body. The appointment becomes PAID only after the server confirms `payment_status === "paid"` with Stripe.
- Zod validates every request body; regex inputs are escaped (`escapeRegex`) to prevent ReDoS/injection.
- CORS allowlist: `CLIENT_URL`, `localhost:3000`, `127.0.0.1:3000` and `*.vercel.app` preview/production domains.
- All secrets come from environment variables; `.env` is git-ignored and only `.env.example` is committed.

---

## Project structure

```
server/
├── api/
│   └── index.js              # Vercel serverless entry (reuses the Express app + warm MongoDB connection)
├── public/
│   └── robots.txt            # Static output directory required by Vercel
├── src/
│   ├── app.ts                # Express app: CORS, JSON, Stripe webhook (raw), routers, 404 + error handler
│   ├── index.ts              # Local server entry (app.listen)
│   ├── config/
│   │   ├── db.ts             # Mongoose connection (MONGODB_URI + MONGODB_DB)
│   │   └── env.ts            # Typed environment variables
│   ├── lib/
│   │   ├── http.ts           # ok(), ApiError, asyncHandler, pagination helpers, escapeRegex, error handler
│   │   ├── payments.ts       # createCheckoutForAppointment, finalizeCheckoutSession, expireStaleAppointments
│   │   └── stripe.ts         # Lazy Stripe client
│   ├── middleware/
│   │   └── auth.ts           # authMiddleware (JWT + DB user reload) and roleMiddleware
│   ├── models/
│   │   ├── User.ts
│   │   ├── Appointment.ts
│   │   └── Payment.ts
│   ├── routes/
│   │   ├── auth.ts           # register, login, Google, me, password
│   │   ├── public.ts         # landing stats, specializations
│   │   ├── doctors.ts        # public directory + availability
│   │   ├── appointments.ts   # patient booking, reschedule, cancel, delete, pay
│   │   ├── payments.ts       # payment history, verify, webhook
│   │   ├── doctor.ts         # doctor dashboard, appointments, status flow, profile
│   │   └── admin.ts          # admin dashboard, users, doctors, appointments, payments
│   ├── scripts/
│   │   └── seed.ts           # Idempotent demo data seed
│   └── utils/
│       ├── jwt.ts            # sign / verify helpers
│       └── slots.ts          # 8 daily slots, 30-day window, Asia/Dhaka dates, 30-min hold
├── .env.example
├── vercel.json
├── package.json
└── tsconfig.json
```

---

## Run locally

Requirements: Node.js 20+ (tested on Node 24) and a MongoDB connection string (MongoDB Atlas or local MongoDB).

```bash
# 1. install dependencies
npm install

# 2. create your env file and fill in the values
cp .env.example .env      # Windows PowerShell: Copy-Item .env.example .env

# 3. seed the admin, demo doctors, demo patients, demo appointments and payments
npm run seed

# 4. start the dev server (tsx watch) on http://localhost:5000
npm run dev
```

| Script | What it does |
|---|---|
| `npm run dev` | Start the API with hot reload (`tsx watch src/index.ts`) |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm start` | Run the compiled server (`node dist/index.js`) |
| `npm run seed` | Create/refresh the admin + demo accounts and (on an empty database) demo appointments + payments |

Quick check: `GET http://localhost:5000/api/health`.

### Environment variables

| Variable | Example / purpose |
|---|---|
| `NODE_ENV` | `development` or `production` |
| `PORT` | `5000` (local only; Vercel ignores it) |
| `MONGODB_URI` | MongoDB Atlas connection string |
| `MONGODB_DB` | `docslot` — database name |
| `JWT_SECRET` | Long random string used to sign JWTs |
| `JWT_EXPIRES_IN` | `7d` |
| `CLIENT_URL` | `http://localhost:3000` locally, `https://docslot-client.vercel.app` in production |
| `SERVER_URL` | `http://localhost:5000` locally, `https://docslot-server.vercel.app` in production (used for Stripe success/cancel URLs) |
| `GOOGLE_CLIENT_ID` | OAuth 2.0 Web client id — also used by the client for the Google button |
| `STRIPE_SECRET_KEY` | `sk_test_...` (test mode) |
| `STRIPE_WEBHOOK_SECRET` | Optional: `whsec_...` if you register the webhook endpoint |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_PHONE` | Credentials used by `npm run seed` (defaults: `DocSlot Admin`, `admin@docslot.com`, `Admin@12345`) |

---

## Deployment (Vercel)

This API runs as a single Vercel serverless function:

- `npm run build` runs `tsc` and emits `dist/`.
- `api/index.js` imports `dist/app.js`, reuses one warm MongoDB connection and forwards every request to the Express app.
- `vercel.json` rewrites all paths to `/api/index.js`, sets `regions: ["sin1"]` (Singapore, close to Bangladesh) and a 60-second max duration.
- Set the environment variables above in the Vercel project (Production + Preview). `CLIENT_URL` and `SERVER_URL` must be the live URLs so Stripe redirects and CORS use them.

**Google sign-in on the live domain:** in Google Cloud Console → *APIs & Services → Credentials → OAuth 2.0 Client ID (Web)* add `https://docslot-client.vercel.app` to **Authorized JavaScript origins** (keep `http://localhost:3000` for local development). Without this, Google shows an origin error on the live domain.

**Stripe webhook (optional):** add an endpoint `https://docslot-server.vercel.app/api/payments/webhook` for events `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.expired`, `checkout.session.async_payment_failed`, then put its signing secret in `STRIPE_WEBHOOK_SECRET`. The primary confirmation path is `GET /api/payments/verify`, so the app works without the webhook.

---

## Seed data

`npm run seed` is safe to run more than once:

- **Accounts** are upserted by email and their passwords are reset to the documented demo values.
- **Appointments and payments** are only created when the `appointments` collection is empty:
  - 13 **COMPLETED** visits spread over the last 5 months (so charts have history),
  - 3 **CONFIRMED** upcoming visits, 1 **PAID** visit waiting for doctor approval, 1 **CANCELLED** unpaid visit,
  - 17 **PAID** payment records matching the paid appointments (total demo revenue $850).
- Indexes are synced before inserting so the partial unique indexes exist.

To rebuild a pristine demo database: empty the `users`, `appointments` and `payments` collections in the `docslot` database, then run `npm run seed` again.

---

## Notes and limitations

- Times and "today" are computed in **Bangladesh time (Asia/Dhaka)**; booking is open for the next **30 days**, 8 fixed slots per day (09:00 AM – 12:00 PM, 02:00 PM – 05:00 PM), no weekend/holiday rules.
- Payments are in **USD** using Stripe test mode; the Stripe Checkout page may show a local-currency conversion.
- There are no email/SMS notifications; status changes are visible in each dashboard.
- `GET /api/payments/verify` is the main payment confirmation path; the webhook is a backup when `STRIPE_WEBHOOK_SECRET` is configured.
