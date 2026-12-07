/**
 * The "Try a sample plan" program. It lets someone without a workout file see the whole import flow: review, approve, train. It is plain plan
 * text in the same shape extractPlanText produces, read by the rules parser, so it needs
 * no AI call and does not count against the daily import limit.
 */
export const SAMPLE_PLAN_FILE_NAME = 'Steady sample: 3-day full body'

export const SAMPLE_PLAN_TEXT = `## 3-Day Full Body
Strength and muscle, three days a week
## Weekly Structure
Monday — Day 1: Full Body A
Tuesday — Rest
Wednesday — Day 2: Full Body B
Thursday — Rest
Friday — Day 3: Full Body C
Saturday — Rest
Sunday — Rest
## Warm-Up (Every Session — 5 min)
3 min easy cardio → Band pull-aparts (15 reps) → 1–2 light sets of the first exercise
## Day 1 — Full Body A
Monday • ~50 min
| Exercise | Sets × Reps | Rest | Notes |
| Goblet Squat | 3 × 8–10 | 90 sec | Sit between your heels, chest up |
| Dumbbell Bench Press | 3 × 8–10 | 90 sec | Lower slowly, press up strong |
| Seated Cable Row | 3 × 10–12 | 75 sec | Pull to your belly, pause |
| Romanian Deadlift | 3 × 8–10 | 90 sec | Hips back, soft knees, flat back |
| Lateral Raise | 2 × 12–15 | 45 sec | Light weight, no swinging |
| Pallof Press | 2 × 10–12 / side | 45 sec | Resist the turn, arms straight |
## Day 2 — Full Body B
Wednesday • ~50 min
| Exercise | Sets × Reps | Rest | Notes |
| Leg Press | 3 × 10–12 | 90 sec | Full range, don't lock the knees |
| Lat Pulldown | 3 × 8–12 | 75 sec | Elbows down to your ribs |
| Seated Dumbbell Press | 3 × 8–10 | 75 sec | Ribs down, no leaning back |
| Reverse Lunge | 2 × 8–10 / side | 60 sec | Step back, front knee over the foot |
| Dumbbell Curl | 2 × 10–12 | 45 sec | No swinging |
| Dead Bug | 2 × 8–10 / side | 45 sec | Low back stays on the floor |
## Day 3 — Full Body C
Friday • ~50 min
| Exercise | Sets × Reps | Rest | Notes |
| Hip Thrust | 3 × 8–12 | 90 sec | Chin tucked, squeeze at the top |
| Incline Dumbbell Press | 3 × 8–10 | 90 sec | Control the way down |
| Chest-Supported Row | 3 × 10–12 | 75 sec | Chest stays on the pad |
| Leg Curl | 2 × 10–12 | 60 sec | Slow on the way back |
| Cable Pushdown | 2 × 12–15 | 45 sec | Elbows pinned to your sides |
| Hammer Curl | 2 × 10–12 | 45 sec | Thumbs up, elbows still |
## Progression
When you hit the top of the rep range on every set, add the smallest weight jump next time.
If a lift stalls for two sessions in a row, keep the weight and aim for one more rep.`
