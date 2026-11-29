#!/usr/bin/env node
// Mock history for the dev login (dev@axiom.local) on the DEV sandbox only:
// 8 weeks of a 4-day split with steady progression and a deload week, meals
// most days, weigh-ins trending down, sleep that dips in the last fortnight.
// Idempotent: replaces only this user's logs. Refuses anything but a dev DB.
//   DEV_LOGIN_PASSWORD=<password> node scripts/dev-db/seed-dev-login.mjs   (run in the dev backend)
import { randomUUID } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const EMAIL = 'dev@axiom.local';
if (process.env.APP_ENV !== 'development' || !/dev-sandbox\.db/.test(process.env.DATABASE_URL ?? '')) {
  console.error('refused: run with the dev env (APP_ENV=development, DATABASE_URL=…dev-sandbox.db)'); process.exit(2);
}
const prisma = new PrismaClient();
const DAYS = 56;
const lb = (kg) => Math.round(kg * 2.20462 * 2) / 2;
const iso = (d) => d.toISOString().slice(0, 10);
// Deterministic noise so reruns give the same history.
let seed = 42; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);

const SPLIT = {
  1: { title: 'Push', lifts: [['Bench Press', 80, 5, 4], ['Overhead Press', 47.5, 6, 3], ['Incline Dumbbell Press', 30, 10, 3], ['Lateral Raise', 10, 15, 3], ['Triceps Pushdown', 30, 12, 3]] },
  2: { title: 'Pull', lifts: [['Barbell Row', 72.5, 8, 4], ['Weighted Pull-Up', 10, 6, 3], ['Lat Pulldown', 60, 10, 3], ['Face Pull', 20, 15, 3], ['Barbell Curl', 30, 10, 3]] },
  4: { title: 'Legs', lifts: [['Back Squat', 110, 5, 4], ['Romanian Deadlift', 100, 8, 3], ['Leg Press', 180, 10, 3], ['Leg Curl', 40, 12, 3], ['Standing Calf Raise', 60, 15, 3]] },
  6: { title: 'Upper', lifts: [['Deadlift', 140, 3, 3], ['Dumbbell Bench Press', 32, 8, 3], ['Chest-Supported Row', 30, 10, 3], ['Dips', 0, 10, 3], ['Hammer Curl', 16, 12, 3]] },
};
const MEALS = {
  breakfast: [['Greek yogurt, berries and granola', 420, 32, 52, 9], ['3 eggs and toast with avocado', 560, 28, 38, 32], ['Oats with whey and banana', 510, 38, 72, 9]],
  lunch: [['Chicken rice bowl with vegetables', 650, 48, 78, 14], ['Turkey sandwich and an apple', 560, 38, 66, 14], ['Salmon poke bowl', 690, 40, 74, 24]],
  dinner: [['Steak, potatoes and green beans', 780, 55, 62, 32], ['Pasta with lean beef ragu', 760, 46, 92, 20], ['Chicken thighs, rice and broccoli', 720, 52, 70, 22]],
  snack: [['Protein shake and almonds', 330, 32, 12, 17], ['Cottage cheese with pineapple', 240, 26, 22, 5], ['Protein bar', 210, 20, 23, 7]],
};

async function main() {
  const user = await prisma.user.findUnique({ where: { email: EMAIL } });
  if (!user) throw new Error(`${EMAIL} not found; run refresh.sh first`);
  const password = process.env.DEV_LOGIN_PASSWORD;
  if (password) await prisma.user.update({ where: { id: user.id }, data: { hashedPassword: bcrypt.hashSync(password, 12), emailVerified: true } });
  const userId = user.id;
  await prisma.$transaction([
    prisma.workoutLog.deleteMany({ where: { userId } }), prisma.mealEntry.deleteMany({ where: { userId } }),
    prisma.bodyWeightLog.deleteMany({ where: { userId } }), prisma.wellnessCheckin.deleteMany({ where: { userId } }),
  ]);
  const today = new Date(); today.setUTCHours(12, 0, 0, 0);
  const workouts = [], meals = [], weights = [], wellness = [];
  for (let back = DAYS - 1; back >= 0; back--) {
    const d = new Date(today.getTime() - back * 86_400_000); const date = iso(d); const week = Math.floor((DAYS - 1 - back) / 7);
    const at = new Date(`${date}T18:30:00Z`);
    const day = SPLIT[d.getUTCDay()];
    const deload = week === 4;
    if (day && !(week === 6 && d.getUTCDay() === 6)) {           // one missed Saturday
      const bump = Math.floor(week / 2) * 2.5;                       // +2.5 kg every two weeks
      const exercises = day.lifts.map(([name, base, reps, sets]) => {
        const w = base === 0 ? null : Math.round((deload ? base * 0.8 : base + (base >= 40 ? bump : bump / 5)) * 2) / 2;
        const setEntries = Array.from({ length: deload ? Math.max(2, sets - 1) : sets }, (_, i) => ({ weightKg: w, reps: Math.max(1, reps - (i === sets - 1 && !deload && rnd() < 0.4 ? 1 : 0)), rpe: deload ? 6 : 7 + (i === sets - 1 ? 1 : 0) }));
        return { name, sets: setEntries.length, reps: String(reps), weightKg: w, bodyweight: w === null, setEntries };
      });
      workouts.push({ id: randomUUID(), userId, date, title: deload ? `${day.title} (deload)` : day.title, exercises: JSON.stringify(exercises), duration: deload ? 45 : 60 + Math.round(rnd() * 15), createdAt: at, updatedAt: at });
    }
    if (rnd() > 0.12) for (const [slot, list] of Object.entries(MEALS)) {
      if (slot === 'snack' && rnd() < 0.35) continue;
      const [name, kcal, p, c, f] = list[Math.floor(rnd() * list.length)];
      const hour = { breakfast: 8, lunch: 12, dinner: 19, snack: 16 }[slot];
      meals.push({ id: randomUUID(), userId, date, name, mealType: slot, calories: kcal, proteinG: p, carbsG: c, fatG: f, ingredientsJson: JSON.stringify([name]), tagsJson: JSON.stringify(['whole-food']), ultraProcessed: false, source: 'text', parseConfidence: 'high', createdAt: new Date(`${date}T${String(hour).padStart(2, '0')}:15:00Z`) });
    }
    if (back % 3 === 0 || back === 0) {
      const kg = Math.round((82.6 - (DAYS - 1 - back) * 0.035 + (rnd() - 0.5) * 0.6) * 10) / 10;
      weights.push({ id: randomUUID(), userId, date, weightKg: kg, weightLbs: lb(kg), createdAt: new Date(`${date}T07:10:00Z`) });
    }
    const late = back < 14;
    wellness.push({ id: randomUUID(), userId, date, sleepHours: Math.round(((late ? 6.1 : 7.3) + (rnd() - 0.5) * 0.9) * 10) / 10, energy: late ? 2 + Math.round(rnd()) : 3 + Math.round(rnd() * 2), mood: 3 + Math.round(rnd() * 2), stress: late ? 3 + Math.round(rnd()) : 2 + Math.round(rnd()), createdAt: new Date(`${date}T07:05:00Z`) });
  }
  await prisma.workoutLog.createMany({ data: workouts });
  await prisma.mealEntry.createMany({ data: meals });
  await prisma.bodyWeightLog.createMany({ data: weights });
  await prisma.wellnessCheckin.createMany({ data: wellness });
  await prisma.user.update({ where: { id: userId }, data: { weightKg: weights.at(-1).weightKg, heightCm: user.heightCm ?? 180, trainingAge: user.trainingAge ?? 'intermediate', dailyCalorieTarget: user.dailyCalorieTarget ?? 2400 } });
  console.log(`✓ seeded ${EMAIL}: ${workouts.length} workouts, ${meals.length} meals, ${weights.length} weigh-ins, ${wellness.length} check-ins${password ? ', password set' : ''}`);
}
main().catch((e) => { console.error(e.message); process.exit(1); }).finally(() => prisma.$disconnect());
