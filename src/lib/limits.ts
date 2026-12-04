/* The limits both sides count against. Kept free of dependencies so the phone
   can import them without pulling a validator into the bundle; `validation.ts`
   turns them into schemas, and the migration turns them into checks. */

export const MAX_QUESTION = 300;
export const MAX_DISPLAY_NAME = 24;
export const MAX_ROOM_NAME = 80;
export const MAX_ROOM_DESCRIPTION = 2000;
/** Long enough for a real paragraph or two, short enough that the same answer
 *  can render in full on a 390px phone and on the projector without either
 *  surface truncating it or putting the answer itself in a scroll box. A room
 *  description is read on one member screen at the reader's pace, so its
 *  2000-character limit is deliberately not the model for this wall text. */
export const MAX_QUESTION_ANSWER = 1000;
/** Prepared rooms do not consume the plan's open-room allowance. */
export const MAX_PREPARED_ROOMS = 20;
export const MAX_SURVEY_QUESTION = 200;
export const MAX_SURVEY_OPTION = 80;
export const MIN_SURVEY_OPTIONS = 2;
export const MAX_SURVEY_OPTIONS = 8;
export const MAX_SURVEYS_PER_ROOM = 50;
export const MAX_SURVEY_TEXT = 40;
