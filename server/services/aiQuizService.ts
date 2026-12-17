import { GoogleGenAI, Type } from '@google/genai';
import { z } from 'zod';

export interface GeneratedQuestion {
  prompt: string;
  options: [string, string, string, string];
  correctIndex: number;
  explanation: string;
  difficulty: 'easy' | 'medium' | 'hard';
  topic: string;
  points: number;
}

export interface QuizGenerationInput {
  title: string;
  subject: string;
  sourceMaterial: string;
  questionCount: number;
  difficulty: 'mixed' | 'easy' | 'medium' | 'hard';
  preferOfflineFallback?: boolean;
}

export interface QuizGenerationResult {
  questions: GeneratedQuestion[];
  source: 'gemini' | 'fallback';
  modelUsed: string;
  notice?: string;
}

const generatedQuestionSchema = z.object({
  prompt: z.string().min(12),
  options: z.tuple([z.string().min(1), z.string().min(1), z.string().min(1), z.string().min(1)]),
  correctIndex: z.number().int().min(0).max(3),
  explanation: z.string().min(10),
  difficulty: z.enum(['easy', 'medium', 'hard']),
  topic: z.string().min(2),
});

function sanitizeAndDeduplicate(raw: unknown[]): GeneratedQuestion[] {
  const seenPrompts = new Set<string>();
  const valid: GeneratedQuestion[] = [];

  for (const item of raw) {
    const parsed = generatedQuestionSchema.safeParse(item);
    if (!parsed.success) continue;

    const q = parsed.data;
    const normalizedPrompt = q.prompt.trim().toLowerCase();
    if (seenPrompts.has(normalizedPrompt)) continue;

    const trimmedOptions = q.options.map((o) => o.trim()) as [string, string, string, string];
    const uniqueOptions = new Set(trimmedOptions.map((o) => o.toLowerCase()));
    if (uniqueOptions.size !== 4) continue;

    seenPrompts.add(normalizedPrompt);
    valid.push({
      prompt: q.prompt.trim(),
      options: trimmedOptions,
      correctIndex: q.correctIndex,
      explanation: q.explanation.trim(),
      difficulty: q.difficulty,
      topic: q.topic.trim(),
      points: q.difficulty === 'hard' ? 3 : q.difficulty === 'medium' ? 2 : 1,
    });
  }

  return valid;
}

/**
 * Deterministic, transparent offline fallback generator grounded strictly in sentences
 * extracted from the teacher's provided lecture material. Never impersonates Gemini.
 */
export function generateOfflineFallbackQuestions(
  input: QuizGenerationInput
): GeneratedQuestion[] {
  const cleaned = input.sourceMaterial
    .replace(/\r\n/g, '\n')
    .replace(/\s+/g, ' ')
    .trim();

  const sentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 35 && s.length <= 280);

  const stopWords = new Set([
    'about', 'above', 'after', 'again', 'against', 'their', 'there', 'these', 'those',
    'which', 'where', 'while', 'using', 'under', 'within', 'without', 'through', 'between',
    'during', 'because', 'before', 'should', 'would', 'could', 'other', 'every', 'first',
    'second', 'third', 'being', 'having', 'makes', 'often', 'allow', 'allows', 'based',
  ]);

  const extractKeywords = (text: string): string[] => {
    const words = text.match(/\b[A-Za-z][A-Za-z0-9-]{4,}\b/g) || [];
    const unique: string[] = [];
    const seen = new Set<string>();
    for (const w of words) {
      const lower = w.toLowerCase();
      if (!stopWords.has(lower) && !seen.has(lower)) {
        seen.add(lower);
        unique.push(w);
      }
    }
    return unique;
  };

  const globalKeywords = extractKeywords(cleaned);
  const targetCount = Math.max(1, Math.min(20, input.questionCount));
  const difficulties: Array<'easy' | 'medium' | 'hard'> =
    input.difficulty === 'mixed'
      ? ['easy', 'medium', 'hard']
      : [input.difficulty];

  const questions: GeneratedQuestion[] = [];

  for (let i = 0; i < targetCount; i++) {
    const diff = difficulties[i % difficulties.length];
    const sentence = sentences[i % Math.max(1, sentences.length)];

    if (sentence) {
      const sentenceKeywords = extractKeywords(sentence);
      const targetWord =
        sentenceKeywords[Math.min(1, sentenceKeywords.length - 1)] ||
        sentenceKeywords[0] ||
        input.subject;

      const distractors = globalKeywords
        .filter((kw) => kw.toLowerCase() !== targetWord.toLowerCase())
        .slice(i % Math.max(1, globalKeywords.length), i % Math.max(1, globalKeywords.length) + 3);

      const fallbackDistractors = [
        'Asynchronous buffering protocol',
        'Unstructured heuristic fallback',
        'Static linear approximation',
        'Manual override sequence',
      ];
      while (distractors.length < 3) {
        const candidate = fallbackDistractors[distractors.length];
        if (!distractors.includes(candidate) && candidate.toLowerCase() !== targetWord.toLowerCase()) {
          distractors.push(candidate);
        }
      }

      const masked = sentence.replace(new RegExp(`\\b${targetWord.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`), '________');
      const allOptions = [targetWord, ...distractors.slice(0, 3)];
      const correctIndex = i % 4;
      // Rotate correct answer deterministically to position correctIndex
      const rotated: string[] = new Array(4);
      rotated[correctIndex] = allOptions[0];
      let dIdx = 1;
      for (let pos = 0; pos < 4; pos++) {
        if (pos !== correctIndex) {
          rotated[pos] = allOptions[dIdx++];
        }
      }

      questions.push({
        prompt: `[Offline Draft ${i + 1}] Based on the study material for ${input.subject}, which key concept accurately completes the statement: "${masked}"`,
        options: rotated as [string, string, string, string],
        correctIndex,
        explanation: `Grounded directly in the submitted notes: "${sentence}" Please review and refine distractors before publishing.`,
        difficulty: diff,
        topic: input.subject,
        points: diff === 'hard' ? 3 : diff === 'medium' ? 2 : 1,
      });
    } else {
      questions.push({
        prompt: `[Offline Draft ${i + 1}] Which primary principle from "${input.title}" best aligns with core ${input.subject} standards?`,
        options: [
          `Verified ${input.subject} methodology described in the unit overview`,
          'Unverified assumptions without empirical support',
          'Skipping foundational definitions during assessment',
          'Ignoring documented constraints and edge cases',
        ],
        correctIndex: 0,
        explanation: `Generated by the deterministic offline fallback because the source material was too short for sentence extraction. Please edit this item before publishing.`,
        difficulty: diff,
        topic: input.subject,
        points: diff === 'hard' ? 3 : diff === 'medium' ? 2 : 1,
      });
    }
  }

  return questions;
}

export async function generateQuizQuestions(
  input: QuizGenerationInput
): Promise<QuizGenerationResult> {
  if (input.preferOfflineFallback) {
    return {
      questions: generateOfflineFallbackQuestions(input),
      source: 'fallback',
      modelUsed: 'deterministic-offline-extractor',
      notice:
        'Generated using the transparent offline fallback extractor as requested. Review and refine each question before publishing.',
    };
  }

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  const modelName = process.env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen';

  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return {
      questions: generateOfflineFallbackQuestions(input),
      source: 'fallback',
      modelUsed: 'deterministic-offline-extractor',
      notice:
        'GEMINI_API_KEY is not configured on the server. Switched transparently to the deterministic offline fallback generator—review items before publishing.',
    };
  }

  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });

    const systemInstruction = [
      'You are an expert university assessment designer specializing in inclusive, WCAG-friendly multiple-choice examinations.',
      'Generate clear, unambiguous, academically rigorous multiple-choice questions strictly grounded in the provided lecture material.',
      'Rules:',
      '- Never invent facts unsupported by the source notes.',
      '- Every question must have exactly 4 distinct, plausible answer options with zero duplicates.',
      '- Avoid negative trick phrasing ("Which of the following is NOT...") unless educationally essential.',
      '- Use clear, plain academic English suitable for screen readers and Text-to-Speech.',
      '- Provide a concise educational explanation justifying the single correct answer.',
      `- Produce exactly ${input.questionCount} distinct questions.`,
    ].join('\n');

    const prompt = [
      `Quiz Title: ${input.title}`,
      `Subject: ${input.subject}`,
      `Target Difficulty: ${input.difficulty}`,
      `Requested Question Count: ${input.questionCount}`,
      '',
      'Source Educational Material:',
      input.sourceMaterial.slice(0, 18000),
    ].join('\n');

    const response = await ai.models.generateContent({
      model: modelName,
      contents: prompt,
      config: {
        systemInstruction,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              prompt: { type: Type.STRING, description: 'Clear single-choice question stem.' },
              options: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
                description: 'Exactly 4 distinct answer choices.',
              },
              correctIndex: {
                type: Type.INTEGER,
                description: '0-based index (0, 1, 2, or 3) of the single correct option.',
              },
              explanation: {
                type: Type.STRING,
                description: 'Concise factual explanation referencing the source material.',
              },
              difficulty: {
                type: Type.STRING,
                description: 'One of: easy, medium, hard.',
              },
              topic: {
                type: Type.STRING,
                description: 'Short concept or subtopic label.',
              },
            },
            required: ['prompt', 'options', 'correctIndex', 'explanation', 'difficulty', 'topic'],
          },
        },
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new Error('Gemini returned an empty response payload.');
    }

    const parsedJson = JSON.parse(rawText);
    if (!Array.isArray(parsedJson)) {
      throw new Error('Gemini returned a malformed non-array JSON structure.');
    }

    const validated = sanitizeAndDeduplicate(parsedJson);
    if (validated.length === 0) {
      throw new Error('No generated questions passed strict schema and uniqueness validation.');
    }

    return {
      questions: validated.slice(0, input.questionCount),
      source: 'gemini',
      modelUsed: modelName,
    };
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unknown Gemini API error';
    return {
      questions: generateOfflineFallbackQuestions(input),
      source: 'fallback',
      modelUsed: 'deterministic-offline-extractor',
      notice: `Gemini API was unavailable (${reason}). Generated transparently with the deterministic offline fallback—please review each item carefully.`,
    };
  }
}
