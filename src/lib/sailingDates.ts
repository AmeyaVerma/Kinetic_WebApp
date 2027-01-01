/** "3 days later", "1 day earlier" */
export const moveWords = (days: number): string => (days === 0 ? '' : `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ${days > 0 ? 'later' : 'earlier'}`)
