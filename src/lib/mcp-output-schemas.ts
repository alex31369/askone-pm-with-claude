import { z } from "zod";

/* Each host MCP tool's `outputSchema`: the `structuredContent` it returns on
   success, which is the DTO `host-api.ts` builds (plus `markdown` for
   get_room_qa). Once a tool declares one, the MCP spec lets a client validate
   every result against it and reject a call that does not conform, so these
   follow the builders field for field and are permissive wherever the code
   varies: nullable where it can produce null, optional where a field exists only
   for some survey kinds or states, and `additionalProperties` left unset, so a
   field later added to a DTO cannot turn a working call into a refused one.
   Error results (`isError: true`) carry no `structuredContent` and are not
   described here. Output fields carry no descriptions except the status enums,
   the overlapping counts and `markdown`: tools/list is loaded into the model's
   context, and the structure is what clients validate. `tests/unit/mcp-tool-schemas.test.ts` runs every tool
   through the real handlers and validates what they return with the MCP SDK's
   own client-side validator. */

const count = z.number().int().nonnegative();

const room = z.object({
  code: z.string(),
  name: z.string(),
  status: z.enum(["prepared", "open", "closed"]).describe("prepared: not joinable yet; open: live; closed: not joinable, content stays readable."),
  description: z.string().nullable(),
  created_at: z.string(),
  opened_at: z.string().nullable(),
  closed_at: z.string().nullable(),
  counts: z.object({
    questions: count.describe("Approved and answered questions."),
    pending: count,
    answered: count.describe("Included in questions."),
    participants: count,
    active: count,
  }),
});

const links = {
  join_url: z.string(),
  projector_url: z.string(),
  host_url: z.string(),
};
const requestId = z.string();
const nextCursor = z.string().nullable();

const survey = z.object({
  id: z.string(),
  kind: z.enum(["choice", "rating", "word_cloud"]),
  question: z.string(),
  status: z.enum(["draft", "live", "closed"]).describe("draft: not launched; live: taking answers; closed: no longer taking answers."),
  position: z.number().int(),
  mode: z.enum(["single", "multiple"]).nullable(),
  results_public: z.boolean(),
  respondents: count.nullable(),
  options: z.array(z.object({
    id: z.string(),
    label: z.string(),
    position: z.number().int(),
    score: z.number().int().optional(),
    count: count.nullable(),
  })),
  correct_option_id: z.string().nullable().optional(),
  average: z.number().nullable().optional(),
  min_label: z.string().nullable().optional(),
  max_label: z.string().nullable().optional(),
  words: z.array(z.object({
    word: z.string(),
    count,
  })).optional(),
});

const question = z.object({
  id: z.string(),
  body: z.string(),
  status: z.enum(["pending", "approved", "answered"]).describe("pending: awaiting review; approved: visible; answered: marked answered."),
  pinned: z.boolean(),
  votes: count,
  answer: z.string().nullable(),
  answered_at: z.string().nullable(),
  created_at: z.string(),
  display_name: z.string().nullable(),
});

const questionStatus = z.enum(["pending", "approved", "hidden", "answered"])
  .describe("pending: awaiting review; approved: visible; hidden: shown to nobody; answered: marked answered.");

/** additionalProperties is dropped from every object, as the header explains,
 *  and so are the ±2^53 bounds zod writes on every integer, which say nothing.
 *  `$schema` stays, as it does on every inputSchema. */
function outputSchema(schema: z.ZodObject) {
  return z.toJSONSchema(schema, { io: "output", override: ({ jsonSchema }) => {
    delete jsonSchema.additionalProperties;
    if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum;
    if (jsonSchema.minimum === Number.MIN_SAFE_INTEGER) delete jsonSchema.minimum;
  } });
}

export const MCP_OUTPUT_SCHEMAS: Record<string, ReturnType<typeof outputSchema>> = {
  list_rooms: outputSchema(z.object({
    rooms: z.array(room),
    next_cursor: nextCursor,
  })),
  get_room_qa: outputSchema(z.object({
    markdown: z.string().describe("This page's Q&A as Markdown; same text as the result's content."),
    room,
    questions: z.array(question),
    next_cursor: nextCursor,
  })),
  get_survey_results: outputSchema(z.object({
    room,
    surveys: z.array(survey),
  })),
  create_room: outputSchema(z.object({ room, ...links, request_id: requestId })),
  create_survey: outputSchema(z.object({ room, survey, ...links, request_id: requestId })),
  close_room: outputSchema(z.object({ room, ...links })),
  close_survey: outputSchema(z.object({ room, survey, ...links })),
  moderate_question: outputSchema(z.object({
    room,
    question: z.object({
      id: z.string(),
      status: questionStatus,
    }),
    ...links,
  })),
  answer_question: outputSchema(z.object({
    room,
    question: z.object({
      id: z.string(),
      status: questionStatus,
      answer: z.string().nullable(),
      answered_at: z.string().nullable(),
    }),
    ...links,
  })),
  open_room: outputSchema(z.object({ room, ...links })),
};
