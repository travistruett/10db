/** What Start Over asks first, in the Share dialog and on the link's row in Settings. */
export const START_OVER_ASK = {
  title: 'Start Over?',
  confirm: 'Start Over',
  words: (name: string) =>
    `${name}'s copy starts again from the same snapshot, with fresh data. Whatever ${name} saved in it is gone. The address and the notes stay.`,
} as const;
