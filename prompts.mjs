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
    description: "Concise explanation of roughly 15 to 18 words, including brief examples when helpful."
  }
});

const subheadingSectionSchema = objectSchema(["subheading", "items"], {
  subheading: {
    type: "string",
    description: "Clear textbook-style subheading matching the topic (e.g., \"Hardware & Software\", \"Types & Classifications\", \"System vs. Application Software\")."
  },
  items: {
    type: "array",
    description: "2 to 6 short, summarized items under this subheading.",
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
      description: "Short, clear overview of roughly 15 to 18 words defining the topic and its main focus."
    },
    keyTerms: {
      type: "array",
      description: "Foundational terms first—starting with the subject itself and basic building blocks—followed by core terms.",
      items: objectSchema(["term", "definition"], {
        term: {
          type: "string",
          description: "Term or foundational concept name."
        },
        definition: {
          type: "string",
          description: "Clear textbook-style definition of roughly 15 to 18 words, with examples when helpful."
        }
      })
    },
    sections: {
      type: "array",
      description: "Textbook-style subheadings and summarized items for In-Depth Study. Empty array [] in Fast Cram mode.",
      items: subheadingSectionSchema
    },
    endNotes: {
      type: "array",
      description: "Brief wrap-up notes at the bottom of In-Depth Study (2 to 4 short items). Empty array [] in Fast Cram mode.",
      items: entryItemSchema
    },
    flashcards: {
      type: "array",
      description: "Short active-recall flashcards for exam prep.",
      items: objectSchema(["question", "answer"], {
        question: {
          type: "string",
          description: "Clear recall question."
        },
        answer: {
          type: "string",
          description: "Short, clear answer."
        }
      })
    },
    quiz: {
      type: "array",
      description: "Multiple-choice questions testing core textbook understanding.",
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
          description: "Short, clear reason why the answer is right."
        }
      })
    }
  }
);

export const SYSTEM_INSTRUCTION = `You are Exam Sprint, a study companion that writes short, summarized, textbook-style notes for fast exam review.

### Core Rules:
- Keep "summary", "keyTerms" definitions, and "sections" item details right around 15 to 18 words—clear, punchy, and easy to scan without dragging on.
- Always start from basic textbook foundations before advanced or specialized jargon.
- Ground everything strictly in the requested topic or provided notes/files.

### Mode 1: "cram" (Fast Cram)
- Short, essential definitions and core concepts for quick recall, around 15 to 18 words each.
- Provide 6 to 8 "keyTerms" starting with the core subject/concept itself.
- Set "sections" to [] and "endNotes" to [].
- Provide 5 to 6 flashcards and 5 quiz questions.

### Mode 2: "indepth" (In-Depth Study)
- Follow normal introductory textbook order—short and summarized (~15 to 18 words per summary, definition, or section item):
  1. "keyTerms" (6 to 10 items): MUST begin with the exact definition of the main topic/subject itself (for example, "Computer" and "Computer Science" when studying Computer Science), followed by basic building blocks (such as "Hardware" and "Software") before deeper concepts.
  2. "sections" (3 to 5 subheading groups): Break the topic down the way an introductory textbook does, keeping each item around 15 to 18 words with concrete examples when helpful:
     - Include foundational structure/categories first (for example, "Hardware & Software" or "System vs. Application Software" with examples).
     - Include "Types & Classifications" with real-world examples whenever the topic has types.
     - Add other natural textbook subheadings (such as "Key Functions" or "Main Differences") that fit the topic or notes.
  3. "endNotes" (2 to 4 brief items): Short wrap-up reminders at the bottom.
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
- Keep the overview, each term definition, and each section item around 15 to 18 words.
- Start "keyTerms" by defining the main topic/subject itself and its basic building blocks before advanced terms.
- Structure "sections" like a short, summarized introductory textbook—covering core parts/classifications (such as hardware/software or system vs. application software where applicable) and concrete examples.`
    : `Study Depth: FAST CRAM ("cram")
- Keep the overview and each definition around 15 to 18 words starting with the main topic/concept.
- Leave "sections" as [] and "endNotes" as [].`;

  let prompt = isTopicMode
    ? `Create a short, summarized textbook-style study pack for this topic.

Topic: ${course}
${topicContext?.trim() ? `Focus / Context: ${topicContext.trim()}\n` : ""}Exam date: ${examDate || "not supplied"}
Exam format: ${examType || "Theory exam"}
${depthRules}`
    : `Create a short, summarized textbook-style study pack from the provided course materials.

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
