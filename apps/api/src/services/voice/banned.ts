/**
 * Phrases the voice engine never uses: gym-bro hype, hollow positivity, guilt, robotic
 * language and vague wellness talk. A message containing one is a bug.
 */

export const BANNED_PHRASES = {
  gymBro: [
    'crush it',
    'beast mode',
    'gains',
    'let\'s go',
    'killing it',
    'no pain no gain',
    'go hard or go home',
    'leave it all on the floor',
    'earn it',
    'grind',
    'hustle',
    'warrior',
    'alpha',
    'smash it',
    'destroy this workout',
    'get after it',
    'attack the day',
    'dominate',
  ],

  guiltShame: [
    'no excuses',
    'earn your rest',
    'you\'ve got to want it',
    'discipline equals freedom',
    'you should have',
    'you need to',
    'you must',
    'you have to be consistent',
    'don\'t give up',
    'don\'t quit',
    'push through',
    'suck it up',
    'stop making excuses',
    'you\'re better than this',
    'i\'m disappointed',
    'you let yourself down',
    'you broke your streak',
  ],

  robotic: [
    'recharge your batteries',
    'optimize your performance',
    'data indicates',
    'metrics suggest',
    'analysis shows',
    'based on your biometrics',
    'your statistics',
    'performance metrics',
    'optimization',
    'synergy',
    'leverage your',
    'maximize your',
    'efficiency',
    'output',
  ],

  hollowPositivity: [
    'you\'ve got this',
    'you got this',
    'so proud of you',
    'amazing job',
    'keep crushing it',
    'you\'re amazing',
    'you\'re incredible',
    'fantastic work',
    'phenomenal',
    'superstar',
    'you\'re a rockstar',
    'way to go',
    'awesome sauce',
    'yaaas',
    'slay',
    'killing it queen',
    'proud of you',
  ],

  vagueWellness: [
    'listen to your body',
    'trust the process',
    'honor your journey',
    'self-care sunday',
    'treat yourself',
    'you deserve this',
    'manifest',
    'your best self',
    'authentic self',
    'healing journey',
    'wellness journey',
    'fitness journey',
    'transformation',
    'glow up',
    'level up',
    'best life',
    'living your truth',
  ],

  cliches: [
    'running on fumes',
    'hit the wall',
    'burning the candle',
    'green light',
    'tank is empty',
    'running on empty',
    'burning out',
    'at the end of the day',
    'it is what it is',
    'giving 110%',
    'game changer',
    'paradigm shift',
    'move the needle',
    'low-hanging fruit',
    'circle back',
    'touch base',
  ],

  weakOpenings: [
    'looking back at',
    'i noticed that',
    'i wanted to',
    'i just wanted to',
    'i thought i\'d',
    'great job this week',
    'monday felt',
    'monday looked',
    'monday seemed',
    'it\'s been an interesting',
    'reflecting on',
  ],

  weakClosings: [
    'keep up the great work',
    'keep it up',
    'remember, consistency is key',
    'trust the process',
    'you\'re doing amazing',
    'your body knows what it needs',
    'your system knows',
    'keep going',
    'stay strong',
    'stay motivated',
    'don\'t stop now',
  ],
} as const

export const ALL_BANNED_PHRASES: string[] = Object.values(BANNED_PHRASES).flat()

/**
 * Check if text contains any banned phrases
 * Returns the first banned phrase found, or null if clean
 */
export function checkForBannedPhrases(text: string): string | null {
  const lowerText = text.toLowerCase()

  for (const phrase of ALL_BANNED_PHRASES) {
    if (lowerText.includes(phrase.toLowerCase())) {
      return phrase
    }
  }

  return null
}

/**
 * Check if text contains any banned phrases and throw if found
 * Use this in development to catch voice violations early
 */
export function assertNoBannedPhrases(text: string, context?: string): void {
  const banned = checkForBannedPhrases(text)
  if (banned) {
    const ctx = context ? ` in ${context}` : ''
    throw new Error(`Voice violation${ctx}: "${banned}" is a banned phrase`)
  }
}

/**
 * Get all banned phrases organized by category
 * Useful for documentation or UI display
 */
export function getBannedPhrasesByCategory(): Record<string, readonly string[]> {
  return { ...BANNED_PHRASES }
}
