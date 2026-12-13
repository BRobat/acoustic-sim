import { CoreMessages } from './messages.en';

/**
 * Polish texts for the calculation core. Same keys and `{placeholders}` as `messages.en.ts` (a test checks that);
 * anything missing is shown in English. To be filled and reviewed by a Polish-speaking acoustician.
 *
 * Polish declines nouns, so a headline does not have to embed `{room}` the English way: a template may leave it out
 * or put it where it reads naturally (e.g. 'Pomieszczenie ({room}) będzie …').
 */
export const CORE_MESSAGES_PL: CoreMessages = {};
