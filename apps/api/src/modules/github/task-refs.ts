import { extractTaskKeys } from '@devflow/shared';

/**
 * Returns a function that turns free text into the task NUMBERS it mentions for one project.
 * Only keys equal to this project's key count: `OTHER-5` or `UTF-8` never link anything here.
 */
export function taskRefsFor(projectKey: string): (text: string) => number[] {
  return (text) =>
    extractTaskKeys(text)
      .filter((r) => r.projectKey === projectKey)
      .map((r) => r.number);
}
