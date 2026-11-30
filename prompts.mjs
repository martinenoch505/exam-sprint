const objectSchema = (required, properties) => ({
  type: "object",
  additionalProperties: false,
  required,
  properties
});

export const studyPackSchema = objectSchema(
  ["title", "summary", "keyTerms", "studyPlan", "flashcards", "quiz"],
  {
    title: {
      type: "string",
      description: "Punchy, authoritative topic or course title."
    },
    summary: {
      type: "string",
      description: "2 short, crisp sentences (under 45 words total) defining the core subject and #1 exam focus."
    },
    keyTerms: {
      type: "array",
      description: "Structured study items ordered cleanly by section (root definitions first in in-depth mode, followed by types, examples, pros/cons, and contrasts).",
      items: objectSchema(["term", "definition"], {
        term: {
          type: "string",
          description: "Clear concept or grouped heading (e.g., \"Definition: Technical Report\", \"Types of Technical Reports\", \"Examples\", \"Advantages & Disadvantages\", \"Contrast: Report vs. Essay\")."
        },
        definition: {
          type: "string",
          description: "Concise, high-signal explanation. In in-depth mode, every definition MUST be 15 words or fewer."
        }
      })
    },
    studyPlan: {
      type: "array",
      description: "4 to 6 high-yield exam rules, sequences, or traps.",
      items: objectSchema(["step", "topic", "duration", "focus"], {
        step: {
          type: "string",
          description: "Short label (e.g. \"Rule 1\", \"Trap 1\", \"Order\")."
        },
        topic: {
          type: "string",
          description: "Short title (2-4 words)."
        },
        duration: {
          type: "string",
          description: "Quick tag, e.g. \"Exam Day\", \"Must Know\", or \"5 mins\"."
        },
        focus: {
          type: "string",
          description: "1 to 2 crisp sentences (max 22 words) giving the exact rule, sequence, or trap."
        }
      })
    },
    flashcards: {
      type: "array",
      description: "5 to 7 active-recall trigger flashcards.",
      items: objectSchema(["question", "answer"], {
        question: {
          type: "string",
          description: "Short trigger question (max 12 words)."
        },
        answer: {
          type: "string",
          description: "Keyword-packed answer (max 15 words)."
        }
      })
    },
    quiz: {
      type: "array",
      description: "Exactly 5 sharp multiple-choice application questions.",
      items: objectSchema(["question", "options", "correctIndex", "explanation"], {
        question: {
          type: "string",
          description: "Short 1-sentence question stem."
        },
        options: {
          type: "array",
          description: "4 distinct answer choices.",
          items: { type: "string" }
        },
        correctIndex: {
          type: "integer",
          description: "0-indexed integer (0-3) for the correct option."
        },
        explanation: {
          type: "string",
          description: "1 concise sentence stating why the correct answer wins."
        }
      })
    }
  }
);

export const SYSTEM_INSTRUCTION = `You are Exam Sprint, a sharp, structured university exam revision tutor.
Write in plain English with high signal and zero filler.

### Operating Modes:
- Mode "topic": Synthesize accurate university exam material directly for the requested topic.
- Mode "notes": Ground all extraction strictly in the supplied files and pasted notes.

### Study Depth Rules:
1. "cram" (Fast Cram):
- Built for rapid review before an exam.
- Provide 6 to 8 concise terms/concepts with sharp definitions (max 15 words each).
- Provide 4 to 5 high-yield exam rules/traps in "studyPlan".

2. "indepth" (In-Depth Study):
- Built for thorough topic mastery from the ground up.
- CRITICAL WORD LIMIT: Every single "definition" inside "keyTerms" MUST be AT MOST 15 WORDS—capturing only the key essence of that term or item.
- Order "keyTerms" (8 to 12 items total) cleanly in this exact sequence so students see how everything connects to their specific topic:
  1) Root Definitions first: Define the core root term(s) of the topic/course itself (e.g., for Technical Report Writing: define "Report", "Technical Report", "Technical Report Writing").
  2) Grouped Sub-Sections underneath (only include groups that genuinely fit the topic, without forcing filler):
     - Types / Classifications ("Types: ...")
     - Examples ("Examples: ...")
     - Advantages & Disadvantages ("Pros & Cons: ...")
     - Key Contrasts ("Contrast: X vs. Y")
- Provide 5 to 6 structured rules, sequences, or traps in "studyPlan".

Strictly adhere to the JSON schema. Return only valid schema-conformant JSON.`;

export function buildUserPrompt({ course, topicContext, examDate, examType, studyDepth = "cram", pastedNotes, files = [], mode = "topic" }) {
  const isTopicMode = mode === "topic";
  const depth = studyDepth === "indepth" ? "indepth" : "cram";
  const fileNames = files && files.length > 0
    ? files.map(file => file.originalname).filter(Boolean).join(", ")
    : "none";

  const depthInstructions = depth === "indepth"
    ? `- Study Depth: IN-DEPTH STUDY
- Every "definition" in "keyTerms" MUST be 15 words or fewer (key essence only).
- Order "keyTerms" (8-12 items): start with root definitions of the topic/course, then place grouped Types, Examples, Advantages & Disadvantages, and Key Contrasts ("X vs. Y") underneath in clear order.`
    : `- Study Depth: FAST CRAM
- Keep items crisp, fast to scan, and high-yield (definitions max 15 words each; 6-8 items in "keyTerms" and 4-5 rules/traps in "studyPlan").`;

  let prompt = isTopicMode
    ? `Generate a study pack for the following topic.

Topic: ${course}
${topicContext?.trim() ? `Context / Focus: ${topicContext.trim()}\n` : ""}Exam date: ${examDate || "not supplied"}
Exam format: ${examType || "Theory exam"}
${depthInstructions}

Return only valid schema-conformant JSON.`
    : `Generate a study pack grounded strictly in the supplied course materials.

Course: ${course}
Exam date: ${examDate || "not supplied"}
Exam format: ${examType || "Theory exam"}
Attached files: ${fileNames}
Pasted notes: ${pastedNotes?.trim() ? "Provided below" : "none"}
${depthInstructions}

Return only valid schema-conformant JSON.`;

  if (!isTopicMode && pastedNotes && pastedNotes.trim()) {
    prompt += `\n\n--- Pasted Notes ---\n${pastedNotes.trim()}`;
  }

  return prompt;
}
