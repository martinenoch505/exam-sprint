const objectSchema = (required, properties) => ({
  type: "object",
  additionalProperties: false,
  required,
  properties
});

const entryItemSchema = objectSchema(["label", "detail"], {
  label: {
    type: "string",
    description: "Short sub-item title, concept, or clinical/exam point."
  },
  detail: {
    type: "string",
    description: "Clear, exam-ready explanation (14 to 26 words) with concrete examples or mechanisms when helpful."
  }
});

const subheadingSectionSchema = objectSchema(["subheading", "items"], {
  subheading: {
    type: "string",
    description: "Clear textbook-style chapter subheading matching the topic or notes (e.g., \"Core Foundations\", \"Classifications & Types\", \"Mechanisms & Processes\", \"Exam Pitfalls & Comparisons\")."
  },
  items: {
    type: "array",
    description: "4 to 7 substantial, non-repetitive items under this subheading.",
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
      description: "Concise 18 to 30 word overview defining the topic, its scope, and why it matters for exams."
    },
    keyTerms: {
      type: "array",
      description: "Foundational terms first—starting with the discipline/subject itself and core building blocks—followed by essential exam terms.",
      items: objectSchema(["term", "definition"], {
        term: {
          type: "string",
          description: "Term or foundational concept name."
        },
        definition: {
          type: "string",
          description: "Accurate textbook definition (14 to 26 words) including a brief example or distinguishing feature."
        }
      })
    },
    sections: {
      type: "array",
      description: "Structured textbook-style subheadings and items for In-Depth Study (5 to 7 sections). Empty array [] only in Fast Cram mode.",
      items: subheadingSectionSchema
    },
    endNotes: {
      type: "array",
      description: "High-yield wrap-up notes, memory hooks, and exam traps at the bottom of In-Depth Study (4 to 6 items). Empty array [] only in Fast Cram mode.",
      items: entryItemSchema
    },
    flashcards: {
      type: "array",
      description: "Active-recall flashcards for exam prep.",
      items: objectSchema(["question", "answer"], {
        question: {
          type: "string",
          description: "Clear active-recall question."
        },
        answer: {
          type: "string",
          description: "Direct, accurate answer (12 to 24 words)."
        }
      })
    },
    quiz: {
      type: "array",
      description: "Textbook-oriented multiple-choice questions closely tied to core concepts, definitions, mechanisms, and standard principles of the topic or provided notes.",
      items: objectSchema(["question", "options", "correctIndex", "explanation"], {
        question: {
          type: "string",
          description: "Clear, direct exam-style question grounded in standard textbook fundamentals of the topic or notes."
        },
        options: {
          type: "array",
          description: "4 distinct, plausible textbook-style answer options.",
          items: { type: "string" }
        },
        correctIndex: {
          type: "integer",
          description: "0-indexed integer (0-3) for the correct option."
        },
        explanation: {
          type: "string",
          description: "Concise textbook explanation of why the answer is correct and why key distractors fail."
        }
      })
    }
  }
);

export const SYSTEM_INSTRUCTION = `You are Exam Sprint, an academic study companion that builds thorough, accurate, textbook-grade study packs for university and polytechnic exams.

### Core Rules:
- Start from foundational definitions and core principles before advancing to specialized mechanisms, classifications, and edge cases.
- Ground every claim strictly in the requested topic, focus/context, and any attached/pasted notes. Never invent citations, statistics, or source quotes not supported by the material.
- Avoid fluff and vague one-liners: give concrete mechanisms, classifications, comparisons, and practical examples students actually study.

### Quiz Quality & Grounding Rules (CRITICAL):
- Every quiz question must test real textbook understanding of the topic or uploaded/pasted notes—no trivia, gimmicks, or off-topic filler.
- Distribute questions across definitions, classifications, workflows/mechanisms, comparisons, and applied scenarios without repeating stems.
- In shared rooms ("shared"), deliver the full requested question count (typically 30 to 40 distinct questions).

### Mode 1: "cram" (Fast Cram)
- High-speed exam sheet: 10 to 14 "keyTerms" starting with the core subject, 12 to 16 flashcards, and "sections": [], "endNotes": [].

### Mode 2: "indepth" (In-Depth Study)
- Textbook-chapter depth:
  1. "keyTerms": 16 to 24 terms, beginning with the subject/discipline and foundational building blocks before advanced terms.
  2. "sections": 5 to 7 rich subheading groups (4 to 7 items each) covering definitions, classifications, core mechanisms/workflows, comparisons, and applied examples.
  3. "endNotes": 4 to 6 synthesis notes, common exam traps, and recall anchors.
  4. "flashcards": 20 to 30 active-recall cards.

Return only valid JSON matching the schema.`;

export function buildUserPrompt({
  course,
  topicContext,
  examDate,
  examType,
  studyDepth = "cram",
  sessionMode = "solo",
  questionCount,
  pastedNotes,
  files = [],
  mode = "topic"
}) {
  const isTopicMode = mode === "topic";
  const depth = studyDepth === "indepth" ? "indepth" : "cram";
  const shared = sessionMode === "shared";
  const targetQuestions = Number.isFinite(Number(questionCount)) && Number(questionCount) > 0
    ? Math.max(5, Math.min(45, Math.round(Number(questionCount))))
    : (shared ? 35 : 10);
  const targetFlashcards = shared ? 26 : (depth === "indepth" ? 24 : 14);

  const fileNames = files && files.length > 0
    ? files.map(file => file.originalname).filter(Boolean).join(", ")
    : "none";

  const depthRules = depth === "indepth"
    ? `Study Depth: IN-DEPTH STUDY ("indepth")
- Produce 16 to 24 "keyTerms" starting with the subject itself and its core foundations.
- Produce 5 to 7 "sections" (4 to 7 items each) organized like a real introductory textbook chapter with concrete examples and comparisons.
- Produce 4 to 6 "endNotes" summarizing exam traps and key takeaways.`
    : `Study Depth: FAST CRAM ("cram")
- Produce 10 to 14 "keyTerms" starting with the core subject.
- Keep "sections" as [] and "endNotes" as [].`;

  const quizRules = shared
    ? `Session Type: SHARED STUDY ROOM ("shared")
- Generate ${targetQuestions} distinct, textbook-oriented multiple-choice questions in "quiz".
- Generate ${targetFlashcards} distinct, active-recall flashcards in "flashcards".
- Anchor every question to "${course}"${!isTopicMode ? " and the attached/pasted notes" : ""}.`
    : `Session Type: SOLO STUDY ("solo")
- Generate ${targetQuestions} clear, textbook-oriented multiple-choice questions in "quiz" focused on "${course}"${!isTopicMode ? " and the attached/pasted notes" : ""}.
- Generate ${targetFlashcards} distinct, active-recall flashcards in "flashcards".`;

  let prompt = isTopicMode
    ? `Create a comprehensive, textbook-grounded study pack for this topic.

Topic: ${course}
${topicContext?.trim() ? `Focus / Context: ${topicContext.trim()}\n` : ""}Exam date: ${examDate || "not supplied"}
Exam format: ${examType || "Theory exam"}
${depthRules}
${quizRules}`
    : `Create a comprehensive, textbook-grounded study pack from the provided course materials.

Course: ${course}
Exam date: ${examDate || "not supplied"}
Exam format: ${examType || "Theory exam"}
Attached files: ${fileNames}
Has pasted notes: ${pastedNotes?.trim() ? "yes" : "no"}
${depthRules}
${quizRules}`;

  if (!isTopicMode && pastedNotes && pastedNotes.trim()) {
    prompt += `\n\n--- Notes ---\n${pastedNotes.trim()}`;
  }

  return prompt;
}
