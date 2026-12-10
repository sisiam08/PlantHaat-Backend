export const REVIEW_EDIT_WINDOW_DAYS = 7;
export const REVIEW_EDIT_WINDOW_MS = REVIEW_EDIT_WINDOW_DAYS * 86_400_000;

export function reviewEditDeadline(createdAt: Date): Date {
  return new Date(createdAt.getTime() + REVIEW_EDIT_WINDOW_MS);
}

export function isReviewEditable(createdAt: Date, now: Date = new Date()): boolean {
  return now.getTime() <= reviewEditDeadline(createdAt).getTime();
}

export function editableUntil(createdAt: Date): string {
  return reviewEditDeadline(createdAt).toISOString();
}
