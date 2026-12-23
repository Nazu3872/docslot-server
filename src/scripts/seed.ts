/**
 * Seeds DocSlot with an admin, demo doctors, demo patients and (on a fresh
 * database) a realistic set of demo appointments + payments so every
 * dashboard has data to show.
 *
 * Safe to run more than once: accounts are upserted by email. Running it again
 * resets the demo account passwords to the values below.
 *
 * Usage: npm run seed
 */
import { hash } from "bcryptjs";
import { connectDB } from "../config/db.js";
import { env } from "../config/env.js";
import { AppointmentModel } from "../models/Appointment.js";
import { PaymentModel } from "../models/Payment.js";
import { UserModel } from "../models/User.js";
import { addDaysStr, todayStr } from "../utils/slots.js";
import mongoose from "mongoose";

const DEMO_PASSWORD = "Demo@12345";

type SeedDoctor = {
  name: string;
  email: string;
  phone: string;
  specialization: string;
  clinic: string;
  fee: number;
  experienceYears: number;
  bio: string;
};

const doctors: SeedDoctor[] = [
  {
    name: "Farhana Rahman",
    email: "doctor@docslot.com",
    phone: "+8801711000001",
    specialization: "Cardiologist",
    clinic: "National Heart Institute",
    fee: 60,
    experienceYears: 14,
    bio: "Interventional cardiologist with 14 years of experience treating high blood pressure, chest pain, arrhythmia and heart failure. Believes in explaining every test and medicine in plain language so patients can take charge of their heart health.",
  },
  {
    name: "Imran Hossain",
    email: "imran.hossain@docslot.com",
    phone: "+8801711000002",
    specialization: "Dermatologist",
    clinic: "Skin & Care Clinic",
    fee: 40,
    experienceYears: 9,
    bio: "Dermatologist focused on acne, eczema, hair fall and pigmentation. Offers practical, budget-friendly skin care routines and treats both adults and teenagers.",
  },
  {
    name: "Nusrat Jahan",
    email: "nusrat.jahan@docslot.com",
    phone: "+8801711000003",
    specialization: "Pediatrician",
    clinic: "Child Care Hospital",
    fee: 35,
    experienceYears: 11,
    bio: "Child specialist caring for newborns through teenagers. Experienced in childhood infections, vaccination schedules, growth concerns and nutrition advice for picky eaters.",
  },
  {
    name: "Tanvir Ahmed",
    email: "tanvir.ahmed@docslot.com",
    phone: "+8801711000004",
    specialization: "Neurologist",
    clinic: "Brain & Spine Center",
    fee: 75,
    experienceYears: 16,
    bio: "Neurologist treating migraine, epilepsy, stroke recovery, vertigo and nerve pain. Known for a calm, thorough consultation and clear follow-up plans.",
  },
  {
    name: "Sadia Islam",
    email: "sadia.islam@docslot.com",
    phone: "+8801711000005",
    specialization: "Gynecologist",
    clinic: "Women's Health Clinic",
    fee: 45,
    experienceYears: 8,
    bio: "Obstetrician and gynecologist supporting women through pregnancy, PCOS, menstrual health and menopause with evidence-based and compassionate care.",
  },
  {
    name: "Rafiqul Karim",
    email: "rafiqul.karim@docslot.com",
    phone: "+8801711000006",
    specialization: "Orthopedic Surgeon",
    clinic: "City Ortho Hospital",
    fee: 55,
    experienceYears: 18,
    bio: "Orthopedic surgeon specialising in knee and shoulder pain, sports injuries, fracture rehabilitation and arthritis management. Prefers conservative treatment whenever it is safe.",
  },
  {
    name: "Mehjabin Chowdhury",
    email: "mehjabin.chowdhury@docslot.com",
    phone: "+8801711000007",
    specialization: "Psychiatrist",
    clinic: "MindWell Clinic",
    fee: 50,
    experienceYears: 7,
    bio: "Psychiatrist helping adults with anxiety, depression, sleep problems and burnout. Combines medication when needed with practical lifestyle changes in a judgement-free space.",
  },
  {
    name: "Arif Mahmud",
    email: "arif.mahmud@docslot.com",
    phone: "+8801711000008",
    specialization: "General Physician",
    clinic: "DocSlot Family Clinic",
    fee: 25,
    experienceYears: 6,
    bio: "Family physician for everyday health problems — fever, cough, stomach upset, diabetes and blood pressure follow-ups. A good first stop when you are not sure which specialist to see.",
  },
];

const patients = [
  { name: "Ayesha Siddiqua", email: "patient@docslot.com", phone: "+8801811000001" },
  { name: "Rakib Hasan", email: "rakib.hasan@docslot.com", phone: "+8801811000002" },
];

async function upsertUser(
  email: string,
  fields: Record<string, unknown>,
  password: string,
  resetPassword: boolean
) {
  const existing = await UserModel.findOne({ email });
  if (existing) {
    const update: Record<string, unknown> = { ...fields };
    if (resetPassword) update.passwordHash = await hash(password, 10);
    Object.assign(existing, update);
    await existing.save();
    return existing;
  }
  const passwordHash = await hash(password, 10);
  return UserModel.create({ ...fields, email, passwordHash });
}

async function main() {
  await connectDB();

  // ── Admin ────────────────────────────────────────────────
  const adminEmail = (env.admin.email || "admin@docslot.com").toLowerCase();
  const adminPassword = env.admin.password || "Admin@12345";
  const admin = await upsertUser(
    adminEmail,
    { name: env.admin.name || "DocSlot Admin", phone: env.admin.phone || "", role: "admin", isBlocked: false },
    adminPassword,
    true
  );
  console.log(`[seed] admin ready: ${admin.email}`);

  // ── Demo doctors ─────────────────────────────────────────
  const doctorDocs = new Map<string, Awaited<ReturnType<typeof upsertUser>>>();
  for (const d of doctors) {
    const doc = await upsertUser(d.email, { ...d, role: "doctor", isBlocked: false }, DEMO_PASSWORD, true);
    doctorDocs.set(d.email, doc);
  }
  console.log(`[seed] ${doctors.length} demo doctors ready (password: ${DEMO_PASSWORD})`);

  // ── Demo patients ────────────────────────────────────────
  const patientDocs = new Map<string, Awaited<ReturnType<typeof upsertUser>>>();
  for (const p of patients) {
    const doc = await upsertUser(p.email, { ...p, role: "patient", isBlocked: false }, DEMO_PASSWORD, true);
    patientDocs.set(p.email, doc);
  }
  console.log(`[seed] ${patients.length} demo patients ready (password: ${DEMO_PASSWORD})`);

  // Make sure the partial unique indexes exist before inserting demo data.
  await Promise.all([UserModel.syncIndexes(), AppointmentModel.syncIndexes(), PaymentModel.syncIndexes()]);

  // ── Demo appointments + payments (fresh database only) ──
  const existingAppointments = await AppointmentModel.countDocuments({});
  if (existingAppointments > 0) {
    console.log(`[seed] ${existingAppointments} appointment(s) already exist — skipping demo appointments.`);
    console.log("[seed] done.");
    await mongoose.disconnect();
    return;
  }

  const today = todayStr();
  const d = (offset: number) => addDaysStr(today, offset);
  const at = (date: string, time: string) => {
    const m = time.match(/^(\d{2}):(\d{2})\s*(AM|PM)$/i)!;
    let hours = Number(m[1]) % 12;
    if (m[3].toUpperCase() === "PM") hours += 12;
    return new Date(`${date}T${String(hours).padStart(2, "0")}:${m[2]}:00+06:00`);
  };

  const ayesha = patientDocs.get("patient@docslot.com")!;
  const rakib = patientDocs.get("rakib.hasan@docslot.com")!;
  const farhana = doctorDocs.get("doctor@docslot.com")!;
  const imran = doctorDocs.get("imran.hossain@docslot.com")!;
  const nusrat = doctorDocs.get("nusrat.jahan@docslot.com")!;
  const tanvir = doctorDocs.get("tanvir.ahmed@docslot.com")!;
  const arif = doctorDocs.get("arif.mahmud@docslot.com")!;

  type SeedAppt = {
    doctor: typeof farhana;
    patient: typeof ayesha;
    date: string;
    timeSlot: string;
    status: "COMPLETED" | "CONFIRMED" | "PAID" | "CANCELLED";
    reason: string;
    paid: boolean;
    doctorNotes?: string;
    paidAt?: Date;
  };

  const rows: SeedAppt[] = [
    // Past completed consultations (spread across the last ~5 months for charts)
    { doctor: farhana, patient: ayesha, date: d(-150), timeSlot: "10:00 AM", status: "COMPLETED", reason: "Chest tightness while climbing stairs", paid: true },
    { doctor: farhana, patient: rakib, date: d(-120), timeSlot: "11:00 AM", status: "COMPLETED", reason: "High blood pressure follow-up", paid: true },
    { doctor: farhana, patient: ayesha, date: d(-95), timeSlot: "10:00 AM", status: "COMPLETED", reason: "Palpitations at night", paid: true },
    { doctor: nusrat, patient: ayesha, date: d(-75), timeSlot: "09:00 AM", status: "COMPLETED", reason: "Child fever and cough for 3 days", paid: true },
    { doctor: farhana, patient: rakib, date: d(-60), timeSlot: "03:00 PM", status: "COMPLETED", reason: "ECG report review", paid: true },
    { doctor: imran, patient: rakib, date: d(-50), timeSlot: "02:00 PM", status: "COMPLETED", reason: "Recurring skin rash on arms", paid: true },
    { doctor: farhana, patient: ayesha, date: d(-40), timeSlot: "10:00 AM", status: "COMPLETED", reason: "Cholesterol medicine review", paid: true },
    { doctor: nusrat, patient: rakib, date: d(-30), timeSlot: "10:00 AM", status: "COMPLETED", reason: "Vaccination schedule advice", paid: true },
    { doctor: tanvir, patient: ayesha, date: d(-25), timeSlot: "12:00 PM", status: "COMPLETED", reason: "Frequent migraine with aura", paid: true },
    { doctor: farhana, patient: rakib, date: d(-20), timeSlot: "04:00 PM", status: "COMPLETED", reason: "Shortness of breath after walking", paid: true },
    { doctor: imran, patient: ayesha, date: d(-12), timeSlot: "04:00 PM", status: "COMPLETED", reason: "Hair fall and dandruff", paid: true },
    { doctor: farhana, patient: ayesha, date: d(-8), timeSlot: "11:00 AM", status: "COMPLETED", reason: "Routine heart check-up", paid: true },
    { doctor: arif, patient: rakib, date: d(-5), timeSlot: "05:00 PM", status: "COMPLETED", reason: "Seasonal fever and body ache", paid: true },

    // Upcoming
    { doctor: nusrat, patient: ayesha, date: d(0), timeSlot: "03:00 PM", status: "CONFIRMED", reason: "Child nutrition and growth check", paid: true },
    { doctor: farhana, patient: rakib, date: d(1), timeSlot: "11:00 AM", status: "PAID", reason: "Blood pressure not settling", paid: true },
    { doctor: farhana, patient: ayesha, date: d(2), timeSlot: "10:00 AM", status: "CONFIRMED", reason: "Follow-up after ECG", paid: true },
    { doctor: arif, patient: ayesha, date: d(5), timeSlot: "09:00 AM", status: "CONFIRMED", reason: "General weakness and vitamin check", paid: true },
    { doctor: farhana, patient: rakib, date: d(4), timeSlot: "03:00 PM", status: "CANCELLED", reason: "Routine check-up", paid: false },
  ];

  let created = 0;
  for (const row of rows) {
    const createdAt = at(row.date, "08:00 AM");
    if (row.status === "COMPLETED") createdAt.setDate(createdAt.getDate() - 3);
    const paidAt = row.paid ? (row.paidAt ?? (row.status === "COMPLETED" ? at(row.date, "09:00 AM") : new Date())) : null;

    const history: Array<Record<string, unknown>> = [
      { status: "PENDING", note: "Appointment requested — awaiting payment", by: row.patient._id, byRole: "patient", at: createdAt },
    ];
    if (row.status === "CANCELLED") {
      history.push({
        status: "CANCELLED",
        note: "Cancelled by patient",
        by: row.patient._id,
        byRole: "patient",
        at: new Date(createdAt.getTime() + 20 * 60 * 1000),
      });
    } else {
      if (paidAt) history.push({ status: "PAID", note: "Payment verified with Stripe", byRole: "system", at: paidAt });
      if (row.status === "CONFIRMED" || row.status === "COMPLETED") {
        history.push({
          status: "CONFIRMED",
          note: "Confirmed by doctor",
          by: row.doctor._id,
          byRole: "doctor",
          at: new Date((paidAt as Date).getTime() + 45 * 60 * 1000),
        });
      }
      if (row.status === "COMPLETED") {
        history.push({
          status: "COMPLETED",
          note: "Consultation completed",
          by: row.doctor._id,
          byRole: "doctor",
          at: at(row.date, "10:30 AM"),
        });
      }
    }

    const appointment = await AppointmentModel.create({
      patient: row.patient._id,
      doctor: row.doctor._id,
      date: row.date,
      timeSlot: row.timeSlot,
      reason: row.reason,
      fee: row.doctor.fee,
      status: row.status,
      paymentStatus: row.paid ? "PAID" : "UNPAID",
      activeSlot: row.status !== "CANCELLED",
      expiresAt: null,
      paidAt,
      completedAt: row.status === "COMPLETED" ? at(row.date, "10:30 AM") : null,
      cancelledBy: row.status === "CANCELLED" ? "patient" : "",
      cancelReason: row.status === "CANCELLED" ? "Cancelled by patient" : "",
      transactionId: row.paid ? `DEMO-${demoNumber(row.date, row.timeSlot)}` : "",
      statusHistory: history,
      ...(row.status === "COMPLETED" ? { doctorNotes: "Consultation completed. Follow-up if symptoms return or worsen." } : {}),
      createdAt,
      updatedAt: createdAt,
    });

    if (row.paid && paidAt) {
      const txn = `DEMO-${String(demoNumber(row.date, row.timeSlot))}`;
      await PaymentModel.create({
        appointment: appointment._id,
        patient: row.patient._id,
        doctor: row.doctor._id,
        amount: row.doctor.fee,
        currency: "usd",
        status: "PAID",
        stripeSessionId: `cs_test_demo_${String(demoNumber(row.date, row.timeSlot))}`,
        paymentIntentId: `pi_demo_${String(demoNumber(row.date, row.timeSlot))}`,
        transactionId: txn,
        paidAt,
        createdAt,
        updatedAt: createdAt,
      });
      await AppointmentModel.updateOne(
        { _id: appointment._id },
        { $set: { transactionId: txn, paymentIntentId: `pi_demo_${String(demoNumber(row.date, row.timeSlot))}` } }
      );
    }
    created += 1;
  }

  console.log(`[seed] created ${created} demo appointments with matching payment records.`);
  console.log("[seed] done.");
  await mongoose.disconnect();
}

/** Small deterministic number from a date + slot so demo ids look realistic. */
function demoNumber(date: string, slot: string): number {
  const base = date.replace(/-/g, "");
  const slotNum = slot.replace(/\D/g, "").slice(0, 4) || "0000";
  return Number(`${base}${slotNum}`.slice(-10));
}

main().catch(async (err) => {
  console.error("[seed] failed:", err);
  await mongoose.disconnect().catch(() => undefined);
  process.exit(1);
});
