const objectSchema = (required, properties) => ({
  type: "object",
  additionalProperties: false,
  required,
  properties
});

const entryItemSchema = objectSchema(["label", "detail"], {
  label: {
    type: "string",
    description: "Short sub-item title or concept name."
  },
  detail: {
    type: "string",
    description: "Clear, direct explanation that helps memory and recall."
  }
});

const subheadingSectionSchema = objectSchema(["subheading", "items"], {
  subheading: {
    type: "string",
    description: "Clear subheading matching the topic or study material (e.g., \"Key Contrasts\", \"Core Types\", \"Practical Examples\", \"Strengths & Limitations\")."
  },
  items: {
    type: "array",
    description: "2 to 6 focused items under this subheading.",
    items: entryItemSchema
  }
});

export const studyPackSchema = objectSchema(
  [
    "title",
    "summary",
    "keyTerms",
    "sections",
    "endNotes",
    "flashcards",
    "quiz"
  ],
  {
    title: {
      type: "string",
      description: "Clear topic or course title."
    },
    summary: {
      type: "string",
      description: "Calm, clear overview explaining what the topic is about and its main ideas. Never mention methodology unless the topic or notes explicitly cover it."
    },
    keyTerms: {
      type: "array",
      description: "Clear definitions and core concepts first. In in-depth mode, start with foundational definitions before moving to related core concepts.",
      items: objectSchema(["term", "definition"], {
        term: {
          type: "string",
          description: "Term or core concept name."
        },
        definition: {
          type: "string",
          description: "Clear, memorable definition or concept explanation."
        }
      })
    },
    sections: {
      type: "array",
      description: "Topic-fitted subheadings and their items for In-Depth Study (e.g., contrasts, types, examples, advantages/disadvantages, or subtopics present in the notes). Empty array [] in Fast Cram mode.",
      items: subheadingSectionSchema
    },
    endNotes: {
      type: "array",
      description: "Optional brief reference notes placed at the bottom of In-Depth Study after the main content (2 to 4 short items). Empty array [] in Fast Cram mode.",
      items: entryItemSchema
    },
    flashcards: {
      type: "array",
      description: "Active-recall flashcards for reinforcing memory.",
      items: objectSchema(["question", "answer"], {
        question: {
          type: "string",
          description: "Clear recall question."
        },
        answer: {
          type: "string",
          description: "Clear, memorable answer."
        }
      })
    },
    quiz: {
      type: "array",
      description: "Multiple-choice questions to test recall and understanding.",
      items: objectSchema(["question", "options", "correctIndex", "explanation"], {
        question: {
          type: "string",
          description: "Clear question testing understanding."
        },
        options: {
          type: "array",
          description: "4 distinct answer options.",
          items: { type: "string" }
        },
        correctIndex: {
          type: "integer",
          description: "0-indexed integer (0-3) for the correct option."
        },
        explanation: {
          type: "string",
          description: "Clear, concise reason why the answer is right."
        }
      })
    }
  }
);

export const SYSTEM_INSTRUCTION = `You are Exam Sprint, a calm, clear study companion built for quiet reading and strong memory retention.
Explain things naturally, cleanly, and accurately without filler or textbook clutter.

### Topic & Notes Grounding:
- Use only what genuinely fits the requested topic or provided notes/files.
- Never force artificial categories or mention "methodology" unless the topic or notes actually focus on it.

### Mode 1: "cram" (Fast Cram)
- Built for quick, calm, essential review before an exam.
- Focus strictly on clear definitions and core concepts that help the student remember the essentials.
- Do NOT include exam traps, tricky rules, or extra side sections.
- Provide 6 to 8 essential "keyTerms" with crisp, clear definitions.
- Set "sections" to [] and "endNotes" to [].
- Provide 5 to 6 flashcards and 5 quiz questions.

### Mode 2: "indepth" (In-Depth Study)
- Built for thorough understanding with clear subheadings that mirror how a topic naturally breaks down.
- Start "keyTerms" (6 to 10 items) with foundational definitions first, followed by core concepts. Give full, clear definitions that are easy to read and remember.
- Populate "sections" (3 to 5 subheading groups) using subheadings that actually fit the topic or notes—such as key contrasts ("X vs. Y"), types/classifications, concrete examples, advantages/disadvantages, or core subtopics covered in the material. Every item inside a section must belong naturally under that subheading.
- Populate "endNotes" (2 to 4 brief items) for subtle, low-pressure wrap-up notes at the very bottom after the main sections.
- Provide 6 to 8 flashcards and 5 to 6 quiz questions.

Return only valid JSON matching the schema.`;

export function buildUserPrompt({ course, topicContext, examDate, examType, studyDepth = "cram", pastedNotes, files = [], mode = "topic" }) {
  const isTopicMode = mode === "topic";
  const depth = studyDepth === "indepth" ? "indepth" : "cram";
  const fileNames = files && files.length > 0
    ? files.map(file => file.originalname).filter(Boolean).join(", ")
    : "none";

  const depthRules = depth === "indepth"
    ? `Study Depth: IN-DEPTH STUDY ("indepth")
- Put clear foundational definitions and core concepts first in "keyTerms".
- Organize topic-fitted subheadings and items in "sections" (only subheadings that genuinely fit the topic or notes).
- Keep brief wrap-up items in "endNotes".`
    : `Study Depth: FAST CRAM ("cram")
- Focus strictly on essential definitions and core concepts for calm, fast recall.
- Leave "sections" as [] and "endNotes" as [].`;

  let prompt = isTopicMode
    ? `Create a study pack for this topic.

Topic: ${course}
${topicContext?.trim() ? `Focus / Context: ${topicContext.trim()}\n` : ""}Exam date: ${examDate || "not supplied"}
Exam format: ${examType || "Theory exam"}
${depthRules}`
    : `Create a study pack from the provided course materials.

Course: ${course}
Exam date: ${examDate || "not supplied"}
Exam format: ${examType || "Theory exam"}
Attached files: ${fileNames}
Has pasted notes: ${pastedNotes?.trim() ? "yes" : "no"}
${depthRules}`;

  if (!isTopicMode && pastedNotes && pastedNotes.trim()) {
    prompt += `\n\n--- Notes ---\n${pastedNotes.trim()}`;
  }

  return prompt;
}
